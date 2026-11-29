import { t } from '@/i18n';
import type { Page } from '@/lib/types';
import { pageToHtml } from './html';
import { withPageImages } from './images';
import { notebookImageData } from './notebookImages';
import { withPageTrees } from './pageTrees';
import { withBlockRefs } from './blockRefs';
import { withSheetCharts } from './sheetCharts';

/**
 * Imprime la page via un iframe caché contenant le HTML exporté (styles d'impression A4, ou A5
 * pour une fiche de recette, D7.4).
 */
export async function printPage(
  page: Page,
  { size = 'A4' }: { size?: 'A4' | 'A5' } = {},
): Promise<void> {
  const images = page.kind === 'notebook' ? await notebookImageData(page.content) : undefined;
  // Images en pièces jointes (ADR 0020) : incorporées, après les blocs cités d'autres pages.
  const exported = pageToHtml(
    await withPageImages(await withBlockRefs(await withSheetCharts(withPageTrees(page)))),
    images,
  );
  const html = size === 'A4' ? exported : exported.replaceAll('size: A4', `size: ${size}`);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  Object.assign(frame.style, {
    position: 'fixed',
    right: '0',
    bottom: '0',
    width: '0',
    height: '0',
    border: '0',
  });
  document.body.appendChild(frame);
  try {
    await new Promise<void>((resolve) => {
      frame.addEventListener('load', () => resolve(), { once: true });
      frame.srcdoc = html;
    });
    const win = frame.contentWindow;
    if (!win) throw new Error(t('exporting.printUnavailable'));
    // Laisse le temps aux polices système de se charger avant la mise en page.
    await win.document.fonts?.ready;
    await new Promise<void>((resolve) => {
      // `afterprint` n'est pas émis partout (WebKit) : on libère aussi après un délai de sécurité.
      const done = () => resolve();
      win.addEventListener('afterprint', done, { once: true });
      win.focus();
      win.print();
      setTimeout(done, 1000);
    });
  } finally {
    // Retrait différé : certains moteurs impriment de façon asynchrone après `print()`.
    setTimeout(() => frame.remove(), 60_000);
  }
}
