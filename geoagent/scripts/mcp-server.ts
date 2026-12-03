// Redirect console.log to stderr BEFORE any imports so MCP stdio stdout stays pure JSON-RPC
console.log = (...args: unknown[]) => console.error(...args);

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadEnvLocal } from "./env";
import {
  getGroup,
  getUser,
  isGroupMember,
  listSharedWithMe,
  listUserGroups,
} from "../src/lib/db";
import { geocode } from "../src/lib/geo";
import { getMemory, nsGroup, nsUser } from "../src/lib/memory";
import { buildQuery, fetchOverpass, parseElements } from "../src/lib/overpass";
import { rank } from "../src/lib/rank";
import type { SearchSpec } from "../src/lib/types";

loadEnvLocal();

function currentUserId(): string {
  return process.env.GEOAGENT_USER_ID?.trim() || "tushar";
}

function allowedNamespaceSet(me: string): Map<string, string> {
  const map = new Map<string, string>();
  const meUser = getUser(me);
  map.set(
    nsUser(me),
    meUser ? `Me: ${meUser.name} (@${meUser.username})` : `Me (${me})`,
  );

  for (const f of listSharedWithMe(me)) {
    map.set(nsUser(f.id), `Friend: ${f.name} (@${f.username})`);
  }
  for (const g of listUserGroups(me)) {
    map.set(nsGroup(g.id), `Group: ${g.name} (${g.id})`);
  }
  return map;
}

const server = new McpServer({
  name: "geo-memory",
  version: "0.1.0",
});

server.tool(
  "list_party",
  "List the current user, friends who shared preferences with them, and groups they belong to, along with their authorized Supermemory namespace IDs.",
  {},
  async () => {
    const me = currentUserId();
    const user = getUser(me);
    if (!user) {
      return {
        isError: true,
        content: [{ type: "text", text: `Unknown user: ${me}` }],
      };
    }

    const friends = listSharedWithMe(me).map((f) => ({
      id: f.id,
      name: f.name,
      username: `@${f.username}`,
      namespace: nsUser(f.id),
    }));
    const groups = listUserGroups(me).map((g) => ({
      id: g.id,
      name: g.name,
      namespace: nsGroup(g.id),
      members: g.members.map((m) => `${m.name} (@${m.username})`),
    }));

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              me: {
                id: user.id,
                name: user.name,
                username: `@${user.username}`,
                namespace: nsUser(user.id),
              },
              sharedFriends: friends,
              groups,
            },
            null,
            2,
          ),
        },
      ],
    };
  },
);

server.tool(
  "search_memory",
  "Search and list authorized Supermemory preferences/allergies. Enforces user ACL: only namespaces owned by or shared with the caller are accessible.",
  {
    query: z.string().describe("Natural-language memory query"),
    namespaces: z
      .array(z.string())
      .optional()
      .describe(
        "Optional list of authorized namespace IDs (defaults to all authorized namespaces for the user)",
      ),
    severities: z
      .array(z.enum(["allergy", "diet", "preference", "dislike"]))
      .optional()
      .describe("Optional metadata severity filter"),
  },
  async ({ query, namespaces, severities }) => {
    const me = currentUserId();
    const allowed = allowedNamespaceSet(me);

    const targets =
      namespaces && namespaces.length > 0
        ? namespaces
        : Array.from(allowed.keys());

    for (const ns of targets) {
      if (!allowed.has(ns)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `403 Forbidden: user ${me} is not authorized to access namespace "${ns}".`,
            },
          ],
        };
      }
    }

    const memory = getMemory();
    const filter = severities?.length ? { severities } : undefined;
    const out = await Promise.all(
      targets.map(async (ns) => {
        const [tagged, searched, prof] = await Promise.all([
          memory.listPreferences(ns).catch(() => []),
          memory.search(ns, query, filter).catch(() => []),
          memory.profile(ns, filter).catch(() => []),
        ]);
        const filteredTagged = severities?.length
          ? tagged.filter(
              (t) => t.severity && (severities as string[]).includes(t.severity),
            )
          : tagged;
        return {
          namespace: ns,
          label: allowed.get(ns) ?? ns,
          taggedPreferences: filteredTagged,
          matchedMemories: Array.from(new Set([...searched, ...prof])),
        };
      }),
    );

    return {
      content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
    };
  },
);

server.tool(
  "save_preference",
  "Save a durable preference, allergy, or dislike to Supermemory (personal or an authorized group namespace).",
  {
    statement: z.string().min(1),
    scope: z
      .string()
      .default("me")
      .describe('"me" or "group:<groupId>"'),
    severity: z
      .enum(["allergy", "diet", "preference", "dislike"])
      .optional()
      .default("preference"),
    category: z
      .enum(["allergy", "diet", "cuisine", "dessert", "ambiance", "seating", "visit"])
      .optional()
      .default("cuisine"),
    cuisine: z.string().optional(),
  },
  async ({ statement, scope, severity, category, cuisine }) => {
    const me = currentUserId();
    const meUser = getUser(me);
    let ns: string;
    let content = statement.trim();

    if (scope === "me") {
      ns = nsUser(me);
    } else if (scope.startsWith("group:")) {
      const groupId = scope.slice("group:".length);
      if (!getGroup(groupId) || !isGroupMember(groupId, me)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `403 Forbidden: ${me} is not a member of group "${groupId}".`,
            },
          ],
        };
      }
      ns = nsGroup(groupId);
      const tag = meUser ? `${meUser.name} (@${meUser.username})` : me;
      if (!content.includes(`@${meUser?.username ?? me}`)) {
        content = `[${tag}] ${content}`;
      }
    } else {
      return {
        isError: true,
        content: [{ type: "text", text: `Invalid scope: ${scope}` }],
      };
    }

    const meta: Record<string, string> = {
      type: "preference",
      source: "mcp_agent",
      severity,
      category,
      authorId: me,
      authorUsername: meUser?.username ?? me,
    };
    if (cuisine) meta.cuisine = cuisine;

    await getMemory().add(ns, content, meta, true, { taskType: "memory" });
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ saved: true, namespace: ns, content, meta }),
        },
      ],
    };
  },
);

server.tool(
  "search_places",
  "Geocode an anchor location, query OpenStreetMap Overpass for restaurants and nearby dessert spots, evaluate OSM opening_hours at target_time, and return top 10 ranked matches.",
  {
    anchor: z.string().min(1),
    radius_m: z.number().optional().default(1200),
    cuisines: z.array(z.string()).optional().default([]),
    diet: z.array(z.string()).optional().default([]),
    want_dessert_nearby: z.boolean().optional().default(false),
    dessert_types: z.array(z.string()).optional().default([]),
    target_time: z
      .string()
      .optional()
      .describe("Optional ISO-8601 local timestamp; defaults to now"),
  },
  async (input) => {
    const spec: SearchSpec = {
      anchor: input.anchor,
      radius_m: input.radius_m || 1200,
      cuisines: input.cuisines ?? [],
      diet: input.diet ?? [],
      want_dessert_nearby: input.want_dessert_nearby ?? false,
      dessert_types: input.dessert_types ?? [],
      target_time: input.target_time,
    };

    const anchor = await geocode(spec.anchor);
    let targetDate = new Date();
    if (spec.target_time) {
      const parsed = new Date(spec.target_time);
      if (!Number.isNaN(parsed.getTime())) targetDate = parsed;
    }

    const query = buildQuery(spec, anchor.lat, anchor.lon);
    const raw = await fetchOverpass(query);
    const places = parseElements(raw);
    const food = places.filter((p) => p.kind === "food");
    const desserts = places.filter((p) => p.kind === "dessert");
    const results = rank(food, desserts, spec, anchor, targetDate);

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            spec,
            anchor,
            targetTimeIso: targetDate.toISOString(),
            results,
            desserts,
          }),
        },
      ],
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("MCP server fatal error:", err);
  process.exit(1);
});
