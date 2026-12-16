import { t } from '@/i18n';
import type { Page } from '@/lib/types';
import { pageToHtml } from './html';
import { withPageImages } from './images';
import { decorImageData, notebookDecorations } from './decorImages';
import { notebookImageData } from './notebookImages';
import { withPageTrees } from './pageTrees';
import { withBlockRefs } from './blockRefs';
import { withSheetCharts } from './sheetCharts';

/** Ce qui part à l'imprimante, et ce qui n'a pas pu y être mis. */
export interface Printable {
  html: string;
  /** Décorations d'un carnet dont l'image n'a pas pu être lue (#664) : elles manquent. */
  missingDecorations: number;
}

/**
 * HTML imprimé d'une page (styles d'impression A4, ou A5 pour une fiche de recette, D7.4). Un
 * carnet y porte ses images (#107) et ses décorations (#664), lues dans les pièces jointes.
 */
export async function printableHtml(
  page: Page,
  { size = 'A4' }: { size?: 'A4' | 'A5' } = {},
): Promise<Printable> {
  const notebook = page.kind === 'notebook';
  const images = notebook ? await notebookImageData(page.content) : undefined;
  const decor = notebook ? await decorImageData(notebookDecorations(page.content)) : undefined;
  // Images en pièces jointes (ADR 0020) : incorporées, après les blocs cités d'autres pages.
  const exported = pageToHtml(
    await withPageImages(await withBlockRefs(await withSheetCharts(withPageTrees(page)))),
    images,
    decor?.images,
  );
  return {
    html: size === 'A4' ? exported : exported.replaceAll('size: A4', `size: ${size}`),
    missingDecorations: decor?.missing ?? 0,
  };
}

/**
 * Imprime la page via un iframe caché contenant le HTML exporté (`printableHtml`). Rend ce qui
 * n'a pas pu être imprimé, pour que l'appelant le dise.
 */
export async function printPage(
  page: Page,
  options: { size?: 'A4' | 'A5' } = {},
): Promise<Pick<Printable, 'missingDecorations'>> {
  const { html, missingDecorations } = await printableHtml(page, options);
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
  return { missingDecorations };
}
