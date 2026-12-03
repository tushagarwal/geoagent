import { GoogleGenAI } from "@google/genai";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { MemoryContext, Ranked, SearchSpec } from "./types";

const SearchSpecSchema = z.object({
  anchor: z.string().min(1),
  radius_m: z.number().finite().positive().optional(),
  cuisines: z.array(z.string()).default([]),
  diet: z.array(z.string()).default([]),
  want_dessert_nearby: z.boolean().default(false),
  dessert_types: z.array(z.string()).default([]),
  open_now: z.boolean().optional(),
  notes: z.string().optional(),
});

function loadPrompt(name: string): string {
  return fs.readFileSync(path.join(process.cwd(), "prompts", name), "utf8");
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it to geoagent/.env.local or pass --spec in the CLI.",
    );
  }
  return new GoogleGenAI({ apiKey });
}

function getModel(): string {
  return process.env.GEMINI_MODEL || "gemini-2.5-flash";
}

function stripFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function formatMemory(memory: MemoryContext[]): string {
  if (memory.length === 0) return "None.";
  return memory
    .map((m) =>
      m.facts.length > 0
        ? `- ${m.label}: ${m.facts.join("; ")}`
        : `- ${m.label}: (no stored facts yet)`,
    )
    .join("\n");
}

const CUISINE_KEYWORDS = [
  "italian",
  "pizza",
  "japanese",
  "sushi",
  "thai",
  "mexican",
  "indian",
  "chinese",
  "french",
  "korean",
  "vietnamese",
  "burger",
  "mediterranean",
  "greek",
  "american",
  "seafood",
];

const DIET_KEYWORDS = ["vegetarian", "vegan", "halal"];
const DESSERT_RE = /(dessert|gelato|ice cream|sweet|bakery|pastry)/gi;

export function heuristicParse(
  text: string,
  memory: MemoryContext[] = [],
): SearchSpec {
  const lower = text.toLowerCase();
  const memoryText = memory.flatMap((m) => m.facts).join(" ").toLowerCase();

  const anchorMatch =
    text.match(/\b(?:near|around|by)\s+(?:the\s+)?(.+?)(?=\s+(?:with|for|and\s+then)\b|,|$)/i) ??
    text.match(/\bin\s+(?:the\s+)?(.+?)(?=\s+(?:with|for|and\s+then)\b|,|$)/i);
  const anchor = anchorMatch?.[1]?.trim() || text.trim();

  const cuisines = CUISINE_KEYWORDS.filter((c) => lower.includes(c));
  const diet = DIET_KEYWORDS.filter(
    (d) => lower.includes(d) || memoryText.includes(d),
  );

  const dessertMatches = Array.from(text.matchAll(DESSERT_RE)).map((m) =>
    m[1].toLowerCase(),
  );
  const dessert_types = Array.from(new Set(dessertMatches));
  const want_dessert_nearby = dessert_types.length > 0;

  let radius_m = 1200;
  const walkMatch = text.match(/(\d+(?:\.\d+)?)\s*min(?:ute)?s?\s*walk/i);
  const kmMatch = text.match(/(\d+(?:\.\d+)?)\s*km\b/i);
  if (walkMatch) {
    radius_m = Math.round(Number.parseFloat(walkMatch[1]) * 80);
  } else if (kmMatch) {
    radius_m = Math.round(Number.parseFloat(kmMatch[1]) * 1000);
  }

  const allFacts = memory.flatMap((m) => m.facts).filter(Boolean);
  return {
    anchor,
    radius_m,
    cuisines,
    diet,
    want_dessert_nearby,
    dessert_types,
    notes: allFacts.length > 0 ? allFacts.join("; ") : undefined,
  };
}

export async function parseRequest(
  text: string,
  memory: MemoryContext[] = [],
): Promise<SearchSpec> {
  if (!process.env.GEMINI_API_KEY) {
    console.log("[llm] no GEMINI_API_KEY, using heuristic parser");
    return heuristicParse(text, memory);
  }

  const ai = getClient();
  const systemPrompt = loadPrompt("parse.md");
  const contents = `${systemPrompt}

Remembered party preferences:
${formatMemory(memory)}

User request:
${text}`;

  const response = await ai.models.generateContent({
    model: getModel(),
    contents,
    config: {
      responseMimeType: "application/json",
    },
  });

  const rawText = response.text ?? "";
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripFences(rawText));
  } catch (err) {
    throw new Error(
      `Failed to parse Gemini JSON output: ${err instanceof Error ? err.message : String(err)} (raw: ${rawText.slice(0, 200)})`,
    );
  }

  const validated = SearchSpecSchema.parse(parsedJson);
  return {
    ...validated,
    radius_m: validated.radius_m ?? 1200,
  };
}

export async function explain(
  results: Ranked[],
  spec: SearchSpec,
  memory: MemoryContext[] = [],
  widenedRadius = false,
): Promise<string> {
  if (!process.env.GEMINI_API_KEY) {
    if (results.length === 0) {
      return "No matching places found within the search area. (Set GEMINI_API_KEY for natural-language explanations.)";
    }
    const top = results
      .slice(0, 3)
      .map((r) => `${r.place.name} (${r.place.distance_m ?? "?"}m)`)
      .join(", ");
    return `Top matches near ${spec.anchor}: ${top}. (Set GEMINI_API_KEY for full LLM explanations.)`;
  }

  const ai = getClient();
  const systemPrompt = loadPrompt("explain.md");
  const compactResults = results.slice(0, 5).map((r) => ({
    name: r.place.name,
    cuisine: r.place.cuisine ?? null,
    distance_m: r.place.distance_m,
    diet_tags: Object.fromEntries(
      Object.entries(r.place.tags).filter(([k]) => k.startsWith("diet:")),
    ),
    reasons: r.reasons,
    nearestDessert: r.nearestDessert
      ? {
          name: r.nearestDessert.name,
          distance_m: r.nearestDessert.distance_m,
          kind: r.nearestDessert.tags.amenity || r.nearestDessert.tags.shop || "dessert",
        }
      : null,
  }));

  const contents = `${systemPrompt}

SearchSpec: ${JSON.stringify(spec)}
Widened radius (2x because initial search had 0 results): ${widenedRadius}
Remembered preferences:
${formatMemory(memory)}

Top ranked results:
${JSON.stringify(compactResults, null, 2)}`;

  const response = await ai.models.generateContent({
    model: getModel(),
    contents,
  });

  return (response.text ?? "").trim();
}
