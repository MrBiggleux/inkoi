// Dessin des décorations pour les exports (#664) : logique pure de `decorations.ts`.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAMPS, STICKER_IDS, stampText, WASHI } from '@/features/decor/motifs';
import { TONES, type Decoration } from '@/features/decor/model';
import { DECOR_PRINT } from '@/features/theme/contentColors';
import { LANGUAGES } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import {
  decorationsHtml,
  decorationsSvg,
  decorImageId,
  decorTransform,
  missingDecorations,
  PDF_WRITABLE,
  pdfStampText,
  type DecorImage,
} from './decorations';
import { deco, placed } from './test-fixtures/decorations';

afterEach(() => useLanguageStore.setState({ language: 'fr' }));

const xml = (svg: string) =>
  new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg">${svg}</svg>`,
    'image/svg+xml',
  );
const count = (text: string, part: string) => text.split(part).length - 1;

/** Tous les motifs intégrés, dans toutes les teintes. */
const BUILTIN: Decoration[] = TONES.flatMap((tone) => [
  ...STICKER_IDS.map((ref) => deco(`s-${ref}-${tone}`, 'sticker', ref, tone, 100, 100, 110)),
  ...WASHI.map((ref) => deco(`w-${ref}-${tone}`, 'washi', ref, tone, 100, 100, 260)),
  ...STAMPS.map((ref) =>
    deco(`t-${ref}-${tone}`, 'stamp', ref === 'date' ? 'date:2026-03-09' : ref, tone, 1, 1, 180),
  ),
]);

const PHOTO: DecorImage = { href: 'data:image/png;base64,AAAA', width: 80, height: 40 };

describe('motifs intégrés aux couleurs d’impression', () => {
  for (const [family, palette] of Object.entries(DECOR_PRINT))
    for (const pdf of [false, true])
      it(`aucune valeur d’écran ne reste (${family}${pdf ? ', PDF' : ''})`, () => {
        const svg = decorationsSvg(BUILTIN, { palette, pdf });
        // Jetons du thème, couleur héritée, mélange CSS, identifiants de `useId`, classes d'écran.
        expect(svg).not.toMatch(/var\(|currentColor|color-mix|style=|class="decor-art"|_R_|«/);
        const doc = xml(svg);
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.querySelectorAll('g.decor > g')).toHaveLength(BUILTIN.length);
        // Chaque renvoi `url(#…)` mène à une définition du même dessin.
        const ids = new Set([...doc.querySelectorAll('[id]')].map((el) => el.id));
        for (const [, id] of svg.matchAll(/url\(#([^)]+)\)/g)) expect(ids.has(id), id).toBe(true);
        // Seules couleurs : celles de la famille, et le papier d'une washi tape (un mélange).
        const known = new Set<string>(Object.values(palette));
        const colours = [...svg.matchAll(/(?:fill|stroke)="(#[0-9a-f]{6})"/g)].map((m) => m[1]);
        expect(colours.length).toBeGreaterThan(BUILTIN.length);
        const mixed = colours.filter((c) => !known.has(c));
        expect(new Set(mixed).size).toBe(TONES.length);
      });

  it('papier d’une washi tape : 35 % de la teinte sur le liseré, comme `color-mix` à l’écran', () => {
    const { ok, cut } = DECOR_PRINT.light;
    const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const want = `#${[0, 1, 2]
      .map((i) =>
        Math.round(channel(ok, i) * 0.35 + channel(cut, i) * 0.65)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
    const svg = decorationsSvg([deco('w', 'washi', 'plain', 'ok', 0, 0, 260)]);
    expect(xml(svg).querySelector('g.decor rect')?.getAttribute('fill')).toBe(want);
  });

  it('papier ardoise : les teintes et le liseré de sa famille', () => {
    const svg = decorationsSvg([deco('s', 'sticker', 'star', 'accent', 0, 0, 110)], {
      palette: DECOR_PRINT.dark,
    });
    const path = xml(svg).querySelector('path')!;
    expect(path.getAttribute('fill')).toBe(DECOR_PRINT.dark.accent);
    expect(path.getAttribute('stroke')).toBe(DECOR_PRINT.dark.cut);
  });

  it('PDF : le motif d’une bande en tracés à elle, que sa rotation emporte ; jamais un `<pattern>`', () => {
    for (const motif of ['stripes', 'dots', 'grid', 'zigzag']) {
      const svg = decorationsSvg([deco('w', 'washi', motif, 'ok', 100, 100, 260)], { pdf: true });
      expect(svg, motif).not.toContain('<pattern');
      // Toute adresse `url(#…)` qui reste est celle de la découpe.
      expect(svg.match(/url\(#[^)]+\)/g), motif).toHaveLength(1);
      // Bande de 250 × 50, cases de 16 : seize colonnes, quatre rangées, dans la découpe.
      const tiles = xml(svg).querySelectorAll('g[clip-path] > g[transform]');
      expect(tiles, motif).toHaveLength(64);
      expect(tiles[63].getAttribute('transform'), motif).toBe('translate(240 48)');
      expect(tiles[63].children, motif).toHaveLength(1);
    }
    // Ailleurs, le motif reste un motif : le fichier est plus court.
    expect(decorationsSvg([deco('w', 'washi', 'dots', 'ok', 0, 0, 260)])).toContain('<pattern');
  });

  it('deux washi tapes pareilles partagent leurs définitions ; deux teintes ont les leurs', () => {
    const same = decorationsSvg([
      deco('a', 'washi', 'dots', 'ok', 100, 100, 260),
      deco('b', 'washi', 'dots', 'ok', 300, 300, 200),
    ]);
    expect(count(same, '<clipPath')).toBe(1);
    expect(count(same, '<pattern')).toBe(1);
    const tones = xml(
      decorationsSvg([
        deco('a', 'washi', 'dots', 'ok', 100, 100, 260),
        deco('b', 'washi', 'dots', 'warn', 300, 300, 200),
      ]),
    );
    const ids = [...tones.querySelectorAll('pattern')].map((el) => el.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('un motif inconnu se dessine comme à l’écran (étoile, rayures)', () => {
    const svg = decorationsSvg([deco('x', 'sticker', 'inconnu', 'accent', 0, 0, 110)]);
    expect(svg).toContain('M50 8l12.4 25.2');
  });
});

describe('dessin pendant le rendu d’un composant', () => {
  it('une miniature de version appelle le dessin depuis son rendu : même résultat, sans erreur', () => {
    // `renderToStaticMarkup` a son propre moteur : il se laisse appeler pendant un rendu React
    // (les miniatures de la comparaison de versions dessinent la page dans leur rendu).
    const list = [deco('w', 'washi', 'dots', 'ok', 100, 100, 260)];
    const outside = decorationsSvg(list);
    let inside = '';
    function Thumb() {
      inside = decorationsSvg(list);
      return createElement('svg', { dangerouslySetInnerHTML: { __html: inside } });
    }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const html = renderToStaticMarkup(createElement(Thumb));
    expect(inside).toBe(outside);
    expect(html).toContain('<pattern');
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('tampons', () => {
  it('texte traduit, dans la langue de l’interface au moment de l’export', () => {
    const text = () =>
      xml(decorationsSvg([deco('t', 'stamp', 'done', 'ok', 0, 0, 180)])).querySelector('text')
        ?.textContent;
    expect(text()).toBe('FAIT');
    useLanguageStore.setState({ language: 'en' });
    expect(text()).toBe('DONE');
    useLanguageStore.setState({ language: 'sr' });
    expect(text()).toBe('URAĐENO');
  });

  it('PDF : chaque tampon, dans chaque langue, s’écrit avec la police standard (WinAnsi)', () => {
    // Roboto ne se charge pas dans un SVG de pdfmake : Helvetica écrit les tampons, et n'a que
    // les lettres de WinAnsi. Un texte de tampon qui en sort doit être ajouté à `PDF_LETTERS`.
    const days = Array.from(
      { length: 12 },
      (_, m) => `date:2026-${String(m + 1).padStart(2, '0')}-09`,
    );
    for (const { code: id } of LANGUAGES) {
      useLanguageStore.setState({ language: id });
      for (const ref of [...STAMPS.filter((s) => s !== 'date'), ...days]) {
        const text = pdfStampText(stampText(ref).toUpperCase());
        expect(text.length, `${id} ${ref}`).toBeGreaterThan(0);
        expect(PDF_WRITABLE.test(text), `${id} ${ref} : « ${text} »`).toBe(true);
      }
    }
  });

  it('PDF : « Đ » s’écrit « Ð », sa jumelle de WinAnsi ; police standard', () => {
    useLanguageStore.setState({ language: 'sr' });
    const stamp = [deco('t', 'stamp', 'done', 'ok', 0, 0, 180)];
    const pdf = xml(decorationsSvg(stamp, { pdf: true })).querySelector('text')!;
    expect(pdf.textContent).toBe('URAÐENO');
    expect(pdf.getAttribute('font-family')).toBe('Helvetica');
    const file = xml(decorationsSvg(stamp)).querySelector('text')!;
    expect(file.textContent).toBe('URAĐENO');
    expect(file.getAttribute('font-family')).toMatch(/system-ui/);
  });
});

describe('place d’une décoration', () => {
  it('centre, rotation autour du centre, largeur', () => {
    const d = deco('w', 'washi', 'plain', 'ok', 512.345, 77.5, 300, -37);
    expect(decorTransform(d, 250, 50)).toBe(
      'translate(512.35 77.5) rotate(-37) scale(1.2) translate(-125 -25)',
    );
    expect(placed(decorTransform(d, 250, 50))).toMatchObject({ width: 300, height: 60 });
    // Sans rotation, rien n'est écrit.
    expect(decorTransform({ ...d, rotate: 0 }, 250, 50)).not.toContain('rotate');
  });

  it('dans l’ordre de la liste : la dernière décoration est dessinée en dernier, au premier plan', () => {
    const list = [
      deco('a', 'sticker', 'star', 'accent', 10, 10, 110),
      deco('b', 'image', 'photo.png', 'accent', 20, 20, 110),
      deco('c', 'stamp', 'done', 'ok', 30, 30, 180),
    ];
    const items = [
      ...xml(decorationsSvg(list, { images: new Map([['photo.png', PHOTO]]) })).querySelectorAll(
        'g.decor > g',
      ),
    ];
    expect(items.map((el) => placed(el.getAttribute('transform')).x)).toEqual([10, 20, 30]);
  });

  it('valeurs illisibles : bornées comme à l’écran (`readDecorations`), jamais une erreur', () => {
    expect(decorationsSvg(null)).toBe('');
    expect(decorationsSvg([{ id: 'x', type: 'autre', ref: 'star' }])).toBe('');
    const svg = decorationsSvg([{ id: 'x', type: 'sticker', ref: 'star', size: 1e9, rotate: 540 }]);
    expect(placed(xml(svg).querySelector('g.decor > g')!.getAttribute('transform'))).toMatchObject({
      width: 800,
      rotate: -180,
    });
  });
});

describe('images importées', () => {
  const list = [
    deco('a', 'image', 'photo.png', 'accent', 100, 100, 200),
    deco('b', 'image', 'photo.png', 'accent', 300, 300, 100, 45),
    deco('c', 'image', 'perdue.png', 'accent', 500, 500, 100),
  ];
  const images = new Map([['photo.png', PHOTO]]);

  it('définie une fois, posée par `use` ; hauteur selon ses proportions', () => {
    const svg = decorationsSvg(list, { images });
    expect(count(svg, PHOTO.href)).toBe(1);
    const doc = xml(svg);
    const uses = [...doc.querySelectorAll('g.decor > g > use')];
    expect(uses.map((use) => use.getAttribute('href'))).toEqual(
      Array(2).fill(`#${decorImageId('photo.png')}`),
    );
    expect(doc.querySelector('defs > image')?.id).toBe(decorImageId('photo.png'));
    const [a, b] = uses.map((use) => placed(use.parentElement!.getAttribute('transform')));
    expect(a).toMatchObject({ x: 100, y: 100, width: 200, height: 100, rotate: 0 });
    expect(b).toMatchObject({ x: 300, y: 300, width: 100, height: 50, rotate: 45 });
  });

  it('pièce jointe manquante : omise et comptée, les autres restent', () => {
    expect(decorationsSvg(list, { images })).not.toContain('perdue');
    expect(missingDecorations(list, images)).toBe(1);
    // Sans aucune image lue, seuls les motifs intégrés sortent.
    expect(decorationsSvg(list)).toBe('');
    expect(missingDecorations(list, new Map())).toBe(3);
  });

  it('déjà définie dans le fichier (page précédente) : posée sans être réécrite', () => {
    const defined = new Set<string>();
    const first = decorationsSvg(list, { images, defined });
    const second = decorationsSvg(list, { images, defined });
    expect(count(first + second, PHOTO.href)).toBe(1);
    expect(count(second, '<use')).toBe(2);
  });

  it('PDF : l’image opaque sous son masque d’opacité, chacun écrit une fois', () => {
    const split: DecorImage = { ...PHOTO, alpha: 'data:image/png;base64,BBBB' };
    const svg = decorationsSvg(list, { images: new Map([['photo.png', split]]), pdf: true });
    expect(count(svg, PHOTO.href)).toBe(1);
    expect(count(svg, split.alpha!)).toBe(1);
    const doc = xml(svg);
    const id = decorImageId('photo.png');
    expect(doc.querySelector('mask')?.id).toBe(`${id}-a`);
    expect(doc.querySelector(`g[id="${id}"] > image`)?.getAttribute('mask')).toBe(`url(#${id}-a)`);
  });
});

describe('décorations d’un document (HTML)', () => {
  it('un élément par décoration, posé sur la colonne comme à l’écran', () => {
    const html = decorationsHtml(
      [
        deco('s', 'sticker', 'star', 'accent', 250, 1200, 110),
        deco('i', 'image', 'photo.png', 'accent', 900, 40, 220, -12),
      ],
      { images: new Map([['photo.png', PHOTO]]) },
    );
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const [sticker, image] = [...doc.querySelectorAll('.decor-layer > svg.decor')];
    // Dix unités de page par `cqw` : la place suit la largeur de la colonne.
    expect(sticker.getAttribute('style')).toBe(
      'left:25cqw;top:120cqw;width:11cqw;transform:translate(-50%,-50%) rotate(0deg)',
    );
    expect(sticker.getAttribute('viewBox')).toBe('0 0 100 100');
    expect(image.getAttribute('style')).toBe(
      'left:90cqw;top:4cqw;width:22cqw;transform:translate(-50%,-50%) rotate(-12deg)',
    );
    expect(image.getAttribute('viewBox')).toBe('0 0 80 40');
    expect(count(html, PHOTO.href)).toBe(1);
    expect(html).not.toMatch(/var\(|currentColor|color-mix/);
  });

  it('rien à dessiner : rien d’écrit', () => {
    expect(decorationsHtml([])).toBe('');
    expect(decorationsHtml([deco('i', 'image', 'perdue.png', 'accent', 1, 1, 100)])).toBe('');
  });
});
