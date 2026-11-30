import { computeLineDiff, detectDestructiveCommand, redactSecrets } from "@/services/geminiService";

describe("ShellMate Gemini Safety & Diff", () => {
  it("detects destructive shell commands", () => {
    expect(detectDestructiveCommand("sudo rm -rf /var/www")).toContain("rm -rf");
    expect(detectDestructiveCommand("DROP TABLE users;")).toContain("DROP TABLE");
    expect(detectDestructiveCommand("ls -la /var/log")).toEqual([]);
  });

  it("redacts API keys, tokens, and private keys", () => {
    const raw = "GITHUB_TOKEN=ghp_1234567890abcdefghij123456\n-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----";
    const safe = redactSecrets(raw);
    expect(safe).not.toContain("ghp_");
    expect(safe).not.toContain("abc");
    expect(safe).toContain("[REDACTED");
  });

  it("computes line diffs", () => {
    const diff = computeLineDiff("a\nb", "a\nc");
    expect(diff.some((d) => d.type === "del" && d.text === "b")).toBe(true);
    expect(diff.some((d) => d.type === "add" && d.text === "c")).toBe(true);
  });
});
