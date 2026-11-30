import React, { useEffect, useRef } from "react";
import { Animated, type ViewStyle } from "react-native";
import { RADII, useTheme } from "@/theme";

export const Skeleton: React.FC<{ height?: number; radius?: number; style?: ViewStyle }> = ({
  height = 20,
  radius = RADII.button,
  style,
}) => {
  const { colors } = useTheme();
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.9, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={[{ width: "100%", minHeight: height, borderRadius: radius, backgroundColor: colors.bgElevated, opacity }, style]}
    />
  );
};
