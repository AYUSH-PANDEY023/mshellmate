import { create } from "zustand";

export interface OpenEditorFile {
  sessionId: string;
  remotePath: string;
  content: string;
  openedMtime: number;
  dirty: boolean;
  selectedText: string;
}

interface EditorState {
  openFile: OpenEditorFile | null;
  autoBackup: boolean;
  setOpenFile: (file: OpenEditorFile | null) => void;
  updateContent: (content: string) => void;
  setSelectedText: (text: string) => void;
  toggleAutoBackup: () => void;
  markSaved: (newMtime: number) => void;
}

export const useEditorStore = create<EditorState>((set) => ({
  openFile: null,
  autoBackup: true,
  setOpenFile: (openFile) => set({ openFile }),
  updateContent: (content) =>
    set((s) => (s.openFile ? { openFile: { ...s.openFile, content, dirty: true } } : s)),
  setSelectedText: (selectedText) =>
    set((s) => (s.openFile ? { openFile: { ...s.openFile, selectedText } } : s)),
  toggleAutoBackup: () => set((s) => ({ autoBackup: !s.autoBackup })),
  markSaved: (newMtime) =>
    set((s) => (s.openFile ? { openFile: { ...s.openFile, openedMtime: newMtime, dirty: false } } : s)),
}));
