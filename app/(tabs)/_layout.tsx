import React from "react";
import { Tabs } from "expo-router";

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: "#0B1020" },
        headerTintColor: "#F8FAFC",
        tabBarStyle: { backgroundColor: "#0B1020", borderTopColor: "#1E293B" },
        tabBarActiveTintColor: "#A855F7",
        tabBarInactiveTintColor: "#64748B",
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Hosts" }} />
      <Tabs.Screen name="terminal" options={{ title: "Terminal" }} />
      <Tabs.Screen name="sftp" options={{ title: "SFTP" }} />
      <Tabs.Screen name="editor" options={{ title: "Editor" }} />
      <Tabs.Screen name="monitor" options={{ title: "Monitor" }} />
      <Tabs.Screen name="ai" options={{ title: "AI & Ops" }} />
    </Tabs>
  );
}
