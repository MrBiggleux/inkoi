/**
 * Repli du texte cherché (#520) : la règle unique de tout ce qui cherche dans l'interface (arbre
 * des pages, palette, « [[ », « / », relations, filtres des bases, bibliothèque, icônes, recherche
 * dans la page, moteur de démonstration). Deux textes se trouvent quand leurs replis se trouvent.
 *
 * `foldText` :
 * 1. efface la casse ;
 * 2. efface les accents des lettres latines (« é », « č », « ź ») ; les signes des autres écritures
 *    restent (devanagari, voyelles arabes, accents grecs), comme dans l'index du cœur ;
 * 3. écrit en lettres simples celles qui ne se décomposent pas (`LETTERS` : « œ » → « oe »,
 *    « ß » → « ss », « đ » → « d », ligatures, digrammes, formes de pleine chasse) ;
 * 4. remplace chaque suite de séparateurs (espaces, insécables comprises, apostrophes, traits
 *    d'union et tirets, guillemets) par une espace : « porte-monnaie » et « porte monnaie »,
 *    « aujourd’hui » et « aujourd hui » ont le même repli.
 *
 * Miroir de `inkoi_core::fold` (`crates/inkoi-core/src/fold.rs`) : la suite partagée
 * `crates/inkoi-core/tests/fixtures/fold_cases.json`, lue des deux côtés, les tient égales.
 * Changer la table demande une migration de l'index du cœur (voir `fold.rs`).
 *
 * Sans dépendance : les moteurs l'importent.
 */

/**
 * Lettres qui ne se décomposent pas, en minuscules (la casse est effacée avant), et leur écriture
 * simple. Les chiffres et lettres de pleine chasse (U+FF10 à U+FF5A) s'y ajoutent, par calcul.
 *
 * La table du cœur porte en plus les majuscules et quelques lettres accentuées (« ǿ », « ǽ »,
 * « ǡ », « Ǯ ») dont son index ne retire pas les signes : ici, les accents sont déjà effacés
 * quand la table passe.
 */
export const LETTERS: Readonly<Record<string, string>> = {
  ß: 'ss',
  æ: 'ae',
  ø: 'o',
  ð: 'd',
  þ: 'th',
  œ: 'oe',
  đ: 'd',
  ł: 'l',
  ħ: 'h',
  ŧ: 't',
  ı: 'i',
  ſ: 's',
  ĳ: 'ij',
  // Digrammes du serbe et du croate latins.
  ǆ: 'dz',
  ǉ: 'lj',
  ǌ: 'nj',
  ǳ: 'dz',
  // Sigma final : une casse, qui ne doit pas dépendre de la place dans le mot.
  ς: 'σ',
  // Ligatures.
  ﬀ: 'ff',
  ﬁ: 'fi',
  ﬂ: 'fl',
  ﬃ: 'ffi',
  ﬄ: 'ffl',
  ﬅ: 'st',
  ﬆ: 'st',
};

/**
 * Séparateurs, par plages de points de code : espaces, apostrophes, guillemets, traits d'union et
 * tirets. Même liste que `is_separator` dans le cœur.
 */
export const SEPARATORS: readonly (readonly [number, number])[] = [
  // Espaces.
  [0x09, 0x0d],
  [0x20, 0x20],
  [0x85, 0x85],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
  // Apostrophes : ' ` ´ ‘ ’ ‚ ‛ ′ ＇
  [0x27, 0x27],
  [0x60, 0x60],
  [0xb4, 0xb4],
  [0x2018, 0x201b],
  [0x2032, 0x2032],
  [0xff07, 0xff07],
  // Guillemets : " « » “ ” „ ‟ ″ ‹ › ＂
  [0x22, 0x22],
  [0xab, 0xab],
  [0xbb, 0xbb],
  [0x201c, 0x201f],
  [0x2033, 0x2033],
  [0x2039, 0x203a],
  [0xff02, 0xff02],
  // Traits d'union et tirets : - ‐ ‑ ‒ – — ― − ﹘ ﹣ －
  [0x2d, 0x2d],
  [0x2010, 0x2015],
  [0x2212, 0x2212],
  [0xfe58, 0xfe58],
  [0xfe63, 0xfe63],
  [0xff0d, 0xff0d],
];

/**
 * Lettres latines, dont les accents s'effacent comme dans l'index du cœur (`remove_diacritics`,
 * qui ne touche qu'à l'écriture latine). Mêmes plages que `is_latin_letter` dans le cœur.
 */
const LATIN =
  'A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u1E00-\\u1EFF\\u2C60-\\u2C7F' +
  '\\uA720-\\uA7FF\\uAB30-\\uAB6F\\uFB00-\\uFB06\\uFF21-\\uFF3A\\uFF41-\\uFF5A';

const hex = (code: number) => `\\u{${code.toString(16)}}`;
const SEPARATOR_CLASS = SEPARATORS.map(([from, to]) =>
  from === to ? hex(from) : `${hex(from)}-${hex(to)}`,
).join('');

/** Signes combinants qui suivent une lettre latine : effacés. */
const LATIN_MARKS = new RegExp(`([${LATIN}])\\p{M}+`, 'gu');
/** Une lettre de la table, ou une forme de pleine chasse d'un chiffre ou d'une lettre. */
const LETTER = new RegExp(`[${Object.keys(LETTERS).join('')}\\uFF10-\\uFF19\\uFF41-\\uFF5A]`, 'gu');
const SEPARATOR_RUN = new RegExp(`[${SEPARATOR_CLASS}]+`, 'gu');
/** Séparateurs de l'ASCII autres que l'espace seule, ou deux espaces de suite. */
const ASCII_SEPARATORS = /[\t-\r"'`-]| {2}/;
const ASCII = /^[\0-\x7f]*$/;

const plainLetter = (char: string) => {
  const code = char.charCodeAt(0);
  // Pleine chasse : même place dans son bloc que le caractère ASCII (U+FF10 « ０ » → U+0030 « 0 »).
  return code >= 0xff10 ? String.fromCharCode(code - 0xfee0) : LETTERS[char];
};

/** Repli d'un texte : voir l'en-tête. Deux textes se trouvent quand leurs replis se trouvent. */
export function foldText(text: string): string {
  // Texte en ASCII (le cas courant d'un filtre sur 20 000 lignes) : ni accent, ni table.
  if (ASCII.test(text)) {
    const lower = text.toLowerCase();
    return ASCII_SEPARATORS.test(lower) ? lower.replace(SEPARATOR_RUN, ' ') : lower;
  }
  return (
    text
      .normalize('NFD')
      .replace(LATIN_MARKS, '$1')
      // Recomposé comme l'index compare : « ελληνικα » n'est pas dans « ελληνικά ».
      .normalize('NFC')
      .toLowerCase()
      .replace(LETTER, plainLetter)
      .replace(SEPARATOR_RUN, ' ')
  );
}

/**
 * Repli d'une saisie : celui du texte, sans les espaces des bords (une saisie entre guillemets
 * trouve le texte sans eux). Vide : rien n'est cherché.
 */
export const foldQuery = (query: string) => foldText(query).trim();

/** La saisie (déjà repliée par `foldQuery` ou `foldText`) est-elle dans le texte ? */
export const foldedIncludes = (text: string, folded: string) => foldText(text).includes(folded);

/**
 * Le texte n'est-il fait que de séparateurs (« - », « ' », une espace) ? Son repli est alors une
 * espace seule, que porte tout texte de deux mots : une telle valeur ne se replie pas, elle se
 * compare telle qu'elle est tapée (filtres des bases, recherche dans la page). Miroir de
 * `is_only_separators` dans le cœur.
 */
export const isOnlySeparators = (text: string) => foldText(text) === ' ';

/** Le texte porte-t-il la saisie, à la casse, aux accents et aux caractères spéciaux près ? */
export const matchesFold = (text: string, query: string) => foldedIncludes(text, foldQuery(query));

/**
 * Mots d'un texte replié : coupés aux espaces, sans les morceaux faits de signes seuls. Chaque
 * mot d'une saisie se cherche à part (« tous les mots doivent se trouver »).
 */
export const foldWords = (text: string) =>
  foldText(text)
    .split(' ')
    .filter((word) => /[\p{L}\p{N}]/u.test(word));

/**
 * Termes d'une saisie repliée, coupés aux espaces, signes compris (« c++ », « .pdf ») : pour les
 * listes où chaque terme doit se trouver quelque part dans le texte.
 */
export const foldTerms = (query: string) => foldText(query).split(' ').filter(Boolean);

/**
 * Texte trié ou regroupé : sans casse ni signes diacritiques, rien de plus. Ce n'est pas la règle
 * de ce qui cherche (`foldText`) : l'ordre affiché d'une base ne dépend pas de la table des
 * lettres (#520). Miroir de `normalize` dans le cœur (`database.rs`), suite partagée
 * `database_queries.json`.
 */
export const sortText = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * Repli d'un texte avec la place de chaque unité repliée dans le texte d'origine : `starts[i]` et
 * `ends[i]` bornent, en unités UTF-16 du texte, ce dont vient `folded[i]`. Le repli ne garde pas
 * les longueurs (« œ » donne deux lettres, « é » décomposé en perd une, une suite de séparateurs
 * devient une espace) : c'est cette table qui place un surlignage au bon endroit.
 */
export interface FoldMap {
  folded: string;
  starts: number[];
  ends: number[];
}

/** Ce qui continue un caractère : signes combinants, voyelles et finales du hangul décomposé. */
const CONTINUES = /[\p{M}ᅠ-ᇿힰ-퟿]/u;

/**
 * Plages dont chaque caractère se replie en une unité, à sa place, sans rien devoir à ses
 * voisins : ASCII, Latin-1, latin étendu A et B, grec, cyrillique, ponctuation générale, kanas et
 * idéogrammes. Une liste de ce qui est sûr, et non de ce qui déplace : hors d'elle, un caractère
 * peut s'allonger (« ẞ »), ou devenir un séparateur une fois décomposé (U+1FFD) et former avec
 * son voisin une suite que le repli réduit à une espace. Un essai passe chaque point de code de
 * ces plages (`fold.test.ts`).
 */
const STILL =
  '\\0-\\x7F\\xA0-\\xFF\\u0100-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF\\u2010-\\u2027\\u2030-\\u205E' +
  '\\u3000-\\u30FF\\u4E00-\\u9FFF';

/**
 * Dans ces plages, ce qui déplace quand même : les lettres dont le repli compte deux unités, dans
 * leurs deux casses (« ß », « Æ », « Œ », « Ĳ », digrammes U+01C4 à U+01CC et U+01F1 à U+01F3,
 * « Ǣ », « Ǽ »), et les signes combinants (cyrilliques U+0483 à U+0489).
 */
const STILL_MOVES = 'ßæÆþÞœŒĳĲ\\u01C4-\\u01CC\\u01F1-\\u01F3ǢǣǼǽ\\p{M}';

/**
 * Ce qui raccourcit, allonge ou déplace un repli : tout caractère hors des plages sûres, ceux
 * qui déplacent dans ces plages, et deux séparateurs de suite. Sans rien de cela, chaque unité du
 * texte donne une unité du repli, à la même place.
 */
const MOVES = new RegExp(`[^${STILL}]|[${STILL_MOVES}]|[${SEPARATOR_CLASS}]{2}`, 'u');

/** Le repli du texte garde-t-il chaque unité à sa place ? (Chemin court de `foldMap`.) */
export const foldsInPlace = (text: string) => !MOVES.test(text);

export function foldMap(text: string): FoldMap {
  // Cas courant : chaque unité du texte donne une unité du repli, à la même place.
  if (foldsInPlace(text)) {
    const folded = foldText(text);
    if (folded.length === text.length) {
      const starts = Array.from({ length: folded.length }, (_, i) => i);
      return { folded, starts, ends: starts.map((i) => i + 1) };
    }
  }
  return foldMapByPiece(text);
}

/** `foldMap`, caractère par caractère : le chemin de tout texte que le repli déplace. */
export function foldMapByPiece(text: string): FoldMap {
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  while (at < text.length) {
    // Un caractère et ce qui le continue : replié d'un bloc, comme dans `foldText`.
    let end = at + (text.codePointAt(at)! > 0xffff ? 2 : 1);
    while (end < text.length) {
      const next = String.fromCodePoint(text.codePointAt(end)!);
      if (!CONTINUES.test(next)) break;
      end += next.length;
    }
    let piece = foldText(text.slice(at, end));
    if (piece.startsWith(' ') && folded.endsWith(' ')) {
      // Suite de séparateurs : une seule espace, qui les couvre tous.
      ends[ends.length - 1] = end;
      piece = piece.slice(1);
    }
    for (let i = 0; i < piece.length; i++) {
      starts.push(at);
      ends.push(end);
    }
    folded += piece;
    at = end;
  }
  return { folded, starts, ends };
}

/** Un passage du texte d'origine, en unités UTF-16 (`end` exclu). */
export interface FoldRange {
  start: number;
  end: number;
}

/**
 * Passages du texte où se trouve la saisie repliée (`foldText` ou `foldQuery`), sans
 * chevauchement, dans l'ordre : les bornes sont celles des caractères d'origine entiers (« coe »
 * dans « Cœur » couvre « Cœ »).
 *
 * `whole` : seuls les passages qui commencent et finissent à la frontière d'un caractère
 * d'origine. « co » ne trouve alors pas « Cœ », ni « e » « œ », ni « s » « ß » : ce que l'on
 * remplace est ce que l'on a tapé, jamais la moitié d'une lettre double (« tout remplacer » dans
 * la page). Un accent ne coupe rien : « e » trouve « é ».
 */
export function findFolded(
  text: string,
  folded: string,
  limit = Infinity,
  whole = false,
): FoldRange[] {
  if (!folded) return [];
  const map = foldMap(text);
  // Deux unités du repli viennent du même caractère d'origine quand elles ont le même début.
  const splits = (index: number) =>
    index > 0 && index < map.folded.length && map.starts[index] === map.starts[index - 1];
  const ranges: FoldRange[] = [];
  let index = map.folded.indexOf(folded);
  while (index !== -1 && ranges.length < limit) {
    const last = index + folded.length - 1;
    if (whole && (splits(index) || splits(last + 1))) {
      index = map.folded.indexOf(folded, index + 1);
      continue;
    }
    ranges.push({ start: map.starts[index], end: map.ends[last] });
    // La suite : après le dernier caractère d'origine touché (pas au milieu d'une lettre double).
    let next = last + 1;
    while (next < map.folded.length && map.starts[next] < map.ends[last]) next++;
    index = map.folded.indexOf(folded, next);
  }
  return ranges;
}

/**
 * Premier mot du texte qui commence par la saisie repliée, en entier : ce que surligne l'extrait
 * d'un résultat de recherche (l'index du cœur surligne le mot trouvé, pas le début tapé).
 */
export function findFoldedWord(text: string, folded: string): FoldRange | null {
  if (!folded) return null;
  const map = foldMap(text);
  const letter = (index: number) => index >= 0 && /[\p{L}\p{N}\p{M}]/u.test(map.folded[index]);
  let index = map.folded.indexOf(folded);
  while (index !== -1) {
    if (!letter(index - 1)) {
      let last = index + folded.length - 1;
      while (last + 1 < map.folded.length && letter(last + 1)) last++;
      return { start: map.starts[index], end: map.ends[last] };
    }
    index = map.folded.indexOf(folded, index + 1);
  }
  return null;
}
