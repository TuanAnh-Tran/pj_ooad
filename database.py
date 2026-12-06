# -*- coding: utf-8 -*-
"""
Database configuration and initialization for S-Ride platform.
Uses SQLite for zero-configuration, lightweight portability.
"""

import sqlite3
from contextlib import closing
from pathlib import Path

from werkzeug.security import generate_password_hash

from sride.demo_data import SAMPLE_DRIVERS, SAMPLE_LANDMARKS, SAMPLE_VOUCHERS

DB_PATH = Path(__file__).resolve().with_name("sride.db")
DEMO_USERNAME = "sride_demo"
DEMO_PASSWORD = "sride2026"

def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def seed_demo_passenger(conn):
    if conn.execute("SELECT 1 FROM passengers WHERE username = ?", (DEMO_USERNAME,)).fetchone():
        return
    conn.execute("""
        INSERT INTO passengers (username, password_hash) VALUES (?, ?)
        ON CONFLICT(username) DO NOTHING
    """, (DEMO_USERNAME, generate_password_hash(DEMO_PASSWORD)))

def init_db():
    with closing(get_db()) as conn, conn:
        create_schema(conn)
        seed_demo_passenger(conn)
        seed_sample_data(conn)


def create_schema(conn):
    cursor = conn.cursor()

    # Table 1: Landmarks (Địa điểm nổi bật tại Hà Nội)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS landmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        category TEXT DEFAULT 'landmark'
    )
    """)

    # Table 2: Drivers (Đối tác tài xế)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS drivers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        rating REAL NOT NULL,
        total_trips INTEGER NOT NULL,
        vehicle_type TEXT NOT NULL, -- bike, car_4, car_7, eco
        vehicle_model TEXT NOT NULL,
        license_plate TEXT NOT NULL,
        avatar TEXT,
        current_lat REAL NOT NULL,
        current_lng REAL NOT NULL,
        is_busy INTEGER DEFAULT 0
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS passengers (
        id INTEGER PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS passenger_sessions (
        token_hash TEXT PRIMARY KEY,
        passenger_id INTEGER NOT NULL REFERENCES passengers(id),
        expires_at INTEGER NOT NULL
    )
    """)

    # Table 3: Trips (Lịch sử và trạng thái chuyến đi)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS trips (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_code TEXT UNIQUE NOT NULL,
        pickup_name TEXT NOT NULL,
        pickup_lat REAL NOT NULL,
        pickup_lng REAL NOT NULL,
        dest_name TEXT NOT NULL,
        dest_lat REAL NOT NULL,
        dest_lng REAL NOT NULL,
        vehicle_type TEXT NOT NULL,
        distance_km REAL NOT NULL,
        duration_min INTEGER NOT NULL,
        fare_original INTEGER NOT NULL,
        discount_amount INTEGER DEFAULT 0,
        fare_final INTEGER NOT NULL,
        payment_method TEXT DEFAULT 'cash',
        status TEXT DEFAULT 'pending', -- pending, matching, accepted, arriving, ongoing, completed, cancelled
        driver_id INTEGER,
        passenger_id INTEGER REFERENCES passengers(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        completed_at DATETIME,
        rating INTEGER,
        review TEXT,
        cancel_reason TEXT,
        FOREIGN KEY (driver_id) REFERENCES drivers (id)
    )
    """)

    trip_columns = {column["name"] for column in cursor.execute("PRAGMA table_info(trips)")}
    if "passenger_id" not in trip_columns:
        cursor.execute("ALTER TABLE trips ADD COLUMN passenger_id INTEGER REFERENCES passengers(id)")
    cursor.execute("CREATE INDEX IF NOT EXISTS trips_by_passenger ON trips(passenger_id, id)")
    cursor.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS one_active_trip_per_passenger ON trips(passenger_id)
        WHERE passenger_id IS NOT NULL AND status NOT IN ('completed', 'cancelled')
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS fare_quotes (
        id TEXT PRIMARY KEY,
        passenger_id INTEGER REFERENCES passengers(id),
        expires_at REAL NOT NULL,
        pickup_name TEXT NOT NULL,
        pickup_lat REAL NOT NULL,
        pickup_lng REAL NOT NULL,
        dest_name TEXT NOT NULL,
        dest_lat REAL NOT NULL,
        dest_lng REAL NOT NULL,
        distance_km REAL NOT NULL,
        route_json TEXT NOT NULL,
        options_json TEXT NOT NULL
    )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS fare_quotes_by_expiry ON fare_quotes(expires_at)")

    # Table 4: Vouchers (Mã giảm giá)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS vouchers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT UNIQUE NOT NULL,
        discount_percent INTEGER DEFAULT 0,
        fixed_discount INTEGER DEFAULT 0,
        max_discount INTEGER DEFAULT 0,
        min_spend INTEGER DEFAULT 0,
        description TEXT NOT NULL
    )
    """)

    # Table 5: Messages (Tin nhắn tài xế - khách hàng)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trip_id INTEGER NOT NULL,
        sender TEXT NOT NULL, -- passenger, driver
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (trip_id) REFERENCES trips (id)
    )
    """)

    # Table 6: Geocode Cache (Bộ nhớ đệm kết quả tìm kiếm & đọc địa chỉ thực tế)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS geocode_cache (
        cache_key TEXT PRIMARY KEY,
        cache_type TEXT NOT NULL, -- search | reverse
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
    )
    """)

    # Table 7: Trip Simulations (Lưu bền vững lộ trình & mốc thời gian để khôi phục khi tắt/bật server)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS trip_simulations (
        trip_id INTEGER PRIMARY KEY,
        driver_start_lat REAL NOT NULL,
        driver_start_lng REAL NOT NULL,
        approach_route_json TEXT NOT NULL,
        trip_route_json TEXT NOT NULL,
        started_at REAL NOT NULL,
        matching_duration_sec REAL NOT NULL DEFAULT 10.0,
        approach_duration_sec REAL NOT NULL DEFAULT 15.0,
        arrived_pause_sec REAL NOT NULL DEFAULT 2.0,
        trip_duration_sec REAL NOT NULL DEFAULT 36.0,
        FOREIGN KEY (trip_id) REFERENCES trips (id)
    )
    """)

    # Migrate existing trip_simulations table if matching_duration_sec is missing
    cursor.execute("PRAGMA table_info(trip_simulations)")
    sim_cols = [col["name"] for col in cursor.fetchall()]
    if "matching_duration_sec" not in sim_cols:
        cursor.execute("ALTER TABLE trip_simulations ADD COLUMN matching_duration_sec REAL NOT NULL DEFAULT 10.0")

    # Clean up legacy pre-upgrade trips stuck in 'accepted' without simulation metadata (> 2 mins old)
    cursor.execute("""
        UPDATE trips
        SET status = 'completed',
            completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP)
        WHERE status IN ('accepted', 'matching', 'arriving', 'arrived', 'ongoing')
          AND id NOT IN (SELECT trip_id FROM trip_simulations)
          AND created_at < datetime('now', '-2 minutes')
    """)



def seed_sample_data(conn):
    cursor = conn.cursor()

    # Pre-populate Landmarks if empty
    cursor.execute("SELECT COUNT(*) FROM landmarks")
    if cursor.fetchone()[0] == 0:
        cursor.executemany("INSERT INTO landmarks (name, address, lat, lng, category) VALUES (?, ?, ?, ?, ?)", SAMPLE_LANDMARKS)

    # Pre-populate Drivers if empty
    cursor.execute("SELECT COUNT(*) FROM drivers")
    if cursor.fetchone()[0] == 0:
        cursor.executemany("""
            INSERT INTO drivers (name, phone, rating, total_trips, vehicle_type, vehicle_model, license_plate, avatar, current_lat, current_lng, is_busy)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, SAMPLE_DRIVERS)

    # Pre-populate Vouchers if empty
    cursor.execute("SELECT COUNT(*) FROM vouchers")
    if cursor.fetchone()[0] == 0:
        cursor.executemany("""
            INSERT INTO vouchers (code, discount_percent, fixed_discount, max_discount, min_spend, description)
            VALUES (?, ?, ?, ?, ?, ?)
        """, SAMPLE_VOUCHERS)


if __name__ == "__main__":
    init_db()
    print("Database initialized successfully at:", DB_PATH)
