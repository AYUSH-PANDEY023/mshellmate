import { create } from "zustand";

export interface OpenEditorFile {
  sessionId: string;
  remotePath: string;
  content: string;
  openedRevision: string;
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
  markSaved: (saved: OpenEditorFile, newRevision: string, replacement?: string) => void;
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
  markSaved: (saved, newRevision, replacement) => set((s) => {
    const current = s.openFile;
    if (!current || current.sessionId !== saved.sessionId || current.remotePath !== saved.remotePath ||
        current.openedRevision !== saved.openedRevision) return s;
    const edited = current.content !== saved.content;
    return { openFile: {
      ...current,
      openedRevision: newRevision,
      content: edited ? current.content : replacement ?? current.content,
      dirty: edited,
    } };
  }),
}));
