import { getCached, setCached } from "./cache";
import type { Anchor } from "./types";

const USER_AGENT = "geoagent-proto/0.1 (interview demo)";

export function haversine(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export async function geocode(q: string): Promise<Anchor> {
  const query = q.trim();
  if (!query) {
    throw new Error("Geocoding failed: empty anchor location.");
  }

  const cacheKey = `geocode:v1:${query.toLowerCase()}`;
  const cached = getCached<Anchor>(cacheKey);
  if (cached) return cached;

  const errors: string[] = [];

  // 1. Primary: Nominatim
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      errors.push(`Nominatim HTTP ${res.status}`);
    } else {
      const data = (await res.json()) as Array<{
        lat: string;
        lon: string;
        display_name?: string;
      }>;
      if (Array.isArray(data) && data.length > 0) {
        const anchor: Anchor = {
          lat: Number.parseFloat(data[0].lat),
          lon: Number.parseFloat(data[0].lon),
          label: data[0].display_name || query,
        };
        if (Number.isFinite(anchor.lat) && Number.isFinite(anchor.lon)) {
          setCached(cacheKey, anchor);
          return anchor;
        }
      }
      errors.push("Nominatim returned no results");
    }
  } catch (err) {
    errors.push(`Nominatim error: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Fallback: Photon
  try {
    const url = `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      errors.push(`Photon HTTP ${res.status}`);
    } else {
      const data = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: { name?: string; city?: string; country?: string };
        }>;
      };
      const feat = data.features?.[0];
      const coords = feat?.geometry?.coordinates;
      if (coords && coords.length >= 2) {
        const [lon, lat] = coords;
        const props = feat.properties;
        const label =
          [props?.name, props?.city, props?.country].filter(Boolean).join(", ") || query;
        const anchor: Anchor = { lat, lon, label };
        if (Number.isFinite(anchor.lat) && Number.isFinite(anchor.lon)) {
          setCached(cacheKey, anchor);
          return anchor;
        }
      }
      errors.push("Photon returned no results");
    }
  } catch (err) {
    errors.push(`Photon error: ${err instanceof Error ? err.message : String(err)}`);
  }

  throw new Error(`Could not geocode "${query}" (${errors.join("; ")})`);
}
