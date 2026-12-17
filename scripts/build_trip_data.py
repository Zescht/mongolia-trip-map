from __future__ import annotations

import json
import math
import re
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
GPX_DIR = ROOT / "gpx"
OUTPUT = ROOT / "data" / "trip-data.js"
EARTH_RADIUS_KM = 6371.0088

DAY_COLORS = [
    "#ff5a45",
    "#f4b942",
    "#79c267",
    "#32b8c6",
    "#4f7cff",
    "#8b67d6",
    "#e75b9c",
    "#d97535",
]


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def child(element: ET.Element, name: str) -> ET.Element | None:
    return next((item for item in element if local_name(item.tag) == name), None)


def text_of(element: ET.Element | None, name: str, default: str | None = None) -> str | None:
    if element is None:
        return default
    item = child(element, name)
    return item.text.strip() if item is not None and item.text else default


def parse_number(value: str | None) -> float | None:
    try:
        return float(value) if value is not None else None
    except ValueError:
        return None


def parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def haversine(a: dict, b: dict) -> float:
    lat1, lat2 = math.radians(a["lat"]), math.radians(b["lat"])
    dlat = lat2 - lat1
    dlon = math.radians(b["lon"] - a["lon"])
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def point_line_distance(point: list[float], start: list[float], end: list[float]) -> float:
    if start == end:
        return math.dist(point, start)
    x, y = point
    x1, y1 = start
    x2, y2 = end
    dx, dy = x2 - x1, y2 - y1
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    return math.dist(point, [x1 + t * dx, y1 + t * dy])


def simplify(points: list[list[float]], tolerance: float = 0.00012) -> list[list[float]]:
    if len(points) <= 2:
        return points
    stack = [(0, len(points) - 1)]
    keep = {0, len(points) - 1}
    while stack:
        first, last = stack.pop()
        furthest_index = None
        furthest_distance = 0.0
        for index in range(first + 1, last):
            distance = point_line_distance(points[index], points[first], points[last])
            if distance > furthest_distance:
                furthest_index = index
                furthest_distance = distance
        if furthest_index is not None and furthest_distance > tolerance:
            keep.add(furthest_index)
            stack.append((first, furthest_index))
            stack.append((furthest_index, last))
    return [points[index] for index in sorted(keep)]


def rounded(value: float | None, digits: int = 1) -> float | None:
    return round(value, digits) if value is not None else None


def summarize(values: list[float]) -> dict | None:
    if not values:
        return None
    return {
        "count": len(values),
        "min": rounded(min(values)),
        "max": rounded(max(values)),
        "average": rounded(sum(values) / len(values)),
    }


def day_from_filename(path: Path, fallback: datetime | None) -> tuple[str, str]:
    match = re.match(r"(\d{2})_(\d{2})", path.stem)
    year = fallback.year if fallback else 2026
    if match:
        day, month = map(int, match.groups())
        iso = f"{year:04d}-{month:02d}-{day:02d}"
        return iso, f"{day:02d}.{month:02d}.{year:04d}"
    iso = fallback.date().isoformat() if fallback else path.stem
    return iso, iso


def parse_gpx(path: Path) -> tuple[dict, list[list[list[float]]]]:
    root = ET.parse(path).getroot()
    metadata = child(root, "metadata")
    metadata_time_raw = text_of(metadata, "time")
    metadata_time = parse_time(metadata_time_raw)
    track = child(root, "trk")

    links = []
    for link in metadata if metadata is not None else []:
        if local_name(link.tag) == "link":
            links.append({"href": link.attrib.get("href", ""), "text": text_of(link, "text", "")})

    segments: list[list[dict]] = []
    field_names: set[str] = {"lat", "lon"}
    extension_values: dict[str, list[float]] = defaultdict(list)
    raw_points = 0

    for segment in track if track is not None else []:
        if local_name(segment.tag) != "trkseg":
            continue
        points = []
        for node in segment:
            if local_name(node.tag) != "trkpt":
                continue
            point = {
                "lat": float(node.attrib["lat"]),
                "lon": float(node.attrib["lon"]),
                "ele": parse_number(text_of(node, "ele")),
                "timeRaw": text_of(node, "time"),
            }
            point["time"] = parse_time(point["timeRaw"])
            if point["ele"] is not None:
                field_names.add("ele")
            if point["time"] is not None:
                field_names.add("time")
            extensions = child(node, "extensions")
            if extensions is not None:
                for value_node in extensions.iter():
                    if value_node is extensions or len(value_node):
                        continue
                    value = parse_number(value_node.text.strip() if value_node.text else None)
                    name = local_name(value_node.tag)
                    field_names.add(name)
                    if value is not None:
                        extension_values[name].append(value)
                    if name.lower() == "hr":
                        point["hr"] = value
            points.append(point)
            raw_points += 1
        if points:
            segments.append(points)

    flat = [point for segment in segments for point in segment]
    if not flat:
        raise ValueError(f"No track points found in {path.name}")

    total_distance = 0.0
    elevation_gain = 0.0
    elevation_loss = 0.0
    cumulative = 0.0
    enriched = []
    for segment in segments:
        previous = None
        for point in segment:
            if previous is not None:
                delta = haversine(previous, point)
                total_distance += delta
                cumulative += delta
                if point["ele"] is not None and previous["ele"] is not None:
                    elevation_delta = point["ele"] - previous["ele"]
                    if elevation_delta > 0:
                        elevation_gain += elevation_delta
                    else:
                        elevation_loss += abs(elevation_delta)
            enriched.append({**point, "distance": cumulative})
            previous = point

    times = [point["time"] for point in flat if point["time"]]
    elevations = [point["ele"] for point in flat if point["ele"] is not None]
    heart_rates = extension_values.get("hr", [])
    start_time = min(times) if times else metadata_time
    end_time = max(times) if times else metadata_time
    duration = (end_time - start_time).total_seconds() if start_time and end_time else None

    max_profile_points = 220
    stride = max(1, math.ceil(len(enriched) / max_profile_points))
    sampled = enriched[::stride]
    if enriched[-1] is not sampled[-1]:
        sampled.append(enriched[-1])
    profile = [
        {
            "distanceKm": rounded(point["distance"], 2),
            "elevationM": rounded(point["ele"], 1),
            "heartRate": rounded(point.get("hr"), 0),
            "time": point["timeRaw"],
        }
        for point in sampled
    ]

    geometry = [simplify([[point["lon"], point["lat"]] for point in segment]) for segment in segments]
    bounds = {
        "west": min(point["lon"] for point in flat),
        "south": min(point["lat"] for point in flat),
        "east": max(point["lon"] for point in flat),
        "north": max(point["lat"] for point in flat),
    }
    day_id, day_label = day_from_filename(path, start_time)
    leg_match = re.search(r"_(\d{2})$", path.stem)
    leg_number = int(leg_match.group(1)) if leg_match else 0
    leg_id = re.sub(r"[^a-z0-9]+", "-", path.stem.lower()).strip("-")

    extension_summary = {name: summarize(values) for name, values in sorted(extension_values.items())}
    leg = {
        "id": leg_id,
        "fileName": path.name,
        "dayId": day_id,
        "dayLabel": day_label,
        "legNumber": leg_number,
        "name": text_of(track, "name", path.stem),
        "type": text_of(track, "type", ""),
        "creator": root.attrib.get("creator", ""),
        "gpxVersion": root.attrib.get("version", ""),
        "metadataTime": metadata_time_raw,
        "metadataLinks": links,
        "startTime": start_time.isoformat().replace("+00:00", "Z") if start_time else None,
        "endTime": end_time.isoformat().replace("+00:00", "Z") if end_time else None,
        "start": {"lat": flat[0]["lat"], "lon": flat[0]["lon"]},
        "end": {"lat": flat[-1]["lat"], "lon": flat[-1]["lon"]},
        "bounds": bounds,
        "fields": sorted(field_names),
        "extensionSummary": extension_summary,
        "profile": profile,
        "stats": {
            "distanceKm": rounded(total_distance, 1),
            "durationSeconds": round(duration) if duration is not None else None,
            "pointCount": raw_points,
            "segmentCount": len(segments),
            "renderPointCount": sum(len(segment) for segment in geometry),
            "elevationMinM": rounded(min(elevations)) if elevations else None,
            "elevationMaxM": rounded(max(elevations)) if elevations else None,
            "elevationGainM": rounded(elevation_gain),
            "elevationLossM": rounded(elevation_loss),
            "heartRateMin": rounded(min(heart_rates), 0) if heart_rates else None,
            "heartRateMax": rounded(max(heart_rates), 0) if heart_rates else None,
            "heartRateAverage": rounded(sum(heart_rates) / len(heart_rates), 0) if heart_rates else None,
        },
    }
    return leg, geometry


def main() -> None:
    files = sorted(path for path in GPX_DIR.glob("*.gpx") if path.is_file())
    if not files:
        raise SystemExit("No GPX files found")

    legs = []
    geometries = {}
    for path in files:
        leg, geometry = parse_gpx(path)
        legs.append(leg)
        geometries[leg["id"]] = geometry

    day_ids = sorted({leg["dayId"] for leg in legs})
    color_by_day = {day_id: DAY_COLORS[index % len(DAY_COLORS)] for index, day_id in enumerate(day_ids)}
    days = []
    for day_id in day_ids:
        day_legs = [leg for leg in legs if leg["dayId"] == day_id]
        day_legs.sort(key=lambda leg: (leg["startTime"] or "", leg["legNumber"], leg["fileName"]))
        for index, leg in enumerate(day_legs, start=1):
            leg["color"] = color_by_day[day_id]
            leg["displayNumber"] = index
        days.append({
            "id": day_id,
            "label": day_legs[0]["dayLabel"],
            "color": color_by_day[day_id],
            "legIds": [leg["id"] for leg in day_legs],
        })

    ordered_legs = [next(leg for leg in legs if leg["id"] == leg_id) for day in days for leg_id in day["legIds"]]
    features = []
    for leg in ordered_legs:
        coordinates = geometries[leg["id"]]
        geometry = {"type": "LineString", "coordinates": coordinates[0]} if len(coordinates) == 1 else {
            "type": "MultiLineString", "coordinates": coordinates
        }
        features.append({
            "type": "Feature",
            "id": leg["id"],
            "properties": {
                "id": leg["id"],
                "dayId": leg["dayId"],
                "name": leg["name"],
                "color": leg["color"],
            },
            "geometry": geometry,
        })

    all_bounds = {
        "west": min(leg["bounds"]["west"] for leg in legs),
        "south": min(leg["bounds"]["south"] for leg in legs),
        "east": max(leg["bounds"]["east"] for leg in legs),
        "north": max(leg["bounds"]["north"] for leg in legs),
    }
    trip_data = {
        "generatedAt": datetime.now().astimezone().isoformat(),
        "title": "Unterwegs in der Mongolei",
        "bounds": all_bounds,
        "days": days,
        "legs": ordered_legs,
        "routes": {"type": "FeatureCollection", "features": features},
    }

    OUTPUT.parent.mkdir(exist_ok=True)
    payload = json.dumps(trip_data, ensure_ascii=False, separators=(",", ":"))
    OUTPUT.write_text(f"window.TRIP_DATA={payload};\n", encoding="utf-8")
    print(f"Built {OUTPUT.relative_to(ROOT)} from {len(files)} GPX files ({len(payload) / 1024:.1f} KiB)")


if __name__ == "__main__":
    main()
