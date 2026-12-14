"""Carrier baggage knowledge base and 20kg True-Cost baggage audit."""

from __future__ import annotations

from dataclasses import dataclass

from fli.models import Airline

from backend.models import FlightExtrasOut


@dataclass(frozen=True)
class CarrierBaggagePolicy:
    code: str
    name: str
    included_carryon_kg: int | None
    included_checked_kg: int | None
    is_underseat_only_basic: bool
    est_20kg_addon_oneway_aed: float
    baggage_url: str
    policy_note: str
    lite_20kg_buffer_oneway_aed: float = 0.0
    lite_fare_label: str = ""


CARRIER_POLICIES: dict[str, CarrierBaggagePolicy] = {
    "G9": CarrierBaggagePolicy(
        code="G9",
        name="Air Arabia",
        included_carryon_kg=10,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=90.0,
        baggage_url="https://www.airarabia.com/en/baggage-information",
        policy_note="Basic fare includes 10kg cabin bag only; 20kg checked bag (~90 AED/way) needed for 20kg allowance.",
    ),
    "3L": CarrierBaggagePolicy(
        code="3L",
        name="Air Arabia Abu Dhabi",
        included_carryon_kg=10,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=90.0,
        baggage_url="https://www.airarabia.com/en/baggage-information",
        policy_note="Basic fare includes 10kg cabin bag; 20kg checked add-on ~90 AED/way.",
    ),
    "FZ": CarrierBaggagePolicy(
        code="FZ",
        name="flydubai",
        included_carryon_kg=7,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=110.0,
        baggage_url="https://www.flydubai.com/en/flying-with-us/baggage/checked-baggage",
        policy_note="Lite fare includes 7kg cabin bag only; Value/20kg checked upgrade ~110 AED/way.",
    ),
    "EK": CarrierBaggagePolicy(
        code="EK",
        name="Emirates",
        included_carryon_kg=7,
        included_checked_kg=25,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.emirates.com/ae/english/before-you-fly/baggage/checked-baggage/",
        policy_note="Economy Saver/Flex typically includes 20–30kg checked + 7kg carry-on (verify Economy Special).",
    ),
    "EY": CarrierBaggagePolicy(
        code="EY",
        name="Etihad Airways",
        included_carryon_kg=7,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.etihad.com/en/fly-etihad/baggage",
        policy_note="Economy Choice typically includes 20–25kg checked + 7kg carry-on; Basic fares may exclude checked bag.",
        lite_20kg_buffer_oneway_aed=120.0,
        lite_fare_label="Economy Basic",
    ),
    "5W": CarrierBaggagePolicy(
        code="5W",
        name="Wizz Air Abu Dhabi",
        included_carryon_kg=0,
        included_checked_kg=0,
        is_underseat_only_basic=True,
        est_20kg_addon_oneway_aed=185.0,
        baggage_url="https://wizzair.com/en-gb/information-and-services/travel-information/baggage",
        policy_note="UNDERSEAT BAG ONLY on basic fare; Priority 10kg + 20kg checked bag adds ~185 AED/way.",
    ),
    "W6": CarrierBaggagePolicy(
        code="W6",
        name="Wizz Air",
        included_carryon_kg=0,
        included_checked_kg=0,
        is_underseat_only_basic=True,
        est_20kg_addon_oneway_aed=185.0,
        baggage_url="https://wizzair.com/en-gb/information-and-services/travel-information/baggage",
        policy_note="UNDERSEAT BAG ONLY on basic fare; Priority + 20kg checked bag adds ~185 AED/way.",
    ),
    "W9": CarrierBaggagePolicy(
        code="W9",
        name="Wizz Air UK",
        included_carryon_kg=0,
        included_checked_kg=0,
        is_underseat_only_basic=True,
        est_20kg_addon_oneway_aed=185.0,
        baggage_url="https://wizzair.com/en-gb/information-and-services/travel-information/baggage",
        policy_note="UNDERSEAT BAG ONLY on basic fare; Priority + 20kg checked bag adds ~185 AED/way.",
    ),
    "6E": CarrierBaggagePolicy(
        code="6E",
        name="IndiGo",
        included_carryon_kg=7,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.goindigo.in/baggage/baggage-allowance.html",
        policy_note="International Saver fares typically include 7kg cabin + 20–30kg checked (verify Light fare exclusions).",
        lite_20kg_buffer_oneway_aed=85.0,
        lite_fare_label="Light",
    ),
    "IX": CarrierBaggagePolicy(
        code="IX",
        name="Air India Express",
        included_carryon_kg=7,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.airindiaexpress.com/baggage-information",
        policy_note="Xpress Value international usually includes 20–30kg checked + 7kg cabin; Xpress Lite is cabin-only (~85 AED/way for 20kg).",
        lite_20kg_buffer_oneway_aed=85.0,
        lite_fare_label="Xpress Lite",
    ),
    "AI": CarrierBaggagePolicy(
        code="AI",
        name="Air India",
        included_carryon_kg=7,
        included_checked_kg=25,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.airindia.com/in/en/travel-information/baggage-guidelines/checked-baggage-allowance.html",
        policy_note="Economy Comfort/Classic includes 25kg+ checked + 7kg cabin.",
    ),
    "SG": CarrierBaggagePolicy(
        code="SG",
        name="SpiceJet",
        included_carryon_kg=7,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.spicejet.com/baggage-policy",
        policy_note="International Saver usually includes 20kg checked + 7kg cabin; verify Hand Baggage Only fare.",
        lite_20kg_buffer_oneway_aed=80.0,
        lite_fare_label="Hand Baggage Only",
    ),
    "QP": CarrierBaggagePolicy(
        code="QP",
        name="Akasa Air",
        included_carryon_kg=7,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.akasaair.com/fly-with-akasa/baggage",
        policy_note="International Economy typically includes 7kg cabin + 20–30kg checked.",
    ),
    "QR": CarrierBaggagePolicy(
        code="QR",
        name="Qatar Airways",
        included_carryon_kg=7,
        included_checked_kg=25,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.qatarairways.com/en/baggage/allowance.html",
        policy_note="Economy Classic/Lite includes 20–25kg checked + 7kg cabin on most routes.",
    ),
    "WY": CarrierBaggagePolicy(
        code="WY",
        name="Oman Air",
        included_carryon_kg=7,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=95.0,
        baggage_url="https://www.omanair.com/en/baggage-allowance",
        policy_note="Super Saver fares include 7kg cabin only; checked bag bundle adds ~95 AED/way.",
    ),
    "OV": CarrierBaggagePolicy(
        code="OV",
        name="SalamAir",
        included_carryon_kg=7,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=80.0,
        baggage_url="https://www.salamair.com/en/plan/baggage",
        policy_note="Light fare includes 7kg cabin only; Friendly/20kg checked bag adds ~80 AED/way.",
    ),
    "J9": CarrierBaggagePolicy(
        code="J9",
        name="Jazeera Airways",
        included_carryon_kg=7,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.jazeeraairways.com/en-kw/plan/baggage",
        policy_note="Most Jazeera Economy fares include 20–30kg checked + 7kg cabin (verify Light).",
    ),
    "XY": CarrierBaggagePolicy(
        code="XY",
        name="flynas",
        included_carryon_kg=7,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=85.0,
        baggage_url="https://www.flynas.com/en/travel-info/baggage",
        policy_note="Light fare includes 7kg cabin only; Value/20kg checked adds ~85 AED/way.",
    ),
    "SV": CarrierBaggagePolicy(
        code="SV",
        name="Saudia",
        included_carryon_kg=7,
        included_checked_kg=23,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.saudia.com/before-flying/baggage",
        policy_note="Guest Basic/Saver usually includes 1×23kg checked + 7kg cabin.",
    ),
    "TK": CarrierBaggagePolicy(
        code="TK",
        name="Turkish Airlines",
        included_carryon_kg=8,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.turkishairlines.com/en-int/any-questions/baggage-information/",
        policy_note="EcoFly on some short-haul routes excludes checked bag; international Economy typically includes 20–30kg.",
        lite_20kg_buffer_oneway_aed=110.0,
        lite_fare_label="EcoFly",
    ),
    "PC": CarrierBaggagePolicy(
        code="PC",
        name="Pegasus Airlines",
        included_carryon_kg=3,
        included_checked_kg=0,
        is_underseat_only_basic=True,
        est_20kg_addon_oneway_aed=135.0,
        baggage_url="https://www.flypgs.com/en/useful-info/info-about-flying/baggage",
        policy_note="UNDERSEAT BAG ONLY (3kg) on Light/Basic fare; 20kg checked + cabin bundle adds ~135 AED/way.",
    ),
    "LH": CarrierBaggagePolicy(
        code="LH",
        name="Lufthansa",
        included_carryon_kg=8,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=165.0,
        baggage_url="https://www.lufthansa.com/ae/en/baggage-overview",
        policy_note="Economy Light includes 8kg cabin only; Economy Classic (23kg checked) adds ~165 AED/way on Europe/long-haul.",
    ),
    "BA": CarrierBaggagePolicy(
        code="BA",
        name="British Airways",
        included_carryon_kg=23,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.britishairways.com/content/information/baggage-essentials",
        policy_note="BA Economy Basic includes generous 23kg cabin carry-on + personal item (checked bag extra on Basic).",
    ),
    "KL": CarrierBaggagePolicy(
        code="KL",
        name="KLM",
        included_carryon_kg=12,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=165.0,
        baggage_url="https://www.klm.com/information/baggage",
        policy_note="Economy Light includes 12kg cabin; Standard (23kg checked) adds ~165 AED/way.",
    ),
    "AF": CarrierBaggagePolicy(
        code="AF",
        name="Air France",
        included_carryon_kg=12,
        included_checked_kg=0,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=165.0,
        baggage_url="https://wwws.airfrance.ae/information/bagages",
        policy_note="Economy Light includes 12kg cabin; Standard (23kg checked) adds ~165 AED/way.",
    ),
    "FR": CarrierBaggagePolicy(
        code="FR",
        name="Ryanair",
        included_carryon_kg=0,
        included_checked_kg=0,
        is_underseat_only_basic=True,
        est_20kg_addon_oneway_aed=175.0,
        baggage_url="https://help.ryanair.com/hc/en-gb/categories/12489112419089-Bag-Rules",
        policy_note="UNDERSEAT BAG ONLY on Basic fare; Priority + 20kg bag adds ~175 AED/way.",
    ),
    "U2": CarrierBaggagePolicy(
        code="U2",
        name="easyJet",
        included_carryon_kg=0,
        included_checked_kg=0,
        is_underseat_only_basic=True,
        est_20kg_addon_oneway_aed=160.0,
        baggage_url="https://www.easyjet.com/en/help/baggage/cabin-bags-and-hold-luggage",
        policy_note="UNDERSEAT BAG ONLY on Standard fare; Large cabin + 23kg hold bag adds ~160 AED/way.",
    ),
    "SQ": CarrierBaggagePolicy(
        code="SQ",
        name="Singapore Airlines",
        included_carryon_kg=7,
        included_checked_kg=25,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.singaporeair.com/en_UK/sg/travel-info/baggage/checked-baggage/",
        policy_note="Economy Lite includes 25kg checked + 7kg cabin.",
    ),
    "TG": CarrierBaggagePolicy(
        code="TG",
        name="Thai Airways",
        included_carryon_kg=7,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.thaiairways.com/en/before_you_fly/baggage/baggage_allowance.page",
        policy_note="Economy typically includes 20–25kg checked + 7kg cabin.",
    ),
    "UL": CarrierBaggagePolicy(
        code="UL",
        name="SriLankan Airlines",
        included_carryon_kg=7,
        included_checked_kg=30,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.srilankan.com/en_uk/plan-and-book/baggage",
        policy_note="Economy typically includes 30kg checked + 7kg cabin.",
    ),
    "MS": CarrierBaggagePolicy(
        code="MS",
        name="EgyptAir",
        included_carryon_kg=8,
        included_checked_kg=23,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.egyptair.com/en/fly/baggage/Pages/baggage-allowance.aspx",
        policy_note="Economy typically includes 1×23kg checked + 8kg cabin.",
    ),
    "RJ": CarrierBaggagePolicy(
        code="RJ",
        name="Royal Jordanian",
        included_carryon_kg=7,
        included_checked_kg=23,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.rj.com/en/info-and-tips/baggage-information/checked-baggage",
        policy_note="Verify Super Saver (may exclude checked bag); regular Economy includes 23kg.",
        lite_20kg_buffer_oneway_aed=100.0,
        lite_fare_label="Super Saver",
    ),
    "PK": CarrierBaggagePolicy(
        code="PK",
        name="Pakistan International Airlines",
        included_carryon_kg=7,
        included_checked_kg=20,
        is_underseat_only_basic=False,
        est_20kg_addon_oneway_aed=0.0,
        baggage_url="https://www.piac.com.pk/experience/baggage/baggage-guide",
        policy_note="Economy typically includes 20–30kg checked + 7kg cabin.",
    ),
}

# Official airline booking homepages keyed by IATA carrier code
AIRLINE_BOOKING_URLS: dict[str, str] = {
    "G9": "https://www.airarabia.com/en",
    "3L": "https://www.airarabia.com/en",
    "FZ": "https://www.flydubai.com/en/",
    "EK": "https://www.emirates.com/",
    "EY": "https://www.etihad.com/",
    "5W": "https://wizzair.com/",
    "W6": "https://wizzair.com/",
    "W9": "https://wizzair.com/",
    "6E": "https://www.goindigo.in/",
    "IX": "https://www.airindiaexpress.com/home",
    "AI": "https://www.airindia.com/",
    "SG": "https://www.spicejet.com/",
    "QP": "https://www.akasaair.com/",
    "QR": "https://www.qatarairways.com/",
    "WY": "https://www.omanair.com/",
    "OV": "https://www.salamair.com/",
    "GF": "https://www.gulfair.com/",
    "J9": "https://www.jazeeraairways.com/",
    "XY": "https://www.flynas.com/",
    "SV": "https://www.saudia.com/",
    "TK": "https://www.turkishairlines.com/",
    "PC": "https://www.flypgs.com/en",
    "LH": "https://www.lufthansa.com/",
    "BA": "https://www.britishairways.com/",
    "KL": "https://www.klm.com/",
    "AF": "https://wwws.airfrance.ae/",
    "FR": "https://www.ryanair.com/",
    "U2": "https://www.easyjet.com/",
    "SQ": "https://www.singaporeair.com/",
    "TG": "https://www.thaiairways.com/",
    "UL": "https://www.srilankan.com/",
    "MS": "https://www.egyptair.com/",
    "RJ": "https://www.rj.com/",
    "PK": "https://www.piac.com.pk/",
}


def get_airline_booking_url(airline_codes: list[str]) -> str | None:
    """Return the official booking website URL for the primary carrier, if known."""
    for code in airline_codes:
        clean = code.strip().upper()
        if clean in AIRLINE_BOOKING_URLS:
            return AIRLINE_BOOKING_URLS[clean]
    return None


@dataclass(frozen=True)
class _CarrierExtraTemplate:
    meal_policy: str
    meal_summary: str
    seat_selection_policy: str
    addons_url: str | None = None


_CARRIER_EXTRAS: dict[str, _CarrierExtraTemplate] = {
    # Full-service carriers (meals typically included)
    "EK": _CarrierExtraTemplate("included", "Hot meals & beverages included in all cabins (special meals requestable free prior to flight).", "Complimentary standard seat at check-in; paid advance seat on Saver/Special.", "https://www.emirates.com/ae/english/experience/dining/"),
    "EY": _CarrierExtraTemplate("included", "Complimentary hot meal & drinks included on international flights.", "Free at check-in; paid advance seats on Economy Basic/Value.", "https://www.etihad.com/en/fly-etihad/food-and-drink"),
    "QR": _CarrierExtraTemplate("included", "Complimentary meals & beverages included; special dietary meals free if pre-booked.", "Free standard seat at check-in or on Comfort/Convenience fares.", "https://www.qatarairways.com/en/onboard/dining.html"),
    "AI": _CarrierExtraTemplate("included", "Complimentary hot meal & beverages included on Air India mainline flights.", "Free standard seat selection at web check-in.", None),
    "WY": _CarrierExtraTemplate("included", "Complimentary meals & drinks included on international routes.", "Paid advance seat on Super Saver; free at online check-in.", None),
    "GF": _CarrierExtraTemplate("included", "Complimentary meal & beverage service included on international flights.", "Free standard seat at check-in; Light fares charge for advance seats.", None),
    "SV": _CarrierExtraTemplate("included", "Complimentary hot meal & non-alcoholic beverages included.", "Standard seats complimentary on Flex/Guest; Basic charges advance fee.", None),
    "TK": _CarrierExtraTemplate("included", "Complimentary warm meal & beverages included.", "Paid advance seat on EcoFly; complimentary from 6–24h check-in.", None),
    "BA": _CarrierExtraTemplate("included", "Complimentary meal/snack on long-haul; buy-on-board Speedbird Cafe on European short-haul.", "Paid advance selection on Basic; free at 24h check-in.", None),
    "LH": _CarrierExtraTemplate("included", "Complimentary meal on long-haul; Onboard Delights paid menu on European short-haul.", "Paid advance seat on Economy Light; check-in auto-assigned.", None),
    "KL": _CarrierExtraTemplate("included", "Complimentary meal & drinks on intercontinental; snack on European routes.", "Paid advance seat on Economy Light; free change at check-in.", None),
    "AF": _CarrierExtraTemplate("included", "Complimentary meal & drinks on long-haul; paid/light snack on short-haul.", "Paid advance seat on Light fares; free at 30h check-in.", None),
    "LX": _CarrierExtraTemplate("included", "Complimentary meal on long-haul; SWISS Saveurs paid menu on Europe flights.", "Paid advance seat on Economy Light.", None),
    "OS": _CarrierExtraTemplate("included", "Complimentary meal on long-haul; Austrian Melangerie buy-on-board in Europe.", "Paid advance seat on Economy Light.", None),
    "SQ": _CarrierExtraTemplate("included", "Complimentary signature meals & drinks included across all fares.", "Free standard seats on Economy Standard/Flexi; Lite charges advance fee.", None),
    "TG": _CarrierExtraTemplate("included", "Complimentary hot meal & beverages included.", "Complimentary standard seat selection at check-in.", None),
    "UL": _CarrierExtraTemplate("included", "Complimentary hot meal & drinks included on international flights.", "Paid advance seat on Lowest fare; free at check-in.", None),
    "KU": _CarrierExtraTemplate("included", "Complimentary meal & beverages included.", "Free standard seat at check-in.", None),
    "PK": _CarrierExtraTemplate("included", "Complimentary hot meal included on international sectors.", "Standard seats available at check-in.", None),
    "MS": _CarrierExtraTemplate("included", "Complimentary meal & drinks included.", "Free standard seat at check-in.", None),
    "RJ": _CarrierExtraTemplate("included", "Complimentary meal on regional/long-haul flights.", "Paid advance seat on promo fares; free at check-in.", None),
    "ME": _CarrierExtraTemplate("included", "Complimentary hot meal & drinks included.", "Free standard seat selection on most fares.", None),
    "ET": _CarrierExtraTemplate("included", "Complimentary meal & beverages included.", "Free standard seat at check-in.", None),
    "AZ": _CarrierExtraTemplate("included", "Complimentary meal on long-haul; snack/paid menu on short-haul.", "Paid advance seat on Economy Light.", None),
    # Low-cost / bundled carriers
    "G9": _CarrierExtraTemplate("paid_addon", "SkyCafe paid add-on on Basic (~20–40 AED pre-booked); sandwich/hot meal included in Value/Ultimate.", "Paid seat add-on (~15–60 AED) on Basic; auto-assigned free at check-in.", "https://www.airarabia.com/en/skycafe"),
    "3L": _CarrierExtraTemplate("paid_addon", "SkyCafe paid add-on on Basic (~20–40 AED pre-booked); Value/Ultimate bundles include a meal.", "Paid seat add-on on Basic; auto-assigned free at check-in.", "https://www.airarabia.com/en/skycafe"),
    "IX": _CarrierExtraTemplate("paid_addon", "Gourmair hot meals are paid add-on (~25–45 AED) on Xpress Lite/Value; complimentary snack/meal on Xpress Biz.", "Paid advance seat selection (~15–55 AED) on Lite/Value; random free seat at check-in.", "https://www.airindiaexpress.com/products-and-services?selectedtab=food"),
    "6E": _CarrierExtraTemplate("paid_addon", "6E Eats pre-book or buy-on-board (~20–45 AED) on Saver/Flexi fares; complimentary snack combo only in Stretch/Corporate.", "Paid advance seat (~15–50 AED); free auto-assign at web check-in.", "https://www.goindigo.in/add-on-services/6e-tiffin.html"),
    "FZ": _CarrierExtraTemplate("paid_addon", "Paid hot meal add-on (~35–60 AED) on Lite; hot meal & snack included on Value and Flex fares.", "Paid advance seat on Lite (~25–75 AED); standard seat included on Flex.", "https://www.flydubai.com/en/flying-with-us/dining-onboard"),
    "SG": _CarrierExtraTemplate("paid_addon", "SpiceCafe paid pre-book/onboard meals on Saver fares; included on SpiceMax bundles.", "Paid advance seat selection; auto-assigned at check-in.", None),
    "QP": _CarrierExtraTemplate("paid_addon", "Cafe Akasa paid pre-book/onboard meals on Saver fares; Flexi bundles may include a meal.", "Paid advance seat (~15–45 AED) on Saver; random free seat at check-in.", None),
    "W6": _CarrierExtraTemplate("buy_on_board", "Wizz Cafe buy-on-board only (snacks/sandwiches ~5–12 EUR; no complimentary meals).", "Paid seat selection on Basic; random free seat assigned at check-in.", None),
    "5W": _CarrierExtraTemplate("buy_on_board", "Wizz Cafe buy-on-board only (no complimentary meals or water).", "Paid seat selection on Basic; random free seat assigned at check-in.", None),
    "W9": _CarrierExtraTemplate("buy_on_board", "Wizz Cafe buy-on-board only (no complimentary meals).", "Paid seat selection on Basic; random free seat at check-in.", None),
    "FR": _CarrierExtraTemplate("buy_on_board", "Ryanair Getaway Cafe buy-on-board only (no complimentary food/drinks).", "Paid seat selection on Basic; random seat at check-in.", None),
    "U2": _CarrierExtraTemplate("buy_on_board", "easyJet Bistro buy-on-board only (no complimentary food/drinks).", "Paid seat selection; random seat assigned at check-in.", None),
    "OV": _CarrierExtraTemplate("paid_addon", "Pre-book meal / onboard cafe paid add-on on Light & Friendly fares (~20–35 AED).", "Paid seat selection on Light fares; included in Flexi.", None),
    "J9": _CarrierExtraTemplate("paid_addon", "Jazeera Cafe buy-on-board or pre-booked meal (~25–45 AED).", "Paid seat selection on Light/Value; included in Extra.", None),
    "XY": _CarrierExtraTemplate("paid_addon", "Paid onboard meal add-on on Light fares; pre-book snack/meal on Value+.", "Paid seat selection on Light; standard seats free on Plus.", None),
    "F3": _CarrierExtraTemplate("paid_addon", "Paid meal add-on / onboard cafe on Light & Fly fares.", "Paid seat selection on Light fares; random seat at check-in.", None),
    "PC": _CarrierExtraTemplate("paid_addon", "Pegasus Cafe pre-book or buy-on-board (~25–55 AED) on Basic/Saver; Light has no meals.", "Paid seat selection on Basic/Saver; random at check-in.", None),
    "AK": _CarrierExtraTemplate("paid_addon", "Santan pre-booked/buy-on-board meals on base fares.", "Paid seat selection on base fares; random at check-in.", None),
    "TR": _CarrierExtraTemplate("paid_addon", "Scoot Cafe pre-book/buy-on-board only on Fly/FlyBag fares.", "Paid seat selection on base fares.", None),
}


_CARRIER_EXTRA_TILES: dict[str, tuple[str, str, str, str]] = {
    "EK": ("Complimentary hot meal", "Meals & drinks included · free special meal request", "Free at check-in", "Advance seat paid on Saver/Special"),
    "EY": ("Complimentary hot meal", "Hot meal & drinks included on international flights", "Free at check-in", "Paid advance seats on Economy Basic/Value"),
    "QR": ("Complimentary meal & drinks", "Free dietary meals if pre-booked", "Free at check-in / Comfort", "Paid advance seat on Classic/Lite"),
    "AI": ("Complimentary hot meal", "Hot meal & drinks included on mainline flights", "Free at web check-in", "Standard seats free at check-in"),
    "WY": ("Complimentary hot meal", "Meals & drinks included on international routes", "Free at online check-in", "Paid advance seat on Super Saver"),
    "GF": ("Complimentary hot meal", "Meals & drinks included on international flights", "Free at check-in", "Advance seat paid on Light fares"),
    "SV": ("Complimentary hot meal", "Hot meal & drinks included", "Free on Guest / Flex", "Basic charges advance seat fee"),
    "TK": ("Complimentary warm meal", "Warm meal & beverages included", "Free at 6–24h check-in", "Paid advance seat on EcoFly"),
    "BA": ("Long-haul meal included", "Short-haul Europe uses Speedbird Cafe buy-on-board", "Free at 24h check-in", "Paid advance seat on Basic"),
    "LH": ("Long-haul meal included", "Short-haul Europe offers Onboard Delights paid menu", "Auto-assigned on Light", "Paid advance seat on Economy Light"),
    "KL": ("Complimentary meal & drinks", "Snack on Europe routes · hot meal long-haul", "Free change at check-in", "Paid advance seat on Economy Light"),
    "AF": ("Complimentary meal & drinks", "Hot meal long-haul · light snack short-haul", "Free at 30h check-in", "Paid advance seat on Light fares"),
    "LX": ("Long-haul meal included", "SWISS Saveurs paid menu on Europe flights", "Paid on Economy Light", "Standard advance fee on Light fares"),
    "OS": ("Long-haul meal included", "Austrian Melangerie buy-on-board in Europe", "Paid on Economy Light", "Advance selection paid on Light"),
    "SQ": ("Complimentary meals", "Signature meals & drinks included across all fares", "Free on Standard / Flexi", "Lite charges advance seat fee"),
    "TG": ("Complimentary hot meal", "Hot meal & beverages included", "Free at check-in", "Standard seats complimentary at check-in"),
    "UL": ("Complimentary hot meal", "Hot meal & drinks included on international flights", "Free at check-in", "Paid advance seat on Lowest fare"),
    "KU": ("Complimentary hot meal", "Meals & drinks included", "Free at check-in", "Standard seats complimentary at check-in"),
    "PK": ("Complimentary hot meal", "Hot meal included on international sectors", "Available at check-in", "Standard seat selection at check-in"),
    "MS": ("Complimentary meal & drinks", "Meal & beverages included", "Free at check-in", "Standard seats complimentary at check-in"),
    "RJ": ("Complimentary meal", "Meals included on regional & long-haul flights", "Free at check-in", "Paid advance seat on promo fares"),
    "ME": ("Complimentary hot meal", "Hot meal & drinks included", "Free on most fares", "Standard seats free on most fares"),
    "ET": ("Complimentary meal & drinks", "Meal & beverages included", "Free at check-in", "Standard seats free at check-in"),
    "AZ": ("Long-haul meal included", "Snack or paid menu on short-haul routes", "Paid on Economy Light", "Advance seat paid on Economy Light"),
    "G9": ("Paid add-on (SkyCafe)", "Pre-book (~20–40 AED) on Basic · Value+ includes meal", "Paid advance · Free check-in", "Advance pick ~15–60 AED · free auto-assign at check-in"),
    "3L": ("Paid add-on (SkyCafe)", "Pre-book (~20–40 AED) on Basic · Value+ includes meal", "Paid advance · Free check-in", "Advance seat paid on Basic · free at check-in"),
    "IX": ("Paid add-on (Gourmair)", "Pre-order hot meals (~25–45 AED) on Lite/Value", "Paid advance · Free check-in", "Advance pick ~15–55 AED · random free seat at check-in"),
    "6E": ("Paid add-on (6E Eats)", "Pre-book or buy onboard (~20–45 AED) on Saver/Flexi", "Paid advance · Free check-in", "Advance pick ~15–50 AED · free auto-assign at web check-in"),
    "FZ": ("Lite: Paid · Value+: Included", "Paid hot meal (~35–60 AED) on Lite; Value/Flex include meal", "Paid on Lite · Free on Flex", "Advance seat ~25–75 AED on Lite"),
    "SG": ("Paid add-on (SpiceCafe)", "Pre-book or buy onboard on Saver; SpiceMax includes meal", "Paid advance · Free check-in", "Auto-assigned free at check-in"),
    "QP": ("Paid add-on (Cafe Akasa)", "Pre-book or onboard purchase on Saver fares", "Paid advance · Free check-in", "Advance pick ~15–45 AED · random free seat at check-in"),
    "W6": ("Buy on board (Wizz Cafe)", "No free meals/water · snacks & drinks ~5–12 EUR", "Paid advance · Random free", "Paid seat pick · random free seat at check-in"),
    "5W": ("Buy on board (Wizz Cafe)", "No free meals/water · purchase onboard", "Paid advance · Random free", "Paid seat pick · random free seat at check-in"),
    "W9": ("Buy on board (Wizz Cafe)", "No free meals · snacks sold onboard", "Paid advance · Random free", "Paid seat pick · random free seat at check-in"),
    "FR": ("Buy on board", "Getaway Cafe snacks & drinks for purchase only", "Paid advance · Random free", "Random free seat assigned at check-in"),
    "U2": ("Buy on board", "easyJet Bistro food & drinks sold onboard", "Paid advance · Random free", "Random free seat assigned at check-in"),
    "OV": ("Paid add-on (~20–35 AED)", "Pre-book or buy onboard on Light & Friendly fares", "Paid on Light · Free on Flexi", "Advance seat included in Flexi"),
    "J9": ("Paid add-on (Jazeera Cafe)", "Pre-book or onboard purchase (~25–45 AED)", "Paid on Light/Value", "Included in Extra fare"),
    "XY": ("Paid onboard / pre-book", "Light fares exclude meals; Value+ offers pre-book", "Paid on Light · Free on Plus", "Standard seats included on Plus"),
    "F3": ("Paid onboard / pre-book", "Paid add-on or onboard cafe on Light & Fly", "Paid advance · Free check-in", "Random free seat at check-in"),
    "PC": ("Paid add-on (Pegasus Cafe)", "Pre-book or onboard (~25–55 AED) · Light has no meal", "Paid on Basic/Saver", "Random seat assigned at check-in"),
    "AK": ("Paid add-on (Santan)", "Pre-booked or buy-on-board meals on base fares", "Paid advance · Random free", "Random seat assigned at check-in"),
    "TR": ("Paid add-on (Scoot Cafe)", "Pre-book or buy-on-board on Fly/FlyBag fares", "Paid on base fares", "Paid advance seat selection"),
}


def get_carrier_extras(airline_codes: list[str]) -> FlightExtrasOut:
    """Return carrier meal & seat add-on reference details (never fabricates live add-on fees)."""
    unique_codes = [c.strip().upper() for c in airline_codes if c.strip()]
    fallback_url = get_airline_booking_url(unique_codes)

    templates = [(_CARRIER_EXTRAS[c], c) for c in unique_codes if c in _CARRIER_EXTRAS]
    if not templates:
        return FlightExtrasOut(
            meal_policy="varies",
            meal_summary="Meal inclusion depends on fare family — verify at airline checkout.",
            seat_selection_policy="Check seat selection fees during airline booking/check-in.",
            meal_title="Varies by fare family",
            meal_detail="Verify meal inclusion at airline checkout",
            seat_title="Check at booking",
            seat_detail="Standard seat fee depends on fare tier",
            addons_url=fallback_url,
        )

    if len(templates) == 1:
        tpl, code = templates[0]
        m_title, m_detail, s_title, s_detail = _CARRIER_EXTRA_TILES.get(
            code,
            ("See carrier policy", tpl.meal_summary, "Check at booking", tpl.seat_selection_policy),
        )
        return FlightExtrasOut(
            meal_policy=tpl.meal_policy,  # type: ignore[arg-type]
            meal_summary=tpl.meal_summary,
            seat_selection_policy=tpl.seat_selection_policy,
            meal_title=m_title,
            meal_detail=m_detail,
            seat_title=s_title,
            seat_detail=s_detail,
            addons_url=tpl.addons_url or fallback_url,
        )

    policies = {tpl.meal_policy for tpl, _ in templates}
    if policies == {"included"}:
        overall = "included"
    elif "included" in policies:
        overall = "varies"
    elif "paid_addon" in policies:
        overall = "paid_addon"
    else:
        overall = templates[0][0].meal_policy

    combined_meals = " · ".join(f"{code}: {tpl.meal_summary}" for tpl, code in templates[:2])
    first_tpl, first_code = templates[0]
    first_tile = _CARRIER_EXTRA_TILES.get(
        first_code,
        ("See carrier policy", first_tpl.meal_summary, "Check at booking", first_tpl.seat_selection_policy),
    )
    return FlightExtrasOut(
        meal_policy=overall,  # type: ignore[arg-type]
        meal_summary=combined_meals,
        seat_selection_policy=first_tpl.seat_selection_policy,
        meal_title=first_tile[0] if len(policies) == 1 else "Mixed carrier meal rules",
        meal_detail=" · ".join(
            f"{code}: {_CARRIER_EXTRA_TILES[code][0] if code in _CARRIER_EXTRA_TILES else tpl.meal_summary}"
            for tpl, code in templates[:2]
        ),
        seat_title=first_tile[2],
        seat_detail=first_tile[3],
        addons_url=first_tpl.addons_url or fallback_url,
    )


# Approximate static AED conversion multipliers from AED -> target currency for baggage fee estimates
# (Google Flights base fares come live in the requested currency; bag estimates are labeled "Est.")
AED_TO_CURRENCY: dict[str, float] = {
    "AED": 1.0,
    "USD": 0.2723,
    "EUR": 0.255,
    "GBP": 0.215,
    "INR": 23.0,
    "SAR": 1.021,
}


def convert_from_aed(amount_aed: float, target_currency: str) -> float:
    rate = AED_TO_CURRENCY.get(target_currency.upper(), 0.2723)
    return round(amount_aed * rate, 2)


def audit_baggage(
    airline_codes: list[str],
    required_kg: int,
    is_round_trip: bool,
    adults: int,
    currency: str,
    custom_fees_aed: dict[str, float] | None = None,
    is_split_ticket: bool = False,
    conservative_basic_buffer: bool = True,
    include_estimated_fees: bool = True,
) -> dict:
    """Audit baggage inclusion and estimate 20kg add-on fees for an itinerary."""
    custom_fees_aed = {k.upper(): float(v) for k, v in (custom_fees_aed or {}).items()}
    unique_codes = list(dict.fromkeys(c.upper() for c in airline_codes if c))

    if required_kg <= 0:
        return {
            "estimated_bag_fee": 0.0,
            "bag_fee_note": "No 20kg bag allowance requested (0kg selected).",
            "included_carryon_kg": None,
            "included_checked_kg": None,
            "is_underseat_only": False,
            "baggage_url": CARRIER_POLICIES.get(unique_codes[0], None).baggage_url
            if unique_codes and unique_codes[0] in CARRIER_POLICIES
            else None,
            "caveats": [],
        }

    # On split tickets, each ticket may charge separately; on single-ticket itineraries, use the strictest primary carrier
    policies = [CARRIER_POLICIES.get(code) for code in unique_codes]
    known_policies = [p for p in policies if p is not None]

    if not known_policies:
        if unique_codes and unique_codes[0] in custom_fees_aed:
            ways = 2 if is_round_trip else 1
            fee = convert_from_aed(custom_fees_aed[unique_codes[0]] * ways * adults, currency)
            return {
                "estimated_bag_fee": fee,
                "bag_fee_note": f"Custom 20kg bag fee override applied for {unique_codes[0]} (+{fee:.0f} {currency}).",
                "included_carryon_kg": None,
                "included_checked_kg": None,
                "is_underseat_only": False,
                "baggage_url": None,
                "caveats": [f"Custom {required_kg}kg bag fee override (+{fee:.0f} {currency}) applied for {unique_codes[0]}."],
            }
        return {
            "estimated_bag_fee": 0.0,
            "bag_fee_note": f"Verify {required_kg}kg cabin/checked baggage rules directly on airline site.",
            "included_carryon_kg": None,
            "included_checked_kg": None,
            "is_underseat_only": False,
            "baggage_url": None,
            "caveats": [f"Carrier baggage allowance ({', '.join(unique_codes) or 'Unknown'}) not in local table — verify {required_kg}kg rule directly."],
        }

    def _effective_oneway_aed(policy: CarrierBaggagePolicy) -> tuple[float, str]:
        if policy.code in custom_fees_aed:
            return float(custom_fees_aed[policy.code]), "custom"
        p_max = max(policy.included_carryon_kg or 0, policy.included_checked_kg or 0)
        if p_max >= required_kg:
            if conservative_basic_buffer and policy.lite_20kg_buffer_oneway_aed > 0:
                if include_estimated_fees:
                    return policy.lite_20kg_buffer_oneway_aed, "buffer"
                return 0.0, "extra_unpriced"
            return 0.0, "included"
        if include_estimated_fees:
            return policy.est_20kg_addon_oneway_aed, "addon"
        return 0.0, "extra_unpriced"

    # Evaluate worst-case (most restrictive) carrier among legs
    restrictive = max(
        known_policies,
        key=lambda p: (
            _effective_oneway_aed(p)[0],
            1 if _effective_oneway_aed(p)[1] == "extra_unpriced" else 0,
            1 if p.is_underseat_only_basic else 0,
        ),
    )
    is_underseat_only = any(p.is_underseat_only_basic for p in known_policies)
    min_carryon = min((p.included_carryon_kg or 0) for p in known_policies)
    min_checked = min((p.included_checked_kg or 0) for p in known_policies)

    caveats: list[str] = []
    if is_underseat_only:
        caveats.append(f"UNDERSEAT BAG ONLY on basic fare ({restrictive.name}) — 20kg requires paid bundle.")

    ways = 2 if is_round_trip else 1

    if is_split_ticket and len(known_policies) >= 2:
        out_p = known_policies[0]
        ret_p = known_policies[-1]
        out_aed, out_src = _effective_oneway_aed(out_p)
        ret_aed, ret_src = _effective_oneway_aed(ret_p)
        total_aed = (out_aed + ret_aed) * adults
        fee = convert_from_aed(total_aed, currency)
        if out_src == "custom" or ret_src == "custom":
            note = f"Custom 20kg bag fee override applied ({out_p.name} + {ret_p.name}): ~{fee:.0f} {currency}."
        elif out_src == "buffer" or ret_src == "buffer":
            note = f"Conservative Lite/Basic buffer ({out_p.name} + {ret_p.name}): ~{fee:.0f} {currency} — verify 20kg inclusion on airline site."
        elif out_src == "extra_unpriced" or ret_src == "extra_unpriced":
            note = f"Bag fees not estimated ({out_p.name} + {ret_p.name}) — verify {required_kg}kg allowance on airline checkout or enter fee above."
        else:
            note = f"Est. 20kg add-on for split tickets ({out_p.name} + {ret_p.name}): ~{fee:.0f} {currency}."
        if fee > 0:
            caveats.append(f"Estimated +{fee:.0f} {currency} for {required_kg}kg bag across separate tickets.")
        return {
            "estimated_bag_fee": fee,
            "bag_fee_note": note,
            "included_carryon_kg": min_carryon,
            "included_checked_kg": min_checked,
            "is_underseat_only": is_underseat_only,
            "baggage_url": restrictive.baggage_url,
            "caveats": caveats,
        }

    one_way_aed, fee_source = _effective_oneway_aed(restrictive)
    total_aed = one_way_aed * ways * adults
    fee = convert_from_aed(total_aed, currency)

    if fee_source == "custom":
        note = f"Custom 20kg bag fee override applied ({restrictive.name}): {fee:.0f} {currency} ({one_way_aed:.0f} AED/way)."
        if fee > 0:
            caveats.append(f"Custom {required_kg}kg bag fee override (+{fee:.0f} {currency}) applied for {restrictive.name}.")
    elif fee_source == "buffer":
        fare_lbl = restrictive.lite_fare_label or "Basic/Lite"
        trip_lbl = "RT" if is_round_trip else "1-way"
        note = (
            f"Conservative buffer (+{fee:.0f} {currency} {trip_lbl}): lowest live fare may be {fare_lbl} "
            f"({min_carryon}kg cabin only); verify 20kg inclusion on airline site."
        )
        caveats.append(
            f"Conservative {fare_lbl} buffer (+{fee:.0f} {currency}): live fare may exclude {required_kg}kg checked bag — verify on {restrictive.name} site."
        )
    elif fee_source == "included":
        max_included = max(min_carryon, min_checked)
        note = f"Included ({max_included}kg allowance meets {required_kg}kg requirement)."
    elif fee_source == "extra_unpriced":
        if is_underseat_only:
            note = f"Under-seat bag only on basic fare — {required_kg}kg bag extra (varies by route; check {restrictive.name} site or enter fee above)."
        elif restrictive.lite_fare_label:
            note = f"Lowest live fare may be {restrictive.lite_fare_label} ({min_carryon}kg cabin only) — verify {required_kg}kg checked bag on {restrictive.name} site."
        else:
            note = f"Base fare includes {min_carryon}kg cabin / {min_checked}kg checked — {required_kg}kg bag extra (varies by route; check {restrictive.name} site or enter fee above)."
    else:
        note = restrictive.policy_note
        if fee > 0:
            caveats.append(
                f"Base fare includes {min_carryon}kg cabin / {min_checked}kg checked — est. +{fee:.0f} {currency} for {required_kg}kg."
            )

    return {
        "estimated_bag_fee": fee,
        "bag_fee_note": note,
        "included_carryon_kg": min_carryon,
        "included_checked_kg": min_checked,
        "is_underseat_only": is_underseat_only,
        "baggage_url": restrictive.baggage_url,
        "caveats": caveats,
    }


def resolve_airline(code: str) -> Airline | None:
    """Resolve an IATA carrier code (including digit-prefixed like 6E, 5W, 3L) to fli.models.Airline."""
    clean = code.strip().upper().lstrip("_")
    if not clean:
        return None
    return getattr(Airline, clean, None) or getattr(Airline, f"_{clean}", None)


def search_airlines(query: str = "", limit: int = 16) -> list[dict[str, str]]:
    """Search curated regional/global carriers first, then all fli Airline enum entries."""
    q = query.strip().lower()

    if not q:
        return [
            {"code": p.code, "name": p.name}
            for p in list(CARRIER_POLICIES.values())[:limit]
        ]

    scored: list[tuple[int, str, str]] = []
    seen: set[str] = set()

    for p in CARRIER_POLICIES.values():
        code_l = p.code.lower()
        name_l = p.name.lower()
        score = None
        if code_l == q:
            score = 0
        elif code_l.startswith(q):
            score = 1
        elif name_l.startswith(q):
            score = 2
        elif q in name_l or q in code_l:
            score = 3
        if score is not None:
            scored.append((score, p.code, p.name))
            seen.add(p.code)

    scored.sort(key=lambda item: (item[0], item[2]))
    results = [{"code": code, "name": name} for _, code, name in scored[:limit]]

    if len(results) < limit:
        extra: list[tuple[int, str, str]] = []
        for member in Airline:
            clean_code = member.name.lstrip("_").upper()
            if clean_code in seen:
                continue
            code_l = clean_code.lower()
            name_l = member.value.lower()
            score = None
            if code_l == q:
                score = 0
            elif code_l.startswith(q):
                score = 1
            elif name_l.startswith(q):
                score = 2
            elif q in name_l or q in code_l:
                score = 3
            if score is not None:
                extra.append((score, clean_code, member.value))
                seen.add(clean_code)
        extra.sort(key=lambda item: (item[0], item[2]))
        for _, code, name in extra[: max(0, limit - len(results))]:
            results.append({"code": code, "name": name})

    return results
