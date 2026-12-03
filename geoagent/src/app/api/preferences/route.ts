import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { getUser, isGroupMember, listUserGroups } from "@/lib/db";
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

    const [mine, groupItems] = await Promise.all([
      memory.listPreferences(nsUser(me)).catch(() => []),
      Promise.all(
        groups.map(async (g) => {
          const memberIds = new Set(g.members.map((m) => m.id));
          const raw = await memory.listPreferences(nsGroup(g.id)).catch(() => []);
          const items = raw.filter(
            (item) => !item.authorId || memberIds.has(item.authorId),
          );
          return {
            id: g.id,
            name: g.name,
            items,
          };
        }),
      ),
    ]);

    return NextResponse.json({
      kind: memory.kind,
      mine,
      groups: groupItems,
    });
  } catch (err) {
    return jsonError(err);
  }
}

function inferMetaFromText(text: string): {
  severity: string;
  category: string;
} {
  const lower = text.toLowerCase();
  if (/(allergy|allergic|peanut|nut-free|epipen|anaphylaxis)/.test(lower)) {
    return { severity: "allergy", category: "allergy" };
  }
  if (/(vegetarian|vegan|halal|kosher|gluten|dairy|celiac|shellfish)/.test(lower)) {
    return { severity: "diet", category: "diet" };
  }
  if (/(hate|dislike|avoid|no )/.test(lower)) {
    return {
      severity: "dislike",
      category: /(loud|noisy|crowded|quiet)/.test(lower) ? "ambiance" : "cuisine",
    };
  }
  if (/(gelato|ice cream|sorbet|dessert|tiramisu|matcha|bakery)/.test(lower)) {
    return { severity: "preference", category: "dessert" };
  }
  return { severity: "preference", category: "cuisine" };
}

export async function POST(req: Request) {
  try {
    const me = await requireUser();
    const meUser = getUser(me);
    const body = PrefBodySchema.parse(await req.json());
    const memory = getMemory();

    let ns: string;
    let content = body.text;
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
      const authorTag = meUser ? `${meUser.name} (@${meUser.username})` : me;
      if (!content.includes(`@${meUser?.username ?? me}`)) {
        content = `[${authorTag}] ${content}`;
      }
    } else {
      throw new HttpError(400, `Invalid preference scope: ${body.scope}`);
    }

    const inferred = inferMetaFromText(body.text);
    await memory.add(
      ns,
      content,
      {
        type: "preference",
        scope: body.scope,
        severity: inferred.severity,
        category: inferred.category,
        authorId: me,
        authorUsername: meUser?.username ?? me,
      },
      true,
      { taskType: "memory" },
    );
    const items = await memory.listPreferences(ns).catch(() => []);

    return NextResponse.json({ ok: true, scope: body.scope, items });
  } catch (err) {
    return jsonError(err);
  }
}
