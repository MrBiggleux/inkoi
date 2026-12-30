/*
 * Texte riche d'un objet du tableau (issue 703, docs/formats/whiteboard.md « Texte riche ») :
 * gras, italique, barré, liens, listes à puces, numérotées et à cocher, dans un post-it, une forme
 * ou un texte. Fonctions pures, sans éditeur ni React.
 *
 * `text` reste le texte de l'objet, en clair : c'est lui que lisent la recherche, un lecteur
 * d'écran, une version d'avant, et que le cœur fusionne lettre par lettre (`Y.Text`). La mise en
 * forme est à côté, dans `rich` : les lignes du texte, chacune en morceaux du même style.
 *
 * `rich` porte donc sa propre copie du texte. Une version d'avant change `text` et garde `rich` tel
 * quel ; deux appareils qui tapent ensemble fusionnent `text`, et le dernier écrit `rich`. Dans les
 * deux cas les deux textes diffèrent : à la lecture, le style est **recalé** sur `text`
 * (`alignRich`), et tout ce qui n'a pas changé garde le sien.
 */

/**
 * Cible d'un lien : une page d'Inkoi, ou une adresse web. Un champ que cette version ne connaît pas
 * y reste, et repart avec lui.
 */
export type RichLink = { page: string } | { url: string };

export interface RichRun {
  text: string;
  /** Absent : le gras de l'objet entier (`bold`) ; présent, il l'emporte. */
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  link?: RichLink;
  /** Champs que cette version ne connaît pas : ils repartent avec le morceau. */
  extra?: Record<string, unknown>;
}

export type ListKind = 'bullet' | 'number' | 'check';
export const LIST_KINDS: readonly ListKind[] = ['bullet', 'number', 'check'];

export interface RichLine {
  runs: RichRun[];
  list?: ListKind;
  checked?: boolean;
  extra?: Record<string, unknown>;
}

/** Lignes d'un texte mis en forme ; un texte sans mise en forme n'en a pas (`null`). */
export type RichText = readonly RichLine[];

type Style = Omit<RichRun, 'text'>;
type LineStyle = Omit<RichLine, 'runs'>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** Les adresses qu'un lien peut ouvrir : le web et le courrier, jamais `javascript:` ni un fichier. */
export const isLinkUrl = (url: string) => /^(https?:\/\/|mailto:)\S+$/i.test(url);

function readLink(value: unknown): RichLink | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.page === 'string' && value.page) return { ...value, page: value.page };
  if (typeof value.url === 'string' && isLinkUrl(value.url)) return { ...value, url: value.url };
  return undefined;
}

/** Champs de `record` que `known` ne nomme pas ; `undefined` s'il n'y en a aucun. */
function rest(record: Record<string, unknown>, known: readonly string[]) {
  const others = Object.entries(record).filter(([key]) => !known.includes(key));
  return others.length ? Object.fromEntries(others) : undefined;
}

function readRun(value: unknown): RichRun | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null;
  const run: RichRun = { text: value.text };
  // Un champ connu dont la valeur ne se lit pas repart lui aussi tel quel.
  const known = ['text'];
  for (const key of ['bold', 'italic', 'strike'] as const)
    if (typeof value[key] === 'boolean') {
      known.push(key);
      if (key === 'bold' || value[key]) run[key] = value[key];
    }
  const link = readLink(value.link);
  if (link) {
    run.link = link;
    known.push('link');
  }
  const extra = rest(value, known);
  if (extra) run.extra = extra;
  return run;
}

function readLine(value: unknown): RichLine | null {
  if (!isRecord(value) || !Array.isArray(value.runs)) return null;
  const runs = value.runs.map(readRun);
  // Un retour à la ligne dans un morceau : ce ne sont plus des lignes.
  if (runs.some((run) => !run || run.text.includes('\n'))) return null;
  const line: RichLine = { runs: (runs as RichRun[]).filter((run) => run.text) };
  const known = ['runs'];
  if (LIST_KINDS.includes(value.list as ListKind)) {
    line.list = value.list as ListKind;
    known.push('list');
  }
  if (typeof value.checked === 'boolean') {
    known.push('checked');
    if (value.checked && line.list === 'check') line.checked = true;
  }
  const extra = rest(value, known);
  if (extra) line.extra = extra;
  return line;
}

function parseRich(value: unknown): RichLine[] | null {
  if (!Array.isArray(value) || !value.length) return null;
  const lines = value.map(readLine);
  return lines.some((line) => !line) ? null : (lines as RichLine[]);
}

/** Cette version sait lire cette mise en forme, même si le texte n'en a plus rien gardé. */
export const isReadable = (value: unknown) => parseRich(value) !== null;

/** Le texte en clair de lignes mises en forme. */
export const richPlain = (rich: RichText) =>
  rich.map((line) => line.runs.map((run) => run.text).join('')).join('\n');

const styled = (style: Style) =>
  style.bold !== undefined || !!style.italic || !!style.strike || !!style.link || !!style.extra;

/** Rien à mettre en forme : ces lignes ne disent rien de plus que leur texte. */
export const isPlain = (rich: RichText) =>
  rich.every((line) => !line.list && !line.extra && !line.runs.some(styled));

/** Un texte en clair, en lignes sans style. */
export const plainRich = (text: string): RichText =>
  text.split('\n').map((line) => ({ runs: line ? [{ text: line }] : [] }));

/**
 * Mise en forme enregistrée (`rich`), recalée sur le texte de l'objet ; `null` s'il n'y en a pas,
 * si elle est illisible (elle reste enregistrée telle quelle) ou s'il n'en reste rien. Un texte
 * vide peut en avoir une : la puce d'une liste que l'on commence.
 */
export function readRich(value: unknown, text: string): RichText | null {
  const lines = parseRich(value);
  if (!lines) return null;
  const rich = alignRich(lines, text);
  return isPlain(rich) ? null : rich;
}

/** Ce qui s'enregistre dans `rich` ; `undefined` : rien à enregistrer, le champ part. */
export function writeRich(rich: RichText | null): unknown[] | undefined {
  if (!rich || isPlain(rich)) return undefined;
  // Toujours les mêmes champs dans le même ordre : deux mises en forme égales s'écrivent pareil.
  return rich.map(({ runs, list, checked, extra }) => ({
    ...extra,
    ...(list && { list }),
    ...(checked && { checked }),
    runs: runs.map(({ text, bold, italic, strike, link, extra: unknown }) => ({
      ...unknown,
      text,
      ...(bold !== undefined && { bold }),
      ...(italic && { italic }),
      ...(strike && { strike }),
      ...(link && { link }),
    })),
  }));
}

/* ── Style d'un texte changé ailleurs ─────────────────────────────────── */

const styleOf = ({ text: _text, ...style }: RichRun): Style => style;
const lineStyleOf = ({ runs: _runs, ...style }: RichLine): LineStyle => style;

/** Clé d'un style : deux styles égaux ont la même, quel que soit l'ordre de leurs champs. */
const keyOf = (style: object | null | undefined): string =>
  JSON.stringify(
    Object.entries(style ?? {})
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/** Rassemble les morceaux voisins de même style. */
function joined(runs: RichRun[]): RichRun[] {
  const out: RichRun[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && keyOf(styleOf(last)) === keyOf(styleOf(run))) last.text += run.text;
    else if (run.text) out.push({ ...run });
  }
  return out;
}

/** Au-delà (mots d'un côté × de l'autre), le milieu changé se lit comme un seul remplacement. */
const MAX_CELLS = 1_000_000;
const WORDS = /\n|[^\S\n]+|\S+/g;

/**
 * Place de chaque caractère de `to` dans `from` ; -1 : il est neuf. Préfixe et suffixe communs,
 * puis les mots gardés dans l'ordre entre les deux : plusieurs changements à la fois (tout ce
 * qu'une version d'avant a écrit) ne font perdre le style que de ce qui a changé.
 */
export function matchText(from: string, to: string): Int32Array {
  const map = new Int32Array(to.length).fill(-1);
  const link = (a: number, aEnd: number, b: number, bEnd: number, words: boolean) => {
    while (a < aEnd && b < bEnd && from[a] === to[b]) map[b++] = a++;
    while (aEnd > a && bEnd > b && from[aEnd - 1] === to[bEnd - 1]) map[--bEnd] = --aEnd;
    if (!words || a >= aEnd || b >= bEnd) return;
    const left = from.slice(a, aEnd).match(WORDS) ?? [];
    const right = to.slice(b, bEnd).match(WORDS) ?? [];
    const width = right.length + 1;
    if (left.length * right.length > MAX_CELLS) return;
    // Plus longue suite de mots communs : `best[i][j]` pour les suites qui partent de `i` et `j`.
    const best = new Uint32Array((left.length + 1) * width);
    for (let i = left.length - 1; i >= 0; i--)
      for (let j = right.length - 1; j >= 0; j--)
        best[i * width + j] =
          left[i] === right[j]
            ? best[(i + 1) * width + j + 1] + left[i].length
            : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    let i = 0;
    let j = 0;
    let gapA = a;
    let gapB = b;
    while (i < left.length && j < right.length) {
      if (left[i] === right[j]) {
        // Entre deux mots gardés, un mot retouché garde ses lettres (« Lait » devenu « Laits »).
        link(gapA, a, gapB, b, false);
        for (let n = 0; n < left[i].length; n++) map[b + n] = a + n;
        a += left[i++].length;
        b += right[j++].length;
        gapA = a;
        gapB = b;
      } else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) a += left[i++].length;
      else b += right[j++].length;
    }
    link(gapA, aEnd, gapB, bEnd, false);
  };
  link(0, from.length, 0, to.length, true);
  return map;
}

/** Le style de chaque caractère et de chaque ligne de `text`, pris à `rich`. */
interface Projection {
  /** Style de chaque caractère ; `null` : il n'est pas dans `rich`. */
  chars: (Style | null)[];
  lines: (LineStyle | null)[];
}

function project(rich: RichText, text: string): Projection {
  const from = richPlain(rich);
  const map = matchText(from, text);
  const styles: Style[] = [];
  const lineAt: number[] = [];
  rich.forEach((line, n) => {
    for (const run of line.runs) {
      const style = styleOf(run);
      for (let i = 0; i < run.text.length; i++) {
        styles.push(style);
        lineAt.push(n);
      }
    }
    // Le retour à la ligne qui finit la ligne `n`.
    styles.push({});
    lineAt.push(n);
  });
  const chars = Array.from(map, (at) => (at < 0 ? null : styles[at]));
  // Chaque ligne suit celle de son premier caractère gardé.
  const parts = text.split('\n');
  const starts: number[] = [];
  const found: (number | null)[] = [];
  let start = 0;
  for (const line of parts) {
    starts.push(start);
    let at: number | null = null;
    for (let i = start; i < start + line.length && at === null; i++)
      if (map[i] >= 0 && from[map[i]] !== '\n') at = lineAt[map[i]];
    found.push(at);
    start += line.length + 1;
  }
  // Vidée, ou réécrite en entier : la ligne qui était là, entre les mêmes retours à la ligne, si
  // aucune autre ne la suit déjà (une ligne ajoutée n'est pas cochée parce que la suivante l'est).
  const taken = new Set(found);
  found.forEach((at, n) => {
    if (at !== null) return;
    const before = n ? map[starts[n] - 1] : -1;
    const after = n < parts.length - 1 ? map[starts[n] + parts[n].length] : -1;
    const line =
      before >= 0
        ? lineAt[before] + 1
        : after >= 0
          ? lineAt[after]
          : parts.length === 1 && rich.length === 1
            ? 0
            : null;
    if (line === null || line >= rich.length || taken.has(line)) return;
    taken.add(line);
    found[n] = line;
  });
  const lines = found.map((n) => (n === null ? null : lineStyleOf(rich[n])));
  return { chars, lines };
}

/** Des lignes à partir d'un style par caractère ; ce qui est neuf suit ce qui l'entoure. */
function assemble(text: string, { chars, lines }: Projection): RichLine[] {
  let start = 0;
  return text.split('\n').map((line, n, all) => {
    const runs: RichRun[] = [];
    let before: Style | null = null;
    for (let i = 0; i < line.length;) {
      let style = chars[start + i];
      let end = i + 1;
      if (!style) {
        // Tapé au milieu d'un mot en gras : en gras. Tapé au bord : sans style.
        while (end < line.length && !chars[start + end]) end++;
        const after: Style | null = end < line.length ? chars[start + end] : null;
        style = before && after && keyOf(before) === keyOf(after) ? before : {};
      } else {
        while (end < line.length && chars[start + end] === style) end++;
        before = style;
      }
      runs.push({ ...style, text: line.slice(i, end) });
      i = end;
    }
    start += line.length + 1;
    let own = lines[n];
    if (!own && n > 0 && n < all.length - 1) {
      // Ligne ajoutée au milieu d'une liste : elle en est, pas encore cochée.
      const list = lines[n - 1]?.list;
      if (list && lines[n + 1]?.list === list) own = { list };
    }
    return { ...own, runs: joined(runs) };
  });
}

/** Lignes recalées sur `text` : ce qui n'a pas changé garde son style. */
export function alignRich(rich: RichText, text: string): RichText {
  return richPlain(rich) === text ? rich : assemble(text, project(rich, text));
}

/**
 * Fusion à trois de la mise en forme, une fois les textes fusionnés (`mergeText`) : pour chaque
 * caractère, ce qui a changé ici l'emporte, sinon ce qui a changé ailleurs.
 */
export function mergeRich(
  base: RichText,
  local: RichText,
  remote: RichText,
  text: string,
): RichText {
  const [from, mine, theirs] = [base, local, remote].map((rich) => project(rich, text));
  const pick = <T extends object>(was: T | null, here: T | null, there: T | null) =>
    !here ? there : there && was && keyOf(was) === keyOf(here) ? there : here;
  return assemble(text, {
    chars: mine.chars.map((style, i) => pick(from.chars[i], style, theirs.chars[i])),
    lines: mine.lines.map((style, i) => pick(from.lines[i], style, theirs.lines[i])),
  });
}

export const sameRich = (a: RichText | null, b: RichText | null) =>
  a === b || JSON.stringify(writeRich(a)) === JSON.stringify(writeRich(b));

/* ── Ce que l'écran et les exports en montrent ─────────────────────────── */

/** Numéro de chaque ligne d'une liste numérotée ; une ligne d'un autre genre repart de 1. */
export function lineNumbers(rich: RichText): (number | null)[] {
  let last = 0;
  return rich.map((line) => (line.list === 'number' ? ++last : ((last = 0), null)));
}

/** Retrait des lignes d'une liste, en fois la taille du texte ; un long numéro a plus de place. */
export const listIndent = (number: number | null) =>
  1.5 + 0.6 * Math.max(0, String(number ?? 0).length - 2);

/** Case d'une liste à cocher : son côté, et sa coche dans un carré de 1. */
export const CHECK_SIZE = 0.9;
export const CHECK_MARK = [
  [0.25, 0.52],
  [0.43, 0.7],
  [0.76, 0.32],
] as const;

/** Compartiments d'une forme (`compartments` de la bibliothèque) : une ligne `--` les sépare. */
export function richCompartments(rich: RichText): RichText[] {
  const sections: RichLine[][] = [[]];
  for (const line of rich) {
    if (richPlain([line]).trim() === '--') sections.push([]);
    else sections[sections.length - 1].push(line);
  }
  return sections;
}

/** La même mise en forme sans gras à elle : le gras de l'objet entier vient d'être réglé. */
export const withoutBold = (rich: RichText): RichText =>
  rich.map((line) => ({
    ...line,
    runs: joined(line.runs.map(({ bold: _bold, ...run }) => run)),
  }));

/** Coche ou décoche une ligne d'une liste à cocher ; toute autre ligne ne change pas. */
export const toggleCheck = (rich: RichText, at: number): RichText =>
  rich.map((line, n) => {
    if (n !== at || line.list !== 'check') return line;
    const { checked, ...others } = line;
    return checked ? others : { ...others, checked: true };
  });

/** Liens d'un texte, dans l'ordre, chacun une fois, avec le premier texte qui le porte. */
export function richLinks(rich: RichText | null): { link: RichLink; text: string }[] {
  const found = new Map<string, { link: RichLink; text: string }>();
  for (const line of rich ?? []) {
    let last = '';
    for (const { link, text } of line.runs) {
      const key = link ? keyOf(link) : '';
      const known = found.get(key);
      if (link && !known) found.set(key, { link, text });
      // Un lien en deux morceaux (une partie en gras) reste un seul lien.
      else if (known && last === key) known.text += text;
      last = key;
    }
  }
  return [...found.values()];
}
