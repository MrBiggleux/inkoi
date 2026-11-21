import { newPageId, pagePaper } from '@/lib/notebook';
import type { InkStroke, NotebookContent, NotebookPage } from '@/lib/types';
import type { PdfBackground } from './pdfBackground';

/**
 * Opérations sur les pages d'un carnet (#2) : logique pure, testée (`notebookPages.test.ts`).
 * Chaque fonction rend un nouveau carnet (état React immuable).
 */

const replacePage = (
  notebook: NotebookContent,
  id: string,
  patch: (page: NotebookPage) => NotebookPage,
): NotebookContent => ({
  ...notebook,
  pages: notebook.pages.map((p) => (p.id === id ? patch(p) : p)),
});

/** Tracés d'une page (dessin, gomme, annuler) ; son nombre suit. */
export const setPageStrokes = (notebook: NotebookContent, id: string, strokes: InkStroke[]) =>
  replacePage(notebook, id, ({ strokeCount: _count, ...page }) => ({ ...page, strokes }));

/** Tracés lus pour l'affichage : ajoutés aux pages qui ne les ont pas encore, sans rien écraser. */
export function withLoadedStrokes(
  notebook: NotebookContent,
  loaded: Record<string, InkStroke[]>,
): NotebookContent {
  let changed = false;
  const pages = notebook.pages.map((page) => {
    if (page.strokes || !(page.id in loaded)) return page;
    changed = true;
    const { strokeCount: _count, ...rest } = page;
    return { ...rest, strokes: loaded[page.id] };
  });
  return changed ? { ...notebook, pages } : notebook;
}

/** Décorations d'une page (#91) ; une liste vide les retire. */
export const setPageDecorations = (notebook: NotebookContent, id: string, decorations: unknown[]) =>
  replacePage(notebook, id, ({ decorations: _old, ...page }) =>
    decorations.length ? { ...page, decorations } : page,
  );

/** Images et zones de texte d'une page (#107) ; une liste vide retire son champ. */
export function setPageObjects(
  notebook: NotebookContent,
  id: string,
  objects: { images?: unknown[]; texts?: unknown[] },
): NotebookContent {
  return replacePage(notebook, id, (page) => {
    const next = { ...page };
    for (const key of ['images', 'texts'] as const) {
      const list = objects[key];
      if (list === undefined) continue;
      if (list.length) next[key] = list;
      else delete next[key];
    }
    return next;
  });
}

/** Papier d'une page ; devient aussi celui des pages ajoutées ensuite. */
export const setPagePaper = (
  notebook: NotebookContent,
  id: string,
  paper: NotebookContent['paper'],
  paperColor: NotebookContent['paperColor'],
): NotebookContent => ({
  ...replacePage(notebook, id, (page) => ({ ...page, paper, paperColor })),
  paper,
  paperColor,
});

/**
 * Nouvelle page vierge après `afterId` (à la fin sans lui), au papier de cette page. Rend le
 * carnet et l'identifiant de la page.
 */
export function insertPage(notebook: NotebookContent, afterId?: string): [NotebookContent, string] {
  const index = afterId ? notebook.pages.findIndex((p) => p.id === afterId) : -1;
  const at = index < 0 ? notebook.pages.length : index + 1;
  const model = notebook.pages[index < 0 ? notebook.pages.length - 1 : index];
  const paper = model
    ? pagePaper(notebook, model)
    : { paper: notebook.paper, paperColor: notebook.paperColor };
  const page: NotebookPage = { id: newPageId(), ...paper, strokes: [] };
  const pages = [...notebook.pages];
  pages.splice(at, 0, page);
  return [{ ...notebook, pages }, page.id];
}

/** Page sans rien dessus (ni tracé, ni objet, ni fond PDF). */
const isBlank = (page: NotebookPage) =>
  !page.pdf &&
  !page.decorations?.length &&
  !page.images?.length &&
  !page.texts?.length &&
  (page.strokes ? page.strokes.length === 0 : !page.strokeCount);

/**
 * Pages d'un PDF importé (#108), une page de carnet par page du PDF, après `afterId` (à la fin
 * sans lui), sur papier blanc uni. Un carnet d'une seule page vierge est remplacé : on vient de le
 * créer pour annoter ce PDF. Rend le carnet et l'identifiant de la première page ajoutée.
 */
export function insertPdfPages(
  notebook: NotebookContent,
  backgrounds: readonly PdfBackground[],
  afterId?: string,
): [NotebookContent, string | null] {
  if (!backgrounds.length) return [notebook, null];
  const added: NotebookPage[] = backgrounds.map((pdf) => ({
    id: newPageId(),
    paper: 'blank',
    paperColor: 'white',
    strokes: [],
    pdf,
  }));
  if (notebook.pages.length === 1 && isBlank(notebook.pages[0]))
    return [{ ...notebook, pages: added }, added[0].id];
  const index = afterId ? notebook.pages.findIndex((p) => p.id === afterId) : -1;
  const at = index < 0 ? notebook.pages.length : index + 1;
  const pages = [...notebook.pages];
  pages.splice(at, 0, ...added);
  return [{ ...notebook, pages }, added[0].id];
}

/** Retire une page ; la dernière reste toujours. */
export function removePage(notebook: NotebookContent, id: string): NotebookContent {
  if (notebook.pages.length <= 1) return notebook;
  return { ...notebook, pages: notebook.pages.filter((p) => p.id !== id) };
}

/** Déplace une page à l'index `to` (borné). */
export function movePage(notebook: NotebookContent, id: string, to: number): NotebookContent {
  const from = notebook.pages.findIndex((p) => p.id === id);
  if (from < 0) return notebook;
  const target = Math.max(0, Math.min(notebook.pages.length - 1, to));
  if (target === from) return notebook;
  const pages = [...notebook.pages];
  const [page] = pages.splice(from, 1);
  pages.splice(target, 0, page);
  return { ...notebook, pages };
}

/**
 * Contenu à enregistrer : les tracés des pages modifiées (`dirty`) seulement ; les autres
 * partent sans (`strokeCount` gardé), le cœur garde les leurs. Enregistrer un tracé ne réécrit
 * donc pas tout le carnet.
 */
export function savePayload(
  notebook: NotebookContent,
  dirty: ReadonlySet<string>,
): NotebookContent {
  return {
    ...notebook,
    pages: notebook.pages.map((page) => {
      if (dirty.has(page.id) || !page.strokes) return page;
      const { strokes, ...rest } = page;
      return { ...rest, strokeCount: strokes.length };
    }),
  };
}
