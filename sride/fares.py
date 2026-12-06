"""Fare quotes and voucher eligibility."""

import json
import time
from contextlib import closing
from uuid import uuid4

from flask import Blueprint, jsonify, request

from database import get_db
from . import maps
from .accounts import current_passenger
from .trip_state import active_trip_conflict, find_active_trip, sync_active_trips


fare_routes = Blueprint("fares", __name__, url_prefix="/api")


PRICING_RATES = {
    "bike": {
        "name": "S-Bike",
        "description": "Xe máy tiết kiệm, luồn lách nhanh giờ cao điểm",
        "base_fare": 14000,      # First 2 km
        "base_km": 2.0,
        "per_km": 4800,
        "per_min": 400,
        "icon": "🛵"
    },
    "car_4": {
        "name": "S-Car 4 Chỗ",
        "description": "Ô tô 4 chỗ tiêu chuẩn, êm ái, che mưa nắng",
        "base_fare": 25000,
        "base_km": 2.0,
        "per_km": 11500,
        "per_min": 750,
        "icon": "🚗"
    },
    "car_7": {
        "name": "S-Car 7 Chỗ",
        "description": "Ô tô 7 chỗ rộng rãi cho gia đình, nhóm bạn",
        "base_fare": 32000,
        "base_km": 2.0,
        "per_km": 14000,
        "per_min": 900,
        "icon": "🚐"
    },
    "eco": {
        "name": "S-Eco Điện",
        "description": "Xe điện thông minh VinFast, êm ái, không mùi",
        "base_fare": 22000,
        "base_km": 2.0,
        "per_km": 10500,
        "per_min": 650,
        "icon": "⚡"
    }
}

VOUCHER_VEHICLE_TYPES = {"XANH247": "eco"}

QUOTE_LIFETIME_SECONDS = 10 * 60


def calculate_estimates(distance_km, surge_multiplier):
    estimates = []
    is_surge = surge_multiplier > 1.0
    for vehicle_type, rate in PRICING_RATES.items():
        duration_min = maps.calculate_duration(distance_km, vehicle_type)
        base_cost = rate["base_fare"]
        if distance_km > rate["base_km"]:
            extra_km = distance_km - rate["base_km"]
            base_cost = base_cost + extra_km * rate["per_km"] + duration_min * rate["per_min"]

        fare = int(round(base_cost * surge_multiplier / 1000) * 1000)
        estimates.append({
            "vehicle_type": vehicle_type,
            "name": rate["name"],
            "description": rate["description"],
            "icon": rate["icon"],
            "distance_km": distance_km,
            "duration_min": duration_min,
            "fare_original": fare,
            "is_surge": is_surge,
            "surge_multiplier": surge_multiplier,
            "surge_fee": fare - int(round(base_cost / 1000) * 1000) if is_surge else 0,
        })
    return estimates


@fare_routes.post("/estimate-fare")
def estimate_fare():
    passenger = current_passenger()
    if passenger:
        with closing(get_db()) as conn:
            sync_active_trips(conn, passenger["id"])
            active_trip = find_active_trip(conn, passenger["id"])
        if active_trip:
            return jsonify(active_trip_conflict(active_trip)), 409

    data = request.get_json() or {}
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Thông tin chuyến đi không hợp lệ."}), 400
    try:
        pickup_lat = float(data.get("pickup_lat", 21.0056))
        pickup_lng = float(data.get("pickup_lng", 105.8433))
        dest_lat = float(data.get("dest_lat", 21.0285))
        dest_lng = float(data.get("dest_lng", 105.8542))
        pickup_name = (data.get("pickup_name") or "Điểm đón").strip()
        dest_name = (data.get("dest_name") or "Điểm đến").strip()
    except (AttributeError, TypeError, ValueError):
        return jsonify({"success": False, "message": "Điểm đón hoặc điểm đến không hợp lệ."}), 400
    if not maps.valid_coordinates(pickup_lat, pickup_lng) or not maps.valid_coordinates(dest_lat, dest_lng):
        return jsonify({"success": False, "message": "Tọa độ chuyến đi không hợp lệ."}), 400
    if (pickup_lat, pickup_lng) == (dest_lat, dest_lng):
        return matching_locations_error()

    route_preview, distance_km, _ = maps.get_osrm_route(pickup_lat, pickup_lng, dest_lat, dest_lng)
    if not distance_km or distance_km <= 0:
        distance_km = maps.calculate_distance(pickup_lat, pickup_lng, dest_lat, dest_lng)

    hour = time.localtime().tm_hour
    is_surge = 7 <= hour <= 9 or 17 <= hour <= 19
    surge_multiplier = 1.15 if is_surge else 1.0
    estimates = calculate_estimates(distance_km, surge_multiplier)

    quote_id = uuid4().hex
    now = time.time()
    with closing(get_db()) as conn, conn:
        conn.execute("DELETE FROM fare_quotes WHERE expires_at <= ?", (now,))
        conn.execute("""
            INSERT INTO fare_quotes (
                id, passenger_id, expires_at, pickup_name, pickup_lat, pickup_lng,
                dest_name, dest_lat, dest_lng, distance_km, route_json, options_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (quote_id, passenger["id"] if passenger else None, now + QUOTE_LIFETIME_SECONDS,
              pickup_name, pickup_lat, pickup_lng, dest_name, dest_lat, dest_lng, distance_km,
              json.dumps(route_preview), json.dumps(estimates)))

    return jsonify({
        "quote_id": quote_id,
        "distance_km": distance_km,
        "estimates": estimates,
        "route_preview": route_preview,
        "is_surge": is_surge,
        "surge_multiplier": surge_multiplier
    })


def evaluate_voucher(voucher, fare, vehicle_type):
    if voucher is None:
        return {"success": False, "message": "Mã giảm giá không tồn tại!"}

    code = voucher["code"]
    required_vehicle = VOUCHER_VEHICLE_TYPES.get(code)
    if required_vehicle and vehicle_type != required_vehicle:
        return {
            "success": False,
            "message": f"Mã {code} chỉ áp dụng cho {PRICING_RATES[required_vehicle]['name']}!",
        }
    if fare < voucher["min_spend"]:
        return {
            "success": False,
            "message": f"Mã chỉ áp dụng cho chuyến đi từ {voucher['min_spend']:,}đ trở lên!"
        }

    if voucher["discount_percent"] > 0:
        discount = fare * voucher["discount_percent"] // 100
        if voucher["max_discount"] > 0:
            discount = min(discount, voucher["max_discount"])
    else:
        discount = voucher["fixed_discount"]

    discount = min(discount, fare - 5000)
    if discount <= 0:
        return {"success": False, "message": "Cước hiện tại không đủ để áp dụng ưu đãi!"}
    return {
        "success": True,
        "code": code,
        "discount_amount": discount,
        "final_fare": fare - discount,
        "description": voucher["description"],
        "message": f"Đã áp dụng mã {code}: Giảm {discount:,}đ!"
    }


@fare_routes.get("/vouchers")
def get_vouchers():
    fare = request.args.get("fare", type=int)
    vehicle_type = request.args.get("vehicle_type")
    filtered = "fare" in request.args or "vehicle_type" in request.args
    if filtered and (fare is None or fare < 0 or vehicle_type not in PRICING_RATES):
        return jsonify({"success": False, "message": "Thông tin báo giá không hợp lệ!"}), 400

    with closing(get_db()) as conn:
        rows = conn.execute("SELECT * FROM vouchers ORDER BY id").fetchall()
    if not filtered:
        return jsonify([dict(row) for row in rows])

    options = [evaluate_voucher(row, fare, vehicle_type) for row in rows]
    return jsonify([option for option in options if option["success"]])


@fare_routes.post("/vouchers/apply")
def apply_voucher():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Thông tin áp dụng ưu đãi không hợp lệ."}), 400

    code = data.get("code")
    if not isinstance(code, str) or not code.strip():
        return jsonify({"success": False, "message": "Vui lòng nhập mã ưu đãi."}), 400
    code = code.strip().upper()

    fare = data.get("fare")
    if isinstance(fare, str):
        try:
            fare = int(fare)
        except ValueError:
            fare = None
    if type(fare) is not int or fare < 0:
        return jsonify({"success": False, "message": "Mức cước phải là số nguyên không âm."}), 400

    vehicle_type = data.get("vehicle_type")
    if vehicle_type is not None and (not isinstance(vehicle_type, str) or vehicle_type not in PRICING_RATES):
        return jsonify({"success": False, "message": "Loại xe không hợp lệ."}), 400

    with closing(get_db()) as conn:
        voucher = conn.execute("SELECT * FROM vouchers WHERE code = ?", (code,)).fetchone()
    result = evaluate_voucher(voucher, fare, vehicle_type)
    return jsonify(result), 200 if result["success"] else 400


def matching_locations_error():
    return jsonify({"success": False, "message": "Điểm đón và điểm đến phải khác nhau."}), 400


def quote_unavailable():
    return jsonify({
        "success": False,
        "quote_required": True,
        "message": "Báo giá đã hết hạn hoặc đã dùng. Vui lòng xem báo giá mới trước khi đặt xe.",
    }), 409
