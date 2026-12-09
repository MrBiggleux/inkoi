import { notebookSvgBodies } from '@/features/export/svg';
import { pageSize, type PageSize } from '@/features/ink/pageSize';

/** Page d'un carnet par son rang (à partir de 1), telle qu'enregistrée ; `null` sans elle. */
export function notebookPageAt(content: unknown, index: number | null): { size?: unknown } | null {
  if (index === null) return null;
  const page = (content as { pages?: unknown[] } | null)?.pages?.[index - 1];
  return page && typeof page === 'object' ? page : null;
}

/**
 * Miniature d'une page de carnet pour la comparaison de versions (ADR 0018 §5) : son dessin en
 * SVG, **à la taille de la page** (`pageSize`, ADR 0022 §5), et cette taille, pour le cadre qui
 * la montre. Chaque côté de la comparaison a la sienne : une page ajustée entre deux versions
 * n'a pas la même hauteur avant et après. `null` : la page n'existe pas de ce côté.
 */
export function notebookThumb(
  content: unknown,
  index: number | null,
): { svg: string; size: PageSize } | null {
  const page = notebookPageAt(content, index);
  if (!page) return null;
  const size = pageSize(page);
  const [body] = notebookSvgBodies({ ...(content as object), pages: [page] });
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size.width} ${size.height}">${body}</svg>`,
    size,
  };
}
