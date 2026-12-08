import { useCallback, useEffect, useRef } from "react";
import { useAppStore } from "@/store/useAppStore";

export function useIsActiveSession(sessionId: string): () => boolean {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return useCallback(() => {
    const { activeSessionId, sessions } = useAppStore.getState();
    return mounted.current && activeSessionId === sessionId &&
      sessions.some((session) => session.sessionId === sessionId && session.status === "connected");
  }, [sessionId]);
}
