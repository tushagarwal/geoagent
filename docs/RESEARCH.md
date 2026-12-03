# Geo-Spatial Restaurant Agent + Supermemory — Research Notes

## 1. Map & Geo-Spatial APIs (Free, No Keys)
- **Map UI:** Leaflet (`leaflet` + `react-leaflet`) with OpenStreetMap raster tiles. Use `CircleMarker` instead of default `Marker` icons (Leaflet's default icon assets break under webpack/Next.js bundlers without manual asset copying).
- **Geocoding:** Nominatim (`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=`) as primary, Photon (`https://photon.komoot.io/api/?limit=1&q=`) as fallback.
  - Nominatim usage policy: max 1 req/sec, custom `User-Agent` header required, no keystroke autocomplete, cache results.
  - Photon returns GeoJSON `[lon, lat]` coordinates. Both returned HTTP 200 in live probing.
- **POI Search (Overpass API):**
  - Live probe results: `overpass-api.de` returned `502` (at capacity), `kumi.systems` and `private.coffee` returned XML error pages, while **`https://maps.mail.ru/osm/tools/overpass/api/interpreter`** returned valid JSON `200`.
  - Mitigation: sequential mirror fallback (`maps.mail.ru` -> `overpass-api.de` -> `overpass.kumi.systems`), 20s timeout per mirror, strict JSON + `elements` array check, on-disk SHA-1 cache in `.cache/`, and one combined query per request (food + dessert) with no parallel bursts.
  - Useful OSM tags: `amenity~"^(restaurant|fast_food|cafe)$"`, `cuisine` (semicolon-separated, match with case-insensitive regex), `diet:vegetarian=yes|only`, `diet:vegan`, `amenity=ice_cream`, `shop~"^(bakery|pastry|confectionery|chocolate)$"`.
- **Distance & Spatial Join:** Haversine distance in code. Rank restaurants by cuisine match, dietary tag match, distance to anchor, and proximity to a nearby dessert spot (`<= 400m`).

## 2. Supermemory Storage Model (v5)
- Supermemory (`supermemory` v5.x, `https://supermemory.ai/docs`) is a **hybrid** of embeddings + living knowledge graph:
  - **Documents / Chunks:** Raw ingested text/conversations are chunked and embedded for RAG.
  - **Memories:** An LLM pipeline extracts atomic facts ("User is vegetarian") and links them in a temporal knowledge graph using `updates` (replaces older facts with `isLatest` resolution), `extends` (enriches existing facts), and `derives` (infers new facts) edges. Preferences strengthen with repetition.
  - **Profiles (`POST /ns/{ns}/profile`):** Returns `static` (long-term facts), `dynamic` (recent date-stamped episodes), and `buckets.preferences`.
  - **Search (`POST /ns/{ns}/search`):** `searchMode` supports `"memories"`, `"chunks"`, and `"hybrid"`.
  - **Async Ingestion:** `add()` returns `"queued"`. Pass `dreaming: "instant"` for demos/immediate profile updates.

## 3. Multi-User Sharing & Authentication
- **Namespaces (formerly `containerTags`):** Hard isolation boundary; each Supermemory request targets one namespace (`/ns/{namespace}/...`).
  - Personal namespace: `geoagent_user_{userId}`
  - Shared group namespace: `geoagent_group_{groupId}`
- **Access Control (ACL):** Enforced in our SQLite database (`users`, `groups`, `group_members`, `share_grants`) on the server before querying Supermemory. Master `SUPERMEMORY_API_KEY` stays strictly server-side (in production, scoped keys via `POST /auth/scoped-key` with `containerTags[]` can restrict client/session access).
- **Auth:** Demo user selector + HMAC-SHA256 signed `httpOnly` `session` cookie. Every API route derives `userId` strictly from the verified cookie, never from request bodies.
