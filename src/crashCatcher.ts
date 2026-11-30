import { Alert } from "react-native";

const g: any = globalThis;
const show = (title: string, e: any) =>
  Alert.alert(title, `${String(e?.message ?? e)}\n\n${String(e?.stack ?? "").slice(0, 1500)}`);

g.ErrorUtils?.setGlobalHandler?.((e: any, fatal?: boolean) =>
  show(fatal ? "FATAL JS ERROR" : "JS Error", e)
);

g.HermesInternal?.enablePromiseRejectionTracker?.({
  allRejections: true,
  onUnhandled: (_id: number, e: any) => show("Unhandled Promise", e),
});
