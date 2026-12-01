import React, { useState } from "react";
import { LayoutChangeEvent, StyleSheet, Text, View } from "react-native";

interface Props {
  label: string;
  valueText: string;
  data: number[];
  maxVal?: number;
  color: string;
}

export const SparklineChart: React.FC<Props> = ({ label, valueText, data, maxVal = 100, color }) => {
  const [width, setWidth] = useState(0);

  const onLayout = (e: LayoutChangeEvent) => {
    const next = Math.floor(e.nativeEvent.layout.width);
    if (next > 0 && next !== width) setWidth(next);
  };

  const count = Math.max(data.length, 1);
  const gap = 2;
  const barWidth = width > 0 ? Math.max(3, Math.floor((width - gap * (count - 1)) / count)) : 6;
  const ceiling = Math.max(maxVal, ...data, 1);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.value, { color }]}>{valueText}</Text>
      </View>
      <View style={styles.plot} onLayout={onLayout}>
        {data.map((pt, idx) => {
          const pct = Math.max(0.06, Math.min(1, pt / ceiling));
          return (
            <View
              key={idx}
              style={{
                width: barWidth,
                height: Math.round(pct * 42),
                backgroundColor: color,
                opacity: 0.35 + (idx / count) * 0.65,
                borderRadius: 2,
                marginRight: idx === count - 1 ? 0 : gap,
              }}
            />
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#121218",
    borderWidth: 1,
    borderColor: "#1E1E24",
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  label: { color: "#94A3B8", fontSize: 11, fontWeight: "700", letterSpacing: 0.4 },
  value: { fontSize: 12, fontWeight: "700", fontFamily: "monospace" },
  plot: {
    height: 44,
    flexDirection: "row",
    alignItems: "flex-end",
    overflow: "hidden",
    backgroundColor: "#09090D",
    borderRadius: 6,
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
});
