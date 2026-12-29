import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as attachments from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { useActiveBoard } from '@/features/whiteboard/activeBoard';
import { buildScene, layBoard, readBoard } from '@/features/whiteboard/scene';
import { DECOR_PRINT } from '@/features/theme/contentColors';
import { exportBoard } from '@/features/whiteboard/test-fixtures/exportBoard';
import { exportFormatsFor, exportPage } from './index';
import { getFullPage } from './fullPage';
import { printableHtml } from './print';
import { makePage } from './test-fixtures';

/*
 * Exports d'un tableau blanc de bout en bout (lot W1.5), devant jsdom : SVG et PDF (pdfmake sur
 * la page, faute de worker), annulation, impression, et ce qui est enregistré avant de lire.
 * Le PNG demande un vrai canevas : il est essayé dans Chromium et WebKit (PR du lot).
 */

const board = (items?: unknown[]) =>
  makePage('whiteboard', items ? { schema: 1, background: 'grid', items } : exportBoard('p.png'));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useActiveBoard.setState({ pageId: null, selection: [], settle: () => Promise.resolve() });
});

/** Un PNG d'un pixel. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/**
 * Les pièces jointes : aucune ne se lit (absentes), sauf celles qu'on donne.
 *
 * `fetch` est remplacé, comme dans `images.test.ts` : celui de Node rend, selon sa version, un
 * `Blob` de Node que le `FileReader` de jsdom refuse (Node 22, celui de la CI), et l'image lue
 * était alors comptée absente. Ici le fichier est un `Blob` de jsdom, comme dans une WebView.
 */
function attachmentsReadable(readable: string[] = []) {
  vi.spyOn(attachments, 'attachmentUrl').mockImplementation(async (id) => {
    if (!readable.includes(id)) throw new Error('absente');
    return `asset://localhost/${id}`;
  });
  vi.stubGlobal('fetch', async () => {
    const bytes = Uint8Array.from(atob(PNG), (char) => char.charCodeAt(0));
    return { ok: true, blob: async () => new Blob([bytes], { type: 'image/png' }) };
  });
}

describe('tableau blanc : formats', () => {
  it('PNG, SVG et PDF, dans la fenêtre d’export', () => {
    expect(exportFormatsFor('whiteboard')).toEqual(['png', 'svg', 'pdf']);
  });

  it('SVG : un fichier, les images manquantes comptées une fois', async () => {
    attachmentsReadable();
    const result = await exportPage(board(), 'svg');
    expect(result.filename).toMatch(/\.svg$/);
    expect(result.mime).toBe('image/svg+xml');
    expect(result.missingImages).toBe(2);
    const text = await result.data.text();
    expect(text).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(text).toContain('Atelier : idées &#38; suite &#60;1&#62;');
    expect(text).not.toContain('<image');
  });

  it('SVG : une image lue y est incorporée, en données ; l’absente seule est comptée', async () => {
    attachmentsReadable(['p.png']);
    const result = await exportPage(board(), 'svg');
    expect(result.missingImages).toBe(1);
    const text = await result.data.text();
    expect(text.match(/<image /g)).toHaveLength(1);
    // Les données d'une image une seule fois : une photo fait l'essentiel du fichier.
    expect(text.match(/data:image\/png;base64,/g)).toHaveLength(1);
    expect(text).toContain('xlink:href="data:image/png;base64,');
    expect(text).not.toContain('p.png');
  });

  it('SVG d’un cadre, de la sélection : seulement ce qui est demandé', async () => {
    attachmentsReadable();
    const frame = await (
      await exportPage(board(), 'svg', undefined, { scope: { kind: 'frame', id: 'f2' } })
    ).data.text();
    expect(frame).toContain('objet:Classe');
    expect(frame).not.toContain('Étape 1');
    const chosen = await (
      await exportPage(board(), 'svg', undefined, { scope: { kind: 'selection', ids: ['s1'] } })
    ).data.text();
    expect(chosen).toContain('Étape 1');
    expect(chosen).not.toContain('objet:Classe');
  });

  it('PDF : une page par cadre dans l’ordre du plan, à sa taille, puis le tableau si quelque chose dépasse', async () => {
    attachmentsReadable();
    const result = await exportPage(board(), 'pdf');
    const pdf = await PDFDocument.load(new Uint8Array(await result.data.arrayBuffer()));
    const sizes = pdf.getPages().map((page) => page.getSize());
    // Cadre « Atelier » (1 100 unités, titre compris : 825 points), cadre sans titre (640 × 760),
    // puis le tableau entier : un tracé passe d'un cadre à l'autre.
    expect(sizes).toHaveLength(3);
    expect(sizes[0].width).toBeCloseTo(825);
    expect(sizes[1]).toEqual({ width: 480, height: 570 });
    expect(sizes[2].width).toBeGreaterThan(sizes[0].width);
    expect(result.missingImages).toBe(2);
    expect(pdf.getTitle()).toBe("📝 Réunion d'équipe");
  });

  it('PDF d’un tableau sans cadre : une page ; d’un cadre : une page', async () => {
    attachmentsReadable();
    const items = [
      { id: 'n', type: 'note', z: 'a', x: 0, y: 0, width: 200, height: 100, text: 'Seul' },
    ];
    const alone = await PDFDocument.load(
      new Uint8Array(await (await exportPage(board(items), 'pdf')).data.arrayBuffer()),
    );
    expect(alone.getPageCount()).toBe(1);
    const frame = await exportPage(board(), 'pdf', undefined, {
      scope: { kind: 'frame', id: 'f1' },
    });
    expect(
      (await PDFDocument.load(new Uint8Array(await frame.data.arrayBuffer()))).getPageCount(),
    ).toBe(1);
  });

  it('tableau vide : une feuille blanche, sans erreur', async () => {
    attachmentsReadable();
    const svg = await (await exportPage(board([]), 'svg')).data.text();
    expect(svg).toContain('viewBox="0 0 400 200"');
    const pdf = await exportPage(board([]), 'pdf');
    expect(
      (await PDFDocument.load(new Uint8Array(await pdf.data.arrayBuffer()))).getPageCount(),
    ).toBe(1);
  });

  it('PNG sans canevas qui peigne : un message clair, jamais « png »', async () => {
    attachmentsReadable();
    await expect(exportPage(board(), 'png')).rejects.toThrow(/le rendu en PNG a échoué/);
  });

  it('annulé (fenêtre fermée) : rien ne sort', async () => {
    attachmentsReadable();
    const controller = new AbortController();
    controller.abort(new DOMException('fermée', 'AbortError'));
    for (const format of ['svg', 'pdf', 'png'] as const)
      await expect(
        exportPage(board(), format, undefined, { signal: controller.signal }),
      ).rejects.toThrow('fermée');
  });
});

describe('décorations d’un tableau blanc (#701)', () => {
  const at = { x: 0, y: 0, width: 260, height: 52, rotate: -4 };
  const washi = { ...at, type: 'decoration', decor: 'washi', motif: 'dots', tone: 'ok' };
  const image = { type: 'image', ref: 'p.png', width: 100, ratio: 1, decor: true };
  const decorated = () =>
    board([
      { ...washi, id: 'w1' },
      { ...washi, id: 'w2', y: 200 },
      { ...at, id: 't1', type: 'decoration', decor: 'stamp', motif: 'done', tone: 'error', y: 400 },
      { ...image, id: 'i1', x: 50, y: 600 },
      { ...image, id: 'i2', x: 250, y: 600 },
      { ...image, id: 'i3', x: 450, y: 600, ref: 'absente.png' },
    ]);

  it('SVG : le dessin de l’écran en couleurs d’impression, chaque définition une fois', async () => {
    attachmentsReadable(['p.png']);
    const result = await exportPage(decorated(), 'svg');
    const text = await result.data.text();
    expect(text).not.toMatch(/var\(|currentColor|color-mix/);
    expect(text).toContain('FAIT');
    expect(text.match(/<clipPath /g)).toHaveLength(1);
    // Posée deux fois, écrite une ; ni plaque, ni nom de pièce jointe.
    expect(text.match(/data:image\/png;base64,/g)).toHaveLength(1);
    expect(text.match(/<use /g)).toHaveLength(2);
    expect(text).not.toContain('p.png');
    expect(result.missingImages).toBe(1);
    // Un fichier que tout logiciel sait lire.
    const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
    expect(parsed.querySelector('parsererror')).toBeNull();
  });

  it('chaque décoration sort dans sa teinte ; tampon du PDF dans une police standard', async () => {
    const { prepareBoard } = await import('./whiteboard');
    const art = async (tone: string, pdf: boolean) => {
      const item = { ...at, id: 't', type: 'decoration', decor: 'stamp', motif: 'done', tone };
      const { laid } = await prepareBoard({ schema: 1, items: [item] }, undefined, { pdf });
      const [group] = buildScene(laid, { kind: 'board' }).ops;
      const [op] = group.type === 'group' ? group.ops : [];
      return op.type === 'art' ? op.art.body : '';
    };
    for (const tone of ['accent', 'ok', 'warn', 'error', 'muted'] as const)
      expect(await art(tone, false)).toContain(`stroke="${DECOR_PRINT.light[tone]}"`);
    expect(await art('ok', true)).toContain('font-family="Helvetica"');
    expect(await art('ok', false)).not.toContain('Helvetica');
  });

  it('PNG et aperçu : l’image nue est décodée avec les autres', async () => {
    attachmentsReadable(['p.png']);
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        naturalWidth = 1;
        naturalHeight = 1;
        decode = () => Promise.resolve();
      },
    );
    const { sceneImages } = await import('./whiteboard');
    const laid = layBoard(readBoard({ schema: 1, items: [{ ...image, id: 'i', x: 0, y: 0 }] }));
    const { decoded, missing } = await sceneImages(buildScene(laid, { kind: 'board' }));
    expect([...decoded.keys()]).toEqual(['p.png']);
    expect(missing).toBe(0);
  });

  it('PDF : une image posée deux fois est lue à la taille de sa plus grande pose', async () => {
    const { decorWidths, pdfPageSize } = await import('./whiteboard');
    const items = [
      { ...image, id: 'grande', x: 0, y: 0, width: 400 },
      { ...image, id: 'petite', x: 900, y: 0, width: 50 },
    ];
    const scene = buildScene(layBoard(readBoard({ schema: 1, items })), { kind: 'board' });
    const unit = pdfPageSize(scene).width / (scene.rect.x1 - scene.rect.x0);
    expect(decorWidths([scene]).get('p.png')).toBeCloseTo(400 * unit);
  });

  it('annulé : la lecture des images de décoration s’arrête', async () => {
    attachmentsReadable(['p.png']);
    const { readDecorImages } = await import('./decorImages');
    await expect(readDecorImages(['p.png'], AbortSignal.abort())).rejects.toThrow();
    expect(attachments.attachmentUrl).not.toHaveBeenCalled();
  });

  it('impression : les images de deux feuilles ne se prennent pas leurs noms', async () => {
    attachmentsReadable(['p.png']);
    const frame = (id: string, x: number) => ({
      id,
      type: 'frame',
      x,
      y: 0,
      width: 300,
      height: 300,
    });
    const html = await printableHtml(
      board([
        frame('c1', 0),
        frame('c2', 1000),
        { ...image, id: 'i1', x: 100, y: 100 },
        { ...image, id: 'i2', x: 1100, y: 100 },
      ]),
    );
    const text = typeof html === 'string' ? html : JSON.stringify(html);
    expect(text).toContain('#f1-i1');
    expect(text).toContain('#f2-i1');
  });

  it('PDF : écrit sans erreur, l’image illisible comptée', async () => {
    attachmentsReadable();
    const result = await exportPage(decorated(), 'pdf');
    expect((await PDFDocument.load(await result.data.arrayBuffer())).getPageCount()).toBe(1);
    expect(result.missingImages).toBe(3);
  });
});

describe('tableau blanc : impression', () => {
  it('les pages du PDF, chacune ajustée à sa feuille, en paysage si elle est plus large', async () => {
    attachmentsReadable();
    const printed = await printableHtml(board());
    const doc = new DOMParser().parseFromString(printed.html, 'text/html');
    const sheets = [...doc.querySelectorAll('body > svg')];
    expect(sheets).toHaveLength(3);
    expect(sheets.map((svg) => svg.classList.contains('landscape'))).toEqual([true, false, true]);
    expect(sheets[0].getAttribute('aria-label')).toBe("📝 Réunion d'équipe (1/3)");
    expect(printed.html).toContain('@page landscape');
    // Plusieurs SVG dans un même document : aucun identifiant de découpe en double, chaque
    // feuille découpe avec les siens.
    const ids = [...doc.querySelectorAll('[id]')].map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [n, sheet] of sheets.entries())
      for (const use of sheet.querySelectorAll('[clip-path]'))
        expect(
          sheet.querySelector(use.getAttribute('clip-path')!.slice(4, -1)),
          `feuille ${n + 1}`,
        ).not.toBeNull();
    expect(printed.missingImages).toBe(2);
    expect(doc.documentElement.lang).toBe('fr');
  });
});

describe('tableau blanc ouvert : enregistré avant d’être lu', () => {
  it('la page entière se lit après les écritures en attente', async () => {
    const order: string[] = [];
    useActiveBoard.setState({
      pageId: 'p1',
      settle: async () => {
        await Promise.resolve();
        order.push('écritures');
      },
    });
    vi.spyOn(backend, 'getPage').mockImplementation(async () => {
      order.push('lecture');
      return board([]);
    });
    await getFullPage('p1');
    expect(order).toEqual(['écritures', 'lecture']);
    // Un autre tableau n'attend rien de celui-ci.
    order.length = 0;
    await getFullPage('autre');
    expect(order).toEqual(['lecture']);
  });
});

describe('pictogrammes des formes', () => {
  it('le pictogramme lucide de l’écran, en tracés ; rien pour une forme sans pictogramme', async () => {
    const { iconPaths } = await import('./whiteboard');
    const server = iconPaths('netServer');
    expect(server?.length).toBeGreaterThan(1);
    for (const d of server!) expect(d).toMatch(/^[\d\s.,MmLlHhVvCcSsQqTtAaZz-]+$/);
    expect(iconPaths('rectangle')).toBeNull();
    // Lu une fois par forme.
    expect(iconPaths('netServer')).toBe(server);
  });
});

describe('impression : ce qui est choisi, dans les polices de l’écran', () => {
  it('un cadre : une feuille', async () => {
    attachmentsReadable();
    const printed = await printableHtml(board(), { scope: { kind: 'frame', id: 'f2' } });
    const doc = new DOMParser().parseFromString(printed.html, 'text/html');
    expect(doc.querySelectorAll('body > svg')).toHaveLength(1);
    expect(printed.html).toContain('objet:Classe');
    expect(printed.html).not.toContain('Étape 1');
  });

  it('les `@font-face` des polices employées, et seulement elles', async () => {
    const style = document.createElement('style');
    style.textContent =
      '@font-face { font-family: "Caveat Variable"; src: url(/fonts/caveat.woff2); }\n' +
      '@font-face { font-family: "Autre"; src: url(/fonts/autre.woff2); }';
    document.head.appendChild(style);
    try {
      const { fontFaceCss } = await import('./whiteboard');
      const css = fontFaceCss(['Caveat Variable', 'Georgia']);
      expect(css).toContain('font-family: "Caveat Variable"');
      expect(css).not.toContain('Autre');
      // Le tableau d'essai a un texte en Caveat : la feuille imprimée porte sa police.
      attachmentsReadable();
      const printed = await printableHtml(board());
      expect(printed.html).toContain('font-family: "Caveat Variable"');
      expect(printed.html).not.toContain('Autre');
    } finally {
      style.remove();
    }
  });

  it('leurs adresses rendues absolues : la feuille est un document à part', async () => {
    // jsdom ne garde pas `src` d'un `@font-face` : la réécriture est essayée seule, et la feuille
    // entière dans Chromium et WebKit (PR du lot).
    const { absoluteUrls } = await import('./whiteboard');
    const base = 'http://localhost:1452/assets/index.css';
    expect(
      absoluteUrls(
        `src: url("/fonts/a.woff2") format("woff2"), url('b.woff2'), url(c.woff2), url(data:font/woff2;base64,AA)`,
        base,
      ),
    ).toBe(
      'src: url("http://localhost:1452/fonts/a.woff2") format("woff2"), ' +
        'url("http://localhost:1452/assets/b.woff2"), url("http://localhost:1452/assets/c.woff2"), ' +
        'url(data:font/woff2;base64,AA)',
    );
  });
});

describe('PDF : mis en page dans la police qu’il écrit', () => {
  it('chaque mesure en Roboto, gras en Medium, émojis retirés comme à l’écriture', async () => {
    const { pdfMeasure, PDF_FAMILY } = await import('./pdfFonts');
    const calls: [string, unknown][] = [];
    const base = {
      width: (text: string, font: unknown) => (calls.push([text, font]), text.length),
      ascent: () => 9,
      descent: () => 2,
    };
    const measure = pdfMeasure(base, (text) => text.replace('😀', ''));
    expect(measure.width('a😀b', { family: 'Caveat', size: 20, weight: 700 })).toBe(2);
    expect(calls[0]).toEqual(['ab', { family: PDF_FAMILY, size: 20, weight: 500 }]);
    measure.width('x', { family: 'Inter', size: 12, weight: 400 });
    expect(calls[1][1]).toEqual({ family: PDF_FAMILY, size: 12, weight: 400 });
  });
});

describe('images : seules des pièces jointes sont demandées', () => {
  it('un identifiant abîmé n’est jamais demandé au moteur, et compte manquant', async () => {
    const asked = vi.spyOn(attachments, 'attachmentUrl').mockRejectedValue(new Error('absente'));
    const items = [
      { id: 'i', type: 'image', z: 'a', ref: '../../secret.png', x: 0, y: 0, width: 100, ratio: 1 },
    ];
    const result = await exportPage(board(items), 'svg');
    expect(asked).not.toHaveBeenCalled();
    expect(result.missingImages).toBe(1);
  });
});

describe('tableau blanc ouvert : une frappe en attente', () => {
  it('est enregistrée avant la lecture de la page entière', async () => {
    const { delayedWrite } = await import('@/lib/hooks');
    const order: string[] = [];
    useActiveBoard.setState({ pageId: 'p1', settle: async () => void order.push('écritures') });
    vi.spyOn(backend, 'getPage').mockImplementation(async () => {
      order.push('lecture');
      return board([]);
    });
    delayedWrite(60_000)(() => order.push('frappe'));
    await getFullPage('p1');
    expect(order).toEqual(['frappe', 'écritures', 'lecture']);
  });
});

describe('PNG : la mémoire du canevas est rendue', () => {
  it('le canevas de l’image est vidé à la fin, même encodé sur la page', async () => {
    attachmentsReadable();
    const { forgetCanvasLimits } = await import('./canvasLimit');
    forgetCanvasLimits();
    vi.stubGlobal(
      'Path2D',
      class {
        rect() {}
        roundRect() {}
      },
    );
    const made: HTMLCanvasElement[] = [];
    const real = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const element = real(tag);
      if (tag === 'canvas') made.push(element as HTMLCanvasElement);
      return element;
    }) as typeof document.createElement);
    // Un contexte qui peint tout et relit le pixel d'essai ; `toBlob` rend un PNG.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
      return new Proxy(
        {},
        {
          get: (_, key) =>
            key === 'getImageData'
              ? () => ({ data: [1, 2, 3, 255] })
              : key === 'measureText'
                ? () => ({ width: 10 })
                : () => undefined,
          set: () => true,
        },
      ) as never;
    } as never);
    HTMLCanvasElement.prototype.toBlob = function (callback: BlobCallback) {
      callback(new Blob(['png'], { type: 'image/png' }));
    };
    try {
      const result = await exportPage(board(), 'png', undefined, {
        scope: { kind: 'frame', id: 'f1' },
      });
      expect(result.data.type).toBe('image/png');
      expect(result.filename).toBe('reunion-d-equipe-atelier-idees-suite-1.png');
      const image = made.find((canvas) => canvas.width === 0 && canvas.height === 0);
      expect(image).toBeDefined();
      // Aucun canevas ne reste plus grand que celui qu'un canevas neuf a (300 × 150).
      expect(made.every((canvas) => canvas.width * canvas.height <= 300 * 150)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      delete (HTMLCanvasElement.prototype as { toBlob?: unknown }).toBlob;
      forgetCanvasLimits();
    }
  });
});

describe('mesures : la police de ce qui sort', () => {
  /** Une mesure qui retient les familles qu'on lui demande. */
  const spy = () => {
    const families = new Set<string>();
    return {
      families,
      measure: {
        width: (text: string, font: { family: string; size: number }) => (
          families.add(font.family),
          text.length * font.size * 0.5
        ),
        ascent: (font: { size: number }) => font.size * 0.9,
        descent: (font: { size: number }) => font.size * 0.2,
      },
    };
  };

  it('un PDF se mesure dans la famille du PDF ; un PNG ou un SVG dans celle de l’écran', async () => {
    const { prepareBoard } = await import('./whiteboard');
    const { PDF_FAMILY } = await import('./pdfFonts');
    const pdf = spy();
    await prepareBoard(exportBoard('p.png'), undefined, { pdf: true, measure: pdf.measure });
    expect([...pdf.families]).toEqual([PDF_FAMILY]);
    const screen = spy();
    await prepareBoard(exportBoard('p.png'), undefined, { measure: screen.measure });
    expect(screen.families.has(PDF_FAMILY)).toBe(false);
    expect([...screen.families].some((family) => family.includes('Caveat'))).toBe(true);
  });

  it('les polices se chargent avec les caractères du tableau', async () => {
    const load = vi.fn(async () => []);
    Object.defineProperty(document, 'fonts', { value: { load }, configurable: true });
    try {
      const { prepareBoard } = await import('./whiteboard');
      await prepareBoard(exportBoard('p.png'), undefined, { measure: spy().measure });
      expect(load).toHaveBeenCalled();
      for (const [, sample] of load.mock.calls as unknown as [string, string][]) {
        // Lettres accentuées, émojis, étiquettes : ce qui demande les morceaux d'une police.
        for (const mark of ['é', 'â', '😀', '🎉', 'è']) expect(sample).toContain(mark);
      }
    } finally {
      delete (document as { fonts?: unknown }).fonts;
    }
  });
});

describe('nom du fichier', () => {
  it('la sélection : le nom de la page, puis « sélection »', async () => {
    attachmentsReadable();
    const result = await exportPage(board(), 'svg', undefined, {
      scope: { kind: 'selection', ids: ['s1'] },
    });
    expect(result.filename).toBe('reunion-d-equipe-selection.svg');
    expect((await exportPage(board(), 'svg')).filename).toBe('reunion-d-equipe.svg');
  });
});
