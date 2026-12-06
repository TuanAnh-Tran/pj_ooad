"""Passenger trip endpoints and booking transactions."""

import json
import random
import time
from contextlib import closing
from uuid import uuid4

from flask import Blueprint, g, jsonify, request

from database import get_db
from . import maps
from .accounts import passenger_required
from .fares import PRICING_RATES, evaluate_voucher, matching_locations_error, quote_unavailable
from .trip_state import (
    MATCHING_SECONDS,
    active_trip_conflict,
    find_active_trip,
    save_simulation,
    sync_active_trips,
    sync_trip_in_db,
)


trip_routes = Blueprint("trips", __name__, url_prefix="/api")

DRIVER_REPLIES = [
    "Dạ mình nghe rõ rồi ạ, mình đang tới ngay đây!",
    "Vâng anh/chị cứ đứng yên tại chỗ nhé, em tới liền.",
    "Em mặc áo khoác xanh lá, xe biển số chuẩn theo app ạ.",
    "Đường hơi đông xíu nhưng em đang luồn lách qua ngã tư rồi nhé!",
    "Dạ vâng em thấy điểm đón rồi, 1 phút nữa em đỗ trước cửa nhé."
]


def find_owned_trip(conn, trip_id):
    return conn.execute("SELECT * FROM trips WHERE id = ? AND passenger_id = ?",
                        (trip_id, g.passenger["id"])).fetchone()


def trip_not_found():
    return jsonify({"success": False, "message": "Chuyến đi không tồn tại."}), 404


@trip_routes.post("/book-ride")
@passenger_required
def book_ride():
    data = request.get_json() or {}
    passenger_id = g.passenger["id"]
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Thông tin đặt xe không hợp lệ."}), 400
    quote_id = data.get("quote_id")
    vehicle_type = data.get("vehicle_type", "bike")
    voucher_code = data.get("voucher_code", "")
    payment_method = data.get("payment_method", "cash")
    if (not isinstance(vehicle_type, str) or vehicle_type not in PRICING_RATES or
            not isinstance(voucher_code, str) or payment_method not in ("cash", "momo", "zalopay")):
        return jsonify({"success": False, "message": "Loại xe, mã giảm giá hoặc phương thức thanh toán không hợp lệ."}), 400
    voucher_code = voucher_code.strip().upper()
    if not isinstance(quote_id, str) or not quote_id:
        return quote_unavailable()

    with closing(get_db()) as conn, conn:
        sync_active_trips(conn, passenger_id)
        active_trip = find_active_trip(conn, passenger_id)
        if active_trip:
            return jsonify(active_trip_conflict(active_trip)), 409

        cursor = conn.cursor()
        quote = cursor.execute("""
            SELECT * FROM fare_quotes WHERE id = ? AND expires_at > ?
            AND (passenger_id IS NULL OR passenger_id = ?)
        """, (quote_id, time.time(), passenger_id)).fetchone()
        if not quote:
            return quote_unavailable()

        estimate = next(option for option in json.loads(quote["options_json"]) if option["vehicle_type"] == vehicle_type)
        fare_original = estimate["fare_original"]
        duration_min = estimate["duration_min"]
        distance_km = quote["distance_km"]
        pickup_name, pickup_lat, pickup_lng = quote["pickup_name"], quote["pickup_lat"], quote["pickup_lng"]
        dest_name, dest_lat, dest_lng = quote["dest_name"], quote["dest_lat"], quote["dest_lng"]
        if (pickup_lat, pickup_lng) == (dest_lat, dest_lng):
            return matching_locations_error()
        trip_full = json.loads(quote["route_json"])

        discount_amount = 0
        if voucher_code:
            voucher = cursor.execute("SELECT * FROM vouchers WHERE code = ?", (voucher_code,)).fetchone()
            result = evaluate_voucher(voucher, fare_original, vehicle_type)
            if not result["success"]:
                return jsonify(result), 400
            discount_amount = result["discount_amount"]
        fare_final = max(5000, fare_original - discount_amount)

        cursor.execute("""
            SELECT * FROM drivers
            WHERE vehicle_type = ?
            ORDER BY RANDOM() LIMIT 1
        """, (vehicle_type,))
        driver_row = cursor.fetchone()

        if not driver_row:
            return jsonify({"success": False, "message": "Hiện chưa có tài xế cho loại xe đã chọn!"}), 409

        driver = dict(driver_row)
        driver_id = driver["id"]

        # Place driver nearby pickup (within ~300 - 800 meters)
        offset_lat = (random.random() - 0.5) * 0.007
        offset_lng = (random.random() - 0.5) * 0.007
        driver_start_lat = pickup_lat + offset_lat
        driver_start_lng = pickup_lng + offset_lng

        approach_full, _, _ = maps.get_osrm_route(driver_start_lat, driver_start_lng, pickup_lat, pickup_lng)

        # Serialize the final check and insert across tabs or server workers.
        conn.execute("BEGIN IMMEDIATE")
        sync_active_trips(conn, passenger_id, commit=False)
        active_trip = find_active_trip(conn, passenger_id)
        if active_trip:

            return jsonify(active_trip_conflict(active_trip)), 409

        started_at = time.time()
        used_quote = conn.execute("DELETE FROM fare_quotes WHERE id = ? AND expires_at > ?", (quote_id, started_at))
        if not used_quote.rowcount:

            return quote_unavailable()
        booking_code = f"SR{int(started_at) % 100000:05d}{random.randint(10, 99)}"
        if conn.execute("SELECT 1 FROM trips WHERE booking_code = ?", (booking_code,)).fetchone():
            booking_code = f"{booking_code}{uuid4().hex[:8].upper()}"
        cursor.execute("""
            INSERT INTO trips (
                booking_code, pickup_name, pickup_lat, pickup_lng,
                dest_name, dest_lat, dest_lng, vehicle_type,
                distance_km, duration_min, fare_original, discount_amount,
                fare_final, payment_method, status, driver_id, passenger_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'matching', ?, ?)
        """, (
            booking_code, pickup_name, pickup_lat, pickup_lng,
            dest_name, dest_lat, dest_lng, vehicle_type,
            distance_km, duration_min, fare_original, discount_amount,
            fare_final, payment_method, driver_id, passenger_id
        ))
        trip_id = cursor.lastrowid

        # Insert initial automated welcome message from driver
        welcome_msg = "Chào bạn! Mình đã nhận chuyến và đang trên đường đến đón bạn nhé."
        cursor.execute("INSERT INTO messages (trip_id, sender, content) VALUES (?, 'driver', ?)", (trip_id, welcome_msg))

        driver_start = [driver_start_lat, driver_start_lng]
        save_simulation(conn, trip_id, driver_start, approach_full, trip_full, started_at)


        return jsonify({
            "success": True,
            "trip_id": trip_id,
            "booking_code": booking_code,
            "status": "matching",
            "stage": "matching",
            "remaining_sec": int(MATCHING_SECONDS),
            "pickup_name": pickup_name,
            "pickup_lat": pickup_lat,
            "pickup_lng": pickup_lng,
            "dest_name": dest_name,
            "dest_lat": dest_lat,
            "dest_lng": dest_lng,
            "driver": driver,
            "driver_start_pos": driver_start,
            "driver_current_pos": driver_start,
            "approach_route": approach_full,
            "trip_route": trip_full,
            "fare_original": fare_original,
            "discount_amount": discount_amount,
            "fare_final": fare_final,
            "payment_method": payment_method
        })


def _build_full_trip_payload(conn, trip_row):
    """Build complete active/recovered trip payload matching book_ride response."""
    stage, pos, approach_route, trip_route, remaining_sec = sync_trip_in_db(conn, trip_row)
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM drivers WHERE id = ?", (trip_row["driver_id"],))
    driver_row = cursor.fetchone()
    driver = dict(driver_row) if driver_row else {}
    cursor.execute("SELECT driver_start_lat, driver_start_lng FROM trip_simulations WHERE trip_id = ?", (trip_row["id"],))
    sim_row = cursor.fetchone()
    start_pos = (
        [sim_row["driver_start_lat"], sim_row["driver_start_lng"]]
        if sim_row
        else pos
    )

    return {
        "trip_id": trip_row["id"],
        "booking_code": trip_row["booking_code"],
        "status": stage,
        "stage": stage,
        "pickup_name": trip_row["pickup_name"],
        "pickup_lat": trip_row["pickup_lat"],
        "pickup_lng": trip_row["pickup_lng"],
        "dest_name": trip_row["dest_name"],
        "dest_lat": trip_row["dest_lat"],
        "dest_lng": trip_row["dest_lng"],
        "vehicle_type": trip_row["vehicle_type"],
        "distance_km": trip_row["distance_km"],
        "duration_min": trip_row["duration_min"],
        "fare_original": trip_row["fare_original"],
        "discount_amount": trip_row["discount_amount"],
        "fare_final": trip_row["fare_final"],
        "payment_method": trip_row["payment_method"],
        "driver": driver,
        "driver_start_pos": start_pos,
        "driver_current_pos": pos,
        "approach_route": approach_route,
        "trip_route": trip_route,
        "remaining_sec": remaining_sec,
    }


@trip_routes.get("/trip/active")
@passenger_required
def get_active_trip():
    """Return currently active trip (if any) or report if tracked trip finished during downtime."""
    tracked_trip_id = request.args.get("trip_id", type=int)
    conn = get_db()
    passenger_id = g.passenger["id"]
    sync_active_trips(conn, passenger_id)

    active_row = find_active_trip(conn, passenger_id)
    if active_row:
        payload = _build_full_trip_payload(conn, active_row)
        conn.close()
        return jsonify({"success": True, "has_active": True, "trip": payload})

    just_completed = None
    if tracked_trip_id:
        done_row = find_owned_trip(conn, tracked_trip_id)
        if done_row and done_row["status"] == "completed":
            just_completed = dict(done_row)

    conn.close()
    return jsonify({"success": True, "has_active": False, "just_completed_trip": just_completed})


@trip_routes.get("/trip/<int:trip_id>/status")
@passenger_required
def get_trip_status(trip_id):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT t.*, d.name as driver_name, d.phone as driver_phone,
               d.rating as driver_rating, d.vehicle_model, d.license_plate, d.avatar
        FROM trips t
        LEFT JOIN drivers d ON t.driver_id = d.id
        WHERE t.id = ? AND t.passenger_id = ?
    """, (trip_id, g.passenger["id"]))
    row = cursor.fetchone()

    if not row:
        conn.close()
        return trip_not_found()

    trip_data = dict(row)
    stage, current_pos, _, _, remaining_sec = sync_trip_in_db(conn, row)
    conn.close()

    trip_data["status"] = stage
    trip_data["stage"] = stage
    trip_data["driver_current_pos"] = current_pos
    trip_data["remaining_sec"] = remaining_sec

    return jsonify({"success": True, "trip": trip_data})


@trip_routes.post("/trip/<int:trip_id>/cancel")
@passenger_required
def cancel_trip(trip_id):
    data = request.get_json() or {}
    reason = data.get("reason", "Khách hàng đổi ý").strip()

    conn = get_db()
    cursor = conn.cursor()
    row = find_owned_trip(conn, trip_id)
    if not row:
        conn.close()
        return trip_not_found()

    stage, _, _, _, _ = sync_trip_in_db(conn, row)
    if stage not in ("arrived", "ongoing", "completed", "cancelled"):
        cursor.execute("""
            UPDATE trips SET status = 'cancelled', cancel_reason = ?
            WHERE id = ? AND passenger_id = ? AND status NOT IN ('arrived', 'ongoing', 'completed', 'cancelled')
        """, (reason, trip_id, g.passenger["id"]))
        conn.commit()
        if cursor.rowcount:
            conn.close()
            return jsonify({"success": True, "message": "Đã hủy chuyến đi thành công."})
        stage = find_owned_trip(conn, trip_id)["status"]
    conn.close()

    if stage == "cancelled":
        return jsonify({"success": True, "message": "Chuyến đi đã được hủy trước đó."})
    return jsonify({
        "success": False,
        "cannot_cancel": True,
        "stage": stage,
        "message": "Tài xế đã đón bạn, không thể hủy chuyến lúc này!"
    }), 400


@trip_routes.post("/trip/<int:trip_id>/rate")
@passenger_required
def rate_trip(trip_id):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "message": "Thông tin đánh giá không hợp lệ."}), 400

    rating = data.get("rating")
    if isinstance(rating, str) and rating.strip() in ("1", "2", "3", "4", "5"):
        rating = int(rating)
    if type(rating) is not int or not 1 <= rating <= 5:
        return jsonify({"success": False, "message": "Vui lòng chọn từ 1 đến 5 sao."}), 400

    review = data.get("review", "")
    if not isinstance(review, str):
        return jsonify({"success": False, "message": "Nội dung đánh giá không hợp lệ."}), 400

    with closing(get_db()) as conn, conn:
        trip = find_owned_trip(conn, trip_id)
        if trip is None:
            return trip_not_found()
        stage, *_ = sync_trip_in_db(conn, trip, commit=False)
        if stage != "completed":
            return jsonify({"success": False, "message": "Bạn chỉ có thể đánh giá chuyến đã hoàn thành."}), 409

        conn.execute("UPDATE trips SET rating = ?, review = ? WHERE id = ? AND passenger_id = ?",
                     (rating, review.strip(), trip_id, g.passenger["id"]))

    return jsonify({"success": True, "message": "Cảm ơn bạn đã đánh giá chuyến đi!"})


@trip_routes.get("/trip/<int:trip_id>/messages")
@passenger_required
def get_messages(trip_id):
    with closing(get_db()) as conn:
        if not find_owned_trip(conn, trip_id):
            return trip_not_found()
        return jsonify(trip_messages(conn, trip_id))


@trip_routes.post("/trip/<int:trip_id>/messages")
@passenger_required
def send_message(trip_id):
    data = request.get_json() or {}
    content = data.get("content", "").strip()
    if not content:
        return jsonify({"success": False, "message": "Nội dung trống"}), 400

    with closing(get_db()) as conn, conn:
        if not find_owned_trip(conn, trip_id):
            return trip_not_found()
        conn.executemany("INSERT INTO messages (trip_id, sender, content) VALUES (?, ?, ?)", (
            (trip_id, "passenger", content),
            (trip_id, "driver", random.choice(DRIVER_REPLIES)),
        ))
        return jsonify({"success": True, "messages": trip_messages(conn, trip_id)})


def trip_messages(conn, trip_id):
    rows = conn.execute("SELECT * FROM messages WHERE trip_id = ? ORDER BY id", (trip_id,)).fetchall()
    return [dict(row) for row in rows]


@trip_routes.get("/history")
@passenger_required
def get_trip_history():
    conn = get_db()
    passenger_id = g.passenger["id"]
    sync_active_trips(conn, passenger_id)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT t.*, d.name as driver_name, d.vehicle_model, d.license_plate
        FROM trips t
        LEFT JOIN drivers d ON t.driver_id = d.id
        WHERE t.passenger_id = ?
        ORDER BY t.id DESC LIMIT 15
    """, (passenger_id,))
    rows = cursor.fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])
