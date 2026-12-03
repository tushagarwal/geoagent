import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import {
  addGroupMember,
  findUserByIdentifier,
  getGroup,
  isGroupMember,
  removeGroupMember,
} from "@/lib/db";
import { jsonError } from "@/lib/http";
import { getMemory, nsGroup } from "@/lib/memory";

const AddMemberSchema = z.object({
  identifier: z.string().trim().min(1, "Enter a username or email"),
});

const RemoveMemberSchema = z.object({
  userId: z.string().trim().min(1),
});

function assertGroupAccess(groupId: string, me: string) {
  const group = getGroup(groupId);
  if (!group) {
    throw new HttpError(404, `Group not found: ${groupId}`);
  }
  if (!isGroupMember(groupId, me)) {
    throw new HttpError(
      403,
      "Access denied: you are not a member of this group.",
    );
  }
  return group;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requireUser();
    const { id: groupId } = await context.params;
    assertGroupAccess(groupId, me);

    const body = AddMemberSchema.parse(await req.json());
    const target = findUserByIdentifier(body.identifier);
    if (!target) {
      return NextResponse.json(
        { error: `User not found: ${body.identifier}` },
        { status: 404 },
      );
    }

    const updated = addGroupMember(groupId, target.id);
    return NextResponse.json({ group: updated });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requireUser();
    const { id: groupId } = await context.params;
    assertGroupAccess(groupId, me);

    const body = RemoveMemberSchema.parse(await req.json());
    const updated = removeGroupMember(groupId, body.userId);
    await getMemory()
      .deleteByAuthor(nsGroup(groupId), body.userId)
      .catch((err) =>
        console.warn(`[groups] failed to clean up preferences for ${body.userId}:`, err),
      );
    return NextResponse.json({ group: updated });
  } catch (err) {
    return jsonError(err);
  }
}
