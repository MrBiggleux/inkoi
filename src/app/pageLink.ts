import { escapeHtml } from '@/features/export/escape';
import { t } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';

/**
 * Pose une mention dans le presse-papiers : en HTML pour l'éditeur (`span[data-page-mention]`,
 * collée dans un document elle devient un lien), et son titre en texte brut pour les autres
 * applications.
 */
async function copyMention(attributes: string, title: string): Promise<void> {
  const html = `<span ${attributes}>${escapeHtml(title)}</span>`;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([title], { type: 'text/plain' }),
      }),
    ]);
  } catch {
    // WebView sans `ClipboardItem` : le titre seul.
    await navigator.clipboard.writeText(title);
  }
  toast(t('shell.pageMenu.linkCopied'), 'success');
}

/** « Copier le lien » d'une page (E1.1) : une mention de cette page. */
export function copyPageLink(page: PageSummary): Promise<void> {
  return copyMention(
    `data-page-mention="${escapeHtml(page.id)}"`,
    page.title || t('common.untitled'),
  );
}

/**
 * « Copier le lien » d'une ligne de base (ADR 0021 §5) : une mention de cette ligne, par sa base
 * (`data-page-mention`) et son identifiant (`data-row`).
 */
export function copyRowLink(pageId: string, rowId: string, title: string): Promise<void> {
  return copyMention(
    `data-page-mention="${escapeHtml(pageId)}" data-row="${escapeHtml(rowId)}"`,
    title || t('database.untitled'),
  );
}
