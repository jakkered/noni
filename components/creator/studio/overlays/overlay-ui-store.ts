// Transient overlay UI shared between the stage layer and the toolbar: which
// text is being typed on, and what a drag on the stage is doing (so the layer
// can draw the centre guides, the feed's buttons and the bin). Not part of
// the document.
import { create } from 'zustand';

export type StageDrag = {
  /** Something on the stage is under a finger. */
  dragging: boolean;
  /** It sits on the vertical / horizontal centre line. */
  guideV: boolean;
  guideH: boolean;
  /** It is over the bin: letting go deletes it. */
  overBin: boolean;
};

const NO_DRAG: StageDrag = { dragging: false, guideV: false, guideH: false, overBin: false };

type OverlayUiState = StageDrag & {
  /** The line being typed on the paused preview. Only Done or changing lines writes to the document. */
  captionDraft: string | null;
  editingOverlayId: string | null;
  openEditor(overlayId: string): void;
  closeEditor(): void;
  setDrag(patch: Partial<StageDrag>): void;
  endDrag(): void;
};

export const useOverlayUi = create<OverlayUiState>((set) => ({
  ...NO_DRAG,
  captionDraft: null,
  editingOverlayId: null,
  openEditor(overlayId) {
    set({ editingOverlayId: overlayId });
  },
  closeEditor() {
    set({ editingOverlayId: null });
  },
  setDrag(patch) {
    set(patch);
  },
  endDrag() {
    set(NO_DRAG);
  },
}));
