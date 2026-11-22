import { useEffect } from 'react';
import { useJournalLock } from '@/store/journalLock';

/** Intervalle de vérification de l'inactivité (ms). */
const CHECK_MS = 15_000;

/**
 * Verrouillage automatique du journal (#111) après quelques minutes sans activité. L'heure de
 * la dernière activité est comparée à l'horloge : une mise en veille, qui suspend les minuteries,
 * verrouille aussi le journal au réveil.
 */
export function useJournalAutoLock() {
  const unlocked = useJournalLock((s) => !!s.status?.unlocked);
  const minutes = useJournalLock((s) => s.autoLockMinutes);
  useEffect(() => {
    if (!unlocked) return;
    let last = Date.now();
    const touch = () => {
      last = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    const check = () => {
      if (Date.now() - last >= minutes * 60_000) void useJournalLock.getState().lock();
    };
    const timer = window.setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [unlocked, minutes]);
}
