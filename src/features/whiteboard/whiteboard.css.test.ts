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
