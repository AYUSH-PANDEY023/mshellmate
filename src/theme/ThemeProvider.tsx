import React, { createContext, useContext, useMemo, useState } from "react";
import { PALETTES, type ThemeMode, type ThemePalette } from "./tokens";

interface ThemeContextValue {
  mode: ThemeMode;
  colors: ThemePalette;
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "dark",
  colors: PALETTES.dark,
  setMode: () => {},
});

export const ThemeProvider: React.FC<{ initialMode?: ThemeMode; children: React.ReactNode }> = ({
  initialMode = "dark",
  children,
}) => {
  const [mode, setMode] = useState<ThemeMode>(initialMode);
  const value = useMemo<ThemeContextValue>(() => ({ mode, colors: PALETTES[mode], setMode }), [mode]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
