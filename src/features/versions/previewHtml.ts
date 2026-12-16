import type { Page, PageKind } from '@/lib/types';
import { previewContent } from './model';

/** Types dont l'export HTML sert d'aperçu ; les autres montrent un résumé. */
const PREVIEWABLE = new Set<PageKind>([
  'document',
  'notebook',
  'database',
  'spreadsheet',
  'diagram',
]);

/**
 * HTML autonome d'une page, par l'export (chargé à la demande, comme l'impression) : l'aperçu
 * d'une version (V1.3) et la lecture d'une page que cette version d'Inkoi ne sait pas modifier
 * (#94, ADR 0020 §7). `html` nul : type sans aperçu ; `total` : nombre de lignes d'une base
 * quand l'aperçu en est limité aux premières. `page` : une page, ou celle que garde une version.
 *
 * `title: false` retire le titre que l'export écrit en tête, quand l'en-tête de la page le montre
 * déjà juste au-dessus du cadre.
 */
export async function pagePreviewHtml(
  page: Pick<Page, 'kind' | 'content'>,
  options: { title?: boolean } = {},
): Promise<{ html: string | null; total: number }> {
  if (!PREVIEWABLE.has(page.kind)) return { html: null, total: 0 };
  const { content, total } = previewContent(page.kind, page.content);
  // Images en pièces jointes (ADR 0020) : incorporées dans l'aperçu, que le cadre isolé ne
  // pourrait pas aller chercher. Une version cite ses pièces jointes, jamais supprimées.
  const [{ pageToHtml }, images, decor, shown] = await Promise.all([
    import('@/features/export/html'),
    page.kind === 'notebook'
      ? import('@/features/export/notebookImages').then((m) => m.notebookImageData(content))
      : Promise.resolve(undefined),
    // Décorations d'un carnet (#664) : leurs images, comme à l'impression.
    page.kind === 'notebook'
      ? import('@/features/export/decorImages').then((m) =>
          m.decorImageData(m.notebookDecorations(content)),
        )
      : Promise.resolve(undefined),
    import('@/features/export/images').then((m) => m.withPageImages({ ...page, content } as Page)),
  ]);
  const html = pageToHtml(shown, images, decor?.images);
  // Le titre est le premier `<h1>` du document exporté ; un titre de niveau 1 du contenu suit.
  return { html: options.title === false ? html.replace(/<h1>.*?<\/h1>\n?/s, '') : html, total };
}
