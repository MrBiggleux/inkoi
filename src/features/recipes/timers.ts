import { create } from 'zustand';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { useToasts } from '@/store/toasts';

/**
 * Minuteurs des étapes (D7.5) : plusieurs à la fois, par identifiant d'étape. Ils vivent hors de
 * l'éditeur (changer de page ne les arrête pas) et ne sont pas enregistrés. À la fin : un message
 * (annoncé aux lecteurs d'écran) et une notification du système.
 */

export interface Timer {
  /** Étape minutée. */
  id: string;
  label: string;
  total: number;
  /** Fin prévue (ms) ; `null` en pause. */
  endsAt: number | null;
  /** Secondes restantes à la mise en pause. */
  left: number;
}

interface TimersState {
  timers: Record<string, Timer>;
  /** Horloge commune, avancée chaque seconde tant qu'un minuteur tourne. */
  now: number;
  start: (id: string, label: string, seconds: number) => void;
  pause: (id: string) => void;
  resume: (id: string) => void;
  stop: (id: string) => void;
}

let ticker: ReturnType<typeof setInterval> | null = null;

/** Secondes restantes d'un minuteur à `now`. */
export const remaining = (timer: Timer, now: number) =>
  timer.endsAt === null ? timer.left : Math.max(0, (timer.endsAt - now) / 1000);

export const useTimers = create<TimersState>((set, get) => {
  const tick = () => {
    const now = Date.now();
    const timers = { ...get().timers };
    for (const timer of Object.values(timers)) {
      if (timer.endsAt !== null && timer.endsAt <= now) {
        delete timers[timer.id];
        const message = t('editor.recipe.timerDone', { step: timer.label });
        useToasts.getState().push({ message, kind: 'reminder' }, 10000);
        void backend.notify(t('editor.recipe.timerDoneTitle'), timer.label).catch(() => {});
      }
    }
    set({ timers, now });
    if (!Object.values(timers).some((t) => t.endsAt !== null) && ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  };
  const run = () => {
    ticker ??= setInterval(tick, 1000);
  };
  return {
    timers: {},
    now: Date.now(),
    start(id, label, seconds) {
      const now = Date.now();
      set((s) => ({
        now,
        timers: {
          ...s.timers,
          [id]: { id, label, total: seconds, endsAt: now + seconds * 1000, left: seconds },
        },
      }));
      run();
    },
    pause(id) {
      const timer = get().timers[id];
      if (!timer || timer.endsAt === null) return;
      const left = remaining(timer, Date.now());
      set((s) => ({ timers: { ...s.timers, [id]: { ...timer, endsAt: null, left } } }));
    },
    resume(id) {
      const timer = get().timers[id];
      if (!timer || timer.endsAt !== null) return;
      const now = Date.now();
      set((s) => ({
        now,
        timers: { ...s.timers, [id]: { ...timer, endsAt: now + timer.left * 1000 } },
      }));
      run();
    },
    stop(id) {
      set((s) => {
        const timers = { ...s.timers };
        delete timers[id];
        return { timers };
      });
    },
  };
});
