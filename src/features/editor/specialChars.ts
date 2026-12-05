import { Extension, type Editor } from '@tiptap/core';
import { create } from 'zustand';
import type { MessageKey, Translate } from '@/i18n';
import { LANGUAGES, translate } from '@/i18n';
import { foldText } from '@/lib/fold';

/**
 * Caractères spéciaux (comme « Insérer un symbole » de Word) : ce que le clavier ne tape pas
 * facilement, par catégories. Les noms sont dans `specialChars.names.<id>` (trois langues) ; la
 * recherche les lit tous, quelle que soit la langue de l'interface (« em dash » trouve le tiret
 * cadratin en français).
 *
 * `named` : caractère invisible ou qui ressemble à un autre (espaces, traits d'union) ; la grille
 * montre son nom court (`specialChars.short.<id>`) au lieu du caractère.
 */
export interface SpecialChar {
  id: string;
  char: string;
  named?: true;
}

export const SPECIAL_CHAR_GROUPS = {
  typography: [
    { id: 'laquo', char: '«' },
    { id: 'raquo', char: '»' },
    { id: 'ldquo', char: '“' },
    { id: 'rdquo', char: '”' },
    { id: 'bdquo', char: '„' },
    { id: 'lsquo', char: '‘' },
    { id: 'rsquo', char: '’' },
    { id: 'sbquo', char: '‚' },
    { id: 'lsaquo', char: '‹' },
    { id: 'rsaquo', char: '›' },
    { id: 'ndash', char: '–' },
    { id: 'mdash', char: '—' },
    { id: 'hellip', char: '…' },
    { id: 'middot', char: '·' },
    { id: 'bull', char: '•' },
    { id: 'iexcl', char: '¡' },
    { id: 'iquest', char: '¿' },
    { id: 'nbsp', char: '\u00a0', named: true },
    { id: 'nnbsp', char: '\u202f', named: true },
    { id: 'thinsp', char: '\u2009', named: true },
    { id: 'nbhy', char: '\u2011', named: true },
    { id: 'shy', char: '\u00ad', named: true },
  ],
  letters: [
    { id: 'oelig', char: 'œ' },
    { id: 'OElig', char: 'Œ' },
    { id: 'aelig', char: 'æ' },
    { id: 'AElig', char: 'Æ' },
    { id: 'ccedil', char: 'ç' },
    { id: 'Ccedil', char: 'Ç' },
    { id: 'Eacute', char: 'É' },
    { id: 'Egrave', char: 'È' },
    { id: 'Ecirc', char: 'Ê' },
    { id: 'Agrave', char: 'À' },
    { id: 'Ocirc', char: 'Ô' },
    { id: 'Icirc', char: 'Î' },
    { id: 'Ugrave', char: 'Ù' },
    { id: 'Yuml', char: 'Ÿ' },
    { id: 'szlig', char: 'ß' },
    { id: 'ntilde', char: 'ñ' },
    { id: 'Ntilde', char: 'Ñ' },
    { id: 'ccaron', char: 'č' },
    { id: 'Ccaron', char: 'Č' },
    { id: 'cacute', char: 'ć' },
    { id: 'Cacute', char: 'Ć' },
    { id: 'dstrok', char: 'đ' },
    { id: 'Dstrok', char: 'Đ' },
    { id: 'scaron', char: 'š' },
    { id: 'Scaron', char: 'Š' },
    { id: 'zcaron', char: 'ž' },
    { id: 'Zcaron', char: 'Ž' },
    { id: 'oslash', char: 'ø' },
    { id: 'Oslash', char: 'Ø' },
    { id: 'aring', char: 'å' },
    { id: 'Aring', char: 'Å' },
  ],
  currencies: [
    { id: 'euro', char: '€' },
    { id: 'dollar', char: '$' },
    { id: 'pound', char: '£' },
    { id: 'yen', char: '¥' },
    { id: 'cent', char: '¢' },
    { id: 'rouble', char: '₽' },
    { id: 'rupee', char: '₹' },
    { id: 'won', char: '₩' },
    { id: 'lira', char: '₺' },
    { id: 'bitcoin', char: '₿' },
    { id: 'curren', char: '¤' },
  ],
  math: [
    { id: 'plusmn', char: '±' },
    { id: 'times', char: '×' },
    { id: 'divide', char: '÷' },
    { id: 'minus', char: '−' },
    { id: 'ne', char: '≠' },
    { id: 'asymp', char: '≈' },
    { id: 'equiv', char: '≡' },
    { id: 'le', char: '≤' },
    { id: 'ge', char: '≥' },
    { id: 'infin', char: '∞' },
    { id: 'radic', char: '√' },
    { id: 'sum', char: '∑' },
    { id: 'prod', char: '∏' },
    { id: 'int', char: '∫' },
    { id: 'part', char: '∂' },
    { id: 'incr', char: '∆' },
    { id: 'permil', char: '‰' },
    { id: 'prime', char: '′' },
    { id: 'Prime', char: '″' },
    { id: 'isin', char: '∈' },
    { id: 'notin', char: '∉' },
    { id: 'subset', char: '⊂' },
    { id: 'cap', char: '∩' },
    { id: 'cup', char: '∪' },
    { id: 'empty', char: '∅' },
    { id: 'forall', char: '∀' },
    { id: 'exist', char: '∃' },
    { id: 'not', char: '¬' },
    { id: 'sup1', char: '¹' },
    { id: 'sup2', char: '²' },
    { id: 'sup3', char: '³' },
  ],
  greek: [
    { id: 'alpha', char: 'α' },
    { id: 'beta', char: 'β' },
    { id: 'gamma', char: 'γ' },
    { id: 'deltaSmall', char: 'δ' },
    { id: 'epsilon', char: 'ε' },
    { id: 'theta', char: 'θ' },
    { id: 'lambda', char: 'λ' },
    { id: 'mu', char: 'μ' },
    { id: 'pi', char: 'π' },
    { id: 'sigma', char: 'σ' },
    { id: 'phi', char: 'φ' },
    { id: 'omega', char: 'ω' },
    { id: 'Sigma', char: 'Σ' },
    { id: 'Omega', char: 'Ω' },
  ],
  arrows: [
    { id: 'larr', char: '←' },
    { id: 'rarr', char: '→' },
    { id: 'uarr', char: '↑' },
    { id: 'darr', char: '↓' },
    { id: 'harr', char: '↔' },
    { id: 'varr', char: '↕' },
    { id: 'nwarr', char: '↖' },
    { id: 'nearr', char: '↗' },
    { id: 'searr', char: '↘' },
    { id: 'swarr', char: '↙' },
    { id: 'lArr', char: '⇐' },
    { id: 'rArr', char: '⇒' },
    { id: 'hArr', char: '⇔' },
    { id: 'crarr', char: '↵' },
    { id: 'hookLeft', char: '↩' },
    { id: 'hookRight', char: '↪' },
  ],
  symbols: [
    { id: 'copy', char: '©' },
    { id: 'reg', char: '®' },
    { id: 'trade', char: '™' },
    { id: 'sect', char: '§' },
    { id: 'para', char: '¶' },
    { id: 'dagger', char: '†' },
    { id: 'Dagger', char: '‡' },
    { id: 'deg', char: '°' },
    { id: 'numero', char: '№' },
    { id: 'check', char: '✓' },
    { id: 'cross', char: '✗' },
    { id: 'star', char: '★' },
    { id: 'starEmpty', char: '☆' },
    { id: 'heart', char: '♥' },
    { id: 'note', char: '♪' },
    { id: 'phone', char: '☎' },
    { id: 'envelope', char: '✉' },
    { id: 'command', char: '⌘' },
    { id: 'option', char: '⌥' },
    { id: 'shiftKey', char: '⇧' },
    { id: 'control', char: '⌃' },
  ],
  fractions: [
    { id: 'frac12', char: '½' },
    { id: 'frac13', char: '⅓' },
    { id: 'frac23', char: '⅔' },
    { id: 'frac14', char: '¼' },
    { id: 'frac34', char: '¾' },
    { id: 'frac15', char: '⅕' },
    { id: 'frac25', char: '⅖' },
    { id: 'frac35', char: '⅗' },
    { id: 'frac45', char: '⅘' },
    { id: 'frac16', char: '⅙' },
    { id: 'frac56', char: '⅚' },
    { id: 'frac18', char: '⅛' },
    { id: 'frac38', char: '⅜' },
    { id: 'frac58', char: '⅝' },
    { id: 'frac78', char: '⅞' },
  ],
} as const satisfies Record<string, readonly SpecialChar[]>;

export type SpecialCharGroup = keyof typeof SPECIAL_CHAR_GROUPS;
type CharId = (typeof SPECIAL_CHAR_GROUPS)[SpecialCharGroup][number]['id'];

export const ALL_SPECIAL_CHARS: readonly SpecialChar[] = Object.values(SPECIAL_CHAR_GROUPS).flat();
const BY_ID = new Map(ALL_SPECIAL_CHARS.map((c) => [c.id, c]));

export const charName = (t: Translate, id: string) =>
  t(`specialChars.names.${id as CharId}` as MessageKey);

/** Nom court d'un caractère invisible, montré dans sa case. */
export const charShort = (t: Translate, id: string) => t(`specialChars.short.${id}` as MessageKey);

/** Point de code (« U+00A0 »), montré sous le nom et cherchable. */
export const codePoint = (char: string) =>
  `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * Mots d'un texte, par la règle commune du repli : coupés aux espaces, apostrophes et tirets (qui
 * se replient en espaces), aux virgules et aux parenthèses.
 */
const wordsOf = (text: string) =>
  foldText(text)
    .split(/[ ,()]+/)
    .filter(Boolean);

/**
 * Mots où chercher un caractère : ses noms dans les trois langues, son identifiant et son code
 * (« u+00a0 », et « 00a0 » seul).
 */
const haystacks = new Map<string, string[]>();
function haystack(c: SpecialChar): string[] {
  let words = haystacks.get(c.id);
  if (words === undefined) {
    const names = LANGUAGES.map((l) =>
      translate(l.code, `specialChars.names.${c.id as CharId}` as MessageKey),
    );
    const code = codePoint(c.char);
    words = wordsOf(`${names.join(' ')} ${c.id} ${code} ${code.slice(2)}`);
    haystacks.set(c.id, words);
  }
  return words;
}

/**
 * Caractères qui répondent à `query` : chaque mot saisi commence un mot d'un nom (dans une langue
 * ou une autre : « em dash » trouve le tiret cadratin, pas le « demi-cadratin »), ou le caractère
 * lui-même (« é » trouve « É »), ou son code (« 00a0 », « U+00A0 »).
 */
export function searchSpecialChars(query: string): SpecialChar[] {
  const q = query.trim();
  if (!q) return [...ALL_SPECIAL_CHARS];
  // Un seul caractère : lui-même sans tenir compte de la casse (« é » trouve « É »), sinon par son
  // repli (« e » trouve « É », « È », « Ê »). Un séparateur ne trouve que lui : ils se replient
  // tous en une espace.
  if ([...q].length === 1) {
    const same = ALL_SPECIAL_CHARS.filter((c) => c.char.toLowerCase() === q.toLowerCase());
    const folded = foldText(q);
    return same.length || folded === ' '
      ? same
      : ALL_SPECIAL_CHARS.filter((c) => foldText(c.char) === folded);
  }
  // Point de code écrit « U+A0 » ou « U+00A0 » : comparé en nombre, zéros de tête ou non.
  const code = /^u\+([0-9a-f]{1,6})$/i.exec(q);
  if (code) {
    const wanted = parseInt(code[1], 16);
    return ALL_SPECIAL_CHARS.filter((c) => c.char.codePointAt(0) === wanted);
  }
  // Même découpe que les noms : « demi-cadratin », « trait d’union », « non-breaking hyphen ».
  const words = wordsOf(q);
  // Rien que des séparateurs (« -- ») : aucun mot, aucun résultat (pas tout le catalogue).
  if (!words.length) return [];
  return ALL_SPECIAL_CHARS.filter((c) => {
    const text = haystack(c);
    return words.every((w) => text.some((word) => word.startsWith(w)));
  });
}

/** Caractères récents : gardés sur l'appareil (stockage local), jamais synchronisés. */
const KEY = 'notylus.specialChars.recents';
export const MAX_RECENT_CHARS = 16;

export function recentSpecialChars(): SpecialChar[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value
      .map((id) => (typeof id === 'string' ? BY_ID.get(id) : undefined))
      .filter((c): c is SpecialChar => !!c)
      .slice(0, MAX_RECENT_CHARS);
  } catch {
    return [];
  }
}

export function recordSpecialChar(id: string): void {
  try {
    const next = [
      id,
      ...recentSpecialChars()
        .map((c) => c.id)
        .filter((r) => r !== id),
    ];
    localStorage.setItem(KEY, JSON.stringify(next.slice(0, MAX_RECENT_CHARS)));
  } catch {
    // Stockage indisponible : rien à retenir.
  }
}

/** Éditeur où insérer, tant que la fenêtre « Caractères spéciaux » est ouverte. */
export const useSpecialChars = create<{ editor: Editor | null }>(() => ({ editor: null }));

/** Ouvre le sélecteur pour `editor` (menu « / », onglet Insérer, barre du document, palette). */
export function openSpecialChars(editor: Editor) {
  if (editor.isEditable) useSpecialChars.setState({ editor });
}

/**
 * ⌘/Ctrl + Maj + Espace : espace insécable (U+00A0) au curseur, à la place de la sélection, avec
 * les marques du curseur, comme dans Word et LibreOffice. Dans le schéma de tous les documents,
 * donc aussi dans le contenu d'une ligne de base.
 */
export const NoBreakSpace = Extension.create({
  name: 'noBreakSpace',
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-Space': () =>
        this.editor.isEditable &&
        this.editor
          .chain()
          .command(({ tr }) => {
            tr.insertText('\u00a0');
            return true;
          })
          .scrollIntoView()
          .run(),
    };
  },
});
