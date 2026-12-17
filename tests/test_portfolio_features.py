"""Unit tests for Soarly storage, price context, fare alerts, and multi-city optimization."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from backend import alerts as alerts_mod
from backend import storage
from backend.forecaster import compute_price_forecast
from backend.models import (
    AppSettings,
    FareAlert,
    FlightLegOut,
    ForecastCurvePoint,
    MultiCityLegRequest,
    PriceSnapshot,
    SearchRequest,
)
from backend.optimizer import run_optimization


def _make_leg(
    code: str,
    name: str,
    fn: str,
    dep: str,
    arr: str,
    dep_time: str,
    arr_time: str,
    dur: int,
) -> FlightLegOut:
    return FlightLegOut(
        airline_code=code,
        airline_name=name,
        flight_number=fn,
        departure_airport=dep,
        arrival_airport=arr,
        departure_time=dep_time,
        arrival_time=arr_time,
        duration_minutes=dur,
        layover_after_minutes=None,
        is_overnight_layover=False,
    )


def _isolate_storage(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr(storage, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage, "PRICE_HISTORY_FILE", tmp_path / "price_history.json")
    monkeypatch.setattr(storage, "ALERTS_FILE", tmp_path / "alerts.json")
    monkeypatch.setattr(storage, "HISTORY_FILE", tmp_path / "search_history.json")
    monkeypatch.setattr(storage, "SETTINGS_FILE", tmp_path / "settings.json")


def test_storage_price_snapshots_dedup_and_alert_crud(monkeypatch, tmp_path):
    _isolate_storage(monkeypatch, tmp_path)

    rkey = storage.make_route_key(
        origin="SHJ",
        destination="COK",
        trip_type="one-way",
        departure_date="2027-01-18",
        cabin="economy",
        currency="AED",
    )
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    snap1 = PriceSnapshot(
        id="snap-1",
        route_key=rkey,
        origin="SHJ",
        destination="COK",
        trip_type="one-way",
        departure_date="2027-01-18",
        currency="AED",
        base_fare=550.0,
        estimated_true_total=635.0,
        airline="Air India Express",
        fetched_at=now_iso,
        source="search",
    )
    # Same route_key & estimated_true_total within 600s dedup window -> deduplicates to 1
    snap_dup = snap1.model_copy(
        update={
            "id": "snap-dup",
            "fetched_at": (now_dt + timedelta(seconds=30)).isoformat(),
        }
    )
    snap_drop = snap1.model_copy(
        update={
            "id": "snap-2",
            "base_fare": 490.0,
            "estimated_true_total": 575.0,
            "fetched_at": (now_dt + timedelta(seconds=45)).isoformat(),
        }
    )

    storage.append_price_snapshot(snap1)
    storage.append_price_snapshot(snap_dup)
    storage.append_price_snapshot(snap_drop)

    loaded = storage.query_price_snapshots(
        origin="SHJ",
        destination="COK",
        departure_date="2027-01-18",
        currency="AED",
    )
    assert len(loaded) == 2
    assert [s.estimated_true_total for s in loaded] == [635.0, 575.0]

    req = SearchRequest(
        trip_type="one-way",
        origin="SHJ",
        destination="COK",
        departure_date="2027-01-18",
        currency="AED",
    )
    alert = FareAlert(
        id="alert-test-1",
        route_label="SHJ → COK",
        request=req,
        target_true_total=600.0,
        currency="AED",
        status="active",
        check_interval_hours=6,
        created_at=now_iso,
    )
    storage.create_alert(alert)
    assert len(storage.load_alerts()) == 1

    updated = storage.update_alert(
        "alert-test-1",
        lambda cur: cur.model_copy(update={"status": "paused"}),
    )
    assert updated is not None
    assert updated.status == "paused"

    remaining = storage.delete_alert("alert-test-1")
    assert remaining == []
    assert storage.load_alerts() == []


def test_forecaster_signals_buy_now_wait_watch_and_weekday_stats():
    # Build 14 days of forward curve starting Mon 2027-01-04
    base_curve = []
    start = datetime(2027, 1, 4)
    # Make Wednesdays cheaper (~500) and Fridays expensive (~900)
    for i in range(14):
        d = start + timedelta(days=i)
        wd = d.weekday()
        fare = 500.0 if wd == 2 else (900.0 if wd == 4 else 700.0)
        base_curve.append(
            ForecastCurvePoint(
                departure_date=d.strftime("%Y-%m-%d"),
                day_of_week=d.strftime("%a"),
                base_fare=fare,
                currency="AED",
                is_target_date=(d.strftime("%Y-%m-%d") == "2027-01-13"),
            )
        )

    # 1) Buy now via low percentile (<= 25%) + sharp historical drop
    snaps = [
        PriceSnapshot(
            id="s1",
            route_key="k",
            origin="SHJ",
            destination="COK",
            trip_type="one-way",
            departure_date="2027-01-13",
            currency="AED",
            base_fare=680.0,
            estimated_true_total=765.0,
            airline="Air Arabia",
            fetched_at="2027-01-01T10:00:00Z",
            source="search",
        ),
        PriceSnapshot(
            id="s2",
            route_key="k",
            origin="SHJ",
            destination="COK",
            trip_type="one-way",
            departure_date="2027-01-13",
            currency="AED",
            base_fare=500.0,
            estimated_true_total=585.0,
            airline="Air Arabia",
            fetched_at="2027-01-02T10:00:00Z",
            source="search",
        ),
    ]
    buy_res = compute_price_forecast(
        current_base_fare=500.0,
        current_true_total=585.0,
        currency="AED",
        departure_date="2027-02-15",
        forward_points=base_curve,
        historical_snapshots=snaps,
        today_iso="2027-01-04",
    )
    assert buy_res.signal == "buy_now"
    assert buy_res.cheapest_day_of_week == "Wed"
    assert buy_res.observed_snapshot_count == 2
    assert buy_res.historical_delta_pct is not None and buy_res.historical_delta_pct < 0

    # 2) Wait via high percentile (>= 70%) + >= 21 days out
    wait_res = compute_price_forecast(
        current_base_fare=900.0,
        current_true_total=985.0,
        currency="AED",
        departure_date="2027-02-15",
        forward_points=base_curve,
        historical_snapshots=[],
        today_iso="2027-01-04",
    )
    assert wait_res.signal == "wait"

    # 3) Watch in mid-band far out
    watch_res = compute_price_forecast(
        current_base_fare=700.0,
        current_true_total=785.0,
        currency="AED",
        departure_date="2027-02-15",
        forward_points=base_curve,
        historical_snapshots=[],
        today_iso="2027-01-04",
    )
    assert watch_res.signal == "watch"

    # 4) Buy now when <= 14 days out even on mid-band fare
    urgent_res = compute_price_forecast(
        current_base_fare=700.0,
        current_true_total=785.0,
        currency="AED",
        departure_date="2027-01-14",
        forward_points=base_curve,
        historical_snapshots=[],
        today_iso="2027-01-04",
    )
    assert urgent_res.signal == "buy_now"


class _AlertFakeClient:
    def __init__(self, fare: float) -> None:
        self.fare = fare

    async def search_flights(self, origin, destination, departure_date, return_date=None, **kwargs):
        return (
            [
                {
                    "price": self.fare,
                    "currency": "AED",
                    "outbound": {
                        "price": self.fare,
                        "currency": "AED",
                        "duration": 240,
                        "stops": 0,
                        "self_transfer": False,
                        "legs": [
                            _make_leg(
                                "EK",
                                "Emirates",
                                "EK 532",
                                origin,
                                destination,
                                f"{departure_date} 09:00",
                                f"{departure_date} 14:30",
                                240,
                            )
                        ],
                        "has_long_layover": False,
                    },
                    "return": None,
                    "total_stops": 0,
                    "total_duration": 240,
                    "is_self_transfer": False,
                    "has_long_layover": False,
                    "source": "Google Flights (Live via fli)",
                }
            ],
            None,
        )

    async def search_dates(self, **kwargs):
        return [], None


def test_alerts_due_check_and_evaluate_triggers_and_records_snapshot(monkeypatch, tmp_path):
    _isolate_storage(monkeypatch, tmp_path)

    req = SearchRequest(
        trip_type="one-way",
        origin="DXB",
        destination="COK",
        departure_date="2027-01-18",
        currency="AED",
        baggage_kg=20,
        scan_date_shifts=False,
        scan_nearby_airports=False,
        scan_split_oneways=False,
    )
    assert "DXB" in alerts_mod.build_alert_route_label(req)

    now = datetime(2027, 1, 1, 12, 0, tzinfo=timezone.utc)
    due_alert = FareAlert(
        id="alert-due",
        route_label="DXB → COK",
        request=req,
        target_true_total=1000.0,
        currency="AED",
        status="active",
        check_interval_hours=6,
        created_at=now.isoformat(),
    )
    assert alerts_mod.is_alert_due(due_alert, now=now) is True

    recent_alert = due_alert.model_copy(
        update={"last_checked_at": (now - timedelta(minutes=10)).isoformat()}
    )
    assert alerts_mod.is_alert_due(recent_alert, now=now) is False

    # 1) Above target (1100 base + 150 DXB ground transfer = 1250) -> remains active
    res_high = asyncio.run(
        alerts_mod.evaluate_alert_once(
            due_alert, client=_AlertFakeClient(1100.0), settings=AppSettings()
        )
    )
    assert res_high.status == "active"
    assert res_high.last_base_fare == 1100.0
    assert res_high.last_true_total == 1175.0
    assert res_high.recent_totals == [1175.0]

    # 2) At/below target (820 base + 75 one-way DXB ground transfer = 895 <= 1000) -> triggered
    res_drop = asyncio.run(
        alerts_mod.evaluate_alert_once(
            res_high, client=_AlertFakeClient(820.0), settings=AppSettings()
        )
    )
    assert res_drop.status == "triggered"
    assert res_drop.triggered_at is not None
    assert res_drop.last_base_fare == 820.0
    assert res_drop.last_true_total == 895.0
    assert res_drop.recent_totals == [1175.0, 895.0]

    snaps = storage.query_price_snapshots(origin="DXB", destination="COK")
    assert len(snaps) == 2
    assert all(s.source == "alert" for s in snaps)


def test_price_snapshots_filter_by_adults_cabin_trip_type_and_date(monkeypatch, tmp_path):
    _isolate_storage(monkeypatch, tmp_path)
    storage.append_price_snapshot(
        PriceSnapshot(
            id="s1",
            route_key="SHJ-COK-ow-2027-01-10",
            origin="SHJ",
            destination="COK",
            trip_type="one-way",
            departure_date="2027-01-10",
            cabin="economy",
            currency="AED",
            adults=1,
            base_fare=900.0,
            estimated_true_total=900.0,
            fetched_at="2026-12-17T00:00:00Z",
        )
    )
    storage.append_price_snapshot(
        PriceSnapshot(
            id="s2",
            route_key="SHJ-COK-ow-2027-01-10-3a",
            origin="SHJ",
            destination="COK",
            trip_type="one-way",
            departure_date="2027-01-10",
            cabin="economy",
            currency="AED",
            adults=3,
            base_fare=2700.0,
            estimated_true_total=2700.0,
            fetched_at="2026-12-17T01:00:00Z",
        )
    )
    storage.append_price_snapshot(
        PriceSnapshot(
            id="s3",
            route_key="SHJ-COK-rt-2027-01-10-biz",
            origin="SHJ",
            destination="COK",
            trip_type="round-trip",
            departure_date="2027-01-10",
            cabin="business",
            currency="AED",
            adults=1,
            base_fare=4500.0,
            estimated_true_total=4500.0,
            fetched_at="2026-12-17T02:00:00Z",
        )
    )
    only_1_econ_ow = storage.query_price_snapshots(
        origin="SHJ",
        destination="COK",
        departure_date="2027-01-10",
        currency="AED",
        cabin="economy",
        trip_type="one-way",
        adults=1,
    )
    assert [s.id for s in only_1_econ_ow] == ["s1"]
    only_3_adults = storage.query_price_snapshots(
        origin="SHJ",
        destination="COK",
        departure_date="2027-01-10",
        currency="AED",
        cabin="economy",
        trip_type="one-way",
        adults=3,
    )
    assert [s.id for s in only_3_adults] == ["s2"]


class _MultiCityFakeClient:
    async def search_multi_city(self, legs, **kwargs):
        seg_legs = []
        for idx, leg in enumerate(legs):
            origin = leg["origin"]
            destination = leg["destination"]
            dep_date = leg["departure_date"]
            seg_legs.append(
                {
                    "price": 0.0,
                    "currency": "AED",
                    "duration": 300,
                    "stops": 0,
                    "self_transfer": False,
                    "legs": [
                        _make_leg(
                            "EK",
                            "Emirates",
                            f"EK {100 + idx}",
                            origin,
                            destination,
                            f"{dep_date} 08:00",
                            f"{dep_date} 13:00",
                            300,
                        )
                    ],
                    "has_long_layover": False,
                }
            )
        return (
            [
                {
                    "price": 2400.0,
                    "currency": "AED",
                    "outbound": seg_legs[0],
                    "return": seg_legs[-1],
                    "segment_legs": seg_legs,
                    "total_stops": 0,
                    "total_duration": 300 * len(seg_legs),
                    "is_self_transfer": False,
                    "has_long_layover": False,
                    "source": "Google Flights (Live via fli)",
                }
            ],
            None,
        )

    async def search_flights(self, origin, destination, departure_date, return_date=None, **kwargs):
        fare = 700.0 if origin == "SHJ" else 650.0
        return (
            [
                {
                    "price": fare,
                    "currency": "AED",
                    "outbound": {
                        "price": fare,
                        "currency": "AED",
                        "duration": 260,
                        "stops": 0,
                        "self_transfer": False,
                        "legs": [
                            _make_leg(
                                "G9",
                                "Air Arabia",
                                "G9 211",
                                origin,
                                destination,
                                f"{departure_date} 06:00",
                                f"{departure_date} 10:20",
                                260,
                            )
                        ],
                        "has_long_layover": False,
                    },
                    "return": None,
                    "total_stops": 0,
                    "total_duration": 260,
                    "is_self_transfer": False,
                    "has_long_layover": False,
                    "source": "Google Flights (Live via fli)",
                }
            ],
            None,
        )

    async def search_dates(self, **kwargs):
        return [], None


def test_multi_city_validation_and_separate_ticket_bag_stitch(monkeypatch, tmp_path):
    _isolate_storage(monkeypatch, tmp_path)
    settings = AppSettings()

    # Non-chronological dates -> ValueError
    bad_req = SearchRequest(
        trip_type="multi-city",
        origin="SHJ",
        legs=[
            MultiCityLegRequest(origin="SHJ", destination="IST", departure_date="2027-02-10"),
            MultiCityLegRequest(origin="IST", destination="LHR", departure_date="2027-02-05"),
        ],
        currency="AED",
    )
    with pytest.raises(ValueError):
        asyncio.run(
            run_optimization(bad_req, settings, client=_MultiCityFakeClient(), record_snapshot=False)
        )

    # Fewer than 2 legs -> ValueError
    short_req = SearchRequest(
        trip_type="multi-city",
        origin="SHJ",
        legs=[MultiCityLegRequest(origin="SHJ", destination="IST", departure_date="2027-02-10")],
        currency="AED",
    )
    with pytest.raises(ValueError):
        asyncio.run(
            run_optimization(short_req, settings, client=_MultiCityFakeClient(), record_snapshot=False)
        )

    # Valid 2-leg multi-city compares single through-ticket vs stitched separate tickets
    settings.defaults.include_estimated_bag_fees = True
    good_req = SearchRequest(
        trip_type="multi-city",
        origin="SHJ",
        destination="LHR",
        departure_date="2027-02-10",
        legs=[
            MultiCityLegRequest(origin="SHJ", destination="IST", departure_date="2027-02-10"),
            MultiCityLegRequest(origin="IST", destination="LHR", departure_date="2027-02-15"),
        ],
        currency="AED",
        baggage_kg=20,
        scan_split_oneways=True,
    )
    res = asyncio.run(
        run_optimization(good_req, settings, client=_MultiCityFakeClient(), record_snapshot=True)
    )
    assert len(res.all_options) >= 2
    tags = {o.angle_tag for o in res.all_options}
    assert "Multi-City Single Ticket" in tags
    assert "Multi-City Separate Tickets" in tags

    stitch = next(o for o in res.all_options if o.angle_tag == "Multi-City Separate Tickets")
    assert stitch.is_self_transfer is True
    assert len(stitch.segment_legs) == 2
    # 700 + 650 base = 1350; each G9 leg adds 90 AED 20kg bag fee => 180 AED bag fee
    assert stitch.true_cost.base_fare == 1350.0
    assert stitch.true_cost.estimated_bag_fee == 180.0
    assert stitch.true_cost.estimated_true_total == 1530.0
    assert res.split_comparison is not None and res.split_comparison.available is True
