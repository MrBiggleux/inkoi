import { useEffect, useRef, useState } from 'react';
import { getFullPage } from '@/features/export/fullPage';
import { create } from 'zustand';
import { flushPendingSaves, heldUntilWritten, useDebouncedCallback } from '@/lib/hooks';
import { backend } from '@/lib/backend';
import { isDemo } from '@/lib/platform';
import { isReadOnlyPage } from '@/lib/pageKinds';
import { readActiveRow } from '@/features/tabs/model';
import type { Page, PageCover, PageKind, PagePatch, PageSummary } from '@/lib/types';
import { t } from '@/i18n';
import { describeError } from '@/i18n/errors';
import { isEngineError } from '@/lib/backend/errors';
import { currentSpace, useSpaces } from './spaces';
import { useToasts } from './toasts';
import { useUiStore } from './ui';

/**
 * Version de la page sur laquelle un éditeur travaille : si elle a été remplacée entre-temps
 * (synchronisation, agenda), sa sauvegarde ne l'écrase pas mais devient une copie.
 */
export interface EditBase {
  revision: number;
  page: Pick<Page, 'kind' | 'title' | 'icon' | 'parentId'>;
}

/** Contenu initial d'une page créée (modèle, duplication, import). */
export interface PageInit {
  title?: string;
  icon?: string | null;
  content?: unknown;
  cover?: PageCover | null;
}

interface WorkspaceState {
  pages: PageSummary[];
  currentId: string | null;
  /**
   * Ligne de la base `currentId` affichée en pleine page (ADR 0021 §4) ; `null` : la page
   * elle-même. Avec `currentId`, c'est l'adresse de ce que montre la surface de contenu.
   */
  currentRowId: string | null;
  loaded: boolean;
  /**
   * Incrémenté quand le contenu d'une page change hors de son éditeur
   * (tâche cochée depuis l'agenda…) : la vue ouverte se recharge.
   */
  revisions: Record<string, number>;
  /**
   * Dates relevées par l'enregistrement d'une fiche (`rowContentSaved`) : la dernière, et celle
   * de la base avant ces relevés (`rowsStampOf`).
   */
  rowContentSaves: Record<string, { at: string; before: string }>;
  /**
   * Le contenu d'une fiche de la base `id` a été enregistré (`setRowContent`, ADR 0021 §5), ce
   * qui ne rend pas la page : sa date est relevée ici, comme le cœur l'a fait (récents, « modifié
   * il y a »). Ce qui ne dépend que des lignes de la base n'a pas à la relire (`rowsStampOf`).
   */
  rowContentSaved: (id: string) => void;
  load: () => Promise<void>;
  /**
   * Affiche une page ; avec `rowId`, une ligne de cette base, seule, en pleine page. Sans lui, la
   * page elle-même : c'est ainsi que le fil d'Ariane d'une ligne ramène à sa base. `stay` : la
   * page devient la page courante sans quitter la vue affichée (Accueil, Bibliothèque), ni changer
   * l'espace affiché, comme quand on ferme l'onglet de la page courante depuis l'une d'elles (#518).
   */
  open: (id: string | null, rowId?: string | null, options?: { stay?: boolean }) => void;
  /** Crée une page et l'ouvre (sauf `open: false`, ex. sous-page insérée avant d'y aller). */
  create: (
    kind: PageKind,
    parentId?: string | null,
    init?: PageInit,
    /** `spaceId` : espace d'une page racine (par défaut celui affiché). */
    options?: { open?: boolean; spaceId?: string | null },
  ) => Promise<Page & { spaceId: string }>;
  /** Sans contenu dans `patch` : seuls les champs sont écrits (ni lus ni renvoyés). */
  update: (id: string, patch: PagePatch, base?: EditBase) => Promise<PageSummary>;
  /**
   * Modification d'un document en Yjs (#101) : mise à jour (base64) et JSON du document. Jamais
   * « périmée » : une mise à jour Yjs se fusionne avec ce qui a changé entre-temps.
   */
  saveDoc: (id: string, update: string, content: unknown) => Promise<void>;
  /**
   * Modification d'un éditeur dont la page a été réécrite hors de lui : la mise à jour Yjs seule,
   * le contenu étant relu de l'état par le moteur (`Backend.mergeDocUpdate`).
   */
  mergeDoc: (id: string, update: string) => Promise<void>;
  /** Modifie le contenu d'une page depuis l'extérieur de son éditeur. */
  updateContent: (id: string, content: unknown) => Promise<void>;
  /** Range la page sous `parentId`, avant la sœur `beforeId` (à la fin si absente). */
  move: (id: string, parentId: string | null, beforeId?: string | null) => Promise<void>;
  /** Range la page et sa branche à la racine d'un autre espace (E1.4). */
  moveToSpace: (id: string, spaceId: string) => Promise<void>;
  /** Plusieurs pages d'un coup (une transaction, une seule relecture de l'arbre). */
  moveMany: (ids: string[], parentId: string | null, beforeId?: string | null) => Promise<void>;
  duplicate: (id: string) => Promise<Page>;
  /** Met la page et ses sous-pages à la corbeille. */
  remove: (id: string) => Promise<void>;
  /** Restaure une page de la corbeille, avec ses sous-pages, et l'ouvre. */
  restore: (id: string) => Promise<void>;
  /** Relit l'arborescence après une synchronisation et recharge les pages modifiées. */
  refresh: (changed: string[]) => Promise<void>;
}

const LAST_PAGE_KEY = 'ui.lastPage';
/** Onglets enregistrés (`store/tabs.ts`) : la ligne affichée à la fermeture s'y lit. */
export const TABS_KEY = 'ui.tabs';

// Partagé entre les appels : StrictMode exécute les effets deux fois en développement,
// et deux chargements concurrents créeraient deux pages d'accueil.
let loading: Promise<void> | null = null;

/** Page vierge qui vient d'être créée et ouverte : son en-tête prend le focus, une seule fois. */
let untitledCreation: string | null = null;

/** Vrai, une fois, pour la page vierge tout juste créée : l'en-tête met alors le focus sur le titre. */
export function takeTitleFocus(pageId: string): boolean {
  if (untitledCreation !== pageId) return false;
  untitledCreation = null;
  return true;
}

// Écritures en cours, attendues avant une synchronisation.
const writes = new Set<Promise<unknown>>();

function track<T>(write: Promise<T>): Promise<T> {
  writes.add(write);
  void write.finally(() => writes.delete(write)).catch(() => undefined);
  return write;
}

/** Attend la fin des écritures lancées (sauvegardes retardées comprises une fois déclenchées). */
export const settleWrites = () => Promise.allSettled([...writes]).then(() => undefined);

/** Résumé d'une page pour l'arbre ; son espace (E1.3) vient du cœur, jamais d'un calcul ici. */
const toSummary = (
  { content: _content, createdAt: _createdAt, cover: _cover, ...summary }: Page,
  spaceId: string,
): PageSummary => ({ ...summary, spaceId });

/**
 * Espace d'une page après une écriture de contenu (E1.3) : le sien, ou celui de son nouveau
 * parent s'il change (règle du cœur : une sous-page a l'espace de son parent).
 */
function spaceAfter(pages: readonly PageSummary[], id: string, patch: PagePatch): string {
  const own = pages.find((p) => p.id === id)?.spaceId ?? '';
  if (!patch.parentId) return own;
  return pages.find((p) => p.id === patch.parentId)?.spaceId ?? own;
}

/**
 * Date des lignes d'une base (leurs cellules) : celle de sa page, sauf si elle n'a été relevée que
 * par l'enregistrement de fiches, qui ne change rien aux lignes. Une base reliée relit cette base
 * quand elle change (`useRelatedDatabases`), pas à chaque fiche enregistrée.
 */
export function rowsStampOf(
  state: Pick<WorkspaceState, 'pages' | 'rowContentSaves'>,
  id: string,
): string {
  const updatedAt = state.pages.find((p) => p.id === id)?.updatedAt ?? '';
  const saved = state.rowContentSaves[id];
  return saved?.at === updatedAt ? saved.before : updatedAt;
}

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  pages: [],
  currentId: null,
  currentRowId: null,
  loaded: false,
  revisions: {},
  rowContentSaves: {},

  rowContentSaved(id) {
    const page = get().pages.find((p) => p.id === id);
    if (!page) return;
    const at = new Date().toISOString();
    const last = get().rowContentSaves[id];
    // Plusieurs fiches enregistrées de suite : la date d'avant reste celle d'avant la première.
    const before = last?.at === page.updatedAt ? last.before : page.updatedAt;
    set({
      pages: get().pages.map((p) => (p.id === id ? { ...p, updatedAt: at } : p)),
      rowContentSaves: { ...get().rowContentSaves, [id]: { at, before } },
    });
  },

  load() {
    loading ??= (async () => {
      // Espaces d'abord (E1.4) : l'arbre et les créations à la racine suivent l'espace courant.
      await useSpaces.getState().load();
      let pages = await backend.listPages();
      if (pages.length === 0) {
        const { seedWorkspace } = await import('@/features/templates/seed');
        await seedWorkspace({ demo: isDemo });
        pages = await backend.listPages();
        // Métadonnées des pages d'exemple (description, épingles) : relues si la bibliothèque les a
        // déjà lues pendant la création.
        const { useLibrary } = await import('./library');
        if (useLibrary.getState().loaded) void useLibrary.getState().load();
      }
      // La dernière page, et la ligne qui y était ouverte en pleine page (ADR 0021 §4) : lues
      // ensemble, pour afficher la ligne d'emblée, sans passer par la vue de sa base.
      const [last, tabs] = await Promise.all([
        backend.getSetting<string>(LAST_PAGE_KEY),
        backend.getSetting<unknown>(TABS_KEY).catch(() => null),
      ]);
      // Sans page mémorisée : la première page racine (les positions sont propres à chaque niveau).
      const currentId = pages.some((p) => p.id === last)
        ? last
        : (childrenOf(pages, null)[0]?.id ?? null);
      set({ pages, currentId, currentRowId: readActiveRow(tabs, currentId), loaded: true });
    })();
    return loading;
  },

  open(id, rowId = null, { stay = false } = {}) {
    const row = id ? rowId || null : null;
    const same = get().currentId === id && get().currentRowId === row;
    /*
     * Avant de changer de page, d'onglet ou de ligne, ce qui attendait est écrit : une saisie en
     * cours (titre d'une ligne, cellule : `usePendingEdit`) et les enregistrements retardés.
     * Tout passe par ici (arbre, onglets, raccourcis, liens, palette). La lecture de la page
     * suivante attend ensuite ces écritures (`backend/readAfterWrite.ts`) : elle ne peut pas
     * rendre un contenu déjà dépassé, que la modification suivante enregistrerait par-dessus.
     */
    if (!same) flushPendingSaves();
    set({ currentId: id, currentRowId: row });
    // Page d'un autre espace (lien, recherche, onglet) : l'arbre la suit dans son espace. Pas
    // quand elle ne s'affiche pas (`stay`) : l'arbre et la Bibliothèque garderaient sinon un espace
    // que l'utilisateur n'a pas choisi, pour une page qu'il ne voit pas.
    const space = id && !stay ? get().pages.find((p) => p.id === id)?.spaceId : undefined;
    if (space) useSpaces.getState().select(space);
    // Ouvrir une page quitte la bibliothèque (#84). Le volet d'une ligne ne suit pas : resté
    // noté ouvert, il se rouvrirait en revenant sur sa base, ou dans un document qui l'intègre.
    if (stay) {
      if (!same) useUiStore.setState({ openRow: null });
    } else useUiStore.setState(same ? { view: 'page' } : { view: 'page', openRow: null });
    void backend.setSetting(LAST_PAGE_KEY, id);
  },

  async create(kind, parentId = null, init = {}, { open = true, spaceId } = {}) {
    const created = await backend.createPage(
      { kind, parentId, title: init.title ?? '', icon: init.icon ?? null },
      // À la racine, dans l'espace affiché ; une sous-page prend celui de son parent (cœur).
      parentId ? null : (spaceId ?? currentSpace()),
    );
    let page: Page = created;
    const patch: PagePatch = {
      ...(init.content !== undefined && { content: init.content }),
      ...(init.cover && { cover: init.cover }),
    };
    if (Object.keys(patch).length) page = await backend.updatePage(page.id, patch);
    set({ pages: [...get().pages, toSummary(page, created.spaceId)] });
    // Page vierge que l'on ouvre : son titre prendra le focus, pour la nommer sans clic.
    if (open && !init.title) untitledCreation = page.id;
    if (open) get().open(page.id);
    return { ...page, spaceId: created.spaceId };
  },

  async update(id, patch, base) {
    if (base && patch.content !== undefined && base.revision !== (get().revisions[id] ?? 0)) {
      return keepStaleEdit(patch.content, base);
    }
    // Sans contenu (renommer, icône, couverture) : écriture des seuls champs, sans relire le
    // contenu (une base de 20 000 lignes, un carnet de 200 pages).
    const summary =
      patch.content === undefined
        ? await track(backend.updatePageFields(id, patch))
        : toSummary(await track(backend.updatePage(id, patch)), spaceAfter(get().pages, id, patch));
    // Seuls les champs de la barre latérale sont recopiés dans la liste.
    set({ pages: get().pages.map((p) => (p.id === id ? summary : p)) });
    return summary;
  },

  async saveDoc(id, update, content) {
    const summary = await track(backend.saveDoc(id, update, content));
    set({ pages: get().pages.map((p) => (p.id === id ? summary : p)) });
  },

  async mergeDoc(id, update) {
    const summary = await track(backend.mergeDocUpdate(id, update));
    set({ pages: get().pages.map((p) => (p.id === id ? summary : p)) });
  },

  async updateContent(id, content) {
    await get().update(id, { content });
    set({ revisions: { ...get().revisions, [id]: (get().revisions[id] ?? 0) + 1 } });
  },

  async move(id, parentId, beforeId = null) {
    // Le cœur calcule la position (ADR 0006).
    const page = await track(backend.movePage(id, parentId, beforeId));
    const pages = get().pages.map((p) => (p.id === id ? page : p));
    // Sœurs renumérotées par le cœur (positions trop proches) : la liste locale est relue.
    const before = beforeId ? pages.find((p) => p.id === beforeId) : undefined;
    set({ pages: before && before.position <= page.position ? await backend.listPages() : pages });
  },

  async moveToSpace(id, spaceId) {
    // Toute la branche change d'espace (cœur) : la liste est relue une fois.
    await track(backend.movePageToSpace(id, spaceId));
    set({ pages: await backend.listPages() });
  },

  async moveMany(ids, parentId, beforeId = null) {
    if (!ids.length) return;
    await track(backend.movePages(ids, parentId, beforeId));
    // Positions renumérotées possibles chez les sœurs : la liste est relue une fois.
    set({ pages: await backend.listPages() });
  },

  async duplicate(id) {
    // Page complète : contenu riche des lignes d'une base (#163), tracés de toutes les pages d'un
    // carnet (#2), qui ne voyagent pas avec la page ouverte.
    const source = await getFullPage(id);
    // Contenu d'une version plus récente (#94) : une copie le relabelliserait au schéma actuel.
    if (isReadOnlyPage(source)) {
      useToasts.getState().push({ message: t('pages.readOnly.duplicate'), kind: 'error' });
      return source;
    }
    const copy = await get().create(source.kind, source.parentId, {
      title: source.title ? t('pages.copyOf', { title: source.title }) : '',
      icon: source.icon,
      content: source.content,
      cover: source.cover,
    });
    return copy;
  },

  async refresh(changed) {
    const pages = await backend.listPages();
    const revisions = { ...get().revisions };
    for (const id of changed) revisions[id] = (revisions[id] ?? 0) + 1;
    set({ pages, revisions });
    const { currentId } = get();
    if (currentId && !pages.some((p) => p.id === currentId))
      get().open(childrenOf(pages, null)[0]?.id ?? null);
  },

  async remove(id) {
    await backend.deletePage(id);
    const pages = await backend.listPages();
    const { currentId } = get();
    set({ pages });
    if (!pages.some((p) => p.id === currentId)) get().open(childrenOf(pages, null)[0]?.id ?? null);
  },

  async restore(id) {
    // Espace d'origine disparu : la branche revient dans l'espace affiché (E1.4).
    await backend.restoreFromTrash(id, currentSpace());
    set({ pages: await backend.listPages() });
    get().open(id);
  },
}));

/**
 * Sauvegarde différée du contenu d'une page ouverte, protégée contre l'écrasement d'une
 * version plus récente (arrivée d'un autre appareil pendant la saisie).
 */
export function usePageSaver<T>(
  page: Page,
  delay: number,
  after?: (content: T) => void,
  /**
   * Retenue des enregistrements (base dont une ligne est réécrite par le cœur, `rowSync.ts`) :
   * `wait` rend une promesse tant qu'il faut attendre ; l'enregistrement part ensuite avec
   * `latest()`, l'état le plus récent, pas celui du moment où il a été demandé.
   */
  hold?: { wait: () => Promise<void> | null; latest: () => T },
) {
  const update = useWorkspace((s) => s.update);
  // Révision au montage : l'éditeur est recréé quand elle change.
  const revision = useRef(useWorkspace.getState().revisions[page.id] ?? 0);
  const send = (content: T) => {
    const written = update(page.id, { content }, { revision: revision.current, page });
    // Page arrivée d'un autre appareil avant son journal (#646) : l'éditeur est en lecture seule,
    // mais une attente commencée pendant l'édition refuse encore l'écriture. Le refus se dit,
    // au lieu de passer inaperçu.
    written.catch((error: unknown) => {
      if (isEngineError(error) && error.code === 'awaitingJournal')
        useToasts.getState().push({ kind: 'error', message: describeError(error) });
    });
    after?.(content);
    return written;
  };
  // La promesse rendue couvre l'attente et l'écriture : `startPendingSaves` l'attend avant de
  // quitter. Un enregistrement déjà parti vers la retenue (délai écoulé pendant un geste) est
  // inscrit jusqu'à son écriture (`heldUntilWritten`), attendu lui aussi (`app/beforeQuit.ts`).
  return useDebouncedCallback((content: T) => {
    const wait = hold?.wait();
    if (wait && hold) return heldUntilWritten(wait.then(() => send(hold.latest())));
    return send(content);
  }, delay);
}

/** Saisie faite sur une version remplacée entre-temps : gardée dans une copie, rien n'est perdu. */
async function keepStaleEdit(content: unknown, base: EditBase): Promise<PageSummary> {
  const { create, open } = useWorkspace.getState();
  const title = t('notices.staleEdit.copyTitle', {
    title: base.page.title || t('common.untitled'),
  });
  const copy = await create(
    base.page.kind,
    base.page.parentId,
    { title, icon: base.page.icon, content },
    { open: false },
  );
  useToasts.getState().push(
    {
      kind: 'info',
      message: t('notices.staleEdit.message', { title: base.page.title || t('common.untitled') }),
      action: { label: t('notices.staleEdit.openCopy'), run: () => open(copy.id) },
    },
    10000,
  );
  return copy;
}

/** Enfants directs d'une page, dans l'ordre de la barre latérale. */
export function childrenOf(pages: PageSummary[], parentId: string | null): PageSummary[] {
  return pages.filter((p) => p.parentId === parentId).sort((a, b) => a.position - b.position);
}

/** Chemin de la racine jusqu'à la page (fil d'Ariane). */
export function ancestorsOf(pages: PageSummary[], id: string): PageSummary[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const path: PageSummary[] = [];
  for (
    let current = byId.get(id);
    current;
    current = current.parentId ? byId.get(current.parentId) : undefined
  ) {
    path.unshift(current);
  }
  return path;
}

/** Vrai si `candidate` est `id` ou l'une de ses descendantes (déplacement interdit). */
export function isSelfOrDescendant(pages: PageSummary[], id: string, candidate: string): boolean {
  return ancestorsOf(pages, candidate).some((p) => p.id === id);
}

/**
 * Vrai si la page, ou une page de son carnet, attend encore son journal Yjs (#646) : l'éditeur
 * la montre en lecture seule. `null` tant que la réponse n'est pas venue. Relu à chaque
 * synchronisation qui touche la page (sa révision change).
 */
export function useAwaitsJournal(id: string): boolean | null {
  const revision = useWorkspace((s) => s.revisions[id] ?? 0);
  const [known, setKnown] = useState<{ id: string; awaiting: boolean } | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Une lecture qui échoue ne bloque rien : le cœur refuse de toute façon une écriture.
    backend.awaitsJournal(id).then(
      (awaiting) => !cancelled && setKnown({ id, awaiting }),
      () => !cancelled && setKnown({ id, awaiting: false }),
    );
    return () => {
      cancelled = true;
    };
  }, [id, revision]);
  // Astuce React : la réponse garde l'identifiant de sa page ; celle d'une autre page est
  // ignorée au rendu, sans remise à zéro dans l'effet.
  return known?.id === id ? known.awaiting : null;
}
