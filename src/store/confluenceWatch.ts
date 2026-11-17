import { create } from 'zustand';
import { askConfirm } from '@/bestiaire/confirm';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import {
  confluenceChanges,
  setConfluenceWatching,
  useConfluence,
  type ConfluenceChange,
  type ConfluencePage,
} from '@/lib/confluence';
import { notify } from './notifications';
import { isoDate } from '@/lib/time';

const SETTINGS_KEY = 'confluence.watch';
const STATE_KEY = 'confluence.watch.state';
/** La boucle se réveille chaque minute et n'interroge Confluence qu'à la fréquence choisie. */
const TICK = 60_000;
/** Au-delà, une seule notification résume les modifications. */
const MAX_NOTIFICATIONS = 3;
/** Marge de la date passée à CQL : ses dates suivent le fuseau du compte, pas le nôtre. */
const SINCE_MARGIN = 24 * 60 * 60 * 1000;

export interface ConfluenceWatchSettings {
  /** Interroger Confluence en arrière-plan pour les pages suivies. */
  enabled: boolean;
  /** Minutes entre deux interrogations. */
  intervalMinutes: number;
  /** Notification système quand quelqu'un d'autre modifie une page suivie. */
  notify: boolean;
}

export const DEFAULT_CONFLUENCE_WATCH: ConfluenceWatchSettings = {
  enabled: true,
  intervalMinutes: 5,
  notify: true,
};

export const CONFLUENCE_WATCH_INTERVALS = [5, 15, 30, 60];

/** Page suivie, gardée entre deux lancements : de quoi l'afficher et la comparer, rien d'autre. */
export interface FollowedPage {
  id: string;
  siteId: string;
  siteName: string;
  title: string;
  url: string;
  /** Dernière version vue : seules les suivantes sont notifiées. */
  version: number | null;
  /** Suivie aussi dans Confluence (observateur ajouté par Notylus). */
  remote: boolean;
  followedAt: number;
}

interface StoredState {
  pages: FollowedPage[];
  /** Dernière interrogation réussie (ms). */
  lastCheck: number | null;
}

/** Identifiant d'une page entre sites. */
export const followId = (page: Pick<ConfluencePage, 'siteId' | 'id'>) =>
  `${page.siteId}:${page.id}`;

/**
 * Pages modifiées par quelqu'un d'autre depuis la dernière version vue. Une page sans version
 * connue (suivie avant d'avoir été chargée) ne sonne pas : sa version actuelle devient la
 * référence, comme pour tout premier passage.
 */
export function changedByOthers(
  followed: FollowedPage[],
  changes: ConfluenceChange[],
): ConfluenceChange[] {
  const known = new Map(followed.map((p) => [followId(p), p.version]));
  return changes.filter((page) => {
    const before = known.get(followId(page));
    return before != null && page.version != null && page.version > before && page.byMe === false;
  });
}

/** Date AAAA-MM-JJ passée à CQL : la veille de la dernière interrogation (ou du premier suivi). */
export function sinceDate(state: StoredState): string | null {
  const from = state.lastCheck ?? Math.min(...state.pages.map((p) => p.followedAt));
  return Number.isFinite(from) ? isoDate(new Date(from - SINCE_MARGIN)) : null;
}

interface ConfluenceWatchState {
  settings: ConfluenceWatchSettings;
  loaded: boolean;
  pages: FollowedPage[];
  lastCheck: number | null;
  error: string | null;
  checking: boolean;
  load: () => Promise<void>;
  saveSettings: (patch: Partial<ConfluenceWatchSettings>) => Promise<void>;
  /**
   * Suit une page dans Notylus ; `remote` la suit aussi dans Confluence, après confirmation
   * (écriture vers un service externe). Renvoie `false` si rien n'a changé.
   */
  follow: (page: ConfluencePage, options?: { remote?: boolean }) => Promise<boolean>;
  /** Arrête le suivi ; propose, après confirmation, de l'arrêter aussi dans Confluence. */
  unfollow: (page: Pick<FollowedPage, 'id' | 'siteId' | 'title'>) => Promise<void>;
  check: () => Promise<void>;
}

let stored: StoredState = { pages: [], lastCheck: null };

const persist = () => backend.setSetting(STATE_KEY, stored);

export const useConfluenceWatch = create<ConfluenceWatchState>((set, get) => ({
  settings: DEFAULT_CONFLUENCE_WATCH,
  loaded: false,
  pages: [],
  lastCheck: null,
  error: null,
  checking: false,

  async load() {
    const [settings, state] = await Promise.all([
      backend.getSetting<Partial<ConfluenceWatchSettings>>(SETTINGS_KEY),
      backend.getSetting<Partial<StoredState>>(STATE_KEY),
    ]);
    stored = { pages: state?.pages ?? [], lastCheck: state?.lastCheck ?? null };
    set({
      settings: { ...DEFAULT_CONFLUENCE_WATCH, ...settings },
      pages: stored.pages,
      lastCheck: stored.lastCheck,
      loaded: true,
    });
  },

  async saveSettings(patch) {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    await backend.setSetting(SETTINGS_KEY, settings);
  },

  async follow(page, { remote = false } = {}) {
    const existing = stored.pages.find((p) => followId(p) === followId(page));
    if (existing && (existing.remote || !remote)) return false;
    if (remote) {
      const ok = await askConfirm({
        title: t('notices.confluence.followTitle'),
        message: t('notices.confluence.followMessage', { title: page.title, site: page.siteName }),
        confirmLabel: t('notices.confluence.followConfirm'),
      });
      if (!ok) return false;
      await setConfluenceWatching(page.id, page.siteId, true);
    }
    const followed: FollowedPage = {
      id: page.id,
      siteId: page.siteId,
      siteName: page.siteName,
      title: page.title,
      url: page.url,
      // La version affichée devient la référence : rien d'antérieur au suivi ne sonne.
      version: existing?.version ?? page.version,
      remote: remote || !!existing?.remote,
      followedAt: existing?.followedAt ?? Date.now(),
    };
    stored.pages = existing
      ? stored.pages.map((p) => (p === existing ? followed : p))
      : [...stored.pages, followed];
    set({ pages: stored.pages });
    await persist();
    return true;
  },

  async unfollow(page) {
    const existing = stored.pages.find((p) => followId(p) === followId(page));
    if (!existing) return;
    if (existing.remote) {
      const alsoRemote = await askConfirm({
        title: t('notices.confluence.unfollowTitle'),
        message: t('notices.confluence.unfollowMessage', { title: existing.title }),
        confirmLabel: t('notices.confluence.unfollowConfirm'),
        cancelLabel: t('notices.confluence.unfollowLocal'),
      });
      if (alsoRemote) await setConfluenceWatching(existing.id, existing.siteId, false);
    }
    stored.pages = stored.pages.filter((p) => p !== existing);
    set({ pages: stored.pages });
    await persist();
  },

  async check() {
    const { settings, checking } = get();
    const { enabled, sites } = useConfluence.getState();
    if (checking || !enabled || !stored.pages.length) return;
    set({ checking: true });
    const since = sinceDate(stored);
    const changed: ConfluenceChange[] = [];
    let error: string | null = null;
    // Une requête par site, quel que soit le nombre de pages suivies.
    for (const site of sites.filter((s) => s.auth.type !== 'none')) {
      const ids = stored.pages.filter((p) => p.siteId === site.id).map((p) => p.id);
      if (!ids.length) continue;
      try {
        const pages = await confluenceChanges(ids, site.id, since);
        changed.push(...changedByOthers(stored.pages, pages));
        const latest = new Map(pages.map((p) => [followId(p), p]));
        stored.pages = stored.pages.map((followed) => {
          const page = latest.get(followId(followed));
          // Version vue, modifications de l'utilisateur comprises : elles ne sonneront plus.
          return page && page.version != null && page.version >= (followed.version ?? 0)
            ? { ...followed, title: page.title, url: page.url, version: page.version }
            : followed;
        });
      } catch (e) {
        error = t('common.labelled', { label: site.name, value: describeError(e) });
      }
    }
    if (!error) stored.lastCheck = Date.now();
    await persist();
    if (settings.notify && changed.length) await notifyChanges(changed);
    set({
      checking: false,
      pages: stored.pages,
      lastCheck: stored.lastCheck,
      error,
    });
  },
}));

async function notifyChanges(pages: ConfluenceChange[]) {
  if (pages.length > MAX_NOTIFICATIONS) {
    await notify(
      t('notices.confluence.changedMany', { count: pages.length }),
      pages
        .slice(0, MAX_NOTIFICATIONS)
        .map((p) => p.title)
        .join(', ') + '…',
    );
    return;
  }
  for (const page of pages)
    await notify(
      t('notices.confluence.changed', { title: page.title }),
      [
        page.author && t('notices.confluence.by', { author: page.author }),
        page.version && t('notices.confluence.version', { version: String(page.version) }),
        page.siteName,
      ]
        .filter(Boolean)
        .join(' · '),
    );
}

/**
 * Interrogation espacée des pages suivies. Suspendue hors ligne et fenêtre cachée ; reprise dès
 * le retour (si l'intervalle est écoulé).
 */
export function startConfluenceWatch(): () => void {
  const tick = () => {
    const { settings, loaded, lastCheck, check } = useConfluenceWatch.getState();
    if (!loaded || !settings.enabled || !useConfluence.getState().loaded) return;
    if (!navigator.onLine || document.visibilityState === 'hidden') return;
    if (lastCheck && Date.now() - lastCheck < settings.intervalMinutes * 60_000) return;
    void check();
  };
  void useConfluenceWatch
    .getState()
    .load()
    .then(tick)
    .catch(() => undefined);
  const unsubscribe = useConfluence.subscribe((state, previous) => {
    if (state.loaded && !previous.loaded) tick();
  });
  const timer = setInterval(tick, TICK);
  window.addEventListener('online', tick);
  document.addEventListener('visibilitychange', tick);
  return () => {
    unsubscribe();
    clearInterval(timer);
    window.removeEventListener('online', tick);
    document.removeEventListener('visibilitychange', tick);
  };
}
