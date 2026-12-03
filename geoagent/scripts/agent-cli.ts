import { runAgent, type MemoryTarget } from "../src/lib/agent";
import { nsGroup, nsUser } from "../src/lib/memory";
import type { SearchSpec } from "../src/lib/types";
import { loadEnvLocal } from "./env";

interface CliArgs {
  user?: string;
  withIds: string[];
  group?: string;
  spec?: SearchSpec;
  text: string;
}

function parseArgs(argv: string[]): CliArgs {
  const withIds: string[] = [];
  let user: string | undefined;
  let group: string | undefined;
  let spec: SearchSpec | undefined;
  const textParts: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--user" && argv[i + 1]) {
      user = argv[++i];
    } else if (arg === "--with" && argv[i + 1]) {
      withIds.push(argv[++i]);
    } else if (arg === "--group" && argv[i + 1]) {
      group = argv[++i];
    } else if (arg === "--spec" && argv[i + 1]) {
      spec = JSON.parse(argv[++i]) as SearchSpec;
    } else {
      textParts.push(arg);
    }
  }

  return {
    user,
    withIds,
    group,
    spec,
    text: textParts.join(" ").trim(),
  };
}

async function main() {
  loadEnvLocal();
  const args = parseArgs(process.argv.slice(2));
  if (!args.text && !args.spec) {
    console.error(
      'Usage: npm run agent -- [--user id] [--with id] [--group id] [--spec \'{"anchor":...}\'] "your request"',
    );
    process.exit(1);
  }

  const memoryTargets: MemoryTarget[] = [];
  if (args.user) {
    memoryTargets.push({ label: `User (${args.user})`, ns: nsUser(args.user) });
  }
  for (const friend of args.withIds) {
    memoryTargets.push({ label: `Friend (${friend})`, ns: nsUser(friend) });
  }
  if (args.group) {
    memoryTargets.push({ label: `Group (${args.group})`, ns: nsGroup(args.group) });
  }

  const out = await runAgent({
    text: args.text || "restaurant search",
    spec: args.spec,
    memoryTargets,
  });

  console.log("=== Spec ===");
  console.log(JSON.stringify(out.spec, null, 2));
  console.log("\n=== Anchor ===");
  console.log(`${out.anchor.label} (${out.anchor.lat.toFixed(5)}, ${out.anchor.lon.toFixed(5)})`);

  if (out.memoryUsed.length > 0) {
    console.log("\n=== Memory Loaded ===");
    for (const m of out.memoryUsed) {
      console.log(`- ${m.label}: ${m.facts.join(" | ") || "(none)"}`);
    }
  }

  console.log(`\n=== Results (${out.results.length}) ===`);
  out.results.forEach((r, idx) => {
    const dessertStr = r.nearestDessert
      ? ` | dessert: ${r.nearestDessert.name} (${r.nearestDessert.distance_m}m)`
      : "";
    console.log(
      `${idx + 1}. ${r.place.name} [${r.place.cuisine || r.place.tags.amenity || "food"}] — ${r.place.distance_m}m${dessertStr}`,
    );
    console.log(`   reasons: ${r.reasons.join("; ")}`);
  });

  console.log("\n=== Summary ===");
  console.log(out.structuredExplanation?.summary ?? out.explanation);
  if (out.structuredExplanation?.highlights.length) {
    console.log("\n=== Highlights ===");
    for (const h of out.structuredExplanation.highlights) console.log(`- ${h}`);
  }
  if (out.structuredExplanation?.appliedPreferences.length) {
    console.log("\n=== Applied Preferences ===");
    for (const p of out.structuredExplanation.appliedPreferences) {
      console.log(`- ${p}`);
    }
  }
  if (out.structuredExplanation?.warnings.length) {
    console.log("\n=== Heads-Up / Unverified ===");
    for (const w of out.structuredExplanation.warnings) console.log(`! ${w}`);
  }
}

main().catch((err) => {
  console.error("Agent error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
