import { getDb } from "./database";
import type { AgentProvider, AgentSessionContext, AgentStep } from "./agentService";

export interface SavedAgentSession {
  id: string;
  hostLabel: string;
  workspaceDir: string;
  provider: AgentProvider;
  model: string;
  title: string;
  steps: AgentStep[];
  context: AgentSessionContext;
  snapshotTag: string | null;
  updatedAt: number;
}

let tableReady = false;

async function ensureAgentTable() {
  const db = await getDb();
  if (!tableReady) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS agent_sessions (
        id TEXT PRIMARY KEY,
        host_label TEXT NOT NULL,
        workspace_dir TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        title TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        context_json TEXT NOT NULL,
        snapshot_tag TEXT,
        updated_at INTEGER NOT NULL
      );
    `);
    tableReady = true;
  }
  return db;
}

export async function saveAgentSession(session: SavedAgentSession): Promise<void> {
  const db = await ensureAgentTable();
  const cappedSteps = session.steps.slice(-60);
  await db.runAsync(
    `INSERT OR REPLACE INTO agent_sessions
     (id, host_label, workspace_dir, provider, model, title, steps_json, context_json, snapshot_tag, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      session.id,
      session.hostLabel,
      session.workspaceDir,
      session.provider,
      session.model,
      session.title.slice(0, 120),
      JSON.stringify(cappedSteps),
      JSON.stringify(session.context),
      session.snapshotTag ?? null,
      session.updatedAt,
    ]
  );
}

export async function listAgentSessions(limit = 20): Promise<SavedAgentSession[]> {
  const db = await ensureAgentTable();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM agent_sessions ORDER BY updated_at DESC LIMIT ?",
    [limit]
  );
  return rows.map((r) => ({
    id: String(r.id),
    hostLabel: String(r.host_label || "VPS"),
    workspaceDir: String(r.workspace_dir || "~"),
    provider: r.provider === "openai" ? "openai" : r.provider === "claude" ? "claude" : "gemini",
    model: String(r.model || "gemini-2.5-flash"),
    title: String(r.title || "Agent Session"),
    steps: JSON.parse(r.steps_json || "[]"),
    context: JSON.parse(r.context_json || '{"geminiContents":[],"openAiMessages":[]}'),
    snapshotTag: r.snapshot_tag ? String(r.snapshot_tag) : null,
    updatedAt: Number(r.updated_at || Date.now()),
  }));
}

export async function deleteAgentSession(id: string): Promise<void> {
  const db = await ensureAgentTable();
  await db.runAsync("DELETE FROM agent_sessions WHERE id = ?", [id]);
}
