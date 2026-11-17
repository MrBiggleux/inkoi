import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EmptyState, Illustration, type IllustrationKind } from './Illustration';

const KINDS: IllustrationKind[] = [
  'start',
  'folder',
  'tasks',
  'trash',
  'search',
  'notifications',
  'portfolio',
  'outline',
  'links',
  'board',
];

describe('illustrations des états vides (#83)', () => {
  it('dessine chaque type, décoratif, aux couleurs du thème', () => {
    for (const kind of KINDS) {
      const host = document.createElement('div');
      host.innerHTML = renderToStaticMarkup(<Illustration kind={kind} />);
      const svg = host.querySelector('svg')!;
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('stroke')).toBe('currentColor');
      // Un élément animé par dessin, et aucune couleur littérale.
      expect(svg.querySelector('.ill-float'), kind).not.toBeNull();
      expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
    }
  });

  it('affiche le texte et les actions de l’état vide', () => {
    const html = renderToStaticMarkup(
      <EmptyState kind="trash" title="Vide" hint="Rien ici">
        <button type="button">Agir</button>
      </EmptyState>,
    );
    expect(html).toContain('Vide');
    expect(html).toContain('Rien ici');
    expect(html).toContain('<button type="button">Agir</button>');
  });
});
