"""Map endpoints, road routing and simulated area traffic."""

import json
import random
import time
import urllib.request
from pathlib import Path

from flask import Blueprint, current_app, jsonify, request

from .geocoding import geocoding_service, haversine_km


map_routes = Blueprint("maps", __name__, url_prefix="/api")

CONDITIONS = [
    {
        "level": "clear",
        "name": "Thông thoáng",
        "icon": "🟢",
        "color": "#10B981",
        "speed_min": 35,
        "speed_max": 48,
        "desc": "Đường thông suốt, di chuyển nhanh",
        "delay_min": 0,
        "weight": 38
    },
    {
        "level": "moderate",
        "name": "Đông xe",
        "icon": "🟠",
        "color": "#F59E0B",
        "speed_min": 20,
        "speed_max": 32,
        "desc": "Lưu lượng xe đông, di chuyển chậm",
        "delay_min": 2,
        "weight": 32
    },
    {
        "level": "heavy",
        "name": "Ùn tắc",
        "icon": "🔴",
        "color": "#EF4444",
        "speed_min": 10,
        "speed_max": 18,
        "desc": "Ùn ứ tại các ngã tư, xe nhích chậm",
        "delay_min": 5,
        "weight": 20
    },
    {
        "level": "severe",
        "name": "Kẹt cứng",
        "icon": "🟤",
        "color": "#991B1B",
        "speed_min": 4,
        "speed_max": 9,
        "desc": "Tắc nghẽn nghiêm trọng, phương tiện đứng im",
        "delay_min": 9,
        "weight": 10
    }
]


def calculate_distance(lat1, lng1, lat2, lng2):
    """Estimate a road distance when OSRM is unavailable."""
    return max(0.5, round(haversine_km(lat1, lng1, lat2, lng2) * 1.32, 2))


def valid_coordinates(lat, lng):
    return -90 <= lat <= 90 and -180 <= lng <= 180


def calculate_duration(distance_km, vehicle_type):
    avg_speed = 22.0 if vehicle_type == 'bike' else 18.0  # km/h in urban Hanoi
    minutes = (distance_km / avg_speed) * 60 + 2  # +2 mins for traffic lights
    return max(3, int(round(minutes)))


def get_osrm_route(start_lat, start_lng, end_lat, end_lng):
    """Return Leaflet points, distance in kilometres and duration in minutes."""
    try:
        url = f"https://router.project-osrm.org/route/v1/driving/{start_lng:.6f},{start_lat:.6f};{end_lng:.6f},{end_lat:.6f}?overview=full&geometries=geojson"
        req = urllib.request.Request(url, headers={"User-Agent": "SRideApp-HUST/1.0"})
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            if resp.status == 200:
                data = json.loads(resp.read().decode("utf-8"))
                if data.get("code") == "Ok" and data.get("routes"):
                    primary = data["routes"][0]
                    # GeoJSON is [lng, lat] -> convert to Leaflet [lat, lng]
                    raw_coords = primary["geometry"]["coordinates"]
                    route_points = [[round(pt[1], 6), round(pt[0], 6)] for pt in raw_coords]

                    dist_km = round(primary["distance"] / 1000.0, 2)
                    dur_min = max(3, int(round(primary["duration"] / 60.0)))
                    return route_points, dist_km, dur_min
    except Exception as e:
        print(f"OSRM routing fallback notice: {e}")

    # Keep route previews available when OSRM is offline.
    dist_km = calculate_distance(start_lat, start_lng, end_lat, end_lng)
    dur_min = calculate_duration(dist_km, "bike")
    clean_line = interpolate_clean_line(start_lat, start_lng, end_lat, end_lng, steps=15)
    return clean_line, dist_km, dur_min


def interpolate_clean_line(start_lat, start_lng, end_lat, end_lng, steps=15):
    points = []
    for i in range(steps + 1):
        ratio = i / steps
        lat = start_lat + (end_lat - start_lat) * ratio
        lng = start_lng + (end_lng - start_lng) * ratio
        points.append([round(lat, 6), round(lng, 6)])
    return points


@map_routes.get("/landmarks")
def get_landmarks():
    query = request.args.get("q", "").strip()
    results = geocoding_service.search_places(query, limit=10)
    return jsonify(results)


@map_routes.get("/reverse-geocode")
def reverse_geocode():
    try:
        lat = float(request.args.get("lat", 21.0056))
        lng = float(request.args.get("lng", 105.8433))
    except (TypeError, ValueError):
        return jsonify({"success": False, "message": "Tọa độ không hợp lệ"}), 400
    if not valid_coordinates(lat, lng):
        return jsonify({"success": False, "message": "Tọa độ không hợp lệ"}), 400

    result = geocoding_service.reverse_geocode(lat, lng)
    return jsonify(result)


@map_routes.get("/traffic-status")
def get_traffic_status():
    traffic_file = Path(current_app.static_folder) / "data" / "traffic_roads.json"
    if not traffic_file.is_file():
        return jsonify({"success": False, "message": "Dữ liệu giao thông chưa được khởi tạo"}), 404

    roads = json.loads(traffic_file.read_text(encoding="utf-8"))

    weights = [c["weight"] for c in CONDITIONS]
    traffic_items = []
    level_counts = {"clear": 0, "moderate": 0, "heavy": 0, "severe": 0}

    for road in roads:
        cond = random.choices(CONDITIONS, weights=weights, k=1)[0]
        speed = random.randint(cond["speed_min"], cond["speed_max"])
        level_counts[cond["level"]] += 1

        traffic_items.append({
            "id": road["id"],
            "name": road["name"],
            "description": road["description"],
            "distance_m": road["distance_m"],
            "points": road["points"],
            "level": cond["level"],
            "status_label": cond["name"],
            "badge_icon": cond["icon"],
            "color": cond["color"],
            "speed_kmh": speed,
            "status_desc": cond["desc"],
            "delay_min": cond["delay_min"]
        })

    total = len(traffic_items)
    congested_pct = round(((level_counts["heavy"] + level_counts["severe"]) / total) * 100) if total > 0 else 0

    if congested_pct >= 40:
        overall_summary = "🔴 Thành phố đang có nhiều điểm ùn tắc giờ cao điểm"
        overall_badge = "🔴 Ùn tắc cao điểm"
    elif congested_pct >= 20:
        overall_summary = "🟠 Giao thông vừa phải, đông cục bộ một số nút giao"
        overall_badge = "🟠 Đông xe vừa phải"
    else:
        overall_summary = "🟢 Mạng lưới giao thông thông thoáng, đi lại thuận lợi"
        overall_badge = "🟢 Thông thoáng"

    return jsonify({
        "success": True,
        "timestamp": time.time(),
        "total_roads": total,
        "level_counts": level_counts,
        "overall_summary": overall_summary,
        "overall_badge": overall_badge,
        "roads": traffic_items
    })
