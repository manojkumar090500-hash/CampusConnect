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
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
    return response


def database_error(error: APIError):
    code = getattr(error, "code", None)
    message = getattr(error, "message", str(error))
    if code == "PGRST202" or "register_for_event" in message:
        return jsonify({
            "error": "Registration database setup is missing. Apply Backend/migrations/001_atomic_event_registrations.sql in the Supabase SQL editor, then retry."
        }), 503
    if code in {"23505", "P0001", "23514"}:
        return jsonify({"error": message}), 409
    return jsonify({"error": message}), 500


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


@app.route("/api/events", methods=["POST"])
def create_event():
    payload: dict[str, Any] = request.get_json(silent=True) or {}
    title = payload.get("title") or payload.get("name")
    required = ("capacity", "organizer_id")
    missing = [field for field in required if payload.get(field) in (None, "")]
    if not title:
        missing.insert(0, "title")
    if missing:
        return jsonify({"error": f"Required fields: {', '.join(missing)}"}), 400
    try:
        event_data = {
            "title": title,
            "capacity": payload["capacity"],
            "organizer_id": payload["organizer_id"],
            "status": payload.get("status", "open"),
        }
        response = supabase.table("events").insert(event_data).execute()
        return jsonify(response.data[0] if response.data else {}), 201
    except APIError as error:
        return database_error(error)


@app.route("/api/events/<event_id>", methods=["PATCH"])
def update_event(event_id: str):
    payload: dict[str, Any] = request.get_json(silent=True) or {}
    allowed = {key: value for key, value in payload.items() if key in {"title", "capacity", "status"}}
    if "name" in payload and "title" not in allowed:
        allowed["title"] = payload["name"]
    if not allowed:
        return jsonify({"error": "No editable event fields supplied"}), 400
    try:
        result = supabase.rpc("update_event_fields", {
            "p_event_id": event_id, "p_fields": allowed
        }).execute().data
        if not result:
            return jsonify({"error": "Event not found"}), 404
        if isinstance(result, list):
            result = result[0] if result else None
        return jsonify(result or {}), 200
    except APIError as error:
        return database_error(error)


@app.route("/api/events/<event_id>", methods=["DELETE"])
def delete_event(event_id: str):
    try:
        deleted = supabase.rpc("delete_event_with_registrations", {"p_event_id": event_id}).execute().data
        if not deleted:
            return jsonify({"error": "Event not found"}), 404
        return jsonify({"deleted": True}), 200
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
        response = supabase.rpc("register_for_event", {
            "p_user_id": user_id, "p_event_id": event_id
        }).execute()
        result = response.data
        if isinstance(result, list):
            result = result[0] if result else {}
        return jsonify(result or {}), 201
    except APIError as error:
        code = getattr(error, "code", None)
        message = getattr(error, "message", str(error))
        if code in {"23505", "P0001"}:
            status_code = 409
            if "not found" in message.lower(): status_code = 404
            return jsonify({"error": message}), status_code
        return database_error(error)


@app.route("/api/registrations", methods=["DELETE"])
def delete_registration():
    payload: dict[str, Any] = request.get_json(silent=True) or {}
    user_id = payload.get("user_id") or get_user_id()
    event_id = payload.get("event_id")
    if not user_id or not event_id:
        return jsonify({"error": "user_id and event_id are required"}), 400
    try:
        response = supabase.rpc("unregister_from_event", {
            "p_user_id": user_id, "p_event_id": event_id
        }).execute()
        return jsonify({"deleted": bool(response.data)}), 200
    except APIError as error:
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

        response = supabase.table("registrations").select("*").eq("event_id", event_id).execute()
        registrations = response.data
        user_ids = list({row.get("user_id") for row in registrations if row.get("user_id")})
        users = []
        if user_ids:
            users = supabase.table("users").select("id, email, role").in_("id", user_ids).execute().data
        users_by_id = {str(user.get("id")): user for user in users}
        return jsonify([{**row, "user": users_by_id.get(str(row.get("user_id")))} for row in registrations]), 200
    except APIError as error:
        return database_error(error)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "5000")), debug=False)
