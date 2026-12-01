import { create } from "zustand";
import { getSetting, setSetting } from "@/services/database";
import type { KeywordRule, TerminalFontFamily, TerminalThemeName } from "@/types/ssh";
import { useAppStore } from "./useAppStore";

export type CursorStyle = "block" | "bar" | "underline";
export type BellMode = "off" | "haptic" | "notification";
export type HostKeyPolicy = "ask" | "strict";

export interface AppSettings {
  terminal: {
    theme: TerminalThemeName;
    fontFamily: TerminalFontFamily;
    fontSize: number;
    cursorStyle: CursorStyle;
    cursorBlink: boolean;
    scrollback: 1000 | 5000 | 10000 | 20000;
    bell: BellMode;
    keepAwake: boolean;
    defaultFullscreen: boolean;
    pinchToZoom: boolean;
  };
  selection: {
    longPressMs: number;
    autoClearAfterCopy: boolean;
    multiLinePasteConfirm: boolean;
    clipboardAutoClearSec: 0 | 30 | 60;
    warnOnSecretCopy: boolean;
  };
  keyboard: {
    showExtraKeys: boolean;
    extraKeysLayout: string[];
    stickyModifiers: boolean;
    keyHaptic: boolean;
    hardwareShortcuts: boolean;
  };
  connection: {
    autoReconnect: boolean;
    maxRetries: number;
    backoffSec: number;
    keepAliveSec: number;
    connectTimeoutSec: number;
    commandTimeoutSec: number;
    defaultPort: number;
    defaultUsername: string;
    hostKeyPolicy: HostKeyPolicy;
  };
  security: {
    biometricAppLock: boolean;
    autoLockSec: 0 | 30 | 60 | 300;
    biometricVaultLock: boolean;
    hideRecentsPreview: boolean;
    riskGuardEnabled: boolean;
    saveCommandHistory: boolean;
  };
  ai: {
    enabled: boolean;
  };
  highlighting: {
    keywordRules: KeywordRule[];
    snippetVariablePrompts: boolean;
  };
  notifications: {
    longCommandAlert: boolean;
    longCommandMinSec: number;
    connectionStateAlerts: boolean;
  };
}

export type SettingsSectionKey = keyof AppSettings;

export const DEFAULT_EXTRA_KEYS = ["Esc", "Tab", "Ctrl", "Alt", "←", "↓", "↑", "→", "|", "~", "/", "-"];

export const DEFAULT_SETTINGS: AppSettings = {
  terminal: {
    theme: "amoled",
    fontFamily: "monospace",
    fontSize: 12,
    cursorStyle: "block",
    cursorBlink: true,
    scrollback: 5000,
    bell: "haptic",
    keepAwake: true,
    defaultFullscreen: true,
    pinchToZoom: true,
  },
  selection: {
    longPressMs: 400,
    autoClearAfterCopy: true,
    multiLinePasteConfirm: true,
    clipboardAutoClearSec: 0,
    warnOnSecretCopy: true,
  },
  keyboard: {
    showExtraKeys: true,
    extraKeysLayout: [...DEFAULT_EXTRA_KEYS],
    stickyModifiers: true,
    keyHaptic: false,
    hardwareShortcuts: true,
  },
  connection: {
    autoReconnect: true,
    maxRetries: 5,
    backoffSec: 3,
    keepAliveSec: 15,
    connectTimeoutSec: 15,
    commandTimeoutSec: 15,
    defaultPort: 22,
    defaultUsername: "ubuntu",
    hostKeyPolicy: "ask",
  },
  security: {
    biometricAppLock: false,
    autoLockSec: 60,
    biometricVaultLock: false,
    hideRecentsPreview: false,
    riskGuardEnabled: true,
    saveCommandHistory: true,
  },
  ai: {
    enabled: true,
  },
  highlighting: {
    keywordRules: [
      { id: "err", pattern: "\\b(ERROR|FATAL|CRITICAL|FAIL)\\b", color: "31", enabled: true },
      { id: "warn", pattern: "\\b(WARN|WARNING)\\b", color: "33", enabled: true },
      { id: "ok", pattern: "\\b(OK|SUCCESS|READY|CONNECTED)\\b", color: "32", enabled: true },
    ],
    snippetVariablePrompts: true,
  },
  notifications: {
    longCommandAlert: true,
    longCommandMinSec: 15,
    connectionStateAlerts: true,
  },
};

export function cloneDefaults(): AppSettings {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as AppSettings;
}

export function clampSettings(s: AppSettings): AppSettings {
  return {
    ...s,
    terminal: {
      ...s.terminal,
      fontSize: Math.max(9, Math.min(22, Math.round(Number(s.terminal.fontSize) || 12))),
    },
    selection: {
      ...s.selection,
      longPressMs: Math.max(300, Math.min(700, Math.round(Number(s.selection.longPressMs) || 400))),
    },
  };
}

export function mergeWithDefaults(partial: Partial<AppSettings> | null | undefined): AppSettings {
  const base = cloneDefaults();
  if (!partial) return base;
  return clampSettings({
    terminal: { ...base.terminal, ...(partial.terminal ?? {}) },
    selection: { ...base.selection, ...(partial.selection ?? {}) },
    keyboard: {
      ...base.keyboard,
      ...(partial.keyboard ?? {}),
      extraKeysLayout: Array.isArray(partial.keyboard?.extraKeysLayout)
        ? partial.keyboard.extraKeysLayout
        : base.keyboard.extraKeysLayout,
    },
    connection: { ...base.connection, ...(partial.connection ?? {}) },
    security: { ...base.security, ...(partial.security ?? {}) },
    ai: { ...base.ai, ...(partial.ai ?? {}) },
    highlighting: {
      ...base.highlighting,
      ...(partial.highlighting ?? {}),
      keywordRules: Array.isArray(partial.highlighting?.keywordRules)
        ? partial.highlighting.keywordRules
        : base.highlighting.keywordRules,
    },
    notifications: { ...base.notifications, ...(partial.notifications ?? {}) },
  });
}

export function migrateLegacySettings(
  legacy: {
    terminal_font_size?: string | null;
    terminal_theme?: string | null;
    terminal_font_family?: string | null;
    terminal_keywords?: string | null;
  },
  existing?: Partial<AppSettings> | null
): AppSettings {
  const next = mergeWithDefaults(existing);
  if (!existing?.terminal?.fontSize && legacy.terminal_font_size) {
    const n = Number(legacy.terminal_font_size);
    if (Number.isFinite(n)) next.terminal.fontSize = n;
  }
  if (!existing?.terminal?.theme && legacy.terminal_theme) {
    next.terminal.theme = legacy.terminal_theme as TerminalThemeName;
  }
  if (!existing?.terminal?.fontFamily && legacy.terminal_font_family) {
    const ff = legacy.terminal_font_family;
    if (ff === "monospace" || ff === "JetBrains Mono" || ff === "Fira Code") {
      next.terminal.fontFamily = ff;
    }
  }
  if (!existing?.highlighting?.keywordRules && legacy.terminal_keywords) {
    try {
      const parsed = JSON.parse(legacy.terminal_keywords) as KeywordRule[];
      if (Array.isArray(parsed)) next.highlighting.keywordRules = parsed;
    } catch {
      // ignore invalid legacy json
    }
  }
  return clampSettings(next);
}

export function resetSectionValue<K extends SettingsSectionKey>(
  current: AppSettings,
  section: K
): AppSettings {
  const fresh = cloneDefaults();
  return {
    ...current,
    [section]: fresh[section],
  };
}

const SETTINGS_KV_KEY = "app_settings_v1";

interface SettingsStoreState {
  settings: AppSettings;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  updateSection: <K extends SettingsSectionKey>(section: K, patch: Partial<AppSettings[K]>) => void;
  resetSection: (section: SettingsSectionKey) => void;
  replaceAll: (next: Partial<AppSettings>) => void;
}

function syncToAppStore(s: AppSettings) {
  const app = useAppStore.getState();
  app.setTheme(s.terminal.theme);
  app.setFontSize(s.terminal.fontSize);
  app.setFontFamily(s.terminal.fontFamily);
  app.setKeywordRules(s.highlighting.keywordRules);
  app.setFlagSecure(s.security.hideRecentsPreview);
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  settings: cloneDefaults(),
  hydrated: false,

  hydrate: async () => {
    try {
      const [rawMain, legacyFontSize, legacyTheme, legacyFontFamily, legacyKeywords] = await Promise.all([
        getSetting(SETTINGS_KV_KEY),
        getSetting("terminal_font_size"),
        getSetting("terminal_theme"),
        getSetting("terminal_font_family"),
        getSetting("terminal_keywords"),
      ]);
      const parsed = rawMain ? (JSON.parse(rawMain) as Partial<AppSettings>) : null;
      const merged = migrateLegacySettings(
        {
          terminal_font_size: legacyFontSize,
          terminal_theme: legacyTheme,
          terminal_font_family: legacyFontFamily,
          terminal_keywords: legacyKeywords,
        },
        parsed
      );
      set({ settings: merged, hydrated: true });
      syncToAppStore(merged);
      if (!rawMain) {
        await setSetting(SETTINGS_KV_KEY, JSON.stringify(merged));
      }
    } catch {
      set({ hydrated: true });
    }
  },

  updateSection: (section, patch) => {
    const cur = get().settings;
    const next = clampSettings({
      ...cur,
      [section]: { ...cur[section], ...patch },
    });
    set({ settings: next });
    syncToAppStore(next);
    void setSetting(SETTINGS_KV_KEY, JSON.stringify(next));
  },

  resetSection: (section) => {
    const next = resetSectionValue(get().settings, section);
    set({ settings: next });
    syncToAppStore(next);
    void setSetting(SETTINGS_KV_KEY, JSON.stringify(next));
  },

  replaceAll: (incoming) => {
    const next = mergeWithDefaults(incoming);
    set({ settings: next });
    syncToAppStore(next);
    void setSetting(SETTINGS_KV_KEY, JSON.stringify(next));
  },
}));
