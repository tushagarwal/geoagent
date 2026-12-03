import { haversine } from "./geo";
import { evaluateHours } from "./hours";
import type { Place, Ranked, SearchSpec } from "./types";

const NEARBY_DESSERT_MAX_M = 400;

function matchesCuisine(placeCuisine: string | undefined, wanted: string[]): boolean {
  if (!placeCuisine || wanted.length === 0) return false;
  const tokens = placeCuisine
    .toLowerCase()
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return wanted.some((w) => {
    const needle = w.toLowerCase().trim();
    return tokens.some((t) => t === needle || t.includes(needle) || needle.includes(t));
  });
}

export function rank(
  food: Place[],
  desserts: Place[],
  spec: SearchSpec,
  anchor: { lat: number; lon: number },
  targetDate: Date = new Date(),
): Ranked[] {
  const radius = Math.max(200, spec.radius_m || 1200);

  const scored: Ranked[] = food.map((item) => {
    const distance = Math.round(haversine(anchor, item));
    const place: Place = { ...item, distance_m: distance };
    let score = 0;
    const reasons: string[] = [];

    if (spec.cuisines.length > 0 && matchesCuisine(place.cuisine, spec.cuisines)) {
      score += 3;
      reasons.push(`matches cuisine (${place.cuisine})`);
    }

    for (const d of spec.diet) {
      const val = place.tags[`diet:${d.toLowerCase()}`];
      if (val === "yes" || val === "only") {
        score += 2;
        reasons.push(`diet:${d}=${val}`);
      }
    }

    const hours = evaluateHours(place.tags.opening_hours, targetDate, place);
    if (hours.status === "open") {
      score += 2;
      reasons.push("open");
    } else if (hours.status === "closing_soon") {
      score += 0.5;
      reasons.push(hours.alert ?? "closing soon");
    } else if (hours.status === "opening_soon") {
      reasons.push(hours.alert ?? "opening soon");
    } else if (hours.status === "closed") {
      score -= 4;
      reasons.push("closed at target time");
    }

    const distPenalty = -2 * (distance / radius);
    score += distPenalty;
    reasons.push(`${distance}m from anchor`);

    let nearestDessert: (Place & { distance_m: number }) | undefined;
    if (spec.want_dessert_nearby && desserts.length > 0) {
      let best: Place | null = null;
      let bestDist = Infinity;
      for (const d of desserts) {
        if (d.id === place.id) continue;
        const dist = haversine(place, d);
        if (dist < bestDist) {
          bestDist = dist;
          best = d;
        }
      }
      if (best && bestDist <= NEARBY_DESSERT_MAX_M) {
        const rounded = Math.round(bestDist);
        nearestDessert = { ...best, distance_m: rounded };
        score += 2;
        reasons.push(`dessert nearby: ${best.name} (${rounded}m)`);
      }
    }

    return { place, score, reasons, nearestDessert, hours };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 10);
}
