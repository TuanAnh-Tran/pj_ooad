"""Advance the simulated trip from persisted timestamps."""

import json
import math
import time

MATCHING_SECONDS = 10.0
APPROACH_SECONDS = 15.0
ARRIVAL_PAUSE_SECONDS = 2.0
TRAVEL_SECONDS = 36.0


def save_simulation(conn, trip_id, driver_start, approach_route, trip_route, started_at):
    conn.execute("""
        INSERT INTO trip_simulations (
            trip_id, driver_start_lat, driver_start_lng,
            approach_route_json, trip_route_json, started_at,
            matching_duration_sec, approach_duration_sec, arrived_pause_sec, trip_duration_sec
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (trip_id, *driver_start, json.dumps(approach_route), json.dumps(trip_route), started_at,
          MATCHING_SECONDS, APPROACH_SECONDS, ARRIVAL_PAUSE_SECONDS, TRAVEL_SECONDS))


def interpolate_route_position(coords, ratio):
    """Interpolate [lat, lng] smoothly along a route polyline for ratio in [0.0, 1.0]."""
    if not coords:
        return None
    if len(coords) == 1 or ratio <= 0.0:
        return list(coords[0])
    if ratio >= 1.0:
        return list(coords[-1])

    exact_idx = ratio * (len(coords) - 1)
    idx = int(exact_idx)
    if idx >= len(coords) - 1:
        return list(coords[-1])

    frac = exact_idx - idx
    lat1, lng1 = coords[idx]
    lat2, lng2 = coords[idx + 1]
    return [
        round(lat1 + (lat2 - lat1) * frac, 6),
        round(lng1 + (lng2 - lng1) * frac, 6),
    ]


def compute_simulation_state(sim_row, trip_row, now=None):
    """Compute current trip stage and driver coordinates from persisted timestamps."""
    now = now if now is not None else time.time()
    approach_route = json.loads(sim_row["approach_route_json"])
    trip_route = json.loads(sim_row["trip_route_json"])

    if trip_row["status"] == "cancelled":
        return "cancelled", [trip_row["pickup_lat"], trip_row["pickup_lng"]], approach_route, trip_route, 0

    if trip_row["status"] == "completed":
        end_pos = trip_route[-1] if trip_route else [trip_row["dest_lat"], trip_row["dest_lng"]]
        return "completed", end_pos, approach_route, trip_route, 0

    elapsed = max(0.0, now - float(sim_row["started_at"]))
    matching_sec = float(sim_row["matching_duration_sec"]) if "matching_duration_sec" in sim_row.keys() else 0.0
    approach_sec = float(sim_row["approach_duration_sec"])
    arrived_sec = float(sim_row["arrived_pause_sec"])
    trip_sec = float(sim_row["trip_duration_sec"])
    total_sec = matching_sec + approach_sec + arrived_sec + trip_sec

    if elapsed < matching_sec:
        remaining = max(1, int(math.ceil(matching_sec - elapsed)))
        start_pos = [float(sim_row["driver_start_lat"]), float(sim_row["driver_start_lng"])]
        return "matching", start_pos, approach_route, trip_route, remaining

    if elapsed < matching_sec + approach_sec:
        approach_elapsed = elapsed - matching_sec
        ratio = approach_elapsed / approach_sec if approach_sec > 0 else 1.0
        pos = interpolate_route_position(approach_route, ratio) or [trip_row["pickup_lat"], trip_row["pickup_lng"]]
        remaining = max(1, int(round(approach_sec - approach_elapsed)))
        return "arriving", pos, approach_route, trip_route, remaining

    if elapsed < matching_sec + approach_sec + arrived_sec:
        return "arrived", [trip_row["pickup_lat"], trip_row["pickup_lng"]], approach_route, trip_route, 0

    if elapsed < total_sec:
        trip_elapsed = elapsed - matching_sec - approach_sec - arrived_sec
        ratio = trip_elapsed / trip_sec if trip_sec > 0 else 1.0
        pos = interpolate_route_position(trip_route, ratio) or [trip_row["dest_lat"], trip_row["dest_lng"]]
        remaining = max(1, int(round(trip_sec - trip_elapsed)))
        return "ongoing", pos, approach_route, trip_route, remaining

    end_pos = trip_route[-1] if trip_route else [trip_row["dest_lat"], trip_row["dest_lng"]]
    return "completed", end_pos, approach_route, trip_route, 0


def sync_trip_in_db(conn, trip_row, *, commit=True):
    """Synchronize trip status in SQLite based on elapsed real time."""
    trip_id = trip_row["id"]
    sim_row = conn.execute("SELECT * FROM trip_simulations WHERE trip_id = ?", (trip_id,)).fetchone()
    while True:
        previous_stage = trip_row["status"]
        if sim_row:
            result = compute_simulation_state(sim_row, trip_row)
        else:
            stage, point = ("cancelled", "pickup") if previous_stage == "cancelled" else ("completed", "dest")
            result = stage, [trip_row[f"{point}_lat"], trip_row[f"{point}_lng"]], [], [], 0
        stage = result[0]
        if stage == previous_stage:
            return result

        updated = conn.execute("""
            UPDATE trips SET status = ?, completed_at = CASE
                WHEN ? = 'completed' THEN COALESCE(completed_at, CURRENT_TIMESTAMP)
                ELSE completed_at END
            WHERE id = ? AND status = ?
        """, (stage, stage, trip_id, previous_stage))
        if commit:
            conn.commit()
        if updated.rowcount:
            return result
        trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (trip_id,)).fetchone()


def sync_active_trips(conn, passenger_id, *, commit=True):
    """Sync all non-terminal trips so history and active queries stay accurate after server restarts."""
    active_rows = conn.execute("""
        SELECT * FROM trips WHERE passenger_id = ? AND status NOT IN ('completed', 'cancelled')
    """, (passenger_id,)).fetchall()
    for row in active_rows:
        sync_trip_in_db(conn, row, commit=commit)


def find_active_trip(conn, passenger_id):
    return conn.execute("""
        SELECT * FROM trips
        WHERE passenger_id = ? AND status NOT IN ('completed', 'cancelled')
        ORDER BY id DESC LIMIT 1
    """, (passenger_id,)).fetchone()


def active_trip_conflict(trip):
    return {
        "success": False,
        "active_trip_id": trip["id"],
        "message": "Bạn đang có chuyến xe. Bạn có thể đặt chuyến mới sau khi hoàn thành hoặc hủy chuyến hiện tại.",
    }
