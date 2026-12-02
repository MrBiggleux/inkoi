// Arbre des pages pendant un glisser-déposer : seule la cible de dépôt est marquée. Le survol d'une
// ligne (fond, actions) ne marque rien le temps du glisser, et aucun fondu ne laisse traîner le
// fond des lignes quittées : sous WebKit, une ligne quittée pendant que le bouton reste enfoncé
// peut garder `:hover` (constaté dans l'application le 2 décembre 2026).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cascade, parseRules } from '@/test/cssCascade';

const SHELL = readFileSync(path.resolve(__dirname, '../styles/shell.css'), 'utf8');
/** Souris ou pavé tactile : le pointeur survole. */
const RULES = parseRules(SHELL, ['(hover: hover)']);
/** Au doigt : pas de survol (`hover: none`). */
const TOUCH = parseRules(SHELL, ['(hover: none)', '(pointer: coarse)']);

/** Une ligne de l'arbre, survolée ou non, pendant un glisser ou non. */
function row({ dragging = false, hover = true, classes = '' } = {}) {
  document.body.innerHTML = `<div class="tree-scroll${dragging ? ' dragging' : ''}"><div class="tree">
    <div class="tree-row ${classes}" ${hover ? 'data-test-hover' : ''}>
      <span class="tree-title">Page</span><span class="tree-count">3</span>
      <span class="tree-actions"></span>
    </div></div></div>`;
  return document.querySelector('.tree-row')!;
}

describe('survol de l’arbre pendant un glisser', () => {
  it('hors d’un glisser, le survol surligne la ligne et montre ses actions', () => {
    const el = row();
    expect(cascade(RULES, el, 'background')).toBe('var(--bg-hover)');
    expect(cascade(RULES, el.querySelector('.tree-actions')!, 'display')).toBe('flex');
  });

  it('pendant un glisser, une ligne survolée n’est pas marquée', () => {
    const el = row({ dragging: true });
    expect(cascade(RULES, el, 'background')).toBe('transparent');
    expect(cascade(RULES, el.querySelector('.tree-actions')!, 'display')).toBe('none');
    expect(cascade(RULES, el.querySelector('.tree-count')!, 'display')).toBe('inline');
    // Aucun fondu : une ligne quittée perd sa marque tout de suite.
    expect(cascade(RULES, row({ dragging: true, hover: false }), 'transition')).toBe('none');
  });

  it('la cible, la page ouverte et la sélection gardent leur marque', () => {
    expect(cascade(RULES, row({ dragging: true, classes: 'drop-inside' }), 'background')).toBe(
      'var(--accent-soft)',
    );
    expect(cascade(RULES, row({ dragging: true, classes: 'active' }), 'background')).toBe(
      'var(--accent-soft)',
    );
    expect(cascade(RULES, row({ dragging: true, classes: 'selected' }), 'background')).toBe(
      'var(--accent-soft)',
    );
  });

  it('au doigt, la ligne touchée garde ses actions pendant le glisser, son contenu ne bouge pas', () => {
    const el = row({ dragging: true });
    expect(cascade(TOUCH, el.querySelector('.tree-actions')!, 'display')).toBe('flex');
    expect(cascade(TOUCH, el.querySelector('.tree-count')!, 'display')).toBe(
      cascade(TOUCH, row({ dragging: false }).querySelector('.tree-count')!, 'display'),
    );
  });
});
