import type { Editor } from '@tiptap/core';
import { NodeSelection, Selection } from '@tiptap/pm/state';
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { freezeEnd, freezePage, isFrozen } from '@/features/editor/editorFreeze';
import type { ImageCoverOptions } from '@/features/editor/imageCover';
import { describeError, t as translate, useT } from '@/i18n';
import { backend, type RowImageMove, type RowImageMoved } from '@/lib/backend';
import { flushPendingSaves } from '@/lib/hooks';
import { scrollBehavior } from '@/lib/motion';
import { useAgenda } from '@/store/agenda';
import { linksMayHaveChanged } from '@/store/linkIndex';
import { toast, useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { useDatabase } from './context';
import type { Row, RowCoverLook } from './model';
import {
  coverStateOf,
  imageInContent,
  imageOfCover,
  keptImageAttrs,
  moveToContent,
  moveToCover,
  pathAt,
  replayOf,
} from './rowImageMove';
import { rowCoverImage } from './rowLook';
import { rewriteTimeout } from './rowRewrite';
import { holdBase, rowWritten } from './rowSync';

/*
 * Déplacer une image entre le contenu d'une ligne et sa couverture (règles : `rowImageMove.ts`).
 *
 * **Le cœur fait le déplacement** (`rows_image_move`, `crates/inkoi-core/src/row_image.rs`) : il
 * lit la ligne et son contenu, les change et les écrit dans une transaction, et refuse sans rien
 * écrire si la couverture n'est plus celle attendue ou si une image disparaissait. L'image est
 * donc toujours à un endroit au moins dans ce qui est enregistré, même si l'application se ferme
 * au milieu.
 *
 * **Rien ne repasse par-dessus.** Le contenu d'une fiche ouverte s'enregistre aussi de lui-même
 * (`RowContentEditor`), et chaque vue de la base enregistre la base entière. Pendant le geste :
 * - les fiches de la base sont gelées (`freezePage`, comme pour une tâche cochée depuis la vue
 *   Tâches) : ce qu'elles avaient à écrire part d'abord, ce qu'elles écriraient ensuite est
 *   retenu, puis elles relisent leur contenu. Si une fiche a remis l'ancien contenu malgré tout,
 *   le geste est rejoué sur ce qu'elle a écrit (il est idempotent) ;
 * - les vues de la base retiennent leurs enregistrements (`holdBase`), reçoivent la ligne telle
 *   que le cœur l'a écrite (`rowWritten`), puis enregistrent leur état d'alors.
 *
 * **Annuler.** Le geste n'entre pas dans l'historique de l'éditeur (⌘/Ctrl + Z) : la fiche relit
 * son contenu hors historique. Le message du geste a un bouton « Annuler », qui refait l'inverse
 * par le même chemin, à partir de ce qui est enregistré **au moment d'annuler** : l'image telle
 * qu'elle est alors (une légende tapée entre-temps reste), la couverture d'avant avec son cadrage.
 * Il ne fait rien, et le dit, si la couverture ou l'image a changé depuis.
 */

// --- Éditeurs des fiches ouvertes -------------------------------------------------------------

/**
 * Éditeurs du contenu de chaque ligne ouverte (`base/ligne`) : la couverture y voit si le contenu
 * est chargé et modifiable, et le geste y rend le focus. Une liste : la même ligne peut avoir deux
 * éditeurs un instant (le volet qui sort, la pleine page qui entre ; en développement, React en
 * crée un second qu'il détruit aussitôt). Le dernier créé encore en vie sert.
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

const rowEditor = (pageId: string, rowId: string) =>
  editors.get(keyOf(pageId, rowId))?.findLast((e) => !e.isDestroyed) ?? null;

/** Éditeur du contenu de cette ligne, s'il est ouvert. */
export function useRowEditor(pageId: string, rowId: string): Editor | null {
  return useSyncExternalStore(subscribe, () => rowEditor(pageId, rowId));
}

// --- Le geste ---------------------------------------------------------------------------------

/** Reprises quand une fiche ouverte remet l'ancien contenu pendant le geste. */
const ATTEMPTS = 3;

/** Gestes de chaque base, l'un après l'autre : deux clics de suite ne se croisent pas. */
const queues = new Map<string, Promise<unknown>>();

function queued<T>(pageId: string, run: () => Promise<T>): Promise<T> {
  const next = (queues.get(pageId) ?? Promise.resolve()).then(run);
  const tail = next.catch(() => undefined);
  queues.set(pageId, tail);
  void tail.then(() => {
    if (queues.get(pageId) === tail) queues.delete(pageId);
  });
  return next;
}

/** Ce que construit un geste, à partir de la ligne et du contenu enregistrés à cet instant. */
type Build = (row: Row, content: unknown) => RowImageMove | null;

/**
 * Une étape d'avant l'écriture (écriture en cours des fiches, lecture du contenu) qui ne finit pas
 * dans le délai (`rewriteTimeout`) : rien n'a été écrit, la base est dégelée.
 */
class MoveTimeout extends Error {
  constructor() {
    super(translate('database.row.imageMove.timeout'));
  }
}

function limited<T>(step: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new MoveTimeout()), rewriteTimeout.ms);
  });
  return Promise.race([step, limit]).finally(() => clearTimeout(timer));
}

/**
 * L'écriture du cœur, elle, n'a pas de délai : abandonnée en route, elle aboutirait quand même,
 * sans que la fiche relise son contenu ni que les vues reçoivent la ligne, et la première frappe
 * remettrait le contenu d'avant (l'image à aucun des deux endroits). Son issue réelle est donc
 * attendue ; passé le délai, un message dit que le geste attend la base.
 */
async function outcome<T>(write: Promise<T>): Promise<T> {
  const timer = setTimeout(
    () => toast(translate('database.row.imageMove.waiting')),
    rewriteTimeout.ms,
  );
  try {
    return await write;
  } finally {
    clearTimeout(timer);
  }
}

/** Une fiche a remis l'ancien contenu à chaque reprise : le geste n'a pas pu se faire. */
class MoveConflict extends Error {
  constructor() {
    super(translate('database.row.imageMove.conflict'));
  }
}

/**
 * Le geste, du gel des fiches à leur relecture. Rend ce que le cœur a écrit, ou `null` si le geste
 * n'a plus d'objet (`build` rend `null`). Rejette si le cœur refuse ou si une étape n'aboutit pas ;
 * la base est alors dégelée et rien n'a été écrit par ce geste.
 */
async function moveImage(
  pageId: string,
  rowId: string,
  rowOf: () => Row | null,
  build: Build,
): Promise<{ moved: RowImageMoved; request: RowImageMove } | null> {
  let request: RowImageMove | null = null;
  let moved: RowImageMoved | null = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    // Une autre réécriture de la base (tâche cochée, allègement) passe d'abord.
    while (isFrozen(pageId)) await freezeEnd(pageId);
    // Ce qui attendait (saisie de la fiche, base) part avant le geste, dans l'ordre d'envoi.
    flushPendingSaves();
    const release = holdBase(pageId);
    const frozen = freezePage(pageId);
    try {
      await limited(frozen.settled());
      const row = rowOf();
      if (!request) {
        const content = row ? await limited(backend.getRowContent(pageId, rowId)) : null;
        request = row ? build(row, content) : null;
        if (!request) {
          frozen.thaw();
          release();
          return null;
        }
      }
      moved = await outcome(
        backend.moveRowImage(pageId, rowId, attempt === 1 ? request : replayOf(request, moved)),
      );
    } catch (error) {
      frozen.thaw();
      release();
      throw error;
    }
    const written = (result: RowImageMoved) => {
      rowWritten(pageId, { ...(result.row as unknown as Row), preview: result.preview });
      useAgenda.getState().updateRow(pageId, rowId, result.content);
    };
    // Les vues reçoivent la ligne écrite, puis les fiches relisent leur contenu. Ce qu'une fiche
    // de cette ligne enregistrait pendant le geste n'est pas écrit tel quel (il remettrait
    // l'ancien contenu, l'image à aucun des deux endroits un instant) : le cœur y applique le
    // geste et l'écrit, en une fois.
    written(moved);
    const replay = replayOf(request, moved);
    const redo = await frozen.rewritten(rowId, async (content) => {
      moved = await outcome(backend.moveRowImage(pageId, rowId, { ...replay, over: { content } }));
      written(moved);
    });
    release();
    linksMayHaveChanged();
    useWorkspace.getState().rowContentSaved(pageId);
    if (!redo) return { moved, request };
  }
  throw new MoveConflict();
}

/** Allure d'une couverture : seulement son cadrage (position, hauteur), pour la rendre. */
const layoutOf = (look: RowCoverLook | null | undefined): RowCoverLook => ({
  ...(typeof look?.y === 'number' ? { y: look.y } : {}),
  ...(look?.height ? { height: look.height } : {}),
});

/**
 * Les deux sens du geste pour une ligne : `toCover` (option de l'éditeur de son contenu,
 * `imageCover.ts`) et `toContent` (bouton de sa couverture).
 */
export function useRowImageMove(rowId: string) {
  const { pageId, db } = useDatabase();
  const t = useT();
  // Astuce React : les fonctions rendues ici sont gardées par l'éditeur à sa création ; elles
  // lisent la base et la traduction du dernier rendu par cette ref, mise à jour après chaque rendu.
  const latest = useRef({ db, t });
  useLayoutEffect(() => {
    latest.current = { db, t };
  });

  return useMemo(() => {
    const rowOf = () => latest.current.db.rows.find((r) => r.id === rowId) ?? null;
    const fail = (error: unknown) =>
      toast(
        latest.current.t('database.row.imageMove.failed', { error: describeError(error) }),
        'error',
      );
    const attempt = (build: Build) => queued(pageId, () => moveImage(pageId, rowId, rowOf, build));
    const run = (build: Build) =>
      attempt(build).catch((error: unknown) => {
        fail(error);
        return null;
      });
    const offerUndo = (message: string, undo: Build) => {
      // Le bouton reste dans le centre de notifications : une fois le geste défait, il le dit au
      // lieu de recommencer (le cœur, lui, ne remettrait pas un second bloc : `twins`).
      let undone = false;
      return useToasts.getState().push(
        {
          kind: 'success',
          message,
          action: {
            label: latest.current.t('database.row.imageMove.undo'),
            run: () =>
              void (undone ? Promise.resolve(null) : attempt(undo)).then((done) => {
                if (done) undone = true;
                else toast(latest.current.t('database.row.imageMove.undoGone'));
              }, fail),
          },
        },
        8000,
      );
    };
    /** Le focus revient à la fiche (docs/UI.md §4) : à la place de l'image, ou sur elle. */
    const focus = (select: (editor: Editor) => void) => {
      const editor = rowEditor(pageId, rowId);
      if (!editor || !editor.isEditable) return;
      select(editor);
      editor.view.focus();
    };

    /** Image du bloc en `pos` vers la couverture ; une image de couverture prend sa place. */
    const toCover = async (editor: Editor, pos: number) => {
      const node = editor.state.doc.nodeAt(pos);
      if (node?.type.name !== 'image') return;
      const attrs = { ...node.attrs };
      const path = pathAt(editor.state.doc, pos);
      const before = rowOf();
      const done = await run((row) => moveToCover(row, attrs, path));
      if (!done) return;
      const { request, moved } = done;
      // La couverture telle qu'écrite : une image intégrée y porte l'identifiant de la pièce
      // jointe que le cœur en a fait, pas la `data:` demandée.
      const value = rowCoverImage(moved.row as Pick<Row, 'cover' | 'coverLook'>) ?? request.cover!;
      // Une image de couverture a pris la place de celle-ci dans le contenu : seulement si le
      // cœur dit qu'un bloc y est entré. Il n'en entre pas quand le contenu a déjà un bloc de
      // l'ancienne couverture qui porte tout ce qu'il porterait ; « Annuler » n'a alors aucun bloc
      // à en retirer.
      const swappedValue = moved.put ?? null;
      const swapped = !!swappedValue;
      focus((e) => {
        const at = Math.min(pos, e.state.doc.content.size);
        const tr = e.state.tr.setSelection(
          swapped && e.state.doc.nodeAt(at)?.type.name === 'image'
            ? NodeSelection.create(e.state.doc, at)
            : Selection.near(e.state.doc.resolve(at)),
        );
        e.view.dispatch(tr.setMeta('addToHistory', false));
        // La nouvelle couverture se montre, au plus court.
        e.view.dom
          .closest('.row-sheet')
          ?.querySelector('.page-cover')
          ?.scrollIntoView?.({ block: 'nearest', behavior: scrollBehavior() });
      });
      const previous = before ? { cover: before.cover, coverLook: before.coverLook } : {};
      offerUndo(
        latest.current.t(
          swapped ? 'database.row.imageMove.swapped' : 'database.row.imageMove.toCover',
        ),
        (row, content) => {
          // La couverture a changé depuis : plus rien à annuler.
          if (rowCoverImage(row) !== value) return null;
          // Le bloc remis est celui que le cœur a compté : l'image de la couverture écrite par le
          // geste, avec ce qu'elle gardait alors (`moved.row`), pas celle de maintenant, qui a pu
          // perdre depuis ce qu'elle gardait (ligne réécrite d'ailleurs) sans changer d'image.
          const back = imageOfCover(moved.row as Pick<Row, 'cover' | 'coverLook'>);
          if (!back) return null;
          const node = { type: 'image', attrs: back };
          // Blocs identiques à ce bloc que le contenu avait juste après le geste, comptés par le
          // cœur avec le geste (`moved.twins`, ADR 0006) : il n'entre que si le contenu n'en a
          // pas davantage (pas de second bloc à un second « Annuler »).
          const { twins } = moved;
          if (swappedValue) {
            // L'ancienne couverture, telle qu'elle est maintenant dans le contenu, y revient :
            // le bloc que le geste a mis à la place de l'image, pas un autre de la même image.
            const old = imageInContent(content, swappedValue, path);
            if (!old) return null;
            const look = { ...layoutOf(previous.coverLook), image: keptImageAttrs(old.attrs) };
            return {
              expect: [coverStateOf(row)],
              take: { value: swappedValue, path: old.path },
              put: { node, path: old.path, twins },
              cover: swappedValue,
              coverLook: Object.keys(look.image).length ? look : layoutOf(previous.coverLook),
            };
          }
          // Sinon l'image retourne à sa place, et la couverture d'avant (dégradé, couleur) revient.
          return {
            expect: [coverStateOf(row)],
            take: null,
            put: { node, path, twins },
            cover: previous.cover ?? null,
            coverLook: previous.coverLook ?? null,
          };
        },
      );
    };

    /** Couverture de la ligne vers la tête de son contenu ; la ligne n'a plus de couverture. */
    const toContent = async () => {
      const before = rowOf();
      const done = await run((row) => moveToContent(row));
      if (!done) return;
      // Le bloc réellement entré dans le contenu ; aucun si le contenu a déjà un bloc de la même
      // image qui porte déjà tout ce qu'il porterait : seule la couverture est alors partie.
      const value = done.moved.put ?? null;
      // Le focus va à l'image arrivée : le bouton de la couverture disparaît avec elle.
      focus((e) => {
        if (!value || e.state.doc.firstChild?.type.name !== 'image') return;
        e.view.dispatch(
          e.state.tr
            .setSelection(NodeSelection.create(e.state.doc, 0))
            .setMeta('addToHistory', false),
        );
      });
      const previous = layoutOf(before?.coverLook);
      offerUndo(
        latest.current.t(
          value ? 'database.row.imageMove.toContent' : 'database.row.imageMove.alreadyInContent',
        ),
        (row, content) => {
          // La ligne a repris une couverture : rien à annuler.
          if (row.cover || row.coverLook) return null;
          if (!value) {
            // Rien n'est entré dans le contenu : la couverture d'avant revient seule, telle
            // qu'elle était, et le bloc qui y était déjà n'est pas touché.
            const image = before ? rowCoverImage(before) : null;
            return image
              ? {
                  expect: [coverStateOf(row)],
                  take: null,
                  put: null,
                  cover: image,
                  coverLook: before?.coverLook ?? null,
                }
              : null;
          }
          // L'image a quitté le contenu : rien à annuler.
          const image = imageInContent(content, value, [0]);
          if (!image) return null;
          const keep = keptImageAttrs(image.attrs);
          const look = { ...previous, ...(Object.keys(keep).length ? { image: keep } : {}) };
          return {
            expect: [coverStateOf(row)],
            take: { value, path: image.path },
            put: null,
            cover: value,
            coverLook: Object.keys(look).length ? look : null,
          };
        },
      );
    };

    const options: ImageCoverOptions = {
      toCover: (editor, pos) => void toCover(editor, pos),
      onEditor: (editor, alive) => setRowEditor(keyOf(pageId, rowId), editor, alive),
    };
    return { options, toContent };
  }, [pageId, rowId]);
}
