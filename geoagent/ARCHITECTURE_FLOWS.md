# GeoAgent Architecture Flows

## 1. Memory Flows (Insertion, Updates, Deletion & ACLs)

```mermaid
flowchart TD
    subgraph Sources["Write & Update Triggers"]
        UI["UI Preferences Panel<br/>POST /api/preferences"]
        SP["Search Prompt (Pipeline Mode)<br/>POST /api/search"]
        MCP["Search Prompt (MCP Mode)<br/>save_preference tool"]
        SEED["Seed / Test Reset<br/>scripts/seed.ts"]
        GRP["Group & Share Controls<br/>POST /api/groups, /members, /shares"]
    end

    subgraph AuthACL["Auth & ACL Gate (SQLite: geoagent.db)"]
        AUTH["requireUser() + isGroupMember()<br/>[db.ts / access.ts]"]
        NS["Namespace Resolution<br/>geoagent_user_&lt;id&gt; | geoagent_group_&lt;id&gt;"]
    end

    subgraph Storage["Memory Backends (memory.ts)"]
        SM["SupermemoryStore (http://localhost:6767)<br/>POST /v3/documents"]
        LS["LocalStore Fallback<br/>.geoagent-memory.json"]
    end

    subgraph Lifecycle["How Insert / Update / Delete Work"]
        INS["INSERTION<br/>taskType='memory', extractMemory=true<br/>+ metadata (category, severity, authorUsername)<br/>Raw search text logged as taskType='superrag'"]
        UPD["UPDATES & CONTRADICTIONS<br/>Supermemory extracts atomic facts and<br/>supersedes conflicting facts automatically<br/>(LocalStore appends JSON entries)"]
        DEL["DELETION / RESET<br/>resetNamespace(ns):<br/>POST /v3/documents/list -> DELETE /v3/documents/:id<br/>(No per-item DELETE /api/preferences/:id route yet)"]
    end

    UI --> AUTH
    SP --> AUTH
    MCP --> AUTH
    GRP -->|"Updates user/group/share ACLs"| AUTH

    AUTH --> NS
    NS -->|"Group writes prefixed:<br/>[Name (@username)] text"| SM
    NS -->|"Fallback if Supermemory offline"| LS

    SEED -->|"resetNamespace(ns) then add()"| DEL
    SEED --> INS

    SM --> INS
    SM --> UPD
    SM --> DEL
```

### Memory Lifecycle Notes
- **Explicit Insertion (`POST /api/preferences`)**: Infers `severity` and `category` via `inferMetaFromText()`, prepends `[Name (@username)]` for group scope, and writes to `memory.add(..., true, { taskType: "memory" })`.
- **Implicit Insertion (`POST /api/search`)**:
  - In `pipeline` mode, `learnedPreferences` extracted from the prompt are persisted to `nsUser(me)` (or `nsGroup(id)` when `scope === "group"` and 1 group is active).
  - In `mcp` mode, the agent invokes `save_preference` directly; `/api/search` skips duplicate preference writes and only logs the raw prompt with `{ taskType: "superrag" }`.
- **Updates & Contradictions**: `SupermemoryStore` (`taskType: "memory"`) automatically merges and supersedes conflicting facts in its semantic graph. User/group/share ACLs live in SQLite (`geoagent.db`).
- **Deletion / Reset**: `resetNamespace(ns)` in `src/lib/memory.ts` deletes all documents in a namespace (`POST /v3/documents/list` -> `DELETE /v3/documents/:id`). There is currently no per-item `DELETE` or `PATCH` endpoint on `/api/preferences`.

---

## 2. Search Flow, Prompts, Tools & Memory Interaction

```mermaid
flowchart TD
    REQ["POST /api/search<br/>{ text, with, groupIds, mode }"] --> PARTY["resolvePartyFromPrompt() + readableNamespaces()<br/>Resolves @mentions, group names, friend shares"]
    PARTY --> MODE{"mode?"}

    subgraph Pipeline["Pipeline Mode (mode='pipeline')"]
        direction TB
        GM["gatherMemory() [agent.ts]<br/>Calls store.profile() + store.search() + listPreferences()<br/>Safety filter (allergy/diet) + normalizeFactKey() dedupe (cap 6)"]
        PARSE["parseRequestWithProvider() [llm.ts]<br/>Prompt: prompts/parse.md<br/>Backends: agy -> gemini -> heuristicParse"]
        GEO["Geo & Hours Engine [geo.ts / hours.ts]<br/>geocode() -> Overpass API (auto-widen 2x if 0)<br/>evaluateHours(targetDate) (±30m alerts) -> rankPlaces()"]
        EXP["explain() [llm.ts]<br/>Prompt: prompts/explain.md<br/>Backends: agy -> gemini -> fallbackExplanation"]
        GM --> PARSE --> GEO --> EXP
    end

    subgraph McpMode["MCP Agent Mode (mode='mcp')"]
        direction TB
        LLM["runMcpAgent() [llm.ts]<br/>Prompt: prompts/mcp-agent.md<br/>agy (tushar via mcp_config.json)<br/>or Ollama qwen2.5:7b + StdioClientTransport (per-user env)"]
        TOOLS["geo-memory MCP Server [scripts/mcp-server.ts]<br/>Scoped by GEOAGENT_USER_ID<br/>1. list_party<br/>2. search_memory<br/>3. save_preference<br/>4. search_places"]
        LLM <-->|"MCP stdio tool calls"| TOOLS
    end

    MODE -->|"pipeline"| GM
    MODE -->|"mcp (falls back to pipeline on error)"| LLM

    EXP --> RES["AgentResult JSON<br/>results, desserts, anchor, structuredExplanation,<br/>safetyConstraints, learnedPreferences, agentMode"]
    LLM --> RES
```

### Prompts
1. **`prompts/parse.md`** *(Pipeline parse step)*: Converts natural language + party memory (`[ALLERGY / DIET CONSTRAINTS — ALWAYS APPLY]` prioritized) into a strict `SearchSpec` JSON (`anchor`, `radius_m`, `cuisines`, `diet`, `want_dessert_nearby`, `target_time`, and `extracted_preferences` for durable new preferences only).
2. **`prompts/explain.md`** *(Pipeline explain step)*: Formats top ranked venues, hours, and applied memories into a concise `StructuredExplanation` JSON (`summary`, `highlights`, `appliedPreferences`, `warnings`).
3. **`prompts/mcp-agent.md`** *(MCP mode)*: Instructs the agent to check party access and safety constraints first, persist any durable new preferences, search OSM places (retrying once at `radius_m * 2` if empty), and return the final `AgentResult`-compatible JSON.

### MCP Tools (`scripts/mcp-server.ts`)
All 4 tools enforce `GEOAGENT_USER_ID` ACLs:
- `list_party`: Lists the authenticated user, shared friends, and groups with their authorized namespaces (`geoagent_user_<id>`, `geoagent_group_<id>`).
- `search_memory`: Queries `profile`, `search`, and tagged preferences for an authorized namespace (supports `severities` filtering such as `["allergy", "diet"]`; returns `403 Forbidden` for unauthorized namespaces).
- `save_preference`: Persists a durable preference or allergy to `"me"` or `"group:<id>"` (with `403` check and `[Name (@username)]` provenance).
- `search_places`: Runs `geocode()` -> Overpass restaurant + nearby dessert query -> `evaluateHours()` at `target_time` -> `rankPlaces()`, returning the top 10 ranked venues and nearby desserts.
