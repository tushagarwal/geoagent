import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { isGroupMember, listUserGroups } from "@/lib/db";
import { jsonError } from "@/lib/http";
import { getMemory, nsGroup, nsUser } from "@/lib/memory";

const PrefBodySchema = z.object({
  text: z.string().trim().min(1, "Preference text cannot be empty"),
  scope: z.string().default("me"),
});

export async function GET() {
  try {
    const me = await requireUser();
    const memory = getMemory();
    const groups = listUserGroups(me);

    const [mine, groupFacts] = await Promise.all([
      memory.profile(nsUser(me)).catch(() => []),
      Promise.all(
        groups.map(async (g) => ({
          id: g.id,
          name: g.name,
          facts: await memory.profile(nsGroup(g.id)).catch(() => []),
        })),
      ),
    ]);

    return NextResponse.json({
      kind: memory.kind,
      mine,
      groups: groupFacts,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const me = await requireUser();
    const body = PrefBodySchema.parse(await req.json());
    const memory = getMemory();

    let ns: string;
    if (body.scope === "me") {
      ns = nsUser(me);
    } else if (body.scope.startsWith("group:")) {
      const groupId = body.scope.slice("group:".length);
      if (!isGroupMember(groupId, me)) {
        throw new HttpError(
          403,
          `Access denied: ${me} is not a member of group "${groupId}".`,
        );
      }
      ns = nsGroup(groupId);
    } else {
      throw new HttpError(400, `Invalid preference scope: ${body.scope}`);
    }

    await memory.add(ns, body.text, { type: "preference", scope: body.scope }, true);
    const facts = await memory.profile(ns).catch(() => []);

    return NextResponse.json({ ok: true, scope: body.scope, facts });
  } catch (err) {
    return jsonError(err);
  }
}
