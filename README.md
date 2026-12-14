# Soarly — True-Cost Flight Search & Deal-Optimization Agent

**Soarly** is a local-first, full-stack flight search and deal-optimization web application that ranks live airfare options by **door-to-door true cost**—factoring in baggage allowances, nearby-airport ground transfers, ±3-day midweek shifts, split one-way tickets, 30-day price trend forecasts, and automated fare-drop alerts under strict zero-fabrication guardrails.

Built with **React 19 + TypeScript + Tailwind CSS**, **FastAPI + SSE streaming**, live **Google Flights (`fli`)** data, optional **Duffel API v2** live checked-baggage enrichment, and optional **Gemini 3.8 Flash** summary refinement.

---

## Screenshots

### Live Results, 7-Day Fare Strip & Door-to-Door Summary
![Soarly Results](docs/soarly-results.png)

### Scroll-Driven SVG Flight Path (Zero Animation Libraries)
![Soarly Scroll Flight Path](docs/soarly-flight-path.png)

### Tunable Guardrails, Duffel Live Baggage & Gemini AI Settings
![Soarly Settings](docs/soarly-settings.png)

### Responsive Mobile View (`< 900px`)
<p align="center">
  <img src="docs/soarly-mobile.png" alt="Soarly Mobile Home" width="320" />
</p>

---

## Why Soarly Stands Out

| Capability | Standard OTAs / Aggregators | Soarly |
|---|---|---|
| **Ranking & Transparency** | Clickbait base fares (often carry-on or under-seat only) | **Verified live fares** + explicit baggage allowance flags (`20kg incl.`, `Lite fare risk`, `Carry-on only · bag extra`), nearby-hub ground transfer costs, and optional live Duffel bag add-ons |
| **Concurrent Optimization Angles** | One exact search per query | Streams **exact dates**, **±3-day midweek shifts**, **nearby origin hubs** (`SHJ` / `DXB` / `DWC` / `AUH`), and **round-trip vs. 2× one-way split tickets** |
| **Multi-City Optimizer** | Single PNR only | Supports **2–5 chronological legs**, comparing single multi-city tickets against stitched separate one-ways with unprotected self-transfer warnings |
| **30-Day Price Trend Forecaster** | Opaque "good deal" badges | Combines **30-day live forward curves + locally recorded price snapshots** to compute `Buy now` / `Wait & track` / `Watch closely` signals and percentile rank |
| **Automated Fare-Drop Alerts** | Generic promo emails | Async FastAPI `lifespan` scheduler monitors saved routes on custom intervals and dispatches **in-app banners + desktop Web Notifications** |
| **Zero-Fabrication Guardrails** | Extrapolated or guessed add-ons | Never invents fares or schedules. Static bag estimates are **off by default** so headline totals are never inflated by inaccurate guesses; custom per-airline overrides and optional Duffel live bag prices apply transparently |
| **Custom Frontend Craft** | Generic search templates | Time-aware aligned aerial cabin window (`Day` / `Dusk` / `Night`), zero-library **SVG + `requestAnimationFrame`** scroll-driven flight path with `prefers-reduced-motion` support, and full desktop + mobile (`< 900px`) layouts |

---

## System Architecture

```mermaid
flowchart LR
    UI["React + Vite + Tailwind UI<br/>(HomeFlightStory, AircraftWindow, SearchBar, ComparisonTable, TripSummaryPanel)"]
    API["FastAPI Server (backend/main.py)<br/>REST + SSE Streaming + Lifespan Scheduler"]
    OPT["Optimization Engine (backend/optimizer.py)<br/>Exact / ±3d / Nearby / Split / Multi-City"]
    BAG["Baggage & Guardrails (backend/baggage.py)<br/>Allowance Flags, Custom Overrides & Carrier Extras"]
    DUF["Duffel API v2 Client (backend/duffel_client.py)<br/>Optional Live Checked-Bag & Fare-Family Enrichment"]
    FC["Price Forecaster (backend/forecaster.py)<br/>30d Forward Curve + Observed Snapshots"]
    AL["Alert Scheduler (backend/alerts.py)<br/>Interval Checks + Triggered Web Notifications"]
    GFC["Google Flights Client (backend/google_flights_client.py)<br/>Live Search, Date Shifts & Booking Partners"]
    GEM["AI Auditor (backend/ai_auditor.py)<br/>Optional Gemini 3.8 Flash / 3.5 Flash-Lite"]
    STORE["Atomic JSON Store (backend/storage.py)<br/>settings.json, search_history.json, price_history.json, alerts.json"]

    UI <-->|"SSE /api/search/stream & REST"| API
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

- **Local-First Architecture:** All settings, API tokens (optional Duffel / Gemini), search history, and price snapshots stay on disk in `data/*.json` using atomic `os.replace` writes—zero third-party database setup or credential leakage.
- **Honest Baggage Pricing (`include_estimated_bag_fees: false` by default):** Live testing showed Google Flights' search-page transport (`fli`) ignores the `bags` filter, and regional LCCs price 20 kg bags dynamically by route and date. Rather than inflating headline fares with inaccurate static guesses, Soarly displays exact verified live fares with clear allowance flags, lets you save custom per-airline overrides or enter checkout fees inline, and supports optional **Duffel API v2** live checked-bag enrichment when a token is configured.
- **Zero-Library Scroll Animation:** The homepage flight path uses a single absolutely positioned SVG cubic Bezier curve measured from real card layout coordinates (ignoring CSS transform offsets), revealed via an SVG `<mask>` driven by `requestAnimationFrame` with 12% per-frame easing and full `prefers-reduced-motion` support.

---

## API Overview

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/search` | Synchronous trip optimization returning `SearchResponse` |
| `POST` | `/api/search/stream` | SSE stream emitting `step`, `result`, and `error` events |
| `POST` | `/api/flight/booking-options` | On-demand live multi-platform partner quotes and handoff links |
| `GET` | `/api/price-history` | Query recorded verified route price snapshots |
| `GET` / `POST` | `/api/alerts` | List or create automated fare-drop alerts |
| `PATCH` / `DELETE` | `/api/alerts/{alert_id}` | Pause, resume, adjust target/interval, or delete an alert |
| `POST` | `/api/alerts/{alert_id}/check` | Run an immediate live evaluation for an alert |
| `GET` | `/api/airports` / `/api/airlines` | Search airport IATA codes and supported carrier rules |
| `GET` | `/api/baggage-policies` | Retrieve carrier baggage allowance directory |
| `GET` / `PUT` | `/api/settings` | Read/update tunable defaults, guardrails, and optional API tokens |
| `POST` | `/api/settings/test-duffel` | Verify Duffel API v2 token (zero-quota check) |
| `POST` | `/api/settings/test-gemini` | Verify Gemini API key connectivity |
| `GET` / `DELETE` | `/api/history` | List or remove saved searches |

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
.venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8765
```

### Run Tests
```bash
.venv/bin/pytest -v
```
All **28 unit tests** cover True-Cost baggage rules, custom overrides, layover guardrails, split tickets, multi-city stitching, Duffel API v2 baggage parsing/matching, price forecasting, alert evaluation, and Gemini error handling.
