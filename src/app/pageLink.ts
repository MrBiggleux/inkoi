import { escapeHtml } from '@/features/export/escape';
import { t } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';

/**
 * « Copier le lien » d'une page (E1.1). Le presse-papiers reçoit une mention de page en HTML
 * (`span[data-page-mention]`, lue par l'éditeur : collée dans un document, elle devient un lien
 * vers la page) et son titre en texte brut pour les autres applications.
 */
export async function copyPageLink(page: PageSummary): Promise<void> {
  const title = page.title || t('common.untitled');
  const html = `<span data-page-mention="${escapeHtml(page.id)}">${escapeHtml(title)}</span>`;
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
