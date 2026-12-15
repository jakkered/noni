// Which caption line is being typed on, and the words typed so far: the stage
// draws them as they are typed, the document is written once, when the line is
// left. Not part of the document.
import { create } from 'zustand';

type CaptionUiState = {
  /** Start of the line being changed, on the video's clock; null when nobody is typing. */
  editingMs: number | null;
  /** What the line says right now, by its id. */
  draft: { id: string; text: string } | null;
  open(atMs: number): void;
  close(): void;
};

export const useCaptionUi = create<CaptionUiState>((set) => ({
  editingMs: null,
  draft: null,
  open: (atMs) => set({ editingMs: atMs, draft: null }),
  close: () => set({ editingMs: null, draft: null }),
}));
