import type { BlockRefIssue } from '@/features/editor/blockRefs';
import { withBlockRefs } from '@/features/export/blockRefs';
import { blocksToHtml, footnotesToHtml } from '@/features/export/html';
import { withAttachmentImages } from '@/features/export/images';
import { docBlocks } from '@/features/export/prosemirror';
import { withWhiteboardViews } from '@/features/export/whiteboardViews';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { prefixAnchors } from './reader';

/** Phrase qui remplace une citation dont le bloc manque, dans la liseuse et le livre exporté. */
export const quoteIssueText = (issue: BlockRefIssue, title: string): string =>
  t(`pages.book.quoteIssues.${issue}`, { title: title || t('common.untitled') });

/**
 * Une partie du livre en HTML, pour la liseuse : le rendu de l'export HTML. Les blocs cités
 * d'autres pages (#709), les blocs « Tableau blanc » (ADR 0023, lot W1.7 ; un bloc cité peut en
 * porter un), puis les images en pièces jointes (ADR 0020), sont lus comme pour un export. `index` : rang de la partie, qui garde uniques les ancres du lecteur.
 */
export async function partHtml(pageId: string, index: number): Promise<string> {
  const page = await withBlockRefs(await backend.getPage(pageId), (issue, title) => [
    {
      type: 'paragraph',
      content: [{ type: 'text', text: quoteIssueText(issue, title), marks: [{ type: 'italic' }] }],
    },
  ]);
  const views = await withWhiteboardViews(page.content);
  const blocks = docBlocks(await withAttachmentImages(views.content));
  return prefixAnchors(blocksToHtml(blocks) + footnotesToHtml(blocks), `p${index}`);
}
