import { useEffect, useLayoutEffect, useRef } from 'react';
import { usePendingEdit } from '@/lib/hooks';
import { isMac } from '@/lib/platform';
import { mergeText } from './objects';

/** Attente après la dernière frappe avant de l'écrire : une rafale fait une seule écriture. */
export const TEXT_DELAY = 400;

interface Props {
  /** Le texte tel que le tableau l'a : il change quand un autre appareil l'écrit. */
  text: string;
  /** Une seule ligne (titre d'un cadre, étiquette d'un connecteur) : Entrée termine. */
  single: boolean;
  label: string;
  /** Classe de plus sur le champ (l'étiquette d'un connecteur a sa place à elle). */
  className?: string;
  /** Écrit le texte tapé (une écriture du tableau, hors du geste). */
  onText: (text: string) => unknown;
  /**
   * Fin de l'écriture. `byKey` : par Échap ou ⌘/Ctrl + Entrée (le focus revient à l'objet) ;
   * sinon le champ a été quitté, et le focus est déjà ailleurs.
   */
  onDone: (text: string, byKey: boolean) => void;
}

/**
 * Texte d'un objet, ou étiquette d'un connecteur, en cours d'écriture (ADR 0023 § 4).
 * L'interface envoie le texte entier, le
 * cœur en déduit la différence pour son `Y.Text`.
 *
 * - **Écrit en différé** : `TEXT_DELAY` ms après la dernière frappe, comme dans les documents.
 *   Rien ne se perd pendant l'attente : ce qui est tapé part en quittant le champ, en quittant la
 *   page ou l'onglet et avant de fermer l'application (`usePendingEdit`), et au démontage.
 * - **Texte reçu pendant la frappe** : il est fusionné avec ce qui est tapé (`mergeText`), sans
 *   l'écraser, et le curseur reste devant le même caractère.
 *
 * Astuce React : le champ n'est pas contrôlé (`defaultValue`). Un champ contrôlé redessinerait
 * l'objet à chaque frappe et replacerait le curseur ; ici React ne touche à sa valeur que pour
 * y fusionner un texte venu d'ailleurs.
 */
export function ObjectEditor({ text, single, label, className, onText, onDone }: Props) {
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  /** Ce qui est tapé, gardé hors du DOM : lu encore quand le champ disparaît. */
  const draft = useRef(text);
  /** Le texte que le tableau a : celui d'ici une fois écrit, ou celui d'un autre appareil. */
  const known = useRef(text);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const done = useRef(false);

  const write = useRef(onText);
  const finished = useRef(onDone);
  useEffect(() => {
    write.current = onText;
    finished.current = onDone;
  });

  const grow = () => {
    const element = ref.current;
    if (!element || single) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  };

  /** Écrit ce qui est tapé, s'il diffère de ce que le tableau a. Rend l'écriture, pour l'attendre. */
  const flush = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (draft.current === known.current) return undefined;
    known.current = draft.current;
    return write.current(draft.current);
  };
  // Page ou onglet quittés, application fermée pendant l'attente : la frappe part d'abord.
  usePendingEdit(flush);

  const finish = (byKey = false) => {
    if (done.current) return;
    done.current = true;
    void flush();
    finished.current(draft.current, byKey);
  };

  // Texte changé hors d'ici (journal d'un autre appareil, écriture refusée) : fusionné avec ce
  // qui est tapé. Le texte écrit d'ici revient à l'identique : rien à faire.
  useLayoutEffect(() => {
    const remote = text;
    if (remote === known.current) return;
    const element = ref.current;
    const cursor = element?.selectionStart ?? draft.current.length;
    const merged = mergeText(known.current, draft.current, remote, cursor);
    known.current = remote;
    draft.current = merged.text;
    if (element && element.value !== merged.text) {
      element.value = merged.text;
      element.setSelectionRange(merged.cursor, merged.cursor);
      grow();
    }
    // Ce qui est tapé et pas encore écrit repart, fusionné.
    if (merged.text !== remote) {
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, TEXT_DELAY);
    }
  });

  // Après chaque rendu : le champ suit la hauteur de son texte, tapé ou reçu.
  useLayoutEffect(grow);
  useEffect(() => {
    const element = ref.current!;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);

  // Astuce React : en développement, StrictMode démonte et remonte chaque effet une fois. La fin
  // est donc différée ; un remontage immédiat l'annule, un vrai départ l'exécute (comme le champ
  // de texte des carnets).
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  const leaving = useRef<number | undefined>(undefined);
  useEffect(() => {
    window.clearTimeout(leaving.current);
    const latest = finishRef;
    const pending = leaving;
    return () => {
      pending.current = window.setTimeout(() => latest.current(), 0);
    };
  }, []);

  const props = {
    ref,
    className: className ? `wb-editor ${className}` : 'wb-editor',
    defaultValue: text,
    'aria-label': label,
    spellCheck: true,
    onInput: (event: React.FormEvent<HTMLTextAreaElement | HTMLInputElement>) => {
      draft.current = event.currentTarget.value;
      grow();
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, TEXT_DELAY);
    },
    onBlur: () => finish(),
    onPointerDown: (event: React.PointerEvent) => event.stopPropagation(),
    onKeyDown: (event: React.KeyboardEvent) => {
      // Les autres touches sont du texte : la vue ne lit aucun raccourci dans un champ, ni un
      // collage (`inField`).
      const mod = isMac ? event.metaKey : event.ctrlKey;
      if (event.key === 'Escape' || (event.key === 'Enter' && (mod || single))) {
        // Échap ne ferme que le champ : parti d'un champ, il n'est pas lu par la vue.
        event.preventDefault();
        finish(true);
      }
    },
  };
  return single ? <input type="text" {...props} /> : <textarea rows={1} {...props} />;
}
