"""Flask entry point for the S-Ride demonstration app."""

from flask import Flask, make_response, render_template

from database import DEMO_PASSWORD, DEMO_USERNAME, init_db
from sride.accounts import current_passenger, passenger_auth
from sride.fares import fare_routes
from sride.maps import map_routes
from sride.trips import trip_routes


app = Flask(__name__)
app.register_blueprint(passenger_auth)
app.register_blueprint(map_routes)
app.register_blueprint(fare_routes)
app.register_blueprint(trip_routes)


@app.get("/")
def index():
    response = make_response(render_template(
        "index.html",
        passenger=current_passenger(),
        demo_username=DEMO_USERNAME,
        demo_password=DEMO_PASSWORD,
    ))
    response.headers["Cache-Control"] = "no-store"
    return response


if __name__ == "__main__":
    init_db()
    print("S-Ride: http://127.0.0.1:5000")
    app.run(host="0.0.0.0", port=5000, debug=True)
