import * as SQLite from "expo-sqlite";
import type { HostConfig, KnownHostEntry, SnippetItem } from "@/types/ssh";

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync("shellmate.db").then(async (db) => {
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS hosts (
          id TEXT PRIMARY KEY,
          label TEXT NOT NULL,
          host TEXT NOT NULL,
          port INTEGER NOT NULL DEFAULT 22,
          username TEXT NOT NULL,
          auth_method TEXT NOT NULL,
          group_name TEXT NOT NULL DEFAULT 'General',
          tags_json TEXT NOT NULL DEFAULT '[]',
          color TEXT NOT NULL DEFAULT '#7C3AED',
          jump_host_id TEXT,
          keep_alive_ms INTEGER NOT NULL DEFAULT 15000,
          auto_reconnect INTEGER NOT NULL DEFAULT 1,
          port_forwards_json TEXT NOT NULL DEFAULT '[]',
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS known_hosts (
          host_key TEXT PRIMARY KEY,
          fingerprint TEXT NOT NULL,
          key_type TEXT NOT NULL,
          trusted_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS snippets (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          command TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'General'
        );
        CREATE TABLE IF NOT EXISTS command_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          host_id TEXT NOT NULL,
          command TEXT NOT NULL,
          executed_at INTEGER NOT NULL
        );
      `);
      return db;
    });
  }
  return dbPromise;
}

export async function listHosts(): Promise<HostConfig[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>("SELECT * FROM hosts ORDER BY group_name ASC, label ASC");
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    host: r.host,
    port: r.port,
    username: r.username,
    authMethod: r.auth_method,
    groupName: r.group_name,
    tags: JSON.parse(r.tags_json || "[]"),
    color: r.color,
    jumpHostId: r.jump_host_id,
    keepAliveMs: r.keep_alive_ms,
    autoReconnect: Boolean(r.auto_reconnect),
    portForwards: JSON.parse(r.port_forwards_json || "[]"),
    createdAt: r.created_at,
  }));
}

export async function upsertHost(h: HostConfig): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO hosts
     (id, label, host, port, username, auth_method, group_name, tags_json, color, jump_host_id, keep_alive_ms, auto_reconnect, port_forwards_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      h.id,
      h.label,
      h.host,
      h.port,
      h.username,
      h.authMethod,
      h.groupName,
      JSON.stringify(h.tags),
      h.color,
      h.jumpHostId ?? null,
      h.keepAliveMs,
      h.autoReconnect ? 1 : 0,
      JSON.stringify(h.portForwards),
      h.createdAt,
    ]
  );
}

export async function deleteHost(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM hosts WHERE id = ?", [id]);
}

export async function getKnownHost(host: string, port: number): Promise<KnownHostEntry | null> {
  const db = await getDb();
  const r = await db.getFirstAsync<any>("SELECT * FROM known_hosts WHERE host_key = ?", [`${host}:${port}`]);
  if (!r) return null;
  return { hostKey: r.host_key, fingerprint: r.fingerprint, keyType: r.key_type, trustedAt: r.trusted_at };
}

export async function saveKnownHost(entry: KnownHostEntry): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    "INSERT OR REPLACE INTO known_hosts (host_key, fingerprint, key_type, trusted_at) VALUES (?, ?, ?, ?)",
    [entry.hostKey, entry.fingerprint, entry.keyType, entry.trustedAt]
  );
}

export async function listSnippets(): Promise<SnippetItem[]> {
  const db = await getDb();
  return db.getAllAsync<SnippetItem>("SELECT * FROM snippets ORDER BY category ASC, title ASC");
}

export async function saveSnippet(s: SnippetItem): Promise<void> {
  const db = await getDb();
  await db.runAsync("INSERT OR REPLACE INTO snippets (id, title, command, category) VALUES (?, ?, ?, ?)", [
    s.id,
    s.title,
    s.command,
    s.category,
  ]);
}

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  await db.execAsync("CREATE TABLE IF NOT EXISTS kv_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);");
  const row = await db.getFirstAsync<{ v: string }>("SELECT v FROM kv_settings WHERE k = ?", [key]);
  return row ? row.v : null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.execAsync("CREATE TABLE IF NOT EXISTS kv_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);");
  await db.runAsync("INSERT OR REPLACE INTO kv_settings (k, v) VALUES (?, ?)", [key, value]);
}

export async function clearCommandHistory(): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM kv_settings WHERE k LIKE 'cmd_hist_%'");
}

const SENSITIVE_CMD_RE = /(password|passwd|secret|token|api[_-]?key|bearer|authorization:|export\s+[A-Z0-9_]*(KEY|TOKEN|PASS|SECRET)=)/i;

export async function getHostCommandHistory(hostId: string): Promise<string[]> {
  const raw = await getSetting(`cmd_hist_${hostId}`);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function appendHostCommandHistory(hostId: string, cmd: string): Promise<string[]> {
  const clean = cmd.trim();
  if (clean.length < 2 || SENSITIVE_CMD_RE.test(clean)) {
    return getHostCommandHistory(hostId);
  }
  const prev = await getHostCommandHistory(hostId);
  const next = [clean, ...prev.filter((x) => x !== clean)].slice(0, 40);
  await setSetting(`cmd_hist_${hostId}`, JSON.stringify(next));
  return next;
}

export interface HostMeta {
  favorite?: boolean;
  lastConnectedAt?: number;
  startupSnippetId?: string | null;
}

export async function getHostMetaMap(): Promise<Record<string, HostMeta>> {
  const raw = await getSetting("host_meta_v1");
  if (!raw) return {};
  try {
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

export async function updateHostMeta(hostId: string, patch: Partial<HostMeta>): Promise<Record<string, HostMeta>> {
  const map = await getHostMetaMap();
  const next = { ...map, [hostId]: { ...(map[hostId] || {}), ...patch } };
  await setSetting("host_meta_v1", JSON.stringify(next));
  return next;
}
