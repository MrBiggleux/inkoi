import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface DevToolsState {
  /** Mesure de la latence du trait dans les carnets et le tableau blanc (ADR 0007, #93, #122). */
  inkLatency: boolean;
  setInkLatency: (on: boolean) => void;
}

/** Outils de développeur : confort de cet appareil, gardé dans le stockage local. */
export const useDevTools = create<DevToolsState>()(
  persist(
    (set) => ({
      inkLatency: false,
      setInkLatency: (inkLatency) => set({ inkLatency }),
    }),
    { name: 'inkoi.devtools' },
  ),
);
