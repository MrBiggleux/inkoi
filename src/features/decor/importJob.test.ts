import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryImage } from './collections';

/*
 * Import d'une collection (`importJob.ts`) : zips fabriqués ici, moteur simulé qui refuse comme
 * le vrai un réglage hors liste, décodeur d'images simulé (jsdom n'en a pas). Chaque essai repart
 * d'un lancement neuf.
 */
const settings = new Map<string, unknown>();
const saved = new Map<string, Blob>();
/** Enregistrement qui échoue à partir de ce nombre de pièces jointes (disque plein). */
let failAfter = Infinity;
vi.mock('@/lib/backend', async () => {
  const { refusingEngine } = await import('@/test/engineSettings');
  return {
    backend: {
      ...refusingEngine(settings),
      saveAttachment: async (data: Blob, name: string) => {
        if (saved.size >= failAfter) throw { code: 'unavailable' };
        const id = `${String(saved.size + 1).padStart(4, '0')}.${name.split('.').pop()}`;
        saved.set(id, data);
        return id;
      },
    },
  };
});

/** « PNG » d'essai : signature, en-tête aux dimensions voulues, puis un contenu propre à l'image. */
function png(content: string, width = 700, height = 700) {
  const be = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be(13),
    ...strToU8('IHDR'),
    ...be(width),
    ...be(height),
    8,
    6,
    0,
    0,
    0,
    ...be(0),
    ...strToU8(content),
  ]);
}

// Décodeur simulé : une image dont le contenu dit « illisible » ne se décode pas.
const bytesOf = (blob: Blob) =>
  new Promise<Uint8Array>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
  });
vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
  const text = new TextDecoder('latin1').decode(await bytesOf(blob));
  if (text.includes('illisible')) throw new Error('décodage');
  return { width: 700, height: 700, close: () => undefined };
});
HTMLCanvasElement.prototype.getContext = (() => ({
  drawImage: () => undefined,
})) as unknown as HTMLCanvasElement['getContext'];
HTMLCanvasElement.prototype.toBlob = function (done: BlobCallback) {
  done(new Blob([new Uint8Array(300)], { type: 'image/png' }));
};

/** Zip de la forme du cas réel : couleurs, types, une planche à la racine du dossier de couleur. */
function stickers(colors: string[], perType = 3) {
  const files: Record<string, Uint8Array> = {};
  colors.forEach((color, c) => {
    const root = `Stickers_${c + 2}-${color}`;
    files[`${root}/Planche_${color}.png`] = png(`planche ${color} ${'x'.repeat(4000)}`, 3336, 4190);
    for (const type of ['Formes', c % 2 ? 'Icone' : 'Icones'])
      for (let i = 1; i <= perType; i++)
        files[`${root}/${c + 2}-${color}_${type}/${type}_${color}_${i}.png`] = png(
          `${type} ${color} ${i}`,
        );
    files[`__MACOSX/${root}/._Planche_${color}.png`] = strToU8('ressource');
    files[`${root}/.DS_Store`] = strToU8('finder');
  });
  return zipSync(files);
}
const file = (bytes: Uint8Array, name: string) =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type: 'application/zip' });

async function fresh() {
  vi.resetModules();
  // Modules rechargés : la langue des essais (`src/test/setup.ts`) est à reposer.
  const { useLanguageStore } = await import('@/store/language');
  useLanguageStore.setState({ language: 'fr' });
  const { useDecorImport, importSingle } = await import('./importJob');
  const { useDecorLibrary } = await import('@/store/decorLibrary');
  const { useToasts } = await import('@/store/toasts');
  const job = useDecorImport;
  /** Choisit des fichiers, puis importe les dossiers que l'aperçu coche d'office. */
  const run = async (files: File[], name?: string) => {
    await job.getState().choose(files);
    const plan = job.getState().plan!;
    const checked = plan.groups.filter((group) => !group.sheets).map((group) => group.id);
    return job.getState().start(checked, name ?? plan.name);
  };
  const library = () => useDecorLibrary.getState().images;
  const stored = () => (settings.get('decor.library') ?? []) as LibraryImage[];
  const messages = () => useToasts.getState().toasts.map((toast) => toast.message);
  return { job, run, library, stored, messages, importSingle, useDecorLibrary };
}

beforeEach(() => {
  settings.clear();
  saved.clear();
  failAfter = Infinity;
});

describe('import d’une collection de stickers', () => {
  it('dresse l’aperçu : dossiers, nombres, planches décochées, fichiers du système ignorés', async () => {
    const { job } = await fresh();
    await job
      .getState()
      .choose([
        file(stickers(['Bleu', 'Jaune']), 'Stickers_Bleu-Jaune.zip'),
        file(stickers(['Rouge']), 'Stickers_Rouge.zip'),
        new File(['notes'], 'notes.txt'),
      ]);
    const { phase, plan } = job.getState();
    expect(phase).toBe('preview');
    expect(plan!.name).toBe('Stickers');
    expect(plan!.ignored).toBe(1);
    expect(plan!.sources).toHaveLength(21);
    expect(plan!.groups.map((g) => [g.folder, g.images.length, g.sheets])).toEqual([
      ['Stickers_2-Bleu', 1, true],
      ['Stickers_2-Bleu/2-Bleu_Formes', 3, false],
      ['Stickers_2-Bleu/2-Bleu_Icones', 3, false],
      ['Stickers_3-Jaune', 1, true],
      ['Stickers_3-Jaune/3-Jaune_Formes', 3, false],
      ['Stickers_3-Jaune/3-Jaune_Icone', 3, false],
      ['Stickers_2-Rouge', 1, true],
      ['Stickers_2-Rouge/2-Rouge_Formes', 3, false],
      ['Stickers_2-Rouge/2-Rouge_Icones', 3, false],
    ]);
    // Rien n'est encore écrit.
    expect(saved.size).toBe(0);
  });

  it('importe plusieurs zips en une fois, dans une collection, avec les étiquettes des dossiers', async () => {
    const { run, library, stored, messages } = await fresh();
    const report = await run([
      file(stickers(['Bleu', 'Jaune']), 'Stickers_Bleu-Jaune.zip'),
      file(stickers(['Rouge']), 'Stickers_Rouge.zip'),
    ]);
    expect(report).toMatchObject({ collection: 'Stickers', added: 18, duplicates: 0, failed: 0 });
    expect(library()).toHaveLength(18);
    // Chaque pièce jointe écrite est dans la bibliothèque, et la bibliothèque est enregistrée.
    expect(
      library()
        .map((image) => image.id)
        .sort(),
    ).toEqual([...saved.keys()].sort());
    expect(stored()).toEqual(library());
    expect(library()[0]).toMatchObject({
      name: 'Formes Bleu 1',
      kind: 'png',
      collection: 'Stickers',
      tags: ['Stickers', 'Bleu', 'Formes'],
      origin: 'files',
    });
    expect(library()[0].hash).toMatch(/^[0-9a-f]{16}$/);
    // « Icone » et « Icones » : une seule étiquette.
    const icons = new Set(
      library()
        .filter((image) => image.name.startsWith('Icone'))
        .map((image) => image.tags![2]),
    );
    expect([...icons]).toEqual(['Icones']);
    expect(messages()).toEqual(['18 images ajoutées à « Stickers ».']);
  });

  it('range la bibliothèque en ordre naturel et garde les étiquettes de plusieurs mots', async () => {
    const { run, library } = await fresh();
    // Ordre de l'archive quelconque, comme dans un vrai zip.
    const files: Record<string, Uint8Array> = {};
    for (const [folder, numbers] of [
      ['Stickers_5-Vert menthe/5-Vert menthe_Cadre-photo', [12, 3, 2]],
      ['Stickers_4-Vert anis/4-Vert Anis_Cadre photo', [10, 1, 2]],
    ] as const)
      for (const n of numbers) files[`${folder}/Cadre_${n}.png`] = png(`${folder} ${n}`);
    await run([file(zipSync(files), 'Lot.zip')]);
    expect(library().map((image) => [image.name, image.tags])).toEqual([
      ['Cadre 1', ['Stickers', 'Vert anis', 'Cadre photo']],
      ['Cadre 2', ['Stickers', 'Vert anis', 'Cadre photo']],
      ['Cadre 10', ['Stickers', 'Vert anis', 'Cadre photo']],
      ['Cadre 2', ['Stickers', 'Vert menthe', 'Cadre photo']],
      ['Cadre 3', ['Stickers', 'Vert menthe', 'Cadre photo']],
      ['Cadre 12', ['Stickers', 'Vert menthe', 'Cadre photo']],
    ]);
  });

  it('réimporter le même zip ne fait pas de doublon et n’écrit aucun fichier', async () => {
    const { run, library } = await fresh();
    const zip = stickers(['Bleu']);
    await run([file(zip, 'Stickers_Bleu.zip')]);
    expect(saved.size).toBe(6);
    const again = await run([file(zip, 'Stickers_Bleu.zip')]);
    expect(again).toMatchObject({ added: 0, duplicates: 6, failed: 0 });
    expect(saved.size).toBe(6);
    expect(library()).toHaveLength(6);
  });

  it('un même fichier présent deux fois dans l’import n’entre qu’une fois', async () => {
    const { run, library } = await fresh();
    const zip = zipSync({ 'Lot/A/x.png': png('pareil'), 'Lot/B/y.png': png('pareil') });
    const report = await run([file(zip, 'Lot.zip')]);
    expect(report).toMatchObject({ added: 1, duplicates: 1 });
    expect(library()).toHaveLength(1);
  });

  it('un zip importé plus tard rejoint la collection du même nom', async () => {
    const { run, library } = await fresh();
    await run([file(stickers(['Bleu']), 'Stickers_Bleu.zip')], 'Mes stickers');
    await run([file(stickers(['Jaune']), 'Stickers_Jaune.zip')], 'Mes stickers');
    expect(new Set(library().map((image) => image.collection))).toEqual(new Set(['Mes stickers']));
    expect(library()).toHaveLength(12);
  });

  it('une image illisible est comptée et dite, elle n’arrête pas le reste', async () => {
    const { run, library, messages } = await fresh();
    const zip = zipSync({
      'Lot/a.png': png('a'),
      'Lot/b.png': png('illisible'),
      'Lot/c.svg': strToU8('<html>pas un svg</html>'),
      'Lot/d.svg': strToU8(
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>x</script><rect width="1" height="1"/></svg>',
      ),
      'Lot/e.png': png('e'),
    });
    const report = await run([file(zip, 'Lot.zip')]);
    expect(report).toMatchObject({ added: 3, failed: 2 });
    expect(library().map((image) => [image.name, image.kind])).toEqual([
      ['a', 'png'],
      ['d', 'svg'],
      ['e', 'png'],
    ]);
    // Le SVG gardé est assaini.
    const svg = new TextDecoder().decode(await bytesOf(saved.get(library()[1].id)!));
    expect(svg).not.toMatch(/script|onload/);
    expect(svg).toContain('<rect');
    expect(messages()[0]).toBe(
      '3 images ajoutées à « Lot ». 2 images illisibles ont été laissées de côté.',
    );
    // Une image refusée n'est pas prise pour un doublon au prochain import.
    const again = await run([file(zip, 'Lot.zip')]);
    expect(again).toMatchObject({ added: 0, duplicates: 3, failed: 2 });
  });

  it('un arrêt en cours de route ne laisse aucune image enregistrée hors de la bibliothèque', async () => {
    const { job, run, library, stored } = await fresh();
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 80; i++) files[`Lot/${i}.png`] = png(`image ${i}`);
    const stop = job.subscribe((state) => {
      if (state.phase === 'running' && !state.cancelling && state.progress.done >= 16)
        state.cancel();
    });
    const report = await run([file(zipSync(files), 'Lot.zip')]);
    stop();
    expect(report!.cancelled).toBe(true);
    expect(report!.added).toBeGreaterThan(0);
    expect(report!.added).toBeLessThan(80);
    expect(library()).toHaveLength(report!.added);
    expect(
      library()
        .map((image) => image.id)
        .sort(),
    ).toEqual([...saved.keys()].sort());
    expect(stored()).toEqual(library());
    expect(job.getState().phase).toBe('idle');
  });

  it('pendant un import long, la bibliothèque enregistrée avance avant la fin', async () => {
    const { job, run, stored } = await fresh();
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 80; i++) files[`Lot/${i}.png`] = png(`image ${i}`);
    // Archive écrite avant de toucher à l'horloge (le zip date ses entrées).
    const zip = file(zipSync(files), 'Lot.zip');
    // L'horloge avance d'une demi-seconde à chaque lecture : l'enregistrement d'une seconde à
    // l'autre se déclenche pendant l'import, sans attendre de vraies secondes.
    const start = Date.now();
    let clock = start;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 500));
    // Ce qui est enregistré à chaque avancement : ce qu'une fermeture brutale laisserait.
    const seen: number[] = [];
    const stop = job.subscribe((state) => {
      if (state.phase === 'running') seen.push(stored().length);
    });
    let report;
    try {
      report = await run([zip]);
    } finally {
      stop();
      now.mockRestore();
    }
    expect(report).toMatchObject({ added: 80 });
    // Avant la fin, la bibliothèque enregistrée avait déjà des images, et pas encore toutes.
    expect(seen.some((count) => count > 0 && count < 80)).toBe(true);
    expect(stored()).toHaveLength(80);
  });

  it('une panne du moteur arrête l’import et garde ce qui est déjà enregistré', async () => {
    const { run, library, stored, messages } = await fresh();
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 40; i++) files[`Lot/${i}.png`] = png(`image ${i}`);
    failAfter = 20;
    const report = await run([file(zipSync(files), 'Lot.zip')]);
    expect(report!.error).toEqual({ code: 'unavailable' });
    expect(saved.size).toBe(20);
    expect(
      library()
        .map((image) => image.id)
        .sort(),
    ).toEqual([...saved.keys()].sort());
    expect(stored()).toEqual(library());
    expect(messages()[0]).toContain('Import interrompu');
  });

  it('au-delà du plafond, rien ne commence : pas de coupe en silence', async () => {
    const { job, run, useDecorLibrary } = await fresh();
    const { MAX_LIBRARY_IMAGES } = await import('./collections');
    settings.set(
      'decor.library',
      Array.from({ length: MAX_LIBRARY_IMAGES - 3 }, (_, i) => ({
        id: `ancienne-${i}.png`,
        name: `Ancienne ${i}`,
        kind: 'png',
      })),
    );
    await useDecorLibrary.getState().load();
    const report = await run([file(stickers(['Bleu']), 'Stickers_Bleu.zip')]);
    expect(report).toBeNull();
    expect(saved.size).toBe(0);
    expect(useDecorLibrary.getState().images).toHaveLength(MAX_LIBRARY_IMAGES - 3);
    // L'aperçu reste ouvert : l'utilisateur réduit son choix.
    expect(job.getState().phase).toBe('preview');
    const [first] = job.getState().plan!.groups.filter((group) => !group.sheets);
    expect(await job.getState().start([first.id], 'Stickers')).toMatchObject({ added: 3 });
  });

  it('refuse proprement un zip piégé, et importe les autres', async () => {
    const { job } = await fresh();
    const trap = zipSync({ 'Lot/a.png': png('a'), '../../hors.png': png('b') });
    await job
      .getState()
      .choose([
        file(trap, 'piege.zip'),
        file(strToU8('pas un zip'), 'faux.zip'),
        file(stickers(['Bleu']), 'Stickers_Bleu.zip'),
      ]);
    const plan = job.getState().plan!;
    expect(plan.refused).toEqual([
      { name: 'piege.zip', code: 'unsafePath' },
      { name: 'faux.zip', code: 'notZip' },
    ]);
    expect(plan.sources).toHaveLength(7);
  });

  it('estime la place prise à partir de quelques images préparées', async () => {
    const { job } = await fresh();
    await job.getState().choose([file(stickers(['Bleu']), 'Stickers_Bleu.zip')]);
    await vi.waitFor(() => expect(job.getState().estimate).not.toBeNull());
    // Le décodeur simulé rend 300 octets par image redessinée.
    expect(job.getState().estimate!.every(([, prepared]) => prepared === 300)).toBe(true);
    expect(saved.size).toBe(0);
  });
});

describe('image importée seule', () => {
  it('reste hors collection, et le même fichier rend l’image déjà gardée', async () => {
    const { importSingle, library } = await fresh();
    const image = () =>
      new File([png('fougère') as Uint8Array<ArrayBuffer>], 'Ma_fougère.png', {
        type: 'image/png',
      });
    const id = await importSingle(image(), 'Image');
    expect(library()).toEqual([
      { id, name: 'Ma fougère', kind: 'png', hash: expect.stringMatching(/^[0-9a-f]{16}$/) },
    ]);
    expect(await importSingle(image(), 'Image')).toBe(id);
    expect(saved.size).toBe(1);
  });
});
