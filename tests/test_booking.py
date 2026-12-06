"""Regression tests for the passenger booking flow using an isolated SQLite database."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest import TestCase, main
from unittest.mock import patch
import time

import app as server
import database
from sride import fares, maps


def example_route(start_lat, start_lng, end_lat, end_lng):
    return [[start_lat, start_lng], [end_lat, end_lng]], 5.0, 18


class BookingTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory(prefix="sride-tests-")
        self.addCleanup(folder.cleanup)
        patches = ExitStack()
        self.addCleanup(patches.close)
        patches.enter_context(patch.object(database, "DB_PATH", str(Path(folder.name) / "sride.db")))
        patches.enter_context(patch.object(maps, "get_osrm_route", side_effect=example_route))
        database.init_db()

    def login(self, browser, username=database.DEMO_USERNAME, password=database.DEMO_PASSWORD):
        result = browser.post("/api/passenger/login", json={"username": username, "password": password})
        self.assertEqual(result.status_code, 200, result.json)
        return result

    def register(self, browser, username):
        result = browser.post("/api/passenger/register", json={"username": username, "password": "example-1234"})
        self.assertEqual(result.status_code, 201, result.json)

    def quote(self, browser):
        result = browser.post("/api/estimate-fare", json={
            "pickup_name": "Đại học Bách Khoa Hà Nội", "pickup_lat": 21.0056, "pickup_lng": 105.8433,
            "dest_name": "Hồ Gươm", "dest_lat": 21.0285, "dest_lng": 105.8542,
        })
        self.assertEqual(result.status_code, 200, result.json)
        return result.json

    def book(self, browser, quote, **details):
        return browser.post("/api/book-ride", json={"quote_id": quote["quote_id"], **details})

    def test_guest_needs_session_and_can_use_quote_after_login(self):
        browser = server.app.test_client()
        quote = self.quote(browser)
        self.assertEqual(self.book(browser, quote).status_code, 401)
        login = self.login(browser)
        self.assertIn("Max-Age=604800", login.headers["Set-Cookie"])
        self.assertEqual(self.book(browser, quote).status_code, 200)
        browser.post("/api/passenger/logout")
        self.assertEqual(browser.get("/api/history").status_code, 401)

    def test_booking_and_receipt_use_server_fare_and_route(self):
        browser = server.app.test_client()
        self.login(browser)
        quote = self.quote(browser)
        car = next(option for option in quote["estimates"] if option["vehicle_type"] == "car_4")
        result = self.book(browser, quote, vehicle_type="car_4", voucher_code="SRIDE20K",
                           fare_original=1, distance_km=1, duration_min=1,
                           pickup_name="Điểm đón khác", dest_lat=22.0)
        self.assertEqual(result.status_code, 200, result.json)
        trip = result.json
        self.assertEqual(trip["pickup_name"], "Đại học Bách Khoa Hà Nội")
        self.assertEqual(trip["dest_lat"], 21.0285)
        self.assertEqual(trip["trip_route"], quote["route_preview"])
        self.assertEqual(trip["driver"]["vehicle_type"], "car_4")
        self.assertEqual(trip["fare_original"], car["fare_original"])
        self.assertEqual(trip["fare_final"], car["fare_original"] - 20_000)
        record = browser.get("/api/history").json[0]
        self.assertEqual(record["distance_km"], quote["distance_km"])
        self.assertEqual(record["duration_min"], car["duration_min"])
        self.assertEqual(record["fare_final"], trip["fare_final"])

    def test_quote_expiry_ownership_and_single_use(self):
        browser = server.app.test_client()
        other = server.app.test_client()
        self.login(browser)
        self.register(other, "hanhkhach_khac")
        quote = self.quote(browser)
        wrong_owner = self.book(other, quote)
        self.assertEqual(wrong_owner.status_code, 409)
        self.assertTrue(wrong_owner.json["quote_required"])

        trip_id = self.book(browser, quote).json["trip_id"]
        self.assertEqual(browser.post(f"/api/trip/{trip_id}/cancel", json={}).status_code, 200)
        self.assertTrue(self.book(browser, quote).json["quote_required"])

        fresh_quote = self.quote(browser)
        with patch.object(time, "time", return_value=time.time() + fares.QUOTE_LIFETIME_SECONDS + 1):
            expired = self.book(browser, fresh_quote)
        self.assertEqual(expired.status_code, 409)
        self.assertTrue(expired.json["quote_required"])

    def test_vehicle_vouchers_and_rejected_attempt_keeps_quote(self):
        browser = server.app.test_client()
        self.login(browser)
        quote = self.quote(browser)
        voucher_list = browser.get("/api/vouchers", query_string={"fare": 35_000, "vehicle_type": "bike"}).json
        self.assertEqual({voucher["code"] for voucher in voucher_list}, {"BACHKHOA50", "CHAOBAN"})
        self.assertEqual(self.book(browser, quote, vehicle_type="bike", voucher_code="XANH247").status_code, 400)
        result = self.book(browser, quote, vehicle_type="eco", voucher_code="XANH247")
        self.assertEqual(result.status_code, 200, result.json)
        self.assertEqual(result.json["discount_amount"], result.json["fare_original"] // 5)

    def test_cancel_and_rebook_while_other_passenger_rides(self):
        first = server.app.test_client()
        second = server.app.test_client()
        self.login(first)
        self.register(second, "hanhkhach_khac")
        trip_a = self.book(first, self.quote(first)).json["trip_id"]
        trip_b = self.book(second, self.quote(second)).json["trip_id"]
        self.assertNotEqual(trip_a, trip_b)
        self.assertEqual(first.post("/api/estimate-fare", json={}).json["active_trip_id"], trip_a)
        self.assertEqual(second.get(f"/api/trip/active?trip_id={trip_a}").json["trip"]["trip_id"], trip_b)
        self.assertEqual(second.get(f"/api/trip/{trip_a}/status").status_code, 404)
        self.assertEqual(second.get(f"/api/trip/{trip_a}/messages").status_code, 404)
        self.assertEqual(second.post(f"/api/trip/{trip_a}/cancel", json={}).status_code, 404)
        self.assertEqual([trip["id"] for trip in second.get("/api/history").json], [trip_b])

        self.assertEqual(first.post(f"/api/trip/{trip_a}/cancel", json={}).status_code, 200)
        self.assertEqual(self.book(first, self.quote(first)).status_code, 200)
        self.assertEqual(second.get("/api/trip/active").json["trip"]["trip_id"], trip_b)

    def test_two_sessions_of_same_account_can_only_book_once(self):
        first = server.app.test_client()
        second = server.app.test_client()
        self.login(first)
        self.login(second)
        quote_a = self.quote(first)
        quote_b = self.quote(second)
        ready = Barrier(2)

        def concurrent_approach(*coords):
            ready.wait(timeout=5)
            return example_route(*coords)

        with patch.object(maps, "get_osrm_route", side_effect=concurrent_approach):
            with ThreadPoolExecutor(max_workers=2) as pool:
                pending = [pool.submit(self.book, browser, quote) for browser, quote in ((first, quote_a), (second, quote_b))]
                results = [future.result() for future in pending]

        self.assertEqual(sorted(result.status_code for result in results), [200, 409])
        trip = next(result.json for result in results if result.status_code == 200)
        conflict = next(result.json for result in results if result.status_code == 409)
        self.assertEqual(trip["trip_id"], conflict["active_trip_id"])

    def test_simulation_stages_restore_and_finish(self):
        browser = server.app.test_client()
        self.login(browser)
        trip_id = self.book(browser, self.quote(browser)).json["trip_id"]
        with closing(database.get_db()) as conn:
            started = conn.execute("SELECT started_at FROM trip_simulations WHERE trip_id = ?", (trip_id,)).fetchone()[0]

        self.assertEqual(browser.get(f"/api/trip/active?trip_id={trip_id}").json["trip"]["stage"], "matching")
        for offset, stage in ((11, "arriving"), (25.5, "arrived"), (30, "ongoing"), (64, "completed")):
            with patch.object(time, "time", return_value=started + offset):
                self.assertEqual(browser.get(f"/api/trip/{trip_id}/status").json["trip"]["stage"], stage)
                if stage == "arrived":
                    self.assertEqual(browser.post(f"/api/trip/{trip_id}/cancel", json={}).status_code, 400)
        self.assertEqual(browser.post(f"/api/trip/{trip_id}/rate", json={"rating": 5}).status_code, 200)
        self.assertEqual(browser.get("/api/history").json[0]["rating"], 5)
        self.assertEqual(self.book(browser, self.quote(browser)).status_code, 200)

    def test_same_pickup_and_destination_cannot_be_quoted_or_booked(self):
        browser = server.app.test_client()
        self.login(browser)
        with patch.object(maps, "get_osrm_route") as route:
            estimate = browser.post("/api/estimate-fare", json={
                "pickup_lat": 21.0056, "pickup_lng": 105.8433,
                "dest_lat": 21.0056, "dest_lng": 105.8433,
            })
            route.assert_not_called()
        self.assertEqual(estimate.status_code, 400)
        self.assertNotIn("quote_id", estimate.json)

        old_quote = self.quote(browser)
        with closing(database.get_db()) as conn, conn:
            conn.execute("""
                UPDATE fare_quotes SET dest_lat = pickup_lat, dest_lng = pickup_lng WHERE id = ?
            """, (old_quote["quote_id"],))
        self.assertEqual(self.book(browser, old_quote).status_code, 400)
        self.assertEqual(browser.get("/api/history").json, [])

    def test_reverse_geocoding_rejects_invalid_coordinates(self):
        browser = server.app.test_client()
        for lat, lng in ((91, 181), (-91, 105), (21, -181), ("NaN", 105), (21, "inf")):
            with self.subTest(lat=lat, lng=lng), patch.object(maps.geocoding_service, "reverse_geocode") as lookup:
                response = browser.get("/api/reverse-geocode", query_string={"lat": lat, "lng": lng})
                self.assertEqual(response.status_code, 400)
                self.assertFalse(response.json["success"])
                lookup.assert_not_called()

    def test_voucher_rejects_invalid_fare_and_keeps_valid_boundary(self):
        browser = server.app.test_client()
        voucher = {"code": "SRIDE20K", "vehicle_type": "car_4"}
        for fare in ("abc", None, -1, True, 40000.5):
            with self.subTest(fare=fare):
                response = browser.post("/api/vouchers/apply", json={**voucher, "fare": fare})
                self.assertEqual(response.status_code, 400)
                self.assertFalse(response.json["success"])
        response = browser.post("/api/vouchers/apply", json={**voucher, "fare": 40000})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["discount_amount"], 20000)

    def test_cannot_rate_a_matching_or_cancelled_trip(self):
        browser = server.app.test_client()
        self.login(browser)
        trip_id = self.book(browser, self.quote(browser)).json["trip_id"]
        rating_path = f"/api/trip/{trip_id}/rate"
        self.assertEqual(browser.post(rating_path, json={"rating": 5}).status_code, 409)
        self.assertEqual(browser.post(f"/api/trip/{trip_id}/cancel", json={}).status_code, 200)
        self.assertEqual(browser.post(rating_path, json={"rating": 5}).status_code, 409)
        self.assertIsNone(browser.get("/api/history").json[0]["rating"])

    def test_completed_trip_rating_must_be_an_integer_in_range(self):
        browser = server.app.test_client()
        self.login(browser)
        trip_id = self.book(browser, self.quote(browser)).json["trip_id"]
        rating_path = f"/api/trip/{trip_id}/rate"
        with closing(database.get_db()) as conn:
            started = conn.execute("SELECT started_at FROM trip_simulations WHERE trip_id = ?", (trip_id,)).fetchone()[0]
        with patch.object(time, "time", return_value=started + 64):
            self.assertEqual(browser.post(rating_path, json={"rating": 4, "review": "Đón đúng giờ"}).status_code, 200)
            for value in (0, 6, 3.5, True, "abc", None):
                with self.subTest(rating=value):
                    response = browser.post(rating_path, json={"rating": value})
                    self.assertEqual(response.status_code, 400)
                    self.assertFalse(response.json["success"])
        saved = browser.get("/api/history").json[0]
        self.assertEqual((saved["rating"], saved["review"]), (4, "Đón đúng giờ"))

    def test_royal_city_is_rendered_once(self):
        response = server.app.test_client().get("/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data.count(b" Royal City</button>"), 1)


if __name__ == "__main__":
    main()
