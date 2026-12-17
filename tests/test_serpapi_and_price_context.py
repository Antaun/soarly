"""Tests for SerpApi Google Flights price_insights parsing, honest price context, and secret redaction."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend import storage
from backend.forecaster import compute_price_forecast
from backend.main import app
from backend.models import ForecastCurvePoint
from backend.serpapi_client import parse_serpapi_price_insights


def test_parse_serpapi_price_insights_extracts_level_range_and_history():
    sample = {
        "price_insights": {
            "lowest_price": 620,
            "price_level": "low",
            "typical_price_range": [740, 1050],
            "price_history": [
                [1750000000, 890],
                [1750086400, 780],
                [1750172800, 620],
            ],
        }
    }
    parsed = parse_serpapi_price_insights(sample, currency="AED")
    assert parsed is not None
    assert parsed.price_level == "low"
    assert parsed.typical_price_low == 740.0
    assert parsed.typical_price_high == 1050.0
    assert len(parsed.price_history) == 3
    assert parsed.price_history[0].base_fare == 890.0
    assert parsed.price_history[-1].base_fare == 620.0
    assert parsed.price_history[0].source == "google_flights_history"


def test_forecaster_uses_serpapi_insights_and_honest_fallback_without_overclaiming():
    # 1. With SerpApi Google Flights insights -> high confidence + Google typical range
    insights = parse_serpapi_price_insights(
        {
            "price_insights": {
                "price_level": "low",
                "typical_price_range": [750, 1100],
                "price_history": [[1750000000 + i * 86400, 800 + i * 5] for i in range(10)],
            }
        },
        currency="AED",
    )
    out_with_serp = compute_price_forecast(
        current_base_fare=640.0,
        current_true_total=640.0,
        currency="AED",
        departure_date="2026-09-10",
        forward_points=[],
        historical_snapshots=[],
        today_iso="2026-08-01",
        serpapi_insights=insights,
    )
    assert out_with_serp.insights_source == "serpapi_google_flights"
    assert out_with_serp.signal == "buy_now"
    assert out_with_serp.position_label == "Below typical range"
    assert out_with_serp.confidence == "high"
    assert out_with_serp.typical_price_low == 750.0
    assert out_with_serp.typical_price_high == 1100.0
    assert len(out_with_serp.google_price_history) == 10

    # 2. Without SerpApi and minimal data -> insufficient_data
    out_empty = compute_price_forecast(
        current_base_fare=800.0,
        current_true_total=800.0,
        currency="AED",
        departure_date="2026-09-10",
        forward_points=[],
        historical_snapshots=[],
        today_iso="2026-08-01",
    )
    assert out_empty.signal == "insufficient_data"
    assert out_empty.position_label == "Insufficient data"
    assert out_empty.confidence == "low"

    # 3. Without SerpApi and 0 snapshots (15 forward dates) -> never claims "high" confidence
    forward_pts = [
        ForecastCurvePoint(
            departure_date=f"2026-09-{d:02d}",
            day_of_week="Mon",
            base_fare=700.0 + d * 15,
            currency="AED",
            is_target_date=(d == 10),
        )
        for d in range(1, 16)
    ]
    out_window_only = compute_price_forecast(
        current_base_fare=715.0,
        current_true_total=715.0,
        currency="AED",
        departure_date="2026-09-10",
        forward_points=forward_pts,
        historical_snapshots=[],
        today_iso="2026-08-01",
    )
    assert out_window_only.insights_source == "live_window_and_snapshots"
    assert out_window_only.confidence == "medium"
    assert out_window_only.position_label == "Below 30-day window"


def test_serpapi_env_key_is_never_exposed_in_settings_response(monkeypatch, tmp_path):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("SOARLY_DATABASE_URL", raising=False)
    monkeypatch.delenv("SOARLY_ACCESS_CODE", raising=False)
    monkeypatch.setattr(storage, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setenv("SERPAPI_API_KEY", "serpapi_super_secret_token_9876")

    client = TestClient(app)
    res = client.get("/api/settings")
    assert res.status_code == 200
    assert "serpapi_super_secret_token_9876" not in res.text
    body = res.json()
    assert body["serpapi_api_key"] is None
    assert body["serpapi_key_configured"] is True
    assert body["serpapi_key_from_env"] is True
    assert body["serpapi_key_hint"] == "serp••••9876"


def test_parse_serpapi_booking_options_sorts_dedups_and_handles_post_requests():
    from backend.serpapi_client import parse_serpapi_booking_options

    payload = {
        "booking_options": [
            {
                "together": {
                    "book_with": "Trip.com",
                    "airline": False,
                    "price": 980,
                    "local_prices": [{"currency": "AED", "price": 965}],
                    "booking_request": {
                        "url": "https://www.trip.com/flights/book",
                        "post_data": "token=abc",
                    },
                }
            },
            {
                "together": {
                    "book_with": "Air Arabia",
                    "airline": True,
                    "price": 940,
                    "option_title": "Basic",
                    "booking_request": {
                        "url": "https://www.airarabia.com/en/book",
                    },
                }
            },
            {
                "together": {
                    "book_with": "Air Arabia",
                    "airline": True,
                    "price": 995,
                    "option_title": "Basic",
                }
            },
            {"separate_tickets": True, "departing": {"book_with": "Ignored"}},
        ]
    }

    parsed = parse_serpapi_booking_options(payload, currency="AED")
    assert len(parsed) == 2
    assert parsed[0].vendor_name == "Air Arabia"
    assert parsed[0].is_airline_direct is True
    assert parsed[0].price == 940.0
    assert parsed[0].booking_url == "https://www.airarabia.com/en/book"
    assert parsed[0].vendor_domain == "airarabia.com"

    # Trip.com used local_prices (965 AED) and dropped POST-only booking_url cleanly
    assert parsed[1].vendor_name == "Trip.com"
    assert parsed[1].is_airline_direct is False
    assert parsed[1].price == 965.0
    assert parsed[1].booking_url is None
    assert parsed[1].vendor_domain == "trip.com"
