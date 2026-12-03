import { geocode } from "./geo";
import { explain, parseRequestWithProvider } from "./llm";
import { getMemory } from "./memory";
import { buildQuery, fetchOverpass, parseElements } from "./overpass";
import { rank } from "./rank";
import type {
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
}

export async function gatherMemory(
  targets: MemoryTarget[],
  query?: string,
): Promise<MemoryContext[]> {
  if (targets.length === 0) return [];
  const store = getMemory();
  return Promise.all(
    targets.map(async (target) => {
      try {
        const [profileFacts, searchFacts] = await Promise.all([
          store.profile(target.ns),
          query ? store.search(target.ns, query).catch(() => []) : Promise.resolve([]),
        ]);
        const seen = new Set<string>();
        const facts: string[] = [];
        for (const f of [...profileFacts, ...searchFacts]) {
          const clean = f.trim();
          if (clean && !seen.has(clean)) {
            seen.add(clean);
            facts.push(clean);
          }
        }
        return {
          label: target.label,
          facts,
          sourceType: target.sourceType,
          sourceId: target.sourceId,
        };
      } catch (err) {
        console.warn(`[memory] failed to read ${target.ns}:`, err);
        return {
          label: target.label,
          facts: [],
          sourceType: target.sourceType,
          sourceId: target.sourceId,
        };
      }
    }),
  );
}

export async function runAgent(input: RunAgentInput): Promise<AgentResult> {
  const memoryUsed =
    input.memory ??
    (input.memoryTargets ? await gatherMemory(input.memoryTargets, input.text) : []);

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

  const runSearch = async (searchSpec: SearchSpec) => {
    const query = buildQuery(searchSpec, anchor.lat, anchor.lon);
    const raw = await fetchOverpass(query);
    const places = parseElements(raw);
    const food = places.filter((p) => p.kind === "food");
    const desserts = places.filter((p) => p.kind === "dessert");
    const results = rank(food, desserts, searchSpec, anchor);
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

  const explanation = await explain(results, activeSpec, memoryUsed, widenedRadius);

  return {
    spec: activeSpec,
    anchor,
    results,
    desserts,
    explanation,
    memoryUsed,
    widenedRadius,
    llmProvider,
    learnedPreferences: activeSpec.extracted_preferences ?? [],
  };
}
