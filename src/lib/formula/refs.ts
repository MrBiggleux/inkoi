/**
 * Références de cellules « A1 » : colonnes en lettres, lignes à partir de 1.
 * En interne tout est indexé à partir de 0.
 */

const REF = /^\$?([A-Za-z]{1,3})\$?(\d+)$/;

/** 0 → "A", 25 → "Z", 26 → "AA". */
export function colToLetters(index: number): string {
  let n = Math.floor(index) + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** "A" → 0, "AA" → 26 ; -1 si les lettres sont invalides. */
export function lettersToCol(letters: string): number {
  if (letters === "") return -1;
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    const c = ch.charCodeAt(0) - 64;
    if (c < 1 || c > 26) return -1;
    n = n * 26 + c;
  }
  return n - 1;
}

/** "B3" → { col: 1, row: 2 } ; accepte les « $ » des références absolues. */
export function parseRef(ref: string): { col: number; row: number } | null {
  const m = REF.exec(ref.trim());
  if (!m) return null;
  const row = Number(m[2]);
  if (!Number.isSafeInteger(row) || row < 1) return null;
  return { col: lettersToCol(m[1]), row: row - 1 };
}

export function toRef(col: number, row: number): string {
  return `${colToLetters(col)}${row + 1}`;
}

/** Forme canonique (« $b$3 » → « B3 ») ; null si invalide. */
export function normalizeRef(ref: string): string | null {
  const p = parseRef(ref);
  return p ? toRef(p.col, p.row) : null;
}

/** Bornes d'une plage, coins éventuellement inversés. */
export function rangeBounds(
  from: string,
  to: string,
): { col0: number; row0: number; col1: number; row1: number } | null {
  const a = parseRef(from);
  const b = parseRef(to);
  if (!a || !b) return null;
  return {
    col0: Math.min(a.col, b.col),
    row0: Math.min(a.row, b.row),
    col1: Math.max(a.col, b.col),
    row1: Math.max(a.row, b.row),
  };
}

/** "A1:B2" → [["A1","B1"],["A2","B2"]] (lignes de références) ; [] si invalide. */
export function expandRange(range: string): string[][] {
  const [from, to = from, ...rest] = range.split(":");
  const b = rest.length === 0 ? rangeBounds(from, to) : null;
  if (!b) return [];
  const rows: string[][] = [];
  for (let r = b.row0; r <= b.row1; r++) {
    const row: string[] = [];
    for (let c = b.col0; c <= b.col1; c++) row.push(toRef(c, r));
    rows.push(row);
  }
  return rows;
}
