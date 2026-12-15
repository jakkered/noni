// Where the caption preview stands, for the editor's stage: the words of each take are heard on the server, and until
// they are in there is nothing to draw. The stage says so instead of showing nothing (owner 2026-12-09: "I clicked
// captions and there are literally zero captions").
import { create } from 'zustand';

/** off: captions are off. getting: takes are being uploaded or heard. failed: some could not be heard. none: heard, nobody speaks. ready: there are captions. */
export type CaptionStatus = 'off' | 'getting' | 'failed' | 'none' | 'ready';

export const useCaptionStatus = create<{ status: CaptionStatus; set(status: CaptionStatus): void; /** Goes up when somebody asks for the missing words once more. */ asked: number; askAgain(): void }>((set, get) => ({
  status: 'off',
  asked: 0,
  askAgain: () => set({ asked: get().asked + 1 }),
  set: (status) => {
    if (get().status !== status) set({ status });
  },
}));
