import assert from "node:assert/strict";

const DEFAULT_SETTINGS = {
  terminal: {
    theme: "amoled",
    fontFamily: "monospace",
    fontSize: 12,
    cursorStyle: "block",
    cursorBlink: true,
    scrollback: 5000,
    bell: "haptic",
    keepAwake: true,
    defaultFullscreen: true,
    pinchToZoom: true,
  },
  selection: { longPressMs: 400, autoClearAfterCopy: true, multiLinePasteConfirm: true, clipboardAutoClearSec: 0, warnOnSecretCopy: true },
  keyboard: { showExtraKeys: true, extraKeysLayout: ["Esc", "Tab", "Ctrl", "Alt"], stickyModifiers: true, keyHaptic: false, hardwareShortcuts: true },
  connection: { autoReconnect: true, maxRetries: 5, backoffSec: 3, keepAliveSec: 15, connectTimeoutSec: 15, commandTimeoutSec: 15, defaultPort: 22, defaultUsername: "ubuntu", hostKeyPolicy: "ask" },
  security: { biometricAppLock: false, autoLockSec: 60, biometricVaultLock: false, hideRecentsPreview: false, riskGuardEnabled: true, saveCommandHistory: true },
};

function migrateLegacy(legacy, existing) {
  const s = structuredClone(DEFAULT_SETTINGS);
  if (existing?.terminal) Object.assign(s.terminal, existing.terminal);
  if (!existing?.terminal?.fontSize && legacy.terminal_font_size) s.terminal.fontSize = Math.max(9, Math.min(22, Number(legacy.terminal_font_size)));
  if (!existing?.terminal?.theme && legacy.terminal_theme) s.terminal.theme = legacy.terminal_theme;
  if (!existing?.terminal?.fontFamily && legacy.terminal_font_family) s.terminal.fontFamily = legacy.terminal_font_family;
  return s;
}

function resetSection(cur, sec) {
  return { ...cur, [sec]: structuredClone(DEFAULT_SETTINGS[sec]) };
}

// Test 1: Defaults
const def = migrateLegacy({});
assert.equal(def.terminal.fontSize, 12);
assert.equal(def.connection.commandTimeoutSec, 15);
assert.equal(def.security.riskGuardEnabled, true);
console.log("✅ Settings Test 1 passed: Defaults");

// Test 2: Legacy migration + clamp
const mig = migrateLegacy({ terminal_font_size: "30", terminal_theme: "dracula", terminal_font_family: "Fira Code" });
assert.equal(mig.terminal.fontSize, 22);
assert.equal(mig.terminal.theme, "dracula");
assert.equal(mig.terminal.fontFamily, "Fira Code");
console.log("✅ Settings Test 2 passed: Legacy migration & clamping");

// Test 3: Section reset preserves other sections
const modified = { ...mig, security: { ...mig.security, riskGuardEnabled: false } };
const resetTerm = resetSection(modified, "terminal");
assert.equal(resetTerm.terminal.theme, "amoled");
assert.equal(resetTerm.security.riskGuardEnabled, false);
console.log("✅ Settings Test 3 passed: Per-section reset isolated");
