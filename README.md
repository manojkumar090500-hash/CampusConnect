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

## React app

```powershell
cd Frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Set `VITE_API_URL` to the deployed Flask URL when deploying the frontend. The app polls the API every 12 seconds for shared updates. Use an existing row's UUID from `public.users` as the current profile ID; role switching is a UI mode and does not authenticate or authorize users.

### Deploy the frontend to Vercel

Create a Vercel project from this repository and set **Root Directory** to `Frontend`. The included `Frontend/vercel.json` configures the Vite build, `dist` output, and SPA fallback. Add this project environment variable for Production (and Preview if those deployments should also call Render):

```text
VITE_API_URL=https://<your-render-service>.onrender.com
```

Use the exact HTTPS **onrender.com** service URL shown in the Render dashboard, without a trailing slash. `Frontend/.env.production.example` is a template only, and production builds reject that placeholder. Vercel environment variables are applied at build time, so redeploy after changing the value. Local development keeps using `http://127.0.0.1:5000` when `VITE_API_URL` is not set. Production builds reject a missing or non-HTTPS API URL instead of silently calling localhost.

### Supabase setup for safe seat management

Apply [`Backend/migrations/001_atomic_event_registrations.sql`](Backend/migrations/001_atomic_event_registrations.sql) in the Supabase SQL editor. It adds four transaction functions to the existing tables. The registration function locks the event row, checks its status and current registration count, then inserts the registration inside one transaction. This prevents duplicate registrations and overbooking when requests arrive together. The Flask API uses those functions for register, deregister, event updates, and event deletion.

The configured Supabase project currently returns `events(id, title, capacity, organizer_id, status)`, `registrations(id, event_id, user_id, created_at)`, and `users(id, email, role)`. The API and migration use those names. The migration assumes capacity is an integer and IDs are UUIDs.

The existing publishable key must have the Supabase table/function access required by the current backend. As requested, this app does not add authentication; organizer actions are consequently UI-level role switching and are not an authorization boundary.
