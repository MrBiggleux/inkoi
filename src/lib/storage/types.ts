import type { NewPage, Page, PagePatch, PageSummary } from '../types';

/**
 * Accès aux données locales. Deux implémentations partagent ce contrat :
 * SQLite via Rust (Tauri) et IndexedDB (navigateur).
 */
export interface Storage {
  listPages(): Promise<PageSummary[]>;
  getPage(id: string): Promise<Page>;
  createPage(input: NewPage): Promise<Page>;
  updatePage(id: string, patch: PagePatch): Promise<Page>;
  deletePage(id: string): Promise<void>;
  getSetting<T>(key: string): Promise<T | null>;
  setSetting<T>(key: string, value: T): Promise<void>;
  /**
   * Pièces jointes (PDF, audio, vidéo…) : gardées hors des pages pour ne pas les alourdir.
   * Renvoie l'identifiant à enregistrer dans le document.
   */
  saveAttachment(data: Blob, name: string): Promise<string>;
  /** Adresse lisible par `<video>`, `<audio>`, `<iframe>`… */
  attachmentUrl(id: string): Promise<string>;
  /** Ouvre la pièce jointe avec l'application du système (app) ou dans un onglet (web). */
  openAttachment(id: string, name: string): Promise<void>;
}
