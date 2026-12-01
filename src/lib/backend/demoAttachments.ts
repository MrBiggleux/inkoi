import type {
  Aside,
  AsideReport,
  AttachmentInventory,
  AttachmentStatus,
  AttachmentUse,
  Citation,
  CitationPlace,
  Page,
  PageMeta,
} from '../types';
import type { DatabaseContent } from '@/features/database/model';

/**
 * Pièces jointes et leurs citations dans le moteur de démonstration (M2.2) : mêmes règles que le
 * cœur (`inkoi-core/src/citations.rs`), sur les données simulées. L'identifiant d'un fichier est
 * cherché tel quel dans tout ce qui est enregistré ; versions et corbeille comptées à part ; une
 * entrée du journal fermée n'est ni lue ni citée, et rend « inconnu » ce que rien d'autre ne
 * cite ; ce que rien ne cite reste « récent » pendant `ORPHAN_AFTER_DAYS` jours.
 */

/** Même délai que le cœur (`ORPHAN_AFTER_DAYS`). */
export const ORPHAN_AFTER_DAYS = 7;
/** Même délai que le cœur (`ASIDE_DAYS`) : de la mise de côté au retrait (M2.3). */
export const ASIDE_DAYS = 30;
const DAY = 86_400_000;
/** Même clé que le cœur (`QUICK_NOTE_DRAFT_KEY`). */
const QUICK_NOTE_DRAFT_KEY = 'quickNote.draftFiles';
/** Même forme que le cœur (`is_saved_attachment_name`) : un UUID, une extension facultative. */
const SAVED_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[A-Za-z0-9]{1,8})?$/;

type Journal = (page: Pick<Page, 'kind'>, meta: PageMeta | null | undefined) => boolean;

/** Ce que le moteur de démonstration garde, vu par l'inventaire. */
export interface DemoAttachmentSources {
  files: { id: string; size: number; modified: string | null }[];
  pages: Page[];
  metas: Map<string, PageMeta>;
  /** Branches à la corbeille. */
  trash: { pageId: string; title: string; kind: Page['kind']; pages: Page[]; metas: PageMeta[] }[];
  /** `page` : l'état gardé par la version, lu en entier. */
  versions: {
    pageId: string;
    title: string;
    sealed: boolean;
    page: Pick<Page, 'title' | 'kind'>;
  }[];
  settings: Map<string, unknown>;
  spaces: { id: string; name: string; icon: string | null }[];
  /** L'entrée est une entrée scellée du journal (verrouillage activé). */
  sealed: Journal;
  /** Le journal est ouvert : une entrée scellée se lit. */
  unlocked: boolean;
  /** Mises de côté (M2.3) : date, et retrait reçu d'un autre appareil. */
  aside?: Map<string, { at: string; received: boolean }>;
  now?: Date;
}

function asideOf(mark: { at: string; received: boolean } | undefined): Aside | null {
  if (!mark) return null;
  const until = new Date(new Date(mark.at).getTime() + ASIDE_DAYS * DAY).toISOString();
  return { at: mark.at, until, received: mark.received };
}

const LIVE: CitationPlace[] = ['page', 'row', 'settings', 'space', 'draft'];

/** Nom donné au fichier `id` par l'objet qui le cite : `name`, `fileName`, à défaut `alt`. */
function nameIn(value: unknown, id: string): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = nameIn(item, id);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (Object.values(record).includes(id))
    for (const key of ['name', 'fileName', 'alt']) {
      const name = record[key];
      if (typeof name === 'string' && name.trim() && name.trim() !== id) return name.trim();
    }
  for (const field of Object.values(record)) {
    const found = nameIn(field, id);
    if (found) return found;
  }
  return null;
}

export function attachmentInventory(sources: DemoAttachmentSources): AttachmentInventory {
  const files = sources.files.filter((file) => SAVED_NAME.test(file.id));
  const ids = files.map((file) => file.id);
  const citations = new Map<string, Citation[]>(ids.map((id) => [id, []]));
  const names = new Map<string, string>();
  let unread = 0;
  const closed: Journal = (page, meta) => !sources.unlocked && sources.sealed(page, meta);

  const cite = (
    values: unknown[],
    place: CitationPlace,
    who: Omit<Citation, 'place' | 'journal'> & { journal?: boolean },
  ) => {
    const text = JSON.stringify(values);
    for (const id of ids) {
      if (!text.includes(id)) continue;
      const list = citations.get(id) ?? [];
      const same = list.some(
        (c) => c.place === place && c.pageId === who.pageId && c.rowId === who.rowId,
      );
      if (!same) list.push({ place, journal: false, ...who });
      if (!names.has(id)) {
        const name = nameIn(values, id);
        if (name) names.set(id, name);
      }
    }
  };

  for (const page of sources.pages) {
    const meta = sources.metas.get(page.id);
    if (closed(page, meta)) {
      unread++;
      continue;
    }
    const who = {
      pageId: page.id,
      rowId: null,
      title: page.title,
      pageKind: page.kind,
      journal: sources.sealed(page, meta),
    };
    if (page.kind === 'database') {
      // Comme `db_rows` : chaque ligne cite pour elle-même ; la base garde ses propriétés et vues.
      const content = page.content as DatabaseContent;
      const titleId = content.properties?.find((p) => p.type === 'title')?.id ?? '';
      for (const row of content.rows ?? []) {
        const title = row.cells?.[titleId];
        cite([row], 'row', {
          ...who,
          rowId: row.id,
          title: typeof title === 'string' ? title : '',
        });
      }
      cite([{ ...content, rows: [] }, page.icon, page.cover, meta], 'page', who);
    } else cite([page.content, page.icon, page.cover, meta], 'page', who);
  }
  for (const [key, value] of sources.settings)
    cite([value], key === QUICK_NOTE_DRAFT_KEY ? 'draft' : 'settings', {
      pageId: null,
      rowId: key,
      title: key,
      pageKind: null,
    });
  for (const space of sources.spaces)
    if (space.icon)
      cite([space.icon], 'space', {
        pageId: space.id,
        rowId: null,
        title: space.name,
        pageKind: null,
      });
  for (const version of sources.versions) {
    if (version.sealed && !sources.unlocked) {
      unread++;
      continue;
    }
    cite([version.page], 'version', {
      pageId: version.pageId,
      rowId: null,
      title: version.page.title || version.title,
      pageKind: version.page.kind,
      journal: version.sealed,
    });
  }
  for (const branch of sources.trash) {
    const metaOf = (page: Page) => branch.metas.find((m) => m.pageId === page.id);
    const open = branch.pages.filter((page) => !closed(page, metaOf(page)));
    // Comme le cœur : une branche qui garde une entrée fermée compte une fois.
    if (open.length < branch.pages.length) unread++;
    cite([open, branch.metas], 'trash', {
      pageId: branch.pageId,
      rowId: null,
      title: branch.title,
      pageKind: branch.kind,
      journal: open.some((page) => sources.sealed(page, metaOf(page))),
    });
  }

  const settled = (sources.now ?? new Date()).getTime() - ORPHAN_AFTER_DAYS * DAY;
  const listed: AttachmentUse[] = files.map((file) => {
    const found = citations.get(file.id) ?? [];
    found.sort((a, b) => Number(!LIVE.includes(a.place)) - Number(!LIVE.includes(b.place)));
    const cited = found.filter((c) => LIVE.includes(c.place)).length;
    const kept = found.length - cited;
    const recent = !file.modified || new Date(file.modified).getTime() > settled;
    const status: AttachmentStatus =
      cited > 0
        ? 'cited'
        : kept > 0
          ? 'kept'
          : unread > 0
            ? 'unknown'
            : recent
              ? 'recent'
              : 'orphan';
    return {
      id: file.id,
      name: names.get(file.id) ?? null,
      size: file.size,
      modified: file.modified,
      status,
      cited,
      kept,
      citations: found,
      aside: asideOf(sources.aside?.get(file.id)),
    };
  });
  listed.sort(
    (a, b) => (b.modified ?? '').localeCompare(a.modified ?? '') || a.id.localeCompare(b.id),
  );
  return {
    files: listed,
    unread,
    unreadable: [],
    foreign: sources.files.length - files.length,
    orphanAfterDays: ORPHAN_AFTER_DAYS,
    asideDays: ASIDE_DAYS,
  };
}

/**
 * Mise de côté (M2.3), comme le cœur : seules les orphelines qui ne le sont pas déjà ; le reste
 * est refusé. Le calcul est refait ici, pas repris de la vue.
 */
export function setAside(
  sources: DemoAttachmentSources,
  aside: Map<string, { at: string; received: boolean }>,
  ids: string[],
): AsideReport {
  const now = sources.now ?? new Date();
  const files = attachmentInventory({ ...sources, aside }).files;
  const accepted: string[] = [];
  const already = new Set<string>();
  let bytes = 0;
  for (const file of files) {
    if (!ids.includes(file.id) || file.status !== 'orphan') continue;
    if (file.aside) already.add(file.id);
    else {
      accepted.push(file.id);
      bytes += file.size;
    }
  }
  for (const id of accepted) aside.set(id, { at: now.toISOString(), received: false });
  const refused = [...new Set(ids)].filter((id) => !accepted.includes(id) && !already.has(id));
  refused.sort();
  return {
    ids: accepted,
    bytes,
    until: new Date(now.getTime() + ASIDE_DAYS * DAY).toISOString(),
    refused,
  };
}

/**
 * Retrait à l'échéance (M2.3), comme le cœur : de nouveau citée ou gardée, elle quitte la liste ;
 * orpheline, elle est retirée ; inconnue ou récente, elle attend. Un fichier absent est jugé
 * d'après ce qui le cite (il est compté comme un fichier ancien et vide) : cité, il quitte la liste
 * sans être retiré. Rend les identifiants retirés.
 */
export function purgeDue(
  sources: DemoAttachmentSources,
  aside: Map<string, { at: string; received: boolean }>,
): string[] {
  const now = (sources.now ?? new Date()).getTime();
  const due = [...aside].filter(
    ([, mark]) => new Date(mark.at).getTime() + ASIDE_DAYS * DAY <= now,
  );
  if (!due.length) return [];
  const present = new Set(sources.files.map((f) => f.id));
  const absent = due
    .map(([id]) => id)
    .filter((id) => !present.has(id))
    .map((id) => ({ id, size: 0, modified: new Date(0).toISOString() }));
  const files = new Map(
    attachmentInventory({ ...sources, files: [...sources.files, ...absent], aside }).files.map(
      (f) => [f.id, f],
    ),
  );
  const removed: string[] = [];
  for (const [id] of due) {
    const status = files.get(id)?.status;
    if (status === 'cited' || status === 'kept') aside.delete(id);
    else if (status === 'orphan') {
      aside.delete(id);
      removed.push(id);
    }
  }
  return removed;
}
