import type { opening_hours as OpeningHoursType } from "opening_hours";
import type { HoursInfo } from "./types";

// opening_hours exports the constructor directly as CJS module.exports
// eslint-disable-next-line @typescript-eslint/no-require-imports
const OpeningHours = require("opening_hours") as typeof OpeningHoursType;

const ALERT_WINDOW_MIN = 30;

export function evaluateHours(
  rawHours: string | undefined,
  targetDate: Date = new Date(),
  coords?: { lat: number; lon: number },
): HoursInfo {
  const trimmed = rawHours?.trim();
  if (!trimmed) {
    return { status: "unknown" };
  }

  try {
    const nominatimObj = coords
      ? {
          lat: String(coords.lat),
          lon: String(coords.lon),
          address: { country_code: "us", state: "California" },
        }
      : null;

    const oh = new OpeningHours(trimmed, nominatimObj);
    if (oh.getUnknown(targetDate)) {
      return { status: "unknown", raw: trimmed };
    }

    const isOpen = oh.getState(targetDate);
    const nextChange = oh.getNextChange(targetDate);

    if (nextChange) {
      const diffMin = Math.round(
        (nextChange.getTime() - targetDate.getTime()) / 60000,
      );
      if (diffMin >= 0 && diffMin <= ALERT_WINDOW_MIN) {
        const mins = Math.max(1, diffMin);
        return {
          status: isOpen ? "closing_soon" : "opening_soon",
          raw: trimmed,
          alert: isOpen ? `Closes in ${mins} min` : `Opens in ${mins} min`,
          nextChangeIso: nextChange.toISOString(),
        };
      }
      return {
        status: isOpen ? "open" : "closed",
        raw: trimmed,
        nextChangeIso: nextChange.toISOString(),
      };
    }

    return { status: isOpen ? "open" : "closed", raw: trimmed };
  } catch {
    return { status: "unknown", raw: trimmed };
  }
}
