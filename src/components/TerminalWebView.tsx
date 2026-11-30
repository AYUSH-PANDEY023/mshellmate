import React, { useEffect, useMemo, useRef } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { TerminalThemeName } from "@/types/ssh";

interface Props {
  sessionId: string;
  incomingData: string | null;
  fontSize: number;
  theme: TerminalThemeName;
  onInput: (data: string) => void;
  onResize: (cols: number, rows: number) => void;
}

const THEMES: Record<TerminalThemeName, Record<string, string>> = {
  amoled: { background: "#000000", foreground: "#F8FAFC", cursor: "#A855F7" },
  dracula: { background: "#282A36", foreground: "#F8F8F2", cursor: "#FF79C6" },
  tokyoNight: { background: "#1A1B26", foreground: "#C0CAF5", cursor: "#7AA2F7" },
};

const EXTRA_KEYS = [
  { label: "ESC", seq: "\x1b" },
  { label: "TAB", seq: "\t" },
  { label: "CTRL-C", seq: "\x03" },
  { label: "CTRL-D", seq: "\x04" },
  { label: "↑", seq: "\x1b[A" },
  { label: "↓", seq: "\x1b[B" },
  { label: "←", seq: "\x1b[D" },
  { label: "→", seq: "\x1b[C" },
  { label: "|", seq: "|" },
  { label: "~", seq: "~" },
  { label: "/", seq: "/" },
];

export const TerminalWebView: React.FC<Props> = ({
  incomingData,
  fontSize,
  theme,
  onInput,
  onResize,
}) => {
  const webRef = useRef<WebView>(null);

  const html = useMemo(() => {
    const t = JSON.stringify(THEMES[theme]);
    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/xterm@5.3.0/css/xterm.min.css" />
  <style>html,body,#term{margin:0;padding:0;width:100%;height:100%;background:${THEMES[theme].background};overflow:hidden;}</style>
</head>
<body>
  <div id="term"></div>
  <script src="https://cdn.jsdelivr.net/npm/xterm@5.3.0/lib/xterm.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/xterm-addon-fit@0.8.0/lib/xterm-addon-fit.min.js"></script>
  <script>
    const term = new Terminal({ cursorBlink: true, fontSize: ${fontSize}, scrollback: 5000, theme: ${t} });
    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open(document.getElementById('term'));
    fitAddon.fit();
    const post = (obj) => window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(obj));
    post({ type: 'resize', cols: term.cols, rows: term.rows });
    term.onData((data) => post({ type: 'input', data }));
    window.addEventListener('resize', () => {
      fitAddon.fit();
      post({ type: 'resize', cols: term.cols, rows: term.rows });
    });
    window.__writeTerm = (d) => term.write(d);
    window.__setFontSize = (fs) => { term.options.fontSize = fs; fitAddon.fit(); post({ type: 'resize', cols: term.cols, rows: term.rows }); };
  </script>
</body>
</html>`;
  }, [theme]);

  useEffect(() => {
    if (incomingData) {
      webRef.current?.injectJavaScript(`window.__writeTerm(${JSON.stringify(incomingData)}); true;`);
    }
  }, [incomingData]);

  useEffect(() => {
    webRef.current?.injectJavaScript(`window.__setFontSize(${fontSize}); true;`);
  }, [fontSize]);

  const handleMessage = (e: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(e.nativeEvent.data);
      if (msg.type === "input") onInput(msg.data);
      else if (msg.type === "resize") onResize(msg.cols, msg.rows);
    } catch {}
  };

  return (
    <View style={styles.container}>
      <WebView
        ref={webRef}
        source={{ html }}
        onMessage={handleMessage}
        style={styles.webview}
        originWhitelist={["*"]}
        keyboardDisplayRequiresUserAction={false}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.extraBar}>
        {EXTRA_KEYS.map((k) => (
          <TouchableOpacity key={k.label} style={styles.keyBtn} onPress={() => onInput(k.seq)}>
            <Text style={styles.keyText}>{k.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  webview: { flex: 1, backgroundColor: "transparent" },
  extraBar: { maxHeight: 44, backgroundColor: "#0F172A", borderTopWidth: 1, borderTopColor: "#1E293B", paddingHorizontal: 6 },
  keyBtn: { justifyContent: "center", alignItems: "center", paddingHorizontal: 12, marginVertical: 5, marginHorizontal: 3, backgroundColor: "#1E293B", borderRadius: 6 },
  keyText: { color: "#E2E8F0", fontSize: 12, fontWeight: "700" },
});
