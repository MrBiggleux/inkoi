import { dayKey } from '@/features/journal/model';
import {
  bujoLogs,
  logKey,
  logOf,
  logPage,
  parentLog,
  withLog,
  type LogInfo,
  type LogKind,
} from '@/features/journal/logs';
import { currentLocale, describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { useLibrary } from './library';
import { journalSpace } from './spaces';
import { toast } from './toasts';
import { useWorkspace } from './workspace';

/** Icône de chaque sorte de log (contenu de la page, modifiable ensuite). */
const ICONS: Record<LogKind, string> = { index: '📑', future: '🔭', monthly: '🗓️', daily: '✏️' };

// Deux clics rapprochés sur « Aujourd'hui » ne créent qu'une page : la création en cours est
// partagée par clé de log.
const pending = new Map<string, Promise<string>>();

/** Identifiant de la page d'un log, créée au besoin avec ses parents (index, mois). */
async function ensureLog(info: LogInfo, open: boolean): Promise<string> {
  const existing = bujoLogs(useWorkspace.getState().pages, useLibrary.getState().metas).get(
    logKey(info),
  );
  if (existing) {
    if (open) useWorkspace.getState().open(existing.page.id);
    return existing.page.id;
  }
  const key = logKey(info);
  let creation = pending.get(key);
  if (!creation) {
    creation = createLog(info, open).finally(() => pending.delete(key));
    pending.set(key, creation);
  } else if (open) {
    void creation.then((id) => useWorkspace.getState().open(id));
  }
  return creation;
}

async function createLog(info: LogInfo, open: boolean): Promise<string> {
  const parent = parentLog(info);
  const parentId = parent ? await ensureLog(parent, false) : null;
  const { title, content } = logPage(
    info,
    {
      index: t('journal.bujo.indexTitle'),
      future: (year) => t('journal.bujo.futureTitle', { year }),
      calendar: t('journal.bujo.calendar'),
      tasks: t('journal.bujo.tasks'),
    },
    currentLocale(),
  );
  // L'index naît dans l'espace du journal (E1.4) ; les autres logs suivent leur parent (cœur).
  const page = await useWorkspace
    .getState()
    .create(
      'document',
      parentId,
      { title, icon: ICONS[info.kind], content },
      { open, spaceId: parentId ? null : journalSpace() },
    );
  const previous = useLibrary.getState().metas.get(page.id)?.appearance ?? null;
  const meta = await backend.updatePageMeta(page.id, { appearance: withLog(previous, info) });
  useLibrary.setState((s) => ({ metas: new Map(s.metas).set(page.id, meta) }));
  return page.id;
}

/**
 * Ouvre un log du bullet journal (#114), ou le crée avec son contenu de départ, rangé à sa place :
 * l'index à la racine, le registre futur et les mois sous l'index, les jours sous leur mois.
 */
export async function openLog(info: LogInfo): Promise<void> {
  const library = useLibrary.getState();
  if (!library.loaded) await library.load();
  try {
    await ensureLog(info, true);
  } catch (e) {
    toast(describeError(e), 'error');
  }
}

/** Log d'une sorte pour aujourd'hui : le jour, le mois, l'année ou l'index. */
export const openTodayLog = (kind: LogKind, now = new Date()) => openLog(logOf(kind, dayKey(now)));
