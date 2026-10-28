import { useEffect, useRef } from 'react';

/** Sauvegardes en attente de tous les composants, à exécuter avant une synchronisation. */
const pendingFlushes = new Set<() => void>();

/** Exécute tout de suite les sauvegardes retardées (rien ne reste seulement à l'écran). */
export function flushPendingSaves() {
  for (const flush of [...pendingFlushes]) flush();
}

/**
 * Retarde l'appel de `fn` jusqu'à `delay` ms d'inactivité.
 * L'appel en attente est exécuté au démontage : rien n'est perdu en changeant de page.
 */
export function useDebouncedCallback<A extends unknown[]>(fn: (...args: A) => void, delay: number) {
  const fnRef = useRef(fn);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; args: A } | null>(null);
  const flush = useRef(() => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    const { args } = pending.current;
    pending.current = null;
    pendingFlushes.delete(flush.current);
    fnRef.current(...args);
  });
  fnRef.current = fn;

  useEffect(() => {
    return () => flush.current();
  }, []);

  return (...args: A) => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { args, timer: setTimeout(flush.current, delay) };
    pendingFlushes.add(flush.current);
  };
}

/** Exécute `handler` sur un raccourci clavier global (Ctrl ou ⌘ + touche). */
export function useHotkey(key: string, handler: () => void) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === key) {
        event.preventDefault();
        handlerRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [key]);
}
