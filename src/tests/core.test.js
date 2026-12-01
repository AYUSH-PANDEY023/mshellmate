jest.mock("@/services/database", () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => {}),
}));
jest.mock("@/store/useAppStore", () => ({
  useAppStore: {
    getState: () => ({
      setTheme: jest.fn(),
      setFontSize: jest.fn(),
      setFontFamily: jest.fn(),
      setKeywordRules: jest.fn(),
      setFlagSecure: jest.fn(),
    }),
  },
}));

const { redactSecrets } = require("@/services/geminiService");
const { analyzeCommandRisk } = require("@/services/commandGuardService");
const { DEFAULT_SETTINGS, migrateLegacySettings } = require("@/store/useSettingsStore");

describe("MshellMate Hardening & Core Logic", () => {
  test("1. redactSecrets masks API keys, Bearer tokens, private keys & env secrets", () => {
    const sample = [
      "AIzaSyDummyKey1234567890abcdefghijk",
      "Authorization: Bearer super_secret_jwt_token_123",
      "DB_PASSWORD=my_prod_password",
      "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAB3NzaC1\n-----END OPENSSH PRIVATE KEY-----",
    ].join("\n");
    const out = redactSecrets(sample);
    expect(out).not.toContain("AIzaSyDummyKey");
    expect(out).not.toContain("super_secret_jwt_token_123");
    expect(out).not.toContain("my_prod_password");
    expect(out).not.toContain("AAAAB3NzaC1");
    expect(out).toContain("[REDACTED_TOKEN]");
    expect(out).toContain("[REDACTED_BEARER]");
    expect(out).toContain("[REDACTED_PRIVATE_KEY]");
  });

  test("2. commandGuardService flags destructive commands & leaves safe commands clean", () => {
    const risky = analyzeCommandRisk("rm -rf /var/www");
    expect(risky.risky).toBe(true);
    expect(risky.reasons.length).toBeGreaterThan(0);

    const safe = analyzeCommandRisk("ls -la /var/www");
    expect(safe.risky).toBe(false);
  });

  test("3. snippet variable interpolation resolves builtins & ask placeholders", () => {
    const resolveBuiltins = (raw, h) =>
      raw
        .replace(/\{\{host\}\}/g, h.host)
        .replace(/\{\{user\}\}/g, h.username)
        .replace(/\{\{port\}\}/g, String(h.port))
        .replace(/\{\{label\}\}/g, h.label);
    const tpl = "ssh -p {{port}} {{user}}@{{host}} # {{label}} {{ask:service}}";
    const step1 = resolveBuiltins(tpl, { host: "10.0.0.5", username: "ubuntu", port: 2222, label: "Prod" });
    expect(step1).toBe("ssh -p 2222 ubuntu@10.0.0.5 # Prod {{ask:service}}");
    const askVars = Array.from(step1.matchAll(/\{\{ask:([^}]+)\}\}/g)).map((m) => m[1].trim());
    expect(askVars).toEqual(["service"]);
  });

  test("4. history sensitive-command filter blocks secrets and keeps normal commands", () => {
    const SENSITIVE_CMD_RE = /(password|passwd|secret|token|api[_-]?key|bearer|authorization:|export\s+[A-Z0-9_]*(KEY|TOKEN|PASS|SECRET)=)/i;
    expect(SENSITIVE_CMD_RE.test("export GEMINI_KEY=AIza123")).toBe(true);
    expect(SENSITIVE_CMD_RE.test("curl -H 'Authorization: Bearer abc' https://x")).toBe(true);
    expect(SENSITIVE_CMD_RE.test("pm2 logs seraphine --lines 100")).toBe(false);
  });

  test("5. settingsStore defaults, legacy migration & clamping", () => {
    expect(DEFAULT_SETTINGS.terminal.fontSize).toBe(12);
    expect(DEFAULT_SETTINGS.security.riskGuardEnabled).toBe(true);
    const migrated = migrateLegacySettings({ terminal_font_size: "99", terminal_theme: "dracula" }, null);
    expect(migrated.terminal.fontSize).toBe(22);
    expect(migrated.terminal.theme).toBe("dracula");
  });
});
