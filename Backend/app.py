import os
from typing import Any

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from postgrest import APIError
from supabase import Client, create_client


load_dotenv()

app = Flask(__name__)

supabase: Client = create_client(
    os.environ["SUPABASE_URL"],
    os.environ["SUPABASE_PUBLISHABLE_KEY"],
)


@app.after_request
def add_cors_headers(response):
    """Allow browser clients hosted at any URL to call this API."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, X-User-Id"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return response


def database_error(error: APIError):
    return jsonify({"error": error.message}), 500


def get_user_id() -> str | None:
    """Read the caller's user id without authenticating the caller."""
    return request.args.get("user_id") or request.headers.get("X-User-Id")


@app.route("/", methods=["GET"])
def index():
    return jsonify({"message": "CampusConnect API", "status": "ok"})


@app.route("/api/events", methods=["GET"])
def list_events():
    """Browse events."""
    try:
        query = supabase.table("events").select("*")
        status = request.args.get("status")
        if status:
            query = query.eq("status", status)
        response = query.execute()
        return jsonify(response.data), 200
    except APIError as error:
        return database_error(error)


@app.route("/api/events/<event_id>", methods=["GET"])
def get_event(event_id: str):
    """Return one event and its organizer details."""
    try:
        event_response = (
            supabase.table("events").select("*").eq("id", event_id).limit(1).execute()
        )
        if not event_response.data:
            return jsonify({"error": "Event not found"}), 404

        event = event_response.data[0]
        organizer_response = (
            supabase.table("users")
            .select("id, email, role")
            .eq("id", event["organizer_id"])
            .limit(1)
            .execute()
        )
        event["organizer"] = (
            organizer_response.data[0] if organizer_response.data else None
        )
        return jsonify(event), 200
    except APIError as error:
        return database_error(error)


@app.route("/api/registrations", methods=["POST"])
def create_registration():
    """Register a user for an event; duplicate registrations return 409."""
    payload: dict[str, Any] = request.get_json(silent=True) or {}
    user_id = payload.get("user_id") or get_user_id()
    event_id = payload.get("event_id")

    if not user_id or not event_id:
        return jsonify({"error": "user_id and event_id are required"}), 400

    try:
        existing = (
            supabase.table("registrations")
            .select("id")
            .eq("user_id", user_id)
            .eq("event_id", event_id)
            .limit(1)
            .execute()
        )
        if existing.data:
            return jsonify({"error": "User is already registered for this event"}), 409

        event_response = (
            supabase.table("events").select("id").eq("id", event_id).limit(1).execute()
        )
        if not event_response.data:
            return jsonify({"error": "Event not found"}), 404

        response = (
            supabase.table("registrations")
            .insert({"user_id": user_id, "event_id": event_id})
            .execute()
        )
        return jsonify(response.data[0] if response.data else {}), 201
    except APIError as error:
        if getattr(error, "code", None) in {"23505", "409"}:
            return jsonify({"error": "User is already registered for this event"}), 409
        return database_error(error)


@app.route("/api/me/registrations", methods=["GET"])
def my_registrations():
    """Return registrations for user_id or the X-User-Id header."""
    user_id = get_user_id()
    if not user_id:
        return jsonify({"error": "Provide user_id as a query parameter or X-User-Id header"}), 400

    try:
        response = (
            supabase.table("registrations")
            .select("*")
            .eq("user_id", user_id)
            .execute()
        )
        return jsonify(response.data), 200
    except APIError as error:
        return database_error(error)


@app.route("/api/events/<event_id>/registrations", methods=["GET"])
def event_registrations(event_id: str):
    """Return every registration for an event (no auth or ownership checks)."""
    try:
        event_response = (
            supabase.table("events").select("id").eq("id", event_id).limit(1).execute()
        )
        if not event_response.data:
            return jsonify({"error": "Event not found"}), 404

        response = (
            supabase.table("registrations")
            .select("*")
            .eq("event_id", event_id)
            .execute()
        )
        return jsonify(response.data), 200
    except APIError as error:
        return database_error(error)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "5000")), debug=False)
