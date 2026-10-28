import { create } from 'zustand';

export type ToastKind = 'info' | 'success' | 'error' | 'reminder';

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  action?: { label: string; run: () => void };
}

interface ToastState {
  toasts: Toast[];
  push: (toast: Omit<Toast, 'id'>, duration?: number) => void;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push(toast, duration = 4000) {
    const id = nextId++;
    set({ toasts: [...get().toasts, { ...toast, id }] });
    if (duration > 0) setTimeout(() => get().dismiss(id), duration);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

/** Raccourci utilisable hors des composants React. */
export const toast = (message: string, kind: ToastKind = 'info') =>
  useToasts.getState().push({ message, kind });
