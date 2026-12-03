// Relecture de la PR 551 : un geste puis « Annuler », quand la même image est à la fois en
// couverture et dans le contenu, et les écarts entre le moteur de démonstration et le cœur. Les
// sondes de la relecture (S1 à S4, S6), devenues des essais : moteur de démonstration, sans
// interface.
import { describe, expect, it } from 'vitest';
import { createDemoBackend } from '@/lib/backend/demo';
import type { PageCover } from '@/lib/types';
import { coverStyle } from './covers';
import { pageMoveToContent, pageMoveToCover, undoToContent, undoToCover } from './pageImageMove';

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const img = (attrs: Record<string, unknown>) => ({ type: 'image', attrs });
const doc = (...content: unknown[]) => ({ type: 'doc', content });
// Une image PNG d'un pixel, et un SVG : deux `data:` que le bandeau n'affiche pas pareil.
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SVG = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=';

async function setup(content: unknown, cover: PageCover | null) {
  const backend = createDemoBackend();
  const X = await backend.saveAttachment(new Blob(['x'], { type: 'image/jpeg' }), 'x.jpg');
  const Y = await backend.saveAttachment(new Blob(['y'], { type: 'image/jpeg' }), 'y.jpg');
  const page = await backend.createPage(
    { kind: 'document', parentId: null, title: 'P', icon: null },
    null,
  );
  const fill = (v: unknown) =>
    JSON.parse(JSON.stringify(v).replaceAll('@X', X).replaceAll('@Y', Y)) as unknown;
  await backend.updatePage(page.id, {
    content: fill(content),
    ...(cover ? { cover: fill(cover) as PageCover } : {}),
  });
  const stored = async () => {
    const now = await backend.getPage(page.id);
    return { cover: now.cover ?? null, content: now.content };
  };
  const files = async () => (await backend.attachmentInventory()).files.length;
  return { backend, id: page.id, X, Y, stored, files };
}

describe('« Annuler » rend exactement l’état d’avant', () => {
  it('S2 (D1) : vers le contenu alors que le contenu cite déjà l’image : rien n’y entre, et le bloc qui y était reste', async () => {
    const cover = { type: 'image', value: '@X', y: 30 } as PageCover;
    const content = doc(
      p('Avant'),
      img({ attachment: '@X', caption: 'Le bloc à moi' }),
      p('Après'),
    );
    const { backend, id, stored } = await setup(content, cover);
    const before = await stored();
    const moved = await backend.movePageImage(id, pageMoveToContent(before.cover)!);
    // La couverture part, aucun second bloc n'entre, et le cœur le dit.
    const mid = await stored();
    expect(moved.put).toBeNull();
    expect(mid).toEqual({ cover: null, content: before.content });
    await backend.movePageImage(id, undoToContent(mid, moved, before.cover)!);
    expect(await stored()).toEqual(before);
  });

  it('S3 (D2) : échange alors que le contenu cite déjà l’ancienne couverture', async () => {
    const cover = { type: 'image', value: '@X' } as PageCover;
    const content = doc(
      img({ attachment: '@X', caption: 'A' }),
      p('milieu'),
      img({ attachment: '@Y' }),
    );
    const { backend, id, Y, stored } = await setup(content, cover);
    const before = await stored();
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(before.cover, { attachment: Y }, [2])!,
    );
    expect(moved.put).toBeNull();
    await backend.movePageImage(id, undoToCover(await stored(), moved, before.cover, [2])!);
    expect(await stored()).toEqual(before);
  });

  it('S1 (D3) : « Mettre en couverture » d’une image qui est déjà la couverture', async () => {
    const cover = { type: 'image', value: '@X', y: 20, height: 'large', title: true } as PageCover;
    const { backend, id, X, stored } = await setup(
      doc(p('Avant'), img({ attachment: '@X' })),
      cover,
    );
    const before = await stored();
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(before.cover, { attachment: X }, [1])!,
    );
    await backend.movePageImage(id, undoToCover(await stored(), moved, before.cover, [1])!);
    const after = await stored();
    expect(after.content).toEqual(before.content);
    expect(after.cover).toEqual(before.cover);
  });

  it('S4 (D4) : le `blockId` de l’image suit l’aller-retour, une citation la retrouve', async () => {
    const attrs = { caption: 'Quais', blockId: 'blk-42', decoration: 'washi' };
    const content = doc(p('Avant'), img({ attachment: '@X', ...attrs }));
    const { backend, id, X, stored } = await setup(content, null);
    const before = await stored();
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(null, { attachment: X, ...attrs }, [1])!,
    );
    // Gardé avec la couverture, comme la légende.
    expect(moved.cover?.image).toEqual(attrs);
    await backend.movePageImage(id, undoToCover(await stored(), moved, null, [1])!);
    expect(JSON.stringify((await stored()).content)).toContain('blk-42');
    expect(await stored()).toEqual(before);
  });

  it('un vrai échange s’annule par le bloc que le geste a mis, pas par un autre de la même image', async () => {
    // L'ancienne couverture Y entre à la place de X ; l'utilisateur recopie ensuite Y plus haut.
    const { backend, id, X, Y, stored } = await setup(doc(p('Avant'), img({ attachment: '@X' })), {
      type: 'image',
      value: '@Y',
    } as PageCover);
    const before = await stored();
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(before.cover, { attachment: X }, [1])!,
    );
    expect(moved.put).toBe(Y);
    const copy = img({ attachment: Y, caption: 'Copie' });
    const mid = await stored();
    const edited = doc(copy, ...(mid.content as { content: unknown[] }).content);
    await backend.updatePage(id, { content: edited });
    // Le bloc échangé est maintenant en [2] ; l'indication de place n'est plus juste.
    const undo = undoToCover(await stored(), moved, before.cover, [2])!;
    expect(undo.take).toEqual({ value: Y, path: [2] });
    await backend.movePageImage(id, undo);
    const after = await stored();
    expect(after.cover).toMatchObject({ type: 'image', value: Y });
    expect((after.content as { content: unknown[] }).content).toEqual([
      copy,
      p('Avant'),
      img({ attachment: X }),
    ]);
  });
});

describe('relecture de la PR 570 : la même image citée deux fois', () => {
  it('« Annuler » remet le bloc sorti, légende et `blockId` compris, même si l’image est citée ailleurs', async () => {
    const mine = { caption: 'À moi', blockId: 'b1' };
    const content = doc(img({ attachment: '@X', ...mine }), p('milieu'), img({ attachment: '@X' }));
    const { backend, id, X, stored } = await setup(content, null);
    const before = await stored();
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(null, { attachment: X, ...mine }, [0])!,
    );
    expect(moved.cover?.image).toEqual(mine);
    const undo = await backend.movePageImage(id, undoToCover(await stored(), moved, null, [0])!);
    // Le bloc est vraiment rentré, et le moteur le dit.
    expect(undo.put).toBe(X);
    expect(await stored()).toEqual(before);
  });

  it('relecture de 2322d65 : deux blocs identiques de la même image, « Annuler » remet celui qui est sorti', async () => {
    // La même photo insérée deux fois : mêmes attributs, aucun repère pour les distinguer.
    const content = doc(
      img({ attachment: '@X', ratio: 1.5 }),
      p('milieu'),
      img({ attachment: '@X', ratio: 1.5 }),
    );
    const { backend, id, X, stored } = await setup(content, null);
    const before = await stored();
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(null, { attachment: X, ratio: 1.5 }, [0])!,
    );
    const undo = await backend.movePageImage(id, undoToCover(await stored(), moved, null, [0])!);
    expect(undo.put).toBe(X);
    expect(await stored()).toEqual(before);
  });

  it('relecture de la PR 587 : la couverture a perdu ce qu’elle gardait depuis le geste, « Annuler » remet le bloc que le cœur a compté', async () => {
    // Le bloc sorti porte une légende ; l'autre bloc de la même image n'en a pas : pas un double.
    const content = doc(
      img({ attachment: '@X', caption: 'Quais' }),
      p('milieu'),
      img({ attachment: '@X' }),
    );
    const { backend, id, X, stored } = await setup(content, null);
    const before = await stored();
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(null, { attachment: X, caption: 'Quais' }, [0])!,
    );
    expect(moved).toMatchObject({ twins: 0, cover: { value: X, image: { caption: 'Quais' } } });
    // La même image rechoisie comme couverture (sélecteur, synchronisation) : la légende gardée
    // n'y est plus. Le cœur a compté les doubles du bloc **avec** sa légende : c'est lui qui
    // revient, pas un bloc refait depuis la couverture de maintenant, que l'autre bloc couvrirait.
    await backend.updatePage(id, { cover: { type: 'image', value: X, y: 50 } });
    const request = undoToCover(await stored(), moved, null, [0])!;
    expect(request.put).toEqual({
      node: img({ attachment: X, caption: 'Quais' }),
      path: [0],
      twins: 0,
    });
    const undo = await backend.movePageImage(id, request);
    expect(undo.put).toBe(X);
    expect(await stored()).toEqual(before);
  });

  it('relecture de 597b8dd : un second « Annuler » est sans effet (l’image était déjà la couverture)', async () => {
    const cover = { type: 'image', value: '@X' } as PageCover;
    const { backend, id, X, stored } = await setup(
      doc(img({ attachment: '@X' }), p('Après')),
      cover,
    );
    const before = await stored();
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(before.cover, { attachment: X }, [0])!,
    );
    expect(moved.put).toBeNull();
    // Le bouton « Annuler » reste dans le centre de notifications : il peut servir deux fois.
    for (let i = 0; i < 2; i++) {
      const undo = undoToCover(await stored(), moved, before.cover, [0]);
      if (undo) await backend.movePageImage(id, undo);
    }
    expect(await stored()).toEqual(before);
  });

  it('relecture de 2322d65 : annulation d’un échange quand le contenu a un double de l’image rendue', async () => {
    // La photo Y est deux fois dans le contenu, identique ; X est la couverture.
    const twin = img({ attachment: '@Y', ratio: 1.5 });
    const content = doc(twin, p('milieu'), twin);
    const { backend, id, Y, stored } = await setup(content, {
      type: 'image',
      value: '@X',
    } as PageCover);
    const before = await stored();
    // Le second Y devient la couverture ; X prend sa place dans le contenu.
    const moved = await backend.movePageImage(
      id,
      pageMoveToCover(before.cover, { attachment: Y, ratio: 1.5 }, [2])!,
    );
    expect(moved.put).not.toBeNull();
    // « Annuler » : X ressort, et Y revient à sa place, même si son double est encore là.
    await backend.movePageImage(id, undoToCover(await stored(), moved, before.cover, [2])!);
    expect(await stored()).toEqual(before);
  });

  it('vers le contenu : une couverture qui porte ce que le contenu n’a pas n’est pas écartée en silence', async () => {
    const kept = { caption: 'Légende de la couverture', blockId: 'b9' };
    const cover = { type: 'image', value: '@X', image: kept } as PageCover;
    const { backend, id, X, stored } = await setup(
      doc(p('Avant'), img({ attachment: '@X' })),
      cover,
    );
    const before = await stored();
    const moved = await backend.movePageImage(id, pageMoveToContent(before.cover)!);
    // Un bloc entre, avec sa légende et son repère : rien de ce que portait la couverture ne
    // se perd.
    expect(moved.put).toBe(X);
    const mid = await stored();
    expect(mid.cover).toBeNull();
    expect((mid.content as { content: unknown[] }).content[0]).toEqual(
      img({ attachment: X, ...kept }),
    );
    // Et « Annuler » rend exactement la page d'avant.
    await backend.movePageImage(id, undoToContent(mid, moved, before.cover)!);
    expect(await stored()).toEqual(before);
  });

  it('un bloc qui n’apporte rien de plus que celui du contenu reste écarté (D1)', async () => {
    const cover = { type: 'image', value: '@X' } as PageCover;
    const content = doc(p('Avant'), img({ attachment: '@X', caption: 'Le bloc à moi' }));
    const { backend, id, stored } = await setup(content, cover);
    const before = await stored();
    const moved = await backend.movePageImage(id, pageMoveToContent(before.cover)!);
    expect(moved.put).toBeNull();
    expect((await stored()).content).toEqual(before.content);
  });
});

describe('ce qui peut devenir une couverture', () => {
  it('S6 (D5) : dans une entrée du journal, pas une `data:` que le bandeau n’affiche pas', () => {
    // Elle y resterait intégrée (ADR 0020 §2), et le bandeau ne la montrerait pas.
    expect(coverStyle({ type: 'image', value: SVG }).backgroundImage).toBeUndefined();
    expect(pageMoveToCover(null, { src: SVG }, [0], true)).toBeNull();
    // Une `data:` qu'il affiche y passe telle quelle.
    expect(coverStyle({ type: 'image', value: PNG }).backgroundImage).toBeDefined();
    expect(pageMoveToCover(null, { src: PNG }, [0], true)?.cover).toMatchObject({ value: PNG });
    // Hors du journal, toute `data:` est demandée : le cœur la sort d'abord en pièce jointe.
    expect(pageMoveToCover(null, { src: SVG }, [0])?.cover).toMatchObject({ value: SVG });
  });
});

describe('moteur de démonstration, comme le cœur (D6)', () => {
  it('un geste refusé ne laisse pas la pièce jointe créée pour lui', async () => {
    const { backend, id, stored, files } = await setup(doc(p('Avant'), img({ src: PNG })), null);
    const before = await files();
    // La couverture attendue est périmée : le cœur refuse, après avoir sorti l'image.
    const stale = { type: 'color', value: 'teal' } as PageCover;
    await expect(
      backend.movePageImage(id, pageMoveToCover(stale, { src: PNG }, [1])!),
    ).rejects.toMatchObject({ code: 'rowImageChanged' });
    expect(await files()).toBe(before);
    expect((await stored()).content).toEqual(doc(p('Avant'), img({ src: PNG })));
    expect(await backend.listVersions(id)).toEqual([]);
    // Le même geste, juste, crée le fichier, et une version d'avant la conversion.
    const moved = await backend.movePageImage(id, pageMoveToCover(null, { src: PNG }, [1])!);
    expect(await files()).toBe(before + 1);
    expect(moved.cover?.value).not.toContain('data:');
    expect((await backend.listVersions(id)).map((v) => v.origin)).toEqual(['before-convert']);
  });

  it('sans image intégrée à sortir, pas de version (le cœur n’en prend que les versions automatiques actives)', async () => {
    const { backend, id, X } = await setup(doc(p('Avant'), img({ attachment: '@X' })), null);
    await backend.movePageImage(id, pageMoveToCover(null, { attachment: X }, [1])!);
    expect(await backend.listVersions(id)).toEqual([]);
  });

  it('entrée du journal : la `data:` passe telle quelle en couverture, aucun fichier', async () => {
    const { backend, id, stored, files } = await setup(
      doc(p('Cher journal'), img({ src: PNG })),
      null,
    );
    await backend.updatePageMeta(id, { appearance: { journal: { date: '2026-12-01' } } });
    const before = await files();
    const moved = await backend.movePageImage(id, pageMoveToCover(null, { src: PNG }, [1], true)!);
    expect(moved.cover).toMatchObject({ type: 'image', value: PNG });
    expect((await stored()).cover).toMatchObject({ value: PNG });
    expect(await files()).toBe(before);
    expect(await backend.listVersions(id)).toEqual([]);
    // Et retour : toujours intégrée.
    const back = await backend.movePageImage(id, pageMoveToContent((await stored()).cover)!);
    expect(back.put).toBe(PNG);
    expect(await files()).toBe(before);
  });

  it('entrée du journal : une `data:` que le bandeau n’affiche pas est refusée par le moteur, comme le cœur', async () => {
    const { backend, id, stored, files } = await setup(
      doc(p('Cher journal'), img({ src: SVG })),
      null,
    );
    await backend.updatePageMeta(id, { appearance: { journal: { date: '2026-12-02' } } });
    const before = await files();
    // La demande telle qu'une autre interface pourrait l'envoyer, sans la garde de
    // `pageMoveToCover`.
    const request = {
      expect: [null],
      take: { value: SVG, path: [1] },
      put: null,
      cover: { type: 'image', value: SVG } as PageCover,
    };
    await expect(backend.movePageImage(id, request)).rejects.toMatchObject({
      code: 'coverNotShown',
    });
    expect(await stored()).toEqual({
      cover: null,
      content: doc(p('Cher journal'), img({ src: SVG })),
    });
    expect(await files()).toBe(before);
  });

  it('fiche : un geste rejoué ne laisse pas de seconde version « avant une conversion »', async () => {
    const { backend } = await setup(doc(), null);
    const base = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    const at = '2026-12-02T08:00:00.000Z';
    const content = doc(p('Avant'), img({ src: PNG }));
    await backend.updatePage(base.id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [{ id: 'r1', cells: { t: 'Une' }, createdAt: at, updatedAt: at, content }],
        views: [{ id: 'v', name: 'Tableau', type: 'table' }],
        activeViewId: 'v',
      },
    });
    const request = { take: { value: PNG, path: [1] }, put: null, cover: PNG };
    const moved = await backend.moveRowImage(base.id, 'r1', {
      ...request,
      expect: [{ cover: null, coverLook: null }],
    });
    // Reprise : une fiche ouverte a remis l'ancien contenu, avec la `data:`.
    await backend.moveRowImage(base.id, 'r1', {
      ...request,
      expect: [
        { cover: null, coverLook: null },
        { cover: moved.row.cover, coverLook: null },
      ],
      take: { ...request.take, optional: true },
      over: { content },
    });
    expect((await backend.listVersions(base.id)).map((v) => v.origin)).toEqual(['before-convert']);
  });

  it('fiche : même règle, la pièce jointe d’un geste refusé est défaite', async () => {
    const { backend, files } = await setup(doc(), null);
    const base = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    const at = '2026-12-01T08:00:00.000Z';
    await backend.updatePage(base.id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [
          {
            id: 'r1',
            cells: { t: 'Une' },
            createdAt: at,
            updatedAt: at,
            content: doc(p('Avant'), img({ src: PNG })),
          },
        ],
        views: [{ id: 'v', name: 'Tableau', type: 'table' }],
        activeViewId: 'v',
      },
    });
    const before = await files();
    const request = { take: { value: PNG, path: [1] }, put: null, cover: PNG };
    await expect(
      backend.moveRowImage(base.id, 'r1', {
        ...request,
        expect: [{ cover: 'périmée.jpg', coverLook: null }],
      }),
    ).rejects.toMatchObject({ code: 'rowImageChanged' });
    expect(await files()).toBe(before);
    expect(await backend.listVersions(base.id)).toEqual([]);
    const moved = await backend.moveRowImage(base.id, 'r1', {
      ...request,
      expect: [{ cover: null, coverLook: null }],
    });
    expect(await files()).toBe(before + 1);
    // Aucun bloc n'est entré dans le contenu : le moteur n'en annonce pas.
    expect(moved.put).toBeNull();
    expect(moved.row.cover).not.toContain('data:');
    expect((await backend.listVersions(base.id)).map((v) => v.origin)).toEqual(['before-convert']);
  });

  it('fiche, relecture de 597b8dd : un bloc `data:` qui entre est converti, puis compté contre ses doubles', async () => {
    // Comme `an_embedded_image_of_a_row_becomes_an_attachment_cover` du cœur.
    const { backend, files } = await setup(doc(), null);
    const base = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    const at = '2026-12-02T08:00:00.000Z';
    await backend.updatePage(base.id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [
          { id: 'r1', cells: { t: 'Une' }, createdAt: at, updatedAt: at, content: doc(p('Avant')) },
        ],
        views: [{ id: 'v', name: 'Tableau', type: 'table' }],
        activeViewId: 'v',
      },
    });
    const put = (twins: number) =>
      backend
        .moveRowImage(base.id, 'r1', {
          expect: [{ cover: null, coverLook: null }],
          take: null,
          put: { node: img({ src: PNG, caption: 'Quais' }), path: [0], twins },
          cover: null,
        })
        .then((moved) => moved.put);
    const blocks = async () =>
      (
        (await backend.getRowContent(base.id, 'r1')) as { content: { type: string }[] }
      ).content.filter((block) => block.type === 'image').length;
    const before = await files();
    const id = await put(0);
    expect(id).not.toBeNull();
    expect(id).not.toContain('data:');
    // Son double converti est là : rien n'entre sans double attendu ; avec un, une fois.
    expect(await put(0)).toBeNull();
    expect(await put(1)).toBe(id);
    expect(await put(1)).toBeNull();
    expect(await blocks()).toBe(2);
    expect(await files()).toBe(before + 1);
  });
});
