import { strFromU8, unzipSync, zipSync } from 'fflate';
import { TEXT_COLORS, translucent } from '@/features/theme/contentColors';
import { currentLocale, t } from '@/i18n';
import { BackendError } from './backend/errors';
import { stripImageMetadata } from './imageMetadata';
import type { PageKind } from './types';

/*
 * Import d'un export Notion « Markdown & CSV », côté interface.
 *
 * - Types du rapport (miroir de `inkoi_core::notion::NotionReport`) et leurs libellés.
 * - `readNotionExport` : conversion du moteur de démonstration. La conversion de référence est
 *   celle du cœur Rust (`crates/inkoi-core/src/notion/`, ADR 0006), testée sur le même export
 *   fictif ; celle-ci en suit les règles (arborescence, identifiants, liens, bases, rapport) avec
 *   un Markdown plus simple, pour que `npm run dev` montre un vrai import.
 *
 * Ce module ne dépend que de `fflate`, des erreurs et de l'i18n (importable partout, sans
 * attendre le moteur) : le moteur démo peut l'importer (scripts/check-bundle.mjs).
 */

export type ImportIssueCode =
  | 'htmlKept'
  | 'unresolvedLink'
  | 'missingFile'
  | 'imageAsAttachment'
  | 'remoteImage'
  | 'metadataKept'
  | 'metaNotApplied'
  | 'unreadableText'
  | 'invalidCsv'
  | 'orphanFile'
  | 'tooLarge'
  | 'unsupportedBlock'
  | 'viewPartial'
  | 'keptModified'
  | 'missingInSource'
  | 'attachmentDropped'
  | 'rowAsPage'
  | 'rowAmbiguous';

export interface ImportIssue {
  /** Titre de la page concernée. */
  page: string;
  code: ImportIssueCode;
  detail: string;
}

/** Bilan d'un import Notion. */
export interface NotionReport {
  pages: number;
  databases: number;
  rows: number;
  attachments: number;
  /** Pages déjà importées (même identifiant Notion), laissées telles quelles. */
  skipped: number;
  /** Pages déjà importées mises à jour, à la demande de l'utilisateur. */
  updated?: number;
  /** Réimport : identifiants des pages mises à jour (celles qui sont ouvertes sont rechargées). */
  updatedIds?: string[];
  /** Réimport : pages gardées parce que modifiées dans Inkoi (nommées dans `issues`). */
  kept?: number;
  /** Réimport : pages déjà à jour, ni réécrites ni versionnées. */
  unchanged?: number;
  folderId: string | null;
  issues: ImportIssue[];
  issuesOmitted: number;
}

/**
 * Ce qu'un import fait des pages qu'il a déjà importées (miroir de
 * `inkoi_core::import::reimport::Reimport`) : `update` met à jour celles qui n'ont pas été
 * modifiées dans Inkoi, `replace` remplace aussi les autres ; dans les deux cas la version d'avant
 * est gardée. Sans lui, une page déjà importée n'est pas réécrite.
 */
export type Reimport = 'update' | 'replace';

const ISSUE_CODES: ImportIssueCode[] = [
  'htmlKept',
  'unresolvedLink',
  'missingFile',
  'imageAsAttachment',
  'remoteImage',
  'metadataKept',
  'metaNotApplied',
  'unreadableText',
  'invalidCsv',
  'orphanFile',
  'tooLarge',
  'unsupportedBlock',
  'viewPartial',
  'keptModified',
  'missingInSource',
  'attachmentDropped',
];

/**
 * Libellé d'une remarque du rapport, lu dans la langue courante à chaque accès (accesseurs),
 * sans changer les appels `ISSUE_LABELS[code]`.
 */
export const ISSUE_LABELS = Object.defineProperties(
  {},
  Object.fromEntries(
    ISSUE_CODES.map((code) => [code, { enumerable: true, get: () => t(`notion.issues.${code}`) }]),
  ),
) as Readonly<Record<ImportIssueCode, string>>;

/** Dossier qui reçoit les pages d'un export Craft (#300). */
export const craftFolderTitle = (date = new Date()) =>
  t('settings.data.craftFolder', {
    date: date.toLocaleDateString(currentLocale(), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  });

/** Dossier qui reçoit les pages importées (son titre, dans la langue de l'interface). */
export const notionFolderTitle = (date = new Date()) =>
  t('notion.folderTitle', {
    date: date.toLocaleDateString(currentLocale(), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  });

/* ── Conversion du moteur de démonstration ───────────────────────────────── */

type Json = Record<string, unknown>;

export interface ConvertedPage {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  kind: PageKind;
  content: unknown;
  position: number;
}

export interface ConvertedExport {
  pages: ConvertedPage[];
  attachments: { id: string; name: string; data: Uint8Array }[];
  report: Omit<NotionReport, 'folderId' | 'pages'>;
}

const uid = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12);

/** Identifiant Notion (32 chiffres hexadécimaux) mis en forme d'UUID. */
export function pageId(notionId: string): string | null {
  const hex = notionId.replaceAll('-', '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Titre et identifiant d'un nom de fichier sans extension (`Réunion 1a2b…`). */
export function splitTitle(stem: string): { title: string; id: string | null } {
  const match = /^(.*?)\s*([0-9a-fA-F]{32})$/.exec(stem.trim());
  return match
    ? { title: match[1].trim(), id: pageId(match[2]) }
    : { title: stem.trim(), id: null };
}

const normalize = (path: string) => {
  const parts: string[] = [];
  for (const segment of path.split(/[/\\]/)) {
    if (!segment || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  return parts.join('/');
};
const parentDir = (path: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const extension = (path: string) => {
  const base = baseName(path);
  return base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
};
const decode = (href: string) => {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
};

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  zip: 'application/zip',
};

/**
 * Nom en UTF-8 même sans l'indicateur qui le dit (Info-ZIP, certains exports Notion) : fflate le
 * lit alors en Latin-1, on le relit en UTF-8 quand il en est.
 */
function utf8Name(name: string): string {
  if (![...name].some((c) => c.charCodeAt(0) > 0x7f && c.charCodeAt(0) <= 0xff)) return name;
  if ([...name].some((c) => c.charCodeAt(0) > 0xff)) return name;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(name, (c) => c.charCodeAt(0)),
    );
  } catch {
    return name;
  }
}

/** Fichiers de l'export, parties imbriquées mises à plat. */
function flatten(
  bytes: Uint8Array,
  prefix = '',
  depth = 0,
  notAnExport: ExportFormat = 'notion',
): Map<string, Uint8Array> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new BackendError(NOT_AN_EXPORT[notAnExport]);
  }
  const files = new Map<string, Uint8Array>();
  for (const [raw, data] of Object.entries(entries)) {
    const name = utf8Name(raw);
    const path = normalize(`${prefix}/${name}`);
    if (
      !path ||
      name.endsWith('/') ||
      path.startsWith('__MACOSX/') ||
      baseName(path) === '.DS_Store'
    )
      continue;
    if (extension(path) === 'zip' && depth < 2) {
      try {
        const inner = flatten(data, parentDir(path), depth + 1);
        if ([...inner.keys()].some((p) => /\.(md|csv)$/i.test(p))) {
          for (const [p, d] of inner) if (!files.has(p)) files.set(p, d);
          continue;
        }
      } catch {
        // Pas un ZIP lisible : un simple fichier joint.
      }
    }
    if (!files.has(path)) files.set(path, data);
  }
  return files;
}

interface Node {
  kind: 'document' | 'database' | 'folder';
  path: string;
  id: string;
  title: string;
  icon: string | null;
  parent: number | null;
  row: boolean;
  keep: boolean;
  content: unknown;
  links: number[];
  /**
   * Fichier d'une ligne retrouvé dans le CSV de sa base (lot R1.5) : la ligne prend son
   * identifiant, son icône et son corps ; il n'est pas une page à part.
   */
  inRow?: boolean;
  /** Titre tel qu'écrit, emoji de tête compris : relie d'abord le fichier d'une ligne. */
  fullTitle?: string;
  /** Propriétés en tête du fichier d'une ligne (`Note: 2`) : départagent deux lignes de même titre. */
  properties?: [string, string][];
}

/* Blocs (mêmes formes que `notion/blocks.rs`). */
const text = (value: string, marks: Json[] = []): Json =>
  marks.length ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const paragraph = (content: Json[]): Json =>
  content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
const leadingEmoji = (value: string) =>
  /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)(?:\s+|$)(.*)$/su.exec(value);

/** CSV (RFC 4180, guillemets doublés). */
export function parseCsv(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const input = source.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
/** `October 30, 2026 [3:00 PM]` ou ISO → `YYYY-MM-DD[THH:mm]`. */
function notionDate(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const m = /^([A-Za-z]+) (\d{1,2}), (\d{4})(?: (\d{1,2}):(\d{2}) ?([AP]M))?$/i.exec(value.trim());
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  if (!m || !month) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${m[3]}-${pad(month)}-${pad(Number(m[2]))}`;
  if (!m[4]) return day;
  const hours = (Number(m[4]) % 12) + (m[6].toUpperCase() === 'PM' ? 12 : 0);
  return `${day}T${pad(hours)}:${m[5]}`;
}

const TAG_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];

/** Base Notion (CSV) → contenu d'une base, types déduits au plus prudent. */
export function databaseFromCsv(rows: string[][]): Json {
  const [headers = [], ...lines] = rows;
  const now = new Date().toISOString();
  const columns = headers.map((name, index) => {
    const values = lines.map((l) => (l[index] ?? '').trim()).filter(Boolean);
    const id = uid();
    let type = index === 0 ? 'title' : 'text';
    const options = new Map<string, string>();
    if (index > 0 && values.length) {
      const distinct = new Set(values);
      if (values.every((v) => /^(yes|no)$/i.test(v))) type = 'checkbox';
      else if (values.every((v) => v !== '' && !Number.isNaN(Number(v.replaceAll(',', '')))))
        type = 'number';
      else if (values.every((v) => notionDate(v))) type = 'date';
      else if (
        values.every((v) => v.length <= 40 && !v.includes(', ')) &&
        distinct.size < values.length
      )
        type = 'select';
      else {
        const tokens = values.flatMap((v) => v.split(', '));
        if (values.some((v) => v.includes(', ')) && new Set(tokens).size < tokens.length)
          type = 'multiSelect';
      }
      if (type === 'select' || type === 'multiSelect')
        for (const v of values.flatMap((v) => (type === 'select' ? [v] : v.split(', '))))
          if (!options.has(v)) options.set(v, uid());
    }
    const property: Json = { id, name: name.trim() || `Colonne ${index + 1}`, type };
    if (options.size)
      property.options = [...options].map(([optionName, optionId], n) => ({
        id: optionId,
        name: optionName,
        color: TAG_COLORS[n % TAG_COLORS.length],
        ...(/^(done|terminé|fait)$/i.test(optionName) && { done: true }),
      }));
    if (type === 'date') property.reminder = 'none';
    return { property, options };
  });
  const dbRows = lines.map((line) => {
    const cells: Json = {};
    columns.forEach(({ property, options }, index) => {
      const value = (line[index] ?? '').trim();
      if (!value) return;
      const id = property.id as string;
      switch (property.type) {
        case 'checkbox':
          cells[id] = /^yes$/i.test(value);
          break;
        case 'number':
          cells[id] = Number(value.replaceAll(',', ''));
          break;
        case 'date':
          cells[id] = notionDate(value);
          break;
        case 'select':
          cells[id] = options.get(value) ?? null;
          break;
        case 'multiSelect':
          cells[id] = value.split(', ').map((v) => options.get(v));
          break;
        default:
          cells[id] = line[index];
      }
    });
    return { id: uid(), cells, createdAt: now, updatedAt: now };
  });
  const views: Json[] = [{ id: uid(), name: t('database.views.table'), type: 'table' }];
  const select = columns.find((c) => c.property.type === 'select');
  if (select) views.push({ id: uid(), name: 'Kanban', type: 'board', groupBy: select.property.id });
  const date = columns.find((c) => c.property.type === 'date');
  if (date)
    views.push({ id: uid(), name: 'Calendrier', type: 'calendar', dateProperty: date.property.id });
  return {
    properties: columns.map((c) => c.property),
    rows: dbRows,
    views,
    activeViewId: views[0].id,
  };
}

/** Format d'export lu : Notion (Markdown & CSV) ou Craft (Markdown, #300). */
export type ExportFormat = 'notion' | 'craft';

const NOT_AN_EXPORT = { notion: 'notANotionExport', craft: 'notACraftExport' } as const;

/** Identifiant stable d'un chemin (Craft n'en écrit pas) : un second import ne duplique rien. */
function stableId(path: string): string {
  let hex = '';
  for (let seed = 0; hex.length < 32; seed++) {
    // FNV-1a 32 bits, quatre graines : de quoi remplir un UUID.
    let h = 0x811c9dc5 ^ seed;
    for (const c of path) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193);
    hex += (h >>> 0).toString(16).padStart(8, '0');
  }
  return pageId(hex)!;
}

/** Surlignage de Craft (`==texte==`) en `<mark>`, hors du code (blocs et code en ligne). */
export function craftHighlights(source: string): string {
  let fenced = false;
  return source
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      return line
        .split('`')
        .map((part, i) =>
          i % 2
            ? part
            : part
                .replace(/==([^=\n]+?)==/g, '<mark>$1</mark>')
                // `::texte::` de Craft, en début de mot (pas `std::vector`), comme le cœur Rust.
                .replace(
                  /(^|[^\p{L}\p{N}:])::([^\s:](?:[^\n]*?[^\s])?)::(?![\p{L}\p{N}:])/gu,
                  '$1<mark>$2</mark>',
                ),
        )
        .join('`');
    })
    .join('\n');
}

/** Un document Markdown seul (export Craft d'un document) : enveloppé dans un ZIP. */
export function zipMarkdown(name: string, text: Uint8Array): Uint8Array {
  return zipSync({ [name.split(/[/\\]/).pop() || 'Document.md']: text });
}

/**
 * Convertit un export Notion (ZIP) : pages à créer, pièces jointes, rapport. `existing` : pages
 * déjà présentes (même identifiant), ni converties ni réécrites. `format: 'craft'` lit un export
 * Craft (pas de base, fichiers dans `X.assets/`, surlignage), comme `inkoi_core::craft`.
 */
export function readNotionExport(
  bytes: Uint8Array,
  existing: Set<string>,
  format: ExportFormat = 'notion',
): ConvertedExport {
  const craft = format === 'craft';
  const files = flatten(bytes, '', 0, format);
  if (![...files.keys()].some((p) => (craft ? /\.(md|markdown)$/i : /\.(md|csv)$/i).test(p)))
    throw new BackendError(NOT_AN_EXPORT[format]);
  /** Dossier rangé par le document `X.md` : `X/`, ou `X.assets/` chez Craft. */
  const dirKey = (dir: string) => (craft && dir.endsWith('.assets') ? dir.slice(0, -7) : dir);
  const report: ConvertedExport['report'] = {
    databases: 0,
    rows: 0,
    attachments: 0,
    skipped: 0,
    issues: [],
    issuesOmitted: 0,
  };
  const issue = (page: string, code: ImportIssueCode, detail: string) => {
    if (report.issues.length < 300) report.issues.push({ page, code, detail });
    else report.issuesOmitted++;
  };

  // Arborescence (mêmes règles que `Tree::build`).
  const nodes: Node[] = [];
  const byPath = new Map<string, number>();
  const byDir = new Map<string, number>();
  const addNode = (node: Node, dir: string) => {
    nodes.push(node);
    if (!byDir.has(dir)) byDir.set(dir, nodes.length - 1);
    return nodes.length - 1;
  };
  for (const path of [...files.keys()].sort()) {
    const ext = extension(path);
    if (ext !== 'md' && (craft || ext !== 'csv')) continue;
    let dir = path.slice(0, -(ext.length + 1));
    if (ext === 'csv') {
      if (dir.endsWith('_all')) dir = dir.slice(0, -4);
      else if (files.has(`${dir}_all.csv`)) continue;
    }
    const { title, id } = splitTitle(baseName(dir));
    const index = addNode(
      {
        kind: ext === 'md' ? 'document' : 'database',
        path,
        id: id ?? (craft ? stableId(path) : crypto.randomUUID()),
        title: title || t('common.untitled'),
        icon: null,
        parent: null,
        row: false,
        keep: true,
        content: null,
        links: [],
      },
      dir,
    );
    byPath.set(path, index);
    if (ext === 'csv') byPath.set(`${dir}.csv`, index);
  }
  const owner = (folder: string): number | null => {
    const dir = dirKey(folder);
    if (!dir) return null;
    const known = byDir.get(dir);
    if (known !== undefined) return known;
    const parent = owner(parentDir(dir));
    const { title, id } = splitTitle(baseName(dir));
    return addNode(
      {
        kind: 'folder',
        path: '',
        id: id ?? (craft ? stableId(`${dir}/`) : crypto.randomUUID()),
        title: title || t('common.untitled'),
        icon: null,
        parent,
        row: false,
        keep: true,
        content: null,
        links: [],
      },
      dir,
    );
  };
  for (let i = 0, count = nodes.length; i < count; i++) {
    const parent = owner(parentDir(nodes[i].path));
    nodes[i].parent = parent;
    nodes[i].row =
      parent !== null && nodes[parent].kind === 'database' && nodes[i].kind === 'document';
  }

  // Bases.
  const headers = new Map<number, string[]>();
  const tables = new Map<number, string[][]>();
  nodes.forEach((node, index) => {
    if (node.kind !== 'database') return;
    const rows = parseCsv(strFromU8(files.get(node.path)!));
    headers.set(index, rows[0] ?? []);
    tables.set(index, rows.slice(1));
    if (existing.has(node.id)) return;
    node.content = databaseFromCsv(rows);
    report.rows += Math.max(0, rows.length - 1);
  });

  // Fichiers des lignes d'une base déjà importée (comme le cœur) : la base n'est pas réécrite.
  // Une ligne qui y porte déjà son contenu (`<base>/<ligne>` dans `existing`) ne le reprend pas ;
  // une ligne ajoutée, ou remplie, depuis garde le sien dans une page sous la base, et le dit.
  const asPages: Node[] = [];
  nodes.forEach((node) => {
    const base = node.parent === null ? null : nodes[node.parent];
    if (!node.row || existing.has(node.id) || !base || !existing.has(base.id)) return;
    if (existing.has(`${base.id}/${node.id}`)) node.keep = false;
    else asPages.push(node);
  });

  // Documents.
  const referenced = new Set<string>();
  const attachments = new Map<string, { id: string; name: string; data: Uint8Array }>();
  /** Images jointes par un nœud image : leurs métadonnées ont-elles pu être retirées ? */
  const cleaned = new Map<string, boolean>();
  const attach = (path: string) => {
    let found = attachments.get(path);
    if (!found) {
      const ext = extension(path);
      found = {
        id: `${crypto.randomUUID()}${ext ? `.${ext}` : ''}`,
        name: baseName(path),
        data: files.get(path)!,
      };
      attachments.set(path, found);
    }
    return {
      type: 'attachment',
      attrs: {
        id: found.id,
        name: found.name,
        mime: MIME[extension(path)] ?? 'application/octet-stream',
        size: found.data.byteLength,
      },
    };
  };
  nodes.forEach((node) => {
    if (node.kind !== 'document' || existing.has(node.id) || !node.keep) return;
    let source = strFromU8(files.get(node.path)!);
    if (craft) source = craftVideoLinks(craftHighlights(source));
    if (node.row) {
      const names = headers.get(node.parent!) ?? [];
      const lines = source.split('\n');
      node.properties = lines.flatMap((line): [string, string][] => {
        const name = names.find((h) => line.startsWith(`${h}: `));
        return name ? [[name, line.slice(name.length + 2).trim()]] : [];
      });
      source = lines.filter((line) => !names.some((h) => line.startsWith(`${h}: `))).join('\n');
    }
    const dir = parentDir(node.path);
    const resolve = (href: string) => {
      const clean = href.split(/[#?]/)[0];
      return [normalize(`${dir}/${decode(clean)}`), normalize(`${dir}/${clean}`)].find(
        (p) => files.has(p) || byPath.has(p),
      );
    };
    const pageRef = (href: string): Node | null => {
      if (/^[a-z]+:/i.test(href)) return null;
      const path = resolve(href);
      const target = path === undefined ? undefined : byPath.get(path);
      if (target === undefined) return null;
      node.links.push(target);
      return nodes[target];
    };
    const fileBlock = (href: string, alt: string, image: boolean): Json | null => {
      if (/^https?:/i.test(href))
        return { type: 'image', attrs: { src: href, alt, caption: null } };
      const path = resolve(href);
      if (!path || !files.has(path)) return null;
      referenced.add(path);
      const mime = MIME[extension(path)] ?? '';
      // Image : une pièce jointe citée par son nœud image (ADR 0020 §2), comme dans le cœur, et
      // jointe sans ses métadonnées (position GPS, appareil, auteur). Celle qu'on ne sait pas
      // nettoyer reste telle quelle et figure au rapport. La démo ne réduit pas une image lourde.
      // Un lien vers une image reste un fichier joint, recopié tel quel : seul ce qui est montré
      // comme une image dans la source suit la règle des images.
      if (image && mime.startsWith('image/')) {
        const caption = alt && alt !== baseName(path) ? alt : null;
        // Une pièce jointe à elle, distincte de celle d'un lien vers le même fichier : l'image est
        // nettoyée, le fichier lié reste tel quel.
        const key = `image:${path}`;
        let kept = attachments.get(key);
        if (!kept) {
          const source = files.get(path)!;
          const data = stripImageMetadata(source);
          cleaned.set(path, data !== null);
          const ext = extension(path);
          kept = {
            id: `${crypto.randomUUID()}${ext ? `.${ext}` : ''}`,
            name: baseName(path),
            data: data ?? source,
          };
          attachments.set(key, kept);
        }
        if (!cleaned.get(path)) issue(node.title, 'metadataKept', baseName(path));
        return { type: 'image', attrs: { attachment: kept.id, alt, caption } };
      }
      return attach(path);
    };
    const converted = markdownToBlocks(source, {
      pageRef,
      fileBlock,
      issue: (code, detail) => issue(node.title, code, detail),
    });
    const blocks = craft ? craftBlocks(converted) : converted;
    const first = blocks[0] as Json | undefined;
    if (first?.type === 'heading' && (first.attrs as Json).level === 1) {
      const heading = plainText(first).trim();
      blocks.shift();
      if (heading) node.title = heading;
    }
    node.fullTitle = node.title;
    const emoji = leadingEmoji(node.title);
    if (emoji?.[2]) [node.icon, node.title] = [emoji[1], emoji[2]];
    if (node.row && !blocks.length) node.keep = false;
    node.content = { type: 'doc', content: blocks.length ? blocks : [paragraph([])] };
  });

  for (const node of asPages) if (node.keep) issue(node.title, 'rowAsPage', node.title);

  // Lignes des bases (lot R1.5, ADR 0021 §6) : le fichier d'une ligne lui donne son identifiant
  // Notion, son icône et son corps, et n'est plus une page à part. Le titre entier, emoji compris,
  // relie d'abord, puis le titre sans son emoji ; entre lignes de même titre, celle qui porte les
  // valeurs des propriétés en tête du fichier, sinon la première, et le rapport le dit. Un fichier
  // qu'aucune ligne ne nomme reste une page, le document d'un import d'avant reste où il est
  // (`attach_rows` du cœur).
  const bodies: [number, number, number][] = [];
  const bare = (title: string) => leadingEmoji(title)?.[2]?.trim() || title;
  nodes.forEach((base, baseIndex) => {
    const db = base.content as Json | null;
    const table = tables.get(baseIndex);
    if (base.kind !== 'database' || existing.has(base.id) || !Array.isArray(db?.rows) || !table)
      return;
    const rows = db.rows as Json[];
    const properties = db.properties as Json[];
    const titleId = properties.find((p) => p.type === 'title')?.id as string;
    if (!titleId) return;
    const names = headers.get(baseIndex) ?? [];
    const rawTitle = (row: number) => (table[row]?.[0] ?? '').trim();
    const files = nodes
      .map((file, index) => ({ file, index }))
      .filter(({ file }) => file.row && file.parent === baseIndex);
    const taken = table.map(() => false);
    const placed = new Map<number, number>();
    const said = new Set<string>();
    for (const exact of [true, false]) {
      for (const { file, index } of files) {
        if (placed.has(index)) continue;
        const full = (file.fullTitle || file.title).trim();
        const candidates = table
          .map((_, row) => row)
          .filter(
            (row) =>
              !taken[row] &&
              (exact ? rawTitle(row) === full : bare(rawTitle(row)) === file.title.trim()),
          );
        if (!candidates.length) continue;
        const agreeing = (row: number) =>
          (file.properties ?? []).filter(([key, value]) => {
            const column = names.indexOf(key);
            return column >= 0 && (table[row][column] ?? '').trim() === value;
          }).length;
        const best = Math.max(...candidates.map(agreeing));
        const tied = candidates.filter((row) => agreeing(row) === best);
        if (tied.length > 1 && !said.has(file.title)) {
          said.add(file.title);
          issue(file.title, 'rowAmbiguous', file.title);
        }
        taken[tied[0]] = true;
        placed.set(index, tied[0]);
      }
    }
    for (const { file, index } of files) {
      const position = placed.get(index);
      if (position === undefined) continue;
      const row = rows[position];
      row.id = file.id;
      if (file.icon) {
        // L'emoji du titre devient l'icône de la ligne, comme pour une page.
        const cell = String((row.cells as Json)[titleId] ?? '').trim();
        const emoji = leadingEmoji(cell);
        if (emoji?.[1] === file.icon && emoji[2]?.trim())
          (row.cells as Json)[titleId] = emoji[2].trim();
        row.icon = file.icon;
      }
      file.inRow = true;
      if (!existing.has(file.id)) {
        file.keep = false;
        bodies.push([index, baseIndex, position]);
      }
    }
  });

  // Fichiers cités par aucune page : joints à la page qui porte leur dossier.
  const loose: Json[] = [];
  for (const path of files.keys()) {
    if (referenced.has(path) || byPath.has(path)) continue;
    let ownerIndex = byDir.get(dirKey(parentDir(path))) ?? null;
    let skip = false;
    while (ownerIndex !== null) {
      const n = nodes[ownerIndex];
      if (existing.has(n.id)) skip = true;
      if (skip || (n.kind === 'document' && (n.keep || n.inRow))) break;
      ownerIndex = n.parent;
    }
    if (skip) continue;
    const block = attach(path);
    if (ownerIndex === null) {
      issue(t('notices.orphanFiles'), 'orphanFile', baseName(path));
      loose.push(block);
    } else {
      issue(nodes[ownerIndex].title, 'orphanFile', baseName(path));
      ((nodes[ownerIndex].content as Json).content as Json[]).push(block);
    }
  }

  // Pages à écrire, rangées comme les liens de leur parent.
  const reference = (index: number): Node => {
    let n = nodes[index];
    while (n.row && !n.keep && n.parent !== null) n = nodes[n.parent];
    return n;
  };
  const retarget = (block: Json) => {
    const attrs = block.attrs as Json | undefined;
    const target = attrs?.pageId ? nodes.find((n) => n.id === attrs.pageId) : undefined;
    if (target?.row && !target.keep) {
      if (target.inRow && target.parent !== null) {
        // La ligne, dans sa base (lot R1.5) : mention ou bloc « page » avec `rowId`.
        attrs!.pageId = nodes[target.parent].id;
        attrs!.rowId = target.id;
        attrs!.title = target.title;
      } else {
        const ref = reference(nodes.indexOf(target));
        attrs!.pageId = ref.id;
        attrs!.title = ref.title;
      }
    }
    (block.content as Json[] | undefined)?.forEach(retarget);
  };
  nodes.forEach((n) => {
    if (n.content && n.kind === 'document') retarget(n.content as Json);
    if (n.parent !== null && nodes[n.parent].row && !nodes[n.parent].keep)
      n.parent = nodes[n.parent].parent;
  });
  // Corps des lignes, liens reciblés et fichiers joints compris : dans leur ligne. Un document
  // vide (un paragraphe sans texte) n'en est pas un.
  for (const [index, baseIndex, position] of bodies) {
    const body = nodes[index].content as Json;
    const blocks = (body.content as Json[] | undefined) ?? [];
    const empty = blocks.every(
      (b) => b.type === 'paragraph' && !(b.content as Json[] | undefined)?.length,
    );
    if (!empty) ((nodes[baseIndex].content as Json).rows as Json[])[position].content = body;
  }
  const hasNewChild = new Set<number>();
  nodes.forEach((n) => {
    if (n.kind === 'folder' || !n.keep || existing.has(n.id)) return;
    for (let p = n.parent; p !== null && !hasNewChild.has(p); p = nodes[p].parent)
      hasNewChild.add(p);
  });
  report.skipped = nodes.filter((n) => n.kind !== 'folder' && existing.has(n.id)).length;
  const rank = new Map<number, number>();
  for (const n of nodes) n.links.forEach((l, r) => rank.has(l) || rank.set(l, r));
  const written = nodes
    .map((n, index) => ({ n, index }))
    .filter(
      ({ n, index }) =>
        n.keep && !existing.has(n.id) && (n.kind !== 'folder' || hasNewChild.has(index)),
    )
    .sort(
      (a, b) =>
        (a.n.parent ?? -1) - (b.n.parent ?? -1) ||
        (rank.get(a.index) ?? Infinity) - (rank.get(b.index) ?? Infinity) ||
        a.n.title.localeCompare(b.n.title),
    );
  const positions = new Map<number | null, number>();
  const pages: ConvertedPage[] = written.map(({ n }) => {
    const position = (positions.get(n.parent) ?? 0) + 1;
    positions.set(n.parent, position);
    if (n.kind === 'database') report.databases++;
    return {
      id: n.id,
      parentId: n.parent === null ? null : nodes[n.parent].id,
      title: n.title,
      icon: n.icon,
      kind: n.kind,
      content: n.content,
      position,
    };
  });
  if (loose.length)
    pages.push({
      id: crypto.randomUUID(),
      parentId: null,
      title: t('notices.orphanFiles'),
      icon: '📎',
      kind: 'document',
      content: { type: 'doc', content: loose },
      position: (positions.get(null) ?? 0) + 1,
    });
  const used = JSON.stringify(pages.map((p) => p.content));
  return {
    pages,
    attachments: [...attachments.values()].filter((a) => used.includes(a.id)),
    report,
  };
}

const withoutFlag = ({ database: _database, ...node }: Json): Json => node;

/** Blocs qui portent une décoration (`blockFormat.ts`, `DECORATED` ; `markdown.rs`, de même). */
const DECORATED = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'taskList',
  'details',
  'codeBlock',
  'callout',
  'image',
  'table',
  'linkPreview',
]);

/**
 * Adresse d'une vidéo YouTube ou Vimeo, comme `is_video` du cœur (`markdown.rs`) : même liste
 * d'essai (`crates/inkoi-core/tests/fixtures/video_urls.json`).
 */
export const isVideoUrl = (url: string): boolean =>
  /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be|vimeo\.com)([/?#]|$)/i.test(url);

/**
 * Vignette liée à une vidéo (`[![titre](miniature)](https://youtube…)`, bloc vidéo de Craft) : le
 * lien seul, que `craftLinkCard` rend en carte, comme le cœur (`markdown.rs`).
 */
const craftVideoLinks = (source: string) =>
  source.replace(/\[!\[([^\]]*)\]\([^)\s]*\)\]\(([^)\s]+)\)/g, (all, alt: string, url: string) =>
    isVideoUrl(url) ? `[${alt}](${url})` : all,
  );

/**
 * Blocs d'un export Craft : liens seuls en cartes, citations de premier niveau en décorations
 * (`>` : Focus, `> >` : Bloc), comme `markdown::convert_craft` du cœur.
 */
function craftBlocks(blocks: Json[], quote: 'focus' | 'block' | null = null): Json[] {
  return blocks.flatMap((block): Json[] => {
    if (block.type === 'blockquote') {
      const inner = craftBlocks((block.content as Json[]) ?? [], quote ? 'block' : 'focus');
      return inner.map((child) =>
        DECORATED.has(child.type as string) && !(child.attrs as Json | undefined)?.decoration
          ? {
              ...child,
              attrs: {
                ...(child.attrs as Json | undefined),
                decoration: quote ? 'block' : 'focus',
              },
            }
          : child,
      );
    }
    return [craftLinkCard(block)];
  });
}

/**
 * Bloc lien ou vidéo de Craft, exporté en paragraphe qui ne contient qu'un lien web : un aperçu de
 * lien, le texte du lien pour titre, chargé quand le bloc est à l'écran (comme
 * `inkoi_core::notion::markdown::link_card`). Les autres blocs passent tels quels.
 */
function craftLinkCard(block: Json): Json {
  const content = block.type === 'paragraph' ? ((block.content ?? []) as Json[]) : [];
  const hrefs = content.map((child) =>
    child.type === 'text'
      ? (
          (child.marks as Json[] | undefined)?.find((m) => m.type === 'link')?.attrs as
            Json | undefined
        )?.href
      : undefined,
  );
  const url = hrefs[0];
  const label = plainText(block).trim();
  if (
    typeof url !== 'string' ||
    !/^https?:\/\//i.test(url) ||
    hrefs.some((href) => href !== url) ||
    !label
  )
    return block;
  // `pending` : une version d'avant ne recharge pas l'aperçu, et garde ce titre (`@/lib/linkLayout`).
  const attrs: Json = { url, status: 'pending' };
  if (label !== url) attrs.title = label;
  if (isVideoUrl(url)) attrs.kind = 'video';
  return { type: 'linkPreview', attrs };
}

function plainText(node: Json): string {
  return ((node.text as string) ?? '') + ((node.content as Json[]) ?? []).map(plainText).join('');
}

interface MarkdownContext {
  pageRef: (href: string) => Node | null;
  /** `image` : image incorporée (`![…](…)`) ; sinon un lien, dont le fichier reste un fichier joint. */
  fileBlock: (href: string, alt: string, image: boolean) => Json | null;
  issue: (code: ImportIssueCode, detail: string) => void;
}

/** Surlignage (`<mark>`, `==…==` de Craft) : jaune translucide, comme `highlight_color("yellow")`. */
const HIGHLIGHT_MARK: Json = {
  type: 'highlight',
  attrs: { color: translucent(TEXT_COLORS.find((c) => c.id === 'yellow')!.color) },
};

/** Texte en ligne : gras, italique, code, liens, images ; renvoie aussi les blocs à sortir. */
function inline(source: string, ctx: MarkdownContext): { content: Json[]; blocks: Json[] } {
  const content: Json[] = [];
  const blocks: Json[] = [];
  const pattern =
    /(!?)\[([^\]]*)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`|\$([^$]+)\$|<mark>([^<]*)<\/mark>|<br\s*\/?>/g;
  let last = 0;
  for (const m of source.matchAll(pattern)) {
    if (m.index > last) content.push(text(source.slice(last, m.index)));
    last = m.index + m[0].length;
    if (m[3] !== undefined) {
      const [, bang, label, href] = m;
      if (bang) {
        const block = ctx.fileBlock(href, label, true);
        if (block) blocks.push(block);
        else {
          ctx.issue('missingFile', baseName(decode(href)));
          content.push(text(`[${label || baseName(decode(href))}]`));
        }
        continue;
      }
      const page = ctx.pageRef(href);
      if (page) {
        content.push({
          type: 'pageMention',
          attrs: { pageId: page.id, title: page.title },
          // Repère provisoire, retiré avant d'écrire le bloc.
          ...(page.kind === 'database' && { database: true }),
        });
      } else if (/^(https?|mailto):/i.test(href)) {
        content.push(text(label, [{ type: 'link', attrs: { href, target: null } }]));
      } else {
        const block = ctx.fileBlock(href, label, false);
        if (block) {
          if (label !== baseName(decode(href))) content.push(text(label));
          blocks.push(block);
        } else {
          ctx.issue('unresolvedLink', baseName(decode(href)));
          content.push(text(label));
        }
      }
    } else if (m[4] !== undefined || m[5] !== undefined) {
      // Gras ou italique : son contenu peut porter un lien (`**[titre](adresse)**`), comme dans
      // le cœur.
      const mark = { type: m[4] !== undefined ? 'bold' : 'italic' };
      const inner = inline(m[4] ?? m[5], ctx);
      for (const node of inner.content)
        content.push(
          node.type === 'text'
            ? { ...node, marks: [...((node.marks as Json[]) ?? []), mark] }
            : node,
        );
      blocks.push(...inner.blocks);
    } else if (m[6] !== undefined) content.push(text(m[6], [{ type: 'code' }]));
    else if (m[7] !== undefined) content.push({ type: 'mathInline', attrs: { latex: m[7] } });
    else if (m[8] !== undefined) content.push(text(m[8], [HIGHLIGHT_MARK]));
    else content.push({ type: 'hardBreak' });
  }
  if (last < source.length) content.push(text(source.slice(last)));
  return { content: content.filter((n) => n.type !== 'text' || n.text), blocks };
}

/** Markdown de Notion → blocs (sous-ensemble : celui que Notion écrit le plus souvent). */
export function markdownToBlocks(source: string, ctx: MarkdownContext): Json[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: Json[] = [];
  const pushInline = (value: string, wrap: (content: Json[]) => Json) => {
    const { content, blocks } = inline(value, ctx);
    const only = content.length === 1 ? content[0] : null;
    // Lien seul sur sa ligne vers une page importée : sous-page, ou base incorporée.
    if (only?.type === 'pageMention' && wrap === paragraph) {
      const attrs = only.attrs as Json;
      out.push(
        only.database
          ? { type: 'databaseView', attrs: { pageId: attrs.pageId, viewId: null, prefer: null } }
          : { type: 'pageLink', attrs },
      );
    } else if (content.length || !blocks.length) out.push(wrap(content.map(withoutFlag)));
    out.push(...blocks);
  };
  let i = 0;
  const list = (kind: 'bullet' | 'ordered' | 'task'): Json => {
    const items: Json[] = [];
    const re =
      kind === 'task'
        ? /^- \[( |x)\] ?(.*)$/i
        : kind === 'ordered'
          ? /^\d+\. (.*)$/
          : /^[-*] (.*)$/;
    while (i < lines.length) {
      const m = re.exec(lines[i]);
      if (!m) {
        // Sous-élément indenté : rattaché à l'élément précédent.
        if (items.length && /^ {2,}\S/.test(lines[i])) {
          const sub = markdownToBlocks(lines[i].trim(), ctx);
          ((items.at(-1) as Json).content as Json[]).push(...sub);
          i++;
          continue;
        }
        break;
      }
      const value = kind === 'task' ? m[2] : m[1];
      const content = inline(value, ctx).content.map(withoutFlag);
      items.push(
        kind === 'task'
          ? {
              type: 'taskItem',
              attrs: { checked: m[1].toLowerCase() === 'x' },
              content: [paragraph(content)],
            }
          : { type: 'listItem', content: [paragraph(content)] },
      );
      i++;
    }
    return kind === 'task'
      ? { type: 'taskList', content: items }
      : kind === 'ordered'
        ? { type: 'orderedList', attrs: { start: 1 }, content: items }
        : { type: 'bulletList', content: items };
  };
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || null;
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) code.push(lines[i]);
      i++;
      out.push(
        language === 'mermaid'
          ? { type: 'mermaid', attrs: { code: code.join('\n') } }
          : {
              type: 'codeBlock',
              attrs: { language },
              ...(code.length && { content: [text(code.join('\n'))] }),
            },
      );
      continue;
    }
    if (trimmed === '$$') {
      const latex: string[] = [];
      for (i++; i < lines.length && lines[i].trim() !== '$$'; i++) latex.push(lines[i]);
      i++;
      out.push({ type: 'mathBlock', attrs: { latex: latex.join('\n').trim() } });
      continue;
    }
    const html = /^<(aside|callout|details)>/.exec(trimmed);
    if (html) {
      const close = `</${html[1]}>`;
      const inner: string[] = [];
      let depth = 0;
      for (; i < lines.length; i++) {
        depth += (lines[i].match(new RegExp(`<${html[1]}`, 'g')) ?? []).length;
        depth -= (lines[i].match(new RegExp(close, 'g')) ?? []).length;
        inner.push(lines[i]);
        if (depth <= 0) break;
      }
      i++;
      const body = inner
        .join('\n')
        .replace(/^\s*<(aside|callout|details)>/, '')
        .replace(/<\/(aside|callout|details)>\s*$/, '');
      if (html[1] !== 'details') {
        const content = markdownToBlocks(body.replace(/^\s*<img[^>]*>/, ''), ctx);
        let emoji = '💡';
        const firstText = ((content[0]?.content as Json[] | undefined)?.[0] ?? {}) as Json;
        const found = typeof firstText.text === 'string' ? leadingEmoji(firstText.text) : null;
        if (found) {
          emoji = found[1];
          firstText.text = found[2];
        }
        out.push({
          type: 'callout',
          attrs: { emoji, color: 'gray' },
          content: content.length ? content : [paragraph([])],
        });
      } else {
        const summary = /<summary>([\s\S]*?)<\/summary>/.exec(body);
        const rest = body.replace(/<summary>[\s\S]*?<\/summary>/, '');
        const content = markdownToBlocks(rest, ctx);
        out.push({
          type: 'details',
          content: [
            {
              type: 'detailsSummary',
              ...(summary?.[1].trim() && { content: [text(summary[1].trim())] }),
            },
            { type: 'detailsContent', content: content.length ? content : [paragraph([])] },
          ],
        });
      }
      continue;
    }
    const heading = /^(#{1,6}) (.*)$/.exec(trimmed);
    if (heading) {
      pushInline(heading[2], (content) => ({
        type: 'heading',
        attrs: { level: heading[1].length },
        ...(content.length && { content }),
      }));
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      out.push({ type: 'horizontalRule' });
      i++;
      continue;
    }
    if (/^- \[( |x)\]/i.test(line)) {
      out.push(list('task'));
      continue;
    }
    if (/^[-*] /.test(line)) {
      out.push(list('bullet'));
      continue;
    }
    if (/^\d+\. /.test(line)) {
      out.push(list('ordered'));
      continue;
    }
    if (trimmed.startsWith('>')) {
      const quote: string[] = [];
      for (; i < lines.length && lines[i].trim().startsWith('>'); i++)
        quote.push(lines[i].trim().replace(/^> ?/, ''));
      out.push({ type: 'blockquote', content: markdownToBlocks(quote.join('\n'), ctx) });
      continue;
    }
    if (trimmed.startsWith('|')) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].trim().startsWith('|'); i++) {
        const cells = lines[i]
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());
        if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells);
      }
      out.push({
        type: 'table',
        content: rows.map((cells, r) => ({
          type: 'tableRow',
          content: cells.map((cell) => ({
            type: r === 0 ? 'tableHeader' : 'tableCell',
            attrs: { colspan: 1, rowspan: 1, colwidth: null },
            content: [paragraph(inline(cell, ctx).content.map(withoutFlag))],
          })),
        })),
      });
      continue;
    }
    if (trimmed.startsWith('<')) {
      ctx.issue('htmlKept', trimmed.slice(0, 80));
      out.push(paragraph([text(trimmed)]));
      i++;
      continue;
    }
    // Paragraphe : lignes consécutives, reliées par des retours à la ligne.
    const parts: string[] = [];
    for (
      ;
      i < lines.length && lines[i].trim() && !/^(#|[-*] |\d+\. |>|```|\||<)/.test(lines[i].trim());
      i++
    )
      parts.push(lines[i].trim());
    if (!parts.length) {
      parts.push(trimmed);
      i++;
    }
    pushInline(parts.join('<br>'), paragraph);
  }
  return out;
}
