import { getCached, setCached } from "./cache";
import type { Place, SearchSpec } from "./types";

const USER_AGENT = "geoagent-proto/0.1 (interview demo)";

const OVERPASS_MIRRORS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const DESSERT_SHOPS = new Set(["bakery", "pastry", "confectionery", "chocolate"]);
const DESSERT_CUISINE_RE = /(dessert|ice_cream|frozen_yogurt|donut|gelato|pastry|cake)/i;

function escapeRegexToken(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\"]/g, "\\$&").trim();
}

function bboxAround(lat: number, lon: number, radiusM: number): string {
  const dLat = radiusM / 111320;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const dLon = radiusM / (111320 * cosLat);
  const s = (lat - dLat).toFixed(5);
  const w = (lon - dLon).toFixed(5);
  const n = (lat + dLat).toFixed(5);
  const e = (lon + dLon).toFixed(5);
  return `${s},${w},${n},${e}`;
}

export function buildQuery(spec: SearchSpec, lat: number, lon: number): string {
  const radius = Math.max(200, Math.round(spec.radius_m || 1200));
  const outerRadius = spec.want_dessert_nearby ? radius + 400 : radius;
  const bbox = bboxAround(lat, lon, outerRadius);

  const cuisines = spec.cuisines.map(escapeRegexToken).filter(Boolean);
  const cuisineFilter =
    cuisines.length > 0 ? `["cuisine"~"${cuisines.join("|")}",i]` : "";

  const foodLines = [
    `  node["amenity"="restaurant"]${cuisineFilter};`,
  ];
  if (cuisines.length > 0) {
    foodLines.push(`  node["amenity"="fast_food"]${cuisineFilter};`);
    foodLines.push(`  node["amenity"="cafe"]${cuisineFilter};`);
  }

  const dessertBlock = spec.want_dessert_nearby
    ? `(
  node["amenity"="ice_cream"];
  node["shop"~"^(bakery|pastry|confectionery|chocolate)$"];
)->.dessert;
.dessert out 60;`
    : "";

  return `[out:json][timeout:25][bbox:${bbox}];
(
${foodLines.join("\n")}
)->.food;
.food out 60;
${dessertBlock}`;
}

export interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export interface OverpassResponse {
  elements: OverpassElement[];
}

export async function fetchOverpass(query: string): Promise<OverpassResponse> {
  const cacheKey = `overpass:v1:${query}`;
  const cached = getCached<OverpassResponse>(cacheKey);
  if (cached && Array.isArray(cached.elements)) {
    return cached;
  }

  const errors: string[] = [];

  for (const mirror of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(mirror, {
        method: "POST",
        headers: {
          "User-Agent": USER_AGENT,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({ data: query }).toString(),
        signal: AbortSignal.timeout(30000),
      });

      if (!res.ok) {
        errors.push(`${mirror}: HTTP ${res.status}`);
        continue;
      }

      const text = await res.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        errors.push(`${mirror}: non-JSON response`);
        continue;
      }

      if (
        typeof parsed === "object" &&
        parsed !== null &&
        Array.isArray((parsed as OverpassResponse).elements)
      ) {
        const result = parsed as OverpassResponse;
        setCached(cacheKey, result);
        return result;
      }

      errors.push(`${mirror}: JSON missing elements array`);
    } catch (err) {
      errors.push(`${mirror}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(`All Overpass mirrors failed (${errors.join("; ")})`);
}

export function isDessertTags(tags: Record<string, string>): boolean {
  if (tags.amenity === "ice_cream") return true;
  if (tags.shop && DESSERT_SHOPS.has(tags.shop)) return true;
  if (tags.cuisine && DESSERT_CUISINE_RE.test(tags.cuisine)) return true;
  return false;
}

export function parseElements(json: OverpassResponse): Place[] {
  const seen = new Set<string>();
  const places: Place[] = [];

  for (const el of json.elements ?? []) {
    const tags = el.tags ?? {};
    const name = tags.name?.trim();
    if (!name) continue;

    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lon !== "number") continue;

    const id = `${el.type}/${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const kind: "food" | "dessert" = isDessertTags(tags) ? "dessert" : "food";
    places.push({
      id,
      name,
      lat,
      lon,
      kind,
      cuisine: tags.cuisine,
      tags,
    });
  }

  return places;
}
