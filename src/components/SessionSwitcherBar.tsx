import React from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useAppStore } from "@/store/useAppStore";

export const SessionSwitcherBar: React.FC = () => {
  const { sessions, activeSessionId, setActiveSession } = useAppStore();
  const connected = sessions.filter((s) => s.status === "connected");
  if (connected.length === 0) return null;

  return (
    <View style={st.wrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.row}>
        {connected.map((s) => {
          const active = s.sessionId === activeSessionId;
          return (
            <TouchableOpacity
              key={s.sessionId}
              onPress={() => setActiveSession(s.sessionId)}
              style={[st.pill, active && st.pillOn]}
            >
              <View style={[st.dot, { backgroundColor: active ? "#22C55E" : "#525866" }]} />
              <Text numberOfLines={1} style={[st.txt, active && st.txtOn]}>
                {s.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
};

const st = StyleSheet.create({
  wrap: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4, backgroundColor: "#050507" },
  row: { gap: 6, alignItems: "center" },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "#0C0C10",
    borderWidth: 1,
    borderColor: "#1B1B22",
  },
  pillOn: {
    backgroundColor: "rgba(168,85,247,0.14)",
    borderColor: "rgba(168,85,247,0.5)",
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  txt: { color: "#8A8F98", fontSize: 11, fontWeight: "600", maxWidth: 140 },
  txtOn: { color: "#F8FAFC", fontWeight: "700" },
});
