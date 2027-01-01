import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from './tokens';

/*
 * Import d'apparence (`packActions.ts`) : un thème seul est un choix explicite (`chooseTheme`),
 * et les thèmes d'un pack s'ajoutent à ceux du profil, lus d'abord.
 */
const settings = new Map<string, unknown>();
/** Réglages dont la lecture échoue. */
const unreadable = new Set<string>();
/** Pièces jointes écrites par un import (images d'un pack), relues par un export. */
const attachments = new Map<string, Blob>();
vi.mock('@/lib/backend', async () => {
  const { refusingEngine } = await import('@/test/engineSettings');
  const engine = refusingEngine(settings);
  return {
    backend: {
      ...engine,
      getSetting: async (key: string) => {
        if (unreadable.has(key)) throw { code: 'unavailable' };
        return engine.getSetting(key);
      },
      saveAttachment: async (data: Blob, name: string) => {
        const id = `${String(attachments.size + 1).padStart(4, '0')}.${name.split('.').pop()}`;
        attachments.set(id, data);
        return id;
      },
      attachmentUrl: async (id: string) => `piece:${id}`,
    },
  };
});
// L'export relit chaque image par son adresse.
const blobBytes = (blob: Blob) =>
  new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });
vi.stubGlobal('fetch', async (url: string) => {
  const found = attachments.get(url.replace('piece:', ''));
  return { ok: !!found, arrayBuffer: () => blobBytes(found!) };
});
let picked: File | null = null;
const saveFile = vi.fn(async (_name: string, _data: Blob) => false);
vi.mock('@/lib/files', () => ({
  pickFile: async () => picked,
  saveFile: (name: string, data: Blob) => saveFile(name, data),
}));

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

const { PRESETS } = await import('./tokens');
const { buildPack, readPack } = await import('./packs');
const preset = (id: string): Theme => ({ ...PRESETS.find((p) => p.id === id)! });

/** Envoie les écritures en attente du lancement en cours (`flushPendingSaves`). */
let flushWrites = () => {};

/** Nouveau lancement : magasin rechargé, réglages pas encore lus. */
async function fresh() {
  vi.resetModules();
  const { useThemeStore } = await import('@/store/theme');
  flushWrites = (await import('@/lib/hooks')).flushPendingSaves;
  const { useLanguageStore } = await import('@/store/language');
  useLanguageStore.setState({ language: 'fr' });
  const { importAppearance, exportPack } = await import('./packActions');
  const { useDecorLibrary } = await import('@/store/decorLibrary');
  const { useToasts } = await import('@/store/toasts');
  const { t, describeError } = await import('@/i18n');
  const messages = () => useToasts.getState().toasts.map((m) => `${m.kind} : ${m.message}`);
  const refusal = `error : ${t('appearance.packs.errors.personalUnreadable')}`;
  /** Erreur réelle du moteur, telle que l'interface la décrit. */
  const engineError = `error : ${describeError({ code: 'unavailable' })}`;
  return {
    store: useThemeStore,
    library: useDecorLibrary,
    importAppearance,
    exportPack,
    messages,
    refusal,
    engineError,
  };
}

beforeEach(() => {
  settings.clear();
  unreadable.clear();
  attachments.clear();
  saveFile.mockReset();
  saveFile.mockResolvedValue(false);
  localStorage.clear();
  settings.set('ui.onboarding', { seenVersion: '0.1.0', releaseNotes: true });
});

/*
 * Le thème s'écrit 300 ms après le geste (`delayedWrite`), et les réglages sont communs aux essais :
 * sans cet envoi, l'écriture en attente d'un essai terminé retombait dans les réglages d'un essai
 * suivant (échec sur une machine lente, où un thème importé plus tôt remplaçait celui de l'essai).
 */
afterEach(async () => {
  flushWrites();
  flushWrites = () => {};
  // Les écritures envoyées sont asynchrones : on les laisse arriver avant l'essai suivant.
  await new Promise((resolve) => setTimeout(resolve, 0));
});

describe('import d’apparence', () => {
  it('thème seul, sombre, sous un système clair : appliqué, et le suivi du système s’arrête', async () => {
    settings.set('ui.theme', preset('pivoine'));
    const { store, importAppearance } = await fresh();
    await store.getState().load();
    expect(store.getState().followSystem).toBe(true);
    const theme = { ...preset('ardoise'), id: 'custom', name: 'Importé' };
    picked = new File([JSON.stringify(theme)], 'importe.inkoi-theme.json');
    await importAppearance();
    expect(store.getState()).toMatchObject({ theme: { name: 'Importé' }, followSystem: false });
    expect(settings.get('ui.followSystem')).toBe(false);
  });

  it('pack importé avant la lecture des réglages : ses thèmes s’ajoutent à ceux du profil', async () => {
    const mine: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', [structuredClone(mine)]);
    const { store, importAppearance } = await fresh();
    expect(store.getState().loaded).toBe(false);
    const shared = { ...preset('nenuphar'), id: 'perso-x', name: 'Partagé' };
    const bytes = buildPack({
      name: 'Pack',
      theme: shared,
      themes: [shared],
      looks: [],
      images: [],
    });
    picked = new File([bytes as Uint8Array<ArrayBuffer>], 'pack.inkoi-pack');
    await importAppearance();
    await vi.waitFor(() => expect((settings.get('ui.themes') as Theme[]).length).toBe(2));
    const list = settings.get('ui.themes') as Theme[];
    expect(list[0]).toMatchObject({ id: 'perso-1', name: 'Bureau' });
    expect(list[1]).toMatchObject({ name: 'Partagé', palette: 'nenuphar' });
    expect(store.getState().theme.id).toBe(list[1].id);
  });

  it('pack importé avec une liste de thèmes illisible : rien n’est importé, et c’est dit', async () => {
    const mine: Theme = { ...preset('brume'), id: 'perso-1', name: 'Bureau' };
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', [structuredClone(mine)]);
    unreadable.add('ui.themes');
    const { store, importAppearance, messages, refusal } = await fresh();
    const shared = { ...preset('nenuphar'), id: 'perso-x', name: 'Partagé' };
    const bytes = buildPack({
      name: 'Pack',
      theme: shared,
      themes: [shared],
      looks: [],
      images: [],
    });
    picked = new File([bytes as Uint8Array<ArrayBuffer>], 'pack.inkoi-pack');
    await importAppearance();
    expect(messages()).toEqual([refusal]);
    expect(settings.get('ui.themes')).toEqual([mine]);
    expect(store.getState().theme.id).toBe('pivoine');

    // Lisible ensuite : le même import passe.
    unreadable.clear();
    await importAppearance();
    await vi.waitFor(() => expect((settings.get('ui.themes') as Theme[]).length).toBe(2));
  });

  it('export avec une liste de thèmes illisible : pas de pack sans eux, et c’est dit', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', [{ ...preset('brume'), id: 'perso-1', name: 'Bureau' }]);
    unreadable.add('ui.themes');
    const { store, exportPack, messages, refusal } = await fresh();
    await store
      .getState()
      .load()
      .catch(() => {});
    await exportPack();
    expect(saveFile).not.toHaveBeenCalled();
    expect(messages()).toEqual([refusal]);
  });

  it('lecture du thème en échec : import et export disent l’erreur réelle, pas la liste', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    unreadable.add('ui.theme');
    const { importAppearance, exportPack, messages, engineError } = await fresh();
    const shared = { ...preset('nenuphar'), id: 'perso-x', name: 'Partagé' };
    const bytes = buildPack({
      name: 'Pack',
      theme: shared,
      themes: [shared],
      looks: [],
      images: [],
    });
    picked = new File([bytes as Uint8Array<ArrayBuffer>], 'pack.inkoi-pack');
    await importAppearance();
    await exportPack();
    expect(messages()).toEqual([engineError, engineError]);
    expect(settings.get('ui.themes')).toEqual([]);
    expect(saveFile).not.toHaveBeenCalled();
  });
});

/** PNG d'essai, tous différents (signature, puis deux octets). */
const png = (i: number) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, i & 255, i >> 8]);
const images = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    name: `Image ${i + 1}`,
    kind: 'png' as const,
    data: png(i),
  }));
const packFile = (bytes: Uint8Array, name = 'pack.inkoi-pack') =>
  new File([bytes as Uint8Array<ArrayBuffer>], name);
/** Pack que l'export a écrit, relu. */
const exported = async () =>
  readPack(new Uint8Array(await blobBytes(saveFile.mock.calls.at(-1)![1])));

describe('packs et collections d’images (#663)', () => {
  it('un pack sans thème garde le thème en place, et range ses images dans une collection', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    const { store, library, importAppearance, messages } = await fresh();
    await store.getState().load();
    picked = packFile(
      buildPack({ name: 'Automne', theme: null, themes: [], looks: [], images: images(3) }),
    );
    await importAppearance();
    expect(store.getState().theme.id).toBe('pivoine');
    expect(settings.get('ui.theme')).toMatchObject({ id: 'pivoine' });
    expect(library.getState().images.map((i) => [i.name, i.collection])).toEqual([
      ['Image 1', 'Automne'],
      ['Image 2', 'Automne'],
      ['Image 3', 'Automne'],
    ]);
    expect(attachments.size).toBe(3);
    expect(messages()).toEqual([
      'success : « Automne » importé : 0 thème(s), 0 style(s), 3 image(s)',
    ]);
  });

  it('un pack avec thème l’applique comme avant, ses images restent sans collection', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    const { store, library, importAppearance } = await fresh();
    const shared = { ...preset('nenuphar'), id: 'perso-x', name: 'Partagé' };
    picked = packFile(
      buildPack({ name: 'Pack', theme: shared, themes: [shared], looks: [], images: images(2) }),
    );
    await importAppearance();
    expect(store.getState().theme).toMatchObject({ name: 'Partagé', palette: 'nenuphar' });
    expect(library.getState().images.map((i) => i.collection)).toEqual([undefined, undefined]);
  });

  it('importe plus de 200 images sans en couper, et sans doublon au réimport', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    const { library, importAppearance } = await fresh();
    const bytes = buildPack({
      name: 'Grand',
      theme: null,
      themes: [],
      looks: [],
      images: images(260),
    });
    picked = packFile(bytes);
    await importAppearance();
    expect(library.getState().images).toHaveLength(260);
    expect((settings.get('decor.library') as unknown[]).length).toBe(260);
    picked = packFile(bytes);
    await importAppearance();
    expect(library.getState().images).toHaveLength(260);
    expect(attachments.size).toBe(260);
  });

  it('un pack plus gros que la place restante n’importe rien, et le dit', async () => {
    const { MAX_LIBRARY_IMAGES } = await import('@/features/decor/collections');
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    settings.set(
      'decor.library',
      Array.from({ length: MAX_LIBRARY_IMAGES - 2 }, (_, i) => ({
        id: `ancienne-${i}.png`,
        name: `Ancienne ${i}`,
        kind: 'png',
      })),
    );
    const { store, library, importAppearance, messages } = await fresh();
    const shared = { ...preset('nenuphar'), id: 'perso-x', name: 'Partagé' };
    picked = packFile(
      buildPack({ name: 'Pack', theme: shared, themes: [shared], looks: [], images: images(3) }),
    );
    await importAppearance();
    expect(messages()).toEqual([
      'error : Ce pack compte 3 images et la bibliothèque ne peut plus en recevoir que 2 : rien n’est importé.',
    ]);
    expect(attachments.size).toBe(0);
    expect(library.getState().images).toHaveLength(MAX_LIBRARY_IMAGES - 2);
    expect(store.getState().theme.id).toBe('pivoine');
    expect(settings.get('ui.themes')).toEqual([]);
  });

  it('l’export laisse de côté les collections importées de fichiers, sauf si on les coche', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    const entries = [
      { id: 'seule.png', name: 'Fougère', kind: 'png' },
      { id: 'pack.png', name: 'Feuille', kind: 'png', collection: 'Automne', tags: ['Orange'] },
      {
        id: 'achat.png',
        name: 'Forme Bleu 1',
        kind: 'png',
        collection: 'Stickers',
        tags: ['Bleu', 'Formes'],
        hash: '0123456789abcdef',
        origin: 'files',
      },
    ];
    settings.set('decor.library', entries);
    entries.forEach((entry, i) => attachments.set(entry.id, new Blob([png(i)])));
    saveFile.mockResolvedValue(true);
    const { exportPack, messages } = await fresh();

    await exportPack();
    expect((await exported()).images.map((image) => image.name)).toEqual(['Fougère', 'Feuille']);
    expect(messages()).toEqual(['success : Pack exporté, avec 2 images']);

    await exportPack(['Stickers']);
    const chosen = await exported();
    // Les images sans collection suivent toujours ; « Automne », décochée, reste.
    expect(chosen.images.map((image) => image.name)).toEqual(['Fougère', 'Forme Bleu 1']);
    expect(chosen.images[1]).toMatchObject({
      collection: 'Stickers',
      tags: ['Bleu', 'Formes'],
      hash: '0123456789abcdef',
    });
    // L'origine ne voyage pas : elle dit d'où l'image est venue sur cet appareil.
    expect(chosen.images[1]).not.toHaveProperty('origin');
  });

  it('l’export ne coupe plus à 200 images, et compte celles qui manquent', async () => {
    settings.set('ui.theme', preset('pivoine'));
    settings.set('ui.themes', []);
    const entries = Array.from({ length: 230 }, (_, i) => ({
      id: `${i}.png`,
      name: `Image ${i}`,
      kind: 'png',
    }));
    settings.set('decor.library', entries);
    // La dernière n'a plus son fichier.
    entries.slice(0, 229).forEach((entry, i) => attachments.set(entry.id, new Blob([png(i)])));
    saveFile.mockResolvedValue(true);
    const { exportPack, messages } = await fresh();
    await exportPack();
    expect((await exported()).images).toHaveLength(229);
    expect(messages()).toEqual([
      'info : Pack exporté avec 229 image(s). 1 image(s) illisible(s) ou trop lourde(s) n’y sont pas.',
    ]);
  });
});
