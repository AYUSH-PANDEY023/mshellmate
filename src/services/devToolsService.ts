import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import { execCommand } from "./sshService";
import { readRemoteText, shQuote, writeRemoteText } from "./sftpService";
import { redactSecrets } from "./geminiService";

export interface EnvEntry {
  key: string;
  value: string;
}

export interface CheatItem {
  title: string;
  category: string;
  cmd: string;
}

export const OFFLINE_CHEATSHEET: CheatItem[] = [
  { title: "PM2 Status", category: "PM2", cmd: "pm2 ls" },
  { title: "PM2 Live Logs", category: "PM2", cmd: "pm2 logs --lines 50" },
  { title: "Disk Usage Top 10", category: "Disk", cmd: "du -sh * 2>/dev/null | sort -hr | head -n 10" },
  { title: "RAM & Swap", category: "System", cmd: "free -h" },
  { title: "Open Listening Ports", category: "Network", cmd: "ss -tulpn" },
  { title: "Nginx Test & Reload", category: "Nginx", cmd: "sudo nginx -t && sudo systemctl reload nginx" },
  { title: "Docker Containers", category: "Docker", cmd: "docker ps -a" },
  { title: "Git Quick Status", category: "Git", cmd: "git status -sb && git log -n 5 --oneline" },
  { title: "Systemd Failed Units", category: "System", cmd: "systemctl --failed" },
  { title: "Vacuum Journal Logs", category: "Rescue", cmd: "sudo journalctl --vacuum-time=3d" },
];

// --- 1-Tap Git Panel ---
export async function gitStatus(sessionId: string, repoDir: string): Promise<string> {
  const r = await execCommand(sessionId, `cd ${shQuote(repoDir)} && git status -sb && echo "--- Recent Commits ---" && git log -n 6 --oneline`);
  return r.stdout || r.stderr || "(no output)";
}
export async function gitDiff(sessionId: string, repoDir: string): Promise<string> {
  const r = await execCommand(sessionId, `cd ${shQuote(repoDir)} && git diff --stat && git diff | head -n 120`);
  return r.stdout || r.stderr || "Working tree clean.";
}
export async function gitPull(sessionId: string, repoDir: string): Promise<string> {
  const r = await execCommand(sessionId, `cd ${shQuote(repoDir)} && git pull`);
  return r.stdout || r.stderr || "Pulled.";
}
export async function gitCommitPush(sessionId: string, repoDir: string, message: string): Promise<string> {
  const msg = message.trim() || "Update from MshellMate";
  const r = await execCommand(sessionId, `cd ${shQuote(repoDir)} && git add -A && git commit -m ${shQuote(msg)} && git push`);
  return r.stdout || r.stderr || "Pushed.";
}

// --- SQLite Quick Browser ---
export async function sqliteTables(sessionId: string, dbPath: string): Promise<string> {
  const r = await execCommand(sessionId, `sqlite3 ${shQuote(dbPath)} ".tables" 2>&1`);
  return r.stdout || r.stderr || "(no tables)";
}
export async function sqliteQuery(sessionId: string, dbPath: string, sql: string): Promise<string> {
  const r = await execCommand(sessionId, `sqlite3 -header -column ${shQuote(dbPath)} ${shQuote(sql)} 2>&1 | head -n 80`);
  return r.stdout || r.stderr || "(no rows)";
}

// --- .env Masked Secret Editor ---
export function parseEnvLines(raw: string): EnvEntry[] {
  const out: EnvEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq <= 0) continue;
    out.push({ key: t.slice(0, eq).trim(), value: t.slice(eq + 1).trim() });
  }
  return out;
}
export function serializeEnvLines(entries: EnvEntry[]): string {
  return entries.map((e) => `${e.key}=${e.value}`).join("\n") + "\n";
}
export async function loadRemoteEnv(sessionId: string, envPath: string): Promise<EnvEntry[]> {
  const res = await readRemoteText(sessionId, envPath, 256 * 1024);
  return parseEnvLines(res.content);
}
export async function saveRemoteEnv(sessionId: string, envPath: string, entries: EnvEntry[]): Promise<void> {
  await execCommand(sessionId, `cp -f ${shQuote(envPath)} ${shQuote(envPath + ".bak")} 2>/dev/null || true`);
  await writeRemoteText(sessionId, envPath, serializeEnvLines(entries));
}

// --- Cron Visual Manager ---
export async function listCronJobs(sessionId: string): Promise<string> {
  const r = await execCommand(sessionId, "crontab -l 2>&1 || echo 'No crontab for user'");
  return r.stdout || r.stderr;
}
export async function addCronJob(sessionId: string, schedule: string, command: string): Promise<string> {
  const line = `${schedule.trim()} ${command.trim()}`;
  const r = await execCommand(sessionId, `(crontab -l 2>/dev/null; echo ${shQuote(line)}) | crontab - && crontab -l`);
  return r.stdout || r.stderr;
}

// --- Nginx & SSL + Firewall & Open Ports ---
export async function inspectNginxAndSsl(sessionId: string): Promise<string> {
  const cmd = `echo "=== NGINX SITES ==="; ls -1 /etc/nginx/sites-enabled 2>/dev/null || echo "No nginx"; echo "=== SSL CERTS ==="; sudo certbot certificates 2>/dev/null | grep -E "Certificate Name:|Domains:|Expiry Date:" || echo "No certbot certs"`;
  const r = await execCommand(sessionId, cmd);
  return r.stdout || r.stderr;
}
export async function reloadNginx(sessionId: string): Promise<string> {
  const r = await execCommand(sessionId, "sudo nginx -t 2>&1 && sudo systemctl reload nginx 2>&1 && echo 'Nginx reloaded!'");
  return r.stdout || r.stderr;
}
export async function auditPortsAndFirewall(sessionId: string): Promise<string> {
  const cmd = `echo "=== OPEN LISTENING PORTS ==="; ss -tulpn 2>/dev/null | head -n 30; echo "=== UFW FIREWALL ==="; sudo ufw status 2>/dev/null || echo "ufw unavailable"`;
  const r = await execCommand(sessionId, cmd);
  return r.stdout || r.stderr;
}

// --- Emergency Server Rescue + .bak Rollback ---
export async function scanServerHogs(sessionId: string): Promise<string> {
  const cmd = `echo "=== DISK ==="; df -h /; echo "=== TOP LARGE DIRS ==="; du -sh ~/* 2>/dev/null | sort -hr | head -n 10; echo "=== TOP RAM PROCS ==="; ps aux --sort=-%mem | head -n 8`;
  const r = await execCommand(sessionId, cmd);
  return r.stdout || r.stderr;
}
export async function runSafeRescueCleanup(sessionId: string): Promise<string> {
  const cmd = `pm2 flush 2>/dev/null || true; npm cache clean --force 2>/dev/null || true; sudo journalctl --vacuum-time=3d 2>/dev/null || true; df -h /`;
  const r = await execCommand(sessionId, cmd);
  return r.stdout || r.stderr || "Cleanup finished.";
}
export async function listBackupsInDir(sessionId: string, dir: string): Promise<string[]> {
  const r = await execCommand(sessionId, `find ${shQuote(dir)} -maxdepth 2 -name '*.bak' 2>/dev/null | head -n 20`);
  return (r.stdout || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
}
export async function restoreBackupFile(sessionId: string, bakPath: string): Promise<string> {
  const orig = bakPath.replace(/\.bak$/, "");
  const r = await execCommand(sessionId, `cp -f ${shQuote(bakPath)} ${shQuote(orig)} && echo "Restored ${orig}"`);
  return r.stdout || r.stderr;
}

// --- Shareable Redacted Report ---
export async function exportRedactedReport(title: string, rawText: string): Promise<string> {
  const safe = redactSecrets(rawText);
  const md = `# MshellMate Report: ${title}\nGenerated: ${new Date().toISOString()}\n\n\`\`\`\n${safe}\n\`\`\`\n`;
  const filePath = `${FileSystem.documentDirectory}mshellmate_report_${Date.now()}.md`;
  await FileSystem.writeAsStringAsync(filePath, md, { encoding: FileSystem.EncodingType.UTF8 });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(filePath);
  return filePath;
}
