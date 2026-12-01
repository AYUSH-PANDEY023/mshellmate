import * as Clipboard from "expo-clipboard";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Keyboard, Linking, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { KeywordRule, TerminalFontFamily, TerminalThemeName } from "@/types/ssh";

interface Props {
  sessionId: string;
  incomingData: string | null;
  fontSize: number;
  fontFamily?: TerminalFontFamily;
  theme: TerminalThemeName;
  keywordRules?: KeywordRule[];
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  onInput: (data: string) => void;
  onResize: (cols: number, rows: number) => void;
  onFontSizeChange: (size: number) => void;
  hardwareShortcuts?: boolean;
  onToggleSearch?: () => void;
  onBell?: () => void;
}

export const TERMINAL_THEMES: Record<
  TerminalThemeName,
  { label: string; background: string; foreground: string; cursor: string; selectionBackground: string }
> = {
  amoled: { label: "AMOLED", background: "#000000", foreground: "#F8FAFC", cursor: "#A855F7", selectionBackground: "rgba(168,85,247,0.38)" },
  dracula: { label: "Dracula", background: "#282A36", foreground: "#F8F8F2", cursor: "#FF79C6", selectionBackground: "rgba(68,71,90,0.65)" },
  solarizedDark: { label: "Solarized", background: "#002B36", foreground: "#93A1A1", cursor: "#268BD2", selectionBackground: "rgba(7,54,66,0.8)" },
  nord: { label: "Nord", background: "#2E3440", foreground: "#D8DEE9", cursor: "#88C0D0", selectionBackground: "rgba(76,86,106,0.65)" },
  tokyoNight: { label: "Tokyo Night", background: "#1A1B26", foreground: "#C0CAF5", cursor: "#7AA2F7", selectionBackground: "rgba(51,70,124,0.65)" },
  gruvbox: { label: "Gruvbox", background: "#282828", foreground: "#EBDBB2", cursor: "#FABD2F", selectionBackground: "rgba(80,73,69,0.7)" },
  oneDark: { label: "One Dark", background: "#1E2127", foreground: "#ABB2BF", cursor: "#528BFF", selectionBackground: "rgba(62,68,81,0.7)" },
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
  fontFamily = "monospace",
  theme,
  keywordRules = [],
  searchOpen = false,
  onCloseSearch,
  onInput,
  onResize,
  onFontSizeChange,
  hardwareShortcuts = true,
  onToggleSearch,
  onBell,
}) => {
  const webRef = useRef<WebView>(null);
  const [kbOpen, setKbOpen] = useState(false);
  const [ctrlOn, setCtrlOn] = useState(false);
  const [altOn, setAltOn] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matchInfo, setMatchInfo] = useState("");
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
      Alert.alert("Multi-line Paste", `Paste ${lines} lines into terminal?`, [
        { text: "Cancel", style: "cancel" },
        { text: "Paste", onPress: doSend },
      ]);
    } else {
      doSend();
    }
  };

  const applyKeywordHighlights = (chunk: string): string => {
    const active = keywordRules.filter((r) => r.enabled && r.pattern.trim());
    if (!active.length || !chunk) return chunk;
    // Skip raw ANSI escape sequences when applying highlights
    return chunk.replace(/(\x1b\[[0-9;?]*[ -/]*[@-~])|([^\x1b]+)/g, (_m, esc: string, plain: string) => {
      if (esc) return esc;
      let out = plain;
      for (const r of active) {
        try {
          const re = new RegExp(r.pattern, "gi");
          out = out.replace(re, (hit) => `\x1b[${r.color}m${hit}\x1b[0m`);
        } catch {
          // ignore invalid user regex
        }
      }
      return out;
    });
  };

  const html = useMemo(() => {
    const palette = TERMINAL_THEMES[theme] ?? TERMINAL_THEMES.amoled;
    const t = JSON.stringify({
      background: palette.background,
      foreground: palette.foreground,
      cursor: palette.cursor,
      selectionBackground: palette.selectionBackground,
    });
    const cssFont =
      fontFamily === "JetBrains Mono"
        ? "'JetBrains Mono', monospace"
        : fontFamily === "Fira Code"
          ? "'Fira Code', monospace"
          : "monospace";

    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/xterm@5.3.0/css/xterm.min.css" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;600&family=JetBrains+Mono:wght@400;600&display=swap" />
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
    }
    .sel-btn:active{background:#A855F7;color:#FFF;}
    .sel-sep{width:1px;height:14px;background:#2E2E3A;}
    .sel-handle{position:fixed;z-index:9998;display:none;width:24px;height:24px;touch-action:none;}
    .sel-drop{width:16px;height:16px;background:#22C55E;border:2px solid #050507;box-shadow:0 2px 8px rgba(0,0,0,0.5);}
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
  <script src="https://cdn.jsdelivr.net/npm/xterm-addon-search@0.13.0/lib/xterm-addon-search.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/xterm-addon-web-links@0.9.0/lib/xterm-addon-web-links.min.js"></script>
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
    const post = (obj) => window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(obj));

    const term = new Terminal({
      cursorBlink: true,
      fontSize: ${fontSize},
      fontFamily: ${JSON.stringify(cssFont)},
      scrollback: 5000,
      theme: ${t}
    });
    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);

    let searchAddon = null;
    if (typeof SearchAddon !== 'undefined' && SearchAddon.SearchAddon) {
      searchAddon = new SearchAddon.SearchAddon();
      term.loadAddon(searchAddon);
      searchAddon.onDidChangeResults && searchAddon.onDidChangeResults((r) => {
        post({ type: 'searchResult', index: r.resultIndex, count: r.resultCount });
      });
    }

    if (typeof WebLinksAddon !== 'undefined' && WebLinksAddon.WebLinksAddon) {
      term.loadAddon(new WebLinksAddon.WebLinksAddon((_ev, uri) => {
        post({ type: 'openUrl', url: uri });
      }));
    }

    term.open(el);
    const doFit = () => {
      try {
        fitAddon.fit();
        if (term.cols > 0 && term.rows > 0) post({ type: 'resize', cols: term.cols, rows: term.rows });
      } catch (e) {}
    };
    doFit();
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => requestAnimationFrame(doFit)).observe(el);
    window.addEventListener('resize', doFit);
    term.onData((data) => post({ type: 'input', data }));
    term.onBell(() => post({ type: 'bell' }));
    if (${hardwareShortcuts ? "true" : "false"}) {
      term.attachCustomKeyEventHandler((ev) => {
        if (!ev.ctrlKey) return true;
        if (ev.shiftKey && ev.code === 'KeyC') {
          if (ev.type === 'keydown') {
            const t = term.getSelection();
            if (t) post({ type: 'copy', text: t });
          }
          return false;
        }
        if (ev.shiftKey && ev.code === 'KeyV') {
          if (ev.type === 'keydown') post({ type: 'requestPaste' });
          return false;
        }
        if (!ev.shiftKey && ev.code === 'KeyF') {
          if (ev.type === 'keydown') post({ type: 'toggleSearch' });
          return false;
        }
        if (ev.key === '=' || ev.key === '+') {
          if (ev.type === 'keydown') {
            const next = Math.min(22, (term.options.fontSize || 12) + 1);
            term.options.fontSize = next;
            fitAddon.fit();
            post({ type: 'fontSize', size: next });
          }
          return false;
        }
        if (ev.key === '-') {
          if (ev.type === 'keydown') {
            const next = Math.max(9, (term.options.fontSize || 12) - 1);
            term.options.fontSize = next;
            fitAddon.fit();
            post({ type: 'fontSize', size: next });
          }
          return false;
        }
        return true;
      });
    }
    document.addEventListener('contextmenu', (ev) => { ev.preventDefault(); return false; }, true);

    let selState = null;
    function getCellMetrics() {
      const screen = el.querySelector('.xterm-screen') || el;
      const rect = screen.getBoundingClientRect();
      return { rect, cw: rect.width / Math.max(1, term.cols), ch: rect.height / Math.max(1, term.rows) };
    }
    function clientToCell(cx, cy) {
      const { rect, cw, ch } = getCellMetrics();
      const col = Math.max(0, Math.min(term.cols - 1, Math.floor((cx - rect.left) / cw)));
      const viewRow = Math.max(0, Math.min(term.rows - 1, Math.floor((cy - rect.top) / ch)));
      return { col, row: term.buffer.active.viewportY + viewRow };
    }
    function cellToClient(col, row) {
      const { rect, cw, ch } = getCellMetrics();
      const viewRow = row - term.buffer.active.viewportY;
      return { x: rect.left + col * cw, y: rect.top + viewRow * ch, cw, ch, visible: viewRow >= 0 && viewRow < term.rows };
    }
    function cmpPos(a, b) { return a.row !== b.row ? a.row - b.row : a.col - b.col; }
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
      hStart.style.display = p1.visible ? 'block' : 'none';
      if (p1.visible) { hStart.style.left = (p1.x - 18) + 'px'; hStart.style.top = (p1.y + p1.ch) + 'px'; }
      hEnd.style.display = p2.visible ? 'block' : 'none';
      if (p2.visible) { hEnd.style.left = (p2.x - 4) + 'px'; hEnd.style.top = (p2.y + p2.ch) + 'px'; }
    }
    function showMenu(anchorX, anchorY, hasSel) {
      btnCopy.style.display = hasSel ? 'block' : 'none';
      sep1.style.display = hasSel ? 'block' : 'none';
      btnAll.style.display = hasSel ? 'block' : 'none';
      sep2.style.display = hasSel ? 'block' : 'none';
      menu.style.display = 'flex';
      const mw = menu.offsetWidth || 210, mh = menu.offsetHeight || 34;
      menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, anchorX - mw / 2)) + 'px';
      menu.style.top = (anchorY - mh - 14 >= 8 ? anchorY - mh - 14 : Math.min(window.innerHeight - mh - 8, anchorY + 26)) + 'px';
    }
    function clearSelectionUI() {
      selState = null;
      term.clearSelection();
      menu.style.display = 'none';
      hStart.style.display = 'none';
      hEnd.style.display = 'none';
    }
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
      selState = { start: { col: 0, row: 0 }, end: { col: term.cols - 1, row: Math.max(0, term.buffer.active.length - 1) } };
      positionHandles();
      const p1 = cellToClient(selState.start.col, selState.start.row);
      showMenu(window.innerWidth / 2, p1.visible ? p1.y : 60, true);
    });
    btnPaste.addEventListener('click', (e) => {
      e.stopPropagation();
      clearSelectionUI();
      post({ type: 'requestPaste' });
    });

    function bindHandleDrag(handleEl, isStart) {
      let dragging = false;
      handleEl.addEventListener('touchstart', (e) => { e.stopPropagation(); dragging = true; menu.style.display = 'none'; }, { passive: true });
      handleEl.addEventListener('touchmove', (e) => {
        if (!dragging || !selState || !e.touches.length) return;
        e.stopPropagation();
        const pos = clientToCell(e.touches[0].clientX, e.touches[0].clientY - 18);
        if (isStart) applySelection(pos, selState.end); else applySelection(selState.start, pos);
        positionHandles();
      }, { passive: true });
      handleEl.addEventListener('touchend', (e) => {
        if (!dragging) return;
        e.stopPropagation(); dragging = false;
        if (selState) {
          const p = cellToClient(selState.start.col, selState.start.row);
          showMenu(p.x + 40, p.visible ? p.y : 60, true);
        }
      }, { passive: true });
    }
    bindHandleDrag(hStart, true);
    bindHandleDrag(hEnd, false);

    let lpTimer = null, lpX = 0, lpY = 0, lpMoved = false, lpTriggered = false, lpDownTime = 0;
    let pinchStartDist = 0, pinchStartFont = ${fontSize};

    el.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
        pinchStartDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        pinchStartFont = term.options.fontSize || 12;
        return;
      }
      if (e.touches.length !== 1) return;
      lpX = e.touches[0].clientX; lpY = e.touches[0].clientY;
      lpMoved = false; lpTriggered = false; lpDownTime = Date.now();
      lpTimer = setTimeout(() => {
        lpTimer = null; lpTriggered = true;
        const cell = clientToCell(lpX, lpY);
        const line = term.buffer.active.getLine(cell.row);
        const rawLine = line ? line.translateToString(false) : '';
        const ch = rawLine[cell.col] || '';
        if (ch && !/\\s/.test(ch)) {
          const boundary = /[\\s"'\\x60<>()\\[\\]{}]/;
          let sc = cell.col, ec = cell.col;
          while (sc > 0 && !boundary.test(rawLine[sc - 1] || ' ')) sc--;
          while (ec < rawLine.length - 1 && !boundary.test(rawLine[ec + 1] || ' ')) ec++;
          applySelection({ col: sc, row: cell.row }, { col: ec, row: cell.row });
          positionHandles();
          const p = cellToClient(sc, cell.row);
          showMenu(p.x + (ec - sc + 1) * p.cw / 2, p.y, true);
        } else {
          clearSelectionUI();
          showMenu(lpX, lpY, false);
        }
      }, 400);
    }, { passive: true });

    el.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinchStartDist > 0) {
        const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        const next = Math.max(9, Math.min(22, Math.round(pinchStartFont * (dist / pinchStartDist))));
        if (next !== term.options.fontSize) { term.options.fontSize = next; doFit(); post({ type: 'fontSize', size: next }); }
        return;
      }
      if (!lpTimer || !e.touches.length) return;
      if (Math.abs(e.touches[0].clientX - lpX) > 8 || Math.abs(e.touches[0].clientY - lpY) > 8) {
        lpMoved = true; clearTimeout(lpTimer); lpTimer = null;
      }
    }, { passive: true });

    el.addEventListener('touchend', () => {
      pinchStartDist = 0;
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
      if (!lpTriggered && !lpMoved && (Date.now() - lpDownTime) < 280 && (selState || menu.style.display === 'flex')) clearSelectionUI();
    }, { passive: true });
    el.addEventListener('touchcancel', () => { pinchStartDist = 0; if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } }, { passive: true });

    window.__writeTerm = (d) => term.write(d);
    window.__setFontSize = (fs) => { term.options.fontSize = fs; doFit(); };
    window.__pasteText = (txt) => { if (typeof term.paste === 'function') term.paste(txt); else post({ type: 'input', data: txt }); };
    window.__copyOrHint = () => {
      const sel = term.getSelection();
      if (sel) { post({ type: 'copy', text: sel }); clearSelectionUI(); }
      else post({ type: 'toast', message: 'Long-press text to select' });
    };
    window.__search = (q, dir, cs) => {
      if (!searchAddon || !q) return;
      const opts = { caseSensitive: !!cs, decorations: { matchBackground: '#3B0764', activeMatchBackground: '#A855F7' } };
      if (dir === 'prev') searchAddon.findPrevious(q, opts);
      else searchAddon.findNext(q, opts);
    };
    window.__clearSearch = () => { searchAddon && searchAddon.clearDecorations && searchAddon.clearDecorations(); };
  </script>
</body>
</html>`;
  }, [theme, fontFamily]);

  useEffect(() => {
    if (incomingData) {
      const highlighted = applyKeywordHighlights(incomingData);
      webRef.current?.injectJavaScript(`window.__writeTerm(${JSON.stringify(highlighted)}); true;`);
    }
  }, [incomingData]);

  useEffect(() => {
    webRef.current?.injectJavaScript(`window.__setFontSize(${fontSize}); true;`);
  }, [fontSize]);

  const runSearch = (dir: "next" | "prev") => {
    if (!searchQuery.trim()) {
      setMatchInfo("");
      return;
    }
    webRef.current?.injectJavaScript(
      `window.__search && window.__search(${JSON.stringify(searchQuery)}, ${JSON.stringify(dir)}, ${caseSensitive}); true;`
    );
  };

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
        url?: string;
        index?: number;
        count?: number;
      };
      if (msg.type === "input" && typeof msg.data === "string") sendWithModifiers(msg.data);
      else if (msg.type === "bell") { onBell?.(); return; }
      if (msg.type === "toggleSearch") { onToggleSearch?.(); return; }
      if (msg.type === "resize" && typeof msg.cols === "number" && typeof msg.rows === "number") onResize(msg.cols, msg.rows);
      else if (msg.type === "fontSize" && typeof msg.size === "number") onFontSizeChange(msg.size);
      else if (msg.type === "copy" && typeof msg.text === "string") void Clipboard.setStringAsync(msg.text).then(() => showToast("Copied"));
      else if (msg.type === "requestPaste") void triggerPasteFromClipboard();
      else if (msg.type === "toast" && typeof msg.message === "string") showToast(msg.message);
      else if (msg.type === "searchResult") setMatchInfo(msg.count ? `${(msg.index ?? 0) + 1}/${msg.count}` : "0/0");
      else if (msg.type === "openUrl" && typeof msg.url === "string") {
        const u = msg.url;
        Alert.alert("Link", u, [
          { text: "Cancel", style: "cancel" },
          { text: "Copy", onPress: () => void Clipboard.setStringAsync(u).then(() => showToast("Link copied")) },
          { text: "Open", onPress: () => void Linking.openURL(u) },
        ]);
      }
    } catch {}
  };

  return (
    <View style={styles.container}>
      {searchOpen ? (
        <View style={styles.searchBar}>
          <TextInput
            value={searchQuery}
            onChangeText={(v) => {
              setSearchQuery(v);
              if (!v.trim()) {
                setMatchInfo("");
                webRef.current?.injectJavaScript("window.__clearSearch && window.__clearSearch(); true;");
              }
            }}
            onSubmitEditing={() => runSearch("next")}
            placeholder="Search terminal..."
            placeholderTextColor="#64748B"
            style={styles.searchInp}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {matchInfo ? <Text style={styles.matchTxt}>{matchInfo}</Text> : null}
          <TouchableOpacity style={[styles.sBtn, caseSensitive && styles.sBtnAct]} onPress={() => setCaseSensitive((c) => !c)}>
            <Text style={styles.sBtnTxt}>Aa</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.sBtn} onPress={() => runSearch("prev")}>
            <Text style={styles.sBtnTxt}>↑</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.sBtn} onPress={() => runSearch("next")}>
            <Text style={styles.sBtnTxt}>↓</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.sBtn}
            onPress={() => {
              webRef.current?.injectJavaScript("window.__clearSearch && window.__clearSearch(); true;");
              onCloseSearch?.();
            }}
          >
            <Text style={[styles.sBtnTxt, { color: "#EF4444" }]}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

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
          <TouchableOpacity style={styles.keyBtn} onPress={() => webRef.current?.injectJavaScript("window.__copyOrHint && window.__copyOrHint(); true;")}>
            <Text style={[styles.keyText, { color: "#C084FC" }]}>Copy</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.keyBtn} onPress={() => void triggerPasteFromClipboard()}>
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
  searchBar: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingVertical: 4, backgroundColor: "#0B0B0F", borderBottomWidth: 1, borderBottomColor: "#1E1E24" },
  searchInp: { flex: 1, height: 30, backgroundColor: "#121218", color: "#F8FAFC", borderRadius: 6, paddingHorizontal: 8, fontSize: 12, fontFamily: "monospace" },
  matchTxt: { color: "#94A3B8", fontSize: 11, fontFamily: "monospace", paddingHorizontal: 4 },
  sBtn: { height: 28, minWidth: 28, paddingHorizontal: 7, borderRadius: 6, backgroundColor: "#121218", borderWidth: 1, borderColor: "#1E1E24", alignItems: "center", justifyContent: "center" },
  sBtnAct: { backgroundColor: "#A855F7", borderColor: "#A855F7" },
  sBtnTxt: { color: "#F8FAFC", fontSize: 11, fontWeight: "700" },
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
