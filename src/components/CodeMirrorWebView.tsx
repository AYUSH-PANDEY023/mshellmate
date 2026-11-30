import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

export interface CodeMirrorHandle {
  undo: () => void;
  redo: () => void;
  find: () => void;
  setCode: (val: string) => void;
}

interface Props {
  initialContent: string;
  mode: string;
  onChange: (val: string) => void;
  onSelectionChange: (selected: string) => void;
}

export const CodeMirrorWebView = forwardRef<CodeMirrorHandle, Props>(
  ({ initialContent, mode, onChange, onSelectionChange }, ref) => {
    const webRef = useRef<WebView>(null);

    useImperativeHandle(ref, () => ({
      undo: () => webRef.current?.injectJavaScript("window.__cm && window.__cm.undo(); true;"),
      redo: () => webRef.current?.injectJavaScript("window.__cm && window.__cm.redo(); true;"),
      find: () => webRef.current?.injectJavaScript("window.__cm && window.__cm.execCommand('findPersistent'); true;"),
      setCode: (val: string) => webRef.current?.injectJavaScript(`window.__setCode(${JSON.stringify(val)}); true;`),
    }));

    const html = useMemo(() => {
      const initJson = JSON.stringify(initialContent);
      const modeJson = JSON.stringify(mode);
      return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/lib/codemirror.min.css" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/theme/dracula.min.css" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/addon/dialog/dialog.min.css" />
  <style>
    html,body,.CodeMirror{margin:0;padding:0;width:100%;height:100%;background:#090D16;font-size:13px;line-height:1.45;}
    .CodeMirror-gutters{background:#05070E;border-right:1px solid #1E293B;}
  </style>
</head>
<body>
  <textarea id="code"></textarea>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/lib/codemirror.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/javascript/javascript.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/python/python.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/shell/shell.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/yaml/yaml.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/xml/xml.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/css/css.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/sql/sql.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/markdown/markdown.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/mode/nginx/nginx.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/addon/dialog/dialog.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/addon/search/searchcursor.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/codemirror@5.65.16/addon/search/search.min.js"></script>
  <script>
    const post = (obj) => window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(obj));
    const cm = CodeMirror.fromTextArea(document.getElementById('code'), {
      lineNumbers: true,
      theme: 'dracula',
      mode: ${modeJson},
      indentUnit: 2,
      tabSize: 2,
      smartIndent: true,
      lineWrapping: false
    });
    cm.setValue(${initJson});
    window.__cm = cm;
    window.__setCode = (val) => { cm.setValue(val); };
    cm.on('change', () => post({ type: 'change', value: cm.getValue() }));
    cm.on('cursorActivity', () => post({ type: 'selection', value: cm.getSelection() || '' }));
  </script>
</body>
</html>`;
    }, [mode]);

    useEffect(() => {
      webRef.current?.injectJavaScript(`if(window.__cm && window.__cm.getValue() !== ${JSON.stringify(initialContent)}) window.__setCode(${JSON.stringify(initialContent)}); true;`);
    }, [initialContent]);

    const handleMsg = (e: WebViewMessageEvent) => {
      try {
        const d = JSON.parse(e.nativeEvent.data);
        if (d.type === "change") onChange(d.value);
        else if (d.type === "selection") onSelectionChange(d.value);
      } catch {}
    };

    return (
      <View style={styles.wrap}>
        <WebView ref={webRef} source={{ html }} onMessage={handleMsg} originWhitelist={["*"]} style={{ flex: 1, backgroundColor: "#090D16" }} />
      </View>
    );
  }
);

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: "#090D16" },
});
