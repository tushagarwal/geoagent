# GeoAgent — Mini Geo-Spatial Restaurant Agent + Supermemory

A prototype geo-spatial dining assistant that turns natural-language requests (cuisine, anchor location, walking distance, dietary needs, nearby dessert pairings) into ranked restaurant recommendations on an interactive Leaflet map, backed by **Supermemory** for long-term user/group preferences and an SQLite ACL for multi-user sharing.

## How to Run the System

### Prerequisites
- **Node.js 22+** and `npm` (preconfigured via `mise` in the workspace root)
- **Supermemory server** (optional — falls back to local `data/memory.json` if `SUPERMEMORY_API_KEY` is unset)
- **LLM backend** (uses the first available in `LLM_PROVIDER=auto` mode):
  - **Antigravity CLI (`agy`)** — authenticated via `agy` in terminal
  - **Gemini API** — via `GEMINI_API_KEY`
  - **Ollama** (`ollama serve` with `qwen2.5:7b`) — used as local fallback for MCP tool-calling mode when `agy` is unavailable or for non-default users
  - **Heuristic fallback** — works offline with no LLM keys

### 1. Choose a Memory Backend

GeoAgent supports three memory modes in `.env.local`:

- **Option A — Cloud Supermemory (Hosted, no local server needed):**
  1. Create an API key in the Supermemory dashboard.
  2. In `geoagent/.env.local`, set `SUPERMEMORY_API_KEY=<your-cloud-api-key>` and leave `SUPERMEMORY_BASE_URL` empty/unset (`SUPERMEMORY_BASE_URL=`).
  3. On startup, the server will log `[memory] using SupermemoryStore (hosted)`.

- **Option B — Local Supermemory Server:**
  1. Start the local server in a separate terminal (listens on `http://localhost:6767`):
     ```bash
     ~/.local/bin/supermemory-server
     ```
  2. In `geoagent/.env.local`, set:
     ```env
     SUPERMEMORY_BASE_URL=http://localhost:6767
     SUPERMEMORY_API_KEY=<your-local-key>
     ```

- **Option C — Offline JSON Fallback (`LocalStore`):**
  - Leave `SUPERMEMORY_API_KEY` blank; preferences will persist to `geoagent/data/memory.json`.

### 2. Optional: Start Local Ollama (for MCP Fallback)

If using `Mode: MCP Agent` without `agy` (or for non-default users), start Ollama in a separate terminal:

```bash
~/.local/bin/ollama serve
# If qwen2.5:7b is not pulled yet:
# ollama pull qwen2.5:7b
```

### 3. Configure Environment

```bash
cd geoagent
cp .env.example .env.local
```

Edit `.env.local` as needed:
- `SUPERMEMORY_API_KEY` + optional `SUPERMEMORY_BASE_URL` (see Step 1 above)
- `LLM_PROVIDER=auto` (or `agy` / `gemini` / `heuristic`)
- `GEMINI_API_KEY=<your-key>` (optional if `agy` is authenticated)
- `SESSION_SECRET=<random-secret>`

### 4. Install Dependencies & Seed Demo Data

```bash
npm install
npm run seed    # Seeds Tushar, Priya (@priya.s & @priya.p), Dad, Niko, Alex, Family, and Work Lunch
```

### 5. Start the Web App

```bash
npm run dev     # Starts http://localhost:3000
```

Open **http://localhost:3000** in your browser. Use the header switcher to switch between demo users (`Tushar`, `Dad`, `Priya (@priya.s)`, `Priya (@priya.p)`, `Niko`, `Alex`) and toggle between **Pipeline** and **MCP Agent** modes.

### 6. Optional: Register the `geo-memory` MCP Server for `agy`

To use `Mode: MCP Agent` with `agy`:

```bash
agy mcp add --env GEOAGENT_USER_ID=tushar geo-memory \
  "$(which tsx)" "$(pwd)/scripts/mcp-server.ts"
```

### 7. Verify (Tests, Typecheck, Lint, Build)

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

See [ARCHITECTURE_FLOWS.md](./ARCHITECTURE_FLOWS.md) for detailed Mermaid diagrams of the memory lifecycle and search/MCP flows.

## Text-Only CLI (`scripts/agent-cli.ts`)

The agent core (`src/lib/agent.ts`) and plain-text prompts (`prompts/parse.md`, `prompts/explain.md`) run identically from the terminal:

```bash
# With explicit JSON spec (no LLM required)
npm run agent -- --spec '{"anchor":"Ferry Building San Francisco","radius_m":1200,"cuisines":["italian"],"diet":[],"want_dessert_nearby":true,"dessert_types":[]}'

# Natural language + shared friend memory
npm run agent -- --user tushar --with priya "dinner near Union Square San Francisco with dessert after"

# Natural language + family group memory
npm run agent -- --user tushar --group family "italian near Ferry Building SF with gelato after"
```

> **Antigravity CLI (`agy`) headless backend (no `GEMINI_API_KEY` needed):** When `LLM_PROVIDER=auto` (default) and `GEMINI_API_KEY` is unset, `src/lib/llm.ts` automatically invokes `~/.local/bin/agy -p ... --output-format json --json-schema ...` using your Antigravity subscription (`AGY_BIN` / `AGY_MODEL` optional). Run `agy` once in your terminal to authenticate; if unauthenticated or unavailable, it falls back cleanly to `heuristicParse`. You can also ask Antigravity directly in chat to parse requests into `--spec '{...}'`.

## Architecture

```
User Request + Session Cookie
  │
  ▼
[ACL & Auth]  (src/lib/auth.ts, access.ts, db.ts)
  │  Derives userId from HMAC-signed cookie; verifies share_grants & group_members in SQLite
  ▼
[Memory]      (src/lib/memory.ts)
  │  Loads profiles & relevant memories from Supermemory (or LocalStore fallback)
  ▼
[Parse]       (src/lib/llm.ts + prompts/parse.md)
  │  Gemini API, Antigravity CLI (`agy -p --json-schema`), or heuristicParse fallback
  ▼
[Geocode]     (src/lib/geo.ts)
  │  Nominatim (primary) -> Photon (fallback), cached on disk
  ▼
[Overpass]    (src/lib/overpass.ts)
  │  Single combined [bbox:...] query with mirror fallback + .cache/
  ▼
[Rank]        (src/lib/rank.ts)
  │  Pure deterministic scoring: cuisine (+3), diet tag (+2), distance penalty, nearby dessert <=400m (+2)
  │  If 0 results, retries once with 2x radius
  ▼
[Explain]     (src/lib/llm.ts + prompts/explain.md)
  │  Grounded 2–4 sentence summary referencing matched places, desserts, and applied memories
  ▼
[Leaflet Map] (src/components/Map.tsx)
     Anchor circle, red restaurant pins, pink dessert pins, dashed pairing lines
```

## Sharing & ACL Model

Supermemory isolates data by **namespace** (`geoagent_user_<id>`, `geoagent_group_<id>`), and every Supermemory call targets a single namespace. Sharing across users is enforced on our server before any memory read/write:

1. **Authentication:** Demo user login sets an `httpOnly` HMAC-SHA256 signed `session` cookie. API routes derive `userId` strictly from the verified cookie—never from request payloads.
2. **Friend Shares (`share_grants`):** `Priya` granting `Tushar` allows `Tushar` to include `Priya`'s preferences when planning. Unshared users (e.g., `Dad` requesting `Priya`) are rejected with `HTTP 403`.
3. **Groups (`groups`, `group_members`):** Shared group preferences live in `geoagent_group_<id>`. Only group members can read or add group preferences.
4. **Master Key Isolation:** `SUPERMEMORY_API_KEY` stays strictly server-side (`runtime = "nodejs"`).

## Trade-offs & Production Next Steps

- **Overpass reliability & `node`-only queries:** Public Overpass instances frequently return `502`/`504` on `nwr` (way/relation) scans in dense downtown areas. Queries use `node` elements inside a computed `[bbox:...]` with sequential mirror fallback (`maps.mail.ru` -> `overpass-api.de` -> `overpass.kumi.systems`) and on-disk SHA-1 caching (`.cache/`). **Trade-off:** restaurants mapped solely as OSM building polygons (`way`) are missed. *Next:* self-hosted Overpass or commercial Places API.
- **No-key fallbacks:** Without `GEMINI_API_KEY`, `heuristicParse` extracts anchor/cuisines/diet/dessert via regex; without `SUPERMEMORY_API_KEY`, `LocalStore` persists facts in `data/memory.json`.
- **Auth & Scoped Keys:** Seeded dropdown login is prototype-grade. *Next:* OAuth/Auth.js for identity and Supermemory scoped keys (`POST /auth/scoped-key`) for direct client sessions.
- **Rich OSM metadata:** Opening hours evaluation (`open_now`), price tiers, and ambiance filtering require richer data sources or OSM `opening_hours` parsing.
