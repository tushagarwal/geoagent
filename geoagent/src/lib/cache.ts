import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function cacheDir(): string {
  return path.join(process.cwd(), ".cache");
}

function keyPath(key: string): string {
  const hash = crypto.createHash("sha1").update(key).digest("hex");
  return path.join(cacheDir(), `${hash}.json`);
}

export function getCached<T>(key: string): T | null {
  try {
    const file = keyPath(key);
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function setCached<T>(key: string, value: T): void {
  try {
    const dir = cacheDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(keyPath(key), JSON.stringify(value), "utf8");
  } catch {
    // Cache write failures are non-fatal
  }
}
