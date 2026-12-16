import { deflateSync, strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  bytesSource,
  entryPath,
  listZip,
  readZipImage,
  ZIP_LIMITS,
  ZipError,
  type ByteSource,
} from './zipSource';

/*
 * Zips fabriqués ici, octet par octet : le format est écrit à la main pour pouvoir mentir
 * (tailles annoncées, nombre d'entrées, chemins) et écrire du Zip64 sans fichier de 4 Go.
 */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

interface Entry {
  name: string | Uint8Array;
  data: Uint8Array;
  deflate?: boolean;
  /** Drapeau UTF-8 du zip (macOS ne le pose pas toujours). */
  utf8?: boolean;
  /** Taille décompressée annoncée, si elle ment. */
  announced?: number;
  encrypted?: boolean;
  /** Tailles et place dans un champ Zip64. */
  zip64?: boolean;
}

const le = (value: number, bytes: number) =>
  Uint8Array.from({ length: bytes }, (_, i) => Math.floor(value / 2 ** (8 * i)) % 256);
const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

function makeZip(entries: Entry[], options: { zip64?: boolean; count?: number } = {}) {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = typeof entry.name === 'string' ? strToU8(entry.name) : entry.name;
    const packed = entry.deflate ? deflateSync(entry.data) : entry.data;
    const size = entry.announced ?? entry.data.length;
    const flags = (entry.utf8 ? 0x0800 : 0) | (entry.encrypted ? 1 : 0);
    const method = entry.deflate ? 8 : 0;
    const local = join([
      le(0x04034b50, 4),
      le(20, 2),
      le(flags, 2),
      le(method, 2),
      le(0, 4),
      le(0, 4),
      le(packed.length, 4),
      le(size, 4),
      le(name.length, 2),
      le(0, 2),
      name,
    ]);
    const extra = entry.zip64
      ? join([le(1, 2), le(24, 2), le(size, 8), le(packed.length, 8), le(offset, 8)])
      : new Uint8Array(0);
    const big = entry.zip64 ? 0xffffffff : null;
    central.push(
      join([
        le(0x02014b50, 4),
        le(20, 2),
        le(20, 2),
        le(flags, 2),
        le(method, 2),
        le(0, 4),
        le(0, 4),
        le(big ?? packed.length, 4),
        le(big ?? size, 4),
        le(name.length, 2),
        le(extra.length, 2),
        le(0, 2),
        le(0, 2),
        le(0, 2),
        le(0, 4),
        le(big ?? offset, 4),
        name,
        extra,
      ]),
    );
    parts.push(local, packed);
    offset += local.length + packed.length;
  }
  const directory = join(central);
  const count = options.count ?? entries.length;
  const tail: Uint8Array[] = [];
  if (options.zip64) {
    tail.push(
      join([
        le(0x06064b50, 4),
        le(44, 8),
        le(45, 2),
        le(45, 2),
        le(0, 4),
        le(0, 4),
        le(count, 8),
        le(count, 8),
        le(directory.length, 8),
        le(offset, 8),
      ]),
      join([le(0x07064b50, 4), le(0, 4), le(offset + directory.length, 8), le(1, 4)]),
    );
  }
  tail.push(
    join([
      le(0x06054b50, 4),
      le(0, 2),
      le(0, 2),
      le(options.zip64 ? 0xffff : count, 2),
      le(options.zip64 ? 0xffff : count, 2),
      le(options.zip64 ? 0xffffffff : directory.length, 4),
      le(options.zip64 ? 0xffffffff : offset, 4),
      le(0, 2),
    ]),
  );
  return join([...parts, directory, ...tail]);
}

const code = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error instanceof ZipError ? error.code : 'autre';
  }
  return 'aucune';
};

/** Source qui note ce qui lui est demandé. */
function spy(bytes: Uint8Array): ByteSource & { read: ByteSource['read']; total: () => number } {
  let total = 0;
  return {
    size: bytes.length,
    read: async (start, end) => {
      const slice = bytes.subarray(Math.max(0, start), Math.min(bytes.length, end));
      total += slice.length;
      return slice;
    },
    total: () => total,
  };
}

describe('liste d’un zip d’images', () => {
  it('liste les images d’une archive ordinaire, compressées ou non', async () => {
    const zip = zipSync({
      'Lot/Formes/a.png': [PNG, { level: 0 }],
      'Lot/Formes/b.PNG': [new Uint8Array(5000).fill(7), { level: 6 }],
      'Lot/lisez-moi.txt': strToU8('bonjour'),
    });
    const source = bytesSource(zip);
    const listing = await listZip(source);
    expect(listing.images.map((image) => [image.path, image.size])).toEqual([
      ['Lot/Formes/a.png', PNG.length],
      ['Lot/Formes/b.PNG', 5000],
    ]);
    expect(await readZipImage(source, listing.images[0])).toEqual(PNG);
    expect(await readZipImage(source, listing.images[1])).toEqual(new Uint8Array(5000).fill(7));
  });

  it('ignore __MACOSX, .DS_Store, les fichiers cachés et ce qui n’est pas une image', async () => {
    const zip = makeZip([
      { name: 'Lot/a.png', data: PNG },
      { name: '__MACOSX/Lot/._a.png', data: PNG },
      { name: 'Lot/.DS_Store', data: PNG },
      { name: 'Lot/.cache/b.png', data: PNG },
      { name: 'Lot/', data: new Uint8Array(0) },
      { name: 'Lot/notes.pdf', data: PNG },
      { name: 'Lot/a.png', data: PNG },
    ]);
    const listing = await listZip(bytesSource(zip));
    expect(listing.images.map((image) => image.path)).toEqual(['Lot/a.png']);
  });

  it('lit les noms accentués d’un zip de macOS : UTF-8 décomposé, sans le drapeau', async () => {
    const name = 'Stickers_3-Jaune/3-Jaune_Numéros/Numéro_1.png'.normalize('NFD');
    expect(name).not.toBe(name.normalize('NFC'));
    const listing = await listZip(
      bytesSource(
        makeZip([
          { name, data: PNG },
          { name: `${name}.2.png`, data: PNG, utf8: true },
        ]),
      ),
    );
    expect(listing.images[0].path).toBe('Stickers_3-Jaune/3-Jaune_Numéros/Numéro_1.png');
    expect(listing.images[1].path.startsWith('Stickers_3-Jaune/3-Jaune_Numéros/')).toBe(true);
    // Un vrai nom en Latin-1 (octet 0xE9 seul, pas de l'UTF-8) reste lisible.
    expect(entryPath(Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x2e, 0x70, 0x6e, 0x67]))).toBe(
      'café.png',
    );
    expect(entryPath(strToU8('dossier\\image.png'))).toBe('dossier/image.png');
  });

  it('ne lit que le répertoire, puis l’image demandée, jamais toute l’archive', async () => {
    const filler = new Uint8Array(400_000).fill(9);
    const zip = makeZip([
      ...Array.from({ length: 20 }, (_, i) => ({ name: `Lot/${i}.png`, data: filler })),
      { name: 'Lot/petite.png', data: PNG },
    ]);
    const source = spy(zip);
    const listing = await listZip(source);
    expect(listing.images).toHaveLength(21);
    // 8 Mo d'archive : la liste ne lit que la fin du fichier.
    expect(zip.length).toBeGreaterThan(8_000_000);
    expect(source.total()).toBeLessThan(80_000);
    const before = source.total();
    expect(await readZipImage(source, listing.images[20])).toEqual(PNG);
    expect(source.total() - before).toBeLessThan(1_000);
  });

  it('lit une archive Zip64', async () => {
    const zip = makeZip(
      [
        { name: 'Lot/a.png', data: PNG, zip64: true },
        { name: 'Lot/b.png', data: new Uint8Array(3000).fill(5), deflate: true, zip64: true },
      ],
      { zip64: true },
    );
    const source = bytesSource(zip);
    const listing = await listZip(source);
    expect(listing.images.map((image) => [image.path, image.size])).toEqual([
      ['Lot/a.png', PNG.length],
      ['Lot/b.png', 3000],
    ]);
    expect(await readZipImage(source, listing.images[0])).toEqual(PNG);
    expect(await readZipImage(source, listing.images[1])).toEqual(new Uint8Array(3000).fill(5));
  });
});

describe('zip piégé', () => {
  it('refuse ce qui n’est pas un zip, ou un zip coupé', async () => {
    expect(await code(() => listZip(bytesSource(strToU8('pas une archive'))))).toBe('notZip');
    expect(await code(() => listZip(bytesSource(new Uint8Array(0))))).toBe('notZip');
    const zip = makeZip([{ name: 'a.png', data: PNG }]);
    expect(await code(() => listZip(bytesSource(zip.subarray(20))))).toBe('notZip');
  });

  it('refuse en entier une archive dont un chemin sort d’elle', async () => {
    for (const name of [
      '../../etc/passwd.png',
      'Lot/../../ailleurs.png',
      '/etc/image.png',
      'C:\\Windows\\image.png',
      'Lot\\..\\..\\image.png',
      '../autre.txt',
    ])
      expect(
        await code(() =>
          listZip(
            bytesSource(
              makeZip([
                { name: 'Lot/a.png', data: PNG },
                { name, data: PNG },
              ]),
            ),
          ),
        ),
        name,
      ).toBe('unsafePath');
  });

  it('refuse une archive qui annonce trop d’entrées, sans les parcourir', async () => {
    const zip = makeZip([{ name: 'a.png', data: PNG }], {
      zip64: true,
      count: ZIP_LIMITS.entries + 1,
    });
    expect(await code(() => listZip(bytesSource(zip)))).toBe('tooManyFiles');
    // Un nombre d'entrées mensonger, sous la borne : le répertoire s'arrête avant.
    const short = makeZip([{ name: 'a.png', data: PNG }], { count: 500 });
    expect(await code(() => listZip(bytesSource(short)))).toBe('notZip');
  });

  it('laisse de côté une image qui annonce une taille démesurée, sans la décompresser', async () => {
    const zip = makeZip([
      { name: 'Lot/a.png', data: PNG },
      { name: 'Lot/bombe.png', data: PNG, deflate: true, announced: 4_000_000_000 },
    ]);
    const listing = await listZip(bytesSource(zip));
    expect(listing.images.map((image) => image.path)).toEqual(['Lot/a.png']);
    expect(listing.tooLarge).toBe(1);
  });

  it('ne décompresse jamais plus que la taille annoncée', async () => {
    // 2 Mo de zéros annoncés pour 100 octets : l'image rendue s'arrête à 100.
    const zip = makeZip([
      { name: 'menteuse.png', data: new Uint8Array(2_000_000), deflate: true, announced: 100 },
    ]);
    const source = bytesSource(zip);
    const [image] = (await listZip(source)).images;
    expect(image.size).toBe(100);
    expect((await readZipImage(source, image)).length).toBe(100);
  });

  it('refuse une entrée chiffrée ou abîmée, sans arrêter les autres', async () => {
    const zip = makeZip([
      { name: 'chiffree.png', data: PNG, encrypted: true },
      { name: 'bonne.png', data: PNG },
      { name: 'abimee.png', data: new Uint8Array(3000).fill(5), deflate: true },
    ]);
    const source = bytesSource(zip);
    const { images } = await listZip(source);
    expect(await code(() => readZipImage(source, images[0]))).toBe('notZip');
    expect(await readZipImage(source, images[1])).toEqual(PNG);
    // Données remplacées par autre chose que du deflate.
    const broken = zip.slice();
    broken.fill(0xff, images[2].offset + 30 + 'abimee.png'.length, images[2].offset + 60);
    await expect(readZipImage(bytesSource(broken), images[2])).rejects.toBeTruthy();
    // En-tête écrasé : l'entrée ne se lit pas.
    const lost = zip.slice();
    lost.fill(0, images[1].offset, images[1].offset + 4);
    expect(await code(() => readZipImage(bytesSource(lost), images[1]))).toBe('notZip');
  });
});
