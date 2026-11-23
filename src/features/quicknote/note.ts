/**
 * Note rapide (#298) : texte en Markdown léger → page d'Inkoi, et sa destination.
 *
 * Ne dépend que du moteur, de l'i18n et du convertisseur Markdown de l'import Notion : la petite
 * fenêtre la charge sans l'éditeur.
 */
import { currentLocale, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { markdownToBlocks } from '@/lib/notionImport';
import type { FinishedRecording } from '@/lib/recordings';
import type { Page, PageSummary } from '@/lib/types';

/** Brouillon de la note : gardé entre deux ouvertures. */
export interface QuickNoteDraft {
  title: string;
  text: string;
  /** Page ou dossier de destination ; `null` : le dossier « Notes rapides ». */
  target: string | null;
  /** Notes vocales déjà enregistrées (#321), jointes sous le texte. */
  audio?: FinishedRecording[];
}

export const EMPTY_DRAFT: QuickNoteDraft = { title: '', text: '', target: null, audio: [] };

/** Réglage `ui.quickNote` : dossier par défaut (créé à la première note) et dernière destination. */
interface QuickNotePrefs {
  folder?: string;
  target?: string | null;
}
const PREFS_KEY = 'ui.quickNote';

/** Ni liens vers des pages ni fichiers : le texte saisi tel quel, en blocs. */
const plainContext = {
  pageRef: () => null,
  fileBlock: () => null,
  issue: () => undefined,
};

/** Contenu de la page : le Markdown converti en blocs (un paragraphe vide au moins). */
export function noteContent(text: string) {
  const blocks = markdownToBlocks(text, plainContext);
  return { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
}

/**
 * Titre : celui saisi, sinon la première ligne sans ses marques Markdown (60 caractères au
 * plus), sinon « Note du 20 nov. 2026, 14:32 ».
 */
export function noteTitle(draft: Pick<QuickNoteDraft, 'title' | 'text'>, now = new Date()): string {
  const title = draft.title.trim();
  if (title) return title;
  const line = draft.text
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(#+|[-*]\s+\[[ xX]\]|[-*]|\d+\.)\s*/, '')
        .replace(/[*_`]/g, '')
        .trim(),
    )
    .find(Boolean);
  if (line) return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
  const date = now.toLocaleString(currentLocale(), { dateStyle: 'medium', timeStyle: 'short' });
  return t('shell.quickNote.defaultTitle', { date });
}

/** Destinations proposées : tous les dossiers puis les 100 documents modifiés récemment. */
export function destinations(pages: PageSummary[]): PageSummary[] {
  const byTitle = (a: PageSummary, b: PageSummary) => a.title.localeCompare(b.title);
  const folders = pages.filter((p) => p.kind === 'folder').sort(byTitle);
  const documents = pages
    .filter((p) => p.kind === 'document')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 100)
    .sort(byTitle);
  return [...folders, ...documents];
}

export async function readPrefs(): Promise<QuickNotePrefs> {
  return ((await backend.getSetting<QuickNotePrefs>(PREFS_KEY).catch(() => null)) ??
    {}) as QuickNotePrefs;
}

/**
 * Enregistre la note : une page de document dans sa destination (le dossier « Notes rapides »,
 * créé au besoin, si aucune n'est choisie ou si elle a disparu). Renvoie la page et le nom de
 * la destination.
 */
export async function saveQuickNote(draft: QuickNoteDraft): Promise<{ page: Page; place: string }> {
  const pages = await backend.listPages();
  const prefs = await readPrefs();
  const find = (id: string | null | undefined) => (id ? pages.find((p) => p.id === id) : undefined);
  let parent = find(draft.target) ?? find(prefs.folder);
  if (!parent) {
    const folder = await backend.createPage({
      kind: 'folder',
      parentId: null,
      title: t('shell.quickNote.defaultFolder'),
      icon: '⚡',
    });
    prefs.folder = folder.id;
    parent = folder;
  }
  let page: Page = await backend.createPage({
    kind: 'document',
    parentId: parent.id,
    title: noteTitle(draft),
    icon: null,
  });
  const content = noteContent(draft.text);
  // Sons enregistrés depuis la note rapide, sous le texte (un texte vide n'en laisse pas).
  const audio = (draft.audio ?? []).map((file) => ({
    type: 'attachment',
    attrs: { id: file.id, name: file.name, mime: file.mime, size: file.size },
  }));
  if (audio.length) content.content = [...(draft.text.trim() ? content.content : []), ...audio];
  page = await backend.updatePage(page.id, { content });
  await backend.setSetting(PREFS_KEY, { ...prefs, target: draft.target });
  return { page, place: parent.title || t('common.untitled') };
}
