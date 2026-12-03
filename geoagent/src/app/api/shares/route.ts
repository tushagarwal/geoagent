import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { findUserByIdentifier, getUser, listMyGrants, setGrant } from "@/lib/db";
import { jsonError } from "@/lib/http";

const ShareSchema = z
  .object({
    granteeId: z.string().min(1).optional(),
    identifier: z.string().min(1).optional(),
    on: z.boolean(),
  })
  .refine((d) => Boolean(d.granteeId || d.identifier), {
    message: "Provide granteeId or identifier",
  });

export async function POST(req: Request) {
  try {
    const me = await requireUser();
    const body = ShareSchema.parse(await req.json());
    const target = body.granteeId
      ? getUser(body.granteeId)
      : findUserByIdentifier(body.identifier ?? "");

    if (!target) {
      return NextResponse.json(
        { error: `Unknown user: ${body.granteeId ?? body.identifier}` },
        { status: 404 },
      );
    }

    setGrant(me, target.id, body.on);
    return NextResponse.json({ myGrants: listMyGrants(me) });
  } catch (err) {
    return jsonError(err);
  }
}
