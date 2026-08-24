import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet-polylineoffset";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { GLTFLoader } from "../node_modules/three/examples/jsm/loaders/GLTFLoader.js";
import worldAtlas from "world-atlas/countries-110m.json";
import landCruiserModelUrl from "../toyota_land_cruiser_j200_2017.glb?url";
import "./styles.css";
import { tripContent } from "./content.js";

const gpxAssets = import.meta.glob("../gpx/*.gpx", {
  query: "?url",
  import: "default",
  eager: true
});

const pictureAssets = import.meta.glob("../Picture/**/*.{jpg,jpeg,png,webp,gif,avif,mp4,webm,mov}", {
  query: "?url",
  import: "default",
  eager: true
});

// Begin fetching the 10 MB vehicle while the landing view is visible. Keeping
// the bytes (rather than a parsed scene) lets every journey create a fresh
// Three.js hierarchy without showing the procedural fallback during decoding.
const landCruiserModelData = fetch(landCruiserModelUrl)
  .then(response => {
    if (!response.ok) throw new Error(`Vehicle model request failed (${response.status})`);
    return response.arrayBuffer();
  })
  .catch(error => {
    console.warn("Land Cruiser model could not be prefetched.", error);
    return null;
  });

const DAY_COLORS = ["#e85b2b", "#d6a321", "#23867a", "#ff2d8d", "#173f8f", "#bd4968", "#557a3e", "#b46831"];
const MONGOLIA_CENTER = [46.8625, 103.8467];
const PAGE_SIZE = 100;
const SHARED_CORRIDOR_PAIRS = [
  ["09.07", "12.07"],
  ["13.07", "16.07"],
  ["12.07", "16.07"]
];
const SHARED_CORRIDOR_RADIUS_METRES = 50;
const SHARED_CORRIDOR_HALF_WEIGHT = 4;
const SHARED_CORRIDOR_HOVER_HALF_WEIGHT = 5.25;
const SHARED_CORRIDOR_OFFSET_RATIO = .44;
const DAY_ONE_DRAW_DURATION = 18_000;

const state = {
  routes: [],
  days: [],
  selectedRoute: null,
  activeDay: "all",
  journeyStarted: false,
  journeyAnimating: false,
  journeyVehicle: null,
  journeyVehicle3d: null,
  journeyVehicleAnchors: null,
  journeyVehicleConnector: null,
  journeyVehicleHeading: null,
  journeyVehicleScreenPosition: null,
  page: 1,
  objectUrls: [],
  fullBounds: null,
  backend: { cloudStorage: false, editorProtected: false, uploadLimitMb: 95 }
};

const els = Object.fromEntries([
  "start-travel", "intro-card", "explore-button", "trip-distance", "trip-days", "trip-day-word", "trip-points", "day-list",
  "detail-panel", "panel-color", "panel-eyebrow", "panel-title", "panel-subtitle", "panel-close",
  "metric-grid", "route-note", "route-note-input", "edit-note-button", "note-actions", "save-note",
  "cancel-note", "media-upload", "media-grid", "upload-note", "see-more-button", "data-modal", "modal-backdrop",
  "modal-close", "data-modal-title", "data-summary", "table-caption", "download-gpx-list", "data-table-head",
  "data-table-body", "pagination", "reset-map", "about-button", "about-modal", "about-close", "toast",
  "loading-screen"
].map(id => [id, document.getElementById(id)]));

const map = L.map("map", {
  center: MONGOLIA_CENTER,
  zoom: 5,
  minZoom: 3,
  maxZoom: 17,
  zoomControl: false,
  preferCanvas: false
});

const perspectiveScene = document.createElement("div");
perspectiveScene.className = "map-perspective-scene";
const leafletMapPane = map.getPane("mapPane");
leafletMapPane.parentNode.insertBefore(perspectiveScene, leafletMapPane);
perspectiveScene.appendChild(leafletMapPane);

function topojsonCountries(topology) {
  const { scale = [1, 1], translate = [0, 0] } = topology.transform || {};
  const decodedArcs = new Map();
  const decodeArc = reference => {
    const arcIndex = reference < 0 ? ~reference : reference;
    if (!decodedArcs.has(arcIndex)) {
      let x = 0;
      let y = 0;
      decodedArcs.set(arcIndex, topology.arcs[arcIndex].map(([deltaX, deltaY]) => {
        x += deltaX;
        y += deltaY;
        return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
      }));
    }
    const coordinates = decodedArcs.get(arcIndex);
    return reference < 0 ? [...coordinates].reverse() : coordinates;
  };
  const joinArcs = references => {
    const coordinates = [];
    references.forEach(reference => {
      const arc = decodeArc(reference);
      if (coordinates.length) coordinates.pop();
      coordinates.push(...arc);
    });
    while (coordinates.length < 4 && coordinates.length) coordinates.push(coordinates[0]);
    return coordinates;
  };
  const features = topology.objects.countries.geometries.map(country => ({
    type: "Feature",
    id: country.id,
    properties: country.properties || {},
    geometry: country.type === "Polygon"
      ? { type: "Polygon", coordinates: country.arcs.map(joinArcs) }
      : { type: "MultiPolygon", coordinates: country.arcs.map(polygon => polygon.map(joinArcs)) }
  }));
  return { type: "FeatureCollection", features };
}

function addLocalBasemap() {
  map.createPane("geographyPane");
  map.getPane("geographyPane").style.zIndex = "180";
  map.getPane("geographyPane").style.pointerEvents = "none";
  map.createPane("countryLabelPane");
  map.getPane("countryLabelPane").style.zIndex = "190";
  map.getPane("countryLabelPane").style.pointerEvents = "none";

  for (let longitude = -180; longitude <= 180; longitude += 10) {
    L.polyline([[-80, longitude], [80, longitude]], {
      pane: "geographyPane", color: "#8d9b92", weight: .45, opacity: .18, interactive: false
    }).addTo(map);
  }
  for (let latitude = -80; latitude <= 80; latitude += 10) {
    L.polyline([[latitude, -180], [latitude, 180]], {
      pane: "geographyPane", color: "#8d9b92", weight: .45, opacity: .18, interactive: false
    }).addTo(map);
  }

  const countries = topojsonCountries(worldAtlas);
  const regionalLabels = new Set(["Mongolia", "China", "Russia", "Kazakhstan", "Kyrgyzstan"]);
  L.geoJSON(countries, {
    pane: "geographyPane",
    interactive: false,
    style: country => ({
      color: country.properties.name === "Mongolia" ? "#78877b" : "#aeb8ae",
      weight: country.properties.name === "Mongolia" ? 1.15 : .65,
      fillColor: country.properties.name === "Mongolia" ? "#d1dac7" : "#e5e7dd",
      fillOpacity: country.properties.name === "Mongolia" ? .96 : .88
    }),
    onEachFeature: (country, layer) => {
      if (!regionalLabels.has(country.properties.name)) return;
      const center = layer.getBounds().getCenter();
      L.marker(center, {
        pane: "countryLabelPane",
        interactive: false,
        icon: L.divIcon({
          className: "country-label",
          html: `<span>${country.properties.name}</span>`,
          iconSize: [120, 20],
          iconAnchor: [60, 10]
        })
      }).addTo(map);
    }
  }).addTo(map);

  L.marker([47.8864, 106.9057], {
    pane: "countryLabelPane",
    interactive: false,
    icon: L.divIcon({
      className: "city-label",
      html: "<i></i><span>Ulaanbaatar</span>",
      iconSize: [110, 20],
      iconAnchor: [5, 10]
    })
  }).addTo(map);
  map.attributionControl.addAttribution('<a href="https://www.naturalearthdata.com/">Natural Earth</a>');
}

addLocalBasemap();

// Preserve the detailed original design when online. The bundled Natural Earth
// layer sits below these tiles and remains visible if the tile host is blocked.
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

function fileInfo(path, url) {
  const fileName = path.split("/").pop();
  const baseName = fileName.replace(/\.gpx$/i, "");
  const dateMatch = baseName.match(/^(\d{2}\.\d{2})/);
  if (!dateMatch) return null;
  const partMatch = baseName.match(/\s-\s(\d+)$/);
  return {
    path,
    url,
    fileName,
    baseName,
    dayKey: dateMatch[1],
    part: partMatch ? Number(partMatch[1]) : 1,
    isConnector: /connector/i.test(baseName)
  };
}

function mediaTypeFromName(fileName) {
  const extension = fileName.split(".").pop()?.toLowerCase();
  const types = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    gif: "image/gif", avif: "image/avif", mp4: "video/mp4", webm: "video/webm",
    mov: "video/quicktime"
  };
  return types[extension] || "application/octet-stream";
}

function seededShuffle(items, seed = 0x4d4f4e47) {
  const shuffled = [...items];
  let value = seed >>> 0;
  const random = () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 0x100000000;
  };
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function assignBuiltInMedia(dayKeys) {
  const assignments = Object.fromEntries(dayKeys.map(dayKey => [dayKey, []]));
  const pictures = seededShuffle(Object.entries(pictureAssets).sort(([a], [b]) => a.localeCompare(b)));
  pictures.forEach(([path, url], index) => {
    const dayKey = dayKeys[index % dayKeys.length];
    const name = path.split("/").pop();
    assignments[dayKey].push({
      id: `built-in:${path}`,
      name,
      type: mediaTypeFromName(name),
      size: null,
      url,
      createdAt: index,
      builtIn: true
    });
  });
  return assignments;
}

function daySortValue(dayKey) {
  const [day, month] = dayKey.split(".").map(Number);
  return month * 100 + day;
}

function formatDay(dayKey, withYear = false) {
  const [day, month] = dayKey.split(".").map(Number);
  const date = new Date(Date.UTC(2026, month - 1, day));
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" } : {})
  }).format(date);
}

function directChild(node, localName) {
  return [...node.children].find(child => child.localName === localName) || null;
}

function leafValues(node, output = {}, prefix = "") {
  for (const child of node?.children || []) {
    if (child.children.length) {
      leafValues(child, output, prefix);
    } else {
      let key = child.localName || child.nodeName;
      if (output[key] !== undefined) key = `${prefix}${key}`;
      output[key] = child.textContent.trim();
    }
  }
  return output;
}

function parseGpx(xmlText, info) {
  const xml = new DOMParser().parseFromString(xmlText, "application/xml");
  const error = xml.querySelector("parsererror");
  if (error) throw new Error(`Could not parse ${info.fileName}`);

  const root = xml.documentElement;
  const track = [...root.children].find(node => node.localName === "trk");
  const metadataNode = [...root.children].find(node => node.localName === "metadata");
  const metadata = {
    creator: root.getAttribute("creator") || "Unknown",
    version: root.getAttribute("version") || "—",
    ...leafValues(metadataNode, {}, "metadata_"),
    track_name: directChild(track, "name")?.textContent.trim() || info.baseName,
    track_type: directChild(track, "type")?.textContent.trim() || (info.isConnector ? "connector" : "—")
  };

  const segmentNodes = [...(track?.children || [])].filter(node => node.localName === "trkseg");
  const segments = segmentNodes.map((segmentNode, segmentIndex) =>
    [...segmentNode.children]
      .filter(node => node.localName === "trkpt")
      .map((node, pointIndex) => {
        const fields = leafValues(node);
        return {
          segment: segmentIndex + 1,
          point: pointIndex + 1,
          latitude: Number(node.getAttribute("lat")),
          longitude: Number(node.getAttribute("lon")),
          ...fields
        };
      })
  ).filter(segment => segment.length);

  const points = segments.flat();
  return { ...info, metadata, segments, points, xmlText };
}

function haversine(a, b) {
  const toRad = degrees => degrees * Math.PI / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function routeStats(route) {
  let distance = 0;
  let ascent = 0;
  let descent = 0;
  const elevations = [];
  const heartRates = [];
  for (const segment of route.segments) {
    for (let i = 0; i < segment.length; i += 1) {
      const point = segment[i];
      const ele = Number(point.ele);
      const hr = Number(point.hr);
      if (Number.isFinite(ele)) elevations.push(ele);
      if (Number.isFinite(hr)) heartRates.push(hr);
      if (i > 0) {
        distance += haversine(segment[i - 1], point);
        const previousEle = Number(segment[i - 1].ele);
        if (Number.isFinite(ele) && Number.isFinite(previousEle)) {
          const delta = ele - previousEle;
          if (delta > 0) ascent += delta;
          else descent += Math.abs(delta);
        }
      }
    }
  }
  const timed = route.points.filter(point => point.time && !Number.isNaN(Date.parse(point.time)));
  const start = timed.length ? new Date(timed[0].time) : null;
  const end = timed.length ? new Date(timed[timed.length - 1].time) : null;
  const durationMs = start && end ? Math.max(0, end - start) : null;
  return {
    distance,
    ascent,
    descent,
    minElevation: elevations.length ? Math.min(...elevations) : null,
    maxElevation: elevations.length ? Math.max(...elevations) : null,
    avgElevation: elevations.length ? elevations.reduce((a, b) => a + b, 0) / elevations.length : null,
    avgHr: heartRates.length ? heartRates.reduce((a, b) => a + b, 0) / heartRates.length : null,
    maxHr: heartRates.length ? Math.max(...heartRates) : null,
    start,
    end,
    durationMs,
    speed: durationMs ? distance / (durationMs / 3_600_000) : null,
    pointCount: route.points.length
  };
}

function aggregateDay(day, routes, builtInMedia) {
  const finite = values => values.filter(Number.isFinite);
  const starts = routes.map(route => route.stats.start?.getTime()).filter(Number.isFinite);
  const ends = routes.map(route => route.stats.end?.getTime()).filter(Number.isFinite);
  const durationMs = finite(routes.map(route => route.stats.durationMs)).reduce((sum, value) => sum + value, 0) || null;
  const distance = routes.reduce((sum, route) => sum + route.stats.distance, 0);
  const points = routes.flatMap(route => route.points.map(point => ({
    recording: route.baseName,
    route_type: route.isConnector ? "connector" : "recorded",
    ...point
  })));
  const recordedCount = routes.filter(route => !route.isConnector).length;
  const connectorCount = routes.filter(route => route.isConnector).length;
  return {
    ...day,
    dayKey: day.key,
    baseName: day.key,
    routes,
    points,
    builtInMedia,
    recordedCount,
    connectorCount,
    stats: {
      distance,
      ascent: routes.reduce((sum, route) => sum + route.stats.ascent, 0),
      descent: routes.reduce((sum, route) => sum + route.stats.descent, 0),
      minElevation: Math.min(...finite(routes.map(route => route.stats.minElevation))),
      maxElevation: Math.max(...finite(routes.map(route => route.stats.maxElevation))),
      durationMs,
      start: starts.length ? new Date(Math.min(...starts)) : null,
      end: ends.length ? new Date(Math.max(...ends)) : null,
      speed: durationMs ? distance / (durationMs / 3_600_000) : null,
      pointCount: points.length,
      segmentCount: routes.reduce((sum, route) => sum + route.segments.length, 0)
    }
  };
}

function formatNumber(value, digits = 0) {
  return Number.isFinite(value) ? value.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits }) : "—";
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return "—";
  const minutes = Math.round(ms / 60000);
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function formatTime(date) {
  return date ? date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) : "—";
}

function projectToMetres(point) {
  return {
    x: point.longitude * 111_320 * Math.cos(47 * Math.PI / 180),
    y: point.latitude * 110_540
  };
}

function corridorSegmentGrid(segments, cellSize = SHARED_CORRIDOR_RADIUS_METRES) {
  const grid = new Map();
  for (const points of segments) {
    for (let index = 1; index < points.length; index++) {
      const start = projectToMetres(points[index - 1]);
      const end = projectToMetres(points[index]);
      const segment = { start, end };
      const minX = Math.floor((Math.min(start.x, end.x) - SHARED_CORRIDOR_RADIUS_METRES) / cellSize);
      const maxX = Math.floor((Math.max(start.x, end.x) + SHARED_CORRIDOR_RADIUS_METRES) / cellSize);
      const minY = Math.floor((Math.min(start.y, end.y) - SHARED_CORRIDOR_RADIUS_METRES) / cellSize);
      const maxY = Math.floor((Math.max(start.y, end.y) + SHARED_CORRIDOR_RADIUS_METRES) / cellSize);
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          const key = `${x},${y}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(segment);
        }
      }
    }
  }
  return grid;
}

function isNearSharedCorridor(point, grid) {
  const projected = projectToMetres(point);
  const gridX = Math.floor(projected.x / SHARED_CORRIDOR_RADIUS_METRES);
  const gridY = Math.floor(projected.y / SHARED_CORRIDOR_RADIUS_METRES);
  return (grid.get(`${gridX},${gridY}`) || []).some(segment =>
    squaredDistanceToSegment(projected, segment.start, segment.end) <= SHARED_CORRIDOR_RADIUS_METRES ** 2
  );
}

function smoothSharedFlags(flags) {
  const smoothed = [...flags];
  let index = 0;
  while (index < smoothed.length) {
    if (smoothed[index]) { index++; continue; }
    const start = index;
    while (index < smoothed.length && !smoothed[index]) index++;
    if (start > 0 && index < smoothed.length && index - start <= 10) smoothed.fill(true, start, index);
  }
  index = 0;
  while (index < smoothed.length) {
    if (!smoothed[index]) { index++; continue; }
    const start = index;
    while (index < smoothed.length && smoothed[index]) index++;
    if (index - start < 4) smoothed.fill(false, start, index);
  }
  return smoothed;
}

function splitDisplaySegment(points, nearbyPoints) {
  if (points.length < 2) return [];
  const flags = smoothSharedFlags(points.map(point => isNearSharedCorridor(point, nearbyPoints)));
  const pieces = [];
  let start = 0;
  let shared = flags[0];
  for (let index = 1; index < points.length; index++) {
    if (flags[index] === shared) continue;
    pieces.push({ points: points.slice(Math.max(0, start - 1), index + 1), shared });
    start = index;
    shared = flags[index];
  }
  pieces.push({ points: points.slice(Math.max(0, start - 1)), shared });
  return pieces.filter(piece => piece.points.length > 1);
}

function squaredDistanceToSegment(point, start, end) {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  if (!deltaX && !deltaY) return (point.x - start.x) ** 2 + (point.y - start.y) ** 2;
  const position = Math.max(0, Math.min(1,
    ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) / (deltaX ** 2 + deltaY ** 2)
  ));
  const nearestX = start.x + position * deltaX;
  const nearestY = start.y + position * deltaY;
  return (point.x - nearestX) ** 2 + (point.y - nearestY) ** 2;
}

function smoothSharedCentreline(points, toleranceMetres = 25) {
  if (points.length <= 2) return [...points];
  const projected = points.map(projectToMetres);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const ranges = [[0, points.length - 1]];
  while (ranges.length) {
    const [start, end] = ranges.pop();
    let furthestIndex = -1;
    let furthestDistance = 0;
    for (let index = start + 1; index < end; index++) {
      const distance = squaredDistanceToSegment(projected[index], projected[start], projected[end]);
      if (distance > furthestDistance) {
        furthestDistance = distance;
        furthestIndex = index;
      }
    }
    if (furthestIndex > -1 && furthestDistance > toleranceMetres ** 2) {
      keep[furthestIndex] = 1;
      ranges.push([start, furthestIndex], [furthestIndex, end]);
    }
  }
  return points.filter((point, index) => keep[index]);
}

function sharedCorridorTolerance(zoom = map.getZoom()) {
  const metresPerPixel = 156_543.03392 * Math.cos(MONGOLIA_CENTER[0] * Math.PI / 180) / (2 ** zoom);
  return Math.max(25, metresPerPixel * .65);
}

function refreshSharedCorridorGeometry() {
  const tolerance = sharedCorridorTolerance();
  for (const day of state.days) {
    day.layer?.eachLayer(layer => {
      if (!layer.options.sharedCorridor || !layer.options.sharedSourcePoints) return;
      const points = smoothSharedCentreline(layer.options.sharedSourcePoints, tolerance);
      layer.setLatLngs(canonicalLatLngs(points, true));
    });
  }
}

function prepareDisplaySegments() {
  if (!map.getPane("sharedCorridorPane")) {
    map.createPane("sharedCorridorPane");
    map.getPane("sharedCorridorPane").style.zIndex = "410";
  }
  for (const route of state.routes) {
    route.displaySegments = route.segments.map(points => ({ points, shared: false }));
  }
  const tolerance = sharedCorridorTolerance();
  for (const [firstDayKey, secondDayKey] of SHARED_CORRIDOR_PAIRS) {
    const firstDay = state.days.find(day => day.dayKey === firstDayKey);
    const secondDay = state.days.find(day => day.dayKey === secondDayKey);
    if (!firstDay || !secondDay) continue;
    const pairKey = `${firstDayKey}|${secondDayKey}`;
    const secondGrid = corridorSegmentGrid(secondDay.routes.flatMap(route => route.segments));
    const sharedCentreline = firstDay.routes.flatMap(route =>
      route.segments.flatMap(points => splitDisplaySegment(points, secondGrid)).filter(piece => piece.shared).map(piece => ({
        ...piece,
        pairKey,
        offsetSign: -1,
        sourcePoints: [...piece.points],
        points: smoothSharedCentreline(piece.points, tolerance)
      }))
    );
    if (!sharedCentreline.length) continue;
    firstDay.routes[0].displaySegments.push(...sharedCentreline);
    secondDay.routes[0].displaySegments.push(...sharedCentreline.map(piece => ({
        ...piece,
        offsetSign: 1,
        sourcePoints: piece.sourcePoints,
        points: [...piece.points]
    })));
  }
}

function canonicalLatLngs(points, shared) {
  const latLngs = points.map(point => [point.latitude, point.longitude]);
  if (!shared || latLngs.length < 2) return latLngs;
  const first = latLngs[0];
  const last = latLngs[latLngs.length - 1];
  if (first[1] > last[1] || (first[1] === last[1] && first[0] > last[0])) latLngs.reverse();
  return latLngs;
}

function styleDayRoute(day, { opacity, weight }) {
  day.layer.eachLayer(layer => {
    const layerWeight = layer.options.sharedCorridor
      ? (weight > 4.5 ? SHARED_CORRIDOR_HOVER_HALF_WEIGHT : SHARED_CORRIDOR_HALF_WEIGHT)
      : weight;
    layer.setStyle({ opacity, weight: layerWeight });
    if (layer.options.sharedCorridor) layer.setOffset(layer.options.offsetSign * layerWeight * SHARED_CORRIDOR_OFFSET_RATIO);
  });
  day.displayOpacity = opacity;
  day.displayWeight = weight;
}

function refreshRouteStyles() {
  for (const day of state.days) {
    let opacity = .92;
    let weight = 4.5;
    if (state.selectedRoute) {
      const selected = day.dayKey === state.selectedRoute.dayKey;
      opacity = selected ? 1 : .13;
      weight = selected ? 7 : 4.5;
    } else if (state.activeDay !== "all") {
      opacity = day.dayKey === state.activeDay ? .95 : .16;
    }
    styleDayRoute(day, { opacity, weight });
  }
  setDayCalloutFocus(state.selectedRoute?.dayKey || state.activeDay);
}

function createDayRouteLayer(day) {
  const group = L.featureGroup();
  for (const route of day.routes) {
    route.displayLayers = route.displaySegments.map(piece => {
      const offsetSign = piece.offsetSign || 0;
      const sharedWeight = SHARED_CORRIDOR_HALF_WEIGHT;
      const sharedOffset = piece.shared ? offsetSign * sharedWeight * SHARED_CORRIDOR_OFFSET_RATIO : 0;
      const layer = L.polyline(canonicalLatLngs(piece.points, piece.shared), {
        pane: piece.shared ? "sharedCorridorPane" : "overlayPane",
        color: day.color,
        weight: piece.shared ? sharedWeight : 4.5,
        opacity: .92,
        offset: sharedOffset,
        offsetSign,
        sharedCorridor: piece.shared,
        sharedPairKey: piece.pairKey || null,
        sharedSourcePoints: piece.shared ? piece.sourcePoints : null,
        playbackPoints: piece.points,
        smoothFactor: piece.shared ? 0 : 1,
        lineCap: "round",
        lineJoin: "round",
        interactive: true,
        className: `route-line route-${day.dayKey.replace(".", "-")}${piece.shared ? " shared-corridor" : ""}`
      });
      group.addLayer(layer);
      return layer;
    });
    route.layer = group;
  }
  group.on("mouseover", () => styleDayRoute(day, { opacity: 1, weight: 7 }));
  group.on("mouseout", refreshRouteStyles);
  group.on("click", event => {
    L.DomEvent.stopPropagation(event);
    selectRoute(day);
  });
  group.addTo(map);
  day.layer = group;
  day.displayOpacity = .92;
  day.displayWeight = 4.5;
}

function createDayCallouts() {
  if (!map.getPane("dayCalloutPane")) {
    map.createPane("dayCalloutPane");
    map.getPane("dayCalloutPane").style.zIndex = "425";
    map.getPane("dayCalloutPane").style.pointerEvents = "none";
  }

  state.days.forEach((day, index) => {
    const points = day.points.filter(point => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
    const anchor = points[Math.floor(points.length / 2)];
    if (!anchor) return;
    day.callout = L.marker([anchor.latitude, anchor.longitude], {
      pane: "dayCalloutPane",
      interactive: false,
      icon: L.divIcon({
        className: "day-callout",
        html: `<span style="--day-color:${day.color}"><i></i>Day ${index + 1}</span>`,
        iconSize: [72, 38],
        iconAnchor: [36, 72]
      })
    }).addTo(map);
  });
}

function setDayCalloutFocus(dayKey = "all") {
  for (const day of state.days) {
    day.callout?.setOpacity(dayKey === "all" || day.dayKey === dayKey ? 1 : .25);
  }
}

function clearRouteDrawingStyles(day) {
  day.layer.eachLayer(layer => {
    const path = layer._path;
    if (!path) return;
    path.getAnimations?.().forEach(animation => animation.cancel());
    path.style.strokeDasharray = "";
    path.style.strokeDashoffset = "";
  });
}

function removeJourneyVehicle() {
  state.journeyVehicle3d?.dispose();
  state.journeyVehicle3d = null;
  Object.values(state.journeyVehicleAnchors || {}).forEach(anchor => anchor.remove());
  state.journeyVehicleAnchors = null;
  state.journeyVehicleConnector?.remove();
  state.journeyVehicleConnector = null;
  state.journeyVehicle?.remove();
  state.journeyVehicle = null;
  state.journeyVehicleHeading = null;
  state.journeyVehicleScreenPosition = null;
}

function taperedBoxGeometry(bottomWidth, bottomLength, topWidth, topLength, height) {
  const bw = bottomWidth / 2;
  const bl = bottomLength / 2;
  const tw = topWidth / 2;
  const tl = topLength / 2;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([
    -bw, 0, -bl, bw, 0, -bl, bw, 0, bl, -bw, 0, bl,
    -tw, height, -tl, tw, height, -tl, tw, height, tl, -tw, height, tl
  ], 3));
  geometry.setIndex([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7
  ]);
  geometry.computeVertexNormals();
  return geometry;
}

function createJourneyVehicle3d(canvas, fallback) {
  try {
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(132, 132, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, 1, .1, 100);
    // Match the apparent viewing elevation of the CSS-tilted map so the car
    // reads as resting on the map plane instead of being filmed from the side.
    camera.position.set(0, 10.8, 7.4);
    camera.lookAt(0, .48, 0);

    scene.add(new THREE.HemisphereLight(0xf5fbf8, 0x53605a, 2.2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 4.2);
    keyLight.position.set(-4, 10, -2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    keyLight.shadow.camera.left = -5;
    keyLight.shadow.camera.right = 5;
    keyLight.shadow.camera.top = 5;
    keyLight.shadow.camera.bottom = -5;
    scene.add(keyLight);

    const paint = new THREE.MeshPhysicalMaterial({ color: 0xb9c1bf, metalness: .42, roughness: .28, clearcoat: .72, clearcoatRoughness: .2 });
    const paintLight = new THREE.MeshPhysicalMaterial({ color: 0xdbe0df, metalness: .36, roughness: .25, clearcoat: .78, clearcoatRoughness: .17 });
    const darkTrim = new THREE.MeshStandardMaterial({ color: 0x26302d, metalness: .15, roughness: .65 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x344e54, metalness: .15, roughness: .12, clearcoat: 1 });
    const tireMaterial = new THREE.MeshStandardMaterial({ color: 0x151918, roughness: .88 });
    const hubMaterial = new THREE.MeshStandardMaterial({ color: 0x8d9794, metalness: .72, roughness: .25 });
    const headlightMaterial = new THREE.MeshStandardMaterial({ color: 0xffed9d, emissive: 0xffd35c, emissiveIntensity: 1.4 });
    const tailLightMaterial = new THREE.MeshStandardMaterial({ color: 0xa9271f, emissive: 0x5f0804, emissiveIntensity: .8 });

    const vehicle = new THREE.Group();
    const vehicleBody = new THREE.Group();
    const wheels = [];
    const frontWheelPivots = [];
    vehicle.add(vehicleBody);
    scene.add(vehicle);

    const addMesh = (geometry, material, position, rotation = null) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...position);
      if (rotation) mesh.rotation.set(...rotation);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      vehicleBody.add(mesh);
      return mesh;
    };

    addMesh(new RoundedBoxGeometry(2.28, .5, 4.48, 4, .13), paint, [0, .72, 0]);
    addMesh(new RoundedBoxGeometry(2.12, .22, 4.16, 3, .08), paintLight, [0, 1.02, 0]);
    addMesh(new RoundedBoxGeometry(1.82, .22, 1.22, 3, .09), paintLight, [0, 1.22, -1.38], [-.07, 0, 0]);
    addMesh(taperedBoxGeometry(1.84, 2.34, 1.46, 1.55, .82), paint, [0, 1.08, .18]);
    addMesh(new RoundedBoxGeometry(1.43, .12, 1.5, 3, .055), paintLight, [0, 1.94, .19]);

    addMesh(new THREE.BoxGeometry(1.45, .52, .055), glass, [0, 1.57, -.64], [-.36, 0, 0]);
    addMesh(new THREE.BoxGeometry(1.45, .46, .055), glass, [0, 1.55, 1.02], [.34, 0, 0]);
    addMesh(new THREE.BoxGeometry(.055, .47, 1.34), glass, [-.79, 1.57, .2], [0, 0, -.16]);
    addMesh(new THREE.BoxGeometry(.055, .47, 1.34), glass, [.79, 1.57, .2], [0, 0, .16]);

    addMesh(new THREE.BoxGeometry(2.34, .24, .24), darkTrim, [0, .72, -2.23]);
    addMesh(new THREE.BoxGeometry(2.34, .24, .24), darkTrim, [0, .72, 2.23]);
    for (const x of [-.69, .69]) {
      addMesh(new THREE.BoxGeometry(.42, .2, .09), headlightMaterial, [x, 1.04, -2.18]);
      addMesh(new THREE.BoxGeometry(.43, .2, .09), tailLightMaterial, [x, 1.03, 2.18]);
    }

    const wheelGeometry = new THREE.CylinderGeometry(.47, .47, .42, 24);
    wheelGeometry.rotateZ(Math.PI / 2);
    const hubGeometry = new THREE.CylinderGeometry(.2, .2, .445, 20);
    hubGeometry.rotateZ(Math.PI / 2);
    for (const x of [-1.18, 1.18]) {
      for (const z of [-1.4, 1.4]) {
        const steeringPivot = new THREE.Group();
        steeringPivot.position.set(x, .48, z);
        vehicleBody.add(steeringPivot);
        if (z < 0) frontWheelPivots.push(steeringPivot);

        const rollingWheel = new THREE.Group();
        steeringPivot.add(rollingWheel);
        const tire = new THREE.Mesh(wheelGeometry, tireMaterial);
        const hub = new THREE.Mesh(hubGeometry, hubMaterial);
        tire.castShadow = tire.receiveShadow = true;
        hub.castShadow = hub.receiveShadow = true;
        rollingWheel.add(tire, hub);
        wheels.push(rollingWheel);
      }
    }

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.ShadowMaterial({ color: 0x18201c, opacity: .22 }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = .01;
    shadow.receiveShadow = true;
    scene.add(shadow);

    let wheelAngle = 0;
    let displayedHeading = 0;
    let hasHeading = false;
    let lastUpdateTime = 0;
    let bodyRoll = 0;
    let bodyPitch = 0;
    let steeringAngle = 0;
    let displayedSpeedKph = 0;
    let disposed = false;
    const rearGroundAnchor = new THREE.Vector3(0, .04, 1.35);

    const disposeObjectResources = object => {
      object.traverse(child => {
        child.geometry?.dispose();
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.filter(Boolean).forEach(material => {
          Object.values(material).forEach(value => {
            if (value?.isTexture) value.dispose();
          });
          material.dispose();
        });
      });
    };

    const modelReady = landCruiserModelData
      .then(data => {
        if (!data) throw new Error("Vehicle model data is unavailable");
        return new GLTFLoader().parseAsync(data.slice(0), "");
      })
      .then(gltf => {
        if (disposed) {
          disposeObjectResources(gltf.scene);
          return;
        }

        vehicleBody.children.forEach(disposeObjectResources);
        vehicleBody.clear();
        wheels.length = 0;
        frontWheelPivots.length = 0;

        const model = gltf.scene;
        const modelPivot = new THREE.Group();
        modelPivot.name = "LandCruiserModelPivot";
        model.name = "ToyotaLandCruiserJ2002017";

        model.updateMatrixWorld(true);
        const initialBounds = new THREE.Box3().setFromObject(model);
        const initialSize = initialBounds.getSize(new THREE.Vector3());
        const footprint = Math.max(initialSize.x, initialSize.z);
        const modelScale = footprint > 0 ? 4.55 / footprint : 1;
        model.scale.multiplyScalar(modelScale);
        model.updateMatrixWorld(true);

        const scaledBounds = new THREE.Box3().setFromObject(model);
        const scaledCenter = scaledBounds.getCenter(new THREE.Vector3());
        model.position.set(-scaledCenter.x, -scaledBounds.min.y + .045, -scaledCenter.z);

        // The downloaded Sketchfab model faces +Z. The journey renderer uses -Z
        // as the vehicle's nose so that its existing route heading remains correct.
        modelPivot.rotation.y = Math.PI;
        modelPivot.add(model);
        vehicleBody.add(modelPivot);

        const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        model.traverse(object => {
          if (!object.isMesh) return;
          object.castShadow = true;
          object.receiveShadow = true;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.filter(Boolean).forEach(material => {
            Object.values(material).forEach(value => {
              if (value?.isTexture) value.anisotropy = maxAnisotropy;
            });
          });
        });

        // The downloaded model has no wheel rig and uses generic mesh names.
        // Locate its four tire meshes by their circular proportions, then move
        // every nearby wheel component under a proper steer/roll hierarchy.
        modelPivot.updateWorldMatrix(true, true);
        const pivotInverse = new THREE.Matrix4().copy(modelPivot.matrixWorld).invert();
        const wheelEntries = [];
        model.traverse(object => {
          if (!object.isMesh || !object.geometry) return;
          object.geometry.computeBoundingBox();
          const relativeMatrix = new THREE.Matrix4().multiplyMatrices(pivotInverse, object.matrixWorld);
          const bounds = object.geometry.boundingBox.clone().applyMatrix4(relativeMatrix);
          const size = bounds.getSize(new THREE.Vector3());
          const center = bounds.getCenter(new THREE.Vector3());
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          wheelEntries.push({ object, size, center, materialNames: materials.filter(Boolean).map(material => material.name) });
        });

        const tireEntries = wheelEntries
          .filter(entry =>
            entry.materialNames.includes("Material__1388") &&
            entry.size.y > .55 && entry.size.z > .55 && entry.size.x < .4 &&
            Math.abs(entry.size.y - entry.size.z) < .12
          )
          .sort((first, second) => second.size.y * second.size.z - first.size.y * first.size.z)
          .slice(0, 4);

        for (const tireEntry of tireEntries) {
          const steeringPivot = new THREE.Group();
          const rollingPivot = new THREE.Group();
          steeringPivot.name = `WheelSteer_${wheels.length + 1}`;
          rollingPivot.name = `WheelRoll_${wheels.length + 1}`;
          steeringPivot.position.copy(tireEntry.center);
          steeringPivot.userData.steeringDirection = -1;
          steeringPivot.add(rollingPivot);
          modelPivot.add(steeringPivot);
          modelPivot.updateWorldMatrix(true, true);

          const parts = wheelEntries.filter(entry =>
            entry.center.distanceTo(tireEntry.center) < .52 &&
            entry.size.x < .46 && entry.size.y < .9 && entry.size.z < .9
          );
          parts.forEach(entry => rollingPivot.attach(entry.object));
          wheels.push(rollingPivot);
          // In model-pivot space +Z is the nose; the parent rotates it to the
          // renderer's -Z convention.
          if (tireEntry.center.z > 0) frontWheelPivots.push(steeringPivot);
        }

        canvas.dataset.vehicleModel = "land-cruiser-j200-2017";
        canvas.dataset.wheelCount = String(wheels.length);

        renderer.render(scene, camera);
      })
      .catch(error => {
        console.warn("Land Cruiser model could not be loaded; retaining the procedural vehicle fallback.", error);
      });

    const update = (targetHeading = displayedHeading, time = performance.now(), driving = false, travelPixels = 0, speedKph = 0, steeringTarget = null) => {
      const deltaTime = lastUpdateTime ? Math.min(.05, Math.max(.001, (time - lastUpdateTime) / 1000)) : 1 / 60;
      if (!hasHeading) {
        displayedHeading = targetHeading;
        hasHeading = true;
      }
      const headingError = THREE.MathUtils.degToRad(((targetHeading - displayedHeading + 540) % 360) - 180);
      const targetSpeedKph = driving ? THREE.MathUtils.clamp(speedKph, 0, 140) : 0;
      const previousSpeedKph = displayedSpeedKph;
      displayedSpeedKph += (targetSpeedKph - displayedSpeedKph) * (1 - Math.exp(-deltaTime * 3.2));
      const speedInfluence = THREE.MathUtils.clamp(displayedSpeedKph / 105, 0, 1);
      const yawResponse = 1 - Math.exp(-deltaTime * THREE.MathUtils.lerp(7.5, 6, speedInfluence));
      const maximumYawRate = THREE.MathUtils.lerp(1.8, 1.35, speedInfluence);
      const yawStep = driving
        ? THREE.MathUtils.clamp(headingError * yawResponse, -maximumYawRate * deltaTime, maximumYawRate * deltaTime)
        : headingError;
      displayedHeading += THREE.MathUtils.radToDeg(yawStep);

      const yawRate = yawStep / deltaTime;
      const steeringResponse = 1 - Math.exp(-deltaTime * 8);
      const bodyResponse = 1 - Math.exp(-deltaTime * 5);
      const targetSteering = driving
        ? THREE.MathUtils.clamp(Number.isFinite(steeringTarget) ? steeringTarget : headingError * 1.15, -.36, .36)
        : 0;
      const targetRoll = driving ? THREE.MathUtils.clamp(-yawRate * speedInfluence * .035, -.035, .035) : 0;
      const accelerationKphPerSecond = (displayedSpeedKph - previousSpeedKph) / deltaTime;
      const targetPitch = driving ? THREE.MathUtils.clamp(-accelerationKphPerSecond * .00005, -.02, .02) : 0;

      steeringAngle += (targetSteering - steeringAngle) * steeringResponse;
      bodyRoll += (targetRoll - bodyRoll) * bodyResponse;
      bodyPitch += (targetPitch - bodyPitch) * bodyResponse;
      vehicle.rotation.y = THREE.MathUtils.degToRad(-displayedHeading);
      vehicle.position.y = .06;
      vehicleBody.rotation.z = bodyRoll;
      vehicleBody.rotation.x = bodyPitch;
      frontWheelPivots.forEach(pivot => {
        pivot.rotation.y = steeringAngle * (pivot.userData.steeringDirection || 1);
      });
      if (driving) wheelAngle -= Math.min(24, travelPixels) / 9;
      wheels.forEach(wheel => { wheel.rotation.x = wheelAngle; });
      canvas.dataset.wheelAngle = wheelAngle.toFixed(3);
      canvas.dataset.speedKph = displayedSpeedKph.toFixed(1);
      canvas.dataset.heading = displayedHeading.toFixed(2);
      canvas.dataset.steering = THREE.MathUtils.radToDeg(steeringAngle).toFixed(2);
      renderer.render(scene, camera);
      lastUpdateTime = time;

      // Project a real point beneath the rear axle into the canvas. The model
      // rotates inside the canvas, so this attachment point cannot be a fixed
      // CSS offset if the route is to remain visibly connected at every yaw.
      const projectedAnchor = vehicle.localToWorld(rearGroundAnchor.clone()).project(camera);
      const canvasAnchorX = (projectedAnchor.x * .5 + .5) * 132;
      const canvasAnchorY = (-projectedAnchor.y * .5 + .5) * 132;
      const stageScale = 1.12;
      const stageOriginX = 66;
      const stageOriginY = 132 * .72;
      const attachment = {
        x: stageOriginX + (canvasAnchorX - stageOriginX) * stageScale,
        y: stageOriginY + (canvasAnchorY - stageOriginY) * stageScale
      };
      canvas.dataset.anchorX = attachment.x.toFixed(2);
      canvas.dataset.anchorY = attachment.y.toFixed(2);
      return attachment;
    };
    update(0, 0, false);

    return {
      update,
      ready: modelReady,
      dispose() {
        disposed = true;
        disposeObjectResources(scene);
        renderer.dispose();
        renderer.forceContextLoss?.();
      }
    };
  } catch (error) {
    console.warn("WebGL vehicle unavailable; using the basic vehicle fallback.", error);
    canvas.hidden = true;
    fallback.hidden = false;
    return { update() {}, dispose() {} };
  }
}

function createJourneyVehicle() {
  removeJourneyVehicle();
  const vehicle = document.createElement("div");
  vehicle.className = "journey-vehicle-icon journey-vehicle-overlay";
  vehicle.setAttribute("aria-hidden", "true");
  vehicle.innerHTML = `
    <div class="journey-vehicle-stage">
      <div class="journey-vehicle">
        <canvas class="journey-vehicle-canvas" width="132" height="132"></canvas>
        <span class="journey-vehicle-fallback" hidden>◆</span>
      </div>
    </div>`;
  document.getElementById("app").appendChild(vehicle);
  state.journeyVehicle = vehicle;
  state.journeyVehicle3d = createJourneyVehicle3d(
    vehicle.querySelector(".journey-vehicle-canvas"),
    vehicle.querySelector(".journey-vehicle-fallback")
  );
  return state.journeyVehicle;
}

function svgPointAtLength(path, length) {
  return path.getPointAtLength(Math.max(0, Math.min(path.getTotalLength(), length)));
}

function createRoutePlayback(points = []) {
  const samples = [];
  let previousPoint = null;
  let cumulativeDistanceKm = 0;

  for (const point of points) {
    if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) continue;
    if (previousPoint) cumulativeDistanceKm += haversine(previousPoint, point);
    previousPoint = point;

    const timeMs = Date.parse(point.time);
    if (!Number.isFinite(timeMs)) continue;
    const previousSample = samples[samples.length - 1];
    if (previousSample && timeMs <= previousSample.timeMs) {
      if (timeMs === previousSample.timeMs) previousSample.distanceKm = cumulativeDistanceKm;
      continue;
    }
    samples.push({ timeMs, distanceKm: cumulativeDistanceKm, speedKph: 0 });
  }

  if (samples.length < 2) return null;
  const totalDistanceKm = samples[samples.length - 1].distanceKm - samples[0].distanceKm;
  const durationMs = samples[samples.length - 1].timeMs - samples[0].timeMs;
  if (!(totalDistanceKm > 0) || !(durationMs > 0)) return null;

  // A roughly one-minute symmetric window removes GPS speed spikes without
  // erasing genuine stops and slower road sections.
  const smoothingRadius = 15;
  samples.forEach((sample, index) => {
    const before = samples[Math.max(0, index - smoothingRadius)];
    const after = samples[Math.min(samples.length - 1, index + smoothingRadius)];
    const hours = (after.timeMs - before.timeMs) / 3_600_000;
    sample.speedKph = hours > 0
      ? THREE.MathUtils.clamp((after.distanceKm - before.distanceKm) / hours, 0, 140)
      : 0;
  });

  return {
    samples,
    startTimeMs: samples[0].timeMs,
    durationMs,
    startDistanceKm: samples[0].distanceKm,
    totalDistanceKm
  };
}

function routePlaybackAt(profile, elapsedFraction) {
  if (!profile) return null;
  const fraction = THREE.MathUtils.clamp(elapsedFraction, 0, 1);
  const targetTime = profile.startTimeMs + profile.durationMs * fraction;
  const samples = profile.samples;
  let low = 0;
  let high = samples.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (samples[middle].timeMs <= targetTime) low = middle;
    else high = middle;
  }

  const before = samples[low];
  const after = samples[Math.min(samples.length - 1, low + 1)];
  const interval = after.timeMs - before.timeMs;
  const localProgress = interval > 0 ? THREE.MathUtils.clamp((targetTime - before.timeMs) / interval, 0, 1) : 0;
  const distanceKm = THREE.MathUtils.lerp(before.distanceKm, after.distanceKm, localProgress) - profile.startDistanceKm;
  return {
    progress: THREE.MathUtils.clamp(distanceKm / profile.totalDistanceKm, 0, 1),
    distanceKm,
    speedKph: THREE.MathUtils.lerp(before.speedKph, after.speedKph, localProgress)
  };
}

function smoothPathPoint(path, length, radius) {
  const totalLength = path.getTotalLength();
  const clampedLength = THREE.MathUtils.clamp(length, 0, totalLength);
  const rawPoint = svgPointAtLength(path, clampedLength);
  if (!(radius > 0) || clampedLength === 0 || clampedLength === totalLength) return rawPoint;

  let weightedX = 0;
  let weightedY = 0;
  let totalWeight = 0;
  const weights = [1, 2, 3, 4, 5, 4, 3, 2, 1];
  weights.forEach((weight, index) => {
    const offset = (index - 4) / 4 * radius;
    const point = svgPointAtLength(path, clampedLength + offset);
    weightedX += point.x * weight;
    weightedY += point.y * weight;
    totalWeight += weight;
  });

  // Preserve the exact endpoints and blend into the smoothed trajectory. This
  // removes GPS micro-zigzags without making the car jump at start or finish.
  const edgeRatio = THREE.MathUtils.clamp(Math.min(clampedLength, totalLength - clampedLength) / radius, 0, 1);
  const blend = edgeRatio * edgeRatio * (3 - 2 * edgeRatio);
  return {
    x: THREE.MathUtils.lerp(rawPoint.x, weightedX / totalWeight, blend),
    y: THREE.MathUtils.lerp(rawPoint.y, weightedY / totalWeight, blend)
  };
}

function criticallyDampedProgress(current, target, velocity, smoothTime, deltaTime) {
  const angularFrequency = 2 / Math.max(.05, smoothTime);
  const displacement = current - target;
  const decay = Math.exp(-angularFrequency * deltaTime);
  const step = (velocity + angularFrequency * displacement) * deltaTime;
  const nextVelocity = (velocity - angularFrequency * step) * decay;
  const nextValue = target + (displacement + step) * decay;
  return {
    value: THREE.MathUtils.clamp(nextValue, current, target),
    velocity: Math.max(0, nextVelocity)
  };
}

function journeyScreenAnchors(path, points) {
  const svg = path.ownerSVGElement;
  if (!svg) return null;
  const existingAnchors = state.journeyVehicleAnchors;
  if (!existingAnchors || existingAnchors.tip.ownerSVGElement !== svg) {
    Object.values(existingAnchors || {}).forEach(anchor => anchor.remove());
    state.journeyVehicleAnchors = Object.fromEntries(Object.keys(points).map(key => {
      const anchor = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      anchor.classList.add("journey-vehicle-anchor");
      anchor.setAttribute("r", ".2");
      svg.appendChild(anchor);
      return [key, anchor];
    }));
  } else {
    Object.keys(points).forEach(key => {
      if (state.journeyVehicleAnchors[key]) return;
      const anchor = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      anchor.classList.add("journey-vehicle-anchor");
      anchor.setAttribute("r", ".2");
      svg.appendChild(anchor);
      state.journeyVehicleAnchors[key] = anchor;
    });
  }

  return Object.fromEntries(Object.entries(points).map(([key, point]) => {
    const anchor = state.journeyVehicleAnchors[key];
    anchor.setAttribute("cx", point.x);
    anchor.setAttribute("cy", point.y);
    const bounds = anchor.getBoundingClientRect();
    return [key, {
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2
    }];
  }));
}

function updateJourneyTrailConnector(item, rawTip, carTip, rawBehind, carRear, carFront) {
  const svg = item.path.ownerSVGElement;
  if (!svg) return;
  if (!state.journeyVehicleConnector || state.journeyVehicleConnector.ownerSVGElement !== svg) {
    state.journeyVehicleConnector?.remove();
    state.journeyVehicleConnector = document.createElementNS("http://www.w3.org/2000/svg", "path");
    state.journeyVehicleConnector.classList.add("journey-vehicle-connector");
    state.journeyVehicleConnector.setAttribute("fill", "none");
    state.journeyVehicleConnector.setAttribute("stroke-linecap", "round");
    state.journeyVehicleConnector.setAttribute("stroke-linejoin", "round");
    state.journeyVehicleConnector.setAttribute("pointer-events", "none");
    svg.appendChild(state.journeyVehicleConnector);
  }

  const connector = state.journeyVehicleConnector;
  connector.setAttribute("stroke", item.path.getAttribute("stroke") || getComputedStyle(item.path).stroke);
  connector.setAttribute("stroke-width", item.path.getAttribute("stroke-width") || "5");
  connector.setAttribute("opacity", item.path.getAttribute("stroke-opacity") || "1");

  const separation = Math.hypot(carTip.x - rawTip.x, carTip.y - rawTip.y);
  if (separation < .15) {
    connector.setAttribute("d", `M ${rawTip.x} ${rawTip.y} L ${carTip.x} ${carTip.y}`);
    return;
  }

  const normalise = (x, y, fallbackX, fallbackY) => {
    const length = Math.hypot(x, y);
    if (length > .001) return { x: x / length, y: y / length };
    const fallbackLength = Math.max(.001, Math.hypot(fallbackX, fallbackY));
    return { x: fallbackX / fallbackLength, y: fallbackY / fallbackLength };
  };
  const carDirection = normalise(carFront.x - carRear.x, carFront.y - carRear.y, carTip.x - rawTip.x, carTip.y - rawTip.y);
  const routeDirection = normalise(rawTip.x - rawBehind.x, rawTip.y - rawBehind.y, carDirection.x, carDirection.y);
  const handle = Math.min(16, separation * .48);
  const firstControl = {
    x: rawTip.x + routeDirection.x * handle,
    y: rawTip.y + routeDirection.y * handle
  };
  const secondControl = {
    x: carTip.x - carDirection.x * handle,
    y: carTip.y - carDirection.y * handle
  };
  connector.setAttribute(
    "d",
    `M ${rawTip.x} ${rawTip.y} C ${firstControl.x} ${firstControl.y}, ${secondControl.x} ${secondControl.y}, ${carTip.x} ${carTip.y}`
  );
}

function placeJourneyVehicle(item, progress, motion = {}, frameTime = performance.now()) {
  if (!state.journeyVehicle) return;
  const routeLength = item.length * progress;
  const speedKph = Number.isFinite(motion.speedKph) ? motion.speedKph : 0;
  const trajectoryRadius = THREE.MathUtils.clamp(20 + speedKph * .2, 20, 44);
  const rawTip = svgPointAtLength(item.path, routeLength);
  const rawBehind = svgPointAtLength(item.path, routeLength - 18);
  const tip = smoothPathPoint(item.path, routeLength, trajectoryRadius);
  // A car looks farther ahead as it speeds up. The deliberately longer range
  // stops the steering controller from chasing every short GPX segment.
  const halfWheelbase = THREE.MathUtils.clamp(20 + speedKph * .05, 20, 26);
  const lookAheadDistance = THREE.MathUtils.clamp(58 + speedKph * .42, 58, 104);
  const rearSample = smoothPathPoint(item.path, routeLength - halfWheelbase, trajectoryRadius);
  const frontSample = smoothPathPoint(item.path, routeLength + halfWheelbase, trajectoryRadius);
  const lookAhead = smoothPathPoint(item.path, routeLength + lookAheadDistance, trajectoryRadius);
  const screen = journeyScreenAnchors(item.path, { tip, rearSample, frontSample, lookAhead });
  if (!screen) return;

  // The body follows the averaged wheelbase tangent. The farther look-ahead
  // point controls only the front-wheel steering, as it would on a real car.
  let deltaX = screen.frontSample.x - screen.rearSample.x;
  let deltaY = screen.frontSample.y - screen.rearSample.y;
  if (Math.hypot(deltaX, deltaY) < 1) {
    deltaX = screen.tip.x - screen.rearSample.x;
    deltaY = screen.tip.y - screen.rearSample.y;
  }
  const rawHeading = Math.atan2(deltaY, deltaX) * 180 / Math.PI + 90;
  const lookAheadX = screen.lookAhead.x - screen.tip.x;
  const lookAheadY = screen.lookAhead.y - screen.tip.y;
  const lookAheadPixels = Math.max(1, Math.hypot(lookAheadX, lookAheadY));
  const tangentBearing = Math.atan2(deltaY, deltaX);
  const lookAheadBearing = Math.atan2(lookAheadY, lookAheadX);
  const bearingError = Math.atan2(
    Math.sin(lookAheadBearing - tangentBearing),
    Math.cos(lookAheadBearing - tangentBearing)
  );
  const curvature = 2 * Math.sin(bearingError) / lookAheadPixels;
  const steeringTarget = Math.atan(44 * curvature);
  updateJourneyTrailConnector(item, rawTip, tip, rawBehind, rearSample, frontSample);
  if (state.journeyVehicleHeading === null) state.journeyVehicleHeading = rawHeading;
  else {
    const shortestTurn = ((rawHeading - state.journeyVehicleHeading + 540) % 360) - 180;
    state.journeyVehicleHeading += shortestTurn;
  }
  const screenPosition = screen.tip;
  const travelPixels = state.journeyVehicleScreenPosition
    ? Math.hypot(screenPosition.x - state.journeyVehicleScreenPosition.x, screenPosition.y - state.journeyVehicleScreenPosition.y)
    : 0;
  state.journeyVehicleScreenPosition = screenPosition;
  // Keep the centre of the model on the head of the orange line. The earlier
  // rear-axle visual offset is what made the car appear detached and ahead.
  state.journeyVehicle.style.setProperty("--vehicle-x", `${screenPosition.x}px`);
  state.journeyVehicle.style.setProperty("--vehicle-y", `${screenPosition.y}px`);
  const driving = state.journeyAnimating && progress > .0001 && progress < .9999;
  const attachment = state.journeyVehicle3d?.update(
    state.journeyVehicleHeading,
    frameTime,
    driving,
    travelPixels,
    speedKph,
    steeringTarget
  );
  if (attachment) {
    state.journeyVehicle.style.setProperty("--vehicle-anchor-x", `${attachment.x}px`);
    state.journeyVehicle.style.setProperty("--vehicle-anchor-y", `${attachment.y}px`);
  }
}

function setJourneyLanding() {
  const app = document.getElementById("app");
  app.classList.add("journey-landing");
  app.classList.remove("journey-started", "journey-tilted");
  delete app.dataset.journeyAnimation;
  state.journeyStarted = false;
  state.journeyAnimating = false;
  state.selectedRoute = null;
  state.activeDay = "all";
  removeJourneyVehicle();

  for (const day of state.days) {
    clearRouteDrawingStyles(day);
    styleDayRoute(day, { opacity: 0, weight: 4.5 });
    day.callout?.setOpacity(0);
  }
  map.setView(MONGOLIA_CENTER, 5, { animate: false });
}

function moveMapToDay(day, instant = false) {
  const bounds = day.layer.getBounds();
  if (!bounds.isValid()) return Promise.resolve();
  if (instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    map.fitBounds(bounds, { padding: [90, 90], maxZoom: 8, animate: false });
    return Promise.resolve();
  }

  return new Promise(resolve => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      map.off("moveend", finish);
      resolve();
    };
    map.once("moveend", finish);
    map.flyToBounds(bounds, { padding: [90, 90], maxZoom: 8, duration: 1.35 });
    window.setTimeout(finish, 1_800);
  });
}

function transitionJourneyTo3d(app, instant = false) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (instant || reducedMotion) {
    app.classList.add("journey-tilted");
    return Promise.resolve();
  }

  return new Promise(resolve => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      perspectiveScene.removeEventListener("transitionend", onTransitionEnd);
      resolve();
    };
    const onTransitionEnd = event => {
      if (event.target === perspectiveScene && event.propertyName === "transform") finish();
    };
    perspectiveScene.addEventListener("transitionend", onTransitionEnd);
    requestAnimationFrame(() => requestAnimationFrame(() => app.classList.add("journey-tilted")));
    window.setTimeout(finish, 1_850);
  });
}

function animateRoutePath(item, duration, onProgress) {
  return new Promise(resolve => {
    const startedAt = performance.now();
    let previousFrameTime = startedAt;
    let displayedProgress = 0;
    let progressVelocity = 0;
    const drawFrame = now => {
      const elapsed = Math.min(1, (now - startedAt) / duration);
      const recordedMotion = routePlaybackAt(item.playback, elapsed);
      const targetProgress = recordedMotion?.progress ?? elapsed * elapsed * elapsed * (elapsed * (elapsed * 6 - 15) + 10);
      const deltaTime = THREE.MathUtils.clamp((now - previousFrameTime) / 1000, .001, .05);
      const damped = criticallyDampedProgress(displayedProgress, targetProgress, progressVelocity, .48, deltaTime);
      displayedProgress = damped.value;
      progressVelocity = damped.velocity;

      // Derive the displayed speed from the damped distance rather than the
      // noisy instantaneous GPX speed so wheel and body dynamics share one
      // acceleration/deceleration profile.
      let displayedSpeedKph = recordedMotion?.speedKph || 0;
      if (item.playback) {
        const recordedHours = item.playback.durationMs / 3_600_000;
        displayedSpeedKph = progressVelocity * item.playback.totalDistanceKm * (duration / 1000) / recordedHours;
      }
      displayedSpeedKph = THREE.MathUtils.clamp(displayedSpeedKph, 0, 140);
      item.path.style.strokeDashoffset = `${item.length * (1 - displayedProgress)}`;
      onProgress(displayedProgress, { ...recordedMotion, speedKph: displayedSpeedKph }, now);
      previousFrameTime = now;

      const settling = elapsed >= 1 && displayedProgress < .9995 && now - startedAt < duration + 2_000;
      if (elapsed < 1 || settling) requestAnimationFrame(drawFrame);
      else {
        item.path.style.strokeDashoffset = "0";
        onProgress(1, { ...(recordedMotion || {}), speedKph: 0 }, now);
        resolve();
      }
    };
    requestAnimationFrame(drawFrame);
  });
}

async function startJourney({ instant = false } = {}) {
  if (state.journeyStarted || state.journeyAnimating || !state.days.length) return;
  state.journeyStarted = true;
  state.journeyAnimating = true;
  const app = document.getElementById("app");
  app.classList.add("journey-started");
  app.classList.remove("journey-tilted");
  app.dataset.journeyAnimation = "tilting";
  const firstDay = state.days[0];

  try {
    await Promise.all([
      moveMapToDay(firstDay, instant),
      transitionJourneyTo3d(app, instant)
    ]);
    map.invalidateSize(false);

    const paths = firstDay.layer.getLayers().map(layer => {
      const path = layer._path;
      if (!path) return null;
      const length = Math.max(1, path.getTotalLength());
      path.style.strokeDasharray = `${length} ${length}`;
      path.style.strokeDashoffset = `${length}`;
      return { layer, path, length, playback: createRoutePlayback(layer.options.playbackPoints) };
    }).filter(Boolean);

    styleDayRoute(firstDay, { opacity: 1, weight: 5 });
    createJourneyVehicle();
    await state.journeyVehicle3d?.ready;
    app.dataset.journeyAnimation = "driving";
    const totalLength = paths.reduce((total, item) => total + item.length, 0) || 1;
    const totalRecordedDuration = paths.reduce((total, item) => total + (item.playback?.durationMs || 0), 0);
    for (const item of paths) {
      placeJourneyVehicle(item, 0);
      const durationWeight = totalRecordedDuration && item.playback
        ? item.playback.durationMs / totalRecordedDuration
        : item.length / totalLength;
      const duration = instant ? 0 : Math.max(720, DAY_ONE_DRAW_DURATION * durationWeight);
      if (duration) await animateRoutePath(item, duration, (progress, motion, frameTime) => placeJourneyVehicle(item, progress, motion, frameTime));
      placeJourneyVehicle(item, 1, { speedKph: 0 });
      item.path.style.strokeDasharray = "";
      item.path.style.strokeDashoffset = "";
    }

    state.journeyVehicle3d?.update(state.journeyVehicleHeading ?? 0, performance.now(), false);
    firstDay.callout?.setOpacity(1);
    state.activeDay = firstDay.dayKey;
    app.dataset.journeyAnimation = "complete";
  } finally {
    state.journeyAnimating = false;
  }
}

function showFullJournal() {
  const app = document.getElementById("app");
  app.classList.remove("journey-landing", "journey-started", "journey-tilted");
  delete app.dataset.journeyAnimation;
  state.journeyStarted = false;
  state.journeyAnimating = false;
  state.selectedRoute = null;
  state.activeDay = "all";
  removeJourneyVehicle();
  state.days.forEach(clearRouteDrawingStyles);
  refreshRouteStyles();
}

function renderDayRail() {
  els["day-list"].innerHTML = state.days.map(day => `
    <button class="day-button" type="button" data-day="${day.key}" aria-label="Show ${formatDay(day.key)}">
      <i style="background:${day.color}"></i>${day.key}
    </button>
  `).join("");
  document.querySelectorAll("[data-day]").forEach(button => {
    button.addEventListener("click", () => selectDay(button.dataset.day));
  });
}

function selectDay(dayKey) {
  state.activeDay = dayKey;
  document.querySelectorAll("[data-day]").forEach(button => button.classList.toggle("active", button.dataset.day === dayKey));
  refreshRouteStyles();
  const days = dayKey === "all" ? state.days : state.days.filter(day => day.dayKey === dayKey);
  const bounds = L.featureGroup(days.map(day => day.layer)).getBounds();
  if (bounds.isValid()) map.fitBounds(bounds, { padding: [70, 70], maxZoom: dayKey === "all" ? 7 : 10 });
  els["intro-card"].classList.add("hidden");
  if (dayKey === "all") {
    if (state.selectedRoute) closePanel();
  } else {
    selectRoute(state.days.find(day => day.key === dayKey));
  }
}

function highlightSelected(day) {
  refreshRouteStyles();
}

function metric(label, value) {
  return `<div class="metric"><b>${value}</b><small>${label}</small></div>`;
}

async function selectRoute(routeOrDay) {
  const day = routeOrDay.routes ? routeOrDay : state.days.find(item => item.key === routeOrDay.dayKey);
  if (!day) return;
  state.selectedRoute = day;
  state.activeDay = day.dayKey;
  state.page = 1;
  highlightSelected(day);
  document.querySelectorAll("[data-day]").forEach(button => button.classList.toggle("active", button.dataset.day === day.dayKey));
  els["intro-card"].classList.add("hidden");
  els["panel-color"].style.background = day.color;
  const dayIndex = state.days.findIndex(item => item.key === day.dayKey) + 1;
  els["panel-eyebrow"].textContent = `Day ${dayIndex} · Full day`;
  els["panel-title"].textContent = formatDay(day.dayKey);
  const recordings = `${day.recordedCount} ${day.recordedCount === 1 ? "recording" : "recordings"}`;
  const connectors = day.connectorCount ? ` + ${day.connectorCount} connected gap${day.connectorCount === 1 ? "" : "s"}` : "";
  const times = day.stats.start ? ` · ${formatTime(day.stats.start)}–${formatTime(day.stats.end)} UTC` : "";
  els["panel-subtitle"].textContent = `${recordings}${connectors}${times}`;
  els["metric-grid"].innerHTML = [
    metric("Daily distance", `${formatNumber(day.stats.distance, 1)} km`),
    metric("Recorded time", formatDuration(day.stats.durationMs)),
    metric("Elevation gain", `${formatNumber(day.stats.ascent)} m`),
    metric("Highest point", `${formatNumber(day.stats.maxElevation)} m`),
    metric("Average speed", day.stats.speed ? `${formatNumber(day.stats.speed, 1)} km/h` : "—"),
    metric("Track points", formatNumber(day.stats.pointCount))
  ].join("");
  const savedNote = await loadNote(day.baseName);
  els["route-note"].textContent = savedNote || tripContent.notes[day.dayKey] || "No field notes have been added for this day yet.";
  els["route-note-input"].value = els["route-note"].textContent;
  document.querySelector(".story-section").classList.remove("editing");
  els["detail-panel"].classList.add("open");
  els["detail-panel"].setAttribute("aria-hidden", "false");
  await renderMedia(day.baseName);
}

function closePanel() {
  els["detail-panel"].classList.remove("open");
  els["detail-panel"].setAttribute("aria-hidden", "true");
  state.selectedRoute = null;
  state.activeDay = "all";
  document.querySelectorAll("[data-day]").forEach(button => button.classList.toggle("active", button.dataset.day === "all"));
  refreshRouteStyles();
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => els.toast.classList.remove("show"), 2400);
}

async function detectStorageBackend() {
  try {
    const response = await fetch("/api/config", { headers: { accept: "application/json" } });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok || !contentType.includes("application/json")) return;
    const config = await response.json();
    state.backend = {
      cloudStorage: Boolean(config.cloudStorage),
      editorProtected: Boolean(config.editorProtected),
      uploadLimitMb: Number(config.uploadLimitMb) || 95
    };
  } catch {
    state.backend.cloudStorage = false;
  }
  els["upload-note"].textContent = state.backend.cloudStorage
    ? "Shared with everyone who can view this journey"
    : "Saved privately in this browser for now";
}

function editorKey() {
  if (!state.backend.cloudStorage) return "";
  let key = sessionStorage.getItem("mongolia-editor-key") || "";
  if (!key) {
    key = window.prompt("Enter the private editor key to publish this change:")?.trim() || "";
    if (key) sessionStorage.setItem("mongolia-editor-key", key);
  }
  if (!key) throw new Error("An editor key is required to publish changes.");
  return key;
}

async function cloudRequest(url, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("authorization", `Bearer ${editorKey()}`);
  const response = await fetch(url, { ...options, headers });
  let result = null;
  try { result = await response.json(); } catch { /* The error response may not be JSON. */ }
  if (response.status === 401) sessionStorage.removeItem("mongolia-editor-key");
  if (!response.ok) throw new Error(result?.error || `The server returned ${response.status}.`);
  return result;
}

async function loadNote(routeKey) {
  if (!state.backend.cloudStorage) return localStorage.getItem(`mongolia-note:${routeKey}`);
  try {
    const response = await fetch(`/api/note?route=${encodeURIComponent(routeKey)}`);
    if (!response.ok) return null;
    return (await response.json()).note;
  } catch {
    return null;
  }
}

async function saveNote(routeKey, note) {
  if (!state.backend.cloudStorage) {
    localStorage.setItem(`mongolia-note:${routeKey}`, note);
    return;
  }
  await cloudRequest(`/api/note?route=${encodeURIComponent(routeKey)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ note })
  });
}

function openMediaDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("mongolia-trip-media", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("media", { keyPath: "id" });
      store.createIndex("routeKey", "routeKey");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function mediaRecords(routeKey) {
  if (state.backend.cloudStorage) {
    const response = await fetch(`/api/media?route=${encodeURIComponent(routeKey)}`);
    if (!response.ok) throw new Error("Shared media could not be loaded.");
    return (await response.json()).items || [];
  }
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction("media", "readonly").objectStore("media").index("routeKey").getAll(routeKey);
    request.onsuccess = () => resolve(request.result.sort((a, b) => a.createdAt - b.createdAt));
    request.onerror = () => reject(request.error);
  });
}

async function saveMedia(routeKey, files) {
  if (state.backend.cloudStorage) {
    for (const file of files) {
      if (file.size > state.backend.uploadLimitMb * 1024 * 1024) {
        throw new Error(`${file.name} is larger than the ${state.backend.uploadLimitMb} MB upload limit.`);
      }
      await cloudRequest(`/api/media?route=${encodeURIComponent(routeKey)}&name=${encodeURIComponent(file.name)}`, {
        method: "PUT",
        headers: { "content-type": file.type },
        body: file
      });
    }
    return;
  }
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("media", "readwrite");
    const store = transaction.objectStore("media");
    for (const file of files) {
      store.put({
        id: `${routeKey}:${Date.now()}:${crypto.randomUUID()}`,
        routeKey,
        name: file.name,
        type: file.type,
        size: file.size,
        blob: file,
        createdAt: Date.now()
      });
    }
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
}

async function removeMedia(id, routeKey) {
  if (state.backend.cloudStorage) {
    await cloudRequest(`/api/media?route=${encodeURIComponent(routeKey)}&id=${encodeURIComponent(id)}`, { method: "DELETE" });
    return;
  }
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction("media", "readwrite").objectStore("media").delete(id);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}

function clearObjectUrls() {
  state.objectUrls.forEach(url => URL.revokeObjectURL(url));
  state.objectUrls = [];
}

async function renderMedia(routeKey) {
  clearObjectUrls();
  const day = state.days.find(item => item.baseName === routeKey);
  const records = [...(day?.builtInMedia || []), ...await mediaRecords(routeKey)];
  if (!records.length) {
    els["media-grid"].innerHTML = '<div class="media-empty">No photographs here yet.<br />Add images or a short film from this day.</div>';
    return;
  }
  els["media-grid"].innerHTML = "";
  for (const record of records) {
    const url = record.url || URL.createObjectURL(record.blob);
    if (!record.url) state.objectUrls.push(url);
    const item = document.createElement("div");
    item.className = "media-item";
    item.title = record.name;
    item.innerHTML = record.type.startsWith("video/")
      ? `<video src="${url}" preload="metadata" muted></video><span class="video-badge">▶</span>`
      : `<img src="${url}" alt="${escapeHtml(record.name)}" />`;
    if (!record.builtIn) {
      const remove = document.createElement("button");
      remove.className = "remove-media";
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${record.name}`);
      remove.textContent = "×";
      remove.addEventListener("click", async event => {
        event.stopPropagation();
        await removeMedia(record.id, routeKey);
        await renderMedia(routeKey);
        showToast("Media removed");
      });
      item.appendChild(remove);
    }
    item.addEventListener("click", () => window.open(url, "_blank", "noopener"));
    els["media-grid"].appendChild(item);
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]);
}

function openDataModal() {
  const day = state.selectedRoute;
  if (!day) return;
  els["data-modal-title"].textContent = `${formatDay(day.dayKey)} · complete day`;
  els["download-gpx-list"].innerHTML = day.routes.map(route => `
    <a class="secondary-button" href="${route.url}" download="${escapeHtml(route.fileName)}">Download ${escapeHtml(route.baseName)}</a>
  `).join("");
  const metadataPills = day.routes.flatMap(route => Object.entries(route.metadata)
    .filter(([, value]) => value && value !== "—")
    .map(([key, value]) => `<span class="data-pill"><b>${escapeHtml(route.baseName)} · ${escapeHtml(key.replaceAll("_", " "))}:</b> ${escapeHtml(value)}</span>`));
  els["data-summary"].innerHTML = [
    `<span class="data-pill"><b>daily distance:</b> ${formatNumber(day.stats.distance, 2)} km</span>`,
    `<span class="data-pill"><b>source files:</b> ${day.routes.length}</span>`,
    `<span class="data-pill"><b>points:</b> ${formatNumber(day.points.length)}</span>`,
    `<span class="data-pill"><b>segments:</b> ${day.stats.segmentCount}</span>`,
    ...metadataPills
  ].join("");
  els["table-caption"].textContent = `Every point from all ${day.routes.length} GPX files for this day, with its source recording. Showing ${PAGE_SIZE} rows per page.`;
  state.page = 1;
  renderPointTable();
  els["modal-backdrop"].hidden = false;
  els["data-modal"].hidden = false;
}

function dataColumns(points) {
  const preferred = ["recording", "route_type", "segment", "point", "latitude", "longitude", "ele", "time", "hr"];
  const found = new Set(points.flatMap(point => Object.keys(point)));
  return [...preferred.filter(key => found.has(key)), ...[...found].filter(key => !preferred.includes(key))];
}

function displayCell(key, value) {
  if (value === undefined || value === null || value === "") return "—";
  if ((key === "latitude" || key === "longitude") && Number.isFinite(value)) return value.toFixed(6);
  if (key === "ele" && Number.isFinite(Number(value))) return Number(value).toFixed(1);
  return String(value);
}

function renderPointTable() {
  const route = state.selectedRoute;
  if (!route) return;
  const columns = dataColumns(route.points);
  const start = (state.page - 1) * PAGE_SIZE;
  const pagePoints = route.points.slice(start, start + PAGE_SIZE);
  els["data-table-head"].innerHTML = `<tr>${columns.map(column => `<th>${escapeHtml(column)}</th>`).join("")}</tr>`;
  els["data-table-body"].innerHTML = pagePoints.map(point => `<tr>${columns.map(column => `<td>${escapeHtml(displayCell(column, point[column]))}</td>`).join("")}</tr>`).join("");
  renderPagination(Math.ceil(route.points.length / PAGE_SIZE));
}

function renderPagination(pageCount) {
  const current = state.page;
  const candidates = [...new Set([1, Math.max(1, current - 1), current, Math.min(pageCount, current + 1), pageCount])].sort((a, b) => a - b);
  const parts = [];
  let previous = 0;
  for (const page of candidates) {
    if (page - previous > 1) parts.push("<span>…</span>");
    parts.push(`<button type="button" data-page="${page}" class="${page === current ? "active" : ""}">${page}</button>`);
    previous = page;
  }
  els.pagination.innerHTML = parts.join("");
  els.pagination.querySelectorAll("button").forEach(button => button.addEventListener("click", () => {
    state.page = Number(button.dataset.page);
    renderPointTable();
    document.querySelector(".data-table-wrap").scrollTop = 0;
  }));
}

function closeModal() {
  els["data-modal"].hidden = true;
  els["about-modal"].hidden = true;
  els["modal-backdrop"].hidden = true;
}

function wireEvents() {
  els["start-travel"].addEventListener("click", () => startJourney());
  els["explore-button"].addEventListener("click", () => selectDay("all"));
  els["reset-map"].addEventListener("click", () => selectDay("all"));
  document.querySelector(".brand").addEventListener("click", event => {
    event.preventDefault();
    closePanel();
    selectDay("all");
    els["intro-card"].classList.remove("hidden");
  });
  els["panel-close"].addEventListener("click", closePanel);
  els["edit-note-button"].addEventListener("click", () => document.querySelector(".story-section").classList.add("editing"));
  els["cancel-note"].addEventListener("click", () => document.querySelector(".story-section").classList.remove("editing"));
  els["save-note"].addEventListener("click", async () => {
    if (!state.selectedRoute) return;
    const note = els["route-note-input"].value.trim();
    try {
      await saveNote(state.selectedRoute.baseName, note);
      els["route-note"].textContent = note || "No field notes have been added for this day yet.";
      document.querySelector(".story-section").classList.remove("editing");
      showToast(state.backend.cloudStorage ? "Field note published" : "Field note saved in this browser");
    } catch (error) {
      console.error(error);
      showToast(error.message);
    }
  });
  els["media-upload"].addEventListener("change", async event => {
    if (!state.selectedRoute || !event.target.files.length) return;
    const files = [...event.target.files].filter(file => file.type.startsWith("image/") || file.type.startsWith("video/"));
    try {
      await saveMedia(state.selectedRoute.baseName, files);
      await renderMedia(state.selectedRoute.baseName);
      showToast(`${files.length} ${files.length === 1 ? "item" : "items"} added`);
    } catch (error) {
      console.error(error);
      showToast(error.message || "The selected media could not be stored");
    }
    event.target.value = "";
  });
  els["see-more-button"].addEventListener("click", openDataModal);
  els["modal-close"].addEventListener("click", closeModal);
  els["modal-backdrop"].addEventListener("click", closeModal);
  els["about-button"].addEventListener("click", () => {
    els["modal-backdrop"].hidden = false;
    els["about-modal"].hidden = false;
  });
  els["about-close"].addEventListener("click", closeModal);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      if (!els["modal-backdrop"].hidden) closeModal();
      else closePanel();
    }
  });
}

async function initialise() {
  wireEvents();
  await detectStorageBackend();
  const infos = Object.entries(gpxAssets)
    .map(([path, url]) => fileInfo(path, url))
    .filter(Boolean)
    .sort((a, b) => daySortValue(a.dayKey) - daySortValue(b.dayKey) || a.part - b.part || Number(a.isConnector) - Number(b.isConnector));

  const dayKeys = [...new Set(infos.map(info => info.dayKey))];
  const builtInMedia = assignBuiltInMedia(dayKeys);
  state.days = dayKeys.map((key, index) => ({ key, color: DAY_COLORS[index % DAY_COLORS.length] }));
  const colorByDay = Object.fromEntries(state.days.map(day => [day.key, day.color]));
  const parsed = await Promise.all(infos.map(async info => {
    const response = await fetch(info.url);
    if (!response.ok) throw new Error(`Could not load ${info.fileName}`);
    const route = parseGpx(await response.text(), info);
    route.color = colorByDay[route.dayKey];
    route.stats = routeStats(route);
    return route;
  }));
  state.routes = parsed;
  state.days = state.days.map(day => aggregateDay(
    day,
    state.routes.filter(route => route.dayKey === day.key),
    builtInMedia[day.key] || []
  ));
  prepareDisplaySegments();
  state.days.forEach(createDayRouteLayer);
  map.on("zoomend", refreshSharedCorridorGeometry);
  createDayCallouts();
  state.fullBounds = L.featureGroup(state.days.map(day => day.layer)).getBounds();
  renderDayRail();

  const totalDistance = state.routes.reduce((sum, route) => sum + route.stats.distance, 0);
  const totalPoints = state.routes.reduce((sum, route) => sum + route.stats.pointCount, 0);
  els["trip-distance"].textContent = formatNumber(totalDistance);
  els["trip-days"].textContent = state.days.length;
  els["trip-day-word"].textContent = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"][state.days.length] || state.days.length;
  els["trip-points"].textContent = formatNumber(totalPoints);
  setJourneyLanding();
  if (import.meta.env.DEV) window.__tripJournal = { map, state, selectRoute, selectDay, startJourney, showFullJournal };
  setTimeout(() => els["loading-screen"].classList.add("done"), 350);
}

initialise().catch(error => {
  console.error(error);
  els["loading-screen"].innerHTML = `<span class="loading-mark">!</span><p>${escapeHtml(error.message)}</p>`;
});
