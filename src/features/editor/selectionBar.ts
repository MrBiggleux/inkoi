import type { Editor } from '@tiptap/core';
import { NodeSelection, PluginKey, type EditorState } from '@tiptap/pm/state';
import type {
  FocusEvent as ReactFocusEvent,
  ClipboardEvent as ReactClipboardEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react';

/**
 * Gestionnaires de la barre de la sélection (`BubbleMenu` de `DocumentEditor.tsx`), à part pour
 * être testés sur le vrai `BubbleMenu` (`selectionBar.test.tsx`).
 */

/** Champ de saisie de la barre (adresse d'un lien, consigne de l'IA) : il garde son focus. */
export const isField = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest('input, textarea, [contenteditable="true"]');

/**
 * Barre de mise en forme : un clic sur un bouton ne prend pas le focus à l'éditeur. Sinon la
 * barre reste affichée, focus sur le bouton, et ⌘/Ctrl + V ne remplace plus la sélection.
 */
export function keepEditorFocus(event: { target: EventTarget | null; preventDefault(): void }) {
  if (!isField(event.target)) event.preventDefault();
}

/**
 * Évènement natif d'un gestionnaire posé sur `BubbleMenu`. TipTap 3 y passe un objet créé par
 * `Object.create(évènement)` : lire `key` ou `clipboardData` dessus lève « Illegal invocation »
 * (accesseurs natifs appelés sur un autre objet). `nativeEvent` est le vrai évènement.
 */
export const nativeOf = <E extends Event>(event: { nativeEvent?: E } | E): E =>
  ('nativeEvent' in event && event.nativeEvent ? event.nativeEvent : event) as E;

/** Collage arrivé sur la barre malgré tout : remis à l'éditeur, à la place de la sélection. */
export function pasteIntoEditor(editor: Editor, event: ReactClipboardEvent<HTMLElement>) {
  const native = nativeOf<ClipboardEvent>(event);
  if (isField(native.target) || !native.clipboardData) return;
  native.preventDefault();
  const html = native.clipboardData.getData('text/html');
  const text = native.clipboardData.getData('text/plain');
  editor.commands.focus();
  if (html) editor.view.pasteHTML(html);
  else if (text) editor.view.pasteText(text);
}

/**
 * Clavier dans la barre de la sélection (rôle `toolbar`) : flèches gauche et droite d'un bouton
 * à l'autre, Début et Fin ; Échap rend le focus au texte, sélection gardée. Un champ (adresse
 * d'un lien, consigne de l'IA) garde ses flèches, et un menu ouvert ferme d'abord.
 */
export function moveInToolbar(editor: Editor, event: ReactKeyboardEvent<HTMLElement>) {
  const native = nativeOf<KeyboardEvent>(event);
  const bar = event.currentTarget;
  const target = native.target as HTMLElement;
  const menus = '.tc-popover, .case-popover, .ai-popover';
  if (isField(target) || target.closest(menus)) return;
  // Menu de couleurs, de casse ou de l'IA ouvert, focus sur son bouton : c'est lui que ferme Échap.
  if (target.closest('.tc-menu, .case-menu, .ai-menu') && bar.querySelector(menus)) return;
  if (native.key === 'Escape') {
    native.preventDefault();
    native.stopPropagation();
    editor.commands.focus();
    return;
  }
  const buttons = [
    ...bar.querySelectorAll<HTMLButtonElement>(
      '.bubble-group > button:not(:disabled), .bubble-group > :is(.tc-menu, .case-menu) > button, .bubble-group .ai-trigger',
    ),
  ];
  // Focus sur la barre elle-même (TipTap lui donne `tabindex="0"`) : la flèche entre dedans.
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0 && document.activeElement !== bar) return;
  const key = native.key;
  const to =
    key === 'ArrowRight'
      ? (at + 1) % buttons.length
      : key === 'ArrowLeft'
        ? at < 0
          ? buttons.length - 1
          : (at - 1 + buttons.length) % buttons.length
        : key === 'Home'
          ? 0
          : key === 'End'
            ? buttons.length - 1
            : -1;
  if (to < 0 || !buttons.length) return;
  native.preventDefault();
  buttons[to].focus();
}

/** Greffon de la barre (`BubbleMenu`) : la nommer permet de la cacher par une transaction. */
export const SELECTION_BAR = new PluginKey('selectionBar');

/**
 * La barre se montre-t-elle ? Une sélection de texte non vide, dans un éditeur modifiable, avec le
 * focus dans l'éditeur ou sur un de ses boutons (Tab, flèches).
 */
export function shouldShowBar({
  editor,
  element,
  state,
  from,
  to,
}: {
  editor: Editor;
  element: HTMLElement;
  state: EditorState;
  from: number;
  to: number;
}): boolean {
  const { selection } = state;
  // Le menu se met à jour avec un délai : la page a pu changer entre-temps, et lire
  // `editor.view` d'un éditeur démonté lève une erreur.
  if (editor.isDestroyed) return false;
  if (!editor.isEditable || selection.empty || selection instanceof NodeSelection) return false;
  // Saisie dans un bloc spécial (calcul, recherche Jira, légende…) : pas de mise en forme.
  const active = document.activeElement;
  if (active && active !== editor.view.dom && editor.view.dom.contains(active)) return false;
  const focused = editor.view.hasFocus() || element.contains(active);
  return focused && state.doc.textBetween(from, to).trim().length > 0;
}

/** Focus parti de la barre vers autre chose que la barre ou le texte : elle se cache. */
export function leaveBar(editor: Editor, event: ReactFocusEvent<HTMLElement>) {
  const next = nativeOf<FocusEvent>(event).relatedTarget as Node | null;
  const bar = event.currentTarget;
  if (editor.isDestroyed || (next && (bar.contains(next) || editor.view.dom.contains(next))))
    return;
  // À l'image suivante, pas pendant la sortie du focus : Tiptap retire la barre du document, et
  // Chromium refuse de retirer un élément qui est en train de perdre le focus.
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (editor.isDestroyed || bar.contains(active) || editor.view.dom.contains(active)) return;
    editor.view.dispatch(editor.state.tr.setMeta(SELECTION_BAR, 'hide'));
  });
}
