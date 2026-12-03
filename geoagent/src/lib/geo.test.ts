import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateHours } from "./hours";
import { heuristicParse } from "./llm";
import { LocalStore } from "./memory";
import { buildQuery, parseElements, type OverpassResponse } from "./overpass";
import { rank } from "./rank";
import type { Place, SearchSpec } from "./types";

describe("buildQuery", () => {
  it("includes cuisine regex and around radius", () => {
    const spec: SearchSpec = {
      anchor: "Ferry Building",
      radius_m: 1200,
      cuisines: ["italian", "pizza"],
      diet: [],
      want_dessert_nearby: true,
      dessert_types: [],
    };
    const q = buildQuery(spec, 37.7955, -122.3937);
    expect(q).toContain('["cuisine"~"italian|pizza",i]');
    expect(q).toContain("[bbox:");
    expect(q).toContain("->.dessert;");
  });
});

describe("parseElements", () => {
  it("parses way with center, classifies dessert vs food, and skips unnamed elements", () => {
    const raw: OverpassResponse = {
      elements: [
        {
          type: "way",
          id: 101,
          center: { lat: 37.796, lon: -122.394 },
          tags: {
            name: "Trattoria Roma",
            amenity: "restaurant",
            cuisine: "italian",
          },
        },
        {
          type: "node",
          id: 102,
          lat: 37.7965,
          lon: -122.3945,
          tags: {
            name: "Gelato Classico",
            amenity: "ice_cream",
          },
        },
        {
          type: "node",
          id: 103,
          lat: 37.797,
          lon: -122.395,
          tags: {
            amenity: "restaurant",
          },
        },
      ],
    };

    const places = parseElements(raw);
    expect(places).toHaveLength(2);
    expect(places[0]).toMatchObject({
      id: "way/101",
      name: "Trattoria Roma",
      lat: 37.796,
      lon: -122.394,
      kind: "food",
    });
    expect(places[1]).toMatchObject({
      id: "node/102",
      name: "Gelato Classico",
      kind: "dessert",
    });
  });
});

describe("rank", () => {
  const anchor = { lat: 37.7955, lon: -122.3937 };

  it("orders by cuisine, diet bonus, distance, and nearby dessert bonus", () => {
    const spec: SearchSpec = {
      anchor: "Ferry Building",
      radius_m: 1200,
      cuisines: ["italian"],
      diet: ["vegetarian"],
      want_dessert_nearby: true,
      dessert_types: ["gelato"],
    };

    const food: Place[] = [
      {
        id: "node/1",
        name: "Far Burger",
        lat: 37.801,
        lon: -122.4,
        kind: "food",
        cuisine: "burger",
        tags: { amenity: "restaurant" },
      },
      {
        id: "node/2",
        name: "Veggie Pasta",
        lat: 37.796,
        lon: -122.394,
        kind: "food",
        cuisine: "italian;pizza",
        tags: { amenity: "restaurant", "diet:vegetarian": "yes" },
      },
      {
        id: "node/3",
        name: "Plain Italian",
        lat: 37.7962,
        lon: -122.3942,
        kind: "food",
        cuisine: "italian",
        tags: { amenity: "restaurant" },
      },
    ];

    const desserts: Place[] = [
      {
        id: "node/99",
        name: "Sweet Gelato",
        lat: 37.7961,
        lon: -122.3941,
        kind: "dessert",
        tags: { amenity: "ice_cream" },
      },
    ];

    const ranked = rank(food, desserts, spec, anchor);
    expect(ranked[0].place.name).toBe("Veggie Pasta");
    expect(ranked[0].nearestDessert?.name).toBe("Sweet Gelato");
    expect(ranked[0].reasons.some((r) => r.includes("diet:vegetarian=yes"))).toBe(true);
    expect(ranked[0].reasons.some((r) => r.includes("dessert nearby"))).toBe(true);
    expect(ranked[1].place.name).toBe("Plain Italian");
    expect(ranked[2].place.name).toBe("Far Burger");
  });
});

describe("heuristicParse", () => {
  it("extracts anchor, cuisine, memory diet, and dessert intent without LLM", () => {
    const spec = heuristicParse(
      "italian near the ferry building in SF with gelato after",
      [{ label: "Friend", facts: ["Priya is vegetarian"] }],
    );
    expect(spec.anchor.toLowerCase()).toContain("ferry building");
    expect(spec.cuisines).toEqual(["italian"]);
    expect(spec.diet).toEqual(["vegetarian"]);
    expect(spec.want_dessert_nearby).toBe(true);
    expect(spec.dessert_types).toContain("gelato");
  });

  it("extracts durable implicit preferences from natural-language prompts and skips one-off searches", () => {
    const withPref = heuristicParse(
      "I'm cutting back on dairy now and hate loud places — find thai near Union Square",
      [],
    );
    expect(withPref.extracted_preferences?.length).toBeGreaterThanOrEqual(1);
    expect(
      withPref.extracted_preferences?.some((p) =>
        p.statement.toLowerCase().includes("dairy"),
      ),
    ).toBe(true);

    const plainSearch = heuristicParse(
      "italian near Ferry Building San Francisco with gelato after",
      [],
    );
    expect(plainSearch.extracted_preferences).toEqual([]);
  });
});

describe("LocalStore metadata filtering & superrag isolation", () => {
  it("excludes superrag logs from profile and retrieves allergy/diet entries regardless of query keywords", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "geoagent-mem-test-"));
    try {
      const store = new LocalStore(path.join(tmp, "memory.json"));
      await store.add(
        "geoagent_group_family",
        "Strict peanut allergy — avoid peanut oil",
        { type: "preference", severity: "allergy", category: "allergy" },
        true,
        { taskType: "memory" },
      );
      await store.add(
        "geoagent_group_family",
        "Raw chat prompt: find pizza near Ferry Building",
        { type: "chat", source: "search_prompt" },
        false,
        { taskType: "superrag" },
      );

      const allProfile = await store.profile("geoagent_group_family");
      expect(allProfile).toEqual(["Strict peanut allergy — avoid peanut oil"]);

      const safety = await store.search("geoagent_group_family", "pizza", {
        severities: ["allergy", "diet"],
      });
      expect(safety).toEqual(["Strict peanut allergy — avoid peanut oil"]);

      await store.add(
        "geoagent_group_family",
        "Random uncategorized note",
        { type: "preference", category: "misc" },
        true,
        { taskType: "memory" },
      );
      const listed = await store.listPreferences("geoagent_group_family");
      expect(listed.map((i) => ({ category: i.category, text: i.text }))).toEqual([
        { category: "allergy", text: "Strict peanut allergy — avoid peanut oil" },
      ]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("evaluateHours", () => {
  it("evaluates open, closing_soon, opening_soon, closed, and unknown hours", () => {
    const schedule = "Mo-Su 11:00-22:00";

    const openRes = evaluateHours(schedule, new Date("2026-12-03T12:00:00"));
    expect(openRes.status).toBe("open");

    const closingSoon = evaluateHours(schedule, new Date("2026-12-03T21:40:00"));
    expect(closingSoon.status).toBe("closing_soon");
    expect(closingSoon.alert).toBe("Closes in 20 min");

    const openingSoon = evaluateHours(schedule, new Date("2026-12-03T10:45:00"));
    expect(openingSoon.status).toBe("opening_soon");
    expect(openingSoon.alert).toBe("Opens in 15 min");

    const closedRes = evaluateHours(schedule, new Date("2026-12-03T09:00:00"));
    expect(closedRes.status).toBe("closed");

    expect(evaluateHours(undefined, new Date()).status).toBe("unknown");
    expect(evaluateHours("by appointment maybe", new Date()).status).toBe("unknown");
  });
});
