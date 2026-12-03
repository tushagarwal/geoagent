import { NextResponse } from "next/server";
import { z } from "zod";
import { readableNamespaces, resolvePartyFromPrompt } from "@/lib/access";
import { runAgent } from "@/lib/agent";
import { requireUser } from "@/lib/auth";
import { getUser } from "@/lib/db";
import { jsonError } from "@/lib/http";
import { getMemory, nsGroup, nsUser } from "@/lib/memory";

const SearchBodySchema = z.object({
  text: z.string().trim().min(1, "Search request cannot be empty"),
  with: z.array(z.string()).optional().default([]),
  groupId: z.string().optional(),
  groupIds: z.array(z.string()).optional().default([]),
  mode: z.enum(["pipeline", "mcp"]).optional().default("pipeline"),
});

export async function POST(req: Request) {
  try {
    const me = await requireUser();
    const meUser = getUser(me);
    const body = SearchBodySchema.parse(await req.json());

    const resolved = resolvePartyFromPrompt(me, body.text);
    const combinedWith = Array.from(
      new Set([...(body.with ?? []), ...resolved.withIds].filter(Boolean)),
    );
    const combinedGroups = Array.from(
      new Set([
        ...(body.groupId ? [body.groupId] : []),
        ...(body.groupIds ?? []),
        ...resolved.groupIds,
      ].filter(Boolean)),
    );

    const memoryTargets = readableNamespaces(me, combinedWith, combinedGroups);

    const result = await runAgent({
      text: body.text,
      memoryTargets,
      extraWarnings: resolved.partyWarnings,
      mode: body.mode,
      userId: me,
    });

    const memory = getMemory();
    const learned = result.learnedPreferences ?? [];
    if (result.agentMode !== "mcp" && learned.length > 0) {
      await Promise.all(
        learned.map((pref) => {
          const toGroup = pref.scope === "group" && combinedGroups.length === 1;
          const targetNs = toGroup ? nsGroup(combinedGroups[0]) : nsUser(me);
          const authorTag = meUser ? `${meUser.name} (@${meUser.username})` : me;
          const content = toGroup
            ? `[${authorTag}] ${pref.statement}`
            : pref.statement;

          const metadata: Record<string, string> = {
            type: "preference",
            source: "inferred_from_search",
            severity: pref.severity ?? "preference",
            authorId: me,
            authorUsername: meUser?.username ?? me,
          };
          if (pref.category) metadata.category = pref.category;
          if (pref.cuisine) metadata.cuisine = pref.cuisine;

          return memory
            .add(targetNs, content, metadata, true, { taskType: "memory" })
            .catch((err) =>
              console.warn("[memory] failed to save extracted preference:", err),
            );
        }),
      );
    }

    // Index raw search turn as superrag (searchable audit log, no duplicate memory extraction)
    void memory
      .add(
        nsUser(me),
        body.text,
        { type: "chat", source: "search_prompt" },
        false,
        { taskType: "superrag" },
      )
      .catch((err) => console.warn("[memory] chat log failed:", err));

    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
