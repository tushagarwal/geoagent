import { loadEnvLocal } from "./env";
import { getMemory, nsGroup, nsUser } from "../src/lib/memory";

async function main() {
  loadEnvLocal();
  const memory = getMemory();

  const seeds = [
    {
      label: "user:tushar",
      ns: nsUser("tushar"),
      content: "Tushar loves spicy food, prefers thin-crust pizza, likes gelato.",
    },
    {
      label: "user:priya",
      ns: nsUser("priya"),
      content: "Priya (@priya.s) is vegetarian and dislikes very loud places.",
    },
    {
      label: "user:priya_work",
      ns: nsUser("priya_work"),
      content:
        "Priya (@priya.p) loves Japanese ramen and matcha desserts; gluten-free preferred.",
    },
    {
      label: "user:dad",
      ns: nsUser("dad"),
      content: "Dad prefers casual dining with easy seating and loves espresso or pastries.",
    },
    {
      label: "group:family",
      ns: nsGroup("family"),
      content: "Family group rule: we avoid peanuts; kids love ice cream.",
    },
  ];

  for (const s of seeds) {
    console.log(`Seeding ${s.label} (${s.ns})...`);
    await memory.add(s.ns, s.content, { type: "preference", source: "seed" }, true);
  }

  console.log("Seed complete.");
}

main().catch((err) => {
  console.error("Seed error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
