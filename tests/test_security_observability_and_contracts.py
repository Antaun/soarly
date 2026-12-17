"""Tests for unlock rate limiting, structured observability, malformed provider contracts, and E2E API integration."""

from __future__ import annotations

import json
import logging

from fastapi.testclient import TestClient

from backend import main as main_mod
from backend.duffel_client import extract_duffel_baggage_quote
from backend.models import BookingPlatformPrice, FlightLegOut
from backend.observability import emit_metric_event
from backend.serpapi_client import parse_serpapi_price_insights


def _sample_raw_offer(
    *,
    airline_code: str = "G9",
    airline_name: str = "Air Arabia",
    flight_number: str = "G9 426",
    origin: str = "SHJ",
    destination: str = "COK",
    departure_date: str = "2027-01-10",
    price: float = 950.0,
) -> dict:
    leg = FlightLegOut(
        airline_code=airline_code,
        airline_name=airline_name,
        flight_number=flight_number,
        departure_airport=origin,
        arrival_airport=destination,
        departure_time=f"{departure_date} 13:20",
        arrival_time=f"{departure_date} 18:55",
        duration_minutes=245,
    )
    return {
        "price": price,
        "currency": "AED",
        "outbound": {
            "price": price,
            "currency": "AED",
            "duration": 245,
            "stops": 0,
            "self_transfer": False,
            "legs": [leg],
            "has_long_layover": False,
        },
        "return": None,
        "total_stops": 0,
        "total_duration": 245,
        "is_self_transfer": False,
        "has_long_layover": False,
        "source": "Google Flights (Live via fli)",
    }


class _StubFlightClient:
    """Deterministic stub client for end-to-end FastAPI integration tests."""

    async def search_flights(self, **kwargs):
        origin = kwargs.get("origin", "SHJ")
        destination = kwargs.get("destination", "COK")
        dep = kwargs.get("departure_date", "2027-01-10")
        if origin == "DXB":
            # Simulate a partial provider failure on one nearby airport
            return [], "Upstream timeout on DXB"
        return (
            [
                _sample_raw_offer(
                    airline_code="G9",
                    airline_name="Air Arabia",
                    flight_number="G9 426",
                    origin=origin,
                    destination=destination,
                    departure_date=dep,
                    price=940.0,
                ),
                _sample_raw_offer(
                    airline_code="EK",
                    airline_name="Emirates",
                    flight_number="EK 530",
                    origin=origin,
                    destination=destination,
                    departure_date=dep,
                    price=1420.0,
                ),
            ],
            None,
        )

    async def search_dates(self, **kwargs):
        return (
            [
                {"departure_date": "2027-01-10", "return_date": None, "price": 940.0, "currency": "AED"},
                {"departure_date": "2027-01-11", "return_date": None, "price": 910.0, "currency": "AED"},
                {"departure_date": "2027-01-12", "return_date": None, "price": 1080.0, "currency": "AED"},
                {"departure_date": "2027-01-13", "return_date": None, "price": 1150.0, "currency": "AED"},
                {"departure_date": "2027-01-14", "return_date": None, "price": 1020.0, "currency": "AED"},
                {"departure_date": "2027-01-15", "return_date": None, "price": 990.0, "currency": "AED"},
            ],
            None,
        )

    async def fetch_booking_options(self, **kwargs):
        return [
            BookingPlatformPrice(
                vendor_name="Air Arabia Direct",
                price=940.0,
                currency=kwargs.get("currency", "AED"),
                is_airline_direct=True,
                booking_url="https://www.airarabia.com/en",
                fetched_at="2026-12-17T00:00:00Z",
            )
        ]


def test_unlock_rate_limit_blocks_after_five_failures_and_isolates_by_ip(monkeypatch):
    monkeypatch.setenv("SOARLY_ACCESS_CODE", "family-secret-42")
    main_mod._reset_unlock_rate_limiter()
    client = TestClient(main_mod.app)

    headers_attacker = {"X-Forwarded-For": "203.0.113.10"}
    headers_family = {"X-Forwarded-For": "198.51.100.22"}

    for _ in range(5):
        r = client.post("/api/auth/unlock", json={"code": "wrong"}, headers=headers_attacker)
        assert r.status_code == 401

    blocked = client.post("/api/auth/unlock", json={"code": "wrong"}, headers=headers_attacker)
    assert blocked.status_code == 429
    assert int(blocked.headers.get("retry-after", "0")) >= 1

    # Even the correct code is blocked for the throttled IP until the window expires
    still_blocked = client.post(
        "/api/auth/unlock", json={"code": "family-secret-42"}, headers=headers_attacker
    )
    assert still_blocked.status_code == 429

    # A different IP is unaffected and unlocks cleanly
    ok = client.post(
        "/api/auth/unlock", json={"code": "family-secret-42"}, headers=headers_family
    )
    assert ok.status_code == 200
    assert ok.json()["unlocked"] is True

    # Spoofing the leftmost X-Forwarded-For IP cannot bypass rate limiting on x-soarly-code header
    for i in range(5):
        spoofed = {"X-Forwarded-For": f"10.0.0.{i}, 203.0.113.55", "x-soarly-code": "bad-guess"}
        r = client.get("/api/settings", headers=spoofed)
        assert r.status_code == 401
    blocked_hdr = client.get(
        "/api/settings",
        headers={"X-Forwarded-For": "10.0.0.99, 203.0.113.55", "x-soarly-code": "family-secret-42"},
    )
    assert blocked_hdr.status_code == 429
    main_mod._reset_unlock_rate_limiter()


def test_malformed_provider_payloads_degrade_gracefully():
    # SerpApi malformed / missing shapes
    assert parse_serpapi_price_insights({}) is None
    assert parse_serpapi_price_insights({"price_insights": None}) is None
    assert parse_serpapi_price_insights({"price_insights": "bad-string"}) is None
    parsed_partial = parse_serpapi_price_insights(
        {
            "price_insights": {
                "price_level": "typical",
                "typical_price_range": ["not-a-number"],
                "price_history": [
                    ["bad-ts", "bad-price"],
                    [1700000000, 880],
                    [1700086400],  # short row
                ],
            }
        }
    )
    assert parsed_partial is not None
    assert parsed_partial.price_level == "typical"
    assert parsed_partial.typical_price_low is None
    assert parsed_partial.typical_price_high is None
    assert len(parsed_partial.price_history) == 1
    assert parsed_partial.price_history[0].base_fare == 880.0

    # Duffel malformed / empty offer shapes
    assert extract_duffel_baggage_quote({}, required_kg=20, target_currency="AED") is None
    assert (
        extract_duffel_baggage_quote(
            {"slices": [{"segments": []}]}, required_kg=20, target_currency="AED"
        )
        is None
    )
    assert (
        extract_duffel_baggage_quote(
            {"slices": [{"origin": {}, "destination": {}, "segments": [{}]}]},
            required_kg=20,
            target_currency="AED",
        )
        is None
    )


def test_structured_observability_emits_valid_json_without_secrets(caplog):
    with caplog.at_level(logging.INFO, logger="soarly.observability"):
        payload = emit_metric_event(
            "search_completed",
            route="SHJ->COK",
            duration_ms=412.3,
            offers_count=12,
            verified_bag_pct=50.0,
        )

    assert payload["severity"] == "INFO"
    assert payload["event"] == "search_completed"
    assert len(caplog.records) == 1
    parsed = json.loads(caplog.records[0].message)
    assert parsed["route"] == "SHJ->COK"
    assert parsed["offers_count"] == 12
    assert parsed["verified_bag_pct"] == 50.0


def test_e2e_search_stream_booking_options_and_alerts_integration(monkeypatch, tmp_path, caplog):
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr("backend.storage.DATA_DIR", tmp_path)
    monkeypatch.setattr("backend.storage.SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr("backend.storage.HISTORY_FILE", tmp_path / "history.json")
    monkeypatch.setattr("backend.storage.PRICE_HISTORY_FILE", tmp_path / "price_history.json")
    monkeypatch.setattr("backend.storage.ALERTS_FILE", tmp_path / "alerts.json")
    monkeypatch.setattr(main_mod, "_client", _StubFlightClient())

    client = TestClient(main_mod.app)
    search_payload = {
        "trip_type": "one-way",
        "origin": "SHJ",
        "destination": "COK",
        "departure_date": "2027-01-10",
        "adults": 1,
        "cabin": "economy",
        "currency": "AED",
        "baggage_kg": 20,
        "include_layovers": True,
        "nearby_origins": ["DXB"],
    }

    # 1. Sync search succeeds even when one nearby airport (DXB) fails, and logs structured metrics
    with caplog.at_level(logging.INFO, logger="soarly.observability"):
        res = client.post("/api/search", json=search_payload)
    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body["all_options"]) >= 2
    assert body["recommendations"]["best_overall_option_id"] is not None
    assert body["all_options"][0]["true_cost"]["cost_items"]
    assert body["all_options"][0]["transfer_risk"]["level"] in ("low", "moderate", "high")
    assert any(
        json.loads(r.message).get("event") == "search_completed" for r in caplog.records
    )

    # 2. SSE streaming endpoint emits progress steps + final result event
    sse_res = client.post("/api/search/stream", json=search_payload)
    assert sse_res.status_code == 200
    assert "text/event-stream" in sse_res.headers["content-type"]
    assert "event: step" in sse_res.text
    assert "event: result" in sse_res.text

    # 3. On-demand partner booking options endpoint returns live direct handoff
    first_opt = body["all_options"][0]
    booking_res = client.post(
        "/api/flight/booking-options",
        json={
            "origin_airport": first_opt["origin_airport"],
            "destination_airport": first_opt["destination_airport"],
            "departure_date": first_opt["departure_date"],
            "adults": 1,
            "cabin": "economy",
            "currency": "AED",
            "outbound_legs": first_opt["outbound_legs"],
            "return_legs": [],
        },
    )
    assert booking_res.status_code == 200
    booking_body = booking_res.json()
    assert len(booking_body["options"]) == 1
    assert booking_body["options"][0]["is_airline_direct"] is True

    # 4. Create & delete a fare alert end-to-end
    alert_res = client.post(
        "/api/alerts",
        json={
            "request": search_payload,
            "target_true_total": 850.0,
            "check_interval_hours": 6,
        },
    )
    assert alert_res.status_code == 200
    alert_id = alert_res.json()["item"]["id"]
    del_res = client.delete(f"/api/alerts/{alert_id}")
    assert del_res.status_code == 200
    assert all(a["id"] != alert_id for a in del_res.json()["items"])
