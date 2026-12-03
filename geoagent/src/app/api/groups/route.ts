import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createGroup, findUserByIdentifier, listUserGroups } from "@/lib/db";
import { jsonError } from "@/lib/http";

const CreateGroupSchema = z.object({
  name: z.string().trim().min(1, "Group name cannot be empty").max(60),
  members: z.array(z.string()).optional().default([]),
});

export async function GET() {
  try {
    const me = await requireUser();
    return NextResponse.json({ groups: listUserGroups(me) });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const me = await requireUser();
    const body = CreateGroupSchema.parse(await req.json());

    const resolvedIds: string[] = [];
    for (const raw of body.members) {
      const token = raw.trim();
      if (!token) continue;
      const user = findUserByIdentifier(token);
      if (!user) {
        return NextResponse.json(
          { error: `User not found: ${token}` },
          { status: 404 },
        );
      }
      resolvedIds.push(user.id);
    }

    const group = createGroup(me, body.name, resolvedIds);
    return NextResponse.json({ group }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
