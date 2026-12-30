import { useEffect, useRef } from 'react';
import { useObjectDraft } from './objectDraft';
import { mergeText } from './objects';

interface Props {
  /** Le texte tel que le tableau l'a : il change quand un autre appareil l'écrit. */
  text: string;
  label: string;
  /** Classe de plus sur le champ (l'étiquette d'un connecteur a sa place à elle). */
  className?: string;
  /** Écrit le texte tapé (une écriture du tableau, hors du geste). */
  onText: (text: string) => unknown;
  /** Fin de l'écriture, au clavier (`byKey`) ou en quittant le champ (`useObjectDraft`). */
  onDone: (text: string, byKey: boolean) => void;
}

const same = (a: string, b: string) => a === b;

/**
 * Titre d'un cadre, ou étiquette d'un connecteur, en cours d'écriture : une ligne sans mise en
 * forme. Le texte d'un post-it, d'une forme ou d'un texte s'écrit dans `RichEditor`. L'interface
 * envoie le texte entier, le cœur en déduit la différence pour son `Y.Text` (ADR 0023 § 4).
 *
 * Astuce React : le champ n'est pas contrôlé (`defaultValue`). Un champ contrôlé redessinerait
 * l'objet à chaque frappe et replacerait le curseur ; ici React ne touche à sa valeur que pour
 * y fusionner un texte venu d'ailleurs.
 */
export function ObjectEditor({ text, label, className, onText, onDone }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const { type, finish } = useObjectDraft({
    value: text,
    same,
    merge: (known, draft, remote) => {
      const element = ref.current;
      const merged = mergeText(known, draft, remote, element?.selectionStart ?? draft.length);
      // Le curseur reste devant le même caractère.
      if (element && element.value !== merged.text) {
        element.value = merged.text;
        element.setSelectionRange(merged.cursor, merged.cursor);
      }
      return merged.text;
    },
    onWrite: onText,
    onDone,
  });

  useEffect(() => {
    const element = ref.current!;
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);

  return (
    <input
      type="text"
      ref={ref}
      className={className ? `wb-editor ${className}` : 'wb-editor'}
      defaultValue={text}
      aria-label={label}
      spellCheck
      onInput={(event) => type(event.currentTarget.value)}
      onBlur={() => finish()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // Les autres touches sont du texte : la vue ne lit aucun raccourci dans un champ, ni un
        // collage (`inField`).
        if (event.key === 'Escape' || event.key === 'Enter') {
          // Échap ne ferme que le champ : parti d'un champ, il n'est pas lu par la vue.
          event.preventDefault();
          finish(true);
        }
      }}
    />
  );
}
