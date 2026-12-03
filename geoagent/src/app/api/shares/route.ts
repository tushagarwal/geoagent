import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { getUser, listMyGrants, setGrant } from "@/lib/db";
import { jsonError } from "@/lib/http";

const ShareSchema = z.object({
  granteeId: z.string().min(1),
  on: z.boolean(),
});

export async function POST(req: Request) {
  try {
    const me = await requireUser();
    const body = ShareSchema.parse(await req.json());
    if (!getUser(body.granteeId)) {
      return NextResponse.json(
        { error: `Unknown user: ${body.granteeId}` },
        { status: 404 },
      );
    }

    setGrant(me, body.granteeId, body.on);
    return NextResponse.json({ myGrants: listMyGrants(me) });
  } catch (err) {
    return jsonError(err);
  }
}
