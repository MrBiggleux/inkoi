import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import { matchesShortcut, type ShortcutName } from './shortcuts';

/** Sauvegardes en attente de tous les composants, à exécuter avant une synchronisation. */
const pendingFlushes = new Set<() => void>();

/**
 * Saisies en cours qui ne s'écrivent qu'en quittant leur champ (titre d'une ligne, cellule d'une
 * base) : rien n'est encore parti, pas même vers une sauvegarde retardée.
 */
const pendingEdits = new Set<() => void>();

/**
 * Exécute tout de suite ce qui attendait (rien ne reste seulement à l'écran) : d'abord les saisies
 * en cours, qui déclenchent une sauvegarde retardée, puis les sauvegardes retardées. Appelé avant
 * une synchronisation, une version, et avant de changer de page (`useWorkspace.open`).
 */
export function flushPendingSaves() {
  for (const commit of [...pendingEdits]) commit();
  for (const flush of [...pendingFlushes]) flush();
}

/**
 * Déclare une saisie qui ne s'écrit qu'en quittant son champ : `commit` l'écrit si elle a changé,
 * et ne fait rien sinon. `flushPendingSaves` l'appelle, tant que le composant est monté. Changer
 * de page ou d'onglet au clavier ne fait pas perdre le focus au champ avant de le démonter : sans
 * cela, la saisie resterait à l'écran et partirait avec lui.
 */
export function usePendingEdit(commit: () => void) {
  const latest = useRef(commit);
  // Astuce React : la dernière version de `commit`, rangée après chaque rendu (voir plus bas).
  useLayoutEffect(() => {
    latest.current = commit;
  });
  useEffect(() => {
    const run = () => latest.current();
    pendingEdits.add(run);
    return () => {
      pendingEdits.delete(run);
    };
  }, []);
}

/**
 * Retarde l'appel de `fn` jusqu'à `delay` ms d'inactivité.
 * L'appel en attente est exécuté au démontage : rien n'est perdu en changeant de page. Un appel
 * fait après le démontage s'exécute sans attendre.
 */
export function useDebouncedCallback<A extends unknown[]>(fn: (...args: A) => void, delay: number) {
  const fnRef = useRef(fn);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; args: A } | null>(null);
  // Composant démonté : plus rien ne viderait une attente (voir l'appel rendu plus bas).
  const gone = useRef(false);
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
    // Remis à faux : en développement, React rejoue une fois chaque effet (mode strict).
    gone.current = false;
    return () => {
      gone.current = true;
      flushNow();
    };
  }, []);

  return (...args: A) => {
    /*
     * Appel fait après le démontage : il s'exécute tout de suite. Un minuteur armé ici partirait
     * `delay` ms plus tard, sans personne pour le vider : après la lecture de la page suivante,
     * ou après le rechargement de la page (la saisie deviendrait alors une copie « périmée »).
     *
     * Astuce React : au démontage, un composant est nettoyé avant ses enfants. Un enfant qui
     * écrit dans le nettoyage d'un `useEffect` ce qu'il tenait encore appelle donc après la
     * purge ci-dessus ; dans celui d'un `useLayoutEffect`, il appelle avant (tous les
     * `useLayoutEffect` sont nettoyés avant le premier `useEffect`) et ne fait qu'une écriture.
     */
    if (gone.current) return fnRef.current(...args);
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
