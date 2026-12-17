import { newPageId, pagePaper } from '@/lib/notebook';
import type { InkStroke, NotebookContent, NotebookPage } from '@/lib/types';
import { sizeCanBeCopied, sizeForPdf, sizeToCopy } from './pageSize';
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
 * Nouvelle page vierge après `afterId` (à la fin sans lui), au papier et à la taille de cette
 * page (ADR 0022 §6) : un A4 en portrait dans un carnet sans PDF, une page en paysage dans un
 * planificateur en paysage. Une taille que le cœur refuserait sur une page neuve n'est pas
 * recopiée telle quelle (`sizeToCopy`). Rend le carnet et l'identifiant de la page.
 */
export function insertPage(notebook: NotebookContent, afterId?: string): [NotebookContent, string] {
  const index = afterId ? notebook.pages.findIndex((p) => p.id === afterId) : -1;
  const at = index < 0 ? notebook.pages.length : index + 1;
  const model = notebook.pages[index < 0 ? notebook.pages.length - 1 : index];
  const paper = model
    ? pagePaper(notebook, model)
    : { paper: notebook.paper, paperColor: notebook.paperColor };
  const size = sizeToCopy(model);
  // Sans taille propre, la page est écrite comme avant l'ADR 0022 : aucun champ de plus.
  const page: NotebookPage = { id: newPageId(), ...paper, ...(size && { size }), strokes: [] };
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
 *
 * Chaque page prend **la taille de sa page de PDF** (ADR 0022 §1, décision 8 : toujours, sans
 * choix), sauf si celle-ci a les proportions d'un A4 en portrait : la page reste alors sans
 * `size`, comme avant, et un carnet tout en A4 garde son schéma. La règle est dans `sizeForPdf`,
 * et c'est le seul chemin qui pose une taille d'après un PDF : l'import en carnets, le PDF
 * choisi et le PDF déposé passent tous par ici.
 */
export function insertPdfPages(
  notebook: NotebookContent,
  backgrounds: readonly PdfBackground[],
  afterId?: string,
): [NotebookContent, string | null] {
  if (!backgrounds.length) return [notebook, null];
  const added: NotebookPage[] = backgrounds.map((pdf) => {
    const size = sizeForPdf(pdf);
    return {
      id: newPageId(),
      paper: 'blank',
      paperColor: 'white',
      strokes: [],
      pdf,
      ...(size && { size }),
    };
  });
  if (notebook.pages.length === 1 && isBlank(notebook.pages[0]))
    return [{ ...notebook, pages: added }, added[0].id];
  const index = afterId ? notebook.pages.findIndex((p) => p.id === afterId) : -1;
  const at = index < 0 ? notebook.pages.length : index + 1;
  const pages = [...notebook.pages];
  pages.splice(at, 0, ...added);
  return [{ ...notebook, pages }, added[0].id];
}

/** Ce que l'on copie d'une page : tout ce qui est posé dessus, ou son seul modèle. */
export type DuplicateMode = 'full' | 'blank';

/**
 * Pourquoi une page n'est pas copiée : elle n'est plus dans le carnet (`missing`), ses tracés ne
 * sont pas chargés (`unloaded`), ou elle porte une taille que le cœur refuserait sur une page
 * neuve (`size`).
 */
export type DuplicateRefusal = 'missing' | 'unloaded' | 'size';

/** Copie d'une liste d'objets d'une page (tracés, images, textes, décorations) : mêmes objets, nouveaux identifiants. */
const withNewIds = <T>(list: readonly T[], newId: () => string): T[] =>
  list.map((item) =>
    item && typeof item === 'object' && !Array.isArray(item) ? { ...item, id: newId() } : item,
  );

/**
 * Copie d'une page, placée juste après elle (#666). Rend le carnet et l'identifiant de la copie,
 * ou la raison du refus.
 *
 * - `full` : le papier, la taille, le fond PDF, les tracés, les images, les textes et les
 *   décorations ;
 * - `blank` : le papier, la taille et le fond PDF seulement, pour réutiliser un modèle (la page
 *   d'un planificateur).
 *
 * Seuls ces champs sont repris, et tels que la page les porte : un papier hérité du carnet le
 * reste, une taille n'est jamais inventée (seul l'import d'un PDF en pose une, `sizeForPdf`), et
 * un champ que cette version ne connaît pas n'est pas recopié (il pourrait porter des
 * identifiants). Le fond PDF est cité, pas
 * recopié : même pièce jointe, même page du PDF. La page, ses tracés, ses objets et ses
 * décorations reçoivent de nouveaux identifiants ; les points d'un tracé ne sont pas recopiés
 * (état immuable : aucune opération ne les modifie sur place).
 *
 * **Les tracés doivent être chargés** pour une copie entière : l'interface ouvre un carnet
 * allégé, où une page jamais affichée n'a que leur nombre (`strokeCount`). Copiée ainsi, elle
 * arriverait au cœur comme une page neuve sans tracés, donc vide. L'appelant les lit avant
 * (`getNotebookPages`, puis `withLoadedStrokes`).
 */
export function duplicatePage(
  notebook: NotebookContent,
  id: string,
  mode: DuplicateMode,
  newId: () => string = newPageId,
): { notebook: NotebookContent; pageId: string } | { refused: DuplicateRefusal } {
  const index = notebook.pages.findIndex((p) => p.id === id);
  const source = notebook.pages[index];
  if (!source) return { refused: 'missing' };
  if (mode === 'full' && !source.strokes) return { refused: 'unloaded' };
  if (!sizeCanBeCopied(source)) return { refused: 'size' };
  const copy: NotebookPage = { id: newId() };
  if (source.paper !== undefined) copy.paper = source.paper;
  if (source.paperColor !== undefined) copy.paperColor = source.paperColor;
  if (source.size !== undefined) copy.size = source.size;
  if (source.pdf !== undefined) copy.pdf = source.pdf;
  copy.strokes = mode === 'full' ? withNewIds(source.strokes ?? [], newId) : [];
  if (mode === 'full')
    for (const key of ['images', 'texts', 'decorations'] as const) {
      const list = source[key];
      if (list?.length) copy[key] = withNewIds(list, newId);
    }
  const pages = [...notebook.pages];
  pages.splice(index + 1, 0, copy);
  return { notebook: { ...notebook, pages }, pageId: copy.id };
}

/** Page retirée que l'on peut remettre : elle-même, la page qui la précédait et son rang. */
export interface TakenPage {
  page: NotebookPage;
  /** Identifiant de la page d'avant ; `null` pour la première du carnet. */
  after: string | null;
  index: number;
}

/**
 * Retire une page pour pouvoir la remettre (annuler une duplication, #666). `null` si elle n'est
 * plus là, si c'est la dernière du carnet, ou si ses tracés ne sont pas chargés : sa ligne
 * disparaît du cœur avec eux, et la remettre sans eux la rendrait vide.
 */
export function takePage(
  notebook: NotebookContent,
  id: string,
): { notebook: NotebookContent; taken: TakenPage } | null {
  const index = notebook.pages.findIndex((p) => p.id === id);
  const page = notebook.pages[index];
  if (!page?.strokes || notebook.pages.length <= 1) return null;
  return {
    notebook: { ...notebook, pages: notebook.pages.filter((p) => p.id !== id) },
    taken: { page, after: notebook.pages[index - 1]?.id ?? null, index },
  };
}

/**
 * Remet une page retirée par `takePage` : après la page qui la précédait, où qu'elle soit
 * maintenant ; si celle-ci n'est plus là, à son rang d'avant (borné au carnet). `null` si une
 * page porte déjà son identifiant.
 */
export function putPageBack(notebook: NotebookContent, taken: TakenPage): NotebookContent | null {
  if (notebook.pages.some((p) => p.id === taken.page.id)) return null;
  const before = taken.after === null ? -1 : notebook.pages.findIndex((p) => p.id === taken.after);
  const at =
    taken.after === null
      ? 0
      : before >= 0
        ? before + 1
        : Math.min(taken.index, notebook.pages.length);
  const pages = [...notebook.pages];
  pages.splice(at, 0, taken.page);
  return { ...notebook, pages };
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
