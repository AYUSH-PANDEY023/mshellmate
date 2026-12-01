import * as Clipboard from "expo-clipboard";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Keyboard, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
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

const THEMES: Record<TerminalThemeName, { background: string; foreground: string; cursor: string; selectionBackground: string }> = {
  amoled: { background: "#000000", foreground: "#F8FAFC", cursor: "#A855F7", selectionBackground: "rgba(168,85,247,0.38)" },
  dracula: { background: "#0B0B0F", foreground: "#F8F8F2", cursor: "#F472B6", selectionBackground: "rgba(244,114,182,0.35)" },
  tokyoNight: { background: "#050507", foreground: "#E2E8F0", cursor: "#A855F7", selectionBackground: "rgba(168,85,247,0.38)" },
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
  const [ctrlOn, setCtrlOn] = useState(false);
  const [altOn, setAltOn] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 1600);
  };

  useEffect(() => {
    const s1 = Keyboard.addListener("keyboardDidShow", () => setKbOpen(true));
    const s2 = Keyboard.addListener("keyboardDidHide", () => setKbOpen(false));
    return () => {
      s1.remove();
      s2.remove();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const triggerPasteFromClipboard = async () => {
    const clip = await Clipboard.getStringAsync();
    if (!clip) {
      showToast("Clipboard empty");
      return;
    }
    const doSend = () => {
      webRef.current?.injectJavaScript(`window.__pasteText && window.__pasteText(${JSON.stringify(clip)}); true;`);
    };
    if (/[\r\n]/.test(clip)) {
      const lines = clip.split(/\r?\n/).length;
      Alert.alert(
        "Multi-line Paste",
        `Paste ${lines} lines into terminal?`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Paste", onPress: doSend },
        ]
      );
    } else {
      doSend();
    }
  };

  const html = useMemo(() => {
    const palette = THEMES[theme];
    const t = JSON.stringify(palette);
    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/xterm@5.3.0/css/xterm.min.css" />
  <style>
    html,body,#term,.xterm,.xterm-screen{
      margin:0;padding:0;width:100%;height:100%;background:${palette.background};
      overflow:hidden;touch-action:none;
      -webkit-user-select:none;user-select:none;-webkit-touch-callout:none;
    }
    .xterm{padding:2px 4px;box-sizing:border-box;}
    #sel-menu{
      position:fixed;z-index:9999;display:none;flex-direction:row;align-items:center;
      background:#16161E;border:1px solid #2E2E3A;border-radius:999px;
      padding:3px 4px;gap:2px;box-shadow:0 6px 20px rgba(0,0,0,0.65);
    }
    .sel-btn{
      background:transparent;border:none;color:#F8FAFC;font-family:system-ui,-apple-system,sans-serif;
      font-size:11px;font-weight:700;letter-spacing:0.4px;padding:6px 11px;border-radius:999px;
      cursor:pointer;
    }
    .sel-btn:active{background:#A855F7;color:#FFF;}
    .sel-sep{width:1px;height:14px;background:#2E2E3A;}
    .sel-handle{
      position:fixed;z-index:9998;display:none;width:24px;height:24px;touch-action:none;
    }
    .sel-drop{
      width:16px;height:16px;background:#22C55E;border:2px solid #050507;
      box-shadow:0 2px 8px rgba(0,0,0,0.5);
    }
    #handle-start .sel-drop{border-radius:50% 50% 0 50%;transform:translate(2px,2px) rotate(45deg);}
    #handle-end .sel-drop{border-radius:50% 50% 50% 0;transform:translate(4px,2px) rotate(-45deg);}
  </style>
</head>
<body>
  <div id="term"></div>
  <div id="handle-start" class="sel-handle"><div class="sel-drop"></div></div>
  <div id="handle-end" class="sel-handle"><div class="sel-drop"></div></div>
  <div id="sel-menu">
    <button id="btn-copy" class="sel-btn">COPY</button>
    <div id="sep-1" class="sel-sep"></div>
    <button id="btn-all" class="sel-btn">SELECT ALL</button>
    <div id="sep-2" class="sel-sep"></div>
    <button id="btn-paste" class="sel-btn">PASTE</button>
  </div>

  <script src="https://cdn.jsdelivr.net/npm/xterm@5.3.0/lib/xterm.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/xterm-addon-fit@0.8.0/lib/xterm-addon-fit.min.js"></script>
  <script>
    const el = document.getElementById('term');
    const menu = document.getElementById('sel-menu');
    const btnCopy = document.getElementById('btn-copy');
    const btnAll = document.getElementById('btn-all');
    const btnPaste = document.getElementById('btn-paste');
    const sep1 = document.getElementById('sep-1');
    const sep2 = document.getElementById('sep-2');
    const hStart = document.getElementById('handle-start');
    const hEnd = document.getElementById('handle-end');

    const term = new Terminal({
      cursorBlink: true,
      fontSize: ${fontSize},
      fontFamily: 'monospace',
      scrollback: 5000,
      theme: ${t}
    });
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

    // Block Android native contextmenu
    document.addEventListener('contextmenu', (ev) => { ev.preventDefault(); return false; }, true);

    // Selection state (buffer coordinates)
    let selState = null; // { start: {col, row}, end: {col, row} }

    function getCellMetrics() {
      const screen = el.querySelector('.xterm-screen') || el;
      const rect = screen.getBoundingClientRect();
      const cw = rect.width / Math.max(1, term.cols);
      const ch = rect.height / Math.max(1, term.rows);
      return { rect, cw, ch };
    }

    function clientToCell(cx, cy) {
      const { rect, cw, ch } = getCellMetrics();
      const col = Math.max(0, Math.min(term.cols - 1, Math.floor((cx - rect.left) / cw)));
      const viewRow = Math.max(0, Math.min(term.rows - 1, Math.floor((cy - rect.top) / ch)));
      const row = term.buffer.active.viewportY + viewRow;
      return { col, row };
    }

    function cellToClient(col, row) {
      const { rect, cw, ch } = getCellMetrics();
      const viewRow = row - term.buffer.active.viewportY;
      return {
        x: rect.left + col * cw,
        y: rect.top + viewRow * ch,
        cw,
        ch,
        visible: viewRow >= 0 && viewRow < term.rows
      };
    }

    function cmpPos(a, b) {
      return a.row !== b.row ? a.row - b.row : a.col - b.col;
    }

    function applySelection(a, b) {
      const start = cmpPos(a, b) <= 0 ? a : b;
      const end = cmpPos(a, b) <= 0 ? b : a;
      const len = (end.row - start.row) * term.cols + (end.col - start.col) + 1;
      term.select(start.col, start.row, Math.max(1, len));
      selState = { start, end };
    }

    function positionHandles() {
      if (!selState) { hStart.style.display = 'none'; hEnd.style.display = 'none'; return; }
      const p1 = cellToClient(selState.start.col, selState.start.row);
      const p2 = cellToClient(selState.end.col + 1, selState.end.row);
      if (p1.visible) {
        hStart.style.display = 'block';
        hStart.style.left = (p1.x - 18) + 'px';
        hStart.style.top = (p1.y + p1.ch) + 'px';
      } else {
        hStart.style.display = 'none';
      }
      if (p2.visible) {
        hEnd.style.display = 'block';
        hEnd.style.left = (p2.x - 4) + 'px';
        hEnd.style.top = (p2.y + p2.ch) + 'px';
      } else {
        hEnd.style.display = 'none';
      }
    }

    function showMenu(anchorX, anchorY, hasSel) {
      btnCopy.style.display = hasSel ? 'block' : 'none';
      sep1.style.display = hasSel ? 'block' : 'none';
      btnAll.style.display = hasSel ? 'block' : 'none';
      sep2.style.display = hasSel ? 'block' : 'none';
      menu.style.display = 'flex';
      const mw = menu.offsetWidth || 210;
      const mh = menu.offsetHeight || 34;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.max(8, Math.min(vw - mw - 8, anchorX - mw / 2));
      const top = anchorY - mh - 14 >= 8 ? anchorY - mh - 14 : Math.min(vh - mh - 8, anchorY + 26);
      menu.style.left = left + 'px';
      menu.style.top = top + 'px';
    }

    function clearSelectionUI() {
      selState = null;
      term.clearSelection();
      menu.style.display = 'none';
      hStart.style.display = 'none';
      hEnd.style.display = 'none';
    }

    // Menu button actions
    menu.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    btnCopy.addEventListener('click', (e) => {
      e.stopPropagation();
      const txt = term.getSelection();
      if (txt) post({ type: 'copy', text: txt });
      clearSelectionUI();
    });
    btnAll.addEventListener('click', (e) => {
      e.stopPropagation();
      term.selectAll();
      const lastRow = Math.max(0, term.buffer.active.length - 1);
      selState = { start: { col: 0, row: 0 }, end: { col: term.cols - 1, row: lastRow } };
      positionHandles();
      const p1 = cellToClient(selState.start.col, selState.start.row);
      showMenu(window.innerWidth / 2, p1.visible ? p1.y : 60, true);
    });
    btnPaste.addEventListener('click', (e) => {
      e.stopPropagation();
      clearSelectionUI();
      post({ type: 'requestPaste' });
    });

    // Draggable teardrop handles
    function bindHandleDrag(handleEl, isStart) {
      let dragging = false;
      handleEl.addEventListener('touchstart', (e) => {
        e.stopPropagation();
        dragging = true;
        menu.style.display = 'none';
      }, { passive: true });
      handleEl.addEventListener('touchmove', (e) => {
        if (!dragging || !selState || !e.touches.length) return;
        e.stopPropagation();
        const t0 = e.touches[0];
        const pos = clientToCell(t0.clientX, t0.clientY - 18);
        if (isStart) applySelection(pos, selState.end);
        else applySelection(selState.start, pos);
        positionHandles();
      }, { passive: true });
      handleEl.addEventListener('touchend', (e) => {
        if (!dragging) return;
        e.stopPropagation();
        dragging = false;
        if (selState) {
          const p = cellToClient(selState.start.col, selState.start.row);
          showMenu(p.x + 40, p.visible ? p.y : 60, true);
        }
      }, { passive: true });
    }
    bindHandleDrag(hStart, true);
    bindHandleDrag(hEnd, false);

    // Long-press word select / empty paste + Pinch-to-zoom + tap-to-clear
    let lpTimer = null, lpX = 0, lpY = 0, lpMoved = false, lpTriggered = false, lpDownTime = 0;
    let pinchStartDist = 0, pinchStartFont = ${fontSize};

    el.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchStartDist = Math.hypot(dx, dy);
        pinchStartFont = term.options.fontSize || 12;
        return;
      }
      if (e.touches.length !== 1) return;
      lpX = e.touches[0].clientX;
      lpY = e.touches[0].clientY;
      lpMoved = false;
      lpTriggered = false;
      lpDownTime = Date.now();
      lpTimer = setTimeout(() => {
        lpTimer = null;
        lpTriggered = true;
        const cell = clientToCell(lpX, lpY);
        const line = term.buffer.active.getLine(cell.row);
        const rawLine = line ? line.translateToString(false) : '';
        const ch = rawLine[cell.col] || '';
        const isWordChar = ch && !/\\s/.test(ch);
        if (isWordChar) {
          const boundary = /[\\s"'\\x60<>()\\[\\]{}]/;
          let sc = cell.col;
          let ec = cell.col;
          while (sc > 0 && !boundary.test(rawLine[sc - 1] || ' ')) sc--;
          while (ec < rawLine.length - 1 && !boundary.test(rawLine[ec + 1] || ' ')) ec++;
          applySelection({ col: sc, row: cell.row }, { col: ec, row: cell.row });
          positionHandles();
          const p = cellToClient(sc, cell.row);
          showMenu((p.x + (ec - sc + 1) * p.cw / 2), p.y, true);
        } else {
          clearSelectionUI();
          showMenu(lpX, lpY, false);
        }
      }, 400);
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
        return;
      }
      if (!lpTimer || !e.touches.length) return;
      if (Math.abs(e.touches[0].clientX - lpX) > 8 || Math.abs(e.touches[0].clientY - lpY) > 8) {
        lpMoved = true;
        clearTimeout(lpTimer);
        lpTimer = null;
      }
    }, { passive: true });

    el.addEventListener('touchend', () => {
      pinchStartDist = 0;
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
      if (!lpTriggered && !lpMoved && (Date.now() - lpDownTime) < 280 && (selState || menu.style.display === 'flex')) {
        clearSelectionUI();
      }
    }, { passive: true });

    el.addEventListener('touchcancel', () => {
      pinchStartDist = 0;
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
    }, { passive: true });

    window.__writeTerm = (d) => term.write(d);
    window.__setFontSize = (fs) => { term.options.fontSize = fs; doFit(); };
    window.__pasteText = (txt) => {
      if (typeof term.paste === 'function') term.paste(txt);
      else post({ type: 'input', data: txt });
    };
    window.__copyOrHint = () => {
      const sel = term.getSelection();
      if (sel) {
        post({ type: 'copy', text: sel });
        clearSelectionUI();
      } else {
        post({ type: 'toast', message: 'Long-press text to select' });
      }
    };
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
      const msg = JSON.parse(e.nativeEvent.data) as {
        type?: string;
        data?: string;
        cols?: number;
        rows?: number;
        size?: number;
        text?: string;
        message?: string;
      };
      if (msg.type === "input" && typeof msg.data === "string") {
        sendWithModifiers(msg.data);
      } else if (msg.type === "resize" && typeof msg.cols === "number" && typeof msg.rows === "number") {
        onResize(msg.cols, msg.rows);
      } else if (msg.type === "fontSize" && typeof msg.size === "number") {
        onFontSizeChange(msg.size);
      } else if (msg.type === "copy" && typeof msg.text === "string") {
        void Clipboard.setStringAsync(msg.text).then(() => showToast("Copied"));
      } else if (msg.type === "requestPaste") {
        void triggerPasteFromClipboard();
      } else if (msg.type === "toast" && typeof msg.message === "string") {
        showToast(msg.message);
      }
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
      {toastMsg ? (
        <View style={styles.toast}>
          <Text style={styles.toastTxt}>{toastMsg}</Text>
        </View>
      ) : null}
      {kbOpen ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" style={styles.extraBar} contentContainerStyle={styles.extraContent}>
          <TouchableOpacity
            style={styles.keyBtn}
            onPress={() => webRef.current?.injectJavaScript("window.__copyOrHint && window.__copyOrHint(); true;")}
          >
            <Text style={[styles.keyText, { color: "#C084FC" }]}>Copy</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.keyBtn}
            onPress={() => void triggerPasteFromClipboard()}
          >
            <Text style={[styles.keyText, { color: "#22C55E" }]}>Paste</Text>
          </TouchableOpacity>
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
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  webview: { flex: 1, backgroundColor: "transparent" },
  toast: {
    position: "absolute",
    bottom: 48,
    alignSelf: "center",
    backgroundColor: "rgba(22,22,30,0.95)",
    borderWidth: 1,
    borderColor: "#A855F7",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  toastTxt: { color: "#F8FAFC", fontSize: 12, fontWeight: "700" },
  extraBar: { height: 36, maxHeight: 36, backgroundColor: "#0B0B0F", borderTopWidth: 1, borderTopColor: "#1E1E24" },
  extraContent: { alignItems: "center", paddingHorizontal: 4 },
  keyBtn: { height: 28, minWidth: 34, justifyContent: "center", alignItems: "center", paddingHorizontal: 9, marginHorizontal: 2, backgroundColor: "#121218", borderRadius: 6, borderWidth: 1, borderColor: "#1E1E24" },
  keyActive: { backgroundColor: "#A855F7", borderColor: "#A855F7" },
  keyText: { color: "#F8FAFC", fontSize: 11, fontWeight: "700", fontFamily: "monospace" },
});
