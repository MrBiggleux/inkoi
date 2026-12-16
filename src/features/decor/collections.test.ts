import { describe, expect, it } from 'vitest';
import {
  collectionsOf,
  estimatePrepared,
  filterLibrary,
  folderTags,
  imageName,
  indexLibrary,
  LOOSE,
  MAX_LIBRARY_IMAGES,
  pathWords,
  planImport,
  MAX_READ_IMAGES,
  readLibrary,
  samplePicks,
  suggestName,
  tagKey,
  type LibraryImage,
  type SourceImage,
} from './collections';

/** Écriture décomposée (NFD), comme dans un zip de macOS. */
const nfd = (text: string) => text.normalize('NFD');

describe('bibliothèque lue', () => {
  it('reprend telle quelle une bibliothèque d’avant les collections', () => {
    const before = [
      { id: 'a.png', name: 'Fougère', kind: 'png' },
      { id: 'b.svg', name: 'Étoile', kind: 'svg' },
    ];
    expect(readLibrary(before)).toEqual(before);
  });

  it('garde collection, étiquettes, empreinte et origine, et écarte ce qui est invalide', () => {
    const read = readLibrary([
      {
        id: 'a.png',
        name: 'Forme',
        kind: 'png',
        collection: '  Stickers  ',
        tags: ['Bleu', '', 7, 'Formes'],
        hash: '0123456789abcdef',
        origin: 'files',
      },
      { id: 'a.png', name: 'doublon', kind: 'png' },
      { id: 'b.png', name: 'sans', kind: 'png', hash: 'pas une empreinte', origin: 'ailleurs' },
      { id: '', name: 'vide', kind: 'png' },
      { id: 'c.gif', name: 'gif', kind: 'gif' },
      null,
    ]);
    expect(read).toEqual([
      {
        id: 'a.png',
        name: 'Forme',
        kind: 'png',
        collection: 'Stickers',
        tags: ['Bleu', 'Formes'],
        hash: '0123456789abcdef',
        origin: 'files',
      },
      { id: 'b.png', name: 'sans', kind: 'png' },
    ]);
    expect(readLibrary('pas une liste')).toEqual([]);
  });

  it('garde une réunion d’appareils au-delà du plafond d’un import, rien n’est coupé (#665)', () => {
    const many = Array.from({ length: MAX_LIBRARY_IMAGES + 10 }, (_, i) => ({
      id: `${i}.png`,
      name: String(i),
      kind: 'png',
    }));
    expect(readLibrary(many)).toHaveLength(MAX_LIBRARY_IMAGES + 10);
    // Une borne reste, celle du cœur : une valeur démesurée ne fige pas l'interface.
    const huge = Array.from({ length: MAX_READ_IMAGES + 1 }, (_, i) => ({
      id: `${i}.png`,
      name: '',
      kind: 'png',
    }));
    expect(readLibrary(huge)).toHaveLength(MAX_READ_IMAGES);
  });
});

describe('étiquettes tirées des dossiers', () => {
  it('une même clé pour le singulier, le pluriel, les accents et l’écriture décomposée', () => {
    expect(tagKey('Icone')).toBe(tagKey('Icones'));
    expect(tagKey('Icônes')).toBe(tagKey('icone'));
    expect(tagKey('Forme')).toBe(tagKey('Formes'));
    expect(tagKey(nfd('Numéros'))).toBe(tagKey('Numéros'));
    expect(tagKey('Bleu')).not.toBe(tagKey('Jaune'));
    // Un mot court garde son « s ».
    expect(tagKey('Bus')).toBe('bus');
  });

  it('coupe un chemin aux « / » et aux « _ », sans numéro d’ordre ni nombre seul', () => {
    expect(pathWords('Stickers_2-Bleu/2-Bleu_Formes')).toEqual([
      'Stickers',
      'Bleu',
      'Bleu',
      'Formes',
    ]);
    // Un nom de plusieurs mots reste une étiquette.
    expect(pathWords('7-Vert menthe/7-Vert  Menthe_Cadre photo')).toEqual([
      'Vert menthe',
      'Vert Menthe',
      'Cadre photo',
    ]);
    expect(pathWords('Stickers Titre/Stickers_0-Titres')).toEqual([
      'Stickers Titre',
      'Stickers',
      'Titres',
    ]);
    expect(pathWords('3-Jaune_Post-it')).toEqual(['Jaune', 'Post-it']);
    expect(pathWords(`2024/${nfd('Numéros')}/x/12 - /3 4`)).toEqual(['Numéros']);
  });

  it('une même clé pour l’espace et le trait d’union, et pour un pluriel mot par mot', () => {
    expect(tagKey('Cadre-photo')).toBe(tagKey('Cadre photo'));
    expect(tagKey('Cadres photos')).toBe(tagKey('cadre photo'));
    expect(tagKey('Vert Menthe')).toBe(tagKey('vert menthe'));
    expect(tagKey('Vert menthe')).not.toBe(tagKey('Vert anis'));
    expect(tagKey('Vert menthe')).not.toBe(tagKey('Vert'));
  });

  it('des couleurs et des types de plusieurs mots font chacun un seul groupe', () => {
    const folders = [
      ...Array.from({ length: 9 }, (_, i) => ({
        path: `Stickers_${i}-Vert menthe/${i}-Vert Menthe_Cadre photo`,
        count: 10,
      })),
      { path: 'Stickers_9-Vert menthe/9-Vert menthe_Cadre-photo', count: 10 },
      { path: 'Stickers_10-Vert anis/10-Vert anis_Cadre photo', count: 10 },
    ];
    const tags = folderTags(folders);
    const all = new Set([...tags.values()].flat());
    expect([...all].sort()).toEqual(['Cadre photo', 'Stickers', 'Vert anis', 'Vert menthe']);
    expect(tags.get('Stickers_9-Vert menthe/9-Vert menthe_Cadre-photo')).toEqual([
      'Stickers',
      'Vert menthe',
      'Cadre photo',
    ]);
  });

  it('des noms de dossiers irréguliers ne font pas deux groupes', () => {
    const tags = folderTags([
      { path: 'Stickers_2-Bleu/2-Bleu_Icones', count: 60 },
      { path: 'Stickers_3-Jaune/3-Jaune_Icone', count: 60 },
      { path: 'Stickers_4-Rouge/4-Rouge_Icones', count: 60 },
      { path: `Stickers_2-Bleu/2-Bleu_${nfd('Numéros')}`, count: 30 },
    ]);
    expect(tags.get('Stickers_2-Bleu/2-Bleu_Icones')).toEqual(['Stickers', 'Bleu', 'Icones']);
    // « Icone » prend l'écriture la plus portée.
    expect(tags.get('Stickers_3-Jaune/3-Jaune_Icone')).toEqual(['Stickers', 'Jaune', 'Icones']);
    expect(tags.get(`Stickers_2-Bleu/2-Bleu_${nfd('Numéros')}`)).toEqual([
      'Stickers',
      'Bleu',
      'Numéros',
    ]);
  });
});

/** Une bibliothèque de la forme du cas réel : couleurs × types, plus des titres et une image seule. */
function library(): LibraryImage[] {
  const images: LibraryImage[] = [{ id: 'seule.png', name: 'Fougère', kind: 'png' }];
  for (const [color, icon] of [
    ['Bleu', 'Icones'],
    ['Jaune', 'Icone'],
  ])
    for (const type of ['Formes', icon, 'Numéros'])
      for (let i = 1; i <= 3; i++)
        images.push({
          id: `${color}-${type}-${i}.png`,
          name: `${type} ${color} ${i}`,
          kind: 'png',
          collection: 'Stickers',
          tags: ['Stickers', color, type],
          origin: 'files',
        });
  images.push({
    id: 'titre.png',
    name: 'Titre 1',
    kind: 'png',
    collection: 'Stickers',
    tags: ['Stickers', 'Titres'],
    origin: 'files',
  });
  images.push({ id: 'pack.svg', name: 'Feuille', kind: 'svg', collection: 'Automne' });
  return images;
}

describe('rangement et filtre', () => {
  it('liste les collections, avec celles qui viennent de fichiers', () => {
    expect(collectionsOf(library(), 'fr')).toEqual({
      collections: [
        { name: 'Automne', count: 1, fromFiles: false },
        { name: 'Stickers', count: 19, fromFiles: true },
      ],
      loose: 1,
    });
  });

  it('retrouve les images par couleur, par type et par les deux', () => {
    const index = indexLibrary(library());
    const all = filterLibrary(index, { collection: null, tags: [], query: '' }, 'fr');
    expect(all.images).toHaveLength(21);
    const blue = filterLibrary(index, { collection: null, tags: [tagKey('Bleu')], query: '' });
    expect(blue.images).toHaveLength(9);
    // « Icone » et « Icones » : un seul groupe, toutes couleurs confondues.
    const icons = filterLibrary(index, { collection: null, tags: [tagKey('Icônes')], query: '' });
    expect(icons.images).toHaveLength(6);
    const both = filterLibrary(index, {
      collection: 'Stickers',
      tags: [tagKey('Jaune'), tagKey('Icones')],
      query: '',
    });
    expect(both.images.map((image) => image.id)).toEqual([
      'Jaune-Icone-1.png',
      'Jaune-Icone-2.png',
      'Jaune-Icone-3.png',
    ]);
  });

  it('ne propose que les étiquettes qui affinent encore le résultat', () => {
    const index = indexLibrary(library());
    const inCollection = filterLibrary(
      index,
      { collection: 'Stickers', tags: [], query: '' },
      'fr',
    );
    // « Stickers », portée par toutes les images de la collection, n'est pas proposée.
    expect(inCollection.tags.map((tag) => [tag.label, tag.count])).toEqual([
      ['Bleu', 9],
      ['Formes', 6],
      ['Icones', 6],
      ['Jaune', 9],
      ['Numéros', 6],
      ['Titres', 1],
    ]);
    const blue = filterLibrary(
      index,
      { collection: 'Stickers', tags: [tagKey('Bleu')], query: '' },
      'fr',
    );
    // L'étiquette choisie reste, pour pouvoir la retirer ; « Jaune » n'a plus rien à offrir.
    expect(blue.tags.map((tag) => tag.label)).toEqual(['Bleu', 'Formes', 'Icones', 'Numéros']);
  });

  it('cherche sans tenir compte des accents ni de la casse, dans le nom, la collection et les étiquettes', () => {
    const index = indexLibrary(library());
    const find = (query: string) =>
      filterLibrary(index, { collection: null, tags: [], query }).images.length;
    expect(find('NUMERO')).toBe(6);
    expect(find('numéros bleu')).toBe(3);
    expect(find(nfd('numéros'))).toBe(6);
    expect(find('fougere')).toBe(1);
    expect(find('automne')).toBe(1);
    expect(find('introuvable')).toBe(0);
  });

  it('isole les images sans collection', () => {
    const index = indexLibrary(library());
    const loose = filterLibrary(index, { collection: LOOSE, tags: [], query: '' });
    expect(loose.images.map((image) => image.id)).toEqual(['seule.png']);
  });

  it('filtre 5 000 images en quelques millisecondes', () => {
    const colors = ['Bleu', 'Jaune', 'Rouge', 'Vert', 'Rose', 'Violet', 'Orange', 'Gris'];
    const types = ['Formes', 'Icônes', 'Numéros', 'Post-it', 'Titres'];
    const many: LibraryImage[] = Array.from({ length: 5000 }, (_, i) => ({
      id: `${i}.png`,
      name: `${types[i % 5]} ${colors[i % 8]} ${i}`,
      kind: 'png',
      collection: 'Stickers',
      tags: ['Stickers', colors[i % 8], types[i % 5]],
    }));
    const index = indexLibrary(many);
    const start = performance.now();
    const found = filterLibrary(index, {
      collection: 'Stickers',
      tags: [tagKey('Bleu')],
      query: 'icone',
    });
    // Large marge : la mesure est dans docs/PERFORMANCE.md, ceci ne garde qu'un ordre de grandeur.
    expect(performance.now() - start).toBeLessThan(200);
    expect(found.images).toHaveLength(125);
  });
});

describe('plan d’un import', () => {
  const sources: SourceImage[] = [
    // Planches à la racine du dossier de couleur.
    { archive: 'A.zip', path: 'Stickers_2-Bleu/Planche_1.png', size: 1_500_000 },
    { archive: 'A.zip', path: 'Stickers_2-Bleu/Planche_2.png', size: 1_400_000 },
    { archive: 'A.zip', path: 'Stickers_2-Bleu/2-Bleu_Formes/Forme_Bleu_1.png', size: 14_000 },
    { archive: 'A.zip', path: 'Stickers_2-Bleu/2-Bleu_Formes/Forme_Bleu_2.png', size: 16_000 },
    { archive: 'A.zip', path: 'Stickers_2-Bleu/2-Bleu_Icones/Icone_Bleu_1.png', size: 20_000 },
    { archive: 'B.zip', path: 'Stickers_3-Jaune/3-Jaune_Icone/Icone_Jaune_1.png', size: 20_000 },
    { archive: 'B.zip', path: 'vrac.png', size: 9_000 },
    { archive: null, path: 'Dessin.png', size: 30_000 },
  ];

  it('range par dossier, compte, et tire les étiquettes du chemin', () => {
    const groups = planImport(sources);
    expect(groups.map((g) => [g.archive, g.folder, g.images.length, g.tags])).toEqual([
      ['A.zip', 'Stickers_2-Bleu', 2, ['Stickers', 'Bleu']],
      ['A.zip', 'Stickers_2-Bleu/2-Bleu_Formes', 2, ['Stickers', 'Bleu', 'Formes']],
      ['A.zip', 'Stickers_2-Bleu/2-Bleu_Icones', 1, ['Stickers', 'Bleu', 'Icones']],
      // Racine d'un zip, avant ses dossiers : seul le nom du zip peut dire quelque chose (ici, rien).
      ['B.zip', '', 1, []],
      ['B.zip', 'Stickers_3-Jaune/3-Jaune_Icone', 1, ['Stickers', 'Jaune', 'Icones']],
      [null, '', 1, []],
    ]);
    expect(groups[0].size).toBe(2_900_000);
  });

  it('range zips, dossiers et images en ordre naturel, quel que soit l’ordre de l’archive', () => {
    const shuffled: SourceImage[] = [
      'Post-it/Post-it_12.png',
      'Post-it/Post-it_3.png',
      'Post-it/Post-it_2.png',
      'Post-it/Post-it_13.png',
      'Post-it/Post-it_11.png',
      'Post-it/Post-it_1.png',
      'Stickers_5-Vert/a.png',
      'Stickers_10-Gris/a.png',
      'Stickers_4-Rouge/a.png',
    ].map((path) => ({ archive: 'B.zip', path, size: 1 }));
    shuffled.push({ archive: null, path: 'seule.png', size: 1 });
    shuffled.push({ archive: 'A 10.zip', path: 'x.png', size: 1 });
    shuffled.push({ archive: 'A 2.zip', path: 'x.png', size: 1 });
    const groups = planImport(shuffled);
    expect(groups.map((g) => [g.archive, g.folder])).toEqual([
      ['A 2.zip', ''],
      ['A 10.zip', ''],
      ['B.zip', 'Post-it'],
      ['B.zip', 'Stickers_4-Rouge'],
      ['B.zip', 'Stickers_5-Vert'],
      ['B.zip', 'Stickers_10-Gris'],
      // Les fichiers choisis seuls, en dernier.
      [null, ''],
    ]);
    expect(groups[2].images.map((i) => imageName(shuffled[i].path))).toEqual([
      'Post-it 1',
      'Post-it 2',
      'Post-it 3',
      'Post-it 11',
      'Post-it 12',
      'Post-it 13',
    ]);
  });

  it('reconnaît les planches : de grandes images au-dessus des dossiers d’images', () => {
    const groups = planImport(sources);
    expect(groups.map((g) => g.sheets)).toEqual([true, false, false, false, false, false]);
    // Des images de même poids que celles des sous-dossiers ne sont pas des planches.
    const same = planImport([
      { archive: 'A.zip', path: 'Lot/a.png', size: 15_000 },
      { archive: 'A.zip', path: 'Lot/Formes/b.png', size: 14_000 },
    ]);
    expect(same.map((g) => g.sheets)).toEqual([false, false]);
  });

  it('nomme une image d’après son fichier, et la collection d’après les zips', () => {
    expect(imageName('Stickers_2-Bleu/2-Bleu_Formes/Forme_Bleu_3.png')).toBe('Forme Bleu 3');
    expect(suggestName(['Stickers_Bleu-Jaune.zip', 'Stickers_Rouge-Vert.zip'])).toBe('Stickers');
    expect(suggestName(['Fleurs (2).zip'])).toBe('Fleurs');
    expect(suggestName(['a.zip', 'b.zip'])).toBe('a');
    expect(suggestName([])).toBe('');
  });
});

describe('place prise', () => {
  it('choisit un échantillon du plus léger au plus lourd', () => {
    const sizes = Array.from({ length: 100 }, (_, i) => (i * 37) % 100);
    const picks = samplePicks(sizes, 5);
    expect(picks).toHaveLength(5);
    expect(picks.map((i) => sizes[i])).toEqual([0, 25, 50, 74, 99]);
    expect(samplePicks([5, 1, 3], 12)).toEqual([1, 2, 0]);
  });

  it('estime entre deux mesures, et plafonne au-dessus de la plus lourde', () => {
    const points = [
      [10_000, 8_000],
      [100_000, 40_000],
      [1_000_000, 60_000],
    ] as const;
    expect(estimatePrepared(points, 10_000)).toBe(8_000);
    expect(estimatePrepared(points, 55_000)).toBe(24_000);
    expect(estimatePrepared(points, 5_000)).toBe(4_000);
    // Une planche de 5 Mo est ramenée à 800 px : elle ne pèse pas plus que la plus lourde mesurée.
    expect(estimatePrepared(points, 5_000_000)).toBe(60_000);
    expect(estimatePrepared([], 5_000)).toBe(0);
  });
});
