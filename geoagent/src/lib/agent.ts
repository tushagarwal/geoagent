import { geocode } from "./geo";
import { explain, parseRequestWithProvider, runMcpAgent } from "./llm";
import { getMemory } from "./memory";
import { buildQuery, fetchOverpass, parseElements } from "./overpass";
import { rank } from "./rank";
import type {
  AgentMode,
  AgentResult,
  LlmProvider,
  MemoryContext,
  SearchSpec,
} from "./types";

export interface MemoryTarget {
  label: string;
  ns: string;
  sourceType?: "user" | "group";
  sourceId?: string;
}

export interface RunAgentInput {
  text: string;
  spec?: SearchSpec;
  memory?: MemoryContext[];
  memoryTargets?: MemoryTarget[];
  extraWarnings?: string[];
  mode?: AgentMode;
  userId?: string;
}

export function normalizeFactKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/^\[[^\]]+\]\s*/g, "")
    .replace(/\b(the user|they are|they|i am|i'm|we are|we're)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function gatherMemory(
  targets: MemoryTarget[],
  query?: string,
): Promise<MemoryContext[]> {
  if (targets.length === 0) return [];
  const store = getMemory();
  const safetyFilter = { severities: ["allergy", "diet"] };

  return Promise.all(
    targets.map(async (target) => {
      try {
        const [
          safetyProfile,
          safetySearch,
          profileFacts,
          searchFacts,
          taggedPrefs,
        ] = await Promise.all([
          store.profile(target.ns, safetyFilter).catch(() => []),
          store
            .search(target.ns, "allergies dietary restrictions", safetyFilter)
            .catch(() => []),
          store.profile(target.ns),
          query ? store.search(target.ns, query).catch(() => []) : Promise.resolve([]),
          store.listPreferences(target.ns).catch(() => []),
        ]);

        const safetySeen = new Set<string>();
        const safetyFacts: string[] = [];
        for (const s of [...safetyProfile, ...safetySearch]) {
          const clean = s.trim();
          const key = normalizeFactKey(clean);
          if (clean && key && !safetySeen.has(key)) {
            safetySeen.add(key);
            safetyFacts.push(clean);
          }
        }
        for (const p of taggedPrefs) {
          if (
            p.severity === "allergy" ||
            p.severity === "diet" ||
            p.category === "allergy" ||
            p.category === "diet"
          ) {
            const clean = p.text.trim();
            const key = normalizeFactKey(clean);
            if (clean && key && !safetySeen.has(key)) {
              safetySeen.add(key);
              safetyFacts.push(clean);
            }
          }
        }

        const seen = new Set<string>();
        const facts: string[] = [];
        for (const f of [
          ...safetyFacts.slice(0, 6),
          ...taggedPrefs.map((p) => p.text),
          ...profileFacts,
          ...searchFacts,
        ]) {
          const clean = f.trim();
          const key = normalizeFactKey(clean);
          if (clean && key && !seen.has(key)) {
            seen.add(key);
            facts.push(clean);
          }
        }
        return {
          label: target.label,
          facts,
          safetyFacts: safetyFacts.slice(0, 6),
          sourceType: target.sourceType,
          sourceId: target.sourceId,
        };
      } catch (err) {
        console.warn(`[memory] failed to read ${target.ns}:`, err);
        return {
          label: target.label,
          facts: [],
          safetyFacts: [],
          sourceType: target.sourceType,
          sourceId: target.sourceId,
        };
      }
    }),
  );
}

export async function runAgent(input: RunAgentInput): Promise<AgentResult> {
  const requestedMode: AgentMode =
    input.mode ??
    (process.env.AGENT_MODE === "mcp" ? "mcp" : "pipeline");

  const memoryUsed =
    input.memory ??
    (input.memoryTargets ? await gatherMemory(input.memoryTargets, input.text) : []);

  if (requestedMode === "mcp" && input.userId && !input.spec) {
    try {
      const mcpResult = await runMcpAgent(input.text, input.userId, memoryUsed);
      if (input.extraWarnings && input.extraWarnings.length > 0 && mcpResult.structuredExplanation) {
        const seenW = new Set(mcpResult.structuredExplanation.warnings);
        for (const w of input.extraWarnings) {
          if (w && !seenW.has(w)) {
            seenW.add(w);
            mcpResult.structuredExplanation.warnings.push(w);
          }
        }
      }
      return mcpResult;
    } catch (err) {
      console.warn(
        `[agent] MCP mode failed (${err instanceof Error ? err.message : String(err)}), falling back to pipeline`,
      );
    }
  }

  let spec: SearchSpec;
  let llmProvider: LlmProvider = "heuristic";
  if (input.spec) {
    spec = { ...input.spec, radius_m: input.spec.radius_m || 1200 };
  } else {
    const parsed = await parseRequestWithProvider(input.text, memoryUsed);
    spec = parsed.spec;
    llmProvider = parsed.provider;
  }

  const anchor = await geocode(spec.anchor);

  let targetDate = new Date();
  if (spec.target_time) {
    const parsedTime = new Date(spec.target_time);
    if (!Number.isNaN(parsedTime.getTime())) {
      targetDate = parsedTime;
    }
  }

  const runSearch = async (searchSpec: SearchSpec) => {
    const query = buildQuery(searchSpec, anchor.lat, anchor.lon);
    const raw = await fetchOverpass(query);
    const places = parseElements(raw);
    const food = places.filter((p) => p.kind === "food");
    const desserts = places.filter((p) => p.kind === "dessert");
    const results = rank(food, desserts, searchSpec, anchor, targetDate);
    return { results, desserts };
  };

  let { results, desserts } = await runSearch(spec);
  let activeSpec = spec;
  let widenedRadius = false;

  if (results.length === 0) {
    widenedRadius = true;
    activeSpec = { ...spec, radius_m: Math.min(spec.radius_m * 2, 10000) };
    const retry = await runSearch(activeSpec);
    results = retry.results;
    desserts = retry.desserts;
  }

  const structuredExplanation = await explain(
    results,
    activeSpec,
    memoryUsed,
    widenedRadius,
  );
  if (input.extraWarnings && input.extraWarnings.length > 0) {
    const seenW = new Set(structuredExplanation.warnings);
    for (const w of input.extraWarnings) {
      if (w && !seenW.has(w)) {
        seenW.add(w);
        structuredExplanation.warnings.push(w);
      }
    }
  }

  const safetySeen = new Set<string>();
  const safetyConstraints: string[] = [];
  for (const m of memoryUsed) {
    for (const sf of m.safetyFacts ?? []) {
      const line = `${m.label}: ${sf}`;
      if (!safetySeen.has(line)) {
        safetySeen.add(line);
        safetyConstraints.push(line);
      }
    }
  }

  return {
    spec: activeSpec,
    anchor,
    results,
    desserts,
    explanation: structuredExplanation.summary,
    structuredExplanation,
    partyLabels: memoryUsed.map((m) => m.label),
    memoryUsed,
    widenedRadius,
    llmProvider,
    agentMode: "pipeline",
    learnedPreferences: activeSpec.extracted_preferences ?? [],
    safetyConstraints,
    targetTimeIso: targetDate.toISOString(),
  };
}
