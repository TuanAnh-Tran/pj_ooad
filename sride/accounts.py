"""Passenger accounts and browser sessions for S-Ride."""

from contextlib import closing
from functools import wraps
from hashlib import sha256
import re
import secrets
import sqlite3
import time

from flask import Blueprint, g, jsonify, make_response, request
from werkzeug.security import check_password_hash, generate_password_hash

from database import get_db


passenger_auth = Blueprint("passenger_auth", __name__, url_prefix="/api/passenger")
SESSION_COOKIE = "sride_passenger_session"
SESSION_LIFETIME = 7 * 24 * 60 * 60


def session_token_hash():
    token = request.cookies.get(SESSION_COOKIE)
    return sha256(token.encode()).hexdigest() if token else None


def current_passenger():
    token_hash = session_token_hash()
    if not token_hash:
        return None
    with closing(get_db()) as conn:
        return conn.execute("""
            SELECT p.id, p.username FROM passengers p
            JOIN passenger_sessions s ON s.passenger_id = p.id
            WHERE s.token_hash = ? AND s.expires_at > ?
        """, (token_hash, int(time.time()))).fetchone()


def passenger_required(view):
    @wraps(view)
    def authorized(*args, **kwargs):
        g.passenger = current_passenger()
        if g.passenger is None:
            return jsonify({"success": False, "message": "Vui lòng đăng nhập tài khoản hành khách."}), 401
        response = make_response(view(*args, **kwargs))
        response.headers["Cache-Control"] = "no-store"
        return response

    return authorized


def read_credentials():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return "", ""
    return data.get("username", ""), data.get("password", "")


def start_session(conn, passenger):
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    conn.execute("DELETE FROM passenger_sessions WHERE expires_at <= ? OR token_hash = ?", (now, session_token_hash()))
    conn.execute("""
        INSERT INTO passenger_sessions (token_hash, passenger_id, expires_at) VALUES (?, ?, ?)
    """, (sha256(token.encode()).hexdigest(), passenger["id"], now + SESSION_LIFETIME))
    response = jsonify({"success": True, "passenger": passenger})
    response.set_cookie(SESSION_COOKIE, token, max_age=SESSION_LIFETIME, httponly=True,
                        secure=request.is_secure, samesite="Lax")
    return response


@passenger_auth.post("/register")
def register():
    username, password = read_credentials()
    if not isinstance(username, str) or not re.fullmatch(r"[a-zA-Z0-9_]{3,24}", username.strip()):
        return jsonify({"success": False, "message": "Tên đăng nhập cần 3–24 chữ cái, chữ số hoặc dấu gạch dưới."}), 400
    if not isinstance(password, str) or not 8 <= len(password) <= 128:
        return jsonify({"success": False, "message": "Mật khẩu cần từ 8 đến 128 ký tự."}), 400

    username = username.strip().lower()
    password_hash = generate_password_hash(password)
    with closing(get_db()) as conn, conn:
        try:
            passenger_id = conn.execute("""
                INSERT INTO passengers (username, password_hash) VALUES (?, ?)
            """, (username, password_hash)).lastrowid
        except sqlite3.IntegrityError:
            return jsonify({"success": False, "message": "Tên đăng nhập này đã được sử dụng."}), 409
        return start_session(conn, {"id": passenger_id, "username": username}), 201


@passenger_auth.post("/login")
def login():
    username, password = read_credentials()
    if not isinstance(username, str) or not isinstance(password, str) or len(password) > 128:
        return jsonify({"success": False, "message": "Tên đăng nhập hoặc mật khẩu không đúng."}), 401

    with closing(get_db()) as conn, conn:
        passenger = conn.execute("SELECT * FROM passengers WHERE username = ?", (username.strip().lower(),)).fetchone()
        if passenger is None or not check_password_hash(passenger["password_hash"], password):
            return jsonify({"success": False, "message": "Tên đăng nhập hoặc mật khẩu không đúng."}), 401
        return start_session(conn, {"id": passenger["id"], "username": passenger["username"]})


@passenger_auth.post("/logout")
def logout():
    token_hash = session_token_hash()
    if token_hash:
        with closing(get_db()) as conn, conn:
            conn.execute("DELETE FROM passenger_sessions WHERE token_hash = ?", (token_hash,))
    response = jsonify({"success": True})
    response.delete_cookie(SESSION_COOKIE, httponly=True, secure=request.is_secure, samesite="Lax")
    return response
