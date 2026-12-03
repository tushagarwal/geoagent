import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getUser } from "./db";

export const SESSION_COOKIE = "session";

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function secret(): string {
  return process.env.SESSION_SECRET || "dev-secret-change-me";
}

function hmac(userId: string): string {
  return crypto.createHmac("sha256", secret()).update(userId).digest("hex");
}

export function signSession(userId: string): string {
  return `${userId}.${hmac(userId)}`;
}

export function verifySession(token: string | undefined): string | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const userId = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = hmac(userId);

  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;

  return getUser(userId) ? userId : null;
}

export async function getUserId(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  return verifySession(token);
}

export async function requireUser(): Promise<string> {
  const userId = await getUserId();
  if (!userId) {
    throw new HttpError(401, "Authentication required. Please select a user to log in.");
  }
  return userId;
}
