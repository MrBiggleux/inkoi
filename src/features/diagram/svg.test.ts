import { describe, expect, it } from 'vitest';
import { DIAGRAM_PRINT } from '@/features/theme/contentColors';
import { addChild, startMindmap, toggleFold } from './mindmap';
import type { DiagramContent } from './model';
import { emptyDiagram } from './ops';
import { leaveRequestFlow } from './samples';
import { exportFormatsFor } from '@/features/export';
import { pageToHtml } from '@/features/export/html';
import type { Page } from '@/lib/types';
import { diagramSvg, edgePath, pageDiagramSvg, wrapText } from './svg';

describe('diagramme en SVG', () => {
  it('un diagramme vide ne donne rien', () => {
    expect(diagramSvg(emptyDiagram())).toBeNull();
  });

  it('rend formes, textes, connecteurs et flèches, sans script ni ressource extérieure', () => {
    const out = diagramSvg(leaveRequestFlow(), 'print')!;
    expect(out.width).toBeGreaterThan(100);
    expect(out.svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(out.svg).not.toMatch(/<script|href=|url\(|var\(/);
    // Couleurs fixes d'impression.
    expect(out.svg).toContain(DIAGRAM_PRINT.text);
    // Un texte de chaque forme et une pointe de flèche par connecteur fléché.
    const d = leaveRequestFlow();
    for (const n of d.nodes.filter((n) => n.text))
      expect(out.svg).toContain(n.text.split('\n')[0].split(' ')[0]);
    expect((out.svg.match(/Z" fill=/g) ?? []).length).toBeGreaterThan(0);
  });

  it('échappe le texte', () => {
    const d: DiagramContent = {
      ...emptyDiagram(),
      nodes: [
        { id: 'a', shape: 'rectangle', x: 0, y: 0, width: 160, height: 60, text: '<b>"A" & B</b>' },
      ],
    };
    const out = diagramSvg(d)!;
    expect(out.svg).not.toContain('<b>');
    expect(out.svg).toContain('&#60;b&#62;');
  });

  it('peinture du thème : variables CSS', () => {
    expect(diagramSvg(leaveRequestFlow(), 'theme')!.svg).toContain('var(--text)');
  });

  it('une carte mentale cache les branches repliées', () => {
    let [d, root] = startMindmap(emptyDiagram(), 'Centre', 0, 0);
    let a: string;
    [d, a] = addChild(d, root, 'Branche');
    [d] = addChild(d, a, 'Cachée');
    expect(diagramSvg(d)!.svg).toContain('Cachée');
    expect(diagramSvg(toggleFold(d, a))!.svg).not.toContain('Cachée');
  });
});

describe('aides', () => {
  it('coupe le texte à la largeur', () => {
    expect(wrapText('un deux trois quatre', 60, 14)).toEqual(['un deux', 'trois', 'quatre']);
    expect(wrapText('ligne\nautre', 200, 14)).toEqual(['ligne', 'autre']);
  });

  it('tracés droit, à angles droits et courbe entre deux côtés', () => {
    const a = { id: 'a', shape: 'rectangle', x: 0, y: 0, width: 100, height: 40, text: '' };
    const b = { id: 'b', shape: 'rectangle', x: 300, y: 200, width: 100, height: 40, text: '' };
    const base = {
      id: 'e',
      source: 'a',
      target: 'b',
      sourceSide: 'right',
      targetSide: 'left',
    } as const;
    expect(edgePath({ ...base, path: 'straight' }, a, b).d).toBe('M100,20 L300,220');
    expect(edgePath(base, a, b).d).toBe('M100,20 L120,20 L200,20 L200,220 L280,220 L300,220');
    expect(edgePath({ ...base, path: 'curve' }, a, b).d.startsWith('M100,20 C')).toBe(true);
  });
});

describe('export d’une page Diagramme (#124)', () => {
  it('SVG, PNG et PDF proposés', () => {
    expect(exportFormatsFor('diagram')).toEqual(['svg', 'png', 'pdf']);
  });

  it('une page vide ou illisible donne une image blanche, pas une erreur', () => {
    expect(pageDiagramSvg(null).width).toBe(200);
    expect(pageDiagramSvg({ schema: 99 }).svg).toMatch(/^<svg/);
    expect(pageDiagramSvg(leaveRequestFlow()).svg).toContain('<path');
  });

  it('impression : le diagramme en image dans une page HTML', () => {
    const page = {
      id: 'd',
      kind: 'diagram',
      title: 'Flux',
      content: leaveRequestFlow(),
    } as unknown as Page;
    expect(pageToHtml(page)).toContain('src="data:image/svg+xml;base64,');
  });
});
