import { loadEnvLocal } from "./env";
import { getMemory, nsGroup, nsUser } from "../src/lib/memory";

interface SeedItem {
  label: string;
  ns: string;
  id: string;
  date?: string;
  severity: string;
  category: string;
  cuisine?: string;
  content: string;
}

async function main() {
  loadEnvLocal();
  const reset = process.argv.includes("--reset");
  const memory = getMemory();

  const seeds: SeedItem[] = [
    // Tushar: demonstrates temporal `updates` (avoided spicy -> now loves spicy) + `extends` + visit episode
    {
      label: "user:tushar (old spice)",
      ns: nsUser("tushar"),
      id: "seed_tushar_spice_old",
      date: "2026-06-01T12:00:00.000Z",
      severity: "dislike",
      category: "cuisine",
      content: "Tushar used to avoid spicy food and always ordered mild dishes.",
    },
    {
      label: "user:tushar (updated spice)",
      ns: nsUser("tushar"),
      id: "seed_tushar_spice_new",
      date: "2026-11-15T12:00:00.000Z",
      severity: "preference",
      category: "cuisine",
      cuisine: "thai",
      content:
        "Tushar recently developed a huge love for spicy Sichuan and Thai food and no longer avoids spicy dishes.",
    },
    {
      label: "user:tushar (italian)",
      ns: nsUser("tushar"),
      id: "seed_tushar_italian",
      date: "2026-11-20T12:00:00.000Z",
      severity: "preference",
      category: "cuisine",
      cuisine: "italian",
      content:
        "Tushar loves Italian food, especially Neapolitan thin-crust pizza and pistachio gelato after dinner.",
    },
    {
      label: "user:tushar (visit)",
      ns: nsUser("tushar"),
      id: "seed_tushar_visit",
      date: "2026-11-28T20:00:00.000Z",
      severity: "preference",
      category: "visit",
      cuisine: "italian",
      content:
        "Tushar had a great dinner at Perbacco in the SF Financial District and loved the handmade pasta.",
    },

    // Priya (@priya.s): strict vegetarian + quiet ambiance + sorbet/dark chocolate
    {
      label: "user:priya (diet)",
      ns: nsUser("priya"),
      id: "seed_priya_diet",
      date: "2026-11-01T12:00:00.000Z",
      severity: "diet",
      category: "diet",
      content:
        "Priya (@priya.s) is strictly vegetarian (no meat, fish, or gelatin) and dislikes very loud or crowded restaurants.",
    },
    {
      label: "user:priya (vibe)",
      ns: nsUser("priya"),
      id: "seed_priya_vibe",
      date: "2026-11-18T12:00:00.000Z",
      severity: "preference",
      category: "ambiance",
      content:
        "Priya (@priya.s) loves cozy neighborhood spots with outdoor patios and fruit sorbet or dark chocolate desserts.",
    },

    // Priya (@priya.p): coworker with same display name, totally different food profile
    {
      label: "user:priya_work (food)",
      ns: nsUser("priya_work"),
      id: "seed_priya_p_food",
      date: "2026-11-10T12:00:00.000Z",
      severity: "diet",
      category: "diet",
      cuisine: "japanese",
      content:
        "Priya (@priya.p) loves Japanese ramen, izakaya, and matcha desserts; prefers gluten-free options when available.",
    },
    {
      label: "user:priya_work (lunch)",
      ns: nsUser("priya_work"),
      id: "seed_priya_p_lunch",
      date: "2026-11-22T12:00:00.000Z",
      severity: "preference",
      category: "seating",
      content:
        "Priya (@priya.p) works near Montgomery BART and prefers quick weekday lunches under 45 minutes.",
    },

    // Dad: seating/accessibility + espresso/tiramisu
    {
      label: "user:dad (seating)",
      ns: nsUser("dad"),
      id: "seed_dad_seating",
      date: "2026-11-05T12:00:00.000Z",
      severity: "preference",
      category: "seating",
      content:
        "Dad prefers casual sit-down dining with comfortable seating and easy parking; dislikes standing-only counters.",
    },
    {
      label: "user:dad (dessert)",
      ns: nsUser("dad"),
      id: "seed_dad_dessert",
      date: "2026-11-19T12:00:00.000Z",
      severity: "preference",
      category: "dessert",
      cuisine: "italian",
      content:
        "Dad loves classic espresso, tiramisu, and Italian bakeries, and prefers low-sodium options.",
    },

    // Niko & Alex (Work Lunch teammates)
    {
      label: "user:niko (food)",
      ns: nsUser("niko"),
      id: "seed_niko_food",
      date: "2026-11-21T12:00:00.000Z",
      severity: "preference",
      category: "cuisine",
      cuisine: "japanese",
      content:
        "Niko loves spicy ramen, poke bowls, and boba tea; prefers casual spots near downtown SF.",
    },
    {
      label: "user:alex (diet)",
      ns: nsUser("alex"),
      id: "seed_alex_diet",
      date: "2026-11-23T12:00:00.000Z",
      severity: "allergy",
      category: "allergy",
      content:
        "Alex has a strict shellfish allergy and loves Mediterranean, tacos, and specialty coffee.",
    },

    // Family group: safety rule (peanut allergy) + dessert tradition
    {
      label: "group:family (allergy)",
      ns: nsGroup("family"),
      id: "seed_family_allergy",
      date: "2026-11-02T12:00:00.000Z",
      severity: "allergy",
      category: "allergy",
      content:
        "[Tushar (@tushar)] Family safety rule (allergy): strict peanut allergy — avoid peanut oil and verify peanut-free kitchens.",
    },
    {
      label: "group:family (dessert)",
      ns: nsGroup("family"),
      id: "seed_family_dessert",
      date: "2026-11-12T12:00:00.000Z",
      severity: "preference",
      category: "dessert",
      content:
        "[Dad (@dad)] Family weekend tradition: kids love ice cream or gelato within a short walk after dinner.",
    },
  ];

  if (reset) {
    const namespaces = Array.from(new Set(seeds.map((s) => s.ns)));
    for (const ns of namespaces) {
      console.log(`Resetting namespace ${ns}...`);
      await memory.resetNamespace(ns);
    }
  }

  for (const s of seeds) {
    if (!reset && (await memory.hasDocument(s.ns, s.id))) {
      console.log(`Skipping existing ${s.label} (${s.ns}, id=${s.id})`);
      continue;
    }
    console.log(`Seeding ${s.label} (${s.ns}, id=${s.id})...`);
    await memory.add(
      s.ns,
      s.content,
      {
        type: "preference",
        source: "seed",
        severity: s.severity,
        category: s.category,
        ...(s.cuisine ? { cuisine: s.cuisine } : {}),
      },
      true,
      { id: s.id, date: s.date, taskType: "memory" },
    );
  }

  console.log("Seed complete.");
}

main().catch((err) => {
  console.error("Seed error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
