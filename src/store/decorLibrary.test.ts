import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * « Mes images » (`decorLibrary.ts`) : un réglage, `decor.library`, lu tel qu'il était avant les
 * collections (#663) et réécrit en entier à chaque changement. Le moteur simulé refuse, comme le
 * vrai, toute autre clé.
 */
const settings = new Map<string, unknown>();
const writes: unknown[] = [];
/** Écritures lentes : deux changements rapprochés ne doivent pas s'enregistrer dans le désordre. */
let slow = false;
/** Appels à l'écriture, finis ou non. */
let calls = 0;
vi.mock('@/lib/backend', async () => {
  const { refusingEngine } = await import('@/test/engineSettings');
  const engine = refusingEngine(settings);
  return {
    backend: {
      getSetting: engine.getSetting,
      setSetting: async (key: string, value: unknown) => {
        const count = Array.isArray(value) ? value.length : 0;
        // La première écriture demandée est la plus lente : sans file d'attente, elle arriverait
        // après les suivantes et l'état enregistré serait le premier, pas le dernier.
        const call = calls++;
        if (slow) await new Promise((resolve) => setTimeout(resolve, call === 0 ? 30 : 1));
        writes.push(count);
        await engine.setSetting(key, value);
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
