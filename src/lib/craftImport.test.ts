// @vitest-environment node
// Import Craft du moteur démo (#300) : même export fictif que `crates/inkoi-core/src/craft/tests.rs`.
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { craftHighlights, readNotionExport, zipMarkdown } from './notionImport';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const ATLAS = [
  '# Projet Atlas',
  '',
  'Voir [Lancement](Atlas/Lancement.md) puis [Budget](Atlas/Budget.md).',
  '',
  '![Schéma](Atlas.assets/sch%C3%A9ma.png)',
  '',
  'Un point ==important== et `a == b` reste du code.',
  '',
  '<callout>Attention aux délais</callout>',
  '',
  'Document [ailleurs](craftdocs://open?blockId=abc).',
].join('\n');

const exportZip = () =>
  zipSync({
    'Mon espace/Projets/Atlas.md': strToU8(ATLAS),
    'Mon espace/Projets/Atlas/Budget.md': strToU8('# Budget\n\n- [ ] Devis\n'),
    'Mon espace/Projets/Atlas/Lancement.md': strToU8(
      '# Lancement\n\nRetour vers [Atlas](../Atlas.md).\n',
    ),
    'Mon espace/Projets/Atlas.assets/schéma.png': PNG,
    'Mon espace/Projets/Atlas.assets/devis.pdf': strToU8('%PDF-1.4'),
    'Mon espace/Notes rapides.md': strToU8('Une note sans titre.\n'),
  });

type Json = Record<string, unknown>;
const find = (node: Json, type: string): Json[] => [
  ...(node.type === type ? [node] : []),
  ...((node.content as Json[] | undefined) ?? []).flatMap((c) => find(c, type)),
];

describe('import Craft (moteur démo)', () => {
  it('surlignage hors du code', () => {
    expect(craftHighlights('a ==b== c')).toBe('a <mark>b</mark> c');
    // `::texte::` (Craft), comme `inkoi_core::craft::highlights`.
    expect(craftHighlights('::👇 Craft:: has')).toBe('<mark>👇 Craft</mark> has');
    expect(craftHighlights('std::vector et a::b')).toBe('std::vector et a::b');
    expect(craftHighlights('Note :: rien :: ici')).toBe('Note :: rien :: ici');
    expect(craftHighlights('`x ==y==` ==z==')).toBe('`x ==y==` <mark>z</mark>');
    expect(craftHighlights('```\n==non==\n```\n==oui==')).toBe(
      '```\n==non==\n```\n<mark>oui</mark>',
    );
  });

  it('dossiers, sous-pages, fichiers, surlignage, encadré, rapport', () => {
    const { pages, attachments, report } = readNotionExport(exportZip(), new Set(), 'craft');
    const byTitle = (title: string) => pages.find((p) => p.title === title)!;
    const atlas = byTitle('Projet Atlas');
    expect(byTitle('Mon espace').kind).toBe('folder');
    expect(atlas.parentId).toBe(byTitle('Projets').id);
    expect(byTitle('Lancement').parentId).toBe(atlas.id);
    expect(byTitle('Notes rapides').parentId).toBe(byTitle('Mon espace').id);

    const content = atlas.content as Json;
    // L'image est une pièce jointe citée par son nœud (ADR 0020), jamais une `data:` du contenu.
    const image = find(content, 'image')[0].attrs as { attachment?: string; src?: string };
    expect(image.attachment).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(image.src).toBeUndefined();
    expect(JSON.stringify(content)).not.toContain('data:image');
    const names = attachments.map((a) => a.name).sort();
    expect(names).toHaveLength(2);
    expect(names).toContain('devis.pdf');
    expect(attachments.map((a) => a.id)).toContain(image.attachment);
    expect(JSON.stringify(content)).toContain('"highlight"');
    expect(JSON.stringify(content)).not.toContain('==important==');
    expect(JSON.stringify(find(content, 'callout'))).toContain('Attention aux délais');
    expect(report.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['unresolvedLink', 'orphanFile']),
    );
  });

  it('identifiants stables : un second import ne duplique rien', () => {
    const first = readNotionExport(exportZip(), new Set(), 'craft');
    const again = readNotionExport(exportZip(), new Set(first.pages.map((p) => p.id)), 'craft');
    expect(again.pages).toEqual([]);
  });

  it('document Markdown seul, et refus de ce qui n’est pas un export', () => {
    const single = readNotionExport(
      zipMarkdown('C:\\Exports\\Idées.md', strToU8('# Idées\n')),
      new Set(),
      'craft',
    );
    expect(single.pages.map((p) => p.title)).toEqual(['Idées']);
    expect(() => readNotionExport(strToU8('pas un zip'), new Set(), 'craft')).toThrowError(
      expect.objectContaining({ code: 'notACraftExport' }) as Error,
    );
    expect(() =>
      readNotionExport(zipSync({ 'Base.csv': strToU8('Nom\nA\n') }), new Set(), 'craft'),
    ).toThrowError(expect.objectContaining({ code: 'notACraftExport' }) as Error);
  });
});
