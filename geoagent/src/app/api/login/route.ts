import { NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, signSession } from "@/lib/auth";
import { getUser } from "@/lib/db";
import { jsonError } from "@/lib/http";

const LoginSchema = z.object({
  userId: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    const body = LoginSchema.parse(await req.json());
    const user = getUser(body.userId);
    if (!user) {
      return NextResponse.json({ error: `Unknown user: ${body.userId}` }, { status: 404 });
    }

    const res = NextResponse.json({ user });
    res.cookies.set(SESSION_COOKIE, signSession(user.id), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  } catch (err) {
    return jsonError(err);
  }
}
