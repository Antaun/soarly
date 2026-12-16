# Soarly — True-Cost Flight Search & Deal-Optimization Agent

**Soarly** is an installable mobile **PWA** and full-stack flight deal-optimization web application that ranks live airfare options by **door-to-door true cost and itinerary risk**—combining verified live fares, confidence-tagged baggage and ground-transfer breakdowns, deterministic multi-factor scoring, transfer/arrival risk detection, optional **SerpApi Google Flights `price_insights`**, and automated fare-drop alerts under strict zero-fabrication guardrails.

Built with **React 19 + TypeScript + Tailwind CSS**, **FastAPI + SSE streaming**, live **Google Flights (`fli`)** data, optional **Duffel API v2** live checked-baggage enrichment, optional **SerpApi Google Flights `price_insights`**, optional explanation-only **Gemini 3.8 Flash**, **PostgreSQL** (`psycopg` v3) persistence, and one-click **Google Cloud Run** deployment.

---

## Screenshots

### Open-Sky Home Hero & Time-Aware Aerial Cabin Window (`Day` / `Dusk` / `Night`)
![Soarly Home Hero](docs/soarly-home.png)

### Live Expandable Flight Cards, 7-Day Fare Strip, Cost Audit & Boarding-Pass Trip Summary
![Soarly Results](docs/soarly-results.png)

### Scroll-Driven SVG Flight Path (Zero Animation Libraries)
![Soarly Scroll Flight Path](docs/soarly-flight-path.png)

### Tunable Guardrails, Deterministic Scoring Weights & Optional Integrations (Gemini / Duffel / SerpApi)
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
| **Confidence-Based True-Cost Ledger** | Clickbait base fares hiding baggage and transfer fees | Every flight card separates **Verified**, **Estimated**, and **Unknown** costs, displays a **verified subtotal**, **cost-completeness indicator** (e.g. `100% verified` / `Missing bag price`), and explicit **Not included** disclosures |
| **Deterministic Scoring & Explanation-Only AI** | Opaque "Best" sorts or LLM-hallucinated picks | Currency-independent normalized scoring ($Score = w_p P + w_t T + w_b B + w_r R$) with tunable weight presets in Settings. Optional Gemini AI is strictly locked to **plain-English explanation** and can never invent prices or override winners |
| **Transfer & Arrival Risk Engine** | Cheap risky itineraries ranked first | Deterministic risk audit flags **unprotected split tickets**, **baggage recheck**, **immigration/visa risk**, **airport changes**, **overnight layovers**, and **tight connections**, and automatically demotes high-risk trips from Best Pick |
| **Price Insights & Honest Price Context** | Unverified "Buy now" guesses | Optional **SerpApi Google Flights `price_insights`** (250 free/mo, 6h cache) surfaces Google's real `Low` / `Typical` / `High` range and ~60-day history; unconfigured fallback reports honest **Price context** (`Below 30-day window` / `Near 30-day typical` / `Above 30-day window` / `Insufficient data`) |
| **Concurrent Optimization Angles & Multi-City** | One exact search per query | Streams **exact dates**, **±3-day midweek shifts**, **nearby origin hubs** (`SHJ` / `DXB` / `DWC` / `AUH`), **round-trip vs. 2× one-way splits**, and **2–5 leg multi-city** stitching |
| **Automated Fare-Drop Alerts** | Generic promo emails | Stateless Cloud Scheduler trigger (`POST /api/alerts/check-due` with `SOARLY_CRON_SECRET` & PostgreSQL `FOR UPDATE SKIP LOCKED` idempotency) + local dev scheduler, with **in-app banners + desktop Web Notifications** |
| **Tactile Boarding-Pass UI & Mobile PWA** | Generic tables and desktop-only layouts | **Warm Boarding-Pass Paper** theme (`#FBF9F6` / `#03195B` / `#FFA45C`), clickable **expandable flight cards**, navy boarding-pass trip summary with perforated tear line, aligned desktop/mobile navigation, and standalone **Add to Home Screen** PWA |
| **Production-Ready Cloud Run & Security** | Fragile container disk files or exposed keys | Stateless dynamic `$PORT` container, dual-backend **PostgreSQL (`DATABASE_URL`) / local atomic JSON**, `SOARLY_ACCESS_CODE` 30-day HttpOnly cookie gate, redacted env-var secrets, and security headers |

---

## System Architecture

```mermaid
flowchart LR
    UI["React + Vite + Tailwind PWA<br/>(HomeFlightStory, AircraftWindow, SearchBar, Expandable Flight Cards, TripSummaryPanel)"]
    LS["Per-Device localStorage<br/>(Display & Form Preferences)"]
    CRON["Google Cloud Scheduler<br/>(X-Soarly-Cron-Secret)"]
    API["Stateless FastAPI on Cloud Run (backend/main.py)<br/>REST + SSE Streaming + Passcode Gate + Redacted Secrets"]
    OPT["Optimization Engine (backend/optimizer.py)<br/>Exact / ±3d / Nearby / Split / Multi-City"]
    SCORE["Deterministic Scorer (backend/scoring.py)<br/>Normalized Price, Time, Baggage & Risk Weights"]
    RISK["Transfer & Arrival Risk (backend/risk.py)<br/>Split-Ticket, Recheck, Visa, Overnight & Tight-Transfer Guardrails"]
    BAG["Baggage & Cost Ledger (backend/baggage.py)<br/>Verified / Estimated / Unknown Cost Items & Overrides"]
    DUF["Duffel API v2 Client (backend/duffel_client.py)<br/>Optional Live Checked-Bag & Fare-Family Enrichment"]
    SERP["SerpApi Client (backend/serpapi_client.py)<br/>Optional Google Flights price_insights (6h TTL Cache)"]
    FC["Price Context Engine (backend/forecaster.py)<br/>Google 60d Range or Honest 30d Window Context"]
    AL["Idempotent Alert Runner (backend/alerts.py)<br/>FOR UPDATE SKIP LOCKED Claiming"]
    GFC["Google Flights Client (backend/google_flights_client.py)<br/>Live Search, Date Shifts & Booking Partners"]
    GEM["Explanation-Only AI (backend/ai_auditor.py)<br/>Optional Gemini 3.8 Flash Narrative (Cannot Override Picks)"]
    STORE["Dual-Backend Repository (backend/storage.py + backend/db.py)<br/>PostgreSQL (DATABASE_URL) in Prod · Atomic JSON in Local Dev"]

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
    API -->|"Desktop Web Notifications + In-App Banner"| UI
```

---

## Engineering Decisions & Tradeoffs

- **Confidence-Based True-Cost Breakdown & Risk Guardrails:** Rather than hiding uncertainty inside a single headline number, every itinerary exposes a structured cost ledger (`verified`, `estimated`, `unknown`), a `verified_subtotal`, a `cost_completeness_pct`, and an explicit `not_included` list (such as seat selection or unverified bag charges). `include_estimated_bag_fees` defaults to `false` so live fares are never inflated by static guesses; users can save custom per-airline overrides, enter checkout fees inline, or enable optional **Duffel API v2** live bag pricing. Separately, [backend/risk.py](backend/risk.py) evaluates unprotected self-transfers, bag recheck, immigration/visa requirements, airport changes, and overnight/tight connections, demoting high-risk trips from Best Pick.
- **Deterministic Optimizer First, Optional AI Explanation Second:** [backend/scoring.py](backend/scoring.py) ranks all candidate itineraries using currency-independent normalized metrics ($P$, $T$, $B$, $R$) weighted by user-configurable presets (**Balanced**, **Lowest Price**, **Fastest & Direct**, **Safest & Protected**). Optional Gemini integration ([backend/ai_auditor.py](backend/ai_auditor.py)) is strictly constrained to summarizing and explaining the already-chosen deterministic winners—if Gemini is disabled or unavailable, core ranking and recommendations work identically.
- **Honest Price Context + Optional SerpApi `price_insights`:** Forward 30-day date curves are not historical datasets. When `SERPAPI_API_KEY` is configured and enabled, [backend/serpapi_client.py](backend/serpapi_client.py) fetches Google Flights' native `price_insights` (`price_level`, `typical_price_range`, and ~60-day `price_history`) with a 6-hour in-memory cache to protect the 250/month free tier. When unconfigured, [backend/forecaster.py](backend/forecaster.py) reports honest **Price context** (`Below 30-day window`, `Near 30-day typical`, `Above 30-day window`, or `Insufficient data`) and never claims `"high"` confidence without recorded observations.
- **Stateless Web Tier & Decoupled Alert Scheduling:** When `DATABASE_URL` is set (e.g., free-tier **Neon** or **Supabase** PostgreSQL), shared state (`fare_alerts`, `price_snapshots`, `search_history`, and non-secret `app_settings`) persists in PostgreSQL via a pooled `psycopg` v3 repository ([backend/db.py](backend/db.py)), while local dev falls back automatically to zero-config atomic JSON (`os.replace`). Secrets (`GEMINI_API_KEY`, `DUFFEL_API_TOKEN`, `SERPAPI_API_KEY`, `SOARLY_ACCESS_CODE`, `SOARLY_CRON_SECRET`) are strictly environment-managed and redacted from API responses and Postgres rows. The in-process scheduler auto-disables on Cloud Run (`K_SERVICE` or `SOARLY_DISABLE_SCHEDULER=1`), where **Google Cloud Scheduler** triggers `POST /api/alerts/check-due` with `SELECT ... FOR UPDATE SKIP LOCKED` claiming.
- **Zero-Library Scroll Animation:** Below the fold on the homepage only (`isHomeMode`), [HomeFlightStory.tsx](frontend/src/components/HomeFlightStory.tsx) draws an SVG cubic Bezier curve measured from real card layout coordinates, revealed via an SVG `<mask>` and `requestAnimationFrame` with full `prefers-reduced-motion` support and zero impact on search results.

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
| `POST` | `/api/alerts/check-due` | Evaluate all due active alerts (for Google Cloud Scheduler) |
| `GET` | `/api/airports` / `/api/airlines` | Search airport IATA codes and supported carrier rules |
| `GET` | `/api/baggage-policies` | Retrieve carrier baggage allowance directory |
| `GET` / `PUT` | `/api/settings` | Read/update defaults, scoring weights, guardrails, and optional keys |
| `POST` | `/api/settings/test-serpapi` | Verify SerpApi key & remaining monthly quota (zero-credit check) |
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
   - `SERPAPI_API_KEY` — optional SerpApi key for Google Flights `price_insights` (250 free searches/month, 6h cache)
   - `GEMINI_API_KEY` — optional Gemini 3.8 Flash explanation-only narrative
   - `DUFFEL_API_TOKEN` — optional Duffel API v2 live checked-bag pricing
   - *(Note: the in-process scheduler auto-disables on Cloud Run when `K_SERVICE` is present, or explicitly via `SOARLY_DISABLE_SCHEDULER=1`.)*
4. *(Optional, Free Tier)* In **Google Cloud Console → Cloud Scheduler → Create Job**, schedule an HTTP `POST` to `https://<your-service>.run.app/api/alerts/check-due` (e.g. every 30 minutes: `*/30 * * * *`) with header `X-Soarly-Cron-Secret: <SOARLY_CRON_SECRET>`.
5. Open your live Cloud Run URL on your phone:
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
All **45 unit tests** cover confidence-based true-cost breakdowns, transfer/arrival risk guardrails, deterministic currency-independent scoring, explanation-only Gemini lockouts, SerpApi `price_insights` parsing/caching and honest price-context fallbacks, baggage rules & custom overrides, split tickets, multi-city stitching, Duffel API v2 baggage matching, family passcode & cron-secret auth, redacted secrets & security headers, and PostgreSQL `FOR UPDATE SKIP LOCKED` alert claiming.
