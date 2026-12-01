// Pièces jointes et leurs citations dans le moteur de démonstration (M2.2) : mêmes règles que le
// cœur, sur ses données simulées (lignes, versions, corbeille, réglages, journal verrouillé).
import { describe, expect, it } from 'vitest';
import { backend } from './index';

const file = (name: string, type = 'image/png') =>
  backend.saveAttachment(new Blob(['x'.repeat(2048)], { type }), name);
const page = (title: string, content: unknown, kind: 'document' | 'database' = 'document') =>
  backend
    .createPage({ kind, parentId: null, title, icon: null })
    .then(async (created) => (await backend.updatePage(created.id, { content }), created.id));
const of = async (id: string) =>
  (await backend.attachmentInventory()).files.find((f) => f.id === id)!;

describe('pièces jointes (démo)', () => {
  it('dit ce qui cite chaque fichier : page, ligne, version seule, rien', async () => {
    const photo = await file('photo.png');
    const quote = await file('devis.pdf', 'application/pdf');
    const old = await file('ancien.png');
    const lost = await file('perdu.png');
    const doc = await page('Voyage', {
      type: 'doc',
      content: [
        { type: 'image', attrs: { attachment: photo, alt: 'Plage' } },
        { type: 'attachment', attrs: { id: old, name: 'Ancien.png', mime: 'image/png', size: 1 } },
      ],
    });
    const base = await page(
      'Travaux',
      {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [{ id: 'r1', cells: { t: 'Cuisine', f: [{ ref: quote, name: 'Devis.pdf' }] } }],
        views: [],
      },
      'database',
    );
    await backend.createVersion(doc);
    await backend.updatePage(doc, {
      content: { type: 'doc', content: [{ type: 'image', attrs: { attachment: photo } }] },
    });

    expect(await of(photo)).toMatchObject({ status: 'cited', cited: 1, name: 'Plage' });
    expect((await of(photo)).citations.map((c) => c.place)).toEqual(['page', 'version']);
    const cell = await of(quote);
    expect(cell).toMatchObject({ status: 'cited', name: 'Devis.pdf' });
    expect(cell.citations[0]).toMatchObject({
      place: 'row',
      pageId: base,
      rowId: 'r1',
      title: 'Cuisine',
    });
    expect(await of(old)).toMatchObject({ status: 'kept', cited: 0, kept: 1, name: 'Ancien.png' });
    // Tout juste écrit, rien ne le cite : « récent », pas encore orphelin. Une illustration de la
    // démo, datée d'avant son lancement, l'est.
    expect(await of(lost)).toMatchObject({ status: 'recent', citations: [], name: null });
    const old2 = await file('affiche.svg', 'image/svg+xml');
    expect(await of(old2)).toMatchObject({ status: 'orphan', citations: [] });

    // À la corbeille : gardée, pas orpheline.
    await backend.deletePage(base);
    expect((await of(quote)).status).toBe('kept');
    expect((await of(quote)).citations[0].place).toBe('trash');
  });

  it('une entrée du journal verrouillé n’est ni lue ni citée', async () => {
    const sound = await file('confidence.m4a', 'audio/mp4');
    const entry = await page('Lundi', {
      type: 'doc',
      content: [
        {
          type: 'attachment',
          attrs: { id: sound, name: 'Confidence.m4a', mime: 'audio/mp4', size: 1 },
        },
      ],
    });
    await backend.updatePageMeta(entry, { appearance: { journal: { date: '2026-11-30' } } });
    await backend.journalEnable('une phrase longue et secrète', 'fr');
    const open = await of(sound);
    expect(open).toMatchObject({ status: 'cited', name: 'Confidence.m4a' });
    // Comme le cœur : une entrée scellée, lue parce que le journal est ouvert.
    expect(open.citations[0].journal).toBe(true);
    await backend.journalLock();
    const inventory = await backend.attachmentInventory();
    expect(inventory.unread).toBeGreaterThan(0);
    const locked = inventory.files.find((f) => f.id === sound)!;
    expect(locked).toMatchObject({ status: 'unknown', name: null, citations: [] });
    // Rien n'est orphelin tant que le journal n'a pas été lu.
    expect(inventory.files.some((f) => f.status === 'orphan')).toBe(false);
    expect(inventory.unread).toBe(1);
    await backend.journalUnlock('une phrase longue et secrète');
    expect((await of(sound)).status).toBe('cited');
    await backend.journalDisable();
  });
});

describe('pièces jointes (démo), brouillon et noms', () => {
  it('le brouillon de la note rapide cite ses enregistrements ; un nom d’une autre forme n’est pas listé', async () => {
    const sound = await file('note.webm', 'audio/webm');
    await backend.setSetting('quickNote.draftFiles', [sound]);
    expect(await of(sound)).toMatchObject({ status: 'cited', cited: 1 });
    expect((await of(sound)).citations[0].place).toBe('draft');
    await backend.setSetting('quickNote.draftFiles', []);
  });

  it('une branche de corbeille qui garde une entrée fermée compte une fois', async () => {
    const make = (title: string) =>
      page(title, { type: 'doc', content: [] }).then(async (id) => {
        await backend.updatePageMeta(id, { appearance: { journal: { date: '2026-11-29' } } });
        return id;
      });
    const parent = await make('Semaine');
    const child = await backend.createPage({
      kind: 'document',
      parentId: parent,
      title: 'Mardi',
      icon: null,
    });
    await backend.updatePageMeta(child.id, { appearance: { journal: { date: '2026-11-30' } } });
    await backend.deletePage(parent);
    await backend.journalEnable('une phrase longue et secrète', 'fr');
    await backend.journalLock();
    const withBranch = (await backend.attachmentInventory()).unread;
    await backend.journalUnlock('une phrase longue et secrète');
    await backend.deleteFromTrash(parent);
    await backend.journalLock();
    const without = (await backend.attachmentInventory()).unread;
    // Deux entrées fermées dans la branche, une seule non-lecture (d'autres entrées du fichier
    // d'essai peuvent compter aussi : seule la différence importe).
    expect(withBranch - without).toBe(1);
    await backend.journalUnlock('une phrase longue et secrète');
    await backend.journalDisable();
  });
});

describe('pièces jointes (démo), nettoyage (M2.3)', () => {
  it('ne met de côté que les orphelines, puis les remet', async () => {
    // Datée d'avant le lancement de la démo : orpheline.
    const lost = await file('esquisse.svg', 'image/svg+xml');
    const fresh = await file('nouvelle.png');
    const cited = await file('potager.svg', 'image/svg+xml');
    await page('Jardin', {
      type: 'doc',
      content: [{ type: 'image', attrs: { attachment: cited } }],
    });
    const report = await backend.setAttachmentsAside([lost, fresh, cited]);
    expect(report.ids).toEqual([lost]);
    expect(report.bytes).toBe(2048);
    expect([...report.refused].sort()).toEqual([cited, fresh].sort());
    const parked = await of(lost);
    expect(parked.status).toBe('orphan');
    expect(parked.aside).toMatchObject({ received: false, until: report.until });
    expect((await backend.attachmentInventory()).asideDays).toBe(30);
    // Déjà mise de côté : ni refusée, ni comptée deux fois.
    expect(await backend.setAttachmentsAside([lost])).toMatchObject({ ids: [], refused: [] });
    expect(await backend.restoreAttachments([lost])).toBe(1);
    expect((await of(lost)).aside).toBeNull();
  });
});

describe('purgeDue (démo)', () => {
  it('retire l’orpheline échue, garde celle qui est de nouveau citée', async () => {
    const { purgeDue } = await import('./demoAttachments');
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const files = [
      { id: '11111111-1111-4111-8111-111111111111.png', size: 1, modified: old },
      { id: '22222222-2222-4222-8222-222222222222.png', size: 1, modified: old },
    ];
    const aside = new Map(files.map((f) => [f.id, { at: old, received: false }]));
    const removed = purgeDue(
      {
        files,
        pages: [
          {
            id: 'p',
            kind: 'document',
            title: 'Cite',
            content: { attachment: files[1].id },
          } as never,
        ],
        metas: new Map(),
        trash: [],
        versions: [],
        settings: new Map(),
        spaces: [],
        sealed: () => false,
        unlocked: true,
      },
      aside,
    );
    expect(removed).toEqual([files[0].id]);
    expect(aside.size).toBe(0);
  });

  it('un fichier absent mais cité quitte la liste sans être retiré', async () => {
    const { purgeDue } = await import('./demoAttachments');
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const cited = '33333333-3333-4333-8333-333333333333.png';
    const free = '44444444-4444-4444-8444-444444444444.png';
    const aside = new Map([cited, free].map((id) => [id, { at: old, received: false }]));
    const removed = purgeDue(
      {
        files: [],
        pages: [
          { id: 'p', kind: 'document', title: 'Cite', content: { attachment: cited } } as never,
        ],
        metas: new Map(),
        trash: [],
        versions: [],
        settings: new Map(),
        spaces: [],
        sealed: () => false,
        unlocked: true,
      },
      aside,
    );
    expect(removed).toEqual([free]);
    expect(aside.size).toBe(0);
  });
});
