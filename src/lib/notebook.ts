import type { InkStroke, NotebookContent, NotebookPage, PaperColor, PaperStyle } from './types';

/**
 * Carnets de plusieurs pages (#2) : forme du contenu, partagée par l'interface et le moteur de
 * démonstration. Miroir de `crates/inkoi-core/src/notebook_pages.rs` (même conversion d'un carnet
 * d'une page, même page légère, même règle d'écriture).
 */

export const DEFAULT_PAPER: PaperStyle = 'lined';
export const DEFAULT_PAPER_COLOR: PaperColor = 'cream';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** Identifiant d'une nouvelle page. */
export const newPageId = () => crypto.randomUUID();

/**
 * Carnet lu tel quel, quelle que soit sa version : un carnet d'une page (tracés et décorations à
 * la racine, schéma 1) devient sa première page ; un carnet sans page en reçoit une vide.
 */
export function readNotebook(content: unknown): NotebookContent {
  const value = isRecord(content) ? content : {};
  const paper = (value.paper as PaperStyle | undefined) ?? DEFAULT_PAPER;
  const paperColor = (value.paperColor as PaperColor | undefined) ?? DEFAULT_PAPER_COLOR;
  let pages: NotebookPage[];
  if (Array.isArray(value.pages)) {
    pages = value.pages.filter(isRecord).map((p, i) => ({
      ...(p as unknown as NotebookPage),
      id: typeof p.id === 'string' && p.id ? p.id : `p${i + 1}`,
    }));
  } else {
    const first: NotebookPage = {
      id: 'p1',
      strokes: Array.isArray(value.strokes) ? (value.strokes as InkStroke[]) : [],
    };
    if (Array.isArray(value.decorations) && value.decorations.length)
      first.decorations = value.decorations;
    pages = [first];
  }
  if (!pages.length) pages = [{ id: 'p1', strokes: [] }];
  // Police des zones de texte (#107), gardée telle quelle (lue par `notebookFont`).
  return typeof value.font === 'string'
    ? { paper, paperColor, font: value.font, pages }
    : { paper, paperColor, pages };
}

/** Nouveau carnet d'une page vierge. */
export const emptyNotebook = (
  paper: PaperStyle = DEFAULT_PAPER,
  paperColor: PaperColor = DEFAULT_PAPER_COLOR,
): NotebookContent => ({ paper, paperColor, pages: [{ id: newPageId(), strokes: [] }] });

/** Papier d'une page : le sien, sinon celui du carnet. */
export const pagePaper = (notebook: NotebookContent, page: NotebookPage) => ({
  paper: page.paper ?? notebook.paper,
  paperColor: page.paperColor ?? notebook.paperColor ?? DEFAULT_PAPER_COLOR,
});

/** Nombre de tracés d'une page, chargés ou non. */
export const strokeCount = (page: NotebookPage) => page.strokes?.length ?? page.strokeCount ?? 0;

/** Carnet pour l'interface : tracés retirés sauf ceux de la première page (moteur de démo). */
export function lightNotebook(content: unknown): unknown {
  if (!isRecord(content) || !Array.isArray(content.pages)) return content;
  return {
    ...content,
    pages: content.pages.map((page: unknown, index: number) => {
      if (!isRecord(page)) return page;
      const count = Array.isArray(page.strokes) ? page.strokes.length : 0;
      if (index === 0) return { ...page, strokeCount: count };
      const { strokes: _strokes, ...rest } = page;
      return { ...rest, strokeCount: count };
    }),
  };
}

/**
 * Écriture d'un carnet (moteur de démo) : une page sans `strokes` garde ceux qu'elle avait, une
 * page absente disparaît, l'ordre est celui reçu. `strokeCount` n'est pas gardé.
 */
export function mergeNotebookPages(previous: unknown, next: unknown): unknown {
  if (!isRecord(next) || !Array.isArray(next.pages)) return next;
  const kept = new Map<unknown, unknown>(
    (isRecord(previous) && Array.isArray(previous.pages) ? previous.pages : [])
      .filter(isRecord)
      .map((p) => [p.id, p.strokes]),
  );
  return {
    ...next,
    pages: next.pages.map((page: unknown) => {
      if (!isRecord(page)) return page;
      const { strokeCount: _count, ...rest } = page;
      if (Array.isArray(rest.strokes)) return rest;
      return { ...rest, strokes: kept.get(rest.id) ?? [] };
    }),
  };
}
