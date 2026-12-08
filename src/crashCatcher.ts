import { Alert } from "react-native";

const g: any = globalThis;
const TRANSIENT_RE = /Command timed out|Command cancelled|Session not connected/i;

const show = (title: string, e: any) =>
  Alert.alert(title, `${String(e?.message ?? e)}\n\n${String(e?.stack ?? "").slice(0, 1500)}`);

g.ErrorUtils?.setGlobalHandler?.((e: any, fatal?: boolean) =>
  show(fatal ? "FATAL JS ERROR" : "JS Error", e)
);

g.HermesInternal?.enablePromiseRejectionTracker?.({
  allRejections: true,
  onUnhandled: (_id: number, e: any) => {
    const msg = String(e?.message ?? e ?? "");
    if (TRANSIENT_RE.test(msg)) {
      console.warn("[Unhandled transient rejection]", msg);
      return;
    }
    show("Unhandled Promise", e);
  },
});
