import type { Editor } from '@tiptap/core';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { holdFocus } from '@/app/focus';
import { pageEditor } from '@/features/editor/activeEditor';
import { freezeEnd, freezePage, isFrozen } from '@/features/editor/editorFreeze';
import type { ImageCoverOptions } from '@/features/editor/imageCover';
import { pathAt } from '@/features/editor/imageMove';
import { keepsImagesInline } from '@/features/editor/imageUpload';
import { describeError, t as translate } from '@/i18n';
import { backend, type PageImageMove, type PageImageMoved } from '@/lib/backend';
import { flushPendingSaves } from '@/lib/hooks';
import { scrollBehavior } from '@/lib/motion';
import type { PageCover } from '@/lib/types';
import { linksMayHaveChanged } from '@/store/linkIndex';
import { toast, useToasts } from '@/store/toasts';
import { settleWrites, useWorkspace } from '@/store/workspace';
import { pageMoveToContent, pageMoveToCover, undoToContent, undoToCover } from './pageImageMove';

/*
 * Déplacer une image entre le contenu d'une page ordinaire et sa couverture (règles :
 * `pageImageMove.ts`).
 *
 * **Le cœur fait le déplacement** (`pages_image_move`, `crates/inkoi-core/src/page_image.rs`) : il
 * change l'état Yjs du document, le contenu de la page et sa couverture dans une transaction, et
 * refuse sans rien écrire si la couverture n'est plus celle attendue ou si une image
 * disparaissait. L'image est donc toujours à un endroit au moins dans ce qui est enregistré.
 *
 * **Rien ne repasse par-dessus**, par le chemin de « Alléger les pages » (`lighten.ts`) : ce qui
 * restait à l'écran part d'abord, puis la page est gelée (`freezePage`). Un enregistrement que
 * l'éditeur fait pendant le geste est retenu ; il repart ensuite par la fusion de sa mise à jour
 * Yjs (`mergeDoc`), jamais avec son JSON d'avant, qui remettrait l'image dans le contenu. La page
 * réécrite se recharge alors : la révision remplace son éditeur par un neuf, qui lit le nouvel
 * état, et la couverture écrite arrive avec elle.
 *
 * **Annuler.** L'éditeur neuf n'a pas le geste dans son historique (⌘/Ctrl + Z). Le message du
 * geste a un bouton « Annuler », qui refait l'inverse par le même chemin, à partir de ce qui est
 * enregistré au moment d'annuler ; il ne fait rien, et le dit, si la couverture ou l'image a
 * changé depuis.
 */

/** Gestes de chaque page, l'un après l'autre : deux clics de suite ne se croisent pas. */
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

/**
 * Un geste est-il en cours sur cette page, rechargement compris ? La couverture affichée n'est
 * alors plus forcément celle qui est enregistrée : le bandeau ne doit rien écrire d'après elle
 * (`PageView`), sous peine d'écraser la couverture que le geste vient de poser.
 */
export const isPageImageMoving = (pageId: string) => queues.has(pageId);

/** Conteneur défilant de la page ouverte (`PageView`). */
const pageScroller = () => document.querySelector<HTMLElement>('main .page-scroll');

/** La page réécrite se recharge : sa révision remonte l'article, donc l'éditeur et la couverture. */
async function reloadPage(pageId: string) {
  const workspace = useWorkspace.getState();
  useWorkspace.setState({
    revisions: { ...workspace.revisions, [pageId]: (workspace.revisions[pageId] ?? 0) + 1 },
  });
  // La liste des pages (date de modification) est relue au mieux : un échec ne défait rien.
  await workspace.refresh([]).catch(() => undefined);
}

/**
 * Le geste, du gel de la page à son rechargement. `build` reçoit la couverture enregistrée et
 * rend le geste voulu, ou `null` s'il n'a plus d'objet. Rejette si le cœur refuse ; la page est
 * alors dégelée et rien n'a été écrit.
 */
async function movePageImage(
  pageId: string,
  build: () => Promise<PageImageMove | null> | PageImageMove | null,
): Promise<PageImageMoved | null> {
  // Une autre réécriture de la page (allègement) passe d'abord.
  while (isFrozen(pageId)) await freezeEnd(pageId);
  // Ce qui attendait (saisie, couverture choisie à l'instant) part avant le geste.
  flushPendingSaves();
  const frozen = freezePage(pageId);
  let moved: PageImageMoved;
  try {
    await settleWrites();
    await frozen.settled();
    const request = await build();
    if (!request) {
      frozen.thaw();
      return null;
    }
    moved = await backend.movePageImage(pageId, request);
  } catch (error) {
    frozen.thaw();
    throw error;
  }
  // Les enregistrements retenus repartent en sachant la page réécrite (fusion Yjs), et sont
  // dans la base avant qu'un nouvel éditeur ne la lise.
  await frozen.rewritten();
  await settleWrites();
  linksMayHaveChanged();
  await reloadPage(pageId);
  return moved;
}

/**
 * Les deux sens du geste pour une page : `options` (extension `ImageCover` de l'éditeur de son
 * document, `imageCover.ts`) et `toContent` (bouton de sa couverture). `cover` : la couverture
 * affichée, celle que le cœur doit encore trouver enregistrée.
 */
export function usePageImageMove(pageId: string, cover: PageCover | null) {
  // Astuce React : les fonctions rendues ici sont gardées par l'éditeur à sa création ; elles
  // lisent la couverture du dernier rendu par cette ref, mise à jour après chaque rendu.
  const latest = useRef(cover);
  useLayoutEffect(() => {
    latest.current = cover;
  });

  return useMemo(() => {
    const fail = (error: unknown) =>
      toast(translate('cover.imageMove.failed', { error: describeError(error) }), 'error');
    /**
     * Lance le geste. Rend ce que le cœur a écrit, `null` si le geste n'avait plus d'objet, ou
     * `'failed'` après avoir dit l'échec.
     */
    const run = (build: Parameters<typeof movePageImage>[1], show = true) => {
      // L'élément d'où part le geste (entrée de menu, bouton de la couverture ou du message)
      // disparaît avec l'éditeur rechargé : le focus revient à la page dès qu'elle est là
      // (docs/UI.md §4), jamais à `<body>`.
      const stop = holdFocus(null);
      return queued(pageId, () => movePageImage(pageId, build)).then(
        (moved) => {
          if (!moved) return null;
          holdFocus(null);
          // La couverture, ou l'image arrivée en tête du contenu, se montre : elles sont en haut.
          if (show) pageScroller()?.scrollTo?.({ top: 0, behavior: scrollBehavior() });
          return moved;
        },
        (error: unknown) => {
          stop();
          fail(error);
          return 'failed' as const;
        },
      );
    };
    /** Page telle qu'enregistrée, pour « Annuler » ; `null` si elle n'est plus là. */
    const stored = () =>
      backend.getPage(pageId).then(
        (page) => ({ cover: page.cover ?? null, content: page.content }),
        () => null,
      );
    const offerUndo = (
      message: string,
      undo: (now: { cover: PageCover | null; content: unknown }) => PageImageMove | null,
    ) => {
      // Le bouton reste dans le centre de notifications : une fois le geste défait, il le dit au
      // lieu de recommencer (le cœur, lui, ne remettrait pas un second bloc : `twins`).
      let undone = false;
      return useToasts.getState().push(
        {
          kind: 'success',
          message,
          action: {
            label: translate('cover.imageMove.undo'),
            run: () =>
              void (
                undone
                  ? Promise.resolve(null)
                  : run(async () => {
                      const now = await stored();
                      return now && undo(now);
                      // L'image retourne là où elle était : la page ne remonte pas en haut.
                    }, false)
              ).then((done) => {
                if (done && done !== 'failed') undone = true;
                else if (!done) toast(translate('cover.imageMove.undoGone'));
              }),
          },
        },
        8000,
      );
    };

    /** Image du bloc en `pos` vers la couverture ; une image de couverture prend sa place. */
    const toCover = async (editor: Editor, pos: number) => {
      const node = editor.state.doc.nodeAt(pos);
      if (node?.type.name !== 'image') return;
      const attrs = { ...node.attrs };
      const path = pathAt(editor.state.doc, pos);
      const previous = latest.current;
      // Entrée du journal : ses images restent intégrées, et le bandeau ne les affiche pas toutes.
      const moved = await run(async () =>
        pageMoveToCover(previous, attrs, path, await keepsImagesInline(pageId)),
      );
      if (!moved || moved === 'failed') return;
      // Les doubles du bloc que remet « Annuler » sont comptés par le cœur, avec le geste
      // (`moved.twins`) : aucune lecture de plus, qu'un échec ou un autre geste fausserait.
      offerUndo(
        translate(moved.put ? 'cover.imageMove.swapped' : 'cover.imageMove.toCover'),
        (now) => undoToCover(now, moved, previous, path),
      );
    };

    /** Couverture de la page vers la tête de son contenu ; la page n'a plus de couverture. */
    const toContent = async () => {
      // Document en lecture seule (gel, état attendu d'un autre appareil) : rien à faire.
      if (!pageEditor()?.isEditable) return;
      const previous = latest.current;
      const moved = await run(() => pageMoveToContent(previous));
      if (!moved || moved === 'failed') return;
      // Le cœur dit ce qu'il a fait : un bloc entré, ou aucun si le contenu a déjà un bloc de la
      // même image qui porte tout ce qu'il porterait.
      offerUndo(
        translate(moved.put ? 'cover.imageMove.toContent' : 'cover.imageMove.alreadyInContent'),
        (now) => undoToContent(now, moved, previous),
      );
    };

    const options: ImageCoverOptions = { toCover: (editor, pos) => void toCover(editor, pos) };
    return { options, toContent };
  }, [pageId]);
}
