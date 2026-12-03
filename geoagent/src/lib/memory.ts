import fs from "node:fs";
import path from "node:path";
import Supermemory from "supermemory";

export type MemoryMetadata = Record<string, string | number | boolean>;

export interface MemoryAddOptions {
  id?: string;
  date?: string;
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
  profile(ns: string): Promise<string[]>;
  search(ns: string, query: string): Promise<string[]>;
}

export function nsUser(id: string): string {
  return `geoagent_user_${id}`;
}

export function nsGroup(id: string): string {
  return `geoagent_group_${id}`;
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
    });
  }

  async profile(ns: string): Promise<string[]> {
    const res = await this.client.profile(ns);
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

  async search(ns: string, query: string): Promise<string[]> {
    const res = await this.client.search(ns, {
      query,
      searchMode: "memories",
      limit: 5,
    });
    return (res.results ?? [])
      .map((r) => (r.memory ?? r.chunk ?? "").trim())
      .filter(Boolean);
  }
}

interface LocalEntry {
  content: string;
  metadata?: MemoryMetadata;
  createdAt: string;
}

class LocalStore implements MemoryStore {
  readonly kind = "local" as const;

  private filePath(): string {
    return path.join(process.cwd(), "data", "memory.json");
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
  ): Promise<void> {
    const trimmed = content.trim();
    if (!trimmed) return;
    const all = this.readAll();
    const list = all[ns] ?? [];
    // Avoid exact duplicate spam when re-running seed
    if (!list.some((e) => e.content === trimmed)) {
      list.push({
        content: trimmed,
        metadata,
        createdAt: new Date().toISOString(),
      });
      all[ns] = list;
      this.writeAll(all);
    }
  }

  async profile(ns: string): Promise<string[]> {
    const all = this.readAll();
    const list = all[ns] ?? [];
    return list.slice(-20).map((e) => e.content);
  }

  async search(ns: string, query: string): Promise<string[]> {
    const all = this.readAll();
    const list = all[ns] ?? [];
    const tokens = query
      .toLowerCase()
      .split(/\W+/)
      .filter((t) => t.length > 2);
    if (tokens.length === 0) {
      return list.slice(-5).map((e) => e.content);
    }
    const scored = list
      .map((e) => {
        const lower = e.content.toLowerCase();
        const hits = tokens.reduce((acc, tok) => acc + (lower.includes(tok) ? 1 : 0), 0);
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
