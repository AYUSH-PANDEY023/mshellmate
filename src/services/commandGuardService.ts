import * as SecureStore from "expo-secure-store";
import { getSetting } from "./database";
import { redactSecrets } from "./geminiService";

export interface CommandRiskReport {
  risky: boolean;
  level: "safe" | "warning" | "critical";
  reasons: string[];
  dryRunHint: string;
}

const RULES: Array<{ pattern: RegExp; level: "warning" | "critical"; reason: string; hint: string }> = [
  { pattern: /\brm\s+-[^\n]*r[^\n]*f|\brm\s+-[^\n]*f[^\n]*r/i, level: "critical", reason: "Recursive force delete (rm -rf) cannot be undone.", hint: "Preview targets first with: ls -la <path>" },
  { pattern: /\bdd\s+if=/i, level: "critical", reason: "Raw block-level write (dd) can wipe partitions or disks.", hint: "Verify devices first with: lsblk" },
  { pattern: /\b(mkfs|fdisk|parted|wipefs)\b/i, level: "critical", reason: "Filesystem or partition modification can destroy all disk data.", hint: "Inspect layout read-only first: lsblk -f" },
  { pattern: /\bchmod\s+-R\s+777\b/i, level: "critical", reason: "Grants world-writable permissions recursively across files.", hint: "Limit permissions to owner/group (e.g. 750 or 640)." },
  { pattern: /\b(DROP\s+TABLE|DROP\s+DATABASE|TRUNCATE\s+TABLE)\b/i, level: "critical", reason: "Destructive SQL operation permanently removes data.", hint: "Take a dump/backup before running destructive SQL." },
  { pattern: /\b(iptables\s+-F|ufw\s+disable|systemctl\s+stop\s+ssh)\b/i, level: "critical", reason: "Can lock you out of remote SSH access immediately.", hint: "Check current rules safely: sudo ufw status verbose" },
  { pattern: /\b(shutdown|reboot|poweroff|halt)\b/i, level: "warning", reason: "Will terminate active sessions and restart or halt the server.", hint: "Check active users/services first: who && uptime" },
  { pattern: /\bchown\s+-R\b/i, level: "warning", reason: "Recursive ownership change may break service permissions.", hint: "Check current ownership first: ls -ld <path>" },
  { pattern: /:\(\)\s*\{.*:\|:&\s*\};:/, level: "critical", reason: "Fork bomb pattern detected — will freeze the host.", hint: "Do not execute this command." },
];

export function analyzeCommandRisk(cmd: string): CommandRiskReport {
  const trimmed = cmd.trim();
  if (!trimmed) {
    return { risky: false, level: "safe", reasons: [], dryRunHint: "" };
  }
  const reasons: string[] = [];
  const hints: string[] = [];
  let level: "safe" | "warning" | "critical" = "safe";

  for (const r of RULES) {
    if (r.pattern.test(trimmed)) {
      reasons.push(r.reason);
      hints.push(r.hint);
      if (r.level === "critical") level = "critical";
      else if (level === "safe") level = "warning";
    }
  }

  return {
    risky: reasons.length > 0,
    level,
    reasons,
    dryRunHint: hints[0] ?? "Looks safe for standard execution.",
  };
}

export async function explainCommandWithGemini(cmd: string): Promise<string> {
  const safeCmd = redactSecrets(cmd.trim());
  const apiKey =
    (await SecureStore.getItemAsync("gemini_api_key").catch(() => null)) ||
    (await getSetting("gemini_api_key").catch(() => null));

  if (!apiKey) {
    const local = analyzeCommandRisk(safeCmd);
    return local.risky
      ? `Risk: ${local.level.toUpperCase()}\n- ${local.reasons.join("\n- ")}\nDry-run tip: ${local.dryRunHint}\n\n(Add your Gemini API key in the AI tab for deeper command explanations.)`
      : `No destructive patterns detected locally.\nCommand: ${safeCmd}\n\n(Add your Gemini API key in the AI tab for full AI breakdown.)`;
  }

  const prompt = `Explain this Linux/SSH command briefly in 3 bullet points: (1) what it does, (2) side effects or risks, (3) a safe dry-run or verification command.\n\nCommand:\n${safeCmd}`;
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    }
  );
  if (!resp.ok) {
    throw new Error(`Gemini request failed (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  return text || "No explanation returned by Gemini.";
}
