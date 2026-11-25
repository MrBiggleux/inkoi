import { Extension } from '@tiptap/core';
import type { Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { create } from 'zustand';
import { isMenuKey, useMenu, type MenuItem } from '@/bestiaire/contextMenu';
import { t } from '@/i18n';
import type { PageSummary } from '@/lib/types';

/**
 * Menu de la sélection (clic droit, touche Menu, Maj+F10) et « Déplacer vers… » : le texte
 * sélectionné part à la fin d'une autre page, ou dans une nouvelle page (juste après la page
 * ouverte si on le souhaite). Il n'est retiré de la page d'origine qu'une fois écrit ailleurs.
 */

type Block = Record<string, unknown>;

export interface MoveTextRequest {
  view: EditorView;
  /** Page d'origine. */
  pageId: string;
  from: number;
  to: number;
  /** Contenu sélectionné à l'ouverture : il n'est retiré que s'il n'a pas changé. */
  slice: Slice;
  /** Blocs à écrire dans la page de destination. */
  blocks: Block[];
}

interface MoveTextState {
  request: MoveTextRequest | null;
  open: (request: MoveTextRequest) => void;
  close: () => void;
}

export const useMoveText = create<MoveTextState>()((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null }),
}));

/**
 * Blocs de la sélection, valides à la racine d'un document. Une sélection qui ne tient pas seule
 * (quelques cellules d'un tableau…) part en paragraphes de texte : rien n'est perdu.
 */
export function selectionBlocks(state: EditorState): Block[] {
  const { from, to } = state.selection;
  const json = (state.selection.content().content.toJSON() ?? []) as Block[];
  try {
    state.schema.nodeFromJSON({ type: 'doc', content: json }).check();
    if (json.length) return json;
  } catch {
    // Forme invalide hors de son contexte : repli en texte.
  }
  return state.doc
    .textBetween(from, to, '\n', ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }));
}

/** Ouvre « Déplacer vers… » pour la sélection courante. */
export function openMoveText(view: EditorView, pageId: string) {
  const { state } = view;
  if (state.selection.empty || !view.editable) return;
  const { from, to } = state.selection;
  useMoveText.getState().open({
    view,
    pageId,
    from,
    to,
    slice: state.doc.slice(from, to),
    blocks: selectionBlocks(state),
  });
}

/**
 * Retire le texte déplacé de la page d'origine, s'il est toujours là, à l'identique. Sinon (texte
 * modifié entre-temps, page fermée), rien n'est retiré : le texte est copié, jamais perdu.
 */
export function removeMoved(request: MoveTextRequest): boolean {
  const { view, from, to, slice } = request;
  if (view.isDestroyed) return false;
  const { doc } = view.state;
  if (to > doc.content.size || !doc.slice(from, to).eq(slice)) return false;
  view.dispatch(view.state.tr.deleteRange(from, to).scrollIntoView());
  return true;
}

/** Place d'une page juste après `currentId` : même parent, même espace, avant la sœur suivante. */
export function placeAfter(
  pages: readonly PageSummary[],
  currentId: string,
): { parentId: string | null; beforeId: string | null; spaceId: string | null } {
  const current = pages.find((p) => p.id === currentId);
  if (!current) return { parentId: null, beforeId: null, spaceId: null };
  const siblings = pages
    .filter((p) => p.parentId === current.parentId && p.spaceId === current.spaceId)
    .sort((a, b) => a.position - b.position);
  const next = siblings[siblings.findIndex((p) => p.id === currentId) + 1];
  return { parentId: current.parentId, beforeId: next?.id ?? null, spaceId: current.spaceId };
}

function menuItems(view: EditorView, pageId: string): MenuItem[] {
  const editable = view.editable;
  // Le menu se ferme avant l'action : le focus revient d'abord à l'éditeur, avec sa sélection.
  const run = (command: 'cut' | 'copy') => () => {
    view.focus();
    document.execCommand(command);
  };
  return [
    { label: t('editor.moveText.cut'), disabled: !editable, onClick: run('cut') },
    { label: t('editor.moveText.copy'), onClick: run('copy') },
    '-',
    {
      label: t('editor.moveText.menu'),
      disabled: !editable,
      onClick: () => openMoveText(view, pageId),
    },
  ];
}

function showMenu(view: EditorView, pageId: string, at?: { x: number; y: number }) {
  const coords = view.coordsAtPos(view.state.selection.from);
  useMenu.getState().show({
    x: at?.x ?? coords.left,
    y: at?.y ?? coords.bottom + 4,
    items: menuItems(view, pageId),
    focusFirst: !at,
    returnFocus: view.dom as HTMLElement,
  });
}

/** Extension de l'éditeur : menu de la sélection. Placée après le correcteur (mot souligné d'abord). */
export const SelectionMenu = Extension.create<{ pageId: string }>({
  name: 'selectionMenu',
  addOptions() {
    return { pageId: '' };
  },
  addProseMirrorPlugins() {
    const { pageId } = this.options;
    return [
      new Plugin({
        key: new PluginKey('selectionMenu'),
        props: {
          handleDOMEvents: {
            contextmenu(view, event) {
              const { selection } = view.state;
              if (selection.empty) return false;
              // Clic droit hors de la sélection : le menu habituel.
              const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
              if (hit && (hit.pos < selection.from || hit.pos > selection.to)) return false;
              event.preventDefault();
              showMenu(view, pageId, { x: event.clientX, y: event.clientY });
              return true;
            },
          },
          handleKeyDown(view, event) {
            if (!isMenuKey(event) || view.state.selection.empty) return false;
            event.preventDefault();
            showMenu(view, pageId);
            return true;
          },
        },
      }),
    ];
  },
});
