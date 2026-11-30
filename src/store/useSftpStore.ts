import { create } from "zustand";
import type { RemoteEntry, TransferTask } from "@/types/sftp";

interface SftpState {
  cwd: string;
  entries: RemoteEntry[];
  viewMode: "list" | "grid";
  showHidden: boolean;
  sortBy: "name" | "size" | "mtime";
  dualPane: boolean;
  transfers: TransferTask[];
  setListing: (cwd: string, entries: RemoteEntry[]) => void;
  setViewMode: (m: "list" | "grid") => void;
  toggleHidden: () => void;
  cycleSort: () => void;
  toggleDualPane: () => void;
  addTransfer: (t: TransferTask) => void;
  updateTransfer: (id: string, patch: Partial<TransferTask>) => void;
}

export const useSftpStore = create<SftpState>((set) => ({
  cwd: "",
  entries: [],
  viewMode: "list",
  showHidden: false,
  sortBy: "name",
  dualPane: false,
  transfers: [],
  setListing: (cwd, entries) => set({ cwd, entries }),
  setViewMode: (viewMode) => set({ viewMode }),
  toggleHidden: () => set((s) => ({ showHidden: !s.showHidden })),
  cycleSort: () =>
    set((s) => ({ sortBy: s.sortBy === "name" ? "size" : s.sortBy === "size" ? "mtime" : "name" })),
  toggleDualPane: () => set((s) => ({ dualPane: !s.dualPane })),
  addTransfer: (t) => set((s) => ({ transfers: [t, ...s.transfers] })),
  updateTransfer: (id, patch) =>
    set((s) => ({
      transfers: s.transfers.map((x) => (x.id === id ? { ...x, ...patch } : x)),
    })),
}));
