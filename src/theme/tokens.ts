export type ThemeMode = "dark" | "amoled" | "light";

export interface ThemePalette {
  mode: ThemeMode;
  bgCanvas: string;
  bgSurface: string;
  bgElevated: string;
  borderSubtle: string;
  textPrimary: string;
  textSecondary: string;
  accentPrimary: string;
  accentMuted: string;
  statusOk: string;
  statusWarn: string;
  statusDanger: string;
  onAccent: string;
}

export const PALETTES: Record<ThemeMode, ThemePalette> = {
  dark: {
    mode: "dark",
    bgCanvas: "#0B0F1A",
    bgSurface: "#121826",
    bgElevated: "#1A2234",
    borderSubtle: "#232D42",
    textPrimary: "#F8FAFC",
    textSecondary: "#94A3B8",
    accentPrimary: "#7C3AED",
    accentMuted: "rgba(124, 58, 237, 0.16)",
    statusOk: "#22C55E",
    statusWarn: "#F59E0B",
    statusDanger: "#EF4444",
    onAccent: "#FFFFFF",
  },
  amoled: {
    mode: "amoled",
    bgCanvas: "#000000",
    bgSurface: "#0A0D14",
    bgElevated: "#121622",
    borderSubtle: "#1C2230",
    textPrimary: "#FFFFFF",
    textSecondary: "#9CA3AF",
    accentPrimary: "#8B5CF6",
    accentMuted: "rgba(139, 92, 246, 0.20)",
    statusOk: "#22C55E",
    statusWarn: "#F59E0B",
    statusDanger: "#EF4444",
    onAccent: "#FFFFFF",
  },
  light: {
    mode: "light",
    bgCanvas: "#F8FAFC",
    bgSurface: "#FFFFFF",
    bgElevated: "#F1F5F9",
    borderSubtle: "#E2E8F0",
    textPrimary: "#0F172A",
    textSecondary: "#475569",
    accentPrimary: "#7C3AED",
    accentMuted: "rgba(124, 58, 237, 0.10)",
    statusOk: "#16A34A",
    statusWarn: "#D97706",
    statusDanger: "#DC2626",
    onAccent: "#FFFFFF",
  },
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const RADII = {
  button: 12,
  input: 12,
  card: 16,
  sheet: 24,
  chip: 999,
} as const;

export const TYPOGRAPHY = {
  titleLg: { fontSize: 24, lineHeight: 32, fontWeight: "700" as const },
  titleMd: { fontSize: 18, lineHeight: 24, fontWeight: "700" as const },
  label: { fontSize: 14, lineHeight: 20, fontWeight: "600" as const },
  body: { fontSize: 14, lineHeight: 21, fontWeight: "400" as const },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: "monospace" as const },
} as const;

export const TOUCH_TARGET_MIN = 48;
