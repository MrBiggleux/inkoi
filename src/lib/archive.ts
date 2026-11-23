import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { BackendError } from './backend/errors';
import type { Page } from './types';

/*
 * Archive « toutes mes données », côté interface : même format que `inkoi_core::archive`
 * (Rust), qui l'importe dans l'application. Écrite par le moteur de démonstration et par la
 * récupération des données de l'ancienne version web (`legacyWeb.ts`). Ce module ne dépend que de
 * `fflate` et des erreurs : le moteur démo peut l'importer (scripts/check-bundle.mjs).
 */

export const ARCHIVE_FORMAT = 'notylus-archive';
export const ARCHIVE_VERSION = 1;

export interface ArchiveManifest {
  format: string;
  version: number;
  exportedAt: string;
  generator: string;
  pages: number;
  attachments: number;
}

/** Bilan d'un import (miroir de `ImportReport` côté Rust). */
export interface ImportReport {
  pages: number;
  /** Pages déjà présentes (même identifiant), laissées telles quelles. */
  skipped: number;
  attachments: number;
  settings: number;
  folderId: string | null;
}

export interface ArchiveAttachment {
  id: string;
  name: string;
  data: Uint8Array;
}

/** Espace tel qu'il est écrit dans `spaces.json` (E1.3). */
export interface ArchiveSpace {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  position: number;
}

export interface ArchiveContent {
  manifest: ArchiveManifest;
  pages: Page[];
  settings: Record<string, unknown>;
  attachments: ArchiveAttachment[];
  /** Espaces et espace de chaque page (E1.3) ; absents d'une archive plus ancienne. */
  spaces?: ArchiveSpace[];
  pageSpaces?: Record<string, string>;
}

/** `inkoi-2026-10-30.zip` */
export const archiveFileName = (date = new Date()) =>
  `inkoi-${date.toISOString().slice(0, 10)}.zip`;

/** Même règle que le cœur (`is_attachment_id`) : aucun chemin ne sort du dossier. */
export const isAttachmentId = (id: string) =>
  id.length > 0 &&
  id.length <= 64 &&
  !id.startsWith('.') &&
  !id.includes('..') &&
  /^[A-Za-z0-9.-]+$/.test(id);

/** Archive ZIP ; les réglages ne doivent contenir aucun secret (filtrés par l'appelant). */
export function buildArchive(
  content: Omit<ArchiveContent, 'manifest'>,
  generator: string,
): { bytes: Uint8Array; manifest: ArchiveManifest } {
  const attachments = content.attachments.filter((a) => isAttachmentId(a.id));
  const manifest: ArchiveManifest = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    generator,
    pages: content.pages.length,
    attachments: attachments.length,
  };
  const json = (value: unknown) => strToU8(JSON.stringify(value, null, 2));
  const files: Zippable = {
    'manifest.json': json(manifest),
    'pages.json': strToU8(JSON.stringify(content.pages)),
    'settings.json': json(content.settings),
    'attachments.json': json(
      attachments.map(({ id, name, data }) => ({ id, name, size: data.byteLength })),
    ),
  };
  if (content.spaces) files['spaces.json'] = json(content.spaces);
  if (content.pageSpaces) files['page_spaces.json'] = strToU8(JSON.stringify(content.pageSpaces));
  // Les médias sont déjà compressés : rangés tels quels (niveau 0).
  for (const a of attachments) files[`attachments/${a.id}`] = [a.data, { level: 0 }];
  return { bytes: zipSync(files, { level: 6 }), manifest };
}

/** Lit une archive : refuse un autre fichier, ou une version plus récente. */
export function readArchive(bytes: Uint8Array): ArchiveContent {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new BackendError('notAnArchive');
  }
  const parse = <T>(name: string, fallback: T): T =>
    files[name] ? (JSON.parse(strFromU8(files[name])) as T) : fallback;
  const manifest = parse<ArchiveManifest | null>('manifest.json', null);
  if (!manifest || manifest.format !== ARCHIVE_FORMAT) throw new BackendError('notAnArchive');
  if (manifest.version > ARCHIVE_VERSION)
    throw new BackendError('unsupportedArchive', String(manifest.version));
  const names = new Map(
    parse<{ id: string; name: string }[]>('attachments.json', []).map((a) => [a.id, a.name]),
  );
  const attachments = Object.entries(files)
    .filter(([path]) => path.startsWith('attachments/'))
    .map(([path, data]) => {
      const id = path.slice('attachments/'.length);
      return { id, name: names.get(id) ?? id, data };
    })
    .filter((a) => isAttachmentId(a.id));
  return {
    manifest,
    pages: parse<Page[]>('pages.json', []),
    settings: parse<Record<string, unknown>>('settings.json', {}),
    attachments,
    spaces: parse<ArchiveSpace[]>('spaces.json', []),
    pageSpaces: parse<Record<string, string>>('page_spaces.json', {}),
  };
}

/** Réglage de l'IA sans clé : une archive ne contient jamais de secret. */
export function withoutSecrets(settings: Record<string, unknown>): Record<string, unknown> {
  const clean = { ...settings };
  const ai = clean['ai.provider'];
  if (ai && typeof ai === 'object') {
    const { apiKey: _apiKey, hasKey: _hasKey, ...rest } = ai as Record<string, unknown>;
    clean['ai.provider'] = rest;
  }
  return clean;
}
