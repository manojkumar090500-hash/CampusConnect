# CampusConnect API

Flask API for CampusConnect, backed by Supabase.

## Local development

```powershell
cd Backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env
flask --app app run --debug
```

The API is available at `http://127.0.0.1:5000/`.

## Deploy to Render

This repository includes [`render.yaml`](./render.yaml), which deploys the `Backend` directory as a Python web service using Gunicorn. In Render, create the service from this repository or use **New > Blueprint**. Set these secret environment variables when prompted:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`

The root health endpoint is `GET /` and returns a JSON status response.

## API routes

- `GET /api/events`
- `GET /api/events/<event_id>`
- `POST /api/registrations`
- `GET /api/me/registrations?user_id=<id>`
- `GET /api/events/<event_id>/registrations`
