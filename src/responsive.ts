import { useCallback, useState } from "react";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";

export type Breakpoint = "compact" | "medium" | "expanded";

export interface ResponsiveMetrics {
  width: number;
  height: number;
  fontScale: number;
  isLandscape: boolean;
  breakpoint: Breakpoint;
  panes: 1 | 2 | 3;
  navMode: "bottom" | "rail";
  maxContentWidth: number;
  isLargeFont: boolean;
  gridColumns: (minCardWidth?: number, horizontalPadding?: number, gap?: number) => number;
}

export function getBreakpoint(width: number): Breakpoint {
  if (width >= 840) return "expanded";
  if (width >= 600) return "medium";
  return "compact";
}

export function computeGridColumns(
  availableWidth: number,
  minCardWidth = 160,
  gap = 12
): number {
  if (availableWidth <= minCardWidth) return 1;
  return Math.max(1, Math.floor((availableWidth + gap) / (minCardWidth + gap)));
}

export function useResponsive(): ResponsiveMetrics {
  const { width, height, fontScale } = useWindowDimensions();
  const breakpoint = getBreakpoint(width);
  const panes: 1 | 2 | 3 = breakpoint === "expanded" ? 3 : breakpoint === "medium" ? 2 : 1;
  const navMode: "bottom" | "rail" = breakpoint === "compact" ? "bottom" : "rail";

  const gridColumns = useCallback(
    (minCardWidth = 160, horizontalPadding = 32, gap = 12) => {
      const usable = Math.max(160, width - horizontalPadding - (navMode === "rail" ? 76 : 0));
      return computeGridColumns(usable, minCardWidth, gap);
    },
    [width, navMode]
  );

  return {
    width,
    height,
    fontScale,
    isLandscape: width > height,
    breakpoint,
    panes,
    navMode,
    maxContentWidth: 720,
    isLargeFont: fontScale >= 1.35,
    gridColumns,
  };
}

export function useContainerWidth(initial = 0): {
  containerWidth: number;
  onLayout: (e: LayoutChangeEvent) => void;
} {
  const [containerWidth, setContainerWidth] = useState(initial);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.width);
    if (next > 0) setContainerWidth(next);
  }, []);
  return { containerWidth, onLayout };
}
