import { NextResponse } from "next/server";
import { z } from "zod";
import { readableNamespaces } from "@/lib/access";
import { runAgent } from "@/lib/agent";
import { requireUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { getMemory, nsUser } from "@/lib/memory";

const SearchBodySchema = z.object({
  text: z.string().trim().min(1, "Search request cannot be empty"),
  with: z.array(z.string()).optional().default([]),
  groupId: z.string().optional(),
});

export async function POST(req: Request) {
  try {
    const me = await requireUser();
    const body = SearchBodySchema.parse(await req.json());
    const memoryTargets = readableNamespaces(
      me,
      body.with,
      body.groupId || undefined,
    );

    const result = await runAgent({
      text: body.text,
      memoryTargets,
    });

    // Save conversational search turn asynchronously without instant dreaming
    void getMemory()
      .add(nsUser(me), body.text, { type: "chat" }, false)
      .catch((err) => console.warn("[memory] chat log failed:", err));

    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
