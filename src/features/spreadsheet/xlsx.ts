/**
 * Classeurs Excel (`.xlsx`, Office Open XML) : export et import d'un tableur (#20), sans
 * bibliothèque de plus que fflate (zip) et le DOMParser du navigateur. Repris dans les deux sens :
 * feuilles et leurs noms, valeurs, formules (`excel.ts` : noms anglais, virgules), gras,
 * italique, alignement, couleurs, formats (nombre, monétaire, pourcentage, date), largeur des
 * colonnes et mise en forme conditionnelle (comparaisons, texte, vide, formule, échelle de
 * couleurs, barres de données). Les graphiques restent dans Inkoi (pas de graphique Excel).
 * Testé dans `xlsx.test.ts` ; le fichier produit est relu par le lecteur, et par LibreOffice
 * pendant le développement.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  isError,
  offsetFormula,
  parseDate,
  parseLiteral,
  parseRef,
  toRef,
  type FormulaValue,
} from '@/lib/formula';
import { fromExcelFormula, toExcelFormula } from '@/lib/formula/excel';
import { uid } from '@/lib/id';
import type {
  ConditionalRule,
  RuleKind,
  SheetCell,
  SheetContent,
  Workbook,
  WorkbookContent,
} from './model';
import { EMPTY_SHEET } from './model';
import { workbookValues } from './workbook';

// --- Écriture ------------------------------------------------------------------------------

/** Caractères de contrôle interdits dans un document XML 1.0 (sauf tabulation et sauts de ligne). */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/** Texte sûr dans un document XML : échappé, sans caractères de contrôle interdits. */
const xmlText = (text: string) =>
  text.replace(CONTROL, '').replace(/[&<>"']/g, (c) => XML_ESCAPES[c]);

/** `#rrggbb` → `FFRRGGBB` (couleur opaque d'Excel) ; `null` pour toute autre écriture. */
const argb = (color: string | undefined) =>
  color && /^#[0-9a-f]{6}$/i.test(color) ? `FF${color.slice(1).toUpperCase()}` : null;

/** Largeur d'Excel (en caractères) d'une colonne de `px` pixels, et l'inverse. */
const PX_PER_CHAR = 7;

/** Formats de nombre : identifiants intégrés d'Excel, sauf le monétaire (personnalisé). */
const CURRENCY_FMT = { id: 164, code: '#,##0.00\\ "€"' };
const NUM_FMT_IDS: Record<NonNullable<SheetCell['format']>, number> = {
  auto: 0,
  number: 4,
  currency: CURRENCY_FMT.id,
  percent: 10,
  date: 14,
};

interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  color?: string;
  fill?: string;
  align?: SheetCell['align'];
  numFmt: number;
}

/** Table des styles : polices, fonds et combinaisons (`cellXfs`), dédoublonnés. */
class Styles {
  fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  fills = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ];
  xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  dxfs: string[] = [];
  private index = new Map<string, number>();

  private add(list: string[], xml: string): number {
    const at = list.indexOf(xml);
    if (at >= 0) return at;
    list.push(xml);
    return list.length - 1;
  }

  private font(bold?: boolean, italic?: boolean, color?: string | null) {
    return `<font>${bold ? '<b/>' : ''}${italic ? '<i/>' : ''}<sz val="11"/>${color ? `<color rgb="${color}"/>` : ''}<name val="Calibri"/></font>`;
  }

  /** Numéro de style d'une cellule (0 : aucun). */
  cell(style: CellStyle): number {
    const color = argb(style.color);
    const fill = argb(style.fill);
    if (!style.bold && !style.italic && !color && !fill && !style.align && !style.numFmt) return 0;
    const key = JSON.stringify([style.bold, style.italic, color, fill, style.align, style.numFmt]);
    const known = this.index.get(key);
    if (known !== undefined) return known;
    const fontId = this.add(this.fonts, this.font(style.bold, style.italic, color));
    const fillId = fill
      ? this.add(
          this.fills,
          `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor indexed="64"/></patternFill></fill>`,
        )
      : 0;
    const attrs = [
      `numFmtId="${style.numFmt}"`,
      `fontId="${fontId}"`,
      `fillId="${fillId}"`,
      'borderId="0"',
      'xfId="0"',
      style.numFmt ? 'applyNumberFormat="1"' : '',
      fontId ? 'applyFont="1"' : '',
      fillId ? 'applyFill="1"' : '',
      style.align ? 'applyAlignment="1"' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const xf = style.align
      ? `<xf ${attrs}><alignment horizontal="${style.align}"/></xf>`
      : `<xf ${attrs}/>`;
    this.xfs.push(xf);
    this.index.set(key, this.xfs.length - 1);
    return this.xfs.length - 1;
  }

  /** Style différentiel d'une règle conditionnelle (`dxfId`). */
  dxf(rule: ConditionalRule): number {
    const color = argb(rule.color);
    const fill = argb(rule.fill);
    const font =
      rule.bold || color
        ? `<font>${rule.bold ? '<b/>' : ''}${color ? `<color rgb="${color}"/>` : ''}</font>`
        : '';
    const fillXml = fill
      ? `<fill><patternFill patternType="solid"><fgColor rgb="${fill}"/><bgColor rgb="${fill}"/></patternFill></fill>`
      : '';
    return this.add(this.dxfs, `<dxf>${font}${fillXml}</dxf>`);
  }

  xml(): string {
    const list = (tag: string, items: string[]) =>
      `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `<numFmts count="1"><numFmt numFmtId="${CURRENCY_FMT.id}" formatCode="${xmlText(CURRENCY_FMT.code)}"/></numFmts>` +
      list('fonts', this.fonts) +
      list('fills', this.fills) +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      list('cellXfs', this.xfs) +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      list('dxfs', this.dxfs) +
      '</styleSheet>'
    );
  }
}

/** Opérateur Excel d'une règle « valeur ». */
const OPERATORS: Partial<Record<RuleKind, string>> = {
  greater: 'greaterThan',
  greaterOrEqual: 'greaterThanOrEqual',
  less: 'lessThan',
  lessOrEqual: 'lessThanOrEqual',
  between: 'between',
  equal: 'equal',
  notEqual: 'notEqual',
};

/** Valeur d'une règle écrite en formule Excel : nombre, texte entre guillemets ou formule. */
function ruleOperand(value: string | undefined): string {
  const s = value?.trim() ?? '';
  if (s.startsWith('=')) return toExcelFormula(s) ?? '0';
  const literal = parseLiteral(s);
  if (typeof literal === 'number') return String(literal);
  if (typeof literal === 'boolean') return literal ? 'TRUE' : 'FALSE';
  return `"${s.replace(/"/g, '""')}"`;
}

/** Règles conditionnelles d'une feuille en `<conditionalFormatting>`. */
function conditionalXml(rules: ConditionalRule[], styles: Styles): string {
  let priority = 1;
  return rules
    .map((rule) => {
      const sqref = rule.range.replace(/\$/g, '').toUpperCase();
      const first = sqref.split(':')[0];
      const cell = /^\d+$/.test(first) ? `A${first}` : /^[A-Z]+$/.test(first) ? `${first}1` : first;
      const p = priority++;
      let body: string;
      if (rule.kind === 'scale') {
        const [low, high] = [argb(rule.low), argb(rule.high)];
        if (!low || !high) return '';
        body = `<cfRule type="colorScale" priority="${p}"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="${low}"/><color rgb="${high}"/></colorScale></cfRule>`;
      } else if (rule.kind === 'bars') {
        const bar = argb(rule.bar);
        if (!bar) return '';
        body = `<cfRule type="dataBar" priority="${p}"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="${bar}"/></dataBar></cfRule>`;
      } else {
        const dxf = styles.dxf(rule);
        const head = `priority="${p}" dxfId="${dxf}"`;
        if (rule.kind === 'contains') {
          const text = (rule.value ?? '').replace(/"/g, '""');
          body = `<cfRule type="containsText" ${head} operator="containsText" text="${xmlText(rule.value ?? '')}"><formula>${xmlText(`NOT(ISERROR(SEARCH("${text}",${cell})))`)}</formula></cfRule>`;
        } else if (rule.kind === 'empty')
          body = `<cfRule type="containsBlanks" ${head}><formula>LEN(TRIM(${cell}))=0</formula></cfRule>`;
        else if (rule.kind === 'notEmpty')
          body = `<cfRule type="notContainsBlanks" ${head}><formula>LEN(TRIM(${cell}))&gt;0</formula></cfRule>`;
        else if (rule.kind === 'formula') {
          const source = (rule.value ?? '').trim();
          const formula = toExcelFormula(source.startsWith('=') ? source : `=${source}`);
          if (!formula) return '';
          body = `<cfRule type="expression" ${head}><formula>${xmlText(formula)}</formula></cfRule>`;
        } else {
          const operator = OPERATORS[rule.kind];
          if (!operator) return '';
          const formulas = [rule.value, ...(rule.kind === 'between' ? [rule.value2] : [])]
            .map((v) => `<formula>${xmlText(ruleOperand(v))}</formula>`)
            .join('');
          body = `<cfRule type="cellIs" ${head} operator="${operator}">${formulas}</cfRule>`;
        }
      }
      return `<conditionalFormatting sqref="${xmlText(sqref)}">${body}</conditionalFormatting>`;
    })
    .join('');
}

/** Valeur calculée d'une formule, en cache dans le fichier (Excel l'affiche avant de recalculer). */
function cachedValue(value: FormulaValue): { type: string; xml: string } {
  if (typeof value === 'number') return { type: '', xml: `<v>${value}</v>` };
  if (typeof value === 'boolean') return { type: ' t="b"', xml: `<v>${value ? 1 : 0}</v>` };
  if (isError(value)) return { type: ' t="e"', xml: `<v>${xmlText(value.code)}</v>` };
  return { type: ' t="str"', xml: `<v>${xmlText(value === null ? '' : String(value))}</v>` };
}

function sheetXml(
  sheet: SheetContent,
  values: Record<string, FormulaValue>,
  styles: Styles,
): string {
  const rows = new Map<number, { col: number; xml: string }[]>();
  for (const [ref, cell] of Object.entries(sheet.cells)) {
    const pos = parseRef(ref);
    if (!pos) continue;
    let format = cell.format ?? 'auto';
    let content = '';
    let type = '';
    const formula = cell.v.trim().startsWith('=') ? toExcelFormula(cell.v) : null;
    if (formula !== null) {
      const cached = cachedValue(values[ref] ?? null);
      type = cached.type;
      content = `<f>${xmlText(formula)}</f>${cached.xml}`;
    } else if (cell.v !== '') {
      const literal = cell.v.startsWith("'") ? cell.v.slice(1) : parseLiteral(cell.v);
      const date =
        typeof literal === 'string' && !cell.v.startsWith("'") ? parseDate(literal) : null;
      if (typeof literal === 'number') content = `<v>${literal}</v>`;
      else if (date !== null) {
        // Date écrite : un numéro de série au format date, comme si on l'avait tapée dans Excel.
        content = `<v>${date}</v>`;
        if (format === 'auto') format = 'date';
      } else if (typeof literal === 'boolean') {
        type = ' t="b"';
        content = `<v>${literal ? 1 : 0}</v>`;
      } else if (literal !== null) {
        type = ' t="inlineStr"';
        content = `<is><t xml:space="preserve">${xmlText(String(literal))}</t></is>`;
      }
    }
    const s = styles.cell({
      bold: cell.bold,
      italic: cell.italic,
      color: cell.color,
      fill: cell.fill,
      align: cell.align,
      numFmt: NUM_FMT_IDS[format],
    });
    if (!content && !s) continue;
    const list = rows.get(pos.row) ?? [];
    list.push({ col: pos.col, xml: `<c r="${ref}"${s ? ` s="${s}"` : ''}${type}>${content}</c>` });
    rows.set(pos.row, list);
  }
  const data = [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(
      ([row, cells]) =>
        `<row r="${row + 1}">${cells
          .sort((a, b) => a.col - b.col)
          .map((c) => c.xml)
          .join('')}</row>`,
    )
    .join('');
  const widths = Object.entries(sheet.colWidths ?? {})
    .map(([col, px]) => [Number(col), px] as const)
    .sort(([a], [b]) => a - b)
    .map(
      ([col, px]) =>
        `<col min="${col + 1}" max="${col + 1}" width="${(px / PX_PER_CHAR).toFixed(2)}" customWidth="1"/>`,
    )
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    (widths ? `<cols>${widths}</cols>` : '') +
    `<sheetData>${data}</sheetData>` +
    conditionalXml(sheet.rules ?? [], styles) +
    '</worksheet>'
  );
}

/** Classeur en fichier `.xlsx` (zip). */
export function workbookToXlsx(workbook: Workbook): Uint8Array {
  const values = workbookValues(workbook);
  const styles = new Styles();
  const sheets = workbook.sheets.map((sheet, i) => sheetXml(sheet, values[i], styles));
  const files: Record<string, Uint8Array> = {};
  const put = (path: string, xml: string) => (files[path] = strToU8(xml));
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  put(
    '[Content_Types].xml',
    head +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join('') +
      '</Types>',
  );
  put(
    '_rels/.rels',
    head +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
  );
  put(
    'xl/workbook.xml',
    head +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<bookViews><workbookView activeTab="${workbook.active}"/></bookViews><sheets>` +
      workbook.sheets
        .map(
          (sheet, i) =>
            `<sheet name="${xmlText(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
        )
        .join('') +
      '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>',
  );
  put(
    'xl/_rels/workbook.xml.rels',
    head +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join('') +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      '</Relationships>',
  );
  sheets.forEach((xml, i) => put(`xl/worksheets/sheet${i + 1}.xml`, xml));
  // Les styles en dernier : les règles conditionnelles y ont ajouté leurs `dxf`.
  put('xl/styles.xml', styles.xml());
  return zipSync(files, { level: 6 });
}

// --- Lecture -------------------------------------------------------------------------------

/** Fichier refusé : pas un classeur, ou trop gros une fois décompressé. */
export class XlsxError extends Error {
  constructor(readonly code: 'invalid' | 'tooLarge' | 'empty') {
    super(code);
  }
}

/** Bornes d'un import : au-delà, la feuille est tronquée (`truncated` du résultat). */
export const XLSX_LIMITS = {
  /** Taille décompressée des fichiers lus (bombe zip). */
  bytes: 64 * 1024 * 1024,
  rows: 5000,
  cols: 200,
};

export interface XlsxImport {
  content: WorkbookContent;
  /** Feuilles tronquées (plus de `XLSX_LIMITS.rows` lignes ou `cols` colonnes). */
  truncated: string[];
}

type Files = Record<string, Uint8Array>;

const parse = (files: Files, path: string): Document | null => {
  const data = files[path];
  if (!data) return null;
  const doc = new DOMParser().parseFromString(strFromU8(data), 'application/xml');
  return doc.getElementsByTagName('parsererror').length ? null : doc;
};

/** Éléments d'un nom local, quel que soit le préfixe d'espace de noms. */
const all = (root: Document | Element, name: string): Element[] =>
  [...root.getElementsByTagName('*')].filter((e) => e.localName === name);
const kids = (el: Element, name: string): Element[] =>
  [...el.children].filter((c) => c.localName === name);
const kid = (el: Element, name: string): Element | undefined => kids(el, name)[0];

/** `FFRRGGBB` → `#rrggbb` ; les couleurs de thème ou indexées sont ignorées. */
const hex = (el: Element | undefined): string | undefined => {
  const rgb = el?.getAttribute('rgb');
  return rgb && /^[0-9a-f]{8}$/i.test(rgb) ? `#${rgb.slice(2).toLowerCase()}` : undefined;
};

/** Chemin d'une cible de relation, relatif au dossier `xl/`. */
const resolve = (target: string) =>
  target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;

/** Format d'Inkoi d'un format de nombre Excel (identifiant intégré ou code). */
function formatOf(id: number, code: string | undefined): SheetCell['format'] {
  if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return 'date';
  if (id === 9 || id === 10) return 'percent';
  if (id >= 5 && id <= 8) return 'currency';
  if (id >= 1 && id <= 4) return 'number';
  if (!code) return undefined;
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, (m) => (m.startsWith('"') ? m : ''));
  if (/%/.test(bare)) return 'percent';
  if (/[€$£¥]/.test(code)) return 'currency';
  if (/[dmy]/i.test(bare.replace(/"[^"]*"/g, ''))) return 'date';
  if (/[0#]/.test(bare)) return 'number';
  return undefined;
}

interface XfStyle {
  bold?: boolean;
  italic?: boolean;
  color?: string;
  fill?: string;
  align?: SheetCell['align'];
  format?: SheetCell['format'];
}

function readStyles(doc: Document | null): { xfs: XfStyle[]; dxfs: Partial<ConditionalRule>[] } {
  if (!doc) return { xfs: [], dxfs: [] };
  const codes = new Map(
    all(doc, 'numFmt').map((n) => [
      Number(n.getAttribute('numFmtId')),
      n.getAttribute('formatCode') ?? '',
    ]),
  );
  const fontOf = (font: Element | undefined) => ({
    bold: font && kid(font, 'b') && kid(font, 'b')?.getAttribute('val') !== '0' ? true : undefined,
    italic:
      font && kid(font, 'i') && kid(font, 'i')?.getAttribute('val') !== '0' ? true : undefined,
    color: font ? hex(kid(font, 'color')) : undefined,
  });
  const fillOf = (fill: Element | undefined) => {
    const pattern = fill && kid(fill, 'patternFill');
    if (!pattern || pattern.getAttribute('patternType') === 'none') return undefined;
    return hex(kid(pattern, 'fgColor')) ?? hex(kid(pattern, 'bgColor'));
  };
  const fonts = all(doc, 'fonts').flatMap((f) => kids(f, 'font'));
  const fills = all(doc, 'fills').flatMap((f) => kids(f, 'fill'));
  const xfs = all(doc, 'cellXfs')
    .flatMap((x) => kids(x, 'xf'))
    .map((xf): XfStyle => {
      const id = Number(xf.getAttribute('numFmtId') ?? 0);
      const horizontal = kid(xf, 'alignment')?.getAttribute('horizontal');
      const fill = fillOf(fills[Number(xf.getAttribute('fillId') ?? 0)]);
      return {
        ...fontOf(fonts[Number(xf.getAttribute('fontId') ?? 0)]),
        fill,
        align:
          horizontal === 'left' || horizontal === 'center' || horizontal === 'right'
            ? horizontal
            : undefined,
        format: formatOf(id, codes.get(id)),
      };
    });
  const dxfs = all(doc, 'dxfs')
    .flatMap((d) => kids(d, 'dxf'))
    .map((dxf) => {
      const font = fontOf(kid(dxf, 'font'));
      return { color: font.color, bold: font.bold, fill: fillOf(kid(dxf, 'fill')) };
    });
  return { xfs, dxfs };
}

/** Texte d'une chaîne partagée ou en ligne : ses `<t>`, runs compris. */
const textOf = (el: Element) =>
  all(el, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh') // Furigana : ignorés.
    .map((t) => t.textContent ?? '')
    .join('');

const KINDS_BY_OPERATOR: Record<string, RuleKind> = {
  greaterThan: 'greater',
  greaterThanOrEqual: 'greaterOrEqual',
  lessThan: 'less',
  lessThanOrEqual: 'lessOrEqual',
  between: 'between',
  equal: 'equal',
  notEqual: 'notEqual',
};

/** Valeur d'une formule de règle Excel pour Inkoi : nombre ou texte tel quel, sinon formule. */
function operandOf(formula: string | undefined, english: boolean): string | undefined {
  if (formula === undefined) return undefined;
  const s = formula.trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return s;
  const text = /^"((?:[^"]|"")*)"$/.exec(s);
  if (text) return text[1].replace(/""/g, '"');
  return fromExcelFormula(s, english);
}

function readRules(
  sheet: Document,
  dxfs: Partial<ConditionalRule>[],
  english: boolean,
): ConditionalRule[] {
  const rules: { priority: number; rule: ConditionalRule }[] = [];
  for (const block of all(sheet, 'conditionalFormatting')) {
    // Plusieurs plages (`A1:A5 C1:C5`) : la première seulement, Inkoi en garde une par règle.
    const range = (block.getAttribute('sqref') ?? '').split(/\s+/)[0];
    if (!range) continue;
    for (const cf of kids(block, 'cfRule')) {
      const type = cf.getAttribute('type');
      const priority = Number(cf.getAttribute('priority') ?? 999);
      const formulas = kids(cf, 'formula').map((f) => f.textContent ?? '');
      const style = dxfs[Number(cf.getAttribute('dxfId') ?? -1)] ?? {};
      const base = { id: uid(), range, fill: style.fill, color: style.color, bold: style.bold };
      let rule: ConditionalRule | null = null;
      if (type === 'cellIs') {
        const kind = KINDS_BY_OPERATOR[cf.getAttribute('operator') ?? ''];
        if (kind)
          rule = {
            ...base,
            kind,
            value: operandOf(formulas[0], english),
            ...(kind === 'between' ? { value2: operandOf(formulas[1], english) } : {}),
          };
      } else if (type === 'containsText')
        rule = { ...base, kind: 'contains', value: cf.getAttribute('text') ?? '' };
      else if (type === 'containsBlanks') rule = { ...base, kind: 'empty' };
      else if (type === 'notContainsBlanks') rule = { ...base, kind: 'notEmpty' };
      else if (type === 'expression' && formulas[0])
        rule = { ...base, kind: 'formula', value: fromExcelFormula(formulas[0], english) };
      else if (type === 'colorScale') {
        const colors = all(cf, 'color').map((c) => hex(c));
        const [low, high] = [colors[0], colors[colors.length - 1]];
        if (low && high) rule = { id: base.id, range, kind: 'scale', low, high };
      } else if (type === 'dataBar') {
        const bar = hex(all(cf, 'color')[0]);
        if (bar) rule = { id: base.id, range, kind: 'bars', bar };
      }
      if (rule) rules.push({ priority, rule: JSON.parse(JSON.stringify(rule)) as ConditionalRule });
    }
  }
  return rules.sort((a, b) => a.priority - b.priority).map((r) => r.rule);
}

function readSheet(
  doc: Document,
  name: string,
  strings: string[],
  styles: ReturnType<typeof readStyles>,
  english: boolean,
): { sheet: SheetContent; truncated: boolean } {
  const cells: Record<string, SheetCell> = {};
  let truncated = false;
  let maxRow = 0;
  let maxCol = 0;
  // Formules partagées : la formule maîtresse et sa cellule, recopiées dans les autres.
  const shared = new Map<string, { formula: string; row: number; col: number }>();
  for (const c of all(doc, 'c')) {
    const ref = c.getAttribute('r');
    const pos = ref ? parseRef(ref) : null;
    if (!ref || !pos) continue;
    if (pos.row >= XLSX_LIMITS.rows || pos.col >= XLSX_LIMITS.cols) {
      truncated = true;
      continue;
    }
    const style = styles.xfs[Number(c.getAttribute('s') ?? 0)] ?? {};
    const type = c.getAttribute('t');
    const v = kid(c, 'v')?.textContent ?? '';
    const f = kid(c, 'f');
    let input = '';
    if (f) {
      const si = f.getAttribute('si');
      let formula = f.textContent ?? '';
      if (f.getAttribute('t') === 'shared' && si !== null) {
        const master = shared.get(si);
        if (formula) shared.set(si, { formula, ...pos });
        else if (master)
          formula = offsetFormula(
            `=${master.formula}`,
            pos.col - master.col,
            pos.row - master.row,
          ).slice(1);
      }
      if (formula) input = fromExcelFormula(formula, english);
    }
    if (!input) {
      if (type === 's') input = strings[Number(v)] ?? '';
      else if (type === 'inlineStr') input = textOf(kid(c, 'is') ?? c);
      else if (type === 'str') input = v;
      else if (type === 'b')
        input = v === '1' ? (english ? 'TRUE' : 'VRAI') : english ? 'FALSE' : 'FAUX';
      else if (type === 'e') input = v;
      else input = v;
      // Texte qui ressemblerait à un nombre, une date ou une formule : gardé en texte.
      if ((type === 's' || type === 'inlineStr' || type === 'str') && input !== '') {
        const literal = parseLiteral(input);
        if (typeof literal !== 'string' || input.startsWith('=') || parseDate(input) !== null)
          input = `'${input}`;
      }
    }
    const cell: SheetCell = { v: input };
    if (style.bold) cell.bold = true;
    if (style.italic) cell.italic = true;
    if (style.align) cell.align = style.align;
    if (style.format && style.format !== 'auto') cell.format = style.format;
    // Noir explicite (souvent posé par défaut) : laissé au thème, lisible en mode sombre.
    if (style.color && !/^#0{6}$/.test(style.color)) cell.color = style.color;
    if (style.fill) cell.fill = style.fill;
    if (input === '' && Object.keys(cell).length === 1) continue;
    cells[toRef(pos.col, pos.row)] = cell;
    maxRow = Math.max(maxRow, pos.row + 1);
    maxCol = Math.max(maxCol, pos.col + 1);
  }
  const colWidths: Record<number, number> = {};
  for (const col of all(doc, 'col')) {
    const width = Number(col.getAttribute('width'));
    if (!width || col.getAttribute('customWidth') !== '1') continue;
    const min = Number(col.getAttribute('min'));
    const max = Math.min(Number(col.getAttribute('max')), XLSX_LIMITS.cols);
    for (let i = min; i <= max && i - min < 200; i++)
      colWidths[i - 1] = Math.max(48, Math.round(width * PX_PER_CHAR));
  }
  const rules = readRules(doc, styles.dxfs, english);
  return {
    sheet: {
      name,
      cells,
      rows: Math.max(EMPTY_SHEET.rows, maxRow + 10),
      cols: Math.max(EMPTY_SHEET.cols, maxCol + 2),
      colWidths,
      charts: [],
      ...(rules.length ? { rules } : {}),
    },
    truncated,
  };
}

/**
 * Lit un fichier `.xlsx` (ou `.xlsm`) en contenu de tableur : une feuille par feuille du
 * classeur. `english` : formules écrites avec les noms anglais (`SUM`) et la virgule, sinon en
 * français (`SOMME`, `;`), comme la langue de l'interface.
 */
export function readXlsx(bytes: Uint8Array, english = false): XlsxImport {
  let total = 0;
  let files: Files;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        if (
          !file.name.startsWith('xl/') ||
          (!file.name.endsWith('.xml') && !file.name.endsWith('.rels'))
        )
          return false;
        total += file.originalSize;
        if (total > XLSX_LIMITS.bytes) throw new XlsxError('tooLarge');
        return true;
      },
    });
  } catch (error) {
    if (error instanceof XlsxError) throw error;
    throw new XlsxError('invalid');
  }
  const book = parse(files, 'xl/workbook.xml');
  if (!book) throw new XlsxError('invalid');
  const relsDoc = parse(files, 'xl/_rels/workbook.xml.rels');
  const rels = new Map(
    (relsDoc ? all(relsDoc, 'Relationship') : []).map((r) => [
      r.getAttribute('Id') ?? '',
      resolve(r.getAttribute('Target') ?? ''),
    ]),
  );
  const shared = parse(files, 'xl/sharedStrings.xml');
  const strings = shared ? all(shared, 'si').map(textOf) : [];
  const styles = readStyles(parse(files, 'xl/styles.xml'));
  const truncated: string[] = [];
  const sheets: SheetContent[] = [];
  for (const entry of all(book, 'sheet')) {
    const name = entry.getAttribute('name') ?? `Sheet${sheets.length + 1}`;
    const rid =
      entry.getAttribute('r:id') ??
      [...entry.attributes].find((a) => a.localName === 'id')?.value ??
      '';
    const doc = parse(files, rels.get(rid) ?? '');
    if (!doc) continue; // Feuille de graphique ou de macro : rien à reprendre.
    const read = readSheet(doc, name, strings, styles, english);
    if (read.truncated) truncated.push(name);
    sheets.push({ ...read.sheet, id: uid() });
  }
  if (!sheets.length) throw new XlsxError('empty');
  const [first, ...rest] = sheets;
  const activeTab = Number(all(book, 'workbookView')[0]?.getAttribute('activeTab') ?? 0);
  return {
    content: {
      ...first,
      ...(rest.length ? { sheets: rest, activeSheet: sheets[activeTab]?.id ?? first.id } : {}),
    },
    truncated,
  };
}
