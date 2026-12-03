"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import type { AgentResult } from "@/lib/types";
import styles from "./page.module.css";

const GeoMap = dynamic(() => import("@/components/Map"), {
  ssr: false,
  loading: () => <div className={styles.mapPlaceholder}>Loading map...</div>,
});

interface UserItem {
  id: string;
  name: string;
}

interface GroupItem {
  id: string;
  name: string;
}

interface MeResponse {
  user: UserItem | null;
  users: UserItem[];
  groups: GroupItem[];
  sharedWithMe: UserItem[];
  myGrants: string[];
}

interface PreferencesResponse {
  kind: "supermemory" | "local";
  mine: string[];
  groups: Array<{ id: string; name: string; facts: string[] }>;
}

export default function HomePage() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [prefs, setPrefs] = useState<PreferencesResponse | null>(null);

  const [queryText, setQueryText] = useState(
    "italian near Ferry Building San Francisco with gelato after",
  );
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<string>("");

  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgentResult | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);

  const [newPrefText, setNewPrefText] = useState("");
  const [newPrefScope, setNewPrefScope] = useState("me");
  const [savingPref, setSavingPref] = useState(false);
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});

  const loadPreferences = useCallback(async () => {
    const res = await fetch("/api/preferences");
    if (res.ok) {
      setPrefs((await res.json()) as PreferencesResponse);
    } else {
      setPrefs(null);
    }
  }, []);

  const loadMe = useCallback(async () => {
    const res = await fetch("/api/me");
    if (res.ok) {
      const data = (await res.json()) as MeResponse;
      setMe(data);
      setSelectedFriends([]);
      setSelectedGroup("");
      if (data.user) {
        await loadPreferences();
      } else {
        setPrefs(null);
      }
    }
  }, [loadPreferences]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch("/api/me");
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as MeResponse;
      if (cancelled) return;
      setMe(data);
      if (data.user) {
        const prefRes = await fetch("/api/preferences");
        if (prefRes.ok && !cancelled) {
          setPrefs((await prefRes.json()) as PreferencesResponse);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleLogin(userId: string) {
    setError(null);
    if (!userId) {
      await fetch("/api/logout", { method: "POST" });
      await loadMe();
      return;
    }
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    if (!res.ok) {
      const body = (await res.json()) as { error?: string };
      setError(body.error ?? "Login failed");
      return;
    }
    await loadMe();
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSearching(true);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: queryText,
          with: selectedFriends,
          groupId: selectedGroup || undefined,
        }),
      });
      const body = (await res.json()) as AgentResult & { error?: string };
      if (!res.ok) {
        setError(body.error ?? `Request failed (${res.status})`);
        return;
      }
      setResult(body);
      setSelectedPlaceId(body.results[0]?.place.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search request failed");
    } finally {
      setSearching(false);
    }
  }

  async function handleAddPref(e: React.FormEvent) {
    e.preventDefault();
    if (!newPrefText.trim()) return;
    setSavingPref(true);
    setError(null);
    try {
      const res = await fetch("/api/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: newPrefText, scope: newPrefScope }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "Could not save preference");
        return;
      }
      setNewPrefText("");
      await loadPreferences();
    } finally {
      setSavingPref(false);
    }
  }

  async function handleLike(placeId: string, name: string, cuisine?: string) {
    if (!result) return;
    const text = `Liked ${name}${cuisine ? ` (${cuisine})` : ""} near ${result.spec.anchor}`;
    const res = await fetch("/api/preferences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, scope: "me" }),
    });
    if (res.ok) {
      setLikedIds((prev) => ({ ...prev, [placeId]: true }));
      await loadPreferences();
    }
  }

  async function handleToggleShare(granteeId: string, on: boolean) {
    setError(null);
    const res = await fetch("/api/shares", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ granteeId, on }),
    });
    if (!res.ok) {
      const body = (await res.json()) as { error?: string };
      setError(body.error ?? "Failed to update share");
      return;
    }
    const body = (await res.json()) as { myGrants: string[] };
    setMe((prev) => (prev ? { ...prev, myGrants: body.myGrants } : prev));
  }

  function toggleFriend(id: string) {
    setSelectedFriends((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <header className={styles.header}>
          <span className={styles.title}>GeoAgent</span>
          <div className={styles.authBox}>
            <select
              aria-label="Current user"
              className={styles.select}
              value={me?.user?.id ?? ""}
              onChange={(e) => void handleLogin(e.target.value)}
            >
              <option value="">-- Sign in --</option>
              {(me?.users ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
        </header>

        {!me?.user && (
          <div className={styles.explanation}>
            Pick a demo user in the top-right dropdown (e.g. <strong>Tushar</strong>) to load preferences and search.
          </div>
        )}

        <form className={styles.section} onSubmit={handleSearch}>
          <span className={styles.sectionTitle}>Dining Request</span>
          <textarea
            aria-label="Dining request"
            className={styles.textarea}
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="e.g. italian near Ferry Building SF with gelato after"
          />

          {me?.user && (
            <div className={styles.checkRow}>
              <span style={{ fontWeight: 600 }}>Plan for:</span>
              {me.sharedWithMe.map((f) => (
                <label key={f.id} className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={selectedFriends.includes(f.id)}
                    onChange={() => toggleFriend(f.id)}
                  />
                  {f.name}
                </label>
              ))}
              {me.groups.map((g) => (
                <label key={g.id} className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={selectedGroup === g.id}
                    onChange={(e) =>
                      setSelectedGroup(e.target.checked ? g.id : "")
                    }
                  />
                  Group: {g.name}
                </label>
              ))}
            </div>
          )}

          <button
            className={styles.btn}
            type="submit"
            disabled={!me?.user || searching}
          >
            {searching ? "Searching..." : "Search Map"}
          </button>
        </form>

        {error && (
          <div role="alert" className={styles.errorBox}>
            {error}
          </div>
        )}

        {result && (
          <>
            <div className={styles.explanation}>
              <div>{result.explanation}</div>
              <div className={styles.pills} style={{ marginTop: 8 }}>
                <span className={styles.pill}>anchor: {result.spec.anchor}</span>
                <span className={styles.pill}>radius: {result.spec.radius_m}m</span>
                {result.spec.cuisines.length > 0 && (
                  <span className={styles.pill}>
                    cuisines: {result.spec.cuisines.join(", ")}
                  </span>
                )}
                {result.spec.diet.length > 0 && (
                  <span className={styles.pill}>
                    diet: {result.spec.diet.join(", ")}
                  </span>
                )}
                {result.spec.want_dessert_nearby && (
                  <span className={styles.pill}>dessert nearby</span>
                )}
                {result.llmProvider && (
                  <span className={styles.pill}>llm: {result.llmProvider}</span>
                )}
              </div>
            </div>

            <div className={styles.resultList}>
              {result.results.length === 0 ? (
                <div className={styles.resultMeta}>
                  No matching restaurants found. Try a broader query or larger area.
                </div>
              ) : (
                result.results.map((r, idx) => (
                  <div
                    key={r.place.id}
                    className={`${styles.resultCard} ${
                      selectedPlaceId === r.place.id ? styles.resultCardActive : ""
                    }`}
                    onClick={() => setSelectedPlaceId(r.place.id)}
                  >
                    <div className={styles.resultTop}>
                      <div>
                        <div className={styles.resultName}>
                          {idx + 1}. {r.place.name}
                        </div>
                        <div className={styles.resultMeta}>
                          {r.place.cuisine || r.place.tags.amenity || "restaurant"} ·{" "}
                          {r.place.distance_m}m
                        </div>
                      </div>
                      <button
                        type="button"
                        className={styles.likeBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleLike(
                            r.place.id,
                            r.place.name,
                            r.place.cuisine,
                          );
                        }}
                      >
                        {likedIds[r.place.id] ? "Saved 👍" : "👍"}
                      </button>
                    </div>
                    {r.nearestDessert && (
                      <div className={styles.dessertNote}>
                        Dessert: {r.nearestDessert.name} ({r.nearestDessert.distance_m}m)
                      </div>
                    )}
                    <div className={styles.resultMeta}>{r.reasons.join(" · ")}</div>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {me?.user && (
          <>
            <section className={styles.section}>
              <span className={styles.sectionTitle}>
                Memory ({prefs?.kind ?? "loading"})
              </span>
              {prefs && (
                <>
                  <ul className={styles.factList}>
                    {prefs.mine.length === 0 ? (
                      <li>No personal facts stored yet.</li>
                    ) : (
                      prefs.mine.map((f, i) => <li key={i}>{f}</li>)
                    )}
                  </ul>
                  {prefs.groups.map((g) => (
                    <div key={g.id}>
                      <div className={styles.resultMeta} style={{ fontWeight: 600 }}>
                        Group: {g.name}
                      </div>
                      <ul className={styles.factList}>
                        {g.facts.map((f, i) => (
                          <li key={i}>{f}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </>
              )}

              <form onSubmit={handleAddPref} className={styles.row}>
                <input
                  aria-label="New preference"
                  className={styles.input}
                  value={newPrefText}
                  onChange={(e) => setNewPrefText(e.target.value)}
                  placeholder="Add a preference..."
                />
                <select
                  aria-label="Preference scope"
                  className={styles.select}
                  style={{ width: 120 }}
                  value={newPrefScope}
                  onChange={(e) => setNewPrefScope(e.target.value)}
                >
                  <option value="me">Me</option>
                  {me.groups.map((g) => (
                    <option key={g.id} value={`group:${g.id}`}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <button
                  className={`${styles.btn} ${styles.btnSecondary}`}
                  type="submit"
                  disabled={savingPref}
                >
                  {savingPref ? "..." : "Save"}
                </button>
              </form>
            </section>

            <section className={styles.section}>
              <span className={styles.sectionTitle}>Share My Preferences With</span>
              <div className={styles.checkRow}>
                {me.users
                  .filter((u) => u.id !== me.user?.id)
                  .map((u) => (
                    <label key={u.id} className={styles.checkLabel}>
                      <input
                        type="checkbox"
                        checked={me.myGrants.includes(u.id)}
                        onChange={(e) =>
                          void handleToggleShare(u.id, e.target.checked)
                        }
                      />
                      {u.name}
                    </label>
                  ))}
              </div>
            </section>
          </>
        )}
      </aside>

      <main className={styles.mapPane}>
        <GeoMap
          anchor={result?.anchor ?? null}
          radiusM={result?.spec.radius_m ?? 1200}
          results={result?.results ?? []}
          desserts={result?.desserts ?? []}
          selectedId={selectedPlaceId}
        />
      </main>
    </div>
  );
}
