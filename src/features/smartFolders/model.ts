import type { PageKind, PageMeta, PageSummary } from '@/lib/types';

/**
 * Dossiers intelligents (#99) : des filtres enregistrés, affichés comme des dossiers. Une page y
 * figure si elle remplit tous les critères donnés ; un critère vide ne filtre rien. Logique pure,
 * testée (`model.test.ts`) ; le texte vient de la recherche plein texte du cœur (#5).
 */

export const SMART_PERIODS = ['any', 'day', 'week', 'month', 'year'] as const;
export type SmartPeriod = (typeof SMART_PERIODS)[number];

const PERIOD_DAYS: Record<Exclude<SmartPeriod, 'any'>, number> = {
  day: 1,
  week: 7,
  month: 30,
  year: 365,
};

export interface SmartFolder {
  id: string;
  name: string;
  /** Étiquettes exigées, toutes (casse ignorée). */
  tags: string[];
  /** Types acceptés ; vide : tous sauf les dossiers. */
  kinds: PageKind[];
  /** Modifiée depuis moins d'un jour, d'une semaine… */
  updated: SmartPeriod;
  /** Mots cherchés dans le titre et le contenu (recherche plein texte). */
  text: string;
}

export const MAX_SMART_FOLDERS = 50;

/** Dossiers enregistrés valides (réglage `ui.smartFolders`) ; le reste est ignoré. */
export function readSmartFolders(value: unknown): SmartFolder[] {
  if (!Array.isArray(value)) return [];
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
  return value
    .flatMap((raw): SmartFolder[] => {
      if (!raw || typeof raw !== 'object') return [];
      const f = raw as Record<string, unknown>;
      if (typeof f.id !== 'string' || typeof f.name !== 'string') return [];
      return [
        {
          id: f.id,
          name: f.name.slice(0, 80),
          tags: strings(f.tags),
          kinds: strings(f.kinds) as PageKind[],
          updated: SMART_PERIODS.includes(f.updated as SmartPeriod)
            ? (f.updated as SmartPeriod)
            : 'any',
          text: typeof f.text === 'string' ? f.text : '',
        },
      ];
    })
    .slice(0, MAX_SMART_FOLDERS);
}

/** Le dossier a-t-il besoin de la recherche plein texte ? */
export const needsText = (folder: SmartFolder) => folder.text.trim().length > 0;

/**
 * La page remplit-elle les critères ? `textIds` : pages trouvées par la recherche du texte
 * (`null` tant qu'elle n'a pas répondu : aucune page).
 */
export function matchesSmartFolder(
  folder: SmartFolder,
  page: PageSummary,
  meta: PageMeta | undefined,
  now: number,
  textIds: ReadonlySet<string> | null,
): boolean {
  if (folder.kinds.length ? !folder.kinds.includes(page.kind) : page.kind === 'folder')
    return false;
  if (folder.tags.length) {
    const tags = new Set((meta?.tags ?? []).map((tag) => tag.toLowerCase()));
    if (!folder.tags.every((tag) => tags.has(tag.toLowerCase()))) return false;
  }
  if (folder.updated !== 'any') {
    const age = now - Date.parse(page.updatedAt);
    if (!(age <= PERIOD_DAYS[folder.updated] * 86_400_000)) return false;
  }
  if (needsText(folder) && !textIds?.has(page.id)) return false;
  return true;
}

/** Pages d'un dossier intelligent, dans l'ordre reçu. */
export function smartFolderPages(
  folder: SmartFolder,
  pages: readonly PageSummary[],
  metas: ReadonlyMap<string, PageMeta>,
  now: number,
  textIds: ReadonlySet<string> | null,
): PageSummary[] {
  return pages.filter((page) => matchesSmartFolder(folder, page, metas.get(page.id), now, textIds));
}

/** Toutes les étiquettes utilisées, sans doublon (casse ignorée), dans l'ordre alphabétique. */
export function allTags(metas: ReadonlyMap<string, PageMeta>, locale: string): string[] {
  const seen = new Map<string, string>();
  for (const meta of metas.values())
    for (const tag of meta.tags) if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, locale, { sensitivity: 'base' }));
}
