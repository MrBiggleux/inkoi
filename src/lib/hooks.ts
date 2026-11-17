import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import { matchesShortcut, type ShortcutName } from './shortcuts';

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
  // Astuce React : une ref ne s'écrit pas pendant le rendu (React Compiler) ; la dernière
  // version de `fn` y est rangée juste après chaque rendu, avant tout événement.
  useLayoutEffect(() => {
    fnRef.current = fn;
  });

  useEffect(() => {
    // `flush.current` ne change jamais (créée une fois) : lue au montage.
    const flushNow = flush.current;
    return () => flushNow();
  }, []);

  return (...args: A) => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { args, timer: setTimeout(flush.current, delay) };
    pendingFlushes.add(flush.current);
  };
}

/**
 * Exécute `handler` sur un raccourci clavier global nommé (`lib/shortcuts.ts`), touche et
 * modificateurs exacts : Ctrl+Maj+Z n'est pas Ctrl+Z.
 */
export function useShortcut(name: ShortcutName, handler: () => void) {
  // Astuce React : `useEffectEvent` lit toujours le dernier `handler` sans relancer l'effet,
  // ce que faisait une ref recopiée à chaque rendu.
  const onShortcut = useEffectEvent(handler);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesShortcut(event, name)) return;
      event.preventDefault();
      onShortcut();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [name]);
}
