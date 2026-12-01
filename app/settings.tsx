import React, { useEffect, useState } from "react";
import {
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as LocalAuthentication from "expo-local-authentication";
import { TERMINAL_THEMES } from "@/components/TerminalWebView";
import { exportEncryptedBackup, importEncryptedBackup } from "@/services/backupService";
import { clearCommandHistory } from "@/services/database";
import { exportRedactedReport } from "@/services/devToolsService";
import { SecureStorage } from "@/services/secureStorage";
import {
  DEFAULT_EXTRA_KEYS,
  useSettingsStore,
  type AppSettings,
  type SettingsSectionKey,
} from "@/store/useSettingsStore";
import { useAppStore } from "@/store/useAppStore";
import type { TerminalFontFamily, TerminalThemeName } from "@/types/ssh";

const C = {
  bg: "#050507",
  card: "#0C0C10",
  inset: "#07070A",
  line: "#1B1B22",
  text: "#F8FAFC",
  mute: "#8A8F98",
  dim: "#525866",
  accent: "#A855F7",
  accentBg: "rgba(168,85,247,0.16)",
  bad: "#EF4444",
  ok: "#22C55E",
};

function SectionHeader({
  title,
  section,
  onReset,
}: {
  title: string;
  section?: SettingsSectionKey;
  onReset?: (s: SettingsSectionKey) => void;
}) {
  return (
    <View style={st.secHead}>
      <Text style={st.secTitle}>{title}</Text>
      {section && onReset ? (
        <TouchableOpacity
          onPress={() =>
            Alert.alert("Reset Section", `Reset ${title} settings to defaults?`, [
              { text: "Cancel", style: "cancel" },
              { text: "Reset", style: "destructive", onPress: () => onReset(section) },
            ])
          }
          style={st.resetBtn}
        >
          <Text style={st.resetTxt}>Reset to defaults</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

function ToggleRow({
  label,
  sub,
  value,
  onChange,
}: {
  label: string;
  sub?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={st.row}>
      <View style={{ flex: 1, paddingRight: 10 }}>
        <Text style={st.rowLbl}>{label}</Text>
        {sub ? <Text style={st.rowSub}>{sub}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: "#272732", true: C.accent }}
        thumbColor="#FFF"
      />
    </View>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const { settings, hydrated, hydrate, updateSection, resetSection } = useSettingsStore();
  const { hosts, sessions } = useAppStore();

  const [apiKeyIn, setApiKeyIn] = useState("");
  const [testingKey, setTestingKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<string | null>(null);
  const [kwInput, setKwInput] = useState("");
  const [extraKeyIn, setExtraKeyIn] = useState("");
  const [bakPass, setBakPass] = useState("");

  useEffect(() => {
    if (!hydrated) void hydrate();
    void SecureStorage.getSecret(SecureStorage.geminiApiKey()).then((k) => {
      if (k) setApiKeyIn(k);
    });
  }, [hydrated]);

  const t = settings.terminal;
  const sel = settings.selection;
  const kb = settings.keyboard;
  const conn = settings.connection;
  const sec = settings.security;
  const ai = settings.ai;
  const hl = settings.highlighting;
  const notif = settings.notifications;

  const previewTheme = TERMINAL_THEMES[t.theme] ?? TERMINAL_THEMES.amoled;

  const toggleBiometric = async (field: "biometricAppLock" | "biometricVaultLock", next: boolean) => {
    if (next) {
      const hasHw = await LocalAuthentication.hasHardwareAsync();
      const enrolled = await LocalAuthentication.isEnrolledAsync();
      if (!hasHw || !enrolled) {
        Alert.alert("Biometrics Unavailable", "Set up fingerprint or face unlock in Android Settings first.");
        return;
      }
    }
    updateSection("security", { [field]: next });
  };

  const testGeminiKey = async () => {
    const k = apiKeyIn.trim();
    if (!k) {
      setKeyStatus("Enter a Gemini API key first.");
      return;
    }
    try {
      setTestingKey(true);
      setKeyStatus(null);
      await SecureStorage.setSecret(SecureStorage.geminiApiKey(), k);
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(k)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: "Reply OK" }] }] }),
        }
      );
      setKeyStatus(r.ok ? "✅ Key verified & saved in SecureStore." : `❌ Invalid key (HTTP ${r.status})`);
    } catch (e) {
      setKeyStatus(e instanceof Error ? e.message : "Network error");
    } finally {
      setTestingKey(false);
    }
  };

  const exportDebugLogs = async () => {
    const safeSummary = [
      `MshellMate Debug Report`,
      `Hosts saved: ${hosts.length}`,
      `Active sessions: ${sessions.length}`,
      `Theme: ${t.theme}, Font: ${t.fontFamily} ${t.fontSize}sp`,
      `RiskGuard: ${sec.riskGuardEnabled}, HostKeyPolicy: ${conn.hostKeyPolicy}`,
    ].join("\n");
    await exportRedactedReport("debug-diagnostics", safeSummary);
  };

  return (
    <ScrollView style={st.root} contentContainerStyle={st.content}>
      <View style={st.topBar}>
        <TouchableOpacity onPress={() => router.back()} style={st.backBtn}>
          <Text style={st.backTxt}>← Back</Text>
        </TouchableOpacity>
        <Text style={st.pageTitle}>Settings</Text>
        <View style={{ width: 60 }} />
      </View>

      {/* 1. TERMINAL */}
      <SectionHeader title="1. TERMINAL" section="terminal" onReset={resetSection} />
      <View style={st.card}>
        {/* Live Preview */}
        <View style={[st.previewBox, { backgroundColor: previewTheme.background }]}>
          <Text style={{ color: previewTheme.foreground, fontFamily: "monospace", fontSize: t.fontSize }}>
            ubuntu@prod:~$ pm2 status{"\n"}
            <Text style={{ color: previewTheme.cursor }}>▊</Text> [OK] seraphine online (92MB)
          </Text>
        </View>

        <Text style={st.subLbl}>Color Theme</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chipRow}>
          {(Object.keys(TERMINAL_THEMES) as TerminalThemeName[]).map((tk) => (
            <TouchableOpacity
              key={tk}
              onPress={() => updateSection("terminal", { theme: tk })}
              style={[st.chip, t.theme === tk && st.chipOn]}
            >
              <Text style={st.chipTxt}>{TERMINAL_THEMES[tk].label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <Text style={st.subLbl}>Font Family & Size ({t.fontSize}sp)</Text>
        <View style={st.chipRow}>
          {(["monospace", "JetBrains Mono", "Fira Code"] as TerminalFontFamily[]).map((ff) => (
            <TouchableOpacity
              key={ff}
              onPress={() => updateSection("terminal", { fontFamily: ff })}
              style={[st.chip, { flex: 1, alignItems: "center" }, t.fontFamily === ff && st.chipOn]}
            >
              <Text style={st.chipTxt}>{ff === "monospace" ? "System" : ff}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={[st.chipRow, { marginTop: 8 }]}>
          <TouchableOpacity style={st.stepBtn} onPress={() => updateSection("terminal", { fontSize: t.fontSize - 1 })}>
            <Text style={st.chipTxt}>A-</Text>
          </TouchableOpacity>
          <View style={st.sliderVal}><Text style={st.chipTxt}>{t.fontSize} sp (9–22)</Text></View>
          <TouchableOpacity style={st.stepBtn} onPress={() => updateSection("terminal", { fontSize: t.fontSize + 1 })}>
            <Text style={st.chipTxt}>A+</Text>
          </TouchableOpacity>
        </View>

        <Text style={st.subLbl}>Cursor Style</Text>
        <View style={st.chipRow}>
          {(["block", "bar", "underline"] as const).map((cs) => (
            <TouchableOpacity key={cs} onPress={() => updateSection("terminal", { cursorStyle: cs })} style={[st.chip, { flex: 1, alignItems: "center" }, t.cursorStyle === cs && st.chipOn]}>
              <Text style={st.chipTxt}>{cs}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <ToggleRow label="Cursor Blink" value={t.cursorBlink} onChange={(v) => updateSection("terminal", { cursorBlink: v })} />

        <Text style={st.subLbl}>Scrollback Lines</Text>
        <View style={st.chipRow}>
          {([1000, 5000, 10000, 20000] as const).map((sb) => (
            <TouchableOpacity key={sb} onPress={() => updateSection("terminal", { scrollback: sb })} style={[st.chip, { flex: 1, alignItems: "center" }, t.scrollback === sb && st.chipOn]}>
              <Text style={st.chipTxt}>{sb / 1000}k</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={st.subLbl}>Terminal Bell</Text>
        <View style={st.chipRow}>
          {(["off", "haptic", "notification"] as const).map((b) => (
            <TouchableOpacity key={b} onPress={() => updateSection("terminal", { bell: b })} style={[st.chip, { flex: 1, alignItems: "center" }, t.bell === b && st.chipOn]}>
              <Text style={st.chipTxt}>{b}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <ToggleRow label="Keep Screen Awake" value={t.keepAwake} onChange={(v) => updateSection("terminal", { keepAwake: v })} />
        <ToggleRow label="Default Fullscreen on Connect" value={t.defaultFullscreen} onChange={(v) => updateSection("terminal", { defaultFullscreen: v })} />
        <ToggleRow label="Pinch-to-Zoom" value={t.pinchToZoom} onChange={(v) => updateSection("terminal", { pinchToZoom: v })} />
      </View>

      {/* 2. SELECTION & CLIPBOARD */}
      <SectionHeader title="2. SELECTION & CLIPBOARD" section="selection" onReset={resetSection} />
      <View style={st.card}>
        <Text style={st.subLbl}>Long-Press Delay ({sel.longPressMs}ms)</Text>
        <View style={st.chipRow}>
          {([300, 400, 550, 700] as const).map((ms) => (
            <TouchableOpacity key={ms} onPress={() => updateSection("selection", { longPressMs: ms })} style={[st.chip, { flex: 1, alignItems: "center" }, sel.longPressMs === ms && st.chipOn]}>
              <Text style={st.chipTxt}>{ms}ms</Text>
            </TouchableOpacity>
          ))}
        </View>
        <ToggleRow label="Auto-Clear Selection After Copy" value={sel.autoClearAfterCopy} onChange={(v) => updateSection("selection", { autoClearAfterCopy: v })} />
        <ToggleRow label="Multi-Line Paste Confirm" value={sel.multiLinePasteConfirm} onChange={(v) => updateSection("selection", { multiLinePasteConfirm: v })} />
        <Text style={st.subLbl}>Clipboard Auto-Clear</Text>
        <View style={st.chipRow}>
          {([0, 30, 60] as const).map((secOpt) => (
            <TouchableOpacity key={secOpt} onPress={() => updateSection("selection", { clipboardAutoClearSec: secOpt })} style={[st.chip, { flex: 1, alignItems: "center" }, sel.clipboardAutoClearSec === secOpt && st.chipOn]}>
              <Text style={st.chipTxt}>{secOpt === 0 ? "Off" : `${secOpt}s`}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <ToggleRow label="Warn When Copying Secrets" sub="Alerts if copied text looks like API key or token" value={sel.warnOnSecretCopy} onChange={(v) => updateSection("selection", { warnOnSecretCopy: v })} />
      </View>

      {/* 3. KEYBOARD & EXTRA KEYS */}
      <SectionHeader title="3. KEYBOARD & EXTRA KEYS" section="keyboard" onReset={resetSection} />
      <View style={st.card}>
        <ToggleRow label="Show Extra-Keys Bar" value={kb.showExtraKeys} onChange={(v) => updateSection("keyboard", { showExtraKeys: v })} />
        <ToggleRow label="Sticky Ctrl / Alt Modifiers" value={kb.stickyModifiers} onChange={(v) => updateSection("keyboard", { stickyModifiers: v })} />
        <ToggleRow label="Key Haptic Feedback" value={kb.keyHaptic} onChange={(v) => updateSection("keyboard", { keyHaptic: v })} />
        <ToggleRow label="Hardware Keyboard Shortcuts" sub="Ctrl+Shift+C/V, Ctrl+F, Ctrl+/-" value={kb.hardwareShortcuts} onChange={(v) => updateSection("keyboard", { hardwareShortcuts: v })} />

        <Text style={st.subLbl}>Extra-Keys Layout (tap to remove, add custom)</Text>
        <View style={st.wrapChips}>
          {kb.extraKeysLayout.map((k, i) => (
            <TouchableOpacity
              key={`${k}_${i}`}
              onPress={() => updateSection("keyboard", { extraKeysLayout: kb.extraKeysLayout.filter((_, idx) => idx !== i) })}
              style={st.chip}
            >
              <Text style={st.chipTxt}>{k} ✕</Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={[st.chipRow, { marginTop: 8 }]}>
          <TextInput placeholder="Add key (e.g. PgUp, Home, ;)" placeholderTextColor={C.dim} value={extraKeyIn} onChangeText={setExtraKeyIn} style={[st.inp, { flex: 1, marginBottom: 0 }]} />
          <TouchableOpacity
            style={st.addBtn}
            onPress={() => {
              const v = extraKeyIn.trim();
              if (!v) return;
              updateSection("keyboard", { extraKeysLayout: [...kb.extraKeysLayout, v] });
              setExtraKeyIn("");
            }}
          >
            <Text style={st.chipTxt}>Add</Text>
          </TouchableOpacity>
          <TouchableOpacity style={st.chip} onPress={() => updateSection("keyboard", { extraKeysLayout: [...DEFAULT_EXTRA_KEYS] })}>
            <Text style={st.chipTxt}>Default</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 4. CONNECTION */}
      <SectionHeader title="4. CONNECTION" section="connection" onReset={resetSection} />
      <View style={st.card}>
        <ToggleRow label="Auto-Reconnect on Drop" value={conn.autoReconnect} onChange={(v) => updateSection("connection", { autoReconnect: v })} />
        <Text style={st.subLbl}>Keep-Alive / Command Timeout / Default Port</Text>
        <View style={st.chipRow}>
          <View style={{ flex: 1 }}>
            <Text style={st.tinyLbl}>KeepAlive (s)</Text>
            <TextInput keyboardType="numeric" value={String(conn.keepAliveSec)} onChangeText={(v) => updateSection("connection", { keepAliveSec: Math.max(5, Number(v) || 15) })} style={st.inp} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={st.tinyLbl}>Cmd Timeout (s)</Text>
            <TextInput keyboardType="numeric" value={String(conn.commandTimeoutSec)} onChangeText={(v) => updateSection("connection", { commandTimeoutSec: Math.max(5, Number(v) || 15) })} style={st.inp} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={st.tinyLbl}>Default Port</Text>
            <TextInput keyboardType="numeric" value={String(conn.defaultPort)} onChangeText={(v) => updateSection("connection", { defaultPort: Math.max(1, Number(v) || 22) })} style={st.inp} />
          </View>
        </View>
        <Text style={st.tinyLbl}>Default Username</Text>
        <TextInput value={conn.defaultUsername} onChangeText={(v) => updateSection("connection", { defaultUsername: v })} style={st.inp} autoCapitalize="none" />
        <Text style={st.subLbl}>Host Key Verification Policy</Text>
        <View style={st.chipRow}>
          {(["ask", "strict"] as const).map((pol) => (
            <TouchableOpacity key={pol} onPress={() => updateSection("connection", { hostKeyPolicy: pol })} style={[st.chip, { flex: 1, alignItems: "center" }, conn.hostKeyPolicy === pol && st.chipOn]}>
              <Text style={st.chipTxt}>{pol === "ask" ? "Ask on change" : "Strict reject"}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* 5. SECURITY */}
      <SectionHeader title="5. SECURITY" section="security" onReset={resetSection} />
      <View style={st.card}>
        <ToggleRow label="Biometric App Lock" sub="Require fingerprint/face on app resume" value={sec.biometricAppLock} onChange={(v) => void toggleBiometric("biometricAppLock", v)} />
        <Text style={st.subLbl}>Auto-Lock Timeout</Text>
        <View style={st.chipRow}>
          {([0, 30, 60, 300] as const).map((secOpt) => (
            <TouchableOpacity key={secOpt} onPress={() => updateSection("security", { autoLockSec: secOpt })} style={[st.chip, { flex: 1, alignItems: "center" }, sec.autoLockSec === secOpt && st.chipOn]}>
              <Text style={st.chipTxt}>{secOpt === 0 ? "Now" : secOpt < 60 ? `${secOpt}s` : `${secOpt / 60}m`}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <ToggleRow label="Biometric Lock for Keys / Vault" value={sec.biometricVaultLock} onChange={(v) => void toggleBiometric("biometricVaultLock", v)} />
        <ToggleRow label="Hide App Preview in Recents (FLAG_SECURE)" value={sec.hideRecentsPreview} onChange={(v) => updateSection("security", { hideRecentsPreview: v })} />
        <ToggleRow
          label="Risk Guard"
          sub="Blocks rm -rf, dd, mkfs without confirmation"
          value={sec.riskGuardEnabled}
          onChange={(v) => {
            if (!v) {
              Alert.alert("Disable Risk Guard?", "Destructive commands will run without confirmation warnings.", [
                { text: "Keep ON", style: "cancel" },
                { text: "Disable", style: "destructive", onPress: () => updateSection("security", { riskGuardEnabled: false }) },
              ]);
            } else {
              updateSection("security", { riskGuardEnabled: true });
            }
          }}
        />
        <ToggleRow label="Save Command History" sub="Sensitive commands are auto-excluded" value={sec.saveCommandHistory} onChange={(v) => updateSection("security", { saveCommandHistory: v })} />
        <TouchableOpacity
          style={st.dangerBtn}
          onPress={() =>
            Alert.alert("Clear Command History", "Delete all saved terminal history?", [
              { text: "Cancel", style: "cancel" },
              { text: "Clear", style: "destructive", onPress: () => void clearCommandHistory().then(() => Alert.alert("Cleared", "Command history deleted.")) },
            ])
          }
        >
          <Text style={st.dangerTxt}>Clear Command History</Text>
        </TouchableOpacity>
        <Text style={st.noteTxt}>Secret redaction before AI/exports is permanently enabled.</Text>
      </View>

      {/* 6. AI (GEMINI) */}
      <SectionHeader title="6. AI (GEMINI)" section="ai" onReset={resetSection} />
      <View style={st.card}>
        <ToggleRow label="Enable Gemini AI Features" value={ai.enabled} onChange={(v) => updateSection("ai", { enabled: v })} />
        <Text style={st.tinyLbl}>Gemini API Key (stored only in SecureStore)</Text>
        <TextInput value={apiKeyIn} onChangeText={setApiKeyIn} placeholder="AIza..." placeholderTextColor={C.dim} secureTextEntry style={st.inp} autoCapitalize="none" />
        <TouchableOpacity style={st.primaryBtn} disabled={testingKey} onPress={() => void testGeminiKey()}>
          <Text style={st.chipTxt}>{testingKey ? "Testing..." : "Save & Test Key"}</Text>
        </TouchableOpacity>
        {keyStatus ? <Text style={[st.noteTxt, { color: "#C084FC", marginTop: 6 }]}>{keyStatus}</Text> : null}
        <Text style={st.noteTxt}>Secrets are always redacted before sending any data to Gemini.</Text>
      </View>

      {/* 7. HIGHLIGHTING & SNIPPETS */}
      <SectionHeader title="7. HIGHLIGHTING & SNIPPETS" section="highlighting" onReset={resetSection} />
      <View style={st.card}>
        <ToggleRow label="Snippet Variable Prompts" sub="Prompt for {{ask:name}} before running" value={hl.snippetVariablePrompts} onChange={(v) => updateSection("highlighting", { snippetVariablePrompts: v })} />
        <Text style={st.subLbl}>Keyword Highlight Rules</Text>
        <View style={st.chipRow}>
          <TextInput placeholder="Regex / word (e.g. TIMEOUT)" placeholderTextColor={C.dim} value={kwInput} onChangeText={setKwInput} style={[st.inp, { flex: 1, marginBottom: 0 }]} autoCapitalize="none" />
          <TouchableOpacity
            style={st.addBtn}
            onPress={() => {
              const pat = kwInput.trim();
              if (!pat) return;
              updateSection("highlighting", {
                keywordRules: [...hl.keywordRules, { id: String(Date.now()), pattern: pat, color: "35", enabled: true }],
              });
              setKwInput("");
            }}
          >
            <Text style={st.chipTxt}>Add</Text>
          </TouchableOpacity>
        </View>
        <View style={[st.wrapChips, { marginTop: 8 }]}>
          {hl.keywordRules.map((r) => (
            <TouchableOpacity
              key={r.id}
              onPress={() => updateSection("highlighting", { keywordRules: hl.keywordRules.filter((x) => x.id !== r.id) })}
              style={st.chip}
            >
              <Text style={st.chipTxt}>{r.pattern} ✕</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* 8. NOTIFICATIONS */}
      <SectionHeader title="8. NOTIFICATIONS" section="notifications" onReset={resetSection} />
      <View style={st.card}>
        <ToggleRow label="Long-Running Command Alert" value={notif.longCommandAlert} onChange={(v) => updateSection("notifications", { longCommandAlert: v })} />
        <Text style={st.tinyLbl}>Minimum Duration Threshold (seconds)</Text>
        <TextInput keyboardType="numeric" value={String(notif.longCommandMinSec)} onChangeText={(v) => updateSection("notifications", { longCommandMinSec: Math.max(3, Number(v) || 15) })} style={st.inp} />
        <ToggleRow label="Disconnect / Reconnect Alerts" value={notif.connectionStateAlerts} onChange={(v) => updateSection("notifications", { connectionStateAlerts: v })} />
      </View>

      {/* 9. BACKUP & DATA */}
      <SectionHeader title="9. BACKUP & DATA" />
      <View style={st.card}>
        <Text style={st.noteTxt}>SSH keys are not included in backups.</Text>
        <TextInput placeholder="Backup passphrase (min 6 chars)" placeholderTextColor={C.dim} secureTextEntry value={bakPass} onChangeText={setBakPass} style={[st.inp, { marginTop: 8 }]} />
        <View style={st.chipRow}>
          <TouchableOpacity
            style={[st.primaryBtn, { flex: 1 }]}
            onPress={async () => {
              try {
                await exportEncryptedBackup(bakPass);
                Alert.alert("Exported", "Encrypted hosts, snippets & settings backup shared.");
              } catch (e) {
                Alert.alert("Export Error", e instanceof Error ? e.message : "Failed");
              }
            }}
          >
            <Text style={st.chipTxt}>Export Backup</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[st.chip, { flex: 1, alignItems: "center", justifyContent: "center" }]}
            onPress={async () => {
              try {
                const res = await importEncryptedBackup(bakPass);
                Alert.alert("Restored", `Imported ${res.hosts} hosts & ${res.snippets} snippets + settings.`);
              } catch (e) {
                Alert.alert("Restore Error", e instanceof Error ? e.message : "Failed");
              }
            }}
          >
            <Text style={st.chipTxt}>Restore Backup</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={[st.dangerBtn, { marginTop: 10 }]}
          onPress={() =>
            Alert.alert("Clear All Data?", "This resets settings, clears command history, and removes Gemini key.", [
              { text: "Cancel", style: "cancel" },
              {
                text: "Continue",
                style: "destructive",
                onPress: () =>
                  Alert.alert("Final Confirm", "Are you 100% sure?", [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Wipe",
                      style: "destructive",
                      onPress: async () => {
                        await clearCommandHistory();
                        await SecureStorage.deleteSecret(SecureStorage.geminiApiKey());
                        setApiKeyIn("");
                        resetSection("terminal");
                        resetSection("selection");
                        resetSection("keyboard");
                        resetSection("connection");
                        resetSection("security");
                        resetSection("ai");
                        resetSection("highlighting");
                        resetSection("notifications");
                        Alert.alert("Done", "Settings, history & API key cleared.");
                      },
                    },
                  ]),
              },
            ])
          }
        >
          <Text style={st.dangerTxt}>Clear All Data</Text>
        </TouchableOpacity>
      </View>

      {/* 10. ABOUT */}
      <SectionHeader title="10. ABOUT" />
      <View style={st.card}>
        <Text style={st.rowLbl}>MshellMate v1.0.0</Text>
        <Text style={st.rowSub}>Created by Ayush Pandey (@AYUSH-PANDEY023)</Text>
        <View style={[st.chipRow, { marginTop: 10 }]}>
          <TouchableOpacity style={[st.chip, { flex: 1, alignItems: "center" }]} onPress={() => void exportDebugLogs()}>
            <Text style={st.chipTxt}>Export Redacted Logs</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[st.chip, { flex: 1, alignItems: "center" }]} onPress={() => void Linking.openURL("https://github.com/AYUSH-PANDEY023/mshellmate/issues")}>
            <Text style={st.chipTxt}>Report Issue</Text>
          </TouchableOpacity>
        </View>
        <View style={[st.chipRow, { marginTop: 8 }]}>
          <TouchableOpacity style={[st.chip, { flex: 1, alignItems: "center" }]} onPress={() => Alert.alert("Open-Source Licenses", "React Native, Expo, xterm.js (MIT), JSch (BSD), BouncyCastle (MIT).")}>
            <Text style={st.chipTxt}>Licenses</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[st.chip, { flex: 1, alignItems: "center" }]} onPress={() => Alert.alert("Privacy Policy", "All credentials & SSH keys stay locally on-device in Android Keystore / SecureStore. Secrets are redacted before any Gemini AI call.")}>
            <Text style={st.chipTxt}>Privacy Policy</Text>
          </TouchableOpacity>
        </View>
      </View>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { padding: 14, paddingBottom: 36 },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  backBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  backTxt: { color: "#C084FC", fontSize: 12, fontWeight: "700" },
  pageTitle: { color: C.text, fontSize: 18, fontWeight: "800" },
  secHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 14, marginBottom: 6 },
  secTitle: { color: C.mute, fontSize: 11, fontWeight: "800", letterSpacing: 0.8 },
  resetBtn: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  resetTxt: { color: "#C084FC", fontSize: 10, fontWeight: "700" },
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 12, gap: 6 },
  previewBox: { borderWidth: 1, borderColor: C.line, borderRadius: 8, padding: 10, marginBottom: 6 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 5 },
  rowLbl: { color: C.text, fontSize: 13, fontWeight: "600" },
  rowSub: { color: C.dim, fontSize: 11, marginTop: 1 },
  subLbl: { color: C.mute, fontSize: 11, fontWeight: "700", marginTop: 6 },
  tinyLbl: { color: C.dim, fontSize: 10, fontFamily: "monospace", marginBottom: 3 },
  chipRow: { flexDirection: "row", gap: 6, alignItems: "center" },
  wrapChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: C.inset, borderWidth: 1, borderColor: C.line },
  chipOn: { backgroundColor: C.accentBg, borderColor: C.accent },
  chipTxt: { color: C.text, fontSize: 11, fontWeight: "700" },
  stepBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, backgroundColor: C.inset, borderWidth: 1, borderColor: C.line },
  sliderVal: { flex: 1, alignItems: "center" },
  inp: { backgroundColor: C.inset, color: C.text, borderWidth: 1, borderColor: C.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, fontFamily: "monospace", marginBottom: 6 },
  addBtn: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, backgroundColor: C.accent },
  primaryBtn: { paddingVertical: 10, borderRadius: 8, backgroundColor: C.accent, alignItems: "center" },
  dangerBtn: { paddingVertical: 9, borderRadius: 8, backgroundColor: "rgba(239,68,68,0.12)", borderWidth: 1, borderColor: "rgba(239,68,68,0.4)", alignItems: "center", marginTop: 4 },
  dangerTxt: { color: C.bad, fontSize: 12, fontWeight: "700" },
  noteTxt: { color: C.mute, fontSize: 11, marginTop: 2 },
});
