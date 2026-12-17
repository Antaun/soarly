# Soarly — True-Cost Flight Search

**Soarly** is a flight search web app and installable mobile PWA that compares live flights by **real door-to-door trip cost and connection risk**—not clickbait base fares.

### Why Soarly Instead of Google Flights?
Google Flights shows raw ticket prices and leaves you to do the rest across 10 tabs. **Soarly makes the decision in one search, then hands you straight to the airline to book:**
- **Multi-angle search in one click:** Runs your main airport, nearby airports (with taxi cost and drive time), ±3 nearby dates, and round-trip vs. two one-way tickets in parallel instead of 6–10 manual searches.
- **Baggage-trap protection:** Flags cabin-only and missing-bag LCC fares upfront, factors estimated bag cost (scaled by passenger count) into ranking, and separates **Verified**, **Estimated**, and **Unknown** costs so you aren't surprised at checkout.
- **Transfer & connection risk guardrails:** Flags unprotected split tickets, bag recheck, airport changes, and overnight/tight layovers—and refuses to crown a risky trip as your #1 **Best** pick.
- **Your standing rules, remembered:** Saves your home airport, baggage needs, nearby-airport transfer costs, layover limits, and ranking preference so you don't re-filter every search—and tracks total trip cost drops via alerts.

---

## Screenshots

### Desktop Home & Time-Aware Cabin Window
![Soarly Home](docs/soarly-home.png)

### Live Search Results, 7-Day Fare Strip, Cost Audit & Trip Summary
![Soarly Results](docs/soarly-results.png)

### Installable Mobile PWA (Home, Floating Trip Bar & Slide-Up Boarding-Pass Sheet)
<p align="center">
  <img src="docs/soarly-mobile-home.png" alt="Soarly Mobile Home" width="250" />
  &nbsp;&nbsp;
  <img src="docs/soarly-mobile-results.png" alt="Soarly Mobile Results" width="250" />
  &nbsp;&nbsp;
  <img src="docs/soarly-mobile-sheet.png" alt="Soarly Mobile Boarding-Pass Sheet" width="250" />
</p>

### Settings, Ranking Presets & Optional Integrations
![Soarly Settings](docs/soarly-settings.png)

---

## How True-Cost Comparison Works

Every flight card separates costs into three explicit states instead of hiding assumptions inside one number:
- **Verified:** Directly returned by the flight provider or live airline baggage quote.
- **Estimated:** Calculated from a documented rule (e.g., nearby-airport ground transfer or a user-entered carrier bag override).
- **Unknown:** Cannot be confirmed from the provider and is flagged explicitly (e.g., `Missing bag price`) rather than guessed.

### Example Comparison (`SHJ → COK`, 20 kg Checked Bag)

| Itinerary | Base Fare | 20 kg Checked Bag | Ground Transfer | Verified Subtotal | Cost Audit |
|---|---|---|---|---|---|
| **Air Arabia** (`SHJ → COK`, Non-stop) | AED 940 *(Verified)* | Extra *(Unknown)* | AED 0 *(Verified)* | **AED 940** | `Missing bag price` — verify add-on before booking |
| **Emirates** (`DXB → COK`, Non-stop) | AED 1,420 *(Verified)* | Included *(Verified)* | AED 120 *(Estimated)* | **AED 1,420** | `100% verified` airfare + bag; taxi estimated |
| **Split 2× One-Way** (Mixed carriers) | AED 880 *(Verified)* | Extra *(Unknown)* | AED 0 *(Verified)* | **AED 880** | **High risk:** Unprotected self-transfer, bag recheck required |

---

## What Soarly Does

- **Confidence-Based Cost Breakdown:** Every itinerary displays its verified subtotal, cost-completeness score, and explicit **Not included** disclosures (such as seat selection or unverified bag charges).
- **Transfer & Arrival Risk Detection:** Flags unprotected split tickets, checked-bag recheck requirements, immigration/visa exposure, airport changes, overnight layovers, and tight connections—automatically demoting high-risk itineraries from the **Best** pick.
- **Deterministic Multi-Factor Ranking:** Ranks flights using currency-independent normalized weights across price, travel time, baggage, and itinerary risk, with presets in Settings (**Balanced**, **Lowest Price**, **Fastest & Direct**, **Safest & Protected**). When bag fees are unknown, ranking internally adds documented carrier bag estimates (scaled by passenger count) and labels those cards **"Ranked with est. bag fee"** while keeping displayed fares uninflated. Optional Gemini AI is strictly limited to plain-English explanations and can never invent prices or override ranked winners.
- **Multi-Angle Live Search:** Checks exact dates, ±3-day midweek shifts, nearby origin airports (`SHJ` / `DXB` / `DWC` / `AUH`), round-trip vs. 2× one-way splits, and 2–5 leg multi-city routes in parallel, deduplicating repetitive same-airline/same-price rows from top picks.
- **Honest Price Context & On-Demand Partner Quotes:** When configured with a free SerpApi key, Soarly can display Google Flights' `Low` / `Typical` / `High` range, ~60-day history (when enabled in Settings), and on-demand live airline + OTA partner prices via the **"Check partner prices"** button (6-hour cache per itinerary). Without SerpApi, Soarly shows honest **Price context** scoped by departure date, cabin, trip type, and passenger count.
- **Automated Fare-Drop Alerts:** Track any route's door-to-door total with scheduled background checks, in-app banners, and desktop notifications.
- **Installable Mobile PWA:** Responsive mobile layout with an expanding rounded-full bottom dock, floating trip summary bar, slide-up boarding-pass sheet, and Add-to-Home-Screen support on iOS and Android.

---

## Data Sources & Limitations

| Source | Role | Notes & Limitations |
|---|---|---|
| **Google Flights (`fli`)** | Primary live fares, schedules, 30-day date curves, and booking partner links | Free and live, but Google's search transport does not reliably return paid checked-bag add-on prices for regional LCCs. Soarly flags missing bag prices rather than fabricating them. |
| **Duffel API v2** *(Optional)* | Live airline checked-bag add-ons & fare families | Requires a `DUFFEL_API_TOKEN`. Sandboxed/live tokens enrich matching flights with verified baggage pricing. |
| **SerpApi Google Flights** *(Optional)* | Historical 60-day price curve & `Low` / `Typical` / `High` range | Free tier provides 250 searches/month; Soarly caches results for 6 hours per route/date to stay within quota. |
| **Gemini 3.8 Flash** *(Optional)* | Plain-English itinerary explanation | Off by default. Cannot invent prices, modify baggage rules, or change deterministic rankings. |

---

## Architecture & Engineering Notes

```mermaid
flowchart LR
    UI["React 19 + TypeScript + Tailwind PWA"]
    LS["Per-Device localStorage<br/>(Display & Form Preferences)"]
    CRON["Google Cloud Scheduler<br/>(X-Soarly-Cron-Secret)"]
    API["FastAPI on Cloud Run (backend/main.py)<br/>REST, SSE Stream, Rate-Limited Auth & JSON Logs"]
    OPT["Optimizer (backend/optimizer.py)<br/>Exact / ±3d / Nearby / Split / Multi-City"]
    SCORE["Deterministic Scorer (backend/scoring.py)"]
    RISK["Transfer Risk Engine (backend/risk.py)"]
    BAG["Baggage & Cost Ledger (backend/baggage.py)"]
    DUF["Duffel v2 Client (backend/duffel_client.py)"]
    SERP["SerpApi Client (backend/serpapi_client.py)"]
    FC["Price Context (backend/forecaster.py)"]
    AL["Idempotent Alert Runner (backend/alerts.py)"]
    GFC["Google Flights Client (backend/google_flights_client.py)"]
    GEM["Explanation-Only AI (backend/ai_auditor.py)"]
    STORE["Repository (backend/storage.py + backend/db.py)<br/>PostgreSQL in Prod · Atomic JSON Locally"]

    UI <--> LS
    UI <-->|"SSE /api/search/stream & REST"| API
    CRON -->|"POST /api/alerts/check-due"| API
    API --> OPT
    API --> AL
    OPT --> GFC
    OPT --> BAG
    OPT --> DUF
    OPT --> RISK
    OPT --> SCORE
    OPT --> FC
    FC --> SERP
    OPT --> GEM
    OPT --> STORE
    FC --> STORE
    AL --> OPT
    AL --> STORE
```

- **Stateless Web Tier & Neon PostgreSQL Persistence:** Soarly runs on **Neon Serverless PostgreSQL** via a pooled `psycopg` v3 repository ([backend/db.py](backend/db.py)) using Neon's `-pooler` `DATABASE_URL` (auto-creating `app_settings`, `search_history`, `price_snapshots`, and `fare_alerts` on startup). Local development automatically loads `DATABASE_URL` from `.env.local` (pulled via `neon deploy`), falling back to atomic JSON (`os.replace`) when no database is configured. Per-device display/form preferences stay in `localStorage`.
- **Decoupled, Idempotent Alert Checks:** The in-process scheduler auto-disables on Cloud Run (`K_SERVICE` or `SOARLY_DISABLE_SCHEDULER=1`). Production alert checks run via Google Cloud Scheduler calling `POST /api/alerts/check-due` (`X-Soarly-Cron-Secret`), claiming due alerts atomically via `SELECT ... FOR UPDATE SKIP LOCKED` with a 5-minute lock TTL.
- **Security & Container Hardening:** `SOARLY_ACCESS_CODE` gates all `/api/*` routes with an HMAC-SHA256 `HttpOnly` cookie and per-IP sliding-window brute-force rate limiting (`5` failed attempts / `15 min` → `429`) on both `/api/auth/unlock` and the `x-soarly-code` header, using the rightmost proxy-appended `X-Forwarded-For` IP. API keys (`GEMINI_API_KEY`, `DUFFEL_API_TOKEN`, `SERPAPI_API_KEY`) are environment-managed, never written to Postgres, and fully stripped (zero partial key hints) from all responses. Production disables `/docs` and `/openapi.json`, sends `Content-Security-Policy` and HTTPS `Strict-Transport-Security` headers, and runs the Docker container as non-root `appuser` from pinned `uv.lock` dependencies.
- **Structured Observability:** [backend/observability.py](backend/observability.py) emits single-line JSON metrics (`search_completed`, `search_failed`, `alert_check_batch`, `auth_unlock_rate_limited`) with latency, offer counts, verified-baggage %, and error types—automatically parsed into structured fields by Google Cloud Logging.

---

## API Overview

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check & active storage/scheduler status |
| `GET` / `POST` | `/api/auth/status`, `/api/auth/unlock` | Optional family passcode gate (rate-limited) |
| `POST` | `/api/search` | Synchronous flight search & true-cost ranking |
| `POST` | `/api/search/stream` | SSE stream emitting progress steps and final results |
| `POST` | `/api/flight/booking-options` | On-demand live booking partner quotes and handoff links |
| `GET` | `/api/price-history` | Recorded verified route price snapshots |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/alerts`, `/api/alerts/{alert_id}` | Manage fare-drop alerts |
| `POST` | `/api/alerts/{alert_id}/check`, `/api/alerts/check-due` | Immediate or scheduled alert evaluation |
| `GET` | `/api/airports`, `/api/airlines`, `/api/baggage-policies` | Airport autocomplete & carrier baggage directory |
| `GET` / `PUT` | `/api/settings` | Read/update defaults, scoring weights, and guardrails |
| `POST` | `/api/settings/test-serpapi`, `test-duffel`, `test-gemini` | Verify optional integration keys |
| `GET` / `DELETE` | `/api/history` | List or remove saved searches |

---

## Deploying to Google Cloud Run (Free Tier + Mobile PWA)

1. In **Google Cloud Console → Cloud Run → Create Service**, select **Continuously deploy from a repository (GitHub)** with **Build Type: Dockerfile** (`/Dockerfile`).
2. Choose a Tier 1 free-tier region (e.g., `europe-west1`), **Request-based billing**, **Min instances: `0`**, **Max instances: `2`**, **Container port: `8080`**, **Request timeout: `300s`**, and **Allow unauthenticated invocations**.
3. Under **Containers → Variables & Secrets**, configure:
   - `DATABASE_URL` — Neon pooled PostgreSQL connection string (`-pooler`, tables auto-create on startup)
   - `SOARLY_CRON_SECRET` — shared secret for Cloud Scheduler calling `POST /api/alerts/check-due`
   - `SOARLY_ACCESS_CODE` — shared family passcode (required to protect settings, history, alerts, and API quotas)
   - `SERPAPI_API_KEY` — optional SerpApi key for 60-day Google Flights price insights & on-demand partner quotes
   - `GEMINI_API_KEY` — optional Gemini 3.8 Flash explanation-only narrative
   - `DUFFEL_API_TOKEN` — optional Duffel API v2 live checked-bag pricing
4. *(Optional)* In **Cloud Scheduler → Create Job**, schedule an HTTP `POST` to `https://<your-service>.run.app/api/alerts/check-due` (e.g. `*/30 * * * *`) with header `X-Soarly-Cron-Secret: <SOARLY_CRON_SECRET>`.
5. Open your Cloud Run URL on your phone and tap **Share → Add to Home Screen** (iOS Safari) or **Install app** (Android Chrome).

---

## Running Locally

### Docker
```bash
docker build -t soarly .
docker run -p 8765:8765 -v "$(pwd)/data:/app/data" soarly
```
Open **http://127.0.0.1:8765**.

### Local Development (Python 3.12+ & Node.js 20+)
```bash
# 1. Optional: pull Neon Postgres DATABASE_URL into .env.local
neon deploy

# 2. Build the React frontend
cd frontend
npm ci
npm run build
cd ..

# 3. Start FastAPI (auto-loads .env.local and serves API + built SPA)
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8765
```

### Tests
```bash
.venv/bin/python -m pytest -v
```
**52 automated tests** cover true-cost confidence breakdowns, transfer/arrival risk guardrails, deterministic currency-independent scoring (including group passenger scaling), explanation-only AI lockouts, SerpApi `price_insights` & partner quotes, malformed provider payloads, unlock rate limiting, CSP/HSTS headers, structured JSON observability, PostgreSQL `FOR UPDATE SKIP LOCKED` alert claiming, and an end-to-end FastAPI search → SSE stream → booking options → alerts integration flow.
