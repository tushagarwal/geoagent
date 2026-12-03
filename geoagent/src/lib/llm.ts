import { GoogleGenAI } from "@google/genai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type {
  AgentResult,
  ExtractedPreference,
  LlmProvider,
  MemoryContext,
  Ranked,
  SearchSpec,
  StructuredExplanation,
} from "./types";

const StructuredExplanationSchema = z.object({
  summary: z.string().min(1),
  highlights: z.array(z.string()).default([]),
  appliedPreferences: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
});

const EXPLAIN_JSON_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    highlights: { type: "array", items: { type: "string" } },
    appliedPreferences: { type: "array", items: { type: "string" } },
    warnings: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "highlights", "appliedPreferences", "warnings"],
};

const ExtractedPreferenceSchema = z.object({
  statement: z.string().min(1),
  scope: z.enum(["me", "group"]).default("me"),
  severity: z.enum(["allergy", "diet", "preference", "dislike"]).optional(),
  category: z
    .enum(["allergy", "diet", "cuisine", "dessert", "ambiance", "seating", "visit"])
    .optional(),
  cuisine: z.string().optional(),
});

const SearchSpecSchema = z.object({
  anchor: z.string().min(1),
  radius_m: z.number().finite().positive().optional(),
  cuisines: z.array(z.string()).default([]),
  diet: z.array(z.string()).default([]),
  want_dessert_nearby: z.boolean().default(false),
  dessert_types: z.array(z.string()).default([]),
  open_now: z.boolean().optional(),
  target_time: z.string().nullable().optional(),
  notes: z.string().optional(),
  extracted_preferences: z.array(ExtractedPreferenceSchema).optional().default([]),
});

const SEARCH_SPEC_JSON_SCHEMA = {
  type: "object",
  properties: {
    anchor: { type: "string" },
    radius_m: { type: "number" },
    cuisines: { type: "array", items: { type: "string" } },
    diet: { type: "array", items: { type: "string" } },
    want_dessert_nearby: { type: "boolean" },
    dessert_types: { type: "array", items: { type: "string" } },
    open_now: { type: "boolean" },
    target_time: { type: "string" },
    notes: { type: "string" },
    extracted_preferences: {
      type: "array",
      items: {
        type: "object",
        properties: {
          statement: { type: "string" },
          scope: { type: "string", enum: ["me", "group"] },
          severity: {
            type: "string",
            enum: ["allergy", "diet", "preference", "dislike"],
          },
          category: {
            type: "string",
            enum: [
              "allergy",
              "diet",
              "cuisine",
              "dessert",
              "ambiance",
              "seating",
              "visit",
            ],
          },
          cuisine: { type: "string" },
        },
        required: ["statement", "scope"],
      },
    },
  },
  required: ["anchor", "cuisines", "diet", "want_dessert_nearby", "dessert_types"],
};

function loadPrompt(name: string): string {
  return fs.readFileSync(path.join(process.cwd(), "prompts", name), "utf8");
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it to geoagent/.env.local or use agy / --spec.",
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

  const safetyLines: string[] = [];
  for (const m of memory) {
    for (const s of m.safetyFacts ?? []) {
      safetyLines.push(`- ${m.label}: ${s}`);
    }
  }

  const generalLines = memory.map((m) =>
    m.facts.length > 0
      ? `- ${m.label}: ${m.facts.join("; ")}`
      : `- ${m.label}: (no stored facts yet)`,
  );

  if (safetyLines.length === 0) {
    return generalLines.join("\n");
  }

  return `[ALLERGY / DIET CONSTRAINTS — ALWAYS APPLY]
${safetyLines.join("\n")}

[GENERAL PREFERENCES]
${generalLines.join("\n")}`;
}

export function findAgyBin(): string | null {
  const candidates = [
    process.env.AGY_BIN?.trim(),
    path.join(os.homedir(), ".local", "bin", "agy"),
    "/usr/local/bin/agy",
  ].filter((c): c is string => Boolean(c));

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }

  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const full = path.join(dir, "agy");
    if (fs.existsSync(full)) return full;
  }
  return null;
}

interface AgyEnvelope {
  status?: string;
  response?: string;
  error?: string;
  structured_output?: unknown;
}

async function callAgy(
  prompt: string,
  jsonSchema?: Record<string, unknown>,
  extraArgs: string[] = [],
  cwd: string = os.tmpdir(),
  timeoutMs = 45000,
): Promise<AgyEnvelope> {
  const bin = findAgyBin();
  if (!bin) {
    throw new Error("agy CLI binary not found");
  }

  const args = [
    "-p",
    prompt,
    "--output-format",
    "json",
    "--disable-slash-commands",
    "--effort",
    "low",
    ...extraArgs,
  ];
  if (process.env.AGY_MODEL?.trim()) {
    args.push("--model", process.env.AGY_MODEL.trim());
  }
  if (jsonSchema) {
    args.push("--json-schema", JSON.stringify(jsonSchema));
  }

  return new Promise<AgyEnvelope>((resolve, reject) => {
    const child = spawn(/*turbopackIgnore: true*/ bin, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finishErr(new Error(`agy CLI timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    const checkAuthPrompt = (chunk: string) => {
      if (chunk.includes("Authentication required")) {
        child.kill("SIGKILL");
        finishErr(
          new Error("agy authentication required (run 'agy' once in your terminal)"),
        );
      }
    };

    child.stdout.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      stdout += s;
      checkAuthPrompt(s);
    });

    child.stderr.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      stderr += s;
      checkAuthPrompt(s);
    });

    child.on("error", (err) => finishErr(err));

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const lastLine = lines[lines.length - 1] ?? "";
      if (!lastLine) {
        reject(
          new Error(
            `agy exited (${code}) with empty output: ${stderr.slice(0, 200)}`,
          ),
        );
        return;
      }

      try {
        const envelope = JSON.parse(lastLine) as AgyEnvelope;
        if (envelope.status !== "SUCCESS") {
          reject(
            new Error(
              envelope.error || `agy failed with status ${envelope.status ?? "unknown"}`,
            ),
          );
          return;
        }
        resolve(envelope);
      } catch (err) {
        reject(
          new Error(
            `Failed to parse agy JSON output: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }
    });
  });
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
const IMPLICIT_PREF_RE =
  /(?:^|[\s—.,;!?])((?:i(?:'m| am)?|we(?:'re| are)?)\s+(?:allergic to|avoiding|cutting back on|no longer eat|prefer|love|hate|dislike)\s+[^—.,;!?]+)/gi;

export function extractImplicitPreferences(text: string): ExtractedPreference[] {
  const results: ExtractedPreference[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(IMPLICIT_PREF_RE)) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    const lower = raw.toLowerCase();
    const scope: "me" | "group" = /^we\b/i.test(lower) ? "group" : "me";
    let severity: ExtractedPreference["severity"] = "preference";
    let category: ExtractedPreference["category"] = "cuisine";
    if (lower.includes("allergic")) {
      severity = "allergy";
      category = "allergy";
    } else if (/(dairy|vegan|vegetarian|gluten|halal|meat|shellfish|peanut)/.test(lower)) {
      severity = "diet";
      category = "diet";
    } else if (/(hate|dislike|avoid)/.test(lower)) {
      severity = "dislike";
      if (/(loud|noisy|quiet|crowded)/.test(lower)) category = "ambiance";
    } else if (/(sorbet|gelato|ice cream|dessert|matcha|tiramisu|bakery)/.test(lower)) {
      category = "dessert";
    }
    const matchedCuisine = CUISINE_KEYWORDS.find((c) => lower.includes(c));
    const normalized = raw.charAt(0).toUpperCase() + raw.slice(1);
    if (!seen.has(normalized.toLowerCase())) {
      seen.add(normalized.toLowerCase());
      results.push({
        statement: normalized,
        scope,
        severity,
        category,
        ...(matchedCuisine ? { cuisine: matchedCuisine } : {}),
      });
    }
  }
  return results;
}

export function heuristicParse(
  text: string,
  memory: MemoryContext[] = [],
): SearchSpec {
  const lower = text.toLowerCase();
  const memoryText = memory.flatMap((m) => m.facts).join(" ").toLowerCase();

  const anchorMatch =
    text.match(
      /\b(?:near|around|by)\s+(?:the\s+)?(.+?)(?=\s+(?:with|for|and\s+then)\b|,|$)/i,
    ) ??
    text.match(
      /\bin\s+(?:the\s+)?(.+?)(?=\s+(?:with|for|and\s+then)\b|,|$)/i,
    );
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
  const extracted_preferences = extractImplicitPreferences(text);

  let target_time: string | undefined;
  const timeMatch = text.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (timeMatch) {
    let hour = Number.parseInt(timeMatch[1], 10);
    const min = timeMatch[2] ? Number.parseInt(timeMatch[2], 10) : 0;
    const meridiem = timeMatch[3]?.toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      const dt = new Date();
      dt.setHours(hour, min, 0, 0);
      target_time = dt.toISOString();
    }
  }

  return {
    anchor,
    radius_m,
    cuisines,
    diet,
    want_dessert_nearby,
    dessert_types,
    ...(target_time ? { target_time } : {}),
    notes: allFacts.length > 0 ? allFacts.join("; ") : undefined,
    extracted_preferences,
  };
}

function buildParsePrompt(text: string, memory: MemoryContext[]): string {
  const systemPrompt = loadPrompt("parse.md");
  return `${systemPrompt}

Current local time: ${new Date().toString()}

Remembered party preferences:
${formatMemory(memory)}

User request:
${text}`;
}

function buildExplainPrompt(
  results: Ranked[],
  spec: SearchSpec,
  memory: MemoryContext[],
  widenedRadius: boolean,
): string {
  const systemPrompt = loadPrompt("explain.md");
  const compactResults = results.slice(0, 5).map((r) => ({
    name: r.place.name,
    cuisine: r.place.cuisine ?? null,
    distance_m: r.place.distance_m,
    diet_tags: Object.fromEntries(
      Object.entries(r.place.tags).filter(([k]) => k.startsWith("diet:")),
    ),
    hours: r.hours,
    reasons: r.reasons,
    nearestDessert: r.nearestDessert
      ? {
          name: r.nearestDessert.name,
          distance_m: r.nearestDessert.distance_m,
          kind:
            r.nearestDessert.tags.amenity ||
            r.nearestDessert.tags.shop ||
            "dessert",
        }
      : null,
  }));

  return `${systemPrompt}

SearchSpec: ${JSON.stringify(spec)}
Widened radius (2x because initial search had 0 results): ${widenedRadius}
Remembered preferences:
${formatMemory(memory)}

Top ranked results:
${JSON.stringify(compactResults, null, 2)}`;
}

function normalizeSpec(raw: unknown): SearchSpec {
  const validated = SearchSpecSchema.parse(raw);
  return {
    ...validated,
    target_time: validated.target_time ?? undefined,
    radius_m: validated.radius_m ?? 1200,
  };
}

function configuredProvider(): "auto" | LlmProvider {
  const raw = (process.env.LLM_PROVIDER || "auto").toLowerCase().trim();
  if (raw === "agy" || raw === "gemini" || raw === "heuristic") return raw;
  return "auto";
}

export async function parseRequestWithProvider(
  text: string,
  memory: MemoryContext[] = [],
): Promise<{ spec: SearchSpec; provider: LlmProvider }> {
  const mode = configuredProvider();
  const prompt = buildParsePrompt(text, memory);

  if (mode === "gemini" || (mode === "auto" && process.env.GEMINI_API_KEY)) {
    const ai = getClient();
    const response = await ai.models.generateContent({
      model: getModel(),
      contents: prompt,
      config: { responseMimeType: "application/json" },
    });
    const rawText = response.text ?? "";
    const parsedJson = JSON.parse(stripFences(rawText)) as unknown;
    return { spec: normalizeSpec(parsedJson), provider: "gemini" };
  }

  if (mode === "agy" || (mode === "auto" && findAgyBin())) {
    try {
      const env = await callAgy(prompt, SEARCH_SPEC_JSON_SCHEMA);
      const rawObj =
        env.structured_output ??
        JSON.parse(stripFences(env.response ?? ""));
      return { spec: normalizeSpec(rawObj), provider: "agy" };
    } catch (err) {
      if (mode === "agy") throw err;
      console.warn(
        `[llm] agy failed (${err instanceof Error ? err.message : String(err)}), falling back to heuristicParse`,
      );
    }
  } else {
    console.log("[llm] no GEMINI_API_KEY or agy CLI, using heuristic parser");
  }

  return { spec: heuristicParse(text, memory), provider: "heuristic" };
}

export async function parseRequest(
  text: string,
  memory: MemoryContext[] = [],
): Promise<SearchSpec> {
  const { spec } = await parseRequestWithProvider(text, memory);
  return spec;
}

function fallbackExplanation(
  results: Ranked[],
  spec: SearchSpec,
  memory: MemoryContext[],
  widenedRadius: boolean,
): StructuredExplanation {
  if (results.length === 0) {
    return {
      summary: `No matching restaurants found near ${spec.anchor}.`,
      highlights: [],
      appliedPreferences: [],
      warnings: ["Try widening the search area or removing restrictive cuisine filters."],
    };
  }

  const top3 = results.slice(0, 3);
  const names = top3.map((r) => r.place.name).join(", ");
  const summary = widenedRadius
    ? `Widened radius to ${spec.radius_m}m near ${spec.anchor}; top picks: ${names}.`
    : `Top picks near ${spec.anchor}: ${names}.`;

  const highlights = top3.map((r) => {
    const cuisine = r.place.cuisine || r.place.tags.amenity || "food";
    const dessert = r.nearestDessert
      ? ` + ${r.nearestDessert.name} (${r.nearestDessert.distance_m}m)`
      : "";
    return `${r.place.name} (${cuisine}, ${r.place.distance_m ?? "?"}m)${dessert}`;
  });

  const appliedPreferences: string[] = [];
  if (spec.cuisines.length > 0) appliedPreferences.push(`Cuisine: ${spec.cuisines.join(", ")}`);
  if (spec.diet.length > 0) appliedPreferences.push(`Diet: ${spec.diet.join(", ")}`);
  if (spec.want_dessert_nearby) appliedPreferences.push("Nearby dessert pairing");

  const warnings: string[] = [];
  for (const m of memory) {
    for (const s of m.safetyFacts ?? []) {
      warnings.push(`${m.label}: ${s} (verify directly with venue — OSM tags are incomplete)`);
    }
  }

  return { summary, highlights, appliedPreferences, warnings };
}

export async function explain(
  results: Ranked[],
  spec: SearchSpec,
  memory: MemoryContext[] = [],
  widenedRadius = false,
): Promise<StructuredExplanation> {
  const mode = configuredProvider();
  const contents = buildExplainPrompt(results, spec, memory, widenedRadius);

  if (mode === "gemini" || (mode === "auto" && process.env.GEMINI_API_KEY)) {
    const ai = getClient();
    const response = await ai.models.generateContent({
      model: getModel(),
      contents,
      config: { responseMimeType: "application/json" },
    });
    const parsed = JSON.parse(stripFences(response.text ?? "")) as unknown;
    return StructuredExplanationSchema.parse(parsed);
  }

  if (mode === "agy" || (mode === "auto" && findAgyBin())) {
    try {
      const env = await callAgy(contents, EXPLAIN_JSON_SCHEMA);
      const rawObj =
        env.structured_output ?? JSON.parse(stripFences(env.response ?? ""));
      return StructuredExplanationSchema.parse(rawObj);
    } catch (err) {
      if (mode === "agy") throw err;
      console.warn(
        `[llm] agy explain failed (${err instanceof Error ? err.message : String(err)}), using summary fallback`,
      );
    }
  }

  return fallbackExplanation(results, spec, memory, widenedRadius);
}

const McpAgentResultSchema = z.object({
  spec: SearchSpecSchema.optional(),
  anchor: z
    .object({
      lat: z.number(),
      lon: z.number(),
      label: z.string(),
    })
    .optional(),
  targetTimeIso: z.string().optional(),
  partyLabels: z.array(z.string()).optional().default([]),
  results: z.array(z.any()).default([]),
  desserts: z.array(z.any()).default([]),
  learnedPreferences: z.array(ExtractedPreferenceSchema).optional().default([]),
  safetyConstraints: z.array(z.string()).optional().default([]),
  structuredExplanation: StructuredExplanationSchema.optional(),
});

interface OllamaToolCall {
  function?: {
    name?: string;
    arguments?: Record<string, unknown> | string;
  };
}

interface OllamaChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: OllamaToolCall[];
}

interface ObservedSearchOutput {
  anchor?: { lat: number; lon: number; label: string };
  targetTimeIso?: string;
  results?: Ranked[];
  desserts?: AgentResult["desserts"];
}

function buildMcpResult(
  parsed: z.infer<typeof McpAgentResultSchema>,
  provider: LlmProvider,
  memoryUsed: MemoryContext[] = [],
  observed?: ObservedSearchOutput,
): AgentResult {
  const anchor =
    parsed.anchor && parsed.anchor.lat !== 0 && parsed.anchor.lon !== 0
      ? parsed.anchor
      : observed?.anchor ?? { lat: 0, lon: 0, label: parsed.spec?.anchor ?? "Unknown" };
  const spec = normalizeSpec(
    parsed.spec ?? {
      anchor: anchor.label,
      radius_m: 1200,
      cuisines: [],
      diet: [],
      want_dessert_nearby: false,
      dessert_types: [],
    },
  );
  const results =
    parsed.results && parsed.results.length > 0
      ? (parsed.results as Ranked[])
      : observed?.results ?? [];
  const desserts =
    parsed.desserts && parsed.desserts.length > 0
      ? (parsed.desserts as AgentResult["desserts"])
      : observed?.desserts ?? [];
  const structuredExplanation =
    parsed.structuredExplanation ??
    fallbackExplanation(results, spec, memoryUsed, false);
  const defaultSafety = memoryUsed.flatMap((m) =>
    (m.safetyFacts ?? []).map((f) => `${m.label}: ${f}`),
  );
  const defaultParty = memoryUsed.map((m) => m.label);

  return {
    spec,
    anchor,
    results,
    desserts,
    explanation: structuredExplanation.summary,
    structuredExplanation,
    partyLabels:
      parsed.partyLabels && parsed.partyLabels.length > 0
        ? parsed.partyLabels
        : defaultParty,
    memoryUsed,
    llmProvider: provider,
    agentMode: "mcp",
    learnedPreferences: parsed.learnedPreferences,
    safetyConstraints:
      parsed.safetyConstraints && parsed.safetyConstraints.length > 0
        ? parsed.safetyConstraints
        : defaultSafety,
    targetTimeIso:
      parsed.targetTimeIso ?? observed?.targetTimeIso ?? new Date().toISOString(),
  };
}

async function runMcpAgentWithOllama(
  prompt: string,
  userId: string,
  memoryUsed: MemoryContext[],
): Promise<AgentResult> {
  const baseUrl = (process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434").replace(
    /\/+$/,
    "",
  );
  const model = process.env.OLLAMA_CHAT_MODEL ?? "qwen2.5:7b";

  const tsxLocal = path.join(process.cwd(), "node_modules", ".bin", "tsx");
  const tsxMise = path.join(os.homedir(), ".local", "share", "mise", "shims", "tsx");
  const command = fs.existsSync(tsxLocal)
    ? tsxLocal
    : fs.existsSync(tsxMise)
      ? tsxMise
      : "tsx";
  const mcpScript = path.join(process.cwd(), "scripts", "mcp-server.ts");

  const transport = new StdioClientTransport({
    command,
    args: [mcpScript],
    env: {
      ...process.env,
      PATH: `${path.join(os.homedir(), ".local", "share", "mise", "shims")}:${process.env.PATH ?? ""}`,
      GEOAGENT_USER_ID: userId,
    },
    stderr: "pipe",
  });

  const client = new Client({ name: "geoagent-next", version: "0.1.0" });
  await client.connect(transport);

  try {
    const listed = await client.listTools();
    const ollamaTools = listed.tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description ?? "",
        parameters: t.inputSchema ?? { type: "object", properties: {} },
      },
    }));

    const messages: OllamaChatMessage[] = [
      {
        role: "system",
        content:
          "You are GeoAgent running in MCP mode. Always call the provided MCP tools to inspect party access, read preferences, save new preferences, and search places before answering. Return ONLY valid JSON matching the requested schema.",
      },
      { role: "user", content: prompt },
    ];

    let observedSearch: ObservedSearchOutput | undefined;

    for (let turn = 0; turn < 8; turn++) {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          tools: ollamaTools,
          stream: false,
          options: { temperature: 0.1 },
        }),
        signal: AbortSignal.timeout(45000),
      });

      if (!res.ok) {
        throw new Error(`Ollama /api/chat failed: ${res.status} ${await res.text()}`);
      }

      const data = (await res.json()) as {
        message?: {
          role?: string;
          content?: string;
          tool_calls?: OllamaToolCall[];
        };
      };

      const msg = data.message;
      if (!msg) throw new Error("Ollama returned empty message");

      const toolCalls = msg.tool_calls ?? [];
      messages.push({
        role: "assistant",
        content: msg.content ?? "",
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });

      if (toolCalls.length === 0) {
        const rawText = stripFences(msg.content ?? "");
        try {
          const rawObj = JSON.parse(rawText);
          const parsed = McpAgentResultSchema.parse(rawObj);
          return buildMcpResult(parsed, "ollama", memoryUsed, observedSearch);
        } catch {
          const jsonMatch = rawText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            try {
              const rawObj = JSON.parse(jsonMatch[0]);
              const parsed = McpAgentResultSchema.parse(rawObj);
              return buildMcpResult(parsed, "ollama", memoryUsed, observedSearch);
            } catch {
              // fall through to JSON-format retry
            }
          }
          messages.push({
            role: "user",
            content:
              "Return ONLY a valid JSON object in English matching the required schema. Do not include any prose.",
          });
          const retryRes = await fetch(`${baseUrl}/api/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model,
              messages,
              format: "json",
              stream: false,
              options: { temperature: 0.1 },
            }),
            signal: AbortSignal.timeout(45000),
          });
          if (!retryRes.ok) {
            throw new Error(`Ollama JSON retry failed: ${retryRes.status}`);
          }
          const retryData = (await retryRes.json()) as {
            message?: { content?: string };
          };
          const retryObj = JSON.parse(stripFences(retryData.message?.content ?? ""));
          const parsed = McpAgentResultSchema.parse(retryObj);
          return buildMcpResult(parsed, "ollama", memoryUsed, observedSearch);
        }
      }

      for (const tc of toolCalls) {
        const name = tc.function?.name;
        if (!name) continue;
        let argsObj: Record<string, unknown> = {};
        if (typeof tc.function?.arguments === "string") {
          argsObj = JSON.parse(tc.function.arguments);
        } else if (tc.function?.arguments && typeof tc.function.arguments === "object") {
          argsObj = tc.function.arguments;
        }

        const toolRes = await client.callTool({ name, arguments: argsObj });
        const textOut = Array.isArray(toolRes.content)
          ? toolRes.content
              .filter((c): c is { type: "text"; text: string } => c.type === "text")
              .map((c) => c.text)
              .join("\n")
          : JSON.stringify(toolRes);

        if (name === "search_places" && !toolRes.isError) {
          try {
            const parsedTool = JSON.parse(textOut) as ObservedSearchOutput;
            if (parsedTool && Array.isArray(parsedTool.results)) {
              observedSearch = parsedTool;
            }
          } catch {
            // ignore non-JSON
          }
        }

        messages.push({
          role: "tool",
          content: textOut,
        });
      }
    }

    throw new Error("Ollama MCP loop exceeded max turns");
  } finally {
    await client.close().catch(() => {});
  }
}

function formatPreloadedMemory(memory: MemoryContext[]): string {
  if (memory.length === 0) return "(none)";
  const safetyLines = memory.flatMap((m) =>
    (m.safetyFacts ?? []).map((f) => `- [${m.label}] ${f}`),
  );
  const safetyBlock =
    safetyLines.length > 0
      ? `[ALLERGY / DIET CONSTRAINTS — ALWAYS APPLY]\n${safetyLines.join("\n")}\n\n`
      : "";
  const prefBlock = memory
    .map((m) => {
      const facts = m.facts.length > 0 ? m.facts.map((f) => `  - ${f}`).join("\n") : "  - (no stored preferences)";
      return `${m.label}:\n${facts}`;
    })
    .join("\n");
  return `${safetyBlock}${prefBlock}`;
}

export async function runMcpAgent(
  text: string,
  userId: string,
  memoryUsed: MemoryContext[] = [],
): Promise<AgentResult> {
  const systemPrompt = loadPrompt("mcp-agent.md");
  const prompt = `${systemPrompt}

Current local time: ${new Date().toString()}
Authenticated user ID: ${userId}

Pre-loaded Party & Memory Context:
${formatPreloadedMemory(memoryUsed)}

User request:
${text}`;

  if (findAgyBin() && userId === "tushar") {
    try {
      const env = await callAgy(
        prompt,
        undefined,
        ["--dangerously-skip-permissions"],
        process.cwd(),
        45000,
      );

      const rawObj =
        env.structured_output ?? JSON.parse(stripFences(env.response ?? ""));
      const parsed = McpAgentResultSchema.parse(rawObj);
      return buildMcpResult(parsed, "agy", memoryUsed);
    } catch (err) {
      console.warn(
        `[llm] agy MCP mode failed (${err instanceof Error ? err.message : String(err)}), trying Ollama MCP client`,
      );
    }
  }

  return runMcpAgentWithOllama(prompt, userId, memoryUsed);
}
