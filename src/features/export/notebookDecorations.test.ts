// Décorations d'un carnet dans ses exports et à l'impression (#664) : autocollants, washi tapes,
// tampons et images importées sortent à leur place, à leur taille et à leur rotation, au-dessus de
// l'encre comme à l'écran, pour chaque taille de page (ADR 0022).
//
// Ces essais passent par les mêmes entrées que l'application (`exportPage`, `pageToHtml`,
// `notebookToPdfDefinition`) : sur `main` avant #664, aucune sortie ne lisait `decorations`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stampText } from '@/features/decor/motifs';
import type { Decoration } from '@/features/decor/model';
import { DECOR_PRINT } from '@/features/theme/contentColors';
import { exportPage } from './index';
import { notebookToPdfDefinition } from './pdf';
import { printableHtml } from './print';
import { makePage } from './test-fixtures';
import {
  BADGE_REF,
  BADGE_SVG,
  DECORATED,
  expected,
  FIRST,
  placed,
  SECOND,
  STICKER_BASE64,
  STICKER_PNG,
  STICKER_REF,
} from './test-fixtures/decorations';

// Adresse d'une pièce jointe : le moteur en donne une à tout identifiant bien formé, même si le
// fichier manque sur le disque (la lecture échoue alors).
vi.mock('@/lib/useAttachmentUrl', () => ({
  resolveAttachmentUrl: async (id: string) => `asset://localhost/attachments/${id}`,
}));

const fetched: string[] = [];
beforeEach(() => {
  fetched.length = 0;
  const files = new Map<string, Blob>([
    [STICKER_REF, new Blob([STICKER_PNG as Uint8Array<ArrayBuffer>], { type: 'image/png' })],
    [BADGE_REF, new Blob([BADGE_SVG], { type: 'image/svg+xml' })],
  ]);
  vi.stubGlobal('fetch', async (url: string) => {
    const id = url.slice(url.lastIndexOf('/') + 1);
    fetched.push(id);
    const blob = files.get(id);
    return blob
      ? { ok: true, blob: async () => blob }
      : { ok: false, status: 404, blob: async () => new Blob(['introuvable']) };
  });
});
afterEach(() => vi.unstubAllGlobals());

const page = () => makePage('notebook', DECORATED, 'Agenda');
const xml = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml');
const html = (text: string) => new DOMParser().parseFromString(text, 'text/html');
const count = (text: string, part: string) => text.split(part).length - 1;

/** Décorations dessinées d'une page (les définitions d'images à part), dans l'ordre du dessin. */
const drawn = (layer: Element) => [...layer.children].filter((el) => el.localName !== 'defs');

/** Chaque décoration relue est à la place, à la taille et à la rotation de l'écran. */
function expectPlaced(layer: Element | null | undefined, decorations: Decoration[]) {
  expect(layer, 'calque des décorations').toBeTruthy();
  const items = drawn(layer!);
  expect(items).toHaveLength(decorations.length);
  decorations.forEach((d, i) => {
    const at = placed(items[i].getAttribute('transform'));
    const want = expected(d);
    for (const key of ['x', 'y', 'rotate', 'width', 'height'] as const)
      expect(at[key], `${d.id}.${key}`).toBeCloseTo(want[key], 1);
  });
}

/** Le calque est le dernier dessin de sa page : au-dessus du papier, des objets et de l'encre. */
function expectAboveInk(layer: Element) {
  const siblings = [...layer.parentElement!.children].map((el) => el.getAttribute('class'));
  expect(siblings.at(-1)).toBe('decor');
  expect(siblings.indexOf('ink')).toBeGreaterThanOrEqual(0);
  expect(siblings.indexOf('ink')).toBeLessThan(siblings.indexOf('decor'));
}

/** Aucune valeur qui ne vaut qu'à l'écran (jeton du thème, couleur héritée, mélange CSS). */
function expectFixedColours(layer: Element) {
  expect(layer.outerHTML).not.toMatch(/var\(|currentColor|color-mix/);
}

const shown = (decorations: Decoration[]) => decorations.filter((d) => d.id !== 'lost');

describe('décorations d’un carnet : export SVG', () => {
  it('chaque page porte ses décorations, à leur place, au-dessus de l’encre', async () => {
    const result = await exportPage(page(), 'svg');
    const layers = [...xml(await result.data.text()).querySelectorAll('g.decor')];
    expect(layers).toHaveLength(2);
    expectPlaced(layers[0], FIRST);
    expectPlaced(layers[1], shown(SECOND));
    layers.forEach(expectAboveInk);
    layers.forEach(expectFixedColours);
  });

  it('motifs en vectoriel, aux couleurs d’impression ; tampons traduits et datés', async () => {
    const text = await (await exportPage(page(), 'svg')).data.text();
    const [first, second] = [...xml(text).querySelectorAll('g.decor')];
    const [star, washi, stamp, date] = drawn(first);
    const { accent, ok, error, muted, warn, cut } = DECOR_PRINT.light;
    expect(star.querySelector('path')?.getAttribute('fill')).toBe(accent);
    expect(star.querySelector('path')?.getAttribute('stroke')).toBe(cut);
    expect(washi.outerHTML + first.querySelector('defs')?.outerHTML).toContain(ok);
    // Le cadre d'un tampon tient son trait de son groupe.
    expect(stamp.querySelector('g')?.getAttribute('stroke')).toBe(error);
    expect(stamp.querySelector('text')?.textContent).toBe('COUP DE CŒUR');
    expect(date.querySelector('text')?.getAttribute('fill')).toBe(muted);
    expect(date.querySelector('text')?.textContent).toBe(
      stampText('date:2026-12-16').toUpperCase(),
    );
    expect(date.querySelector('text')?.textContent).toMatch(/2026/);
    expect(drawn(second)[0].querySelector('circle')?.getAttribute('fill')).toBe(warn);
  });

  it('une image posée trois fois, sur deux pages, n’est écrite qu’une fois', async () => {
    const text = await (await exportPage(page(), 'svg')).data.text();
    expect(count(text, STICKER_BASE64)).toBe(1);
    // Le SVG importé est repris tel quel (vectoriel), une fois lui aussi.
    expect(count(text, 'data:image/svg+xml')).toBe(1);
    const doc = xml(text);
    const uses = [...doc.querySelectorAll('g.decor use')].map((use) => use.getAttribute('href'));
    expect(uses).toHaveLength(4);
    for (const href of uses) expect(doc.querySelector(`[id="${href!.slice(1)}"]`)).toBeTruthy();
    // Chaque pièce jointe est lue une seule fois.
    expect(fetched.filter((id) => id === STICKER_REF)).toHaveLength(1);
  });

  it('une pièce jointe manquante n’arrête pas l’export, et l’export le dit', async () => {
    const result = await exportPage(page(), 'svg');
    expect(result.missingDecorations).toBe(1);
    expect(await result.data.text()).not.toContain('99999999');
  });
});

describe('décorations d’un carnet : impression (HTML)', () => {
  it('chaque feuille porte ses décorations, à leur place, au-dessus de l’encre', async () => {
    const { html: text, missingDecorations } = await printableHtml(page());
    const sheets = [...html(text).querySelectorAll('svg[role="img"]')];
    expect(sheets).toHaveLength(2);
    const layers = sheets.map((sheet) => sheet.querySelector('g.decor'));
    expectPlaced(layers[0], FIRST);
    expectPlaced(layers[1], shown(SECOND));
    layers.forEach((layer) => expectAboveInk(layer!));
    layers.forEach((layer) => expectFixedColours(layer!));
    expect(count(text, STICKER_BASE64)).toBe(1);
    expect(missingDecorations).toBe(1);
  });
});

describe('décorations d’un carnet : dessin remis à pdfmake', () => {
  const sheetsOf = (options?: Parameters<typeof notebookToPdfDefinition>[3]) =>
    (
      notebookToPdfDefinition('Agenda', DECORATED, undefined, options).content as { svg: string }[]
    ).map((sheet) => xml(sheet.svg).querySelector('g.decor'));

  it('motifs à leur place sur chaque feuille, au-dessus de l’encre', () => {
    const images = (d: Decoration) => d.type !== 'image';
    const layers = sheetsOf();
    expectPlaced(layers[0], FIRST.filter(images));
    expectPlaced(layers[1], SECOND.filter(images));
    layers.forEach((layer) => expectAboveInk(layer!));
    layers.forEach((layer) => expectFixedColours(layer!));
  });

  it('chaque feuille se suffit : pdfmake reçoit les pages une à une', () => {
    // Dans un SVG ou un HTML, la seconde page renvoie à l'image définie par la première ; ici,
    // chaque feuille est un dessin à part et définit ce qu'elle pose.
    const photo = { href: 'data:image/png;base64,AAAA', width: 8, height: 4 };
    const layers = sheetsOf({ decor: new Map([[STICKER_REF, photo]]) });
    expect(layers).toHaveLength(2);
    for (const layer of layers) {
      const uses = [...layer!.querySelectorAll('use')];
      expect(uses.length).toBeGreaterThan(0);
      for (const use of uses)
        expect(layer!.querySelector(`[id="${use.getAttribute('href')!.slice(1)}"]`)).toBeTruthy();
      expect(layer!.querySelectorAll('defs image')).toHaveLength(1);
    }
  });

  it('papier ardoise : la page prend les couleurs de sa famille', () => {
    const slate = {
      ...DECORATED,
      pages: [
        { ...DECORATED.pages[0], paperColor: 'dark' as const },
        // Le papier du carnet (blanc) vaut pour la page qui n'a pas le sien.
        DECORATED.pages[1],
      ],
    };
    const [dark, light] = (
      notebookToPdfDefinition('Agenda', slate).content as { svg: string }[]
    ).map((sheet) => xml(sheet.svg).querySelector('g.decor > g path, g.decor > g circle'));
    expect(dark?.getAttribute('fill')).toBe(DECOR_PRINT.dark.accent);
    expect(light?.getAttribute('fill')).toBe(DECOR_PRINT.light.warn);
  });

  it('carnet annoté : les décorations restent sur le calque posé au-dessus du PDF d’origine', () => {
    const annotated = {
      ...DECORATED,
      pages: DECORATED.pages.map((p, i) =>
        i ? p : { ...p, pdf: { ref: 'plan.pdf', page: 1, width: 595.28, height: 841.89 } },
      ),
    };
    const sheets = notebookToPdfDefinition('Agenda', annotated, undefined, { pdfUnder: true })
      .content as { svg: string }[];
    expectPlaced(
      xml(sheets[0].svg).querySelector('g.decor'),
      FIRST.filter((d) => d.type !== 'image'),
    );
  });
});
