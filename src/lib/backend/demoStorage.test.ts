// Place sur le disque dans le moteur de démonstration (M2.1) : le fichier de la base garde la
// place libérée jusqu'au compactage, comme SQLite ; « Alléger les pages » puis le compactage la
// rendent, et les pages se relisent.
import { describe, expect, it } from 'vitest';
import { backend } from './index';
import { heavyDemoDocument } from './demoLighten';

describe('place sur le disque (démo)', () => {
  it('le fichier ne maigrit qu’au compactage, après l’allègement et le retrait des versions', async () => {
    const page = await backend.createPage({
      kind: 'document',
      parentId: null,
      title: 'Carnet lourd',
      icon: null,
    });
    await backend.updatePage(page.id, { content: heavyDemoDocument() });
    const heavy = await backend.storageUsage();

    const done = await backend.lightenPage(page.id);
    expect(done.images).toBeGreaterThan(0);
    for (const version of await backend.listVersions(page.id))
      await backend.deleteVersion(version.id);
    const lightened = await backend.storageUsage();
    // Images en pièces jointes, versions retirées : le fichier, lui, garde sa taille.
    expect(lightened.attachments).toBeGreaterThan(heavy.attachments);
    expect(lightened.versions).toBe(0);
    expect(lightened.database).toBe(heavy.database);

    const compaction = await backend.compactDatabase();
    expect(compaction.before).toBe(heavy.database);
    expect(compaction.after).toBeLessThan(heavy.database / 2);
    expect(compaction.pending).toBe(false);
    expect((await backend.storageUsage()).database).toBe(compaction.after);
    // La page se relit, ses images en pièces jointes.
    expect(JSON.stringify((await backend.getPage(page.id)).content)).toContain('"attachment"');
  });
});
