import { blocksToHtml, footnotesToHtml } from '@/features/export/html';
import { withAttachmentImages } from '@/features/export/images';
import { docBlocks } from '@/features/export/prosemirror';
import { withWhiteboardViews } from '@/features/export/whiteboardViews';
import { backend } from '@/lib/backend';
import { prefixAnchors } from './reader';

/**
 * Une partie du livre en HTML, pour la liseuse : le rendu de l'export HTML. Les blocs « Tableau
 * blanc » (ADR 0023, lot W1.7), puis les images en pièces jointes (ADR 0020), sont lus comme pour
 * un export. `index` : rang de la partie, qui garde uniques les ancres du lecteur.
 */
export async function partHtml(pageId: string, index: number): Promise<string> {
  const page = await backend.getPage(pageId);
  const views = await withWhiteboardViews(page.content);
  const blocks = docBlocks(await withAttachmentImages(views.content));
  return prefixAnchors(blocksToHtml(blocks) + footnotesToHtml(blocks), `p${index}`);
}
