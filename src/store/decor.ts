import { create } from 'zustand';
import type { DecorType, Tone } from '@/features/decor/model';

/** Motif choisi dans le sélecteur, que l'éditeur ouvert pose sur sa page. */
export interface DecorChoice {
  type: DecorType;
  ref: string;
  tone: Tone;
}

type Adder = (choice: DecorChoice) => void;

interface DecorState {
  /** Éditeur ouvert capable de poser une décoration (document, carnet ou tableau blanc). */
  adder: Adder | null;
  pickerOpen: boolean;
  /** Sélecteur demandé avant que l'éditeur de la page ne soit prêt (menu d'une autre page). */
  wanted: boolean;
  /** Enregistré par l'éditeur monté ; la fonction renvoyée le retire. */
  register: (adder: Adder) => () => void;
  openPicker: () => void;
  closePicker: () => void;
  /** Pose le motif choisi sur la page ouverte, puis ferme le sélecteur. */
  place: (choice: DecorChoice) => void;
}

/** Décorations (#91) : le sélecteur et l'éditeur qui les reçoit. */
export const useDecor = create<DecorState>((set, get) => ({
  adder: null,
  pickerOpen: false,
  wanted: false,
  register(adder) {
    set({ adder, pickerOpen: get().wanted || get().pickerOpen, wanted: false });
    return () => {
      if (get().adder !== adder) return;
      set({ adder: null });
      // Un éditeur qui se réinscrit (nouvelles fonctions après un rendu) le fait dans le même
      // passage de React : le sélecteur ne se ferme que si aucun éditeur n'a repris la place.
      queueMicrotask(() => {
        if (!get().adder) set({ pickerOpen: false });
      });
    };
  },
  openPicker: () => (get().adder ? set({ pickerOpen: true }) : set({ wanted: true })),
  closePicker: () => set({ pickerOpen: false, wanted: false }),
  place(choice) {
    get().adder?.(choice);
    set({ pickerOpen: false });
  },
}));
