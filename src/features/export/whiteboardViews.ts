import { t } from '@/i18n';
import type { Page } from '@/lib/types';
import type { FrameImage, FrameImageRead, FrameIssue } from './whiteboardFrame';

/*
 * Blocs « Tableau blanc » d'un document à l'export et à l'impression (ADR 0023 § 8, lot W1.7) :
 * chaque bloc ne porte qu'une référence ; son image est rendue ici, au moment de l'export, par la
 * même fonction que l'aperçu à l'écran (`whiteboardFrame.ts`, la chaîne des exports du tableau).
 *
 * Le bloc est **remplacé par une image ordinaire** (`image`, avec sa légende) avant toute autre
 * étape : la préparation propre à chaque format la traite alors comme les autres. Le PDF en a
 * besoin : un PNG de canevas a un canal transparent, que pdfmake n'intègre qu'aplati
 * (`pdfImages.ts`). Un bloc sans image reste, et dit pourquoi (`attrs.issue`).
 */

interface Node {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: Node[];
}

export interface BoardViews<T> {
  content: T;
  /** Images de tableau dont la pièce jointe manque : leur place reste vide dans l'aperçu. */
  missingImages: number;
  /** Blocs sortis sans image (tableau supprimé, cadre absent…) : une phrase à leur place. */
  missingViews: number;
}

const key = (pageId: string, frameId: string | null) => `${pageId}\u0000${frameId ?? ''}`;

/** Légende de l'image d'un bloc : le tableau, et son cadre s'il y en a un. */
export function boardViewCaption(board: string, frame: string): string {
  const name = board.trim() || t('editor.whiteboardBlock.untitled');
  return frame
    ? t('exporting.whiteboardView.captionFrame', { board: name, frame })
    : t('exporting.whiteboardView.caption', { board: name });
}

/**
 * Hauteur maximale de l'image d'un bloc, en parts de la largeur du texte. Une page A4 en laisse
 * 1,5 (impression : 174 × 261 mm ; PDF : 493 × 740 points) ; le reste va à la légende et aux
 * marges. Plus haute, l'image serait coupée ou déborderait de la feuille.
 */
const TALLEST = 1.3;

/** L'image qui remplace un bloc dans le contenu exporté. */
function imageNode({ src, width, height, board, frame }: FrameImage): Node {
  const caption = boardViewCaption(board, frame);
  const ratio = height / Math.max(width, 1);
  return {
    type: 'image',
    attrs: {
      src,
      alt: caption,
      caption,
      // Un petit cadre garde sa taille ; un grand prend la largeur de la page (700 px environ),
      // et un cadre haut devient plus étroit pour tenir dans la hauteur d'une page.
      // Plancher de 10, la plus petite largeur que lit un export (`images.ts`) : seul un cadre
      // treize fois plus haut que large dépasse encore.
      width: Math.max(
        10,
        Math.min(100, Math.max(30, Math.round(width / 7)), Math.floor((100 * TALLEST) / ratio)),
      ),
      ratio,
    },
  };
}

/**
 * Contenus dont chaque bloc « Tableau blanc » est devenu son image. Un même cadre
 * cité plusieurs fois n'est rendu qu'une fois ; les rendus se suivent, un seul canevas à la fois.
 * Sans bloc de ce type, les contenus sont rendus tels quels et rien n'est chargé.
 */
async function resolveAll(
  roots: readonly unknown[],
  signal?: AbortSignal,
): Promise<BoardViews<unknown[]>> {
  if (!roots.some((root) => JSON.stringify(root ?? null).includes('"whiteboardView"')))
    return { content: [...roots], missingImages: 0, missingViews: 0 };
  const cited = (node: Node) => {
    const { pageId, frameId } = node.attrs ?? {};
    return typeof pageId === 'string'
      ? { pageId, frameId: typeof frameId === 'string' ? frameId : null }
      : null;
  };
  const wanted = new Map<string, { pageId: string; frameId: string | null }>();
  const collect = (node: Node | null | undefined) => {
    if (!node || typeof node !== 'object') return;
    const view = node.type === 'whiteboardView' ? cited(node) : null;
    if (view) wanted.set(key(view.pageId, view.frameId), view);
    if (Array.isArray(node.content)) node.content.forEach(collect);
  };
  for (const root of roots) collect(root as Node);
  const { frameImage } = await import('./whiteboardFrame');
  const images = new Map<string, Node | FrameIssue>();
  let missingImages = 0;
  for (const [id, { pageId, frameId }] of wanted) {
    let read: FrameImageRead;
    try {
      read = await frameImage(pageId, frameId, signal);
    } catch (error) {
      // Une annulation arrête l'export ; toute autre erreur ne retire que cette image.
      if (signal?.aborted) throw error;
      read = { issue: 'unreadable' };
    }
    if ('image' in read) missingImages += read.image.missingImages;
    images.set(id, 'image' in read ? imageNode(read.image) : read.issue);
  }
  let missingViews = 0;
  const visit = (node: Node): Node => {
    if (!node || typeof node !== 'object') return node;
    if (node.type === 'whiteboardView') {
      const view = cited(node);
      // Bloc sans tableau choisi : rien à montrer, et rien ne manque.
      if (!view) return node;
      const found = images.get(key(view.pageId, view.frameId)) ?? 'unreadable';
      if (typeof found !== 'string') return found;
      missingViews++;
      return { ...node, attrs: { ...node.attrs, issue: found } };
    }
    if (!Array.isArray(node.content)) return node;
    // Rien de changé dessous : le même nœud, pour ne pas recopier un long document.
    const content = node.content.map(visit);
    return content.every((child, n) => child === node.content![n]) ? node : { ...node, content };
  };
  return { content: roots.map((root) => visit(root as Node)), missingImages, missingViews };
}

/** Le contenu d'un document (ou celui qu'une base devient à l'export), ses blocs devenus des images. */
export async function withWhiteboardViews<T>(
  content: T,
  signal?: AbortSignal,
): Promise<BoardViews<T>> {
  const { content: all, ...missing } = await resolveAll([content], signal);
  return { content: all[0] as T, ...missing };
}

/**
 * Page prête pour `pageToHtml` (impression) : les blocs d'un document, ou du contenu des fiches
 * d'une base (#163), sont devenus leur image.
 */
export async function withPageBoardViews(
  page: Page,
  signal?: AbortSignal,
): Promise<BoardViews<Page>> {
  if (page.kind === 'document') {
    const views = await withWhiteboardViews(page.content, signal);
    return { ...views, content: { ...page, content: views.content } };
  }
  const database = page.content as { rows?: { content?: unknown }[] } | null;
  const rows = page.kind === 'database' ? database?.rows : null;
  if (!Array.isArray(rows)) return { content: page, missingImages: 0, missingViews: 0 };
  const { content, ...missing } = await resolveAll(
    rows.map((row) => row?.content),
    signal,
  );
  return {
    ...missing,
    content: {
      ...page,
      content: {
        ...database,
        rows: rows.map((row, n) =>
          content[n] === row?.content ? row : { ...row, content: content[n] },
        ),
      } as Page['content'],
    },
  };
}
