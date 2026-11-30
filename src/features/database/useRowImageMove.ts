import type { Editor } from '@tiptap/core';
import { NodeSelection, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Mapping } from '@tiptap/pm/transform';
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { freezeEnd } from '@/features/editor/editorFreeze';
import type { ImageCoverOptions } from '@/features/editor/imageCover';
import { describeError, useT } from '@/i18n';
import { scrollBehavior } from '@/lib/motion';
import { toast, useToasts } from '@/store/toasts';
import { useDatabase } from './context';
import type { DatabaseContent, Row } from './model';
import { changeRow } from './ops';
import {
  coverValueOfImage,
  findImage,
  imageOfCover,
  lookOf,
  putBlockBack,
  rowContentOf,
  rowWithImageCover,
  sameLook,
  takeBlock,
  withLook,
  type RowLook,
} from './rowImageMove';
import { rowCoverImage } from './rowLook';

/*
 * Déplacer une image entre le contenu d'une ligne et sa couverture (règles : `rowImageMove.ts`).
 *
 * **Une seule écriture.** La couverture est un champ de la ligne, son contenu un document
 * ProseMirror rangé dans la même ligne de `db_rows` (#163). Le geste les envoie ensemble, dans une
 * écriture de la base (`commit`, `pages_update`) que le cœur fait en une transaction : la ligne
 * a ses deux champs d'avant ou ses deux champs d'après, jamais l'image à aucun des deux endroits,
 * même si l'application se ferme au milieu (`db_rows.rs`, test
 * `moving_an_image_between_content_and_cover_is_one_transaction`).
 *
 * **L'éditeur suit, après.** L'image ne quitte l'éditeur (ou n'y entre) qu'une fois l'écriture
 * faite. Si elle échoue, rien n'a bougé, ni à l'écran ni en base, et le message le dit. Ce que
 * l'éditeur enregistre ensuite de lui-même (`rows_content_set`) réécrit le même contenu ; s'il
 * échoue, la base a déjà le bon.
 *
 * **Annuler.** Le geste n'entre pas dans l'historique de l'éditeur (⌘/Ctrl + Z) : annuler la
 * frappe ne ramène pas l'image dans le contenu alors qu'elle est en couverture, et ne l'en retire
 * pas. Le message du geste a un bouton « Annuler », qui refait l'inverse par le même chemin : la
 * couverture d'avant à l'identique (position, hauteur, dégradé), l'image à sa place d'origine
 * avec sa légende et sa largeur. Il ne fait rien (et le dit) si l'image a bougé depuis, ou si la
 * fiche est fermée.
 */

// --- Éditeurs des fiches ouvertes -------------------------------------------------------------

/**
 * Éditeurs du contenu de chaque ligne ouverte (`base/ligne`) : la couverture y renvoie l'image.
 * Une liste : la même ligne peut avoir deux éditeurs un instant (le volet qui sort, la pleine page
 * qui entre ; en développement, React en crée un second qu'il détruit aussitôt). Le dernier créé
 * encore en vie sert.
 */
const editors = new Map<string, Editor[]>();
const listeners = new Set<() => void>();
const keyOf = (pageId: string, rowId: string) => `${pageId}/${rowId}`;

function setRowEditor(key: string, editor: Editor, alive: boolean) {
  const list = (editors.get(key) ?? []).filter((e) => e !== editor);
  if (alive) list.push(editor);
  if (list.length) editors.set(key, list);
  else editors.delete(key);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Éditeur du contenu de cette ligne, s'il est ouvert. */
export function useRowEditor(pageId: string, rowId: string): Editor | null {
  return useSyncExternalStore(subscribe, () => editors.get(keyOf(pageId, rowId))?.at(-1) ?? null);
}

// --- Le geste ---------------------------------------------------------------------------------

/**
 * Ce que fait un geste : sur l'éditeur (`null` : plus rien à faire), et sur la ligne. `at` : la
 * place du bloc touché, suivie ensuite pour « Annuler » ; `select` : ce qui prend le focus.
 */
interface Plan {
  edit: (
    state: EditorState,
  ) => { tr: Transaction; at: number; select: (tr: Transaction) => void } | null;
  look: (row: Row) => Row;
}

/** Position suivie dans l'éditeur à travers ses modifications, pour « Annuler ». */
function follow(editor: Editor, pos: number) {
  const mapping = new Mapping();
  let alive = true;
  const onTransaction = ({ transaction }: { transaction: Transaction }) =>
    mapping.appendMapping(transaction.mapping);
  const stop = () => {
    alive = false;
    editor.off('transaction', onTransaction);
    editor.off('destroy', stop);
  };
  editor.on('transaction', onTransaction);
  editor.on('destroy', stop);
  return { at: () => (alive && !editor.isDestroyed ? mapping.map(pos) : null), stop };
}

/**
 * Les deux sens du geste pour une ligne : `toCover` (option de l'éditeur de son contenu,
 * `imageCover.ts`) et `toContent` (bouton de sa couverture).
 */
export function useRowImageMove(rowId: string) {
  const { pageId, db, commit, change } = useDatabase();
  const t = useT();
  // Astuce React : les fonctions rendues ici sont gardées par l'éditeur à sa création ; elles
  // lisent la base et la traduction du dernier rendu par cette ref, mise à jour après chaque rendu.
  const latest = useRef({ db, commit, change, t });
  useLayoutEffect(() => {
    latest.current = { db, commit, change, t };
  });

  return useMemo(() => {
    const rowOf = () => latest.current.db.rows.find((r) => r.id === rowId) ?? null;

    /**
     * Le geste : l'écriture d'abord, l'éditeur ensuite. Rend la place du bloc touché dans
     * l'éditeur, ou `null` si rien n'a été fait.
     */
    const run = async (editor: Editor, plan: Plan): Promise<number | null> => {
      const { commit, change, t } = latest.current;
      // « Alléger les pages » réécrit cette base : le geste attend la fin, comme une fiche.
      await freezeEnd(pageId);
      if (editor.isDestroyed) return null;
      const planned = plan.edit(editor.state);
      if (!planned) return null;
      let before: RowLook | null = null;
      let after: RowLook | null = null;
      try {
        await commit(
          (d: DatabaseContent) =>
            changeRow(d, rowId, (row) => {
              before = lookOf(row);
              const next = plan.look(row);
              after = lookOf(next);
              return next;
            }),
          { rowId, content: rowContentOf(planned.tr.doc) },
        );
      } catch (error) {
        // Rien n'a été écrit : la couverture affichée redevient celle d'avant, si personne ne l'a
        // changée entre-temps ; le contenu, lui, n'a pas bougé.
        const [was, set] = [before as RowLook | null, after as RowLook | null];
        if (was && set)
          change((d) =>
            changeRow(d, rowId, (row) => (sameLook(row, set) ? withLook(row, was) : row)),
          );
        toast(t('database.row.imageMove.failed', { error: describeError(error) }), 'error');
        return null;
      }
      // Fiche fermée pendant l'écriture : la base a le geste, l'éditeur n'est plus là.
      if (editor.isDestroyed) return null;
      // L'éditeur a pu changer pendant l'écriture (frappe) : le geste est refait sur son état.
      const now = plan.edit(editor.state);
      if (!now) return null;
      now.tr.setMeta('addToHistory', false);
      now.select(now.tr);
      editor.view.dispatch(now.tr.scrollIntoView());
      editor.view.focus();
      return now.at;
    };

    const offerUndo = (message: string, undo: () => Promise<void>) =>
      useToasts.getState().push(
        {
          kind: 'success',
          message,
          action: {
            label: latest.current.t('database.row.imageMove.undo'),
            run: () => void undo(),
          },
        },
        8000,
      );
    const nothingToUndo = () => toast(latest.current.t('database.row.imageMove.undoGone'));

    /** Image du bloc en `pos` vers la couverture ; une image de couverture prend sa place. */
    const toCover = async (editor: Editor, pos: number) => {
      const node = editor.state.doc.nodeAt(pos);
      const value = node?.type.name === 'image' ? coverValueOfImage(node.attrs) : null;
      const row = rowOf();
      if (!node || !value || !row) return;
      const removed = node.toJSON();
      const previous = lookOf(row);
      const swapped = imageOfCover(row);
      const swappedValue = swapped ? coverValueOfImage(swapped) : null;
      const at = await run(editor, {
        edit: (state) => {
          const at = findImage(state.doc, pos, value);
          if (at === null) return null;
          const tr = state.tr;
          takeBlock(tr, at, swapped ? state.schema.nodes.image.create(swapped) : null);
          return {
            tr,
            at,
            // Le focus reste dans le contenu, là où était l'image (docs/UI.md §4).
            select: (tr) =>
              tr.setSelection(
                swapped ? NodeSelection.create(tr.doc, at) : Selection.near(tr.doc.resolve(at)),
              ),
          };
        },
        look: (r) => rowWithImageCover(r, node.attrs),
      });
      if (at === null) return;
      // La nouvelle couverture se montre, au plus court : le texte qui avait l'image reste en vue
      // dans une fiche courte.
      editor.view.dom
        .closest('.row-sheet')
        ?.querySelector('.page-cover')
        ?.scrollIntoView?.({ block: 'nearest', behavior: scrollBehavior() });
      const place = follow(editor, at);
      const { t } = latest.current;
      offerUndo(
        t(swapped ? 'database.row.imageMove.swapped' : 'database.row.imageMove.toCover'),
        async () => {
          const current = rowOf();
          // Rien à annuler si la couverture a changé depuis, ou si la fiche est fermée.
          if (place.at() === null || !current || rowCoverImage(current) !== value)
            return nothingToUndo();
          const back = editor.state.schema.nodeFromJSON(removed);
          const done = await run(editor, {
            edit: (state) => {
              const at = place.at();
              if (at === null) return null;
              const tr = state.tr;
              // L'ancienne couverture, si elle est venue à cette place, la rend ; sinon l'image
              // revient là où elle était.
              const here = swappedValue ? findImage(state.doc, at, swappedValue) : null;
              if (here !== null) takeBlock(tr, here, back);
              else putBlockBack(tr, at, back);
              const near = tr.mapping.map(here ?? at, -1);
              const image = findImage(tr.doc, near, value) ?? near;
              return {
                tr,
                at: image,
                select: (tr) => {
                  if (tr.doc.nodeAt(image)) tr.setSelection(NodeSelection.create(tr.doc, image));
                },
              };
            },
            look: (r) => withLook(r, previous),
          });
          if (done !== null) place.stop();
        },
      );
    };

    /** Couverture de la ligne vers la tête de son contenu ; la ligne n'a plus de couverture. */
    const toContent = async (editor: Editor) => {
      const row = rowOf();
      const attrs = row ? imageOfCover(row) : null;
      const value = attrs ? coverValueOfImage(attrs) : null;
      if (!row || !attrs || !value) return;
      const previous = lookOf(row);
      const at = await run(editor, {
        edit: (state) => ({
          tr: state.tr.insert(0, state.schema.nodes.image.create(attrs)),
          at: 0,
          // Le focus va à l'image arrivée : le bouton de la couverture disparaît avec elle.
          select: (tr) => tr.setSelection(NodeSelection.create(tr.doc, 0)),
        }),
        look: (r) => withLook(r, {}),
      });
      if (at === null) return;
      const place = follow(editor, at);
      offerUndo(latest.current.t('database.row.imageMove.toContent'), async () => {
        const current = rowOf();
        const at = place.at();
        // Rien à annuler si la ligne a repris une couverture, ou si l'image a quitté le contenu.
        if (
          at === null ||
          !current ||
          current.cover ||
          current.coverLook ||
          findImage(editor.state.doc, at, value) === null
        )
          return nothingToUndo();
        const done = await run(editor, {
          edit: (state) => {
            const from = place.at();
            const image = from === null ? null : findImage(state.doc, from, value);
            if (image === null) return null;
            const tr = state.tr;
            takeBlock(tr, image, null);
            return {
              tr,
              at: image,
              select: (tr) => tr.setSelection(Selection.near(tr.doc.resolve(image))),
            };
          },
          look: (r) => withLook(r, previous),
        });
        if (done !== null) place.stop();
      });
    };

    const options: ImageCoverOptions = {
      toCover: (editor, pos) => void toCover(editor, pos),
      onEditor: (editor, alive) => setRowEditor(keyOf(pageId, rowId), editor, alive),
    };
    return { options, toContent };
  }, [pageId, rowId]);
}
