import { foldTerms, foldText } from '@/lib/fold';

/**
 * Collections de « Mes images » (#663) : rangement, étiquettes tirées des dossiers, filtre et
 * recherche. Logique pure, testée (`collections.test.ts`).
 *
 * Une image garde, en plus de son nom, la **collection** qui l'a apportée (un import), des
 * **étiquettes** tirées du chemin de son dossier, l'**empreinte** de son fichier d'origine (un
 * réimport ne fait pas de doublon) et son **origine** (`files` : importée d'un zip ou d'un lot de
 * fichiers, donc souvent sous licence personnelle, et hors des packs exportés par défaut). Tous
 * ces champs sont facultatifs : une bibliothèque d'avant #663 se lit telle quelle, sans migration.
 *
 * Rien ici n'est propre à un vendeur : les étiquettes ne viennent que des noms de dossiers.
 */

/** Images dans la bibliothèque, au plus. Au-delà, un import le dit avant de commencer. */
export const MAX_LIBRARY_IMAGES = 5000;
/** Étiquettes par image, et longueur d'une étiquette ou d'un nom de collection. */
export const MAX_TAGS = 6;
export const MAX_LABEL = 40;
export const MAX_NAME = 60;

/** Image de décoration gardée pour être reposée (#92) : pièce jointe, SVG assaini ou PNG. */
export interface LibraryImage {
  /** Pièce jointe. */
  id: string;
  name: string;
  kind: 'svg' | 'png';
  /** Collection (un import) ; absente : image ajoutée seule. */
  collection?: string;
  /** Étiquettes tirées du chemin des dossiers. */
  tags?: string[];
  /** Empreinte du fichier d'origine : le même fichier n'entre pas deux fois. */
  hash?: string;
  /** `files` : venue d'un zip ou d'un lot de fichiers, hors des packs exportés par défaut. */
  origin?: 'files';
}

/**
 * Changement de la bibliothèque, appliqué par le cœur (`decor_library_change`, #665) à la
 * bibliothèque du moment, pas une liste réécrite en entier : un passage de synchronisation entre
 * deux écritures n'efface rien, et un retrait est daté pour ne pas revenir d'un autre appareil.
 */
export type LibraryChange =
  | { op: 'add'; images: LibraryImage[] }
  | { op: 'remove'; ids: string[] }
  | { op: 'renameCollection'; from: string; to: string }
  | { op: 'removeCollection'; name: string };

/** Bibliothèque après un changement, et nombre d'images ajoutées. */
export interface LibraryChanged {
  images: LibraryImage[];
  added: number;
}

/**
 * Images lues, au plus. La synchronisation (#665) réunit les bibliothèques de plusieurs appareils
 * sans rien couper : la réunion peut dépasser le plafond d'un import, et tout reste affiché. Le
 * cœur ne garde pas plus d'entrées que cela (`MAX_ENTRIES`, `decor_library.rs`).
 */
export const MAX_READ_IMAGES = 100_000;

/** Texte gardé : sans caractère de contrôle, espaces réduites, borné. */
const text = (value: unknown, max: number) =>
  typeof value === 'string'
    ? value
        .replace(/[\p{Cc}\s]+/gu, ' ')
        .trim()
        .slice(0, max)
    : '';

/**
 * Bibliothèque lue (réglage `decor.library`) : entrées invalides retirées, champs bornés. Les
 * entrées d'avant #663 (`id`, `name`, `kind`) passent telles quelles.
 */
export function readLibrary(value: unknown): LibraryImage[] {
  const images: LibraryImage[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(value) ? value : []) {
    const i = (entry ?? {}) as Record<string, unknown>;
    if (typeof i.id !== 'string' || !i.id || seen.has(i.id)) continue;
    if (typeof i.name !== 'string' || (i.kind !== 'svg' && i.kind !== 'png')) continue;
    seen.add(i.id);
    const image: LibraryImage = { id: i.id, name: i.name, kind: i.kind };
    const collection = text(i.collection, MAX_NAME);
    if (collection) image.collection = collection;
    const tags = (Array.isArray(i.tags) ? i.tags : [])
      .map((tag) => text(tag, MAX_LABEL))
      .filter(Boolean)
      .slice(0, MAX_TAGS);
    if (tags.length) image.tags = tags;
    if (typeof i.hash === 'string' && /^[0-9a-f]{8,64}$/.test(i.hash)) image.hash = i.hash;
    if (i.origin === 'files') image.origin = 'files';
    images.push(image);
    if (images.length >= MAX_READ_IMAGES) break;
  }
  return images;
}

/* ── Étiquettes ──────────────────────────────────────────────────────── */

/**
 * Clé d'une étiquette : sans casse ni accents (`foldText`, la règle de tout ce qui cherche), et
 * sans le « s » d'un pluriel, mot par mot. « Icone », « Icones » et « Icônes » ne font qu'un
 * groupe, comme « Numéros » écrit en NFD (zip de macOS) et en NFC. `foldText` ramène aussi le
 * trait d'union à une espace : « Cadre-photo » et « Cadre photo » ont la même clé.
 */
export function tagKey(label: string): string {
  return foldText(label)
    .trim()
    .split(' ')
    .map((word) => (word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word))
    .join(' ');
}

/**
 * Étiquettes possibles d'un chemin de dossiers : ses morceaux, coupés aux « / » et aux « _ »
 * seulement. Un nom de plusieurs mots reste une étiquette (« Vert menthe », « Cadre photo ») ;
 * la recherche, elle, trouve chacun de ses mots. Chaque morceau perd son numéro d'ordre en tête
 * (« 2-Bleu » → « Bleu ») ; les nombres seuls et les morceaux d'une lettre sont écartés. Le trait
 * d'union reste dans le morceau (« Post-it »).
 */
export function pathWords(path: string): string[] {
  const words: string[] = [];
  for (const part of path.normalize('NFC').split(/[/\\_]+/)) {
    const word = part
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\d+\s*[-.)]+\s*/, '')
      .replace(/^[-.\s]+|[-.\s]+$/g, '');
    if (word.length < 2 || /^[\d\s]+$/.test(word)) continue;
    words.push(word.slice(0, MAX_LABEL));
  }
  return words;
}

/**
 * Étiquettes de chaque dossier d'un import. Deux écritures d'un même mot (« Icone », « Icones »)
 * prennent la plus fréquente parmi les images, à égalité la plus longue : un seul groupe.
 */
export function folderTags(folders: { path: string; count: number }[]): Map<string, string[]> {
  // Écritures de chaque clé, avec le nombre d'images qui les portent.
  const spellings = new Map<string, Map<string, number>>();
  const keysOf = new Map<string, string[]>();
  for (const folder of folders) {
    const keys: string[] = [];
    for (const word of pathWords(folder.path)) {
      const key = tagKey(word);
      if (!key || keys.includes(key)) continue;
      keys.push(key);
      const forms = spellings.get(key) ?? new Map<string, number>();
      forms.set(word, (forms.get(word) ?? 0) + folder.count);
      spellings.set(key, forms);
    }
    keysOf.set(folder.path, keys.slice(0, MAX_TAGS));
  }
  const label = new Map<string, string>();
  for (const [key, forms] of spellings) {
    const best = [...forms].sort(
      (a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]),
    )[0][0];
    label.set(key, best);
  }
  return new Map([...keysOf].map(([path, keys]) => [path, keys.map((key) => label.get(key)!)]));
}

/* ── Rangement et filtre ─────────────────────────────────────────────── */

/** Filtre « images sans collection » du sélecteur (une collection ne peut pas porter ce nom). */
export const LOOSE = '\u0000loose';

export interface CollectionInfo {
  name: string;
  count: number;
  /** Venue de fichiers ou d'un zip : hors des packs exportés par défaut. */
  fromFiles: boolean;
}

/** Collections de la bibliothèque, dans l'ordre de la langue, et nombre d'images sans collection. */
export function collectionsOf(
  images: readonly LibraryImage[],
  locale?: string,
): { collections: CollectionInfo[]; loose: number } {
  const byName = new Map<string, CollectionInfo>();
  let loose = 0;
  for (const image of images) {
    if (!image.collection) {
      loose++;
      continue;
    }
    const info = byName.get(image.collection) ?? {
      name: image.collection,
      count: 0,
      fromFiles: false,
    };
    info.count++;
    info.fromFiles ||= image.origin === 'files';
    byName.set(image.collection, info);
  }
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  return {
    collections: [...byName.values()].sort((a, b) => collator.compare(a.name, b.name)),
    loose,
  };
}

/** Image prête pour le filtre : son texte replié et les clés de ses étiquettes, calculés une fois. */
export interface IndexedImage {
  image: LibraryImage;
  text: string;
  keys: string[];
}

/** Index de la bibliothèque (une passe par changement de la bibliothèque, pas par frappe). */
export function indexLibrary(images: readonly LibraryImage[]): IndexedImage[] {
  return images.map((image) => ({
    image,
    text: foldText([image.name, image.collection ?? '', ...(image.tags ?? [])].join(' ')),
    keys: (image.tags ?? []).map(tagKey),
  }));
}

export interface LibraryFilter {
  /** `null` : toute la bibliothèque ; `LOOSE` : les images sans collection. */
  collection: string | null;
  /** Clés d'étiquettes (`tagKey`) : l'image les porte toutes. */
  tags: readonly string[];
  /** Recherche : chaque mot se trouve dans le nom, la collection ou une étiquette. */
  query: string;
}

export interface TagInfo {
  key: string;
  label: string;
  count: number;
}

export interface FilteredLibrary {
  images: LibraryImage[];
  /**
   * Étiquettes qui affinent encore le résultat (ni absentes, ni portées par toutes ses images),
   * et celles déjà choisies : les pastilles du sélecteur.
   */
  tags: TagInfo[];
}

/**
 * Images du filtre, sans tenir compte de la casse ni des accents, et étiquettes qui restent
 * utiles pour l'affiner.
 */
export function filterLibrary(
  index: readonly IndexedImage[],
  filter: LibraryFilter,
  locale?: string,
): FilteredLibrary {
  const words = foldTerms(filter.query);
  const images: LibraryImage[] = [];
  const counts = new Map<string, { labels: Map<string, number>; count: number }>();
  for (const entry of index) {
    const { image } = entry;
    if (filter.collection === LOOSE) {
      if (image.collection) continue;
    } else if (filter.collection !== null && image.collection !== filter.collection) continue;
    if (!filter.tags.every((key) => entry.keys.includes(key))) continue;
    if (!words.every((word) => entry.text.includes(word))) continue;
    images.push(image);
    entry.keys.forEach((key, i) => {
      const seen = counts.get(key) ?? { labels: new Map<string, number>(), count: 0 };
      const label = image.tags![i];
      seen.count++;
      seen.labels.set(label, (seen.labels.get(label) ?? 0) + 1);
      counts.set(key, seen);
    });
  }
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const tags: TagInfo[] = [];
  for (const [key, seen] of counts) {
    const chosen = filter.tags.includes(key);
    if (!chosen && seen.count === images.length) continue;
    // D'une collection à l'autre, l'écriture la plus portée.
    const label = [...seen.labels].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0];
    tags.push({ key, label, count: seen.count });
  }
  // Une étiquette choisie que plus rien ne porte reste affichée : on doit pouvoir la retirer.
  for (const key of filter.tags) if (!counts.has(key)) tags.push({ key, label: key, count: 0 });
  tags.sort((a, b) => collator.compare(a.label, b.label));
  return { images, tags };
}

/* ── Plan d'un import ────────────────────────────────────────────────── */

/** Fichier trouvé dans ce que l'utilisateur a choisi (image seule ou entrée d'un zip). */
export interface SourceImage {
  /** Zip d'où elle vient (`null` : fichier choisi tel quel). */
  archive: string | null;
  /** Chemin dans le zip, ou nom du fichier ; séparateur « / », en NFC. */
  path: string;
  /** Taille du fichier d'origine (annoncée par le zip). */
  size: number;
}

/** Un dossier de l'aperçu : coché ou non avant l'import. */
export interface ImportGroup {
  id: string;
  archive: string | null;
  /** Dossier dans le zip (`''` : sa racine, ou les fichiers choisis tels quels). */
  folder: string;
  /** Indices dans la liste des sources. */
  images: number[];
  size: number;
  /**
   * Probablement des planches d'aperçu : de grandes images posées dans un dossier dont les
   * sous-dossiers portent les images à l'unité. Décoché d'office dans l'aperçu.
   */
  sheets: boolean;
  /** Étiquettes que recevront ses images. */
  tags: string[];
}

const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const baseOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

/** Rapport de poids à partir duquel les images d'un dossier parent sont prises pour des planches. */
const SHEET_RATIO = 8;

/** Nom d'un fichier sans son extension. */
export const stem = (name: string) => baseOf(name).replace(/\.[^.]+$/, '');

/** Nom affiché d'une image : celui de son fichier, « _ » en espaces. */
export const imageName = (path: string) =>
  stem(path).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

/**
 * Ordre naturel des chemins (« 2 » avant « 10 »), sans casse ni accents, dossier par dossier : un
 * dossier passe avant ses sous-dossiers, et la couleur 4 avant la couleur 5.
 */
export function comparePaths(locale?: string) {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  return (a: string, b: string) => {
    const left = a.split('/');
    const right = b.split('/');
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      const order = collator.compare(left[i], right[i]);
      if (order) return order;
    }
    return left.length - right.length || (a < b ? -1 : a > b ? 1 : 0);
  };
}

/**
 * Dossiers d'un import, avec leurs étiquettes. Le nom du zip ne sert qu'aux images posées à sa
 * racine, qui n'ont pas d'autre dossier : ailleurs il répète le premier dossier, ou porte ce
 * qu'un service de stockage y ajoute (date, numéro de morceau).
 *
 * L'ordre d'une archive est quelconque : les zips, leurs dossiers et les images de chaque
 * dossier sont rangés en ordre naturel (« Post-it 2 » avant « Post-it 10 »), les fichiers
 * choisis seuls en dernier. C'est l'ordre de l'aperçu, de l'import, donc de la bibliothèque.
 */
export function planImport(sources: readonly SourceImage[]): ImportGroup[] {
  const groups = new Map<string, ImportGroup>();
  sources.forEach((source, index) => {
    const folder = dirOf(source.path);
    const id = `${source.archive ?? ''}\u0000${folder}`;
    const group = groups.get(id) ?? {
      id,
      archive: source.archive,
      folder,
      images: [],
      size: 0,
      sheets: false,
      tags: [],
    };
    group.images.push(index);
    group.size += source.size;
    groups.set(id, group);
  });
  const order = comparePaths();
  const list = [...groups.values()].sort(
    (a, b) =>
      (a.archive === null ? 1 : 0) - (b.archive === null ? 1 : 0) ||
      order(a.archive ?? '', b.archive ?? '') ||
      order(a.folder, b.folder),
  );
  for (const group of list)
    group.images.sort((a, b) => order(sources[a].path, sources[b].path) || a - b);
  const labelPath = (group: ImportGroup) =>
    group.folder || (group.archive ? stem(group.archive) : '');
  const tags = folderTags(
    list.map((group) => ({ path: labelPath(group), count: group.images.length })),
  );
  for (const group of list) {
    group.tags = tags.get(labelPath(group)) ?? [];
    const below = list.filter(
      (other) =>
        other !== group &&
        other.archive === group.archive &&
        (group.folder === '' || other.folder.startsWith(`${group.folder}/`)),
    );
    if (!below.length || group.archive === null) continue;
    const own = median(group.images.map((i) => sources[i].size));
    const others = median(below.flatMap((other) => other.images.map((i) => sources[i].size)));
    group.sheets = others > 0 && own >= others * SHEET_RATIO;
  }
  return list;
}

/** Nom proposé pour la collection : ce que les noms des zips ont en commun, sinon le premier. */
export function suggestName(archives: readonly string[]): string {
  const names = archives.map((name) => stem(name).normalize('NFC'));
  if (!names.length) return '';
  let common = names[0];
  for (const name of names) {
    let i = 0;
    while (i < common.length && i < name.length && common[i] === name[i]) i++;
    common = common.slice(0, i);
  }
  const clean = (value: string) =>
    value
      .replace(/[_\s]+/g, ' ')
      .replace(/[\s\d.()-]+$/, '')
      .trim()
      .slice(0, MAX_NAME);
  return clean(common).length >= 3 ? clean(common) : clean(names[0]) || names[0].slice(0, MAX_NAME);
}

/** Nom de collection tel qu'il est gardé. */
export const cleanCollectionName = (name: string) => text(name, MAX_NAME);

/* ── Place prise ─────────────────────────────────────────────────────── */

/** Mesure d'un échantillon : poids du fichier d'origine, poids de l'image préparée. */
export type SizePoint = readonly [original: number, prepared: number];

/**
 * Images à préparer pour estimer la place que prendra un import : réparties du plus léger au
 * plus lourd des fichiers, bornes comprises. Rend leurs indices.
 */
export function samplePicks(sizes: readonly number[], count: number): number[] {
  const order = sizes.map((_, index) => index).sort((a, b) => sizes[a] - sizes[b]);
  if (order.length <= count) return order;
  const picks = new Set<number>();
  for (let i = 0; i < count; i++)
    picks.add(order[Math.round((i * (order.length - 1)) / (count - 1))]);
  return [...picks];
}

/**
 * Poids estimé d'une image une fois préparée, d'après l'échantillon : entre deux mesures, en
 * proportion ; sous la plus légère, au même rapport ; au-dessus de la plus lourde, comme elle
 * (une grande image est ramenée à 800 px, son poids ne suit plus celui du fichier).
 */
export function estimatePrepared(points: readonly SizePoint[], size: number): number {
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  if (!sorted.length) return 0;
  const [first] = sorted;
  const last = sorted[sorted.length - 1];
  if (size <= first[0]) return first[0] > 0 ? (size * first[1]) / first[0] : first[1];
  if (size >= last[0]) return last[1];
  const after = sorted.findIndex((point) => point[0] >= size);
  const [a, b] = [sorted[after - 1], sorted[after]];
  return b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (size - a[0])) / (b[0] - a[0]);
}
