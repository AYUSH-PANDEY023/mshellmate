import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import { execCommand } from "./sshService";
import { readRemoteText, shQuote } from "./sftpService";
import { saveRemoteFileWithSafety } from "./editorService";
import { redactSecrets } from "./geminiService";

export interface EnvEntry { key: string; value: string; }
export interface CheatItem { title: string; category: string; cmd: string; }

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

export async function safeExec(sessionId: string, cmd: string, timeoutMs = 15000): Promise<string> {
  const res = await Promise.race([
    execCommand(sessionId, cmd),
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`Command timed out after ${timeoutMs / 1000}s`)), timeoutMs)),
  ]);
  return res.stdout || res.stderr || "(no output)";
}

// --- Git Panel ---
export const gitStatus = (sid: string, dir: string) => safeExec(sid, `cd ${shQuote(dir)} && git status -sb && echo "--- Recent ---" && git log -n 8 --oneline`);
export const gitDiff = (sid: string, dir: string) => safeExec(sid, `cd ${shQuote(dir)} && git diff --stat && git diff | head -n 120`);
export const gitPull = (sid: string, dir: string) => safeExec(sid, `cd ${shQuote(dir)} && git pull`);
export const gitBranches = (sid: string, dir: string) => safeExec(sid, `cd ${shQuote(dir)} && git branch -a`);
export const gitCheckout = (sid: string, dir: string, branch: string) => safeExec(sid, `cd ${shQuote(dir)} && git checkout ${shQuote(branch.trim())}`);
export const gitStashPush = (sid: string, dir: string) => safeExec(sid, `cd ${shQuote(dir)} && git stash push -m 'mshellmate-stash'`);
export const gitStashPop = (sid: string, dir: string) => safeExec(sid, `cd ${shQuote(dir)} && git stash pop`);
export const gitCommitPush = (sid: string, dir: string, message: string) =>
  safeExec(sid, `cd ${shQuote(dir)} && git add -A && git commit -m ${shQuote(message.trim() || "Update from MshellMate")} && git push`);

// --- SQLite Browser ---
export function isWriteSql(sql: string): boolean {
  return /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|VACUUM)\b/i.test(sql);
}
export const sqliteTables = (sid: string, dbPath: string) => safeExec(sid, `sqlite3 ${shQuote(dbPath)} ".tables" 2>&1`);
export const sqliteQuery = (sid: string, dbPath: string, sql: string) =>
  safeExec(sid, `sqlite3 -header -column ${shQuote(dbPath)} ${shQuote(sql)} 2>&1 | head -n 80`);
export async function sqliteExportCsv(sid: string, dbPath: string, sql: string, redact = true): Promise<string> {
  const rawCsv = await safeExec(sid, `sqlite3 -header -csv ${shQuote(dbPath)} ${shQuote(sql)} 2>&1 | head -n 500`);
  const csv = redact ? redactReportText(rawCsv) : rawCsv;
  const path = `${FileSystem.documentDirectory}mshellmate_query_${Date.now()}.csv`;
  await FileSystem.writeAsStringAsync(path, csv, { encoding: FileSystem.EncodingType.UTF8 });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(path);
  return path;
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
export const serializeEnvLines = (entries: EnvEntry[]) => entries.map((e) => `${e.key}=${e.value}`).join("\n") + "\n";
export async function loadRemoteEnv(sid: string, envPath: string) {
  const res = await readRemoteText(sid, envPath.replace(/^~\//, ""), 256 * 1024);
  return { entries: parseEnvLines(res.content), revision: res.revision };
}

export function saveRemoteEnv(sid: string, envPath: string, entries: EnvEntry[], revision: string) {
  return saveRemoteFileWithSafety({
    sessionId: sid, remotePath: envPath.replace(/^~\//, ""), content: serializeEnvLines(entries),
    openedRevision: revision, autoBackup: true,
  });
}

// --- Cron Manager with Validation & Human Preview ---
export function validateCronExpr(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((p) => /^[\d*,/-]+$/.test(p));
}
export function describeCronExpr(expr: string): string {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return "Invalid 5-field cron expression";
  const [min, hr, dom, mon, dow] = parts;
  if (min === "*" && hr === "*") return "Every minute";
  if (min?.startsWith("*/") && hr === "*") return `Every ${min.slice(2)} minutes`;
  if (dom === "*" && mon === "*" && dow === "*") return `Daily at ${hr?.padStart(2, "0")}:${min?.padStart(2, "0")}`;
  return `At ${hr}:${min} (DOM:${dom} MON:${mon} DOW:${dow})`;
}
export const listCronJobs = (sid: string) => safeExec(sid, "crontab -l 2>&1 || echo 'No crontab for user'");
export async function addCronJob(sid: string, schedule: string, command: string): Promise<string> {
  if (!validateCronExpr(schedule)) throw new Error("Invalid cron expression (must be 5 fields like '0 3 * * *').");
  const line = `${schedule.trim()} ${command.trim()}`;
  return safeExec(sid, `(crontab -l 2>/dev/null; echo ${shQuote(line)}) | crontab - && crontab -l`);
}
export const deleteCronLine = (sid: string, lineNum: number) =>
  safeExec(sid, `crontab -l 2>/dev/null | sed '${Math.max(1, Math.floor(lineNum))}d' | crontab - && crontab -l`);

// --- Nginx/SSL (OpenSSL) & Firewall/Ports Auditor ---
export const inspectNginxAndSsl = (sid: string) =>
  safeExec(sid, `echo "=== NGINX TEST ==="; sudo nginx -t 2>&1 || true; echo "=== SSL EXPIRY ==="; for c in /etc/letsencrypt/live/*/fullchain.pem; do [ -f "$c" ] && echo "$c: $(openssl x509 -enddate -noout -in "$c" 2>/dev/null)"; done; sudo certbot certificates 2>/dev/null | grep -E "Domains:|Expiry Date:" || true`);
export const reloadNginx = (sid: string) => safeExec(sid, "sudo nginx -t 2>&1 && sudo systemctl reload nginx 2>&1 && echo 'Nginx reloaded!'");
export async function auditPortsAndFirewall(sid: string): Promise<string> {
  const raw = await safeExec(sid, `echo "=== OPEN PORTS ==="; ss -tulpn 2>/dev/null | head -n 35; echo "=== UFW ==="; sudo ufw status 2>/dev/null || sudo iptables -L -n 2>/dev/null | head -n 20 || true`);
  const risky: string[] = [];
  for (const [port, name] of [["3306", "MySQL"], ["5432", "Postgres"], ["6379", "Redis"], ["27017", "MongoDB"], ["2375", "Docker API"]]) {
    if (new RegExp(`(0\\.0\\.0\\.0|\\*|\\[::\\]):${port}\\b`).test(raw)) risky.push(`⚠️ PUBLIC RISK: ${name} (:${port}) exposed on 0.0.0.0`);
  }
  return (risky.length ? risky.join("\n") + "\n\n" : "✅ No high-risk public DB/Docker ports detected.\n\n") + raw;
}

// --- Server Rescue + .bak Rollback ---
export const scanServerHogs = (sid: string) =>
  safeExec(sid, `echo "=== DISK ==="; df -h /; echo "=== LARGE DIRS ==="; du -sh ~/* 2>/dev/null | sort -hr | head -n 10; echo "=== TOP RAM ==="; ps aux --sort=-%mem | head -n 8`);
export const runSafeRescueCleanup = (sid: string) =>
  safeExec(sid, `pm2 flush 2>/dev/null || true; npm cache clean --force 2>/dev/null || true; sudo journalctl --vacuum-time=3d 2>/dev/null || true; df -h /`);
export async function listBackupsInDir(sid: string, dir: string): Promise<string[]> {
  const out = await safeExec(sid, `find ${shQuote(dir)} -maxdepth 2 -name '*.bak' 2>/dev/null | head -n 20`);
  return out.split(/\r?\n/).map((x) => x.trim()).filter((x) => x.endsWith(".bak"));
}
export const restoreBackupFile = (sid: string, bakPath: string) => {
  const orig = bakPath.replace(/\.bak$/, "");
  return safeExec(sid, `cp -f ${shQuote(bakPath)} ${shQuote(orig)} && printf 'Restored %s\\n' ${shQuote(orig)}`);
};

// --- Redacted Report Export (secrets + tokens + IPv4 redacted) ---
export function redactReportText(raw: string): string {
  return redactSecrets(raw).replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[REDACTED_IP]");
}
export async function exportRedactedReport(title: string, rawText: string): Promise<string> {
  const safe = redactReportText(rawText);
  const md = `# MshellMate Report: ${title}\nGenerated: ${new Date().toISOString()}\n\n\`\`\`\n${safe}\n\`\`\`\n`;
  const filePath = `${FileSystem.documentDirectory}mshellmate_report_${Date.now()}.md`;
  await FileSystem.writeAsStringAsync(filePath, md, { encoding: FileSystem.EncodingType.UTF8 });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(filePath);
  return filePath;
}
