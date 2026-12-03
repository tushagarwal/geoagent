import fs from "node:fs";
import path from "node:path";
import Supermemory, { type FilterExpression } from "supermemory";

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
}

export function nsUser(id: string): string {
  return `geoagent_user_${id}`;
}

export function nsGroup(id: string): string {
  return `geoagent_group_${id}`;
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
      if (t && !seen.has(t)) {
        seen.add(t);
        items.push(t);
      }
    };

    for (const m of res.profile.static ?? []) push(m.memory);
    for (const m of res.profile.dynamic ?? []) push(m.memory);
    for (const bucket of Object.values(res.profile.buckets ?? {})) {
      for (const m of bucket ?? []) push(m.memory);
    }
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
}

interface LocalEntry {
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
    _instant = false,
    options?: MemoryAddOptions,
  ): Promise<void> {
    const trimmed = content.trim();
    if (!trimmed) return;
    const all = this.readAll();
    const list = all[ns] ?? [];
    if (!list.some((e) => e.content === trimmed && e.taskType === options?.taskType)) {
      list.push({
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
      // When an explicit metadata filter is supplied, return matching entries even if query keywords don't overlap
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
