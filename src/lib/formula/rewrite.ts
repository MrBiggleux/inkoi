/**
 * Réécriture des références d'une formule après un changement de structure du classeur, comme
 * Excel : lignes ou colonnes insérées ou supprimées, feuille renommée ou supprimée. Seules les
 * références touchées changent ; le reste du texte (espaces, séparateurs, noms de fonctions) est
 * gardé tel quel. Une cellule supprimée devient `#REF!` ; une plage supprimée en partie rétrécit,
 * et ne vaut `#REF!` que si elle disparaît entièrement.
 */
import { sameSheet } from './parser';
import { colToLetters, lettersToCol } from './refs';
import { COLUMN, ROW, type Token, tokenize } from './tokenizer';

export type StructureEdit =
  /** `count` > 0 : insertion avant `at` ; < 0 : suppression de `-count` à partir de `at`. */
  | { kind: 'rows' | 'cols'; sheet: string; at: number; count: number }
  | { kind: 'renameSheet'; from: string; to: string }
  | { kind: 'deleteSheet'; sheet: string };

interface Parts {
  col: number;
  row: number;
  colAbs: boolean;
  rowAbs: boolean;
}

const PARTS = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/;

function partsOf(ref: string): Parts | null {
  const m = PARTS.exec(ref);
  if (!m) return null;
  return {
    colAbs: m[1] === '$',
    col: lettersToCol(m[2]),
    rowAbs: m[3] === '$',
    row: Number(m[4]) - 1,
  };
}

const refText = (p: Parts) =>
  `${p.colAbs ? '$' : ''}${colToLetters(p.col)}${p.rowAbs ? '$' : ''}${p.row + 1}`;

/** Nom de feuille tel qu'il s'écrit dans une formule : entre apostrophes s'il le faut. */
export function quoteSheet(name: string): string {
  const plain = /^[A-Za-z_À-ɏ][\wÀ-ɏ.]*$/.test(name) && !/^\$?[A-Za-z]{1,3}\$?\d+$/.test(name);
  return plain ? name : `'${name.replace(/'/g, "''")}'`;
}

/** Position d'une extrémité après le changement ; `null` : elle a été supprimée. */
function moved(index: number, at: number, count: number): number | null {
  if (count > 0) return index >= at ? index + count : index;
  const gone = -count;
  if (index < at) return index;
  if (index < at + gone) return null;
  return index - gone;
}

/** Réécrit une formule (« =… ») de la feuille `home` ; toute autre saisie est rendue telle quelle. */
export function rewriteFormula(input: string, home: string, edit: StructureEdit): string {
  const lead = input.length - input.trimStart().length;
  if (input[lead] !== '=') return input;
  const src = input.slice(lead + 1);
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return input; // Formule déjà invalide : on n'y touche pas.
  }

  // Remplacements à appliquer, de la fin vers le début pour garder les positions valables.
  const edits: { from: number; to: number; text: string }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i];
    const whole = wholeRange(tokens, i);
    if (whole) {
      i += 2;
      const last = tokens[i];
      wholeEdits(first, last, whole, home, edit, edits);
      continue;
    }
    if (first.type !== 'ref') continue;
    const last =
      tokens[i + 1]?.type === ':' && tokens[i + 2]?.type === 'ref' ? tokens[i + 2] : undefined;
    if (last) i += 2;
    const target = first.sheet ?? home;

    if (edit.kind === 'renameSheet') {
      for (const token of last ? [first, last] : [first])
        if (token.sheet !== undefined && sameSheet(token.sheet, edit.from))
          edits.push({
            from: token.pos,
            to: token.end - token.value.length,
            text: `${quoteSheet(edit.to)}!`,
          });
      continue;
    }
    if (edit.kind === 'deleteSheet') {
      if (first.sheet !== undefined && sameSheet(first.sheet, edit.sheet))
        edits.push({ from: first.pos, to: (last ?? first).end, text: '#REF!' });
      continue;
    }
    if (!sameSheet(target, edit.sheet)) continue;

    const a = partsOf(first.value);
    const b = last ? partsOf(last.value) : null;
    if (!a || (last && !b)) continue;
    const axis = edit.kind === 'rows' ? 'row' : 'col';
    const replace = (token: Token, p: Parts) =>
      edits.push({ from: token.end - token.value.length, to: token.end, text: refText(p) });

    if (!last || !b) {
      const next = moved(a[axis], edit.at, edit.count);
      if (next === null) edits.push({ from: first.pos, to: first.end, text: '#REF!' });
      else if (next !== a[axis]) replace(first, { ...a, [axis]: next });
      continue;
    }
    // Plage : chaque extrémité suit le changement ; une extrémité supprimée se replie sur la
    // première ligne (ou colonne) restante de la plage.
    const lowFirst = a[axis] <= b[axis];
    const low = lowFirst ? a : b;
    const high = lowFirst ? b : a;
    let newLow = moved(low[axis], edit.at, edit.count);
    let newHigh = moved(high[axis], edit.at, edit.count);
    if (edit.count < 0) {
      newLow ??= edit.at;
      newHigh ??= edit.at - 1;
    }
    if (newLow === null || newHigh === null || newLow > newHigh) {
      edits.push({ from: first.pos, to: last.end, text: '#REF!' });
      continue;
    }
    const lowToken = lowFirst ? first : last;
    const highToken = lowFirst ? last : first;
    if (newLow !== low[axis]) replace(lowToken, { ...low, [axis]: newLow });
    if (newHigh !== high[axis]) replace(highToken, { ...high, [axis]: newHigh });
  }

  if (edits.length === 0) return input;
  let out = src;
  for (const e of edits.sort((x, y) => y.from - x.from))
    out = out.slice(0, e.from) + e.text + out.slice(e.to);
  return `${input.slice(0, lead)}=${out}`;
}

/** Plage entière qui commence au jeton `i` (`A:C`, `$2:$5`, `Ventes!A:A`) : son axe. */
function wholeRange(tokens: Token[], i: number): 'cols' | 'rows' | null {
  const [a, colon, b] = [tokens[i], tokens[i + 1], tokens[i + 2]];
  if (colon?.type !== ':' || !b) return null;
  const isPart = (t: Token) => t.type === 'name' || t.type === 'number';
  if (!isPart(a) || !isPart(b)) return null;
  if (COLUMN.test(a.value) && COLUMN.test(b.value)) return 'cols';
  if (ROW.test(a.value) && ROW.test(b.value)) return 'rows';
  return null;
}

/** Réécriture d'une plage entière : même règle que les plages de cellules, sur un seul axe. */
function wholeEdits(
  first: Token,
  last: Token,
  axis: 'cols' | 'rows',
  home: string,
  edit: StructureEdit,
  edits: { from: number; to: number; text: string }[],
): void {
  if (edit.kind === 'renameSheet') {
    for (const token of [first, last])
      if (token.sheet !== undefined && sameSheet(token.sheet, edit.from))
        edits.push({
          from: token.pos,
          to: token.end - token.value.length,
          text: `${quoteSheet(edit.to)}!`,
        });
    return;
  }
  if (edit.kind === 'deleteSheet') {
    if (first.sheet !== undefined && sameSheet(first.sheet, edit.sheet))
      edits.push({ from: first.pos, to: last.end, text: '#REF!' });
    return;
  }
  if (edit.kind !== axis || !sameSheet(first.sheet ?? home, edit.sheet)) return;
  const index = (t: Token) => {
    const v = t.value.replace('$', '');
    return axis === 'cols' ? lettersToCol(v) : Number(v) - 1;
  };
  const text = (t: Token, n: number) =>
    `${t.value.startsWith('$') ? '$' : ''}${axis === 'cols' ? colToLetters(n) : n + 1}`;
  const lowFirst = index(first) <= index(last);
  const [lowToken, highToken] = lowFirst ? [first, last] : [last, first];
  let newLow = moved(index(lowToken), edit.at, edit.count);
  let newHigh = moved(index(highToken), edit.at, edit.count);
  if (edit.count < 0) {
    newLow ??= edit.at;
    newHigh ??= edit.at - 1;
  }
  if (newLow === null || newHigh === null || newLow > newHigh) {
    edits.push({ from: first.pos, to: last.end, text: '#REF!' });
    return;
  }
  for (const [token, n] of [
    [lowToken, newLow],
    [highToken, newHigh],
  ] as const)
    if (n !== index(token))
      edits.push({ from: token.end - token.value.length, to: token.end, text: text(token, n) });
}

/**
 * Formule recopiée ou collée `dc` colonnes et `dr` lignes plus loin : les références relatives
 * suivent, celles marquées `$` restent fixes (`=A1*$B$1` recopiée d'une ligne vers le bas donne
 * `=A2*$B$1`). Une référence qui sortirait de la feuille devient `#REF!`, comme dans Excel.
 */
export function offsetFormula(input: string, dc: number, dr: number): string {
  const lead = input.length - input.trimStart().length;
  if (input[lead] !== '=' || (dc === 0 && dr === 0)) return input;
  const src = input.slice(lead + 1);
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return input;
  }
  const edits: { from: number; to: number; text: string }[] = [];
  const valueStart = (t: Token) => t.end - t.value.length;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const whole = wholeRange(tokens, i);
    if (whole) {
      const last = tokens[i + 2];
      i += 2;
      const delta = whole === 'cols' ? dc : dr;
      const parts = [token, last].map((t) => {
        if (t.value.startsWith('$')) return { t, text: t.value };
        const v = t.value;
        const n = whole === 'cols' ? lettersToCol(v) + delta : Number(v) - 1 + delta;
        return n < 0 ? null : { t, text: whole === 'cols' ? colToLetters(n) : String(n + 1) };
      });
      if (parts.some((p) => p === null))
        edits.push({ from: token.pos, to: last.end, text: '#REF!' });
      else
        for (const p of parts as { t: Token; text: string }[])
          if (p.text !== p.t.value)
            edits.push({ from: valueStart(p.t), to: p.t.end, text: p.text });
      continue;
    }
    if (token.type !== 'ref') continue;
    const p = partsOf(token.value);
    if (!p) continue;
    const moved = {
      ...p,
      col: p.colAbs ? p.col : p.col + dc,
      row: p.rowAbs ? p.row : p.row + dr,
    };
    if (moved.col < 0 || moved.row < 0)
      edits.push({ from: token.pos, to: token.end, text: '#REF!' });
    else if (moved.col !== p.col || moved.row !== p.row)
      edits.push({ from: valueStart(token), to: token.end, text: refText(moved) });
  }
  if (edits.length === 0) return input;
  let out = src;
  for (const e of edits.sort((x, y) => y.from - x.from))
    out = out.slice(0, e.from) + e.text + out.slice(e.to);
  return `${input.slice(0, lead)}=${out}`;
}
