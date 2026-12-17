import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { isAttachmentId } from './attachmentId';
import { BackendError } from './backend/errors';
import type { Page } from './types';

/*
 * Archive « toutes mes données », côté interface : même format que `inkoi_core::archive`
 * (Rust), qui l'importe dans l'application. Écrite par le moteur de démonstration et par la
 * récupération des données de l'ancienne version web (`legacyWeb.ts`). Ce module ne dépend que de
 * `fflate`, des erreurs et de la règle des identifiants : le moteur démo peut l'importer
 * (scripts/check-bundle.mjs).
 *
 * États Yjs des tableaux blancs (#656, ADR 0023 § 4) : l'application les met dans son archive
 * (`states.json` et `states/<n>.yjs`), qui passe alors à la version 2. Ni le moteur de
 * démonstration ni l'ancienne version web ne tiennent d'état Yjs : ce module n'en écrit jamais,
 * son archive reste à la version 1, et un tableau qu'elle porte attend ses journaux une fois
 * importé dans l'application. Il lit en revanche les deux versions.
 */

export const ARCHIVE_FORMAT = 'notylus-archive';
/** Version écrite ici : une archive sans état Yjs, que toutes les versions publiées lisent. */
export const ARCHIVE_VERSION = 1;
/** Dernière version lue : celle d'une archive de l'application qui porte des états Yjs. */
export const ARCHIVE_STATES_VERSION = 2;

export interface ArchiveManifest {
  format: string;
  version: number;
  exportedAt: string;
  generator: string;
  pages: number;
  attachments: number;
  /** États Yjs emportés ; absent d'une archive qui n'en porte pas (version 1). */
  states?: number;
}

/** Pourquoi un état Yjs d'une archive n'a pas été reposé (miroir de `StateRejection`). */
export type StateRejection = 'unreadable' | 'mismatched' | 'noWhiteboard' | 'newerSchema';

/** État Yjs d'une archive laissé de côté à l'import (miroir de `RejectedState`). */
export interface RejectedState {
  /** Identifiant de l'état, ou `states.json` si c'est l'index qui ne se lit pas. */
  state: string;
  page: string | null;
  reason: StateRejection;
}

/** Bilan d'un import (miroir de `ImportReport` côté Rust). */
export interface ImportReport {
  pages: number;
  /** Pages déjà présentes (même identifiant), laissées telles quelles. */
  skipped: number;
  attachments: number;
  settings: number;
  folderId: string | null;
  /** Tableaux blancs importés avec l'état de leur enveloppe : tenus en Yjs, ils s'écrivent. */
  whiteboardsHeld: number;
  /** Tableaux blancs importés sans cet état : ils attendent leurs journaux, en lecture seule. */
  whiteboardsAwaiting: number;
  /** Tableaux blancs rangés d'après leurs états, qui ne disaient pas ce que dit `pages.json`. */
  whiteboardsRealigned: number;
  /** Autres pages rangées d'après leur état Yjs resté ici ; le contenu de l'archive est en version. */
  pagesRealigned: number;
  /** États Yjs de l'archive qui n'ont pas été reposés. */
  statesRejected: RejectedState[];
}

/** Entrée de `states.json` : un état Yjs de l'archive et son fichier (`states/<n>.yjs`). */
export interface ArchiveState {
  /** `<tableau>` (l'enveloppe) ou `<tableau>@<rx>,<ry>` (une région). */
  id: string;
  file: string;
  size: number;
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
  /**
   * États Yjs que l'archive porte (#656), d'après son index ; vide pour une archive à la
   * version 1. Lu seulement : le moteur de démonstration ne tient aucun état, il les laisse.
   */
  states?: ArchiveState[];
}

/** `inkoi-2026-10-30.zip` */
export const archiveFileName = (date = new Date()) =>
  `inkoi-${date.toISOString().slice(0, 10)}.zip`;

// Règle des identifiants de pièces jointes : `attachmentId.ts` (réexportée pour les appelants d'ici).
export { isAttachmentId };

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
  if (manifest.version > ARCHIVE_STATES_VERSION)
    throw new BackendError('unsupportedArchive', String(manifest.version));
  // Index des états : illisible, il n'empêche pas de lire les pages (comme dans le cœur).
  let states: ArchiveState[] = [];
  try {
    const index = parse<unknown>('states.json', []);
    if (Array.isArray(index)) states = index as ArchiveState[];
  } catch {
    states = [];
  }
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
    states,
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
