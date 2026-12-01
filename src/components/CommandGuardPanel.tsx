import React, { useState } from "react";
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { analyzeCommandRisk, explainCommandWithGemini } from "@/services/commandGuardService";

interface Props {
  onRunCommand: (cmd: string) => void;
}

export const CommandGuardPanel: React.FC<Props> = ({ onRunCommand }) => {
  const [cmd, setCmd] = useState("");
  const [explanation, setExplanation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const report = analyzeCommandRisk(cmd);

  const onExplain = async () => {
    if (!cmd.trim()) return;
    try {
      setBusy(true);
      setExplanation(await explainCommandWithGemini(cmd));
    } catch (e) {
      setExplanation(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onExecute = () => {
    const clean = cmd.trim();
    if (!clean) return;
    if (report.risky) {
      Alert.alert(
        `${report.level === "critical" ? "Critical" : "Warning"}: Risky Command`,
        `${report.reasons.join("\n")}\n\nDry-run tip: ${report.dryRunHint}`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Run Anyway", style: "destructive", onPress: () => onRunCommand(clean) },
        ]
      );
      return;
    }
    onRunCommand(clean);
  };

  return (
    <View>
      <TextInput
        placeholder="Paste command to inspect before running..."
        placeholderTextColor="#64748B"
        value={cmd}
        onChangeText={(v) => { setCmd(v); setExplanation(null); }}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.inp}
      />

      {cmd.trim() ? (
        <View style={[styles.badgeBox, report.level === "critical" ? styles.crit : report.level === "warning" ? styles.warn : styles.safe]}>
          <Text style={styles.badgeTitle}>RISK LEVEL: {report.level.toUpperCase()}</Text>
          {report.reasons.map((r, i) => (
            <Text key={i} style={styles.badgeBody}>• {r}</Text>
          ))}
          <Text style={styles.hint}>Tip: {report.dryRunHint}</Text>
        </View>
      ) : null}

      <View style={styles.row}>
        <TouchableOpacity style={[styles.btn, { backgroundColor: "#A855F7" }]} disabled={busy} onPress={() => void onExplain()}>
          <Text style={styles.btnTxt}>{busy ? "Analyzing..." : "Explain with Gemini"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.btn} onPress={onExecute}>
          <Text style={styles.btnTxt}>Run in Terminal</Text>
        </TouchableOpacity>
      </View>

      {explanation ? (
        <View style={styles.outBox}>
          <Text selectable style={styles.outTxt}>{explanation}</Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  inp: { backgroundColor: "#121218", color: "#FFF", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 8, padding: 10, marginBottom: 8, fontFamily: "monospace", fontSize: 12 },
  badgeBox: { borderRadius: 8, padding: 10, marginBottom: 8, borderWidth: 1 },
  crit: { backgroundColor: "#2A0F14", borderColor: "#EF4444" },
  warn: { backgroundColor: "#291E0A", borderColor: "#F59E0B" },
  safe: { backgroundColor: "#0A2218", borderColor: "#22C55E" },
  badgeTitle: { color: "#FFF", fontSize: 11, fontWeight: "700", marginBottom: 4 },
  badgeBody: { color: "#E2E8F0", fontSize: 11, marginBottom: 2 },
  hint: { color: "#94A3B8", fontSize: 11, fontFamily: "monospace", marginTop: 4 },
  row: { flexDirection: "row", gap: 8 },
  btn: { flex: 1, paddingVertical: 9, borderRadius: 8, backgroundColor: "#1E1E24", alignItems: "center" },
  btnTxt: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  outBox: { backgroundColor: "#0B0B0F", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 8, padding: 10, marginTop: 10 },
  outTxt: { color: "#E2E8F0", fontSize: 12, lineHeight: 18 },
});
