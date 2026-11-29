// Réimport depuis Craft dans le moteur de démonstration : mêmes règles que le cœur
// (`crates/inkoi-core/src/craft/tests/reimport.rs`), sur un petit export.
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { NotionReport } from '../notionImport';
import { createDemoBackend } from './demo';

const exportOf = (lancement: string, budget: string, extra: Record<string, string> = {}) =>
  zipSync(
    Object.fromEntries(
      Object.entries({
        'Espace/Atlas.md': '# Projet Atlas\n\nVoir la suite.\n',
        'Espace/Atlas/Lancement.md': `# Lancement\n\n${lancement}\n`,
        'Espace/Atlas/Budget.md': `# Budget\n\n${budget}\n`,
        'Espace/Notes.md': '# Notes\n\nRien de neuf.\n',
        ...extra,
      }).map(([path, text]) => [path, strToU8(text)]),
    ),
  );

const counts = (r: NotionReport) => [r.pages, r.updated ?? 0, r.kept ?? 0, r.unchanged ?? 0];
const textOf = (content: unknown) => JSON.stringify(content);

describe('réimport depuis Craft (moteur démo)', () => {
  it('met à jour les pages non modifiées, garde les autres, ne change rien la troisième fois', async () => {
    let file = exportOf('Date à fixer.', 'Devis en attente.');
    const demo = createDemoBackend({ pickFile: async () => new Blob([file.slice()]) });
    const first = await demo.dataImportCraft('Importé de Craft');
    expect(first?.pages).toBe(5);
    const byTitle = async (title: string) => {
      const page = (await demo.listPages()).find((p) => p.title === title);
      return demo.getPage(page!.id);
    };
    const [lancement, budget, notes] = [
      await byTitle('Lancement'),
      await byTitle('Budget'),
      await byTitle('Notes'),
    ];
    const paragraph = (text: string) => ({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });
    // Budget et Notes sont modifiées dans Inkoi ; Craft change entre-temps (pas Notes), avec une
    // sous-page nouvelle.
    await demo.updatePage(budget.id, { content: paragraph('Devis refusé.') });
    await demo.updatePage(notes.id, { content: paragraph('Complétée dans Inkoi.') });
    file = exportOf('Le 12 janvier.', 'Devis signé.', {
      'Espace/Atlas/Planning.md': '# Planning\n\nTrois étapes.\n',
    });

    // Sans l'option : les pages déjà là sont ignorées.
    const skipped = await demo.dataImportCraft('Importé de Craft');
    expect([skipped?.pages, skipped?.skipped, skipped?.updated]).toEqual([1, 4, undefined]);
    expect((await demo.getPage(lancement.id)).content).toEqual(lancement.content);
    await demo.deletePage((await byTitle('Planning')).id);

    const report = (await demo.dataImportCraft('Importé de Craft', { reimport: 'update' }))!;
    expect(counts(report)).toEqual([1, 1, 2, 1]);
    expect(report.updatedIds).toEqual([lancement.id]);
    expect(report.folderId).toBeNull();
    // Les pages modifiées sont gardées et nommées, que Craft ait changé ou non ; l'autre est mise
    // à jour, sa version d'avant gardée.
    expect(textOf((await demo.getPage(budget.id)).content)).toContain('Devis refusé.');
    expect(
      report.issues
        .filter((i) => i.code === 'keptModified')
        .map((i) => i.page)
        .sort(),
    ).toEqual(['Budget', 'Notes']);
    expect(textOf((await demo.getPage(notes.id)).content)).toContain('Complétée dans Inkoi.');
    expect(textOf((await demo.getPage(lancement.id)).content)).toContain('Le 12 janvier.');
    const versions = await demo.listVersions(lancement.id);
    expect(versions.map((v) => v.origin)).toEqual(['before-import']);
    expect((await demo.getVersion(versions[0].id)).page.content).toEqual(lancement.content);
    expect((await byTitle('Planning')).parentId).toBe((await byTitle('Projet Atlas')).id);

    // Troisième import : rien ne change.
    const third = (await demo.dataImportCraft('Importé de Craft', { reimport: 'update' }))!;
    expect(counts(third)).toEqual([0, 0, 2, 3]);
    expect(await demo.listVersions(lancement.id)).toHaveLength(1);

    // « Remplacer aussi les pages modifiées » : Budget et Notes suivent Craft, leur version reste.
    const replaced = (await demo.dataImportCraft('Importé de Craft', { reimport: 'replace' }))!;
    expect(counts(replaced)).toEqual([0, 2, 0, 3]);
    expect(textOf((await demo.getPage(budget.id)).content)).toContain('Devis signé.');
    const kept = await demo.listVersions(budget.id);
    expect(textOf((await demo.getVersion(kept[0].id)).page.content)).toContain('Devis refusé.');
  });
});
