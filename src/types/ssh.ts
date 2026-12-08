export type AuthMethod = "password" | "key";
export type PortForwardMode = "local" | "remote";

export interface PortForwardRule {
  id: string;
  mode: PortForwardMode;
  bindPort: number;
  destHost: string;
  destPort: number;
}

export interface HostConfig {
  id: string;
  label: string;
  host: string;
  port: number;
  username: string;
  authMethod: AuthMethod;
  groupName: string;
  tags: string[];
  color: string;
  jumpHostId?: string | null;
  keepAliveMs: number;
  autoReconnect: boolean;
  portForwards: PortForwardRule[];
  createdAt: number;
}

export interface KnownHostEntry {
  hostKey: string; // host:port
  fingerprint: string;
  keyType: string;
  trustedAt: number;
}

export interface SnippetItem {
  id: string;
  title: string;
  command: string;
  category: string;
}

export interface TerminalSession {
  sessionId: string;
  hostId: string;
  label: string;
  status: "connecting" | "connected" | "disconnected" | "error";
  error?: string;
  fingerprint?: string;
}

export type TerminalThemeName = "amoled" | "dracula" | "solarizedDark" | "nord" | "tokyoNight" | "gruvbox" | "oneDark";
export type TerminalFontFamily = "monospace" | "JetBrains Mono" | "Fira Code";
export interface KeywordRule { id: string; pattern: string; color: string; enabled: boolean; }
