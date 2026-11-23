import { dayDate, dayKey, journalEntries, withJournal } from '@/features/journal/model';
import { currentLocale, describeError } from '@/i18n';
import { backend } from '@/lib/backend';
import { useLibrary } from './library';
import { journalSpace } from './spaces';
import { toast } from './toasts';
import { useWorkspace } from './workspace';

/** Titre d'une entrée : « mardi 28 octobre », avec l'année si ce n'est pas celle en cours. */
export function journalTitle(date: string, now = new Date()): string {
  const day = dayDate(date);
  return day.toLocaleDateString(currentLocale(), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(day.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/**
 * Ouvre l'entrée du journal d'un jour (#110), ou la crée avec le modèle « Journal » et la marque
 * de ce jour (`page_meta`, synchronisée : les autres appareils la retrouvent).
 */
export async function openJournalDay(date: string): Promise<void> {
  const library = useLibrary.getState();
  if (!library.loaded) await library.load();
  const existing = journalEntries(useWorkspace.getState().pages, useLibrary.getState().metas).get(
    date,
  );
  if (existing) {
    useWorkspace.getState().open(existing.id);
    return;
  }
  try {
    const [{ TEMPLATES }, { instantiate }] = await Promise.all([
      import('@/features/templates/catalog'),
      import('@/features/templates/instantiate'),
    ]);
    const journal = TEMPLATES.find((t) => t.id === 'journal')!;
    // Un seul journal, rangé dans son espace (E1.4, réglage du panneau Journal).
    const page = await instantiate(
      { ...journal.build(), title: journalTitle(date) },
      null,
      journalSpace(),
    );
    const previous = useLibrary.getState().metas.get(page.id)?.appearance ?? null;
    const meta = await backend.updatePageMeta(page.id, {
      appearance: withJournal(previous, { date }),
    });
    useLibrary.setState((s) => ({ metas: new Map(s.metas).set(page.id, meta) }));
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

/** Ouvre la page du jour (raccourci, accueil, panneau Journal). */
export const openToday = (now = new Date()) => openJournalDay(dayKey(now));
