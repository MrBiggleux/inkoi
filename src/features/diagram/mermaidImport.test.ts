import { describe, expect, it } from 'vitest';
import { mermaidToDiagram, parseMermaid } from './mermaidImport';

const sample = `flowchart LR
  idee[Idée] --> choix{Gardée ?}
  choix -->|oui| projet[Projet]
  choix -->|non| archive[(Archive)]`;

describe('lecture Mermaid', () => {
  it('formes, textes, liens étiquetés', () => {
    const p = parseMermaid(sample)!;
    expect(p.direction).toBe('LR');
    expect([...p.nodes]).toEqual([
      ['idee', { text: 'Idée', shape: 'rectangle' }],
      ['choix', { text: 'Gardée ?', shape: 'diamond' }],
      ['projet', { text: 'Projet', shape: 'rectangle' }],
      ['archive', { text: 'Archive', shape: 'cylinder' }],
    ]);
    expect(p.edges.map((e) => [e.source, e.target, e.label ?? ''])).toEqual([
      ['idee', 'choix', ''],
      ['choix', 'projet', 'oui'],
      ['choix', 'archive', 'non'],
    ]);
  });

  it('chaînes, groupes, liens sans flèche, pointillés et texte au milieu du lien', () => {
    const p = parseMermaid(`graph TD
      A-->B-->C
      A & B --- D
      C -.-> E((Fin))
      D -- vers --> E
      %% commentaire
      style A fill:#f9f`)!;
    expect(p.direction).toBe('TB');
    const edges = p.edges.map(
      (e) =>
        `${e.source}${e.arrow ? '>' : '-'}${e.target}${e.dashed ? '~' : ''}${e.label ? `:${e.label}` : ''}`,
    );
    expect(edges).toEqual(['A>B', 'B>C', 'A-D', 'B-D', 'C>E~', 'D>E:vers']);
    expect(p.nodes.get('E')).toEqual({ text: 'Fin', shape: 'circle' });
  });

  it('formes arrondies, terminateur, hexagone, parallélogramme, texte entre guillemets', () => {
    const p = parseMermaid(`flowchart TB
      a(Arrondi) --> b([Début]) --> c{{Préparer}} --> d[/Saisir/] --> e["Texte <br> sur deux lignes"]`)!;
    expect([...p.nodes.values()].map((n) => n.shape)).toEqual([
      'rounded',
      'flowTerminator',
      'hexagon',
      'parallelogram',
      'rectangle',
    ]);
    expect(p.nodes.get('e')!.text).toBe('Texte \n sur deux lignes');
  });

  it('refuse les autres types de diagrammes', () => {
    expect(parseMermaid('sequenceDiagram\n  A->>B: salut')).toBeNull();
    expect(mermaidToDiagram('gantt\n  title X')).toBeNull();
    expect(mermaidToDiagram('flowchart LR')).toBeNull();
  });
});

describe('conversion', () => {
  it('par couches dans le sens de lecture, sans chevauchement', () => {
    const d = mermaidToDiagram(sample)!;
    const at = (id: string) => d.nodes.find((n) => n.id === id)!;
    expect(d.mode).toBe('flow');
    expect(at('idee').x).toBeLessThan(at('choix').x);
    expect(at('choix').x).toBeLessThan(at('projet').x);
    // Même couche : centrés sur le même axe.
    const centre = (id: string) => at(id).x + at(id).width / 2;
    expect(centre('projet')).toBe(centre('archive'));
    expect(at('projet').y + at('projet').height).toBeLessThanOrEqual(at('archive').y);
    expect(d.edges.find((e) => e.label === 'oui')).toMatchObject({
      source: 'choix',
      target: 'projet',
      sourceSide: 'right',
      targetSide: 'left',
      path: 'step',
    });
  });

  it('de haut en bas, une boucle ne fait pas tourner la mise en page', () => {
    const d = mermaidToDiagram('graph TD\n A --> B\n B --> C\n C --> A')!;
    const y = (id: string) => d.nodes.find((n) => n.id === id)!.y;
    expect(y('A')).toBeLessThan(y('B'));
    expect(y('B')).toBeLessThan(y('C'));
    expect(d.edges.find((e) => e.source === 'C')).toMatchObject({
      sourceSide: 'right',
      targetSide: 'right',
    });
  });
});
