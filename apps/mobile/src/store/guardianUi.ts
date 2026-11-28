import { create } from "zustand";

// Guardian-side UI signals shared across screens. requestOpen is true while the
// "Can you watch over her?" sheet is on screen, so the guardian intro never
// starts over it (and closes if the sheet opens mid-intro).
export const useGuardianUi = create<{ requestOpen: boolean }>(() => ({ requestOpen: false }));
