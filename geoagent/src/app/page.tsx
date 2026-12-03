"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import type { AgentMode, AgentResult, TaggedPreference } from "@/lib/types";
import styles from "./page.module.css";

const GeoMap = dynamic(() => import("@/components/Map"), {
  ssr: false,
  loading: () => <div className={styles.mapPlaceholder}>Loading map...</div>,
});

function categoryBadgeClass(cat: TaggedPreference["category"]): string {
  if (cat === "allergy") return styles.catAllergy;
  if (cat === "diet") return styles.catDiet;
  return styles.catBadge;
}

interface UserItem {
  id: string;
  name: string;
  username: string;
  email: string;
}

interface GroupItem {
  id: string;
  name: string;
  createdBy?: string | null;
  members: UserItem[];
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
  mine: TaggedPreference[];
  groups: Array<{ id: string; name: string; items: TaggedPreference[] }>;
}

export default function HomePage() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [prefs, setPrefs] = useState<PreferencesResponse | null>(null);

  const [queryText, setQueryText] = useState(
    "italian near Ferry Building San Francisco with Family and @priya.s, gelato after",
  );
  const [agentMode, setAgentMode] = useState<AgentMode>("pipeline");

  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgentResult | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);

  const [newPrefText, setNewPrefText] = useState("");
  const [newPrefScope, setNewPrefScope] = useState("me");
  const [savingPref, setSavingPref] = useState(false);
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});

  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupMembers, setNewGroupMembers] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [memberInputs, setMemberInputs] = useState<Record<string, string>>({});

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
    setNewPrefScope("me");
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
          mode: agentMode,
        }),
      });
      const body = (await res.json()) as AgentResult & { error?: string };
      if (!res.ok) {
        setError(body.error ?? `Request failed (${res.status})`);
        return;
      }
      setResult(body);
      setSelectedPlaceId(body.results[0]?.place.id ?? null);
      if (body.learnedPreferences && body.learnedPreferences.length > 0) {
        await loadPreferences();
      }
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

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    setCreatingGroup(true);
    setError(null);
    try {
      const members = newGroupMembers
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newGroupName, members }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "Failed to create group");
        return;
      }
      setNewGroupName("");
      setNewGroupMembers("");
      await loadMe();
    } finally {
      setCreatingGroup(false);
    }
  }

  async function handleAddMember(e: React.FormEvent, groupId: string) {
    e.preventDefault();
    const identifier = (memberInputs[groupId] ?? "").trim();
    if (!identifier) return;
    setError(null);
    const res = await fetch(`/api/groups/${groupId}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier }),
    });
    const body = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(body.error ?? "Failed to add member");
      return;
    }
    setMemberInputs((prev) => ({ ...prev, [groupId]: "" }));
    await loadMe();
  }

  async function handleRemoveMember(groupId: string, userId: string) {
    setError(null);
    const res = await fetch(`/api/groups/${groupId}/members`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    const body = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(body.error ?? "Failed to remove member");
      return;
    }
    if (userId === me?.user?.id) {
      if (newPrefScope === `group:${groupId}`) setNewPrefScope("me");
    }
    await loadMe();
  }

  function appendMention(token: string) {
    setQueryText((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return `dinner with ${token}`;
      if (trimmed.toLowerCase().includes(token.toLowerCase())) return prev;
      return `${trimmed} with ${token}`;
    });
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
                  {u.name} (@{u.username})
                </option>
              ))}
            </select>
          </div>
        </header>

        {!me?.user && (
          <div className={styles.explanation}>
            Pick a demo user in the top-right dropdown (e.g.{" "}
            <strong>Tushar (@tushar)</strong>) to load preferences and search.
          </div>
        )}

        <form className={styles.section} onSubmit={handleSearch}>
          <div className={styles.groupHeader}>
            <span className={styles.sectionTitle}>Dining Request</span>
            <select
              aria-label="Agent mode"
              className={styles.select}
              style={{ width: 140, padding: "4px 8px", fontSize: 12 }}
              value={agentMode}
              onChange={(e) => setAgentMode(e.target.value as AgentMode)}
            >
              <option value="pipeline">Mode: Pipeline</option>
              <option value="mcp">Mode: MCP Agent</option>
            </select>
          </div>
          <div className={styles.pills}>
            {[
              {
                label: "Family Dinner",
                text: "italian near Ferry Building San Francisco with Family and @priya.s, gelato after",
              },
              {
                label: "Learn New Pref",
                text: "I'm cutting back on dairy now and prefer sorbet — quiet thai near Union Square San Francisco with @priya.s",
              },
              {
                label: "Work Lunch",
                text: "quick ramen or sushi near Montgomery Street San Francisco with Work Lunch, 10 min walk, matcha after",
              },
            ].map((s) => (
              <button
                key={s.label}
                type="button"
                className={styles.scenarioChip}
                onClick={() => setQueryText(s.text)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <textarea
            aria-label="Dining request"
            className={styles.textarea}
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Mention people or groups naturally, e.g. italian near Ferry Building with Family and @priya.s"
          />

          {me?.user && (me.sharedWithMe.length > 0 || me.groups.length > 0) && (
            <div className={styles.mentionHint}>
              <span>Mention in prompt:</span>
              {me.sharedWithMe.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={styles.mentionChip}
                  title={`Add @${f.username} (${f.email}) to prompt`}
                  onClick={() => appendMention(`@${f.username}`)}
                >
                  +@{f.username}
                </button>
              ))}
              {me.groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={styles.mentionChip}
                  title={`Add ${g.name} group to prompt`}
                  onClick={() => appendMention(g.name)}
                >
                  +{g.name}
                </button>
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
            {result.safetyConstraints && result.safetyConstraints.length > 0 && (
              <div className={styles.safetyBox}>
                <strong>Allergy &amp; Diet Filters Applied (metadata-pinned):</strong>
                <ul className={styles.factList} style={{ color: "#92400e" }}>
                  {result.safetyConstraints.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
            {result.learnedPreferences && result.learnedPreferences.length > 0 && (
              <div className={styles.learnedBox}>
                <strong>Learned from your prompt (saved to memory):</strong>
                <ul className={styles.factList} style={{ color: "#065f46" }}>
                  {result.learnedPreferences.map((p, idx) => (
                    <li key={idx}>
                      {p.statement}{" "}
                      <span className={styles.pill}>
                        {p.scope}
                        {p.severity ? ` · ${p.severity}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className={styles.explanation}>
              <div className={styles.explanationBody}>
                <div className={styles.summaryLead}>
                  {result.structuredExplanation?.summary ?? result.explanation}
                </div>

                {result.partyLabels && result.partyLabels.length > 0 && (
                  <div className={styles.pills}>
                    {result.partyLabels.map((lbl, idx) => (
                      <span key={idx} className={styles.pill}>
                        {lbl}
                      </span>
                    ))}
                  </div>
                )}

                {result.structuredExplanation &&
                  result.structuredExplanation.highlights.length > 0 && (
                    <div>
                      <div className={styles.subLabel}>Top Picks</div>
                      <ul>
                        {result.structuredExplanation.highlights.map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                {result.structuredExplanation &&
                  result.structuredExplanation.appliedPreferences.length > 0 && (
                    <div>
                      <div className={styles.subLabel}>Applied Preferences</div>
                      <ul>
                        {result.structuredExplanation.appliedPreferences.map(
                          (p, i) => (
                            <li key={i}>{p}</li>
                          ),
                        )}
                      </ul>
                    </div>
                  )}
              </div>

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
                {result.targetTimeIso && (
                  <span className={styles.pill}>
                    time:{" "}
                    {new Date(result.targetTimeIso).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                )}
                {result.llmProvider && (
                  <span className={styles.pill}>llm: {result.llmProvider}</span>
                )}
              </div>
            </div>

            {result.structuredExplanation &&
              result.structuredExplanation.warnings.length > 0 && (
                <div className={styles.safetyBox}>
                  <strong>Heads-Up / Unverified Preferences &amp; Allergies:</strong>
                  <ul className={styles.factList} style={{ color: "#92400e" }}>
                    {result.structuredExplanation.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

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
                    {r.hours && (
                      <div className={styles.pills}>
                        {r.hours.status === "open" && (
                          <span className={styles.badgeOpen}>Open</span>
                        )}
                        {r.hours.status === "closed" && (
                          <span className={styles.badgeClosed}>Closed</span>
                        )}
                        {(r.hours.status === "closing_soon" ||
                          r.hours.status === "opening_soon") && (
                          <span className={styles.badgeSoon}>
                            {r.hours.status === "closing_soon" ? "⚠ " : "⏰ "}
                            {r.hours.alert}
                          </span>
                        )}
                        {r.hours.status === "unknown" && (
                          <span className={styles.badgeUnknown}>Hours unknown</span>
                        )}
                        {r.hours.raw && (
                          <span className={styles.resultMeta}>{r.hours.raw}</span>
                        )}
                      </div>
                    )}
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
                Preferences by Category ({prefs?.kind ?? "loading"})
              </span>
              {prefs && (
                <>
                  <ul className={styles.prefList}>
                    {(prefs.mine ?? []).length === 0 ? (
                      <li className={styles.resultMeta}>
                        No tagged preferences yet.
                      </li>
                    ) : (
                      (prefs.mine ?? []).map((item) => (
                        <li key={item.id} className={styles.prefRow}>
                          <span className={categoryBadgeClass(item.category)}>
                            {item.category}
                          </span>
                          <span>{item.text}</span>
                        </li>
                      ))
                    )}
                  </ul>
                  {(prefs.groups ?? []).map((g) => (
                    <div key={g.id} style={{ marginTop: 4 }}>
                      <div className={styles.resultMeta} style={{ fontWeight: 600 }}>
                        Group: {g.name}
                      </div>
                      <ul className={styles.prefList} style={{ marginTop: 4 }}>
                        {(g.items ?? []).length === 0 ? (
                          <li className={styles.resultMeta}>
                            No tagged group preferences yet.
                          </li>
                        ) : (
                          (g.items ?? []).map((item) => (
                            <li key={item.id} className={styles.prefRow}>
                              <span className={categoryBadgeClass(item.category)}>
                                {item.category}
                              </span>
                              <span>{item.text}</span>
                            </li>
                          ))
                        )}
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
                  style={{ width: 130 }}
                  value={newPrefScope}
                  onChange={(e) => setNewPrefScope(e.target.value)}
                >
                  <option value="me">Me</option>
                  {me.groups.map((g) => (
                    <option key={g.id} value={`group:${g.id}`}>
                      Group: {g.name}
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
              <span className={styles.sectionTitle}>
                My Groups ({me.groups.length})
              </span>
              {me.groups.length === 0 ? (
                <div className={styles.resultMeta}>
                  You are not in any groups yet. Create one below.
                </div>
              ) : (
                me.groups.map((g) => (
                  <div key={g.id} className={styles.groupCard}>
                    <div className={styles.groupHeader}>
                      <span>{g.name}</span>
                      <span className={styles.resultMeta}>
                        {g.members.length} members
                      </span>
                    </div>
                    <div className={styles.pills}>
                      {g.members.map((m) => (
                        <span
                          key={m.id}
                          className={styles.memberChip}
                          title={m.email}
                        >
                          {m.name} (@{m.username})
                          <button
                            type="button"
                            className={styles.chipRemove}
                            aria-label={`Remove ${m.username} from ${g.name}`}
                            onClick={() => void handleRemoveMember(g.id, m.id)}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                    <form
                      onSubmit={(e) => void handleAddMember(e, g.id)}
                      className={styles.row}
                    >
                      <input
                        aria-label={`Add member to ${g.name}`}
                        className={styles.input}
                        value={memberInputs[g.id] ?? ""}
                        onChange={(e) =>
                          setMemberInputs((prev) => ({
                            ...prev,
                            [g.id]: e.target.value,
                          }))
                        }
                        placeholder="username or email (e.g. priya.p)"
                      />
                      <button
                        className={`${styles.btn} ${styles.btnSecondary}`}
                        type="submit"
                      >
                        Add
                      </button>
                    </form>
                  </div>
                ))
              )}

              <form
                onSubmit={handleCreateGroup}
                className={styles.groupCard}
                style={{ background: "#f8fafc" }}
              >
                <span className={styles.resultMeta} style={{ fontWeight: 600 }}>
                  Create New Group
                </span>
                <input
                  aria-label="New group name"
                  className={styles.input}
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Group name (e.g. Work Lunch)"
                />
                <div className={styles.row}>
                  <input
                    aria-label="Initial group members"
                    className={styles.input}
                    value={newGroupMembers}
                    onChange={(e) => setNewGroupMembers(e.target.value)}
                    placeholder="Members: priya.p, dad@demo.local"
                  />
                  <button
                    className={styles.btn}
                    type="submit"
                    disabled={creatingGroup}
                  >
                    {creatingGroup ? "..." : "Create"}
                  </button>
                </div>
              </form>
            </section>

            <section className={styles.section}>
              <span className={styles.sectionTitle}>Share My Preferences With</span>
              <div className={styles.checkRow}>
                {me.users
                  .filter((u) => u.id !== me.user?.id)
                  .map((u) => (
                    <label
                      key={u.id}
                      className={styles.checkLabel}
                      title={u.email}
                    >
                      <input
                        type="checkbox"
                        checked={me.myGrants.includes(u.id)}
                        onChange={(e) =>
                          void handleToggleShare(u.id, e.target.checked)
                        }
                      />
                      {u.name} (@{u.username})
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
