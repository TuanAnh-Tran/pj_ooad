# -*- coding: utf-8 -*-
"""
Geocoding Service for S-RIDE Platform.
Provides Hybrid Search (Local SQLite Landmarks + OpenStreetMap Photon & Nominatim)
and real-world Reverse Geocoding with SQLite caching and graceful fallback.
"""

import json
import math
import re
import time
import unicodedata
import urllib.parse
import urllib.request
from database import get_db

USER_AGENT = "SRideApp-HUST-OOAD/1.0 (student-project@hust.edu.vn)"
CACHE_TTL_SECONDS = 7 * 24 * 3600  # 7 days
DEFAULT_CENTER_LAT = 21.0056
DEFAULT_CENTER_LNG = 105.8433


def remove_accents(text):
    if not text:
        return ""
    s = "".join(
        c for c in unicodedata.normalize("NFD", text) if unicodedata.category(c) != "Mn"
    )
    return s.lower().replace("đ", "d").replace("Đ", "d")


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlon / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return r * c


def map_osm_category(osm_key, osm_value, has_housenumber=False):
    if has_housenumber:
        return "house"
    val = (osm_value or "").lower()
    key = (osm_key or "").lower()
    if val in ("university", "college", "school", "kindergarten"):
        return "education"
    if val in ("hospital", "clinic", "pharmacy", "doctors"):
        return "hospital"
    if val in ("cafe", "restaurant", "fast_food", "food_court", "bakery", "bar"):
        return "food"
    if val in ("mall", "supermarket", "marketplace", "department_store", "convenience", "shop"):
        return "commercial"
    if val in ("bus_station", "station", "train_station", "aerodrome", "terminal"):
        return "transit"
    if key == "highway" or val in ("residential", "primary", "secondary", "tertiary"):
        return "street"
    return "landmark"


class GeocodingService:
    """Handles location autocomplete and reverse geocoding with caching and fallback."""

    def __init__(self, timeout_sec=3.0):
        self.timeout_sec = timeout_sec

    # ---------------------------------------------------------
    # SQLITE CACHE HELPERS
    # ---------------------------------------------------------
    def _get_cache(self, cache_key):
        try:
            conn = get_db()
            cursor = conn.cursor()
            cursor.execute(
                "SELECT payload_json, created_at FROM geocode_cache WHERE cache_key = ?",
                (cache_key,),
            )
            row = cursor.fetchone()
            conn.close()
            if not row:
                return None
            if int(time.time()) - int(row["created_at"]) > CACHE_TTL_SECONDS:
                return None
            return json.loads(row["payload_json"])
        except Exception:
            return None

    def _set_cache(self, cache_key, cache_type, payload):
        try:
            conn = get_db()
            conn.execute(
                """
                INSERT INTO geocode_cache (cache_key, cache_type, payload_json, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    cache_type = excluded.cache_type,
                    payload_json = excluded.payload_json,
                    created_at = excluded.created_at
                """,
                (
                    cache_key,
                    cache_type,
                    json.dumps(payload, ensure_ascii=False),
                    int(time.time()),
                ),
            )
            conn.commit()
            conn.close()
        except Exception:
            pass

    def _fetch_json(self, url):
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
                "Accept-Language": "vi,en;q=0.8",
            },
        )
        with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8"))
        return None

    # ---------------------------------------------------------
    # LOCAL LANDMARKS SEARCH
    # ---------------------------------------------------------
    def search_local_landmarks(self, query=""):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM landmarks")
        rows = [dict(r) for r in cursor.fetchall()]
        conn.close()

        if not query:
            for r in rows:
                r["source"] = "local"
            return rows[:15]

        q_norm = remove_accents(query)
        q_tokens = [t for t in q_norm.split() if t]
        filtered = []
        for r in rows:
            name_norm = remove_accents(r["name"])
            addr_norm = remove_accents(r["address"])
            combined = f"{name_norm} {addr_norm}"
            if q_norm in combined or (q_tokens and all(tok in combined for tok in q_tokens)):
                item = dict(r)
                item["source"] = "local"
                filtered.append(item)
        return filtered

    # ---------------------------------------------------------
    # EXTERNAL SEARCH: PHOTON + NOMINATIM
    # ---------------------------------------------------------
    def _search_photon(self, query, limit=8):
        params = urllib.parse.urlencode(
            {
                "q": query,
                "lat": DEFAULT_CENTER_LAT,
                "lon": DEFAULT_CENTER_LNG,
                "limit": limit + 4,
            }
        )
        url = f"https://photon.komoot.io/api/?{params}"
        data = self._fetch_json(url)
        if not data or "features" not in data:
            return []

        results = []
        for feat in data["features"]:
            props = feat.get("properties") or {}
            geom = feat.get("geometry") or {}
            coords = geom.get("coordinates") or []
            if len(coords) < 2:
                continue

            country_code = (props.get("countrycode") or "").upper()
            country = remove_accents(props.get("country") or "")
            if country_code and country_code != "VN":
                continue
            if not country_code and country and "viet" not in country:
                continue

            lng, lat = float(coords[0]), float(coords[1])
            name = (props.get("name") or "").strip()
            housenumber = (props.get("housenumber") or "").strip()
            street = (props.get("street") or "").strip()
            district = (
                props.get("district")
                or props.get("suburb")
                or props.get("locality")
                or ""
            ).strip()
            city = (props.get("city") or props.get("county") or props.get("state") or "").strip()

            street_full = " ".join(p for p in [housenumber, street] if p)

            if name and street_full and remove_accents(name) != remove_accents(street_full):
                title = name
                addr_parts = [street_full, district, city]
            elif street_full:
                title = street_full
                addr_parts = [district, city]
            elif name:
                title = name
                addr_parts = [district, city]
            else:
                continue

            # Remove adjacent duplicate parts
            cleaned_parts = []
            seen_parts = set()
            for part in addr_parts:
                if part:
                    norm = remove_accents(part)
                    if norm not in seen_parts and norm != remove_accents(title):
                        seen_parts.add(norm)
                        cleaned_parts.append(part)

            address = ", ".join(cleaned_parts) if cleaned_parts else "Hà Nội, Việt Nam"
            category = map_osm_category(
                props.get("osm_key"), props.get("osm_value"), has_housenumber=bool(housenumber)
            )

            results.append(
                {
                    "name": title,
                    "address": address,
                    "lat": round(lat, 6),
                    "lng": round(lng, 6),
                    "category": category,
                    "source": "osm",
                }
            )
            if len(results) >= limit:
                break

        return results

    def _search_nominatim(self, query, limit=6):
        params = urllib.parse.urlencode(
            {
                "q": query,
                "format": "jsonv2",
                "addressdetails": 1,
                "countrycodes": "vn",
                "limit": limit,
                "viewbox": "105.65,21.18,105.98,20.85",
                "bounded": 0,
                "accept-language": "vi",
            }
        )
        url = f"https://nominatim.openstreetmap.org/search?{params}"
        data = self._fetch_json(url)
        if not isinstance(data, list):
            return []

        results = []
        for item in data:
            try:
                lat = float(item["lat"])
                lng = float(item["lon"])
            except (KeyError, TypeError, ValueError):
                continue

            addr = item.get("address") or {}
            title, full_addr = self._format_nominatim_address(item.get("name"), addr, item.get("display_name"))
            if not title:
                continue

            category = map_osm_category(
                item.get("category"),
                item.get("type"),
                has_housenumber=bool(addr.get("house_number")),
            )
            results.append(
                {
                    "name": title,
                    "address": full_addr,
                    "lat": round(lat, 6),
                    "lng": round(lng, 6),
                    "category": category,
                    "source": "osm",
                }
            )
        return results

    def _format_nominatim_address(self, poi_name, addr, fallback_display=""):
        house_number = (addr.get("house_number") or "").strip()
        road = (
            addr.get("road")
            or addr.get("pedestrian")
            or addr.get("footway")
            or addr.get("path")
            or ""
        ).strip()
        ward = (
            addr.get("suburb")
            or addr.get("quarter")
            or addr.get("neighbourhood")
            or addr.get("village")
            or ""
        ).strip()
        district = (
            addr.get("city_district")
            or addr.get("district")
            or addr.get("county")
            or addr.get("town")
            or ""
        ).strip()
        city = (addr.get("city") or addr.get("state") or "").strip()

        poi = (poi_name or "").strip()
        street_part = " ".join(p for p in [house_number, road] if p).strip()

        if poi and remove_accents(poi) not in (remove_accents(house_number), remove_accents(road), remove_accents(street_part)):
            title = poi
            rest_parts = [street_part, ward, district, city]
        elif street_part:
            title = street_part
            rest_parts = [ward, district, city]
        elif poi:
            title = poi
            rest_parts = [ward, district, city]
        else:
            raw_parts = [p.strip() for p in (fallback_display or "").split(",") if p.strip()]
            # Drop postcode / country suffix if present
            filtered_raw = [p for p in raw_parts if not re.match(r"^\d{5,6}$", p) and remove_accents(p) != "viet nam"]
            title = filtered_raw[0] if filtered_raw else ""
            rest_parts = filtered_raw[1:4]

        cleaned = []
        seen = {remove_accents(title)}
        for p in rest_parts:
            if p:
                norm = remove_accents(p)
                if norm not in seen:
                    seen.add(norm)
                    cleaned.append(p)

        subtitle = ", ".join(cleaned) if cleaned else "Hà Nội, Việt Nam"
        return title, subtitle

    # ---------------------------------------------------------
    # PUBLIC API: HYBRID SEARCH
    # ---------------------------------------------------------
    def search_places(self, query, limit=10):
        query = (query or "").strip()
        if not query:
            return self.search_local_landmarks("")[:15]

        local_matches = self.search_local_landmarks(query)
        q_norm = remove_accents(query)
        cache_key = f"search:{q_norm}"

        osm_matches = self._get_cache(cache_key)
        if osm_matches is None:
            osm_matches = []
            try:
                osm_matches = self._search_photon(query, limit=limit)
            except Exception as e:
                print(f"Photon search notice: {e}")

            # If query looks like a specific house number / address and Photon returned few results,
            # supplement with Nominatim search.
            has_number_or_street = bool(re.search(r"\d", query)) or any(
                kw in q_norm for kw in ("ngo ", "ngach ", "duong ", "pho ", "so ")
            )
            if len(osm_matches) < 3 and (has_number_or_street or len(osm_matches) == 0):
                try:
                    nom_query = query if "ha noi" in q_norm or "viet" in q_norm else f"{query}, Hà Nội"
                    nom_results = self._search_nominatim(nom_query, limit=6)
                    osm_matches.extend(nom_results)
                except Exception as e:
                    print(f"Nominatim search notice: {e}")

            if osm_matches:
                self._set_cache(cache_key, "search", osm_matches)

        # Merge local landmarks first, then deduplicate OSM results
        merged = list(local_matches)
        for item in osm_matches:
            is_dup = False
            for existing in merged:
                dist_m = haversine_km(item["lat"], item["lng"], existing["lat"], existing["lng"]) * 1000
                if dist_m < 300 and remove_accents(item["name"]) == remove_accents(existing["name"]):
                    is_dup = True
                    break
                if dist_m < 20:
                    is_dup = True
                    break
            if not is_dup:
                merged.append(item)
            if len(merged) >= limit:
                break

        return merged[:limit]

    # ---------------------------------------------------------
    # PUBLIC API: HYBRID REVERSE GEOCODE
    # ---------------------------------------------------------
    def reverse_geocode(self, lat, lng):
        # 1. Check very close local landmark (< 70m) so campus gates/major POIs stay crisp
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM landmarks")
        landmarks = [dict(r) for r in cursor.fetchall()]
        conn.close()

        best_lm = None
        min_dist_km = 999999.0
        for lm in landmarks:
            d = haversine_km(lat, lng, lm["lat"], lm["lng"])
            if d < min_dist_km:
                min_dist_km = d
                best_lm = lm

        if best_lm and min_dist_km <= 0.07:
            return {
                "lat": lat,
                "lng": lng,
                "address": f"{best_lm['name']} ({best_lm['address']})",
                "nearest_landmark": best_lm["name"],
                "distance_km": round(min_dist_km, 2),
                "source": "local",
            }

        # 2. Check cache (~1.1m precision at 5 decimals)
        cache_key = f"rev:{lat:.5f},{lng:.5f}"
        cached = self._get_cache(cache_key)
        if cached:
            return {
                "lat": lat,
                "lng": lng,
                "address": cached["address"],
                "nearest_landmark": best_lm["name"] if best_lm else None,
                "distance_km": round(min_dist_km, 2) if best_lm else None,
                "source": "cache",
            }

        # 3. Query Nominatim Reverse Geocoding
        try:
            params = urllib.parse.urlencode(
                {
                    "format": "jsonv2",
                    "lat": f"{lat:.6f}",
                    "lon": f"{lng:.6f}",
                    "zoom": 18,
                    "addressdetails": 1,
                    "accept-language": "vi",
                }
            )
            url = f"https://nominatim.openstreetmap.org/reverse?{params}"
            data = self._fetch_json(url)
            if data and not data.get("error"):
                addr_obj = data.get("address") or {}
                title, subtitle = self._format_nominatim_address(
                    data.get("name"), addr_obj, data.get("display_name")
                )
                if title:
                    # Keep concise Vietnamese format: "15 Tạ Quang Bửu, Bách Khoa, Hai Bà Trưng"
                    sub_parts = [p.strip() for p in subtitle.split(",") if p.strip()]
                    # Trim trailing "Thành phố Hà Nội" / "Hà Nội" if already have ward & district
                    if len(sub_parts) >= 3 and "ha noi" in remove_accents(sub_parts[-1]):
                        sub_parts = sub_parts[:-1]
                    short_addr = ", ".join([title] + sub_parts[:3])
                    self._set_cache(cache_key, "reverse", {"address": short_addr})
                    return {
                        "lat": lat,
                        "lng": lng,
                        "address": short_addr,
                        "nearest_landmark": best_lm["name"] if best_lm else None,
                        "distance_km": round(min_dist_km, 2) if best_lm else None,
                        "source": "osm",
                    }
        except Exception as e:
            print(f"Nominatim reverse geocode notice: {e}")

        # 4. Offline / error fallback to local landmarks
        if best_lm and min_dist_km <= 0.4:
            fallback_addr = f"{best_lm['name']} ({best_lm['address']})"
        elif best_lm and min_dist_km <= 1.8:
            fallback_addr = f"Gần {best_lm['name']} (~{int(min_dist_km * 1000)}m)"
        else:
            fallback_addr = f"Vị trí trên bản đồ ({lat:.4f}, {lng:.4f})"

        return {
            "lat": lat,
            "lng": lng,
            "address": fallback_addr,
            "nearest_landmark": best_lm["name"] if best_lm else None,
            "distance_km": round(min_dist_km, 2) if best_lm else None,
            "source": "fallback",
        }


geocoding_service = GeocodingService()
