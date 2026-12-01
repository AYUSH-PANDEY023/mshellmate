import { create } from "zustand";
import type { HostConfig, KeywordRule, SnippetItem, TerminalFontFamily, TerminalSession, TerminalThemeName } from "@/types/ssh";

interface AppState {
  hosts: HostConfig[];
  sessions: TerminalSession[];
  activeSessionId: string | null;
  snippets: SnippetItem[];
  theme: TerminalThemeName;
  fontSize: number;
  fontFamily: TerminalFontFamily;
  keywordRules: KeywordRule[];
  language: "en" | "hi";
  flagSecure: boolean;
  setHosts: (hosts: HostConfig[]) => void;
  addSession: (s: TerminalSession) => void;
  updateSession: (sessionId: string, patch: Partial<TerminalSession>) => void;
  removeSession: (sessionId: string) => void;
  setActiveSession: (sessionId: string | null) => void;
  setSnippets: (s: SnippetItem[]) => void;
  setFontSize: (size: number) => void;
  setTheme: (t: TerminalThemeName) => void;
  setFontFamily: (f: TerminalFontFamily) => void;
  setKeywordRules: (rules: KeywordRule[]) => void;
  setLanguage: (lang: "en" | "hi") => void;
  setFlagSecure: (v: boolean) => void;
}

export const useAppStore = create<AppState>((set) => ({
  hosts: [],
  sessions: [],
  activeSessionId: null,
  snippets: [],
  theme: "amoled",
  fontSize: 12,
  fontFamily: "monospace",
  keywordRules: [
    { id: "err", pattern: "\\b(ERROR|FATAL|CRITICAL|FAIL)\\b", color: "31", enabled: true },
    { id: "warn", pattern: "\\b(WARN|WARNING)\\b", color: "33", enabled: true },
    { id: "ok", pattern: "\\b(OK|SUCCESS|READY|CONNECTED)\\b", color: "32", enabled: true },
  ],
  language: "en",
  flagSecure: false,
  setHosts: (hosts) => set({ hosts }),
  addSession: (s) => set((st) => ({ sessions: [...st.sessions, s], activeSessionId: s.sessionId })),
  updateSession: (sessionId, patch) =>
    set((st) => ({
      sessions: st.sessions.map((x) => (x.sessionId === sessionId ? { ...x, ...patch } : x)),
    })),
  removeSession: (sessionId) =>
    set((st) => {
      const next = st.sessions.filter((x) => x.sessionId !== sessionId);
      const active = st.activeSessionId === sessionId ? next[0]?.sessionId ?? null : st.activeSessionId;
      return { sessions: next, activeSessionId: active };
    }),
  setActiveSession: (activeSessionId) => set({ activeSessionId }),
  setSnippets: (snippets) => set({ snippets }),
  setFontSize: (fontSize) => set({ fontSize: Math.max(9, Math.min(24, fontSize)) }),
  setTheme: (theme) => set({ theme }),
  setFontFamily: (fontFamily) => set({ fontFamily }),
  setKeywordRules: (keywordRules) => set({ keywordRules }),
  setLanguage: (language) => set({ language }),
  setFlagSecure: (flagSecure) => set({ flagSecure }),
}));
