// Ce que le CSS du tableau blanc décide et que jsdom ne met pas en page (lot W1.3) : qui prend le
// pointeur sur le cadre d'un objet, et des barres qui défilent sur une ligne. L'essai lit la
// règle qui l'emporte ; les mesures se font dans un navigateur.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cascade, parseRules } from '@/test/cssCascade';

const read = (file: string) => readFileSync(path.resolve(__dirname, '..', file), 'utf8');
// Le cadre d'un objet reprend celui du lasso des carnets : les deux feuilles, dans cet ordre.
const CSS = read('ink/notebook.css') + read('whiteboard/whiteboard.css');
const COARSE = ['(pointer: coarse)'];

function value(html: string, selector: string, property: string, touch = false) {
  document.body.innerHTML = html;
  return cascade(parseRules(CSS, touch ? COARSE : []), document.querySelector(selector)!, property);
}
const px = (text: string | undefined) => Number.parseFloat(text ?? '');

const BOX = `<div class="lasso-box wb-object-box">
  <span class="lasso-handle lasso-rotate"></span>
  <span class="lasso-handle wb-handle n"></span>
</div>`;
const FRAME = `<div class="lasso-box wb-object-box hollow">
  <span class="wb-edge top"></span>
  <span class="wb-edge title"></span>
  <span class="lasso-handle wb-handle se"></span>
</div>`;

describe('cadre d’un objet', () => {
  it('la poignée de rotation passe avant celle du haut, et sa pastille est hors de sa zone', () => {
    const rotate = Number(value(BOX, '.lasso-rotate', 'z-index'));
    const handle = Number(value(BOX, '.wb-handle', 'z-index'));
    expect(rotate).toBeGreaterThan(handle);
    // Pastille de la rotation : de `top` à `top + 18`. Zone de toucher de la poignée du haut :
    // à partir de `top - 15` (son pseudo-élément). Elles ne se recouvrent pas.
    const pastille =
      px(value(BOX, '.lasso-rotate', 'top')) + px(value(BOX, '.lasso-rotate', 'height'));
    const zone = px(value(BOX, '.wb-handle.n', 'top')) - 15;
    expect(pastille).toBeLessThanOrEqual(zone);
  });

  it('cadre choisi : l’intérieur laisse passer le pointeur, bords, titre et poignées le prennent', () => {
    expect(value(FRAME, '.wb-object-box', 'pointer-events')).toBe('none');
    expect(value(FRAME, '.wb-edge.top', 'pointer-events')).toBe('auto');
    expect(value(FRAME, '.wb-edge.title', 'pointer-events')).toBe('auto');
    expect(value(FRAME, '.wb-handle', 'pointer-events')).toBe('auto');
    // Un autre objet garde tout son cadre : on le tire par l'intérieur.
    expect(value(BOX, '.wb-object-box', 'pointer-events')).toBeFalsy();
    // Au doigt, les bords sont plus larges.
    expect(px(value(FRAME, '.wb-edge.top', 'height', true))).toBeGreaterThan(
      px(value(FRAME, '.wb-edge.top', 'height')),
    );
  });

  it('le titre d’un cadre est posé au-dessus de son trait, pas dessus', () => {
    const html = '<div class="wb-object frame"><span class="wb-frame-title">Plan</span></div>';
    expect(value(html, '.wb-frame-title', 'bottom')).toBe('calc(100% + 4px)');
  });
});

describe('barres posées sur le canevas', () => {
  it.each([
    ['la barre de la sélection', '<div class="wb-bar"></div>', '.wb-bar'],
    ['la palette', '<div class="wb-palette"></div>', '.wb-palette'],
  ])('%s défile sur une ligne au lieu de se replier', (_name, html, selector) => {
    expect(value(html, selector, 'overflow-x')).toBe('auto');
    expect(value(html, selector, 'flex-wrap') || 'nowrap').toBe('nowrap');
    expect(value(html, selector, 'overflow-x', true)).toBe('auto');
    expect(value(html, selector, 'flex-wrap', true) || 'nowrap').toBe('nowrap');
  });
});

describe('commandes du bas du canevas', () => {
  const STAGE = (layout: string) =>
    `<div class="wb-stage" data-controls="${layout}"><div class="wb-palette"></div><div class="wb-corner"></div><div class="wb-minimap"></div></div>`;
  it('la palette passe à gauche et le zoom au-dessus d’elle selon la place mesurée', () => {
    expect(value(STAGE('centre'), '.wb-palette', 'transform')).toBe('translateX(-50%)');
    for (const layout of ['left', 'stacked']) {
      expect(value(STAGE(layout), '.wb-palette', 'left')).toBe('16px');
      expect(value(STAGE(layout), '.wb-palette', 'transform')).toBe('none');
    }
    expect(value(STAGE('left'), '.wb-corner', 'bottom')).toBe('16px');
    expect(value(STAGE('stacked'), '.wb-corner', 'bottom')).toBe(
      'calc(16px + var(--wb-control) + 16px)',
    );
    // Au doigt aussi : aucune règle de seuil ne la déplace plus.
    expect(value(STAGE('centre'), '.wb-palette', 'transform', true)).toBe('translateX(-50%)');
  });

  it('aucun seuil de largeur écrit dans la feuille', () => {
    expect(read('whiteboard/whiteboard.css')).not.toMatch(/@container\s+wb/);
  });
});

describe('barre de la sélection', () => {
  it('l’icône d’un choix segmenté est centrée dans son bouton, à la souris et au doigt', () => {
    const html =
      '<div class="wb-bar"><div class="segmented"><button><svg></svg></button></div></div>';
    for (const touch of [false, true]) {
      expect(value(html, 'button', 'justify-content', touch)).toBe('center');
      expect(value(html, 'button', 'padding', touch)).toBe('0');
    }
  });
});

// En-tête de la page posé sur le canevas (ADR 0023 § 7, amendement du 29 décembre 2026, #704).
// Ce que la feuille décide : la page sans gouttière ni défilement, qui prend le pointeur, le fondu,
// le voile qui tient le texte lisible, le contraste élevé. Les mesures se font dans un navigateur.
describe('en-tête posé sur le canevas', () => {
  const SHEET = read('../styles/shell.css') + read('whiteboard/whiteboard.css');
  const NARROW = ['(max-width: 720px)'];
  const page = (shell = '', root = '') => `<div ${root}>
    <div class="page-scroll page-look page-canvas" data-look-kind="whiteboard">
      <article class="page page-whiteboard wide on-canvas">
        <div class="wb-shell full" ${shell}>
          <div class="wb-head">
            <header class="page-header on-canvas">
              <nav class="breadcrumb"><button class="crumb"></button></nav>
              <div class="page-header-top">
                <div class="head-title">
                  <button class="page-icon"></button>
                  <div class="page-title-box">
                    <div class="page-title page-title-replica"></div>
                    <textarea class="page-title"></textarea>
                  </div>
                </div>
                <div class="spacer"></div>
                <button class="icon-btn head-menu"></button>
              </div>
            </header>
            <nav class="book-nav"></nav>
          </div>
          <div class="page-notice"></div>
          <div class="wb-stage">
            <div class="wb-canvas"></div>
            <div class="wb-empty"></div>
            <div class="wb-minimap"></div>
          </div>
        </div>
      </article>
    </div>
  </div>`;
  const at = (html: string, selector: string, property: string, media: string[] = []) => {
    document.body.innerHTML = html;
    return cascade(parseRules(SHEET, media), document.querySelector(selector)!, property);
  };
  const PIECES = ['.breadcrumb', '.head-title', '.head-menu', '.book-nav'];

  it('la page n’a plus de gouttière ni de défilement, le canevas va d’un bord à l’autre', () => {
    expect(at(page(), '.page-scroll', 'padding')).toBe('0');
    expect(at(page(), '.page-scroll', 'overflow')).toBe('hidden');
    expect(at(page(), 'article', 'height')).toBe('100%');
    expect(at(page(), '.wb-shell', 'position')).toBe('absolute');
    expect(at(page(), '.wb-shell', 'inset')).toBe('0');
    // Fenêtre basse : pas de hauteur minimale qui ferait défiler la page.
    expect(at(page(), '.wb-shell', 'min-height')).toBe('0');
    // Ni cadre ni coin propre : ceux de la surface arrondie (`.main`).
    expect(at(page(), '.wb-canvas', 'border')).toBe('none');
    expect(at(page(), '.wb-canvas', 'border-radius')).toBe(
      'calc(var(--radius) * 1.5 - var(--border-width))',
    );
    // Le fond reste celui de la page : la coque garde sa teinte.
    expect(at(page(), '.wb-canvas', 'background')).toBe('var(--look-bg-now, var(--bg))');
  });

  it('hors de la page (banc de mesure, version plus récente), la vue garde son cadre', () => {
    const plain =
      '<div class="wb-shell"><div class="wb-stage"><div class="wb-canvas"></div></div></div>';
    expect(at(plain, '.wb-shell', 'min-height')).toBe('420px');
    expect(at(plain, '.wb-shell', 'position')).toBeFalsy();
    expect(at(plain, '.wb-canvas', 'border')).toBe('var(--border-line)');
    expect(at(plain, '.wb-canvas', 'border-radius')).toBe('var(--radius)');
  });

  it('sa bande ne retient pas le pointeur : seules ses pièces le prennent', () => {
    expect(at(page(), '.wb-head', 'pointer-events')).toBe('none');
    expect(at(page(), '.wb-head', 'position')).toBe('absolute');
    for (const piece of PIECES) expect(at(page(), piece, 'pointer-events'), piece).toBe('auto');
    // Le vide entre le titre et le menu, et l'en-tête lui-même : au canevas.
    expect(at(page(), '.spacer', 'pointer-events')).toBeFalsy();
    expect(at(page(), '.page-header', 'pointer-events')).toBeFalsy();
    expect(at(page(), '.page-header-top', 'pointer-events')).toBeFalsy();
    // Aucun fond de zone, aucun trait.
    for (const zone of ['.wb-head', '.page-header', '.page-header-top']) {
      expect(at(page(), zone, 'background'), zone).toBeFalsy();
      expect(at(page(), zone, 'border'), zone).toBeFalsy();
    }
    // Un doigt posé sur une pièce ne fait rien défiler : le pincement reste au canevas.
    expect(at(page(), '.wb-head', 'touch-action')).toBe('none');
  });

  it.each(['data-gesture', 'data-under'])(
    '%s : il s’efface et ne prend plus le pointeur, sans quitter l’ordre de tabulation',
    (attribute) => {
      const html = page(attribute);
      expect(at(html, '.wb-head', 'opacity')).toBe('0');
      for (const piece of PIECES) expect(at(html, piece, 'pointer-events'), piece).toBe('none');
      // Effacé par l'opacité seule : ni `display`, ni `visibility`, qui le sortiraient de Tab.
      for (const selector of ['.wb-head', ...PIECES]) {
        expect(at(html, selector, 'display') ?? '').not.toBe('none');
        expect(at(html, selector, 'visibility') ?? '').not.toBe('hidden');
      }
      // Le focus du clavier y entre : il revient, et reprend le pointeur.
      document.querySelector<HTMLElement>('textarea')!.focus();
      const rules = parseRules(SHEET);
      expect(cascade(rules, document.querySelector('.wb-head')!, 'opacity')).toBeFalsy();
      expect(cascade(rules, document.querySelector('.head-menu')!, 'pointer-events')).toBe('auto');
    },
  );

  it('le fondu suit la vitesse du thème, que « réduire les animations » coupe', () => {
    expect(at(page(), '.wb-head', 'transition')).toBe('opacity var(--motion-duration) var(--ease)');
    // Coupé pour tout élément, par le réglage du système et par celui du thème (base.css).
    const base = read('../styles/base.css').replace(/\s+/g, ' ');
    expect(base).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[^}]*\{[^}]*transition: none !important/,
    );
    expect(base).toMatch(/\[data-motion='off'\] \*::after \{[^}]*transition: none !important/);
  });

  it('titre sur une ligne, fini par des points de suspension ; entier dans son champ', () => {
    // `pre`, pas `nowrap` : la réplique garde les espaces que le champ garde, donc sa largeur.
    // Repliés, un espace en fin de titre la laissait plus étroite, et le champ défilait.
    expect(at(page(), '.page-title-replica', 'white-space')).toBe('pre');
    expect(at(page(), '.page-title-replica', 'text-overflow')).toBe('ellipsis');
    expect(at(page(), '.page-title-replica', 'overflow')).toBe('hidden');
    expect(at(page(), '.page-title-replica', 'visibility')).toBe('visible');
    // La pièce rétrécit avec la place : le titre ne pousse jamais le menu hors de l'écran.
    expect(at(page(), '.head-title', 'min-width')).toBe('0');
    expect(at(page(), '.page-title-box', 'min-width')).toBe('0');
    expect(at(page(), '.head-menu', 'flex')).toBe('none');
    // Au repos c'est la réplique que l'on lit, le champ garde le curseur.
    expect(at(page(), 'textarea', 'color')).toBe('transparent');
    expect(at(page(), 'textarea', 'white-space')).toBe('pre');
    // La largeur de la pièce est celle du texte, pas celle d'un champ ; une lettre garde la
    // largeur d'une commande (44 px au doigt, par le jeton), assez pour y poser le doigt.
    expect(at(page(), '.page-title-replica', 'min-width')).toBe('var(--control-h)');
    expect(at(page(), 'textarea', 'width')).toBe('0');
    expect(at(page(), 'textarea', 'min-width')).toBe('100%');
    // En cours d'écriture : le champ se montre, la réplique se cache.
    document.querySelector<HTMLElement>('textarea')!.focus();
    const rules = parseRules(SHEET);
    expect(cascade(rules, document.querySelector('textarea')!, 'color')).toBe('inherit');
    expect(cascade(rules, document.querySelector('.page-title-replica')!, 'visibility')).toBe(
      'hidden',
    );
    // À 390 px aussi, un cran plus petit.
    expect(at(page(), '.page-title-replica', 'font-size')).toBe('1.5rem');
    expect(at(page(), '.page-title-replica', 'font-size', NARROW)).toBe('1.25rem');
    expect(at(page(), '.page-title-replica', 'text-overflow', NARROW)).toBe('ellipsis');
  });

  it('titre vide : le texte d’attente, à sa place, en plus pâle', () => {
    const html = page().replace('page-title-replica"', 'page-title-replica" data-empty=""');
    // Pas `--text-faint` : sur le voile, il ne tiendrait pas le seuil (« lisibilité sur le voile »).
    expect(at(html, '.page-title-replica', 'color')).toBe('var(--text-muted)');
    expect(SHEET.replace(/\s+/g, ' ')).toContain(
      '.wb-head .page-title-box:focus-within textarea.page-title::placeholder { color: var(--text-muted); }',
    );
    expect(at(html, '.page-title-replica', 'visibility')).toBe('visible');
  });

  it('icône et champ du titre à la hauteur d’une commande (44 px au doigt, par le jeton)', () => {
    expect(at(page(), '.page-icon', 'height')).toBe('var(--control-h)');
    expect(at(page(), '.page-icon', 'width')).toBe('var(--control-h)');
    expect(at(page(), 'textarea', 'height')).toBe('var(--control-h)');
    expect(at(page(), '.page-title-replica', 'line-height')).toBe('var(--control-h)');
  });

  it('contraste élevé : un fond plein et un trait, plus de voile', () => {
    for (const root of [
      "data-palette='contraste-clair'",
      "data-palette='contraste-sombre'",
      "data-forced='on'",
    ])
      for (const piece of ['.breadcrumb', '.head-title', '.head-menu']) {
        expect(at(page('', root), piece, 'background'), `${root} ${piece}`).toBe('var(--bg)');
        expect(at(page('', root), piece, 'border'), `${root} ${piece}`).toBe('var(--border-line)');
      }
    expect(at(page(), '.head-title', 'background')).toBe('var(--head-veil)');
    expect(at(page(), '.head-title', 'border')).toBeFalsy();
  });

  it('avis, état vide et mini-carte se posent sous lui', () => {
    expect(at(page(), '.page-notice', 'position')).toBe('absolute');
    expect(at(page(), '.page-notice', 'top')).toBe('calc(var(--wb-head) + var(--space) * 0.5)');
    expect(Number(at(page(), '.page-notice', 'z-index'))).toBeLessThan(
      Number(at(page(), '.wb-head', 'z-index')),
    );
    expect(at(page(), '.wb-empty', 'padding-top')).toBe('var(--wb-top)');
    expect(at(page(), '.wb-minimap', 'max-height')).toBe(
      'calc(100% - var(--wb-top) - var(--wb-minimap-bottom) - var(--space))',
    );
    // Sans en-tête, la hauteur gardée libre est nulle.
    expect(at(page(), '.wb-shell', '--wb-head')).toBe('0px');
    expect(at(page(), '.wb-shell', '--wb-top')).toBe('var(--wb-head)');
  });

  describe('lisibilité sur le voile', () => {
    const themes = read('../styles/themes.css');
    const tokens = (id: string) => {
      const block = new RegExp(`\\[data-palette='${id}'\\] \\{([^}]*)\\}`).exec(themes)?.[1] ?? '';
      return Object.fromEntries(
        [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]),
      );
    };
    const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((value) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: number[], b: number[]) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    /** `color-mix(in srgb, fond n %, transparent)` posé sur ce qui passe dessous. */
    const veiled = (bg: number[], under: number[], share: number) =>
      bg.map((value, i) => value * share + under[i] * (1 - share));
    const ids = [...themes.matchAll(/\[data-palette='([\w-]+)'\] \{/g)].map((m) => m[1]);

    it('le voile est fait du fond de la page, et d’aucune couleur à lui', () => {
      expect(at(page(), '.page-header', '--head-veil')).toMatch(
        /^color-mix\(in srgb, var\(--look-bg-now, var\(--bg\)\) \d+%, transparent\)$/,
      );
      // Titre et fil d'Ariane au texte du thème : le gris du fil ne tiendrait pas 4,5.
      expect(at(page(), '.crumb', 'color')).toBe('var(--text)');
      expect(at(page(), '.page-title-replica', 'color')).toBeFalsy();
    });

    it('titre et fil d’Ariane restent lisibles quoi qui passe dessous, dans chaque palette', () => {
      const share =
        Number(/(\d+)%, transparent/.exec(at(page(), '.page-header', '--head-veil') ?? '')![1]) /
        100;
      expect(ids.length).toBeGreaterThan(10);
      for (const id of ids) {
        const palette = tokens(id);
        const bg = channels(palette.bg);
        // Le pire que l'on puisse glisser dessous : du noir, ou du blanc.
        for (const under of [
          [0, 0, 0],
          [255, 255, 255],
        ]) {
          const surface = veiled(bg, under, share);
          // Texte : 4,5 (WCAG AA). Icône du menu : 3.
          expect(contrast(channels(palette.text), surface), `${id} texte`).toBeGreaterThanOrEqual(
            4.5,
          );
          expect(
            contrast(channels(palette['text-muted']), surface),
            `${id} icône`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    });

    it('le texte d’attente d’un titre vide aussi, à la taille d’un titre', () => {
      const share =
        Number(/(\d+)%, transparent/.exec(at(page(), '.page-header', '--head-veil') ?? '')![1]) /
        100;
      const empty = page().replace('page-title-replica"', 'page-title-replica" data-empty=""');
      const token = /^var\(--([\w-]+)\)$/.exec(at(empty, '.page-title-replica', 'color') ?? '')![1];
      // Un grand texte (WCAG : 24 px, ou 18,66 px en gras) : le seuil est de 3 pour 1.
      expect(at(empty, '.page-title-replica', 'font-size')).toBe('1.5rem');
      let lowest = Infinity;
      for (const id of ids) {
        const palette = tokens(id);
        for (const under of [
          [0, 0, 0],
          [255, 255, 255],
        ]) {
          const seen = contrast(
            channels(palette[token]),
            veiled(channels(palette.bg), under, share),
          );
          expect(seen, `${id} texte d’attente`).toBeGreaterThanOrEqual(3);
          lowest = Math.min(lowest, seen);
        }
      }
      // Avec de la marge : le plus pâle des gris du thème s'arrêterait à 3,4.
      expect(lowest).toBeGreaterThanOrEqual(3.8);
    });
  });
});
