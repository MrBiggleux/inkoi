// Fond PDF d'un carnet à l'impression (#669). Sur `main` avant #669, `printableHtml` ne lisait
// que les images posées sur les pages : la zone du PDF sortait blanche, sans un mot.
//
// - Le fond est rendu pour la feuille (`PRINT_DPI`), à sa place sous l'encre, pour chaque taille
//   de page (ADR 0022) ; la superposition avec le PDF exporté, pages tournées et rognées
//   comprises, est mesurée dans un vrai navigateur (`scripts/impression-carnet.mjs`).
// - Les pages sont rendues une à une, gardées en `Blob`, rendues à la fin de l'impression.
// - Un PDF absent ou une page illisible n'arrête rien, et c'est compté pour être dit.
// - Un carnet sans PDF imprime le même HTML qu'avant, au caractère près (relevé sur `main`).
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { pdfFrame, type PdfBackground } from '@/features/ink/pdfBackground';
import { pageSize } from '@/features/ink/pageSize';
import { makePage } from './test-fixtures';
import before from './test-fixtures/print.before.json';
import { PRINT_BEFORE } from './test-fixtures/printBefore';
import { withSheetHeight } from './test-fixtures/sheetHeight';
import { BADGE_SVG, BADGE_REF, STICKER_PNG, STICKER_REF } from './test-fixtures/decorations';
import { line, PIXEL } from './test-fixtures/notebookExports';

/** Pages rendues, dans l'ordre, et rendus en cours au même moment (au plus un, attendu). */
const rendered: { key: string; width: number }[] = [];
let running = 0;
let maxRunning = 0;
/** Appelé au début du rendu de chaque page : un essai y annule l'impression. */
let onRender: ((key: string) => void) | undefined;
vi.mock('@/features/ink/pdfDocument', () => ({
  pdfPagePrintBlob: async (bg: PdfBackground, width: number) => {
    onRender?.(`${bg.ref}#${bg.page}`);
    running++;
    maxRunning = Math.max(maxRunning, running);
    await Promise.resolve();
    running--;
    rendered.push({ key: `${bg.ref}#${bg.page}`, width });
    if (bg.ref === 'absent.pdf' || bg.page > 3) throw new Error('illisible');
    return new Blob([`jpeg ${bg.ref}#${bg.page}`], { type: 'image/jpeg' });
  },
}));
// Pièces jointes : les images d'un pixel et les décorations de #664 ; les PDF ne passent pas par
// là (rendus par `pdfPagePrintBlob`, simulé ci-dessus).
vi.mock('@/lib/attachments', async (original) => ({
  ...(await original<typeof import('@/lib/attachments')>()),
  attachmentUrl: async (id: string) => `asset://localhost/attachments/${id}`,
}));
// Mise en page qui échoue à la demande, une fois les pages PDF rendues.
const layout = { fails: false };
vi.mock('./html', async (original) => {
  const real = await original<typeof import('./html')>();
  return {
    ...real,
    pageToHtml: (...args: Parameters<typeof real.pageToHtml>) => {
      if (layout.fails) throw new Error('mise en page impossible');
      return real.pageToHtml(...args);
    },
  };
});
vi.mock('@/lib/useAttachmentUrl', () => ({
  resolveAttachmentUrl: async (id: string) => `asset://localhost/attachments/${id}`,
}));

const { printableHtml, printPage } = await import('./print');
const { notebookPdfPrintImages, printPdfPages, printPixelWidth, PRINT_DPI } =
  await import('./printPdfPages');

const PNG = Uint8Array.from(atob(PIXEL.slice(PIXEL.indexOf(',') + 1)), (c) => c.charCodeAt(0));
const FILES = new Map<string, Blob>([
  [STICKER_REF, new Blob([STICKER_PNG as Uint8Array<ArrayBuffer>], { type: 'image/png' })],
  [BADGE_REF, new Blob([BADGE_SVG], { type: 'image/svg+xml' })],
  ['pixel.png', new Blob([PNG], { type: 'image/png' })],
]);

const created: string[] = [];
const revoked: string[] = [];
beforeEach(() => {
  rendered.length = 0;
  created.length = 0;
  revoked.length = 0;
  maxRunning = 0;
  onRender = undefined;
  layout.fails = false;
  vi.stubGlobal('fetch', async (url: string) => {
    const blob = FILES.get(url.slice(url.lastIndexOf('/') + 1));
    return blob
      ? { ok: true, blob: async () => blob }
      : { ok: false, status: 404, blob: async () => new Blob(['introuvable']) };
  });
  // jsdom n'a pas d'adresses `blob:` : chacune est notée, à sa création et à sa révocation.
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:essai/${created.length + 1}`;
    created.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
});
afterEach(() => {
  // Iframes laissées par une impression aboutie (retrait différé de 60 s) : hors du document.
  for (const frame of document.querySelectorAll('iframe')) frame.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const A4 = { width: 595.28, height: 841.89 };
const LANDSCAPE = { width: 841.89, height: 595.28 };
const A5 = { width: 419.53, height: 595.28 };
const pdf = (page: number, size = A4, ref = 'plan.pdf') => ({ ref, page, ...size });
const sized = (size?: typeof A4) => pageSize(size ? { size } : null);

describe('un carnet sans PDF imprime comme avant #669 (relevé de main, a5e51ac)', () => {
  it('le relevé couvre quatre carnets, dont un décoré et un à pages de tailles diverses', () => {
    expect(before.commit).toBe('a5e51ac');
    expect(Object.keys(PRINT_BEFORE)).toEqual(['sample', 'cahier', 'decorated', 'sized']);
  });

  for (const name of Object.keys(PRINT_BEFORE)) {
    it(`${name} : même HTML, en A4 et en A5, sans rien rendre`, async () => {
      type Recorded = Record<'a4' | 'a5', { html: string; missingDecorations: number }>;
      const recorded = (before as unknown as Record<string, Recorded>)[name];
      // À la hauteur imprimée près (#675).
      const now = (r: Recorded['a4']) => ({ ...r, html: withSheetHeight(r.html) });
      const page = makePage('notebook', PRINT_BEFORE[name], 'Carnet');
      const a4 = await printableHtml(page);
      const a5 = await printableHtml(page, { size: 'A5' });
      expect({ html: a4.html, missingDecorations: a4.missingDecorations }).toEqual(
        now(recorded.a4),
      );
      expect({ html: a5.html, missingDecorations: a5.missingDecorations }).toEqual(
        now(recorded.a5),
      );
      expect(a4.missingPdfPages).toBe(0);
      expect(rendered).toEqual([]);
      expect(created).toEqual([]);
    });
  }
});

describe('définition des pages PDF imprimées', () => {
  it('300 ppp sur la place que la page occupe sur sa feuille', () => {
    expect(PRINT_DPI).toBe(300);
    // A4 sur un A4 : 210 mm, 2 480 pixels.
    expect(printPixelWidth(pdf(1), sized())).toBe(2480);
    // Paysage sur une feuille en paysage : 297 mm.
    expect(printPixelWidth(pdf(1, LANDSCAPE), sized(LANDSCAPE))).toBe(3508);
    // A5 ajusté à une feuille A4 : un peu plus haut qu'un A4, il tient en hauteur (209,3 mm).
    expect(printPixelWidth(pdf(1, A5), sized(A5))).toBe(2472);
    // Page de 2 000 unités : ajustée en hauteur (297 mm), 148,5 mm de large.
    expect(
      printPixelWidth(
        pdf(1, { width: 595.28, height: 1190.56 }),
        sized({ width: 595.28, height: 1190.56 }),
      ),
    ).toBe(1754);
    // PDF en paysage contenu en haut d'une page A4 : toute la largeur de la feuille.
    expect(printPixelWidth(pdf(1, LANDSCAPE), sized())).toBe(2480);
    // Page rognée (420 × 560 points) sur un A4 : toute la largeur.
    expect(printPixelWidth(pdf(1, { width: 420, height: 560 }), sized())).toBe(2480);
    // PDF plus étroit qu'un A4 (300 × 600 points), centré : 148,5 mm.
    expect(printPixelWidth(pdf(1, { width: 300, height: 600 }), sized())).toBe(1754);
    // Page rognée sur une page en paysage : contenue en hauteur, 157,5 mm.
    expect(printPixelWidth(pdf(1, { width: 420, height: 560 }), sized(LANDSCAPE))).toBe(1860);
  });

  it('une page PDF reprise deux fois est rendue une fois, à la plus grande largeur', () => {
    const content = {
      pages: [
        { id: 'a', size: LANDSCAPE, pdf: pdf(2, { width: 420, height: 560 }) },
        { id: 'b', pdf: pdf(2, { width: 420, height: 560 }) },
        { id: 'c' },
        { id: 'd', pdf: pdf(1) },
      ],
    };
    const { pages, uses } = printPdfPages(content);
    expect(pages.map((p) => [p.key, p.width])).toEqual([
      ['pdf:plan.pdf#2', 2480],
      ['pdf:plan.pdf#1', 2480],
    ]);
    expect(uses.get('pdf:plan.pdf#2')).toBe(2);
  });
});

describe('pages PDF rendues pour l’impression', () => {
  const content = {
    pages: [
      { id: 'a', pdf: pdf(1) },
      { id: 'b', pdf: pdf(2) },
      { id: 'c', pdf: pdf(1, A4, 'absent.pdf') },
      { id: 'd', pdf: pdf(1, A4, 'absent.pdf') },
      { id: 'e', pdf: pdf(3) },
    ],
  };

  it('une à une, dans l’ordre, avec l’avancement', async () => {
    const progress: [number, number][] = [];
    const result = await notebookPdfPrintImages(content, (done, total) =>
      progress.push([done, total]),
    );
    expect(maxRunning).toBe(1);
    expect(rendered.map((r) => r.key)).toEqual([
      'plan.pdf#1',
      'plan.pdf#2',
      'absent.pdf#1',
      'plan.pdf#3',
    ]);
    expect(progress).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
    // Gardées en `Blob`, à leur adresse : jamais en base64.
    expect([...result.images.values()]).toEqual(['blob:essai/1', 'blob:essai/2', 'blob:essai/3']);
    // Le PDF absent prive deux pages de leur fond : les deux sont comptées.
    expect(result.missing).toBe(2);
  });

  it('les adresses sont rendues une fois l’impression faite', async () => {
    const result = await notebookPdfPrintImages(content);
    expect(revoked).toEqual([]);
    result.release();
    expect(revoked).toEqual(created);
    expect(result.images.size).toBe(0);
  });

  it('annulée, le rendu s’arrête après la page en cours et rend les images déjà rendues', async () => {
    const controller = new AbortController();
    onRender = (key) => key === 'plan.pdf#2' && controller.abort();
    const progress: number[] = [];
    await expect(
      notebookPdfPrintImages(content, (done) => progress.push(done), controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    // La page en cours finit, aucune autre ne commence, et l'avancement s'arrête avant elle.
    expect(rendered.map((r) => r.key)).toEqual(['plan.pdf#1', 'plan.pdf#2']);
    expect(progress).toEqual([1]);
    expect(created).toHaveLength(2);
    expect(revoked).toEqual(created);
  });

  it('annulée entre deux pages, la suivante n’est pas rendue', async () => {
    const controller = new AbortController();
    await expect(
      notebookPdfPrintImages(
        content,
        (done) => done === 1 && controller.abort(),
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(rendered.map((r) => r.key)).toEqual(['plan.pdf#1']);
    expect(revoked).toEqual(created);
  });
});

/** Carnet à fond PDF : A4, paysage, A5, une page tournée (taille affichée), un PDF absent. */
const ANNOTATED = {
  paper: 'lined',
  paperColor: 'white',
  pages: [
    {
      id: 'a4',
      pdf: pdf(1),
      strokes: [line('s1', 100, 100, 300)],
      images: [{ id: 'i', ref: 'pixel.png', x: 500, y: 700, width: 100, ratio: 1 }],
      decorations: [
        {
          id: 'd',
          type: 'sticker',
          ref: 'star',
          tone: 'accent',
          x: 300,
          y: 300,
          size: 100,
          rotate: 0,
        },
      ],
    },
    {
      id: 'paysage',
      size: LANDSCAPE,
      pdf: pdf(2, LANDSCAPE),
      strokes: [line('s2', 100, 300, 300)],
    },
    { id: 'a5', size: A5, pdf: pdf(3, A5) },
    { id: 'perdue', pdf: pdf(1, A4, 'absent.pdf'), strokes: [line('s3', 100, 100, 300)] },
    { id: 'blanche' },
  ],
};

const svgs = (html: string) =>
  [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('svg')].filter(
    (svg) => svg.parentElement?.localName === 'body',
  );

describe('HTML imprimé d’un carnet à fond PDF', () => {
  it('chaque fond à sa place, sous les objets, l’encre et les décorations', async () => {
    const printable = await printableHtml(makePage('notebook', ANNOTATED, 'Agenda'));
    const pages = svgs(printable.html);
    expect(pages).toHaveLength(5);
    const frames = pages.map((svg) => {
      const image = svg.querySelector('g.pdf image');
      return image && ['x', 'y', 'width', 'height', 'href'].map((a) => image.getAttribute(a));
    });
    // La place que l'export PDF annoté donne à la page d'origine (`pdfFrame`, `annotatedPdf`).
    const at = (i: number) => {
      const page = ANNOTATED.pages[i];
      const f = pdfFrame(page.pdf!, pageSize(page));
      return [f.x, f.y, f.width, f.height].map(String);
    };
    expect(frames).toEqual([
      [...at(0), 'blob:essai/1'],
      [...at(1), 'blob:essai/2'],
      [...at(2), 'blob:essai/3'],
      // PDF absent : la feuille blanche de sa place, sans image.
      null,
      null,
    ]);
    expect(at(1)).toEqual(['0', '0', '1000', '707.1']);
    expect(pages[3].querySelector('g.pdf rect')).not.toBeNull();
    // Ordre du dessin : papier, fond PDF, objets, encre, décorations.
    const order = [...pages[0].children].map((el) => el.getAttribute('class'));
    expect(order.indexOf('pdf')).toBeLessThan(order.indexOf('objects'));
    expect(order.indexOf('objects')).toBeLessThan(order.indexOf('ink'));
    expect(pages[0].querySelector('g.objects image')?.getAttribute('href')).toBe(PIXEL);
    expect(pages[0].innerHTML).toContain('decor');
    expect(printable.missingPdfPages).toBe(1);
    expect(printable.missingDecorations).toBe(0);
    // Aucune page en base64 dans le document imprimé : seulement les images d'un pixel.
    expect(printable.html).not.toContain('image/jpeg');
    printable.release();
    expect(revoked).toEqual(created);
  });

  it('chaque page rendue à la définition de sa feuille', async () => {
    (await printableHtml(makePage('notebook', ANNOTATED, 'Agenda'))).release();
    expect(rendered).toEqual([
      { key: 'plan.pdf#1', width: 2480 },
      { key: 'plan.pdf#2', width: 3508 },
      { key: 'plan.pdf#3', width: 2472 },
      { key: 'absent.pdf#1', width: 2480 },
    ]);
  });
});

describe('HTML imprimé qui ne peut pas être mis en page', () => {
  it('les pages PDF déjà rendues sont rendues', async () => {
    layout.fails = true;
    await expect(printableHtml(makePage('notebook', ANNOTATED, 'Agenda'))).rejects.toThrow(
      'mise en page impossible',
    );
    expect(created).toHaveLength(3);
    expect(revoked).toEqual(created);
  });
});

describe('printPage', () => {
  /** La fenêtre d'impression de l'iframe, remplacée par un relevé ; les images notées décodées. */
  /** Décodages en cours au même moment, et leur maximum. */
  const decoding = { now: 0, max: 0 };
  /** Appelé à chaque décodage : un essai y annule l'impression. */
  let onDecode: (() => void) | undefined;
  function watchPrint() {
    onDecode = undefined;
    const events: string[] = [];
    decoding.max = 0;
    // jsdom ne charge pas `srcdoc` : le document est écrit dans l'iframe, puis `load` émis.
    Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', {
      configurable: true,
      set(this: HTMLIFrameElement, html: string) {
        const doc = this.contentDocument!;
        doc.open();
        doc.write(html);
        doc.close();
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
      },
    });
    onTestFinished(() => {
      delete (HTMLIFrameElement.prototype as { srcdoc?: string }).srcdoc;
    });
    const original = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!;
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockImplementation(function (
      this: HTMLIFrameElement,
    ) {
      const win = original.get!.call(this) as Window & typeof globalThis;
      if (win && !('__watched' in win)) {
        Object.assign(win, {
          __watched: true,
          // Fenêtre d'impression fermée aussitôt : `afterprint`, comme Chromium et WebView2.
          print: () => {
            events.push('print');
            win.dispatchEvent(new Event('afterprint'));
          },
          Image: class {
            src = '';
            decode() {
              events.push(`decode ${this.src}`);
              onDecode?.();
              decoding.now++;
              decoding.max = Math.max(decoding.max, decoding.now);
              return Promise.resolve().then(() => void decoding.now--);
            }
          },
        });
      }
      return win;
    });
    return events;
  }

  it('les pages sont décodées avant la fenêtre d’impression, rendues après', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const events = watchPrint();
      const progress: number[] = [];
      const report = await printPage(makePage('notebook', ANNOTATED, 'Agenda'), {
        onProgress: (done) => progress.push(done),
      });
      expect(progress).toEqual([1, 2, 3, 4]);
      expect(events).toEqual([
        'decode blob:essai/1',
        'decode blob:essai/2',
        'decode blob:essai/3',
        'print',
      ]);
      expect(report).toEqual({ missingDecorations: 0, missingPdfPages: 1 });
      // Encore lues par le moteur d'impression : rien n'est rendu avant le retrait de l'iframe.
      expect(revoked).toEqual([]);
      expect(document.querySelector('iframe')).not.toBeNull();
      vi.advanceTimersByTime(60_000);
      expect(revoked).toEqual(created);
      expect(document.querySelector('iframe')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('quatre images décodées à la fois au plus', async () => {
    const events = watchPrint();
    const pages = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, pdf: pdf((i % 3) + 1) }));
    const many = {
      pages: [
        ...pages,
        ...pages.map((p) => ({ ...p, id: `${p.id}b`, pdf: pdf(1, A4, `autre${p.id}.pdf`) })),
      ],
    };
    // Le PDF `autre…` se rend comme `plan.pdf` : 3 + 9 pages différentes.
    await printPage(makePage('notebook', many, 'Gros carnet'));
    expect(events.filter((e) => e.startsWith('decode'))).toHaveLength(created.length);
    expect(created.length).toBeGreaterThan(4);
    expect(decoding.max).toBe(4);
    expect(events.at(-1)).toBe('print');
  });

  it('sans fond PDF : rien à décoder, rien à rendre', async () => {
    const events = watchPrint();
    const report = await printPage(makePage('notebook', PRINT_BEFORE.cahier, 'Cahier'));
    expect(events).toEqual(['print']);
    expect(report).toEqual({ missingDecorations: 0, missingPdfPages: 0 });
    expect(created).toEqual([]);
  });

  /** Carnet de 12 pages PDF différentes : plus que les quatre décodages simultanés. */
  const MANY = {
    pages: Array.from({ length: 12 }, (_, i) => ({
      id: `p${i}`,
      pdf: pdf(1, A4, `page${i}.pdf`),
    })),
  };

  /**
   * Annule l'impression au moment voulu, et vérifie qu'elle n'a rien imprimé, retiré l'iframe et
   * rendu chaque image tout de suite (sans attendre le retrait différé de 60 s).
   */
  async function cancelled(
    page: ReturnType<typeof makePage>,
    arm: (abort: () => void) => { onProgress?: (done: number, total: number) => void } | void,
  ) {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const events = watchPrint();
      const controller = new AbortController();
      const options = arm(() => controller.abort()) ?? {};
      const appended = vi.spyOn(document.body, 'appendChild');
      await expect(
        printPage(page, { ...options, signal: controller.signal }),
      ).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(events).not.toContain('print');
      expect(document.querySelector('iframe')).toBeNull();
      expect(created.length).toBeGreaterThan(0);
      expect(revoked).toEqual(created);
      return { events, appended: appended.mock.calls.length };
    } finally {
      vi.useRealTimers();
    }
  }

  it('annulée pendant le rendu d’une page : pas d’iframe', async () => {
    const { events, appended } = await cancelled(
      makePage('notebook', ANNOTATED, 'Agenda'),
      (abort) => {
        onRender = (key) => key === 'plan.pdf#3' && abort();
      },
    );
    // Le rendu s'arrête après la page en cours : la page suivante n'est pas rendue.
    expect(rendered.map((r) => r.key)).toEqual(['plan.pdf#1', 'plan.pdf#2', 'plan.pdf#3']);
    expect(appended).toBe(0);
    expect(events).toEqual([]);
  });

  it('annulée après le rendu, avant l’iframe : pas d’iframe', async () => {
    const { appended } = await cancelled(makePage('notebook', ANNOTATED, 'Agenda'), (abort) => {
      // Dernière page rendue, avancement donné : le rendu est fini, l'iframe pas encore posée.
      return { onProgress: (done, total) => done === total && abort() };
    });
    expect(appended).toBe(0);
  });

  it('annulée pendant le décodage : aucun autre décodage ne commence', async () => {
    const { events } = await cancelled(makePage('notebook', MANY, 'Gros carnet'), (abort) => {
      onDecode = abort;
    });
    expect(events.filter((e) => e.startsWith('decode'))).toHaveLength(1);
  });

  it('annulée au dernier décodage : `print()` n’est pas appelé', async () => {
    const page = makePage('notebook', { pages: [{ id: 'a', pdf: pdf(1) }] }, 'Une page');
    const { events } = await cancelled(page, (abort) => {
      onDecode = abort;
    });
    expect(events).toEqual(['decode blob:essai/1']);
  });

  it('une impression qui échoue avant `print()` rend tout aussitôt', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      watchPrint();
      vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(null);
      await expect(printPage(makePage('notebook', ANNOTATED, 'Agenda'))).rejects.toThrow();
      expect(document.querySelector('iframe')).toBeNull();
      expect(revoked).toEqual(created);
    } finally {
      vi.useRealTimers();
    }
  });
});
