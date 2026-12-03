import Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface UserRow {
  id: string;
  name: string;
  username: string;
  email: string;
}

export interface GroupRow {
  id: string;
  name: string;
  createdBy: string | null;
  members: UserRow[];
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
      name TEXT NOT NULL,
      username TEXT,
      email TEXT
    );
    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_by TEXT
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

  const userCols = (
    db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!userCols.includes("username")) {
    db.exec("ALTER TABLE users ADD COLUMN username TEXT");
  }
  if (!userCols.includes("email")) {
    db.exec("ALTER TABLE users ADD COLUMN email TEXT");
  }

  const groupCols = (
    db.prepare("PRAGMA table_info(groups)").all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!groupCols.includes("created_by")) {
    db.exec("ALTER TABLE groups ADD COLUMN created_by TEXT");
  }

  const seed = db.transaction(() => {
    const upsertUser = db.prepare(`
      INSERT INTO users (id, name, username, email)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        username = COALESCE(users.username, excluded.username),
        email = COALESCE(users.email, excluded.email)
    `);
    upsertUser.run("tushar", "Tushar", "tushar", "tushar@demo.local");
    upsertUser.run("priya", "Priya", "priya.s", "priya.sharma@demo.local");
    upsertUser.run("priya_work", "Priya", "priya.p", "priya.patel@demo.local");
    upsertUser.run("dad", "Dad", "dad", "dad@demo.local");
    upsertUser.run("niko", "Niko", "niko", "niko@demo.local");
    upsertUser.run("alex", "Alex", "alex", "alex@demo.local");

    // Ensure seeded usernames/emails are always populated even on existing rows
    db.prepare(
      "UPDATE users SET username = 'priya.s', email = 'priya.sharma@demo.local' WHERE id = 'priya'",
    ).run();

    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email);
    `);

    db.prepare(
      `INSERT INTO groups (id, name, created_by) VALUES ('family', 'Family', 'tushar')
       ON CONFLICT(id) DO UPDATE SET created_by = COALESCE(groups.created_by, 'tushar')`,
    ).run();

    const insertMember = db.prepare(
      "INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)",
    );
    insertMember.run("family", "tushar");
    insertMember.run("family", "priya");
    insertMember.run("family", "dad");

    const existingWork = db
      .prepare("SELECT id FROM groups WHERE LOWER(name) = 'work lunch' LIMIT 1")
      .get() as { id: string } | undefined;
    const workLunchId = existingWork?.id ?? "work_lunch";
    if (!existingWork) {
      db.prepare(
        "INSERT OR IGNORE INTO groups (id, name, created_by) VALUES (?, 'Work Lunch', 'tushar')",
      ).run(workLunchId);
    }
    insertMember.run(workLunchId, "tushar");
    insertMember.run(workLunchId, "priya_work");
    insertMember.run(workLunchId, "niko");
    insertMember.run(workLunchId, "alex");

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
  const row = getDb()
    .prepare("SELECT id, name, username, email FROM users WHERE id = ?")
    .get(id) as UserRow | undefined;
  return row ?? null;
}

export function findUserByIdentifier(identifier: string): UserRow | null {
  const cleaned = identifier.trim().replace(/^@+/, "").toLowerCase();
  if (!cleaned) return null;
  const row = getDb()
    .prepare(
      `SELECT id, name, username, email
       FROM users
       WHERE LOWER(username) = ? OR LOWER(email) = ? OR LOWER(id) = ?
       LIMIT 1`,
    )
    .get(cleaned, cleaned, cleaned) as UserRow | undefined;
  return row ?? null;
}

export function listUsers(): UserRow[] {
  return getDb()
    .prepare("SELECT id, name, username, email FROM users ORDER BY name, username")
    .all() as UserRow[];
}

function getGroupMembers(groupId: string): UserRow[] {
  return getDb()
    .prepare(
      `SELECT u.id, u.name, u.username, u.email
       FROM group_members gm
       JOIN users u ON u.id = gm.user_id
       WHERE gm.group_id = ?
       ORDER BY u.name, u.username`,
    )
    .all(groupId) as UserRow[];
}

export function getGroup(groupId: string): GroupRow | null {
  const row = getDb()
    .prepare("SELECT id, name, created_by AS createdBy FROM groups WHERE id = ?")
    .get(groupId) as { id: string; name: string; createdBy: string | null } | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    createdBy: row.createdBy,
    members: getGroupMembers(row.id),
  };
}

export function listUserGroups(userId: string): GroupRow[] {
  const rows = getDb()
    .prepare(
      `SELECT g.id, g.name, g.created_by AS createdBy
       FROM groups g
       JOIN group_members gm ON gm.group_id = g.id
       WHERE gm.user_id = ?
       ORDER BY g.name, g.id`,
    )
    .all(userId) as Array<{ id: string; name: string; createdBy: string | null }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdBy: r.createdBy,
    members: getGroupMembers(r.id),
  }));
}

export function createGroup(
  creatorId: string,
  name: string,
  memberIds: string[],
): GroupRow {
  const cleanName = name.trim();
  const slug =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24) || "group";
  const suffix = crypto.randomBytes(2).toString("hex");
  const id = `grp_${slug}_${suffix}`;

  const db = getDb();
  const tx = db.transaction(() => {
    db.prepare("INSERT INTO groups (id, name, created_by) VALUES (?, ?, ?)").run(
      id,
      cleanName,
      creatorId,
    );
    const ins = db.prepare(
      "INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)",
    );
    ins.run(id, creatorId);
    for (const m of memberIds) {
      if (m) ins.run(id, m);
    }
  });
  tx();

  return getGroup(id)!;
}

export function addGroupMember(groupId: string, userId: string): GroupRow | null {
  const existing = getGroup(groupId);
  if (!existing) return null;
  getDb()
    .prepare("INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)")
    .run(groupId, userId);
  return getGroup(groupId);
}

export function removeGroupMember(groupId: string, userId: string): GroupRow | null {
  const existing = getGroup(groupId);
  if (!existing) return null;
  getDb()
    .prepare("DELETE FROM group_members WHERE group_id = ? AND user_id = ?")
    .run(groupId, userId);
  return getGroup(groupId);
}

export function listSharedWithMe(granteeId: string): UserRow[] {
  return getDb()
    .prepare(
      `SELECT u.id, u.name, u.username, u.email
       FROM share_grants sg
       JOIN users u ON u.id = sg.owner_id
       WHERE sg.grantee_id = ?
       ORDER BY u.name, u.username`,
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
