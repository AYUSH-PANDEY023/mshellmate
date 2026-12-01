import * as Clipboard from "expo-clipboard";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, ScrollView, StyleSheet, Text, TouchableOpacity, View, Modal, TextInput } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { TerminalThemeName } from "@/types/ssh";

interface Props {
  sessionId: string;
  incomingData: string | null;
  fontSize: number;
  theme: TerminalThemeName;
  onInput: (data: string) => void;
  onResize: (cols: number, rows: number) => void;
  onFontSizeChange: (size: number) => void;
}

const THEMES: Record<TerminalThemeName, { background: string; foreground: string; cursor: string }> = {
  amoled: { background: "#000000", foreground: "#F8FAFC", cursor: "#A855F7" },
  dracula: { background: "#0B0B0F", foreground: "#F8F8F2", cursor: "#F472B6" },
  tokyoNight: { background: "#050507", foreground: "#E2E8F0", cursor: "#A855F7" },
};

const EXTRA_KEYS = [
  { label: "Esc", seq: "\x1b" },
  { label: "Tab", seq: "\t" },
  { label: "Ctrl", seq: "__CTRL__" },
  { label: "Alt", seq: "__ALT__" },
  { label: "←", seq: "\x1b[D" },
  { label: "↓", seq: "\x1b[B" },
  { label: "↑", seq: "\x1b[A" },
  { label: "→", seq: "\x1b[C" },
  { label: "|", seq: "|" },
  { label: "~", seq: "~" },
  { label: "/", seq: "/" },
  { label: "-", seq: "-" },
] as const;

export const TerminalWebView: React.FC<Props> = ({
  incomingData,
  fontSize,
  theme,
  onInput,
  onResize,
  onFontSizeChange,
}) => {
  const webRef = useRef<WebView>(null);
  const [kbOpen, setKbOpen] = useState(false);
  const [copyText, setCopyText] = useState<string | null>(null);
  const [selRange, setSelRange] = useState<{ start: number; end: number } | undefined>(undefined);
  const [ctrlOn, setCtrlOn] = useState(false);
  const [altOn, setAltOn] = useState(false);

  useEffect(() => {
    const s1 = Keyboard.addListener("keyboardDidShow", () => setKbOpen(true));
    const s2 = Keyboard.addListener("keyboardDidHide", () => setKbOpen(false));
    return () => { s1.remove(); s2.remove(); };
  }, []);

  const html = useMemo(() => {
    const palette = THEMES[theme];
    const t = JSON.stringify(palette);
    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/xterm@5.3.0/css/xterm.min.css" />
  <style>
    html,body,#term{margin:0;padding:0;width:100%;height:100%;background:${palette.background};overflow:hidden;touch-action:none;}
    .xterm{padding:2px 4px;}
  </style>
</head>
<body>
  <div id="term"></div>
  <script src="https://cdn.jsdelivr.net/npm/xterm@5.3.0/lib/xterm.min.js">
  function dumpTermBuffer() {
    try {
      var buf = term.buffer.active;
      var total = buf.length;
      var start = Math.max(0, total - 250);
      var lines = [];
      for (var i = start; i < total; i++) {
        var ln = buf.getLine(i);
        if (ln) lines.push(ln.translateToString(true));
      }
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      return lines.join("\n");
    } catch (e) { return ""; }
  }
  window.__openCopyMode = function() {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: "openCopy", text: dumpTermBuffer() }));
  };
  document.addEventListener("contextmenu", function(ev) { ev.preventDefault(); return false; });
  var lpTimer = null, lpX = 0, lpY = 0;
  document.addEventListener("touchstart", function(ev) {
    if (ev.touches.length !== 1) { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } return; }
    lpX = ev.touches[0].clientX;
    lpY = ev.touches[0].clientY;
    lpTimer = setTimeout(function() {
      lpTimer = null;
      window.__openCopyMode();
    }, 520);
  }, { passive: true });
  document.addEventListener("touchmove", function(ev) {
    if (!lpTimer || !ev.touches.length) return;
    if (Math.abs(ev.touches[0].clientX - lpX) > 10 || Math.abs(ev.touches[0].clientY - lpY) > 10) {
      clearTimeout(lpTimer); lpTimer = null;
    }
  }, { passive: true });
  document.addEventListener("touchend", function() { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } }, { passive: true });
  document.addEventListener("touchcancel", function() { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } }, { passive: true });

</script>
  <script src="https://cdn.jsdelivr.net/npm/xterm-addon-fit@0.8.0/lib/xterm-addon-fit.min.js"></script>
  <script>
    const el = document.getElementById('term');
    const term = new Terminal({ cursorBlink: true, fontSize: ${fontSize}, fontFamily: 'monospace', scrollback: 5000, theme: ${t} });
    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    const post = (obj) => window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(obj));
    const doFit = () => {
      try {
        fitAddon.fit();
        if (term.cols > 0 && term.rows > 0) post({ type: 'resize', cols: term.cols, rows: term.rows });
      } catch (e) {}
    };
    doFit();
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => requestAnimationFrame(doFit)).observe(el);
    }
    window.addEventListener('resize', doFit);
    term.onData((data) => post({ type: 'input', data }));

    // Pinch-to-zoom font size
    let pinchStartDist = 0;
    let pinchStartFont = ${fontSize};
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchStartDist = Math.hypot(dx, dy);
        pinchStartFont = term.options.fontSize || 12;
      }
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinchStartDist > 0) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const next = Math.max(9, Math.min(22, Math.round(pinchStartFont * (dist / pinchStartDist))));
        if (next !== term.options.fontSize) {
          term.options.fontSize = next;
          doFit();
          post({ type: 'fontSize', size: next });
        }
      }
    }, { passive: true });
    el.addEventListener('touchend', () => { pinchStartDist = 0; }, { passive: true });

    window.__writeTerm = (d) => term.write(d);
    window.__setFontSize = (fs) => { term.options.fontSize = fs; doFit(); };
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

  const sendWithModifiers = (raw: string) => {
    let out = raw;
    if (ctrlOn && raw.length === 1) {
      const code = raw.toUpperCase().charCodeAt(0) - 64;
      if (code >= 1 && code <= 26) out = String.fromCharCode(code);
      setCtrlOn(false);
    } else if (altOn) {
      out = "\x1b" + raw;
      setAltOn(false);
    }
    onInput(out);
  };

  const handleMessage = (e: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(e.nativeEvent.data) as { type?: string; data?: string; cols?: number; rows?: number; size?: number };
      if (msg.type === "input" && typeof msg.data === "string") sendWithModifiers(msg.data);
      else if (msg.type === "resize" && typeof msg.cols === "number" && typeof msg.rows === "number") onResize(msg.cols, msg.rows);
      else if (msg.type === "fontSize" && typeof msg.size === "number") onFontSizeChange(msg.size);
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
      {kbOpen ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" style={styles.extraBar} contentContainerStyle={styles.extraContent}>
          <TouchableOpacity style={styles.keyBtn} onPress={() => { setSelRange(undefined); webRef.current?.injectJavaScript("window.__openCopyMode && window.__openCopyMode(); true;"); }}><Text style={[styles.keyText, { color: "#C084FC" }]}>Copy</Text></TouchableOpacity>
          <TouchableOpacity style={styles.keyBtn} onPress={async () => { const clip = await Clipboard.getStringAsync(); if (clip) onInput(clip); }}><Text style={[styles.keyText, { color: "#22C55E" }]}>Paste</Text></TouchableOpacity>
          {EXTRA_KEYS.map((k) => {
            const active = (k.seq === "__CTRL__" && ctrlOn) || (k.seq === "__ALT__" && altOn);
            return (
              <TouchableOpacity
                key={k.label}
                style={[styles.keyBtn, active && styles.keyActive]}
                onPress={() => {
                  if (k.seq === "__CTRL__") setCtrlOn((v) => !v);
                  else if (k.seq === "__ALT__") setAltOn((v) => !v);
                  else sendWithModifiers(k.seq);
                }}
              >
                <Text style={styles.keyText}>{k.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      ) : null}
    
      <Modal visible={copyText !== null} animationType="fade" transparent onRequestClose={() => setCopyText(null)}>
        <View style={{ flex: 1, backgroundColor: "rgba(5,5,7,0.96)", padding: 14, paddingTop: 42 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 6 }}>
            <Text style={{ color: "#F8FAFC", fontSize: 14, fontWeight: "700", flex: 1 }}>Select & Copy</Text>
            <TouchableOpacity
              onPress={() => {
                const len = (copyText ?? "").length;
                setSelRange({ start: 0, end: len });
              }}
              style={{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 6, backgroundColor: "#1B1B22" }}
            >
              <Text style={{ color: "#E2E8F0", fontSize: 11, fontWeight: "700" }}>Select All</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={async () => {
                await Clipboard.setStringAsync(copyText ?? "");
                setCopyText(null);
              }}
              style={{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 6, backgroundColor: "#A855F7" }}
            >
              <Text style={{ color: "#FFF", fontSize: 11, fontWeight: "700" }}>Copy All</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={async () => {
                const clip = await Clipboard.getStringAsync();
                if (clip) onInput(clip);
                setCopyText(null);
              }}
              style={{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 6, backgroundColor: "#1B1B22" }}
            >
              <Text style={{ color: "#22C55E", fontSize: 11, fontWeight: "700" }}>Paste</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setCopyText(null)} style={{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 6, backgroundColor: "#1B1B22" }}>
              <Text style={{ color: "#C084FC", fontSize: 11, fontWeight: "700" }}>Done</Text>
            </TouchableOpacity>
          </View>
          <Text style={{ color: "#8A8F98", fontSize: 11, marginBottom: 8 }}>Long-press any word to drag handles, or tap Select All / Copy All.</Text>
          <TextInput
            multiline
            editable={false}
            scrollEnabled
            selectTextOnFocus
            selection={selRange}
            onSelectionChange={(e) => setSelRange(e.nativeEvent.selection)}
            value={copyText ?? ""}
            style={{
              flex: 1,
              backgroundColor: "#0C0C10",
              color: "#E2E8F0",
              borderWidth: 1,
              borderColor: "#1B1B22",
              borderRadius: 10,
              padding: 10,
              fontFamily: "monospace",
              fontSize: 12,
              textAlignVertical: "top",
            }}
          />
        </View>
      </Modal>
</View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  webview: { flex: 1, backgroundColor: "transparent" },
  extraBar: { height: 36, maxHeight: 36, backgroundColor: "#0B0B0F", borderTopWidth: 1, borderTopColor: "#1E1E24" },
  extraContent: { alignItems: "center", paddingHorizontal: 4 },
  keyBtn: { height: 28, minWidth: 34, justifyContent: "center", alignItems: "center", paddingHorizontal: 9, marginHorizontal: 2, backgroundColor: "#121218", borderRadius: 6, borderWidth: 1, borderColor: "#1E1E24" },
  keyActive: { backgroundColor: "#A855F7", borderColor: "#A855F7" },
  keyText: { color: "#F8FAFC", fontSize: 11, fontWeight: "700", fontFamily: "monospace" },
});
