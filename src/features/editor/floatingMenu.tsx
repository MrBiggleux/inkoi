import { ReactRenderer } from '@tiptap/react';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';

/** Choix d'un menu flottant (« / », « [[ »…). */
export interface MenuChoice {
  key: string;
  title: string;
  hint?: string;
  icon: ReactNode;
  /** Intitulé de section affiché au-dessus du premier choix de chaque groupe. */
  group?: string;
}

export interface MenuHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

interface ChoiceMenuProps<T extends MenuChoice> extends SuggestionProps<T, T> {
  ref?: Ref<MenuHandle>;
  empty: string;
}

// React 19 : `ref` est une prop comme les autres, plus besoin de forwardRef.
function ChoiceMenu<T extends MenuChoice>({
  items,
  query,
  command,
  ref,
  empty,
}: ChoiceMenuProps<T>) {
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  // Nouvelle liste, ajustée pendant le rendu. Après une frappe, la sélection revient au premier
  // choix ; pour la même saisie (des choix arrivés plus tard s'ajoutent), elle reste sur le même.
  const [shown, setShown] = useState({ items, query });
  if (shown.items !== items) {
    const key = shown.query === query ? shown.items[selected]?.key : undefined;
    const kept = key === undefined ? -1 : items.findIndex((item) => item.key === key);
    setShown({ items, query });
    setSelected(Math.max(kept, 0));
  }
  // Au clavier, l'élément choisi reste visible même si la liste défile.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (items.length === 0) return false;
      if (event.key === 'ArrowDown') setSelected((i) => (i + 1) % items.length);
      else if (event.key === 'ArrowUp') setSelected((i) => (i - 1 + items.length) % items.length);
      else if (event.key === 'Enter' || event.key === 'Tab') command(items[selected]);
      else return false;
      return true;
    },
  }));

  if (items.length === 0) return <div className="slash-menu slash-empty">{empty}</div>;
  return (
    <div ref={list} className="slash-menu" role="listbox">
      {items.map((item, index) => (
        <div key={item.key} className="slash-entry">
          {item.group && item.group !== items[index - 1]?.group && (
            <p className="slash-group">{item.group}</p>
          )}
          <button
            role="option"
            aria-selected={index === selected}
            className={index === selected ? 'is-selected' : ''}
            // Mouvement réel seulement : un menu qui apparaît sous la souris ne change pas le choix.
            onMouseMove={() => index !== selected && setSelected(index)}
            onMouseDown={(e) => {
              e.preventDefault();
              command(item);
            }}
          >
            <span className="slash-icon">{item.icon}</span>
            <span>
              <strong>{item.title}</strong>
              {item.hint && <small>{item.hint}</small>}
            </span>
          </button>
        </div>
      ))}
    </div>
  );
}

const GAP = 6;
const MARGIN = 8;
const MAX_HEIGHT = 340;

/**
 * Place le menu sous le curseur, ou au-dessus quand la place manque (bas de page) ;
 * sa hauteur est bornée à l'espace disponible pour que rien ne sorte de l'écran.
 */
function place(element: HTMLElement, rect: DOMRect | null | undefined) {
  if (!rect) return;
  const menu = element.firstElementChild as HTMLElement | null;
  if (!menu) return;
  const below = window.innerHeight - rect.bottom - GAP - MARGIN;
  const above = rect.top - GAP - MARGIN;
  menu.style.maxHeight = '';
  const natural = Math.min(menu.scrollHeight, MAX_HEIGHT);
  const showBelow = natural <= below || below >= above;
  const height = Math.min(natural, showBelow ? below : above);
  menu.style.maxHeight = `${height}px`;
  element.style.top = `${showBelow ? rect.bottom + GAP : rect.top - GAP - height}px`;
  element.style.left = `${Math.max(MARGIN, Math.min(rect.left, window.innerWidth - menu.offsetWidth - MARGIN))}px`;
  element.style.visibility = '';
}

/** Après le rendu React (contenu et donc hauteur à jour). */
const placeSoon = (element: HTMLElement, rect: DOMRect | null | undefined) =>
  requestAnimationFrame(() => place(element, rect));

/**
 * Rendu d'une suggestion TipTap sous forme de menu flottant, au clavier comme à la souris.
 * `empty` est lu à chaque affichage : le texte suit la langue courante.
 *
 * `instant` : les choix connus sans attendre, montrés pendant que des choix demandés au moteur
 * sont en route (`loading`). Sans lui, TipTap montre une liste vide pendant l'attente : le menu
 * dirait « aucun choix », et Entrée irait à l'éditeur. Les choix arrivés ensuite remplacent la
 * liste, en gardant la sélection.
 */
export function floatingMenu<T extends MenuChoice>(
  empty: () => string,
  instant?: (props: SuggestionProps<T, T>) => T[],
) {
  // Les propriétés de TipTap passent telles quelles au composant ; seule la liste change pendant
  // l'attente.
  const shown = (props: SuggestionProps<T, T>): ChoiceMenuProps<T> => ({
    ...props,
    items: props.loading && instant ? instant(props) : props.items,
    empty: empty(),
  });
  return () => {
    let renderer: ReactRenderer<MenuHandle, ChoiceMenuProps<T>> | undefined;
    const close = () => {
      renderer?.destroy();
      renderer?.element.remove();
      renderer = undefined;
    };
    return {
      onStart(props: SuggestionProps<T, T>) {
        renderer = new ReactRenderer(ChoiceMenu<T>, {
          props: shown(props),
          editor: props.editor,
        });
        renderer.element.classList.add('slash-anchor');
        // Masqué jusqu'à son placement, mesuré après le premier rendu.
        renderer.element.style.visibility = 'hidden';
        document.body.append(renderer.element);
        placeSoon(renderer.element, props.clientRect?.());
      },
      onUpdate(props: SuggestionProps<T, T>) {
        renderer?.updateProps(shown(props));
        if (renderer) placeSoon(renderer.element, props.clientRect?.());
      },
      onKeyDown(props: SuggestionKeyDownProps) {
        if (props.event.key === 'Escape') {
          close();
          return true;
        }
        return renderer?.ref?.onKeyDown(props) ?? false;
      },
      onExit: close,
    };
  };
}

/** Compare sans tenir compte de la casse ni des accents. */
export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
