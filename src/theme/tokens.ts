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
    bgCanvas: "#050507",
    bgSurface: "#0B0B0F",
    bgElevated: "#121218",
    borderSubtle: "#1E1E24",
    textPrimary: "#FFFFFF",
    textSecondary: "#8A8F98",
    accentPrimary: "#A855F7",
    accentMuted: "rgba(168, 85, 247, 0.14)",
    statusOk: "#22C55E",
    statusWarn: "#F59E0B",
    statusDanger: "#EF4444",
    onAccent: "#FFFFFF",
  },
  amoled: {
    mode: "amoled",
    bgCanvas: "#000000",
    bgSurface: "#050507",
    bgElevated: "#0D0D12",
    borderSubtle: "#1A1A20",
    textPrimary: "#FFFFFF",
    textSecondary: "#9CA3AF",
    accentPrimary: "#C084FC",
    accentMuted: "rgba(192, 132, 252, 0.16)",
    statusOk: "#22C55E",
    statusWarn: "#F59E0B",
    statusDanger: "#EF4444",
    onAccent: "#000000",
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

export const SPACING = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const RADII = { button: 12, input: 12, card: 16, sheet: 24, chip: 999 } as const;
export const TYPOGRAPHY = {
  titleLg: { fontSize: 24, lineHeight: 32, fontWeight: "700" as const },
  titleMd: { fontSize: 18, lineHeight: 24, fontWeight: "700" as const },
  label: { fontSize: 14, lineHeight: 20, fontWeight: "600" as const },
  body: { fontSize: 14, lineHeight: 21, fontWeight: "400" as const },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: "monospace" as const },
} as const;
export const TOUCH_TARGET_MIN = 48;
