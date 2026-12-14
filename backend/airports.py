"""Global airport directory, metro clusters, and fast autocomplete search."""

from __future__ import annotations

from dataclasses import dataclass
from fli.models import Airport


@dataclass(frozen=True)
class AirportInfo:
    iata: str
    name: str
    city: str
    country: str
    metro: str | None = None


CURATED_AIRPORTS: list[AirportInfo] = [
    # UAE & GCC
    AirportInfo("SHJ", "Sharjah International Airport", "Sharjah", "UAE", "UAE-NORTH"),
    AirportInfo("DXB", "Dubai International Airport", "Dubai", "UAE", "UAE-NORTH"),
    AirportInfo("DWC", "Al Maktoum International Airport", "Dubai", "UAE", "UAE-NORTH"),
    AirportInfo("AUH", "Zayed International Airport", "Abu Dhabi", "UAE", "UAE-NORTH"),
    AirportInfo("RKT", "Ras Al Khaimah International Airport", "Ras Al Khaimah", "UAE", "UAE-NORTH"),
    AirportInfo("DOH", "Hamad International Airport", "Doha", "Qatar"),
    AirportInfo("MCT", "Muscat International Airport", "Muscat", "Oman"),
    AirportInfo("SLL", "Salalah Airport", "Salalah", "Oman"),
    AirportInfo("BAH", "Bahrain International Airport", "Manama", "Bahrain"),
    AirportInfo("KWI", "Kuwait International Airport", "Kuwait City", "Kuwait"),
    AirportInfo("RUH", "King Khalid International Airport", "Riyadh", "Saudi Arabia"),
    AirportInfo("JED", "King Abdulaziz International Airport", "Jeddah", "Saudi Arabia"),
    AirportInfo("DMM", "King Fahd International Airport", "Dammam", "Saudi Arabia"),
    AirportInfo("MED", "Prince Mohammad Bin Abdulaziz Airport", "Medina", "Saudi Arabia"),
    # India
    AirportInfo("COK", "Cochin International Airport", "Kochi", "India"),
    AirportInfo("TRV", "Thiruvananthapuram International Airport", "Trivandrum", "India"),
    AirportInfo("CCJ", "Calicut International Airport", "Kozhikode", "India"),
    AirportInfo("CNN", "Kannur International Airport", "Kannur", "India"),
    AirportInfo("BOM", "Chhatrapati Shivaji Maharaj International Airport", "Mumbai", "India"),
    AirportInfo("DEL", "Indira Gandhi International Airport", "New Delhi", "India"),
    AirportInfo("BLR", "Kempegowda International Airport", "Bengaluru", "India"),
    AirportInfo("MAA", "Chennai International Airport", "Chennai", "India"),
    AirportInfo("HYD", "Rajiv Gandhi International Airport", "Hyderabad", "India"),
    AirportInfo("AMD", "Sardar Vallabhbhai Patel International Airport", "Ahmedabad", "India"),
    AirportInfo("GOI", "Dabolim Airport", "Goa", "India", "GOA"),
    AirportInfo("GOX", "Manohar International Airport", "Goa (Mopa)", "India", "GOA"),
    AirportInfo("CCU", "Netaji Subhas Chandra Bose International Airport", "Kolkata", "India"),
    AirportInfo("PNQ", "Pune Airport", "Pune", "India"),
    AirportInfo("CJB", "Coimbatore International Airport", "Coimbatore", "India"),
    AirportInfo("TRZ", "Tiruchirappalli International Airport", "Trichy", "India"),
    AirportInfo("IXE", "Mangaluru International Airport", "Mangalore", "India"),
    AirportInfo("IXM", "Madurai Airport", "Madurai", "India"),
    AirportInfo("JAI", "Jaipur International Airport", "Jaipur", "India"),
    AirportInfo("LKO", "Chaudhary Charan Singh International Airport", "Lucknow", "India"),
    AirportInfo("ATQ", "Sri Guru Ram Dass Jee International Airport", "Amritsar", "India"),
    AirportInfo("IXC", "Shaheed Bhagat Singh International Airport", "Chandigarh", "India"),
    # South Asia
    AirportInfo("CMB", "Bandaranaike International Airport", "Colombo", "Sri Lanka"),
    AirportInfo("MLE", "Velana International Airport", "Male", "Maldives"),
    AirportInfo("KTM", "Tribhuvan International Airport", "Kathmandu", "Nepal"),
    AirportInfo("DAC", "Hazrat Shahjalal International Airport", "Dhaka", "Bangladesh"),
    AirportInfo("KHI", "Jinnah International Airport", "Karachi", "Pakistan"),
    AirportInfo("LHE", "Allama Iqbal International Airport", "Lahore", "Pakistan"),
    AirportInfo("ISB", "Islamabad International Airport", "Islamabad", "Pakistan"),
    # Middle East / Caucasus / Turkey
    AirportInfo("IST", "Istanbul Airport", "Istanbul", "Turkey", "IST"),
    AirportInfo("SAW", "Sabiha Gokcen International Airport", "Istanbul", "Turkey", "IST"),
    AirportInfo("AYT", "Antalya Airport", "Antalya", "Turkey"),
    AirportInfo("TBS", "Tbilisi International Airport", "Tbilisi", "Georgia"),
    AirportInfo("BUS", "Batumi International Airport", "Batumi", "Georgia"),
    AirportInfo("GYD", "Heydar Aliyev International Airport", "Baku", "Azerbaijan"),
    AirportInfo("EVN", "Zvartnots International Airport", "Yerevan", "Armenia"),
    AirportInfo("AMM", "Queen Alia International Airport", "Amman", "Jordan"),
    AirportInfo("BEY", "Beirut-Rafic Hariri International Airport", "Beirut", "Lebanon"),
    AirportInfo("CAI", "Cairo International Airport", "Cairo", "Egypt", "CAI"),
    AirportInfo("SPX", "Sphinx International Airport", "Cairo", "Egypt", "CAI"),
    AirportInfo("SSH", "Sharm El Sheikh International Airport", "Sharm El Sheikh", "Egypt"),
    AirportInfo("HRG", "Hurghada International Airport", "Hurghada", "Egypt"),
    # Europe
    AirportInfo("LHR", "London Heathrow Airport", "London", "United Kingdom", "LON"),
    AirportInfo("LGW", "London Gatwick Airport", "London", "United Kingdom", "LON"),
    AirportInfo("STN", "London Stansted Airport", "London", "United Kingdom", "LON"),
    AirportInfo("LTN", "London Luton Airport", "London", "United Kingdom", "LON"),
    AirportInfo("MAN", "Manchester Airport", "Manchester", "United Kingdom"),
    AirportInfo("EDI", "Edinburgh Airport", "Edinburgh", "United Kingdom"),
    AirportInfo("BHX", "Birmingham Airport", "Birmingham", "United Kingdom"),
    AirportInfo("CDG", "Paris Charles de Gaulle Airport", "Paris", "France", "PAR"),
    AirportInfo("ORY", "Paris Orly Airport", "Paris", "France", "PAR"),
    AirportInfo("NCE", "Nice Cote d'Azur Airport", "Nice", "France"),
    AirportInfo("FRA", "Frankfurt Airport", "Frankfurt", "Germany"),
    AirportInfo("MUC", "Munich Airport", "Munich", "Germany"),
    AirportInfo("BER", "Berlin Brandenburg Airport", "Berlin", "Germany"),
    AirportInfo("DUS", "Dusseldorf Airport", "Dusseldorf", "Germany"),
    AirportInfo("AMS", "Amsterdam Airport Schiphol", "Amsterdam", "Netherlands"),
    AirportInfo("BRU", "Brussels Airport", "Brussels", "Belgium"),
    AirportInfo("ZRH", "Zurich Airport", "Zurich", "Switzerland"),
    AirportInfo("GVA", "Geneva Airport", "Geneva", "Switzerland"),
    AirportInfo("VIE", "Vienna International Airport", "Vienna", "Austria"),
    AirportInfo("PRG", "Vaclav Havel Airport Prague", "Prague", "Czechia"),
    AirportInfo("BUD", "Budapest Ferenc Liszt International Airport", "Budapest", "Hungary"),
    AirportInfo("WAW", "Warsaw Chopin Airport", "Warsaw", "Poland"),
    AirportInfo("KRK", "Krakow John Paul II International Airport", "Krakow", "Poland"),
    AirportInfo("FCO", "Leonardo da Vinci-Fiumicino Airport", "Rome", "Italy", "ROM"),
    AirportInfo("MXP", "Milan Malpensa Airport", "Milan", "Italy", "MIL"),
    AirportInfo("BGY", "Il Caravaggio International Airport", "Milan Bergamo", "Italy", "MIL"),
    AirportInfo("VCE", "Venice Marco Polo Airport", "Venice", "Italy"),
    AirportInfo("NAP", "Naples International Airport", "Naples", "Italy"),
    AirportInfo("MAD", "Adolfo Suarez Madrid-Barajas Airport", "Madrid", "Spain"),
    AirportInfo("BCN", "Josep Tarradellas Barcelona-El Prat Airport", "Barcelona", "Spain"),
    AirportInfo("LIS", "Humberto Delgado Airport", "Lisbon", "Portugal"),
    AirportInfo("ATH", "Athens International Airport", "Athens", "Greece"),
    AirportInfo("OTP", "Henri Coanda International Airport", "Bucharest", "Romania"),
    AirportInfo("SOF", "Sofia Airport", "Sofia", "Bulgaria"),
    AirportInfo("BEG", "Belgrade Nikola Tesla Airport", "Belgrade", "Serbia"),
    AirportInfo("TIA", "Tirana International Airport", "Tirana", "Albania"),
    AirportInfo("CPH", "Copenhagen Airport", "Copenhagen", "Denmark"),
    AirportInfo("OSL", "Oslo Airport", "Oslo", "Norway"),
    AirportInfo("ARN", "Stockholm Arlanda Airport", "Stockholm", "Sweden"),
    AirportInfo("HEL", "Helsinki Airport", "Helsinki", "Finland"),
    AirportInfo("DUB", "Dublin Airport", "Dublin", "Ireland"),
    # Asia-Pacific
    AirportInfo("BKK", "Suvarnabhumi Airport", "Bangkok", "Thailand", "BKK"),
    AirportInfo("DMK", "Don Mueang International Airport", "Bangkok", "Thailand", "BKK"),
    AirportInfo("HKT", "Phuket International Airport", "Phuket", "Thailand"),
    AirportInfo("SIN", "Singapore Changi Airport", "Singapore", "Singapore"),
    AirportInfo("KUL", "Kuala Lumpur International Airport", "Kuala Lumpur", "Malaysia"),
    AirportInfo("CGK", "Soekarno-Hatta International Airport", "Jakarta", "Indonesia"),
    AirportInfo("DPS", "Ngurah Rai International Airport", "Bali (Denpasar)", "Indonesia"),
    AirportInfo("SGN", "Tan Son Nhat International Airport", "Ho Chi Minh City", "Vietnam"),
    AirportInfo("HAN", "Noi Bai International Airport", "Hanoi", "Vietnam"),
    AirportInfo("MNL", "Ninoy Aquino International Airport", "Manila", "Philippines"),
    AirportInfo("HKG", "Hong Kong International Airport", "Hong Kong", "China"),
    AirportInfo("PVG", "Shanghai Pudong International Airport", "Shanghai", "China"),
    AirportInfo("PEK", "Beijing Capital International Airport", "Beijing", "China"),
    AirportInfo("CAN", "Guangzhou Baiyun International Airport", "Guangzhou", "China"),
    AirportInfo("ICN", "Incheon International Airport", "Seoul", "South Korea", "SEL"),
    AirportInfo("HND", "Tokyo Haneda Airport", "Tokyo", "Japan", "TYO"),
    AirportInfo("NRT", "Narita International Airport", "Tokyo", "Japan", "TYO"),
    AirportInfo("KIX", "Kansai International Airport", "Osaka", "Japan"),
    AirportInfo("TPE", "Taiwan Taoyuan International Airport", "Taipei", "Taiwan"),
    AirportInfo("ALA", "Almaty International Airport", "Almaty", "Kazakhstan"),
    AirportInfo("TAS", "Tashkent International Airport", "Tashkent", "Uzbekistan"),
    AirportInfo("SYD", "Sydney Kingsford Smith Airport", "Sydney", "Australia"),
    AirportInfo("MEL", "Melbourne Airport", "Melbourne", "Australia"),
    # North America & Africa
    AirportInfo("JFK", "John F. Kennedy International Airport", "New York", "USA", "NYC"),
    AirportInfo("EWR", "Newark Liberty International Airport", "New York / Newark", "USA", "NYC"),
    AirportInfo("LGA", "LaGuardia Airport", "New York", "USA", "NYC"),
    AirportInfo("IAD", "Washington Dulles International Airport", "Washington, D.C.", "USA", "WAS"),
    AirportInfo("BOS", "Boston Logan International Airport", "Boston", "USA"),
    AirportInfo("ORD", "O'Hare International Airport", "Chicago", "USA"),
    AirportInfo("ATL", "Hartsfield-Jackson Atlanta International Airport", "Atlanta", "USA"),
    AirportInfo("MIA", "Miami International Airport", "Miami", "USA"),
    AirportInfo("DFW", "Dallas/Fort Worth International Airport", "Dallas", "USA"),
    AirportInfo("IAH", "George Bush Intercontinental Airport", "Houston", "USA"),
    AirportInfo("SFO", "San Francisco International Airport", "San Francisco", "USA"),
    AirportInfo("LAX", "Los Angeles International Airport", "Los Angeles", "USA"),
    AirportInfo("SEA", "Seattle-Tacoma International Airport", "Seattle", "USA"),
    AirportInfo("YYZ", "Toronto Pearson International Airport", "Toronto", "Canada"),
    AirportInfo("YVR", "Vancouver International Airport", "Vancouver", "Canada"),
    AirportInfo("YUL", "Montreal-Trudeau International Airport", "Montreal", "Canada"),
    AirportInfo("NBO", "Jomo Kenyatta International Airport", "Nairobi", "Kenya"),
    AirportInfo("ADD", "Addis Ababa Bole International Airport", "Addis Ababa", "Ethiopia"),
    AirportInfo("JNB", "O. R. Tambo International Airport", "Johannesburg", "South Africa"),
    AirportInfo("CPT", "Cape Town International Airport", "Cape Town", "South Africa"),
    AirportInfo("CMN", "Mohammed V International Airport", "Casablanca", "Morocco"),
    AirportInfo("ZNZ", "Abeid Amani Karume International Airport", "Zanzibar", "Tanzania"),
]

_CURATED_MAP: dict[str, AirportInfo] = {a.iata: a for a in CURATED_AIRPORTS}


def resolve_airport(code: str) -> Airport | None:
    """Resolve an IATA code to fli.models.Airport enum if valid."""
    clean = code.strip().upper()
    if not clean:
        return None
    return getattr(Airport, clean, None)


def get_airport_info(code: str) -> AirportInfo | None:
    clean = code.strip().upper()
    if clean in _CURATED_MAP:
        return _CURATED_MAP[clean]
    enum_val = resolve_airport(clean)
    if enum_val is not None:
        return AirportInfo(iata=clean, name=enum_val.value, city=clean, country="")
    return None


def search_airports(query: str, limit: int = 12) -> list[dict]:
    """Search curated airports first, then fall back to fli's 7,883-airport enum."""
    q = query.strip().lower()
    if not q:
        return [
            {
                "iata": a.iata,
                "name": a.name,
                "city": a.city,
                "country": a.country,
                "metro": a.metro,
            }
            for a in CURATED_AIRPORTS[:limit]
        ]

    scored: list[tuple[int, AirportInfo]] = []
    seen: set[str] = set()
    for a in CURATED_AIRPORTS:
        iata_l = a.iata.lower()
        city_l = a.city.lower()
        name_l = a.name.lower()
        country_l = a.country.lower()
        score = None
        if iata_l == q:
            score = 0
        elif iata_l.startswith(q):
            score = 1
        elif city_l.startswith(q):
            score = 2
        elif name_l.startswith(q):
            score = 3
        elif q in city_l or q in name_l or q in country_l:
            score = 4
        if score is not None:
            scored.append((score, a))
            seen.add(a.iata)

    scored.sort(key=lambda item: (item[0], item[1].iata))
    results = [
        {
            "iata": a.iata,
            "name": a.name,
            "city": a.city,
            "country": a.country,
            "metro": a.metro,
        }
        for _, a in scored[:limit]
    ]

    if len(results) < limit and len(q) >= 2:
        q_upper = q.upper()
        for member in Airport:
            if member.name in seen:
                continue
            if member.name == q_upper or member.name.startswith(q_upper) or q in member.value.lower():
                results.append(
                    {
                        "iata": member.name,
                        "name": member.value,
                        "city": "",
                        "country": "",
                        "metro": None,
                    }
                )
                seen.add(member.name)
                if len(results) >= limit:
                    break

    return results
