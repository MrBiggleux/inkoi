import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * « Mes images » (`decorLibrary.ts`) : un réglage, `decor.library`, lu tel qu'il était avant les
 * collections (#663), et changé par des opérations que le cœur applique (#665). Le moteur simulé
 * refuse, comme le vrai, toute autre clé ; ses opérations sont celles du moteur de démonstration.
 */
const settings = new Map<string, unknown>();
/** Taille de la bibliothèque après chaque opération enregistrée, dans l'ordre d'arrivée. */
const writes: unknown[] = [];
/** Opérations lentes : deux changements rapprochés ne doivent pas s'enregistrer dans le désordre. */
let slow = false;
/** Opérations demandées, finies ou non. */
let calls = 0;
/** Opération refusée par le moteur (disque plein…). */
let refuse = false;
/** Opérations retenues : chacune attend que l'essai la libère (`release`). */
let hold = false;
const held: (() => void)[] = [];
const release = async () => {
  // L'opération retenue a pu ne pas encore être partie (file d'attente du magasin).
  await vi.waitFor(() => expect(held.length).toBeGreaterThan(0));
  await act(async () => held.shift()?.());
};
/** Lectures de la bibliothèque, et opérations en cours à ce moment-là. */
const reads: number[] = [];
let running = 0;
/** Lectures retenues, comme une lecture du moteur sur un autre fil que l'écrivain. */
let holdReads = false;
const heldReads: (() => void)[] = [];
vi.mock('@/lib/backend', async () => {
  const { refusingEngine } = await import('@/test/engineSettings');
  const engine = refusingEngine(settings);
  return {
    backend: {
      getSetting: async (key: string) => {
        reads.push(running);
        // Lue maintenant, rendue plus tard : la valeur peut être dépassée à son arrivée.
        const value = await engine.getSetting(key);
        if (holdReads) await new Promise<void>((resolve) => heldReads.push(resolve));
        return value;
      },
      setSetting: async () => {
        // i18n-ignore : message d'un test, jamais affiché.
        throw new Error('la bibliothèque ne se réécrit plus en entier');
      },
      decorLibraryChange: async (change: Parameters<typeof engine.decorLibraryChange>[0]) => {
        // La première opération demandée est la plus lente : sans file d'attente, elle arriverait
        // après les suivantes et l'état enregistré serait le premier, pas le dernier.
        const call = calls++;
        running += 1;
        if (hold) await new Promise<void>((resolve) => held.push(resolve));
        running -= 1;
        if (slow) await new Promise((resolve) => setTimeout(resolve, call === 0 ? 30 : 1));
        if (refuse) throw { code: 'unavailable' };
        const changed = await engine.decorLibraryChange(change);
        writes.push(changed.images.length);
        return changed;
      },
    },
  };
});

async function fresh() {
  vi.resetModules();
  const { useDecorLibrary, libraryRoom, MAX_LIBRARY_IMAGES } = await import('./decorLibrary');
  await useDecorLibrary.getState().load();
  return { library: useDecorLibrary, libraryRoom, MAX_LIBRARY_IMAGES };
}

const image = (id: string, collection?: string) => ({
  id,
  name: id,
  kind: 'png' as const,
  ...(collection ? { collection } : {}),
});

beforeEach(() => {
  settings.clear();
  writes.length = 0;
  slow = false;
  calls = 0;
  refuse = false;
  hold = false;
  held.length = 0;
  reads.length = 0;
  running = 0;
  holdReads = false;
  heldReads.length = 0;
});

describe('bibliothèque des décors', () => {
  it('reprend une bibliothèque existante telle quelle, sans la réécrire', async () => {
    const before = [
      { id: 'a.png', name: 'Fougère', kind: 'png' },
      { id: 'b.svg', name: 'Étoile', kind: 'svg' },
    ];
    settings.set('decor.library', structuredClone(before));
    const { library } = await fresh();
    expect(library.getState().images).toEqual(before);
    expect(writes).toEqual([]);
    // Une image ajoutée s'écrit à la suite, les anciennes inchangées.
    await library.getState().add([image('c.png', 'Stickers')]);
    expect(settings.get('decor.library')).toEqual([...before, image('c.png', 'Stickers')]);
  });

  it('n’ajoute pas deux fois la même pièce jointe, et dit combien sont entrées', async () => {
    const { library } = await fresh();
    expect(await library.getState().add([image('a.png'), image('b.png')])).toBe(2);
    expect(await library.getState().add([image('b.png'), image('c.png')])).toBe(1);
    expect(library.getState().images.map((i) => i.id)).toEqual(['a.png', 'b.png', 'c.png']);
  });

  it('tient 5 000 images, et s’arrête au plafond en le disant', async () => {
    const { library, libraryRoom, MAX_LIBRARY_IMAGES } = await fresh();
    expect(MAX_LIBRARY_IMAGES).toBeGreaterThanOrEqual(5000);
    const many = Array.from({ length: MAX_LIBRARY_IMAGES - 1 }, (_, i) => image(`${i}.png`));
    expect(await library.getState().add(many)).toBe(MAX_LIBRARY_IMAGES - 1);
    expect(libraryRoom()).toBe(1);
    // Deux images pour une place : l'appelant apprend qu'une seule est entrée.
    expect(await library.getState().add([image('x.png'), image('y.png')])).toBe(1);
    expect(libraryRoom()).toBe(0);
    expect((settings.get('decor.library') as unknown[]).length).toBe(MAX_LIBRARY_IMAGES);
  });

  it('renomme une collection, et réunit deux collections du même nom', async () => {
    const { library } = await fresh();
    await library.getState().add([image('a.png', 'Bleu'), image('b.png', 'Jaune'), image('c.png')]);
    library.getState().renameCollection('Bleu', '  Stickers ');
    library.getState().renameCollection('Jaune', 'Stickers');
    // Un nom vide ne renomme rien.
    library.getState().renameCollection('Stickers', '   ');
    expect(library.getState().images.map((i) => i.collection)).toEqual([
      'Stickers',
      'Stickers',
      undefined,
    ]);
    await vi.waitFor(() =>
      expect(settings.get('decor.library')).toEqual(library.getState().images),
    );
  });

  it('retire une collection entière : seules ses entrées quittent le réglage', async () => {
    const { library } = await fresh();
    await library
      .getState()
      .add([image('a.png', 'Stickers'), image('b.png', 'Automne'), image('c.png')]);
    library.getState().removeCollection('Stickers');
    expect(library.getState().images.map((i) => i.id)).toEqual(['b.png', 'c.png']);
    await vi.waitFor(() =>
      expect((settings.get('decor.library') as { id: string }[]).map((i) => i.id)).toEqual([
        'b.png',
        'c.png',
      ]),
    );
    // Rien d'autre n'est touché : les pièces jointes restent, donc les décorations déjà posées
    // sur les pages aussi (le moteur simulé n'a d'ailleurs aucune commande pour en effacer).
    expect([...settings.keys()]).toEqual(['decor.library']);
  });

  it('écarte au réimport une image de même empreinte, même sous une autre pièce jointe', async () => {
    const { library } = await fresh();
    const hashed = (id: string) => ({ ...image(id, 'Zip'), hash: '0123456789abcdef' });
    expect(await library.getState().add([hashed('a.png')])).toBe(1);
    expect(await library.getState().add([hashed('b.png')])).toBe(0);
    expect(library.getState().images.map((i) => i.id)).toEqual(['a.png']);
  });

  it('montre une bibliothèque réunie au-delà du plafond, sans rien couper (#665)', async () => {
    const many = Array.from({ length: 5010 }, (_, i) => image(`${i}.png`));
    settings.set('decor.library', many);
    const { library, libraryRoom } = await fresh();
    expect(library.getState().images).toHaveLength(5010);
    expect(libraryRoom()).toBe(0);
    expect(await library.getState().add([image('x.png')])).toBe(0);
  });

  it('relit la bibliothèque après la synchronisation, sans perdre une opération en cours', async () => {
    const { library } = await fresh();
    await library.getState().add([image('a.png')]);
    // Un passage de synchronisation apporte l'image d'un autre appareil.
    settings.set('decor.library', [image('a.png'), image('distante.png')]);
    slow = true;
    calls = 0;
    const added = library.getState().add([image('b.png')]);
    const reload = library.getState().reload();
    await Promise.all([added, reload]);
    expect(library.getState().images.map((i) => i.id)).toEqual(['a.png', 'distante.png', 'b.png']);
  });

  it('une réponse plus ancienne ne fait pas revenir une image retirée depuis', async () => {
    const { library } = await fresh();
    await library.getState().add([image('a.png'), image('b.png'), image('c.png')]);
    hold = true;
    library.getState().remove('a.png');
    library.getState().remove('b.png');
    const ids = () => library.getState().images.map((i) => i.id);
    expect(ids()).toEqual(['c.png']);
    // Le premier retrait répond (« b » encore là) pendant que le second attend.
    await release();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(ids()).toEqual(['c.png']);
    await release();
    await vi.waitFor(() => expect(settings.get('decor.library')).toEqual([image('c.png')]));
    expect(ids()).toEqual(['c.png']);
  });

  it('la relecture après synchronisation attend les opérations en cours', async () => {
    const { library } = await fresh();
    await library.getState().add([image('a.png')]);
    hold = true;
    library.getState().remove('a.png');
    reads.length = 0;
    const reload = library.getState().reload();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    // Rien n'est lu tant que le retrait n'a pas été enregistré.
    expect(reads).toEqual([]);
    await release();
    await reload;
    expect(reads).toEqual([0]);
    expect(library.getState().images).toEqual([]);
  });

  it('une relecture dépassée par un retrait fini pendant elle est oubliée', async () => {
    const { library } = await fresh();
    await library.getState().add([image('a.png'), image('b.png')]);
    holdReads = true;
    const reload = library.getState().reload();
    await vi.waitFor(() => expect(heldReads).toHaveLength(1));
    // Le retrait part et se termine pendant que la lecture (d'avant lui) est en route.
    library.getState().remove('a.png');
    await vi.waitFor(() =>
      expect((settings.get('decor.library') as { id: string }[]).map((i) => i.id)).toEqual([
        'b.png',
      ]),
    );
    await act(async () => heldReads.shift()?.());
    await reload;
    expect(library.getState().images.map((i) => i.id)).toEqual(['b.png']);
  });

  it('un retrait refusé par le moteur reprend la bibliothèque enregistrée', async () => {
    const { library } = await fresh();
    await library.getState().add([image('a.png'), image('b.png')]);
    refuse = true;
    library.getState().remove('a.png');
    expect(library.getState().images.map((i) => i.id)).toEqual(['b.png']);
    await vi.waitFor(() =>
      expect(library.getState().images.map((i) => i.id)).toEqual(['a.png', 'b.png']),
    );
  });

  it('enregistre les changements dans l’ordre, le dernier état en dernier', async () => {
    const { library } = await fresh();
    calls = 0;
    slow = true;
    const first = library.getState().add([image('a.png')]);
    library.getState().remove('a.png');
    const last = library.getState().add([image('b.png')]);
    await Promise.all([first, last]);
    await vi.waitFor(() => expect(writes).toHaveLength(3));
    expect(settings.get('decor.library')).toEqual([image('b.png')]);
  });
});
