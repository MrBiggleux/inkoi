import type { NewPage, Page, PagePatch, PageSummary } from "../types";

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
}
