# Soarly — True-Cost Flight Search & Deal-Optimization Agent

**Soarly** is an installable mobile **PWA** and full-stack flight deal-optimization web application that ranks live airfare options by **door-to-door true cost**—factoring in baggage allowances, nearby-airport ground transfers, ±3-day midweek shifts, split one-way tickets, 30-day price trend forecasts, and automated fare-drop alerts under strict zero-fabrication guardrails.

Built with **React 19 + TypeScript + Tailwind CSS**, **FastAPI + SSE streaming**, live **Google Flights (`fli`)** data, optional **Duffel API v2** live checked-baggage enrichment, optional **Gemini 3.8 Flash** summary refinement, and one-click **Google Cloud Run** deployment.

---

## Screenshots

### Open-Sky Home Hero & Time-Aware Aerial Cabin Window (`Day` / `Dusk` / `Night`)
![Soarly Home Hero](docs/soarly-home.png)

### Live Results, 7-Day Fare Strip & Door-to-Door Summary
![Soarly Results](docs/soarly-results.png)

### Scroll-Driven SVG Flight Path (Zero Animation Libraries)
![Soarly Scroll Flight Path](docs/soarly-flight-path.png)

### Tunable Guardrails, Duffel Live Baggage & Gemini AI Settings
![Soarly Settings](docs/soarly-settings.png)

### Installable Mobile PWA (`< 900px` — Home & Above-the-Fold Results)
<p align="center">
  <img src="docs/soarly-mobile-home.png" alt="Soarly Mobile Home PWA" width="300" />
  &nbsp;&nbsp;&nbsp;
  <img src="docs/soarly-mobile-results.png" alt="Soarly Mobile Results" width="300" />
</p>

---

## Why Soarly Stands Out

| Capability | Standard OTAs / Aggregators | Soarly |
|---|---|---|
| **Ranking & Transparency** | Clickbait base fares (often carry-on or under-seat only) | **Exact verified live fares** + explicit baggage allowance flags (`20kg incl.`, `Verify 20kg`, `Bag extra`), nearby-hub ground transfer costs, and optional live Duffel bag add-ons |
| **Concurrent Optimization Angles** | One exact search per query | Streams **exact dates**, **±3-day midweek shifts**, **nearby origin hubs** (`SHJ` / `DXB` / `DWC` / `AUH`), and **round-trip vs. 2× one-way split tickets** |
| **Multi-City Optimizer** | Single PNR only | Supports **2–5 chronological legs**, comparing single multi-city tickets against stitched separate one-ways with unprotected self-transfer warnings |
| **30-Day Price Trend Forecaster** | Opaque "good deal" badges | Combines **30-day live forward curves + locally recorded price snapshots** to compute `Buy now` / `Wait & track` / `Watch closely` signals and percentile rank |
| **Automated Fare-Drop Alerts** | Generic promo emails | Stateless Cloud Scheduler trigger (`POST /api/alerts/check-due` with `SOARLY_CRON_SECRET` & PostgreSQL `FOR UPDATE SKIP LOCKED` idempotency) + local dev scheduler, with **in-app banners + desktop Web Notifications** |
| **Installable Mobile PWA** | Desktop-first web tables | Standalone **Add to Home Screen** PWA (`manifest.webmanifest`, `sw.js`, iOS/Android icons, safe-area bottom nav, compact single-row scrollable filter rails, and per-device `localStorage` UI preferences) |
| **Production-Ready Cloud Run** | Complex OAuth or fragile disk files | Stateless dynamic `$PORT` container, dual-backend **PostgreSQL (`DATABASE_URL`) / local JSON** persistence, `SOARLY_ACCESS_CODE` 30-day HttpOnly cookie gate, and env-var secret injection (`GEMINI_API_KEY`, `DUFFEL_API_TOKEN`) |
| **Custom Frontend Craft** | Generic search templates | Custom Soarly wordmarks & app icons, pixel-aligned `Day`/`Dusk`/`Night` cabin window, and zero-library **SVG + `requestAnimationFrame`** scroll-driven flight path with `prefers-reduced-motion` support |

---

## System Architecture

```mermaid
flowchart LR
    UI["React + Vite + Tailwind PWA<br/>(HomeFlightStory, AircraftWindow, SearchBar, ComparisonTable, TripSummaryPanel)"]
    LS["Per-Device localStorage<br/>(Theme, Display & Form Preferences)"]
    CRON["Google Cloud Scheduler<br/>(X-Soarly-Cron-Secret)"]
    API["Stateless FastAPI on Cloud Run (backend/main.py)<br/>REST + SSE Streaming + Passcode Gate + Redacted Secrets"]
    OPT["Optimization Engine (backend/optimizer.py)<br/>Exact / ±3d / Nearby / Split / Multi-City"]
    BAG["Baggage & Guardrails (backend/baggage.py)<br/>Allowance Flags, Custom Overrides & Carrier Extras"]
    DUF["Duffel API v2 Client (backend/duffel_client.py)<br/>Optional Live Checked-Bag & Fare-Family Enrichment"]
    FC["Price Forecaster (backend/forecaster.py)<br/>30d Forward Curve + Observed Snapshots"]
    AL["Idempotent Alert Runner (backend/alerts.py)<br/>FOR UPDATE SKIP LOCKED Claiming"]
    GFC["Google Flights Client (backend/google_flights_client.py)<br/>Live Search, Date Shifts & Booking Partners"]
    GEM["AI Auditor (backend/ai_auditor.py)<br/>Optional Gemini 3.8 Flash / 3.5 Flash-Lite"]
    STORE["Dual-Backend Repository (backend/storage.py + backend/db.py)<br/>PostgreSQL (DATABASE_URL) in Prod · Atomic JSON in Local Dev"]

    UI <--> LS
    UI <-->|"SSE /api/search/stream & REST"| API
    CRON -->|"POST /api/alerts/check-due"| API
    API --> OPT
    API --> AL
    OPT --> GFC
    OPT --> BAG
    OPT --> DUF
    OPT --> FC
    OPT --> GEM
    OPT --> STORE
    FC --> STORE
    AL --> OPT
    AL --> STORE
    API -->|"Desktop Web Notifications + In-App Banner"| UI
```

---

## Engineering Decisions & Tradeoffs

- **Stateless Web Tier & Clear Data Ownership:** When `DATABASE_URL` is configured (e.g., free-tier **Neon** or **Supabase** PostgreSQL), all shared state (`fare_alerts`, `price_snapshots`, `search_history`, and non-secret `app_settings`) persists in PostgreSQL via a pooled `psycopg` v3 repository ([backend/db.py](backend/db.py)), while local dev without `DATABASE_URL` falls back automatically to zero-config atomic JSON (`os.replace`). Secrets (`GEMINI_API_KEY`, `DUFFEL_API_TOKEN`, `SOARLY_ACCESS_CODE`, `SOARLY_CRON_SECRET`) are strictly environment-managed and never written to PostgreSQL or echoed in HTTP responses. Per-device UI defaults and form state remain in `localStorage`.
- **Decoupled, Idempotent Alert Scheduling:** The in-process FastAPI `lifespan` scheduler automatically disables itself on Cloud Run (`K_SERVICE` detected or `SOARLY_DISABLE_SCHEDULER=1`). Production alert checks are driven externally by **Google Cloud Scheduler** calling `POST /api/alerts/check-due` with `X-Soarly-Cron-Secret`. Due alerts are claimed atomically via `SELECT ... FOR UPDATE SKIP LOCKED` with a 5-minute `locked_until` TTL so concurrent Cloud Run instances never double-evaluate an alert.
- **Honest Baggage Pricing (`include_estimated_bag_fees: false` by default):** Live testing confirmed Google Flights' search-page transport (`fli`) ignores the `bags` filter, and regional LCCs price 20 kg bags dynamically by route and date. Rather than inflating headline fares with inaccurate static guesses, Soarly displays exact verified live fares with clear allowance flags, lets you save custom per-airline overrides or enter checkout fees inline, and supports optional **Duffel API v2** live checked-bag enrichment when a token is configured.
- **Zero-Library Scroll Animation:** The homepage flight path uses a single absolutely positioned SVG cubic Bezier curve measured from real card layout coordinates (ignoring CSS transform offsets), revealed via an SVG `<mask>` driven by `requestAnimationFrame` with 12% per-frame easing and full `prefers-reduced-motion` support.

---

## API Overview

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check (always open for Cloud Run probes) |
| `GET` / `POST` | `/api/auth/status`, `/api/auth/unlock` | Optional family passcode gate (`SOARLY_ACCESS_CODE`) |
| `POST` | `/api/search` | Synchronous trip optimization returning `SearchResponse` |
| `POST` | `/api/search/stream` | SSE stream emitting `step`, `result`, and `error` events |
| `POST` | `/api/flight/booking-options` | On-demand live multi-platform partner quotes and handoff links |
| `GET` | `/api/price-history` | Query recorded verified route price snapshots |
| `GET` / `POST` | `/api/alerts` | List or create automated fare-drop alerts |
| `PATCH` / `DELETE` | `/api/alerts/{alert_id}` | Pause, resume, adjust target/interval, or delete an alert |
| `POST` | `/api/alerts/{alert_id}/check` | Run an immediate live evaluation for an alert |
| `POST` | `/api/alerts/check-due` | Evaluate all due active alerts (ideal for Google Cloud Scheduler) |
| `GET` | `/api/airports` / `/api/airlines` | Search airport IATA codes and supported carrier rules |
| `GET` | `/api/baggage-policies` | Retrieve carrier baggage allowance directory |
| `GET` / `PUT` | `/api/settings` | Read/update tunable defaults, guardrails, and optional API tokens |
| `POST` | `/api/settings/test-duffel` | Verify Duffel API v2 token (zero-quota check) |
| `POST` | `/api/settings/test-gemini` | Verify Gemini API key connectivity |
| `GET` / `DELETE` | `/api/history` | List or remove saved searches |

---

## Deploying to Google Cloud Run (Free Tier + Mobile PWA)

1. In **Google Cloud Console → Cloud Run → Create Service**, select **Continuously deploy from a repository (GitHub)** and choose **Build Type: Dockerfile** (`/Dockerfile`).
2. Select a Tier 1 free-tier region (e.g., `europe-west1`), **Request-based billing**, **Min instances: `0`**, **Max instances: `2`**, **Container port: `8080`**, **Request timeout: `300s`**, and **Allow unauthenticated invocations**.
3. Under **Containers → Variables & Secrets**, configure:
   - `DATABASE_URL` — PostgreSQL connection string (e.g., free-tier **Neon** or **Supabase** Postgres; tables auto-create on first boot)
   - `SOARLY_CRON_SECRET` — shared secret for Google Cloud Scheduler calling `POST /api/alerts/check-due`
   - `SOARLY_ACCESS_CODE` — optional shared family passcode (30-day HttpOnly session cookie)
   - `GEMINI_API_KEY` — optional Gemini 3.8 Flash recommendation audit
   - `DUFFEL_API_TOKEN` — optional Duffel API v2 live checked-bag pricing
   - *(Note: the in-process scheduler auto-disables on Cloud Run when `K_SERVICE` is present, or explicitly via `SOARLY_DISABLE_SCHEDULER=1`.)*
4. *(Optional, Free Tier)* In **Google Cloud Console → Cloud Scheduler → Create Job**, schedule an HTTP `POST` to `https://<your-service>.run.app/api/alerts/check-due` (e.g. every 30 minutes: `*/30 * * * *`) with header `X-Soarly-Cron-Secret: <SOARLY_CRON_SECRET>`.
5. Open the live `https://...run.app` URL on your phone:
   - **iPhone (Safari):** Tap **Share → Add to Home Screen**
   - **Android (Chrome):** Tap **Install app** (or `⋮ → Add to Home screen`)

---

## Running Locally

### Option 1: Docker (One Command)
```bash
docker build -t soarly .
docker run -p 8765:8765 -v "$(pwd)/data:/app/data" soarly
```
Then open **http://127.0.0.1:8765**.

### Option 2: Local Dev (Python 3.12+ & Node.js 20+)
```bash
# 1. Build the React frontend
cd frontend
npm ci
npm run build
cd ..

# 2. Start the FastAPI server (serves API + built SPA)
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8765
```

### Run Tests
```bash
.venv/bin/python -m pytest -v
```
All **36 unit tests** cover True-Cost baggage rules, custom overrides, layover guardrails, split tickets, multi-city stitching, Duffel API v2 baggage parsing/matching, family passcode & cron-secret auth, redacted secrets & security headers, PostgreSQL `FOR UPDATE SKIP LOCKED` alert claiming, decoupled Cloud Run scheduler behavior, price forecasting, and Gemini error handling.
