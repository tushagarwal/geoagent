import fs from "node:fs";
import path from "node:path";
import Supermemory, { type FilterExpression } from "supermemory";
import {
  MAIN_PREFERENCE_CATEGORIES,
  type PreferenceCategory,
  type TaggedPreference,
} from "./types";

export type MemoryMetadata = Record<string, string | number | boolean>;

export interface MemoryAddOptions {
  id?: string;
  date?: string;
  taskType?: "memory" | "superrag";
}

export interface MemoryFilter {
  severities?: string[];
  category?: string;
  cuisine?: string;
  authorId?: string;
}

export interface MemoryStore {
  readonly kind: "supermemory" | "local";
  add(
    ns: string,
    content: string,
    metadata?: MemoryMetadata,
    instant?: boolean,
    options?: MemoryAddOptions,
  ): Promise<void>;
  profile(ns: string, filter?: MemoryFilter): Promise<string[]>;
  search(ns: string, query: string, filter?: MemoryFilter): Promise<string[]>;
  listPreferences(ns: string): Promise<TaggedPreference[]>;
  deleteByAuthor(ns: string, authorId: string): Promise<number>;
  hasDocument(ns: string, id: string): Promise<boolean>;
  resetNamespace(ns: string): Promise<void>;
}

const CATEGORY_ORDER = new Map<PreferenceCategory, number>(
  MAIN_PREFERENCE_CATEGORIES.map((c, idx) => [c, idx]),
);

function asMainCategory(val: unknown): PreferenceCategory | null {
  if (typeof val !== "string") return null;
  return CATEGORY_ORDER.has(val as PreferenceCategory)
    ? (val as PreferenceCategory)
    : null;
}

function resolvePreferenceCategory(
  meta: Record<string, unknown>,
  text: string,
): PreferenceCategory | null {
  if (meta.type !== "preference") return null;
  const rawCat = meta.category;
  if (typeof rawCat === "string" && rawCat.trim() !== "") {
    return asMainCategory(rawCat);
  }
  const lower = text.toLowerCase();
  if (/(allergy|allergic|peanut|nut-free|epipen|anaphylaxis)/.test(lower)) {
    return "allergy";
  }
  if (/(vegetarian|vegan|halal|kosher|gluten|dairy|celiac|shellfish)/.test(lower)) {
    return "diet";
  }
  if (/(gelato|ice cream|sorbet|dessert|tiramisu|matcha|bakery)/.test(lower)) {
    return "dessert";
  }
  if (/(loud|noisy|crowded|quiet|vibe|ambiance)/.test(lower)) {
    return "ambiance";
  }
  if (/(patio|outdoor|booth|seating|wheelchair)/.test(lower)) {
    return "seating";
  }
  if (/(mins|minutes|quick|visit|lunch|dinner|bart|walk)/.test(lower)) {
    return "visit";
  }
  return "cuisine";
}

function sortAndDedupPreferences(items: TaggedPreference[]): TaggedPreference[] {
  const seen = new Set<string>();
  const out: TaggedPreference[] = [];
  for (const item of items) {
    const key = normalizeFactKey(item.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  out.sort(
    (a, b) =>
      (CATEGORY_ORDER.get(a.category) ?? 99) -
      (CATEGORY_ORDER.get(b.category) ?? 99),
  );
  return out;
}

export function nsUser(id: string): string {
  return `geoagent_user_${id}`;
}

export function nsGroup(id: string): string {
  return `geoagent_group_${id}`;
}

function normalizeFactKey(text: string): string {
  return text
    .trim()
    .replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/, "")
    .replace(/[.!?\s]+$/, "")
    .toLowerCase();
}

export function toFilterExpression(filter?: MemoryFilter): FilterExpression | undefined {
  if (!filter) return undefined;
  const clauses: FilterExpression[] = [];

  const severities = (filter.severities ?? []).filter(Boolean);
  if (severities.length === 1) {
    clauses.push({ field: "severity", operator: "eq", value: severities[0] });
  } else if (severities.length > 1) {
    clauses.push({
      operator: "or",
      operands: severities.map((s) => ({
        field: "severity",
        operator: "eq",
        value: s,
      })),
    });
  }

  if (filter.category) {
    clauses.push({ field: "category", operator: "eq", value: filter.category });
  }
  if (filter.cuisine) {
    clauses.push({ field: "cuisine", operator: "eq", value: filter.cuisine });
  }
  if (filter.authorId) {
    clauses.push({ field: "authorId", operator: "eq", value: filter.authorId });
  }

  if (clauses.length === 0) return undefined;
  if (clauses.length === 1) return clauses[0];
  return { operator: "and", operands: clauses };
}

class SupermemoryStore implements MemoryStore {
  readonly kind = "supermemory" as const;
  private client: Supermemory;

  constructor(apiKey: string, baseUrl?: string) {
    this.client = new Supermemory(baseUrl ? { apiKey, baseUrl } : { apiKey });
  }

  async add(
    ns: string,
    content: string,
    metadata?: MemoryMetadata,
    instant = false,
    options?: MemoryAddOptions,
  ): Promise<void> {
    await this.client.add(ns, {
      content,
      metadata,
      dreaming: instant ? "instant" : "dynamic",
      ...(options?.id ? { id: options.id } : {}),
      ...(options?.date ? { date: options.date } : {}),
      ...(options?.taskType ? { taskType: options.taskType } : {}),
    });
  }

  async profile(ns: string, filter?: MemoryFilter): Promise<string[]> {
    const filterExpr = toFilterExpression(filter);
    const res = await this.client.profile(
      ns,
      filterExpr ? { filter: filterExpr } : undefined,
    );
    const items: string[] = [];
    const seen = new Set<string>();
    const push = (text?: string) => {
      const t = text?.trim();
      if (!t) return;
      const key = normalizeFactKey(t);
      if (key && !seen.has(key)) {
        seen.add(key);
        items.push(t);
      }
    };

    for (const m of res.profile.static ?? []) push(m.memory);
    for (const bucket of Object.values(res.profile.buckets ?? {})) {
      for (const m of bucket ?? []) push(m.memory);
    }
    for (const m of res.profile.dynamic ?? []) push(m.memory);
    return items;
  }

  async search(
    ns: string,
    query: string,
    filter?: MemoryFilter,
  ): Promise<string[]> {
    const filterExpr = toFilterExpression(filter);
    const res = await this.client.search(ns, {
      query,
      searchMode: "memories",
      limit: 5,
      ...(filterExpr ? { filter: filterExpr } : {}),
    });
    return (res.results ?? [])
      .map((r) => (r.memory ?? r.chunk ?? "").trim())
      .filter(Boolean);
  }

  async listPreferences(ns: string): Promise<TaggedPreference[]> {
    const res = await this.client.list(ns, "documents", { limit: 40 });
    const matching = (res.documents ?? []).filter((d) => {
      const meta = d.metadata ?? {};
      return resolvePreferenceCategory(meta, d.title ?? "") !== null;
    });

    const loaded = await Promise.all(
      matching.map(async (d): Promise<TaggedPreference | null> => {
        const meta = d.metadata ?? {};
        let text = (d.title ?? "").trim();
        try {
          const full = await this.client.documents.get(ns, d.id);
          if (full.content?.trim()) {
            text = full.content.trim();
          }
        } catch {
          // Fall back to doc title if documents.get fails
        }
        if (!text) return null;

        const category = resolvePreferenceCategory(meta, text);
        if (!category) return null;

        return {
          id: d.id,
          text,
          category,
          severity: typeof meta.severity === "string" ? meta.severity : undefined,
          cuisine: typeof meta.cuisine === "string" ? meta.cuisine : undefined,
          source: typeof meta.source === "string" ? meta.source : undefined,
          authorId: typeof meta.authorId === "string" ? meta.authorId : undefined,
        };
      }),
    );

    return sortAndDedupPreferences(
      loaded.filter((x): x is TaggedPreference => x !== null),
    );
  }

  async deleteByAuthor(ns: string, authorId: string): Promise<number> {
    const res = await this.client.list(ns, "documents", { limit: 100 });
    const toDelete = (res.documents ?? []).filter((d) => {
      const meta = d.metadata ?? {};
      return meta.authorId === authorId;
    });
    const ids = toDelete.map((d) => d.id);
    if (ids.length === 0) return 0;
    try {
      await this.client.documents.delete(ns, { ids });
      return ids.length;
    } catch {
      return 0;
    }
  }

  async hasDocument(ns: string, id: string): Promise<boolean> {
    try {
      await this.client.documents.get(ns, id);
      return true;
    } catch {
      return false;
    }
  }

  async resetNamespace(ns: string): Promise<void> {
    try {
      await this.client.namespaces.delete(ns);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/404|not found/i.test(msg)) {
        throw err;
      }
    }
  }
}

interface LocalEntry {
  id?: string;
  content: string;
  metadata?: MemoryMetadata;
  taskType?: "memory" | "superrag";
  createdAt: string;
}

function matchesLocalFilter(
  metadata: MemoryMetadata | undefined,
  filter?: MemoryFilter,
): boolean {
  if (!filter) return true;
  const meta = metadata ?? {};

  const severities = (filter.severities ?? []).filter(Boolean);
  if (severities.length > 0) {
    const val = typeof meta.severity === "string" ? meta.severity : "";
    if (!severities.includes(val)) return false;
  }
  if (filter.category && meta.category !== filter.category) return false;
  if (filter.cuisine && meta.cuisine !== filter.cuisine) return false;
  if (filter.authorId && meta.authorId !== filter.authorId) return false;
  return true;
}

export class LocalStore implements MemoryStore {
  readonly kind = "local" as const;

  constructor(private readonly customPath?: string) {}

  private filePath(): string {
    return this.customPath ?? path.join(process.cwd(), "data", "memory.json");
  }

  private readAll(): Record<string, LocalEntry[]> {
    try {
      const p = this.filePath();
      if (!fs.existsSync(p)) return {};
      return JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, LocalEntry[]>;
    } catch {
      return {};
    }
  }

  private writeAll(data: Record<string, LocalEntry[]>): void {
    const p = this.filePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
  }

  async add(
    ns: string,
    content: string,
    metadata?: MemoryMetadata,
    instant = false,
    options?: MemoryAddOptions,
  ): Promise<void> {
    void instant;
    const trimmed = content.trim();
    if (!trimmed) return;
    const all = this.readAll();
    const list = all[ns] ?? [];
    if (!list.some((e) => e.content === trimmed && e.taskType === options?.taskType)) {
      list.push({
        ...(options?.id ? { id: options.id } : {}),
        content: trimmed,
        metadata,
        taskType: options?.taskType ?? "memory",
        createdAt: options?.date ?? new Date().toISOString(),
      });
      all[ns] = list;
      this.writeAll(all);
    }
  }

  async profile(ns: string, filter?: MemoryFilter): Promise<string[]> {
    const all = this.readAll();
    const list = (all[ns] ?? []).filter(
      (e) => e.taskType !== "superrag" && matchesLocalFilter(e.metadata, filter),
    );
    return list.slice(-20).map((e) => e.content);
  }

  async search(
    ns: string,
    query: string,
    filter?: MemoryFilter,
  ): Promise<string[]> {
    const all = this.readAll();
    const list = (all[ns] ?? []).filter(
      (e) => e.taskType !== "superrag" && matchesLocalFilter(e.metadata, filter),
    );

    const tokens = query
      .toLowerCase()
      .split(/\W+/)
      .filter((t) => t.length > 2);
    if (tokens.length === 0 || filter) {
      const exactMatches = list.filter((e) => {
        if (tokens.length === 0) return true;
        const lower = e.content.toLowerCase();
        return tokens.some((tok) => lower.includes(tok));
      });
      if (exactMatches.length === 0 && filter) {
        return list.slice(-5).map((e) => e.content);
      }
      return exactMatches.slice(-5).map((e) => e.content);
    }

    const scored = list
      .map((e) => {
        const lower = e.content.toLowerCase();
        const hits = tokens.reduce(
          (acc, tok) => acc + (lower.includes(tok) ? 1 : 0),
          0,
        );
        return { content: e.content, hits };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits);

    return scored.slice(0, 5).map((x) => x.content);
  }

  async listPreferences(ns: string): Promise<TaggedPreference[]> {
    const all = this.readAll();
    const list = (all[ns] ?? []).filter((e) => e.taskType !== "superrag");
    const items: TaggedPreference[] = [];
    list.forEach((e, idx) => {
      const meta = e.metadata ?? {};
      const category = resolvePreferenceCategory(meta, e.content);
      if (!category) return;
      items.push({
        id: e.id ?? `local_${idx}`,
        text: e.content,
        category,
        severity: typeof meta.severity === "string" ? meta.severity : undefined,
        cuisine: typeof meta.cuisine === "string" ? meta.cuisine : undefined,
        source: typeof meta.source === "string" ? meta.source : undefined,
        authorId: typeof meta.authorId === "string" ? meta.authorId : undefined,
      });
    });
    return sortAndDedupPreferences(items);
  }

  async deleteByAuthor(ns: string, authorId: string): Promise<number> {
    const all = this.readAll();
    const list = all[ns] ?? [];
    const kept = list.filter((e) => e.metadata?.authorId !== authorId);
    const deleted = list.length - kept.length;
    if (deleted > 0) {
      all[ns] = kept;
      this.writeAll(all);
    }
    return deleted;
  }

  async hasDocument(ns: string, id: string): Promise<boolean> {
    const all = this.readAll();
    return (all[ns] ?? []).some((e) => e.id === id);
  }

  async resetNamespace(ns: string): Promise<void> {
    const all = this.readAll();
    if (ns in all) {
      delete all[ns];
      this.writeAll(all);
    }
  }
}

let cachedKind: string | null = null;

export function getMemory(): MemoryStore {
  const key = process.env.SUPERMEMORY_API_KEY?.trim();
  const baseUrl = process.env.SUPERMEMORY_BASE_URL?.trim() || undefined;
  const store: MemoryStore = key ? new SupermemoryStore(key, baseUrl) : new LocalStore();
  if (cachedKind !== store.kind) {
    cachedKind = store.kind;
    console.log(
      `[memory] using ${store.kind === "supermemory" ? `SupermemoryStore (${baseUrl ?? "hosted"})` : "LocalStore (data/memory.json)"}`,
    );
  }
  return store;
}
