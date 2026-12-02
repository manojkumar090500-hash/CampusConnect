import os

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from postgrest import APIError
from supabase import Client, create_client

load_dotenv()

app = Flask(__name__)

supabase_url = os.environ.get("SUPABASE_URL")
supabase_key = os.environ.get("SUPABASE_PUBLISHABLE_KEY")
supabase: Client | None = (
    create_client(supabase_url, supabase_key) if supabase_url and supabase_key else None
)


@app.after_request
def enable_cors(response):
    """Allow browser clients at any origin to call this public API."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return response


@app.get("/")
def index():
    return jsonify({"name": "CampusConnect API", "status": "ok"})


def database():
    if supabase is None:
        return None, (jsonify({"error": "Supabase is not configured. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY."}), 500)
    return supabase, None


def db_error(error: APIError):
    """Return the PostgREST error details needed to diagnose a failed request."""
    code = getattr(error, "code", None)
    if code == "23505":
        return jsonify({"error": "You are already registered for this event."}), 409
    details = {
        "error": "Database request failed.",
        "database_message": getattr(error, "message", str(error)),
    }
    if code:
        details["database_code"] = code
    hint = getattr(error, "hint", None)
    if hint:
        details["hint"] = hint
    return jsonify(details), 500


@app.get("/api/events")
def list_events():
    client, failure = database()
    if failure:
        return failure
    try:
        response = client.table("events").select("*").execute()
        return jsonify(response.data)
    except APIError as error:
        return db_error(error)


@app.get("/api/events/<event_id>")
def get_event(event_id):
    client, failure = database()
    if failure:
        return failure
    try:
        response = client.table("events").select("*").eq("id", event_id).maybe_single().execute()
        if response.data is None:
            return jsonify({"error": "Event not found."}), 404
        return jsonify(response.data)
    except APIError as error:
        return db_error(error)


@app.post("/api/registrations")
def create_registration():
    client, failure = database()
    if failure:
        return failure
    payload = request.get_json(silent=True) or {}
    user_id = payload.get("user_id")
    event_id = payload.get("event_id")
    if not user_id or not event_id:
        return jsonify({"error": "Both user_id and event_id are required."}), 400

    try:
        event_response = (
            client.table("events").select("id, capacity").eq("id", event_id).maybe_single().execute()
        )
        if event_response.data is None:
            return jsonify({"error": "Event not found."}), 404

        existing = (
            client.table("registrations")
            .select("id")
            .eq("user_id", user_id)
            .eq("event_id", event_id)
            .maybe_single()
            .execute()
        )
        if existing.data:
            return jsonify({"error": "You are already registered for this event."}), 409

        capacity = event_response.data.get("capacity")
        if capacity is not None:
            count_response = (
                client.table("registrations")
                .select("id", count="exact")
                .eq("event_id", event_id)
                .execute()
            )
            if count_response.count is not None and count_response.count >= capacity:
                return jsonify({"error": "This event is full."}), 409

        created = (
            client.table("registrations")
            .insert({"user_id": user_id, "event_id": event_id})
            .execute()
        )
        return jsonify(created.data[0]), 201
    except APIError as error:
        return db_error(error)


@app.get("/api/me/registrations")
def my_registrations():
    """List registrations for the supplied user_id (there is no login/auth)."""
    client, failure = database()
    if failure:
        return failure
    user_id = request.args.get("user_id")
    if not user_id:
        return jsonify({"error": "Pass user_id as a query parameter."}), 400
    try:
        response = (
            client.table("registrations")
            .select("*, events(*)")
            .eq("user_id", user_id)
            .execute()
        )
        return jsonify(response.data)
    except APIError as error:
        return db_error(error)


@app.get("/api/events/<event_id>/registrations")
def event_registrations(event_id):
    """List attendees; public because this app intentionally has no authorization."""
    client, failure = database()
    if failure:
        return failure
    try:
        event = client.table("events").select("id").eq("id", event_id).maybe_single().execute()
        if event.data is None:
            return jsonify({"error": "Event not found."}), 404
        response = (
            client.table("registrations")
            .select("*, users(id, email, role)")
            .eq("event_id", event_id)
            .execute()
        )
        return jsonify(response.data)
    except APIError as error:
        return db_error(error)


if __name__ == "__main__":
    app.run(debug=True)
