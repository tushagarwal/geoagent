import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export interface UserRow {
  id: string;
  name: string;
}

export interface GroupRow {
  id: string;
  name: string;
}

let dbInstance: Database.Database | null = null;

function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  const dataDir = path.join(process.cwd(), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, "app.db");

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS group_members (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS share_grants (
      owner_id TEXT NOT NULL,
      grantee_id TEXT NOT NULL,
      PRIMARY KEY (owner_id, grantee_id)
    );
  `);

  const seed = db.transaction(() => {
    const insertUser = db.prepare("INSERT OR IGNORE INTO users (id, name) VALUES (?, ?)");
    insertUser.run("tushar", "Tushar");
    insertUser.run("priya", "Priya");
    insertUser.run("dad", "Dad");

    db.prepare("INSERT OR IGNORE INTO groups (id, name) VALUES (?, ?)").run("family", "Family");

    const insertMember = db.prepare(
      "INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)",
    );
    insertMember.run("family", "tushar");
    insertMember.run("family", "priya");
    insertMember.run("family", "dad");

    const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM share_grants").get() as {
      cnt: number;
    };
    if (countRow.cnt === 0) {
      const insertGrant = db.prepare(
        "INSERT OR IGNORE INTO share_grants (owner_id, grantee_id) VALUES (?, ?)",
      );
      insertGrant.run("priya", "tushar");
      insertGrant.run("dad", "tushar");
    }
  });
  seed();

  dbInstance = db;
  return db;
}

export function getUser(id: string): UserRow | null {
  const row = getDb().prepare("SELECT id, name FROM users WHERE id = ?").get(id) as
    | UserRow
    | undefined;
  return row ?? null;
}

export function listUsers(): UserRow[] {
  return getDb().prepare("SELECT id, name FROM users ORDER BY id").all() as UserRow[];
}

export function listUserGroups(userId: string): GroupRow[] {
  return getDb()
    .prepare(
      `SELECT g.id, g.name
       FROM groups g
       JOIN group_members gm ON gm.group_id = g.id
       WHERE gm.user_id = ?
       ORDER BY g.id`,
    )
    .all(userId) as GroupRow[];
}

export function listSharedWithMe(granteeId: string): UserRow[] {
  return getDb()
    .prepare(
      `SELECT u.id, u.name
       FROM share_grants sg
       JOIN users u ON u.id = sg.owner_id
       WHERE sg.grantee_id = ?
       ORDER BY u.id`,
    )
    .all(granteeId) as UserRow[];
}

export function listMyGrants(ownerId: string): string[] {
  const rows = getDb()
    .prepare("SELECT grantee_id FROM share_grants WHERE owner_id = ? ORDER BY grantee_id")
    .all(ownerId) as Array<{ grantee_id: string }>;
  return rows.map((r) => r.grantee_id);
}

export function hasGrant(ownerId: string, granteeId: string): boolean {
  const row = getDb()
    .prepare("SELECT 1 FROM share_grants WHERE owner_id = ? AND grantee_id = ?")
    .get(ownerId, granteeId);
  return Boolean(row);
}

export function setGrant(ownerId: string, granteeId: string, on: boolean): void {
  if (ownerId === granteeId) return;
  if (on) {
    getDb()
      .prepare("INSERT OR IGNORE INTO share_grants (owner_id, grantee_id) VALUES (?, ?)")
      .run(ownerId, granteeId);
  } else {
    getDb()
      .prepare("DELETE FROM share_grants WHERE owner_id = ? AND grantee_id = ?")
      .run(ownerId, granteeId);
  }
}

export function isGroupMember(groupId: string, userId: string): boolean {
  const row = getDb()
    .prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?")
    .get(groupId, userId);
  return Boolean(row);
}
