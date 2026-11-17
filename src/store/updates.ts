import { create } from 'zustand';
import { backend } from '@/lib/backend';
import type { UpdateInfo } from '@/lib/updates';

/** Réglage `ui.updates` (liste blanche de `src-tauri/src/settings_access.rs`). */
const KEY = 'ui.updates';
/** Première recherche automatique, un peu après le lancement (le temps de tout ouvrir). */
const FIRST_CHECK_DELAY = 20_000;
/** Puis une recherche toutes les 6 heures tant que Notylus reste ouvert. */
const CHECK_INTERVAL = 6 * 3600_000;

type Phase = 'idle' | 'downloading' | 'installing' | 'restarting' | 'opened';

interface Saved {
  auto: boolean;
  prerelease: boolean;
  skipped: string | null;
}

interface UpdatesState extends Saved {
  loaded: boolean;
  /** Version disponible ; `null` : à jour (ou pas encore cherché). */
  info: UpdateInfo | null;
  /** Une recherche a abouti (pour dire « Notylus est à jour »). */
  checked: boolean;
  checking: boolean;
  phase: Phase;
  /** Avancement du téléchargement (0 à 1). */
  progress: number;
  /** Dernière erreur, affichée par `describeError`. */
  error: unknown;
  /** Fenêtre de la mise à jour ouverte. */
  dialogOpen: boolean;
  load: () => Promise<void>;
  check: () => Promise<void>;
  /** Télécharge, vérifie et installe la version disponible (ou ouvre la page du site). */
  install: () => Promise<void>;
  skip: () => void;
  set: (patch: Partial<Saved>) => void;
  showDialog: (open: boolean) => void;
}

/**
 * Mises à jour de Notylus (#72, repris de Gitsune `store/updates.ts`) : le moteur lit le
 * manifeste du site du Bestiaire, télécharge l'installateur et en vérifie l'empreinte et la
 * signature. Écart : réglages et version ignorée dans le réglage `ui.updates` du moteur, pas
 * dans le `localStorage`.
 */
export const useUpdates = create<UpdatesState>((set, get) => {
  const save = () => {
    const { auto, prerelease, skipped } = get();
    void backend.setSetting(KEY, { auto, prerelease, skipped } satisfies Saved);
  };
  return {
    auto: true,
    prerelease: false,
    skipped: null,
    loaded: false,
    info: null,
    checked: false,
    checking: false,
    phase: 'idle',
    progress: 0,
    error: null,
    dialogOpen: false,

    async load() {
      if (get().loaded) return;
      const saved = await backend.getSetting<Partial<Saved>>(KEY);
      set({
        loaded: true,
        auto: saved?.auto !== false,
        prerelease: saved?.prerelease === true,
        skipped: typeof saved?.skipped === 'string' ? saved.skipped : null,
      });
    },

    async check() {
      if (get().checking || get().phase !== 'idle') return;
      set({ checking: true, error: null });
      try {
        await get().load();
        const info = await backend.checkUpdate(get().prerelease);
        set({ info, checked: true });
      } catch (e) {
        set({ error: e });
      } finally {
        set({ checking: false });
      }
    },

    async install() {
      const { info, phase } = get();
      if (!info || phase !== 'idle') return;
      if (!info.file) {
        void backend.openUrl(info.pageUrl);
        return;
      }
      set({ phase: 'downloading', progress: 0, error: null });
      try {
        await backend.downloadUpdate(info.version, (received, total) => {
          if (total > 0) set({ progress: Math.min(1, received / total) });
        });
        set({ phase: 'installing', progress: 1 });
        const outcome = await backend.installUpdate();
        set({ phase: outcome === 'restarting' ? 'restarting' : 'opened' });
      } catch (e) {
        set({ phase: 'idle', progress: 0, error: e });
      }
    },

    skip() {
      const version = get().info?.version;
      if (!version) return;
      set({ skipped: version });
      save();
    },

    set(patch) {
      set(patch);
      save();
    },

    showDialog: (dialogOpen) => set({ dialogOpen }),
  };
});

/** Mise à jour à signaler (pas ignorée), ou en cours d'installation. */
export const useUpdateToShow = () =>
  useUpdates((s) =>
    s.info && (s.info.version !== s.skipped || s.phase !== 'idle') ? s.info : null,
  );

let started = false;

/**
 * Recherches automatiques (une seule lecture d'un petit manifeste) : peu après le lancement,
 * puis toutes les 6 heures tant que Notylus reste ouvert. Démarrées une fois par session ;
 * renvoie l'arrêt (rechargement à chaud, tests).
 */
export function startUpdateChecks(): () => void {
  if (started) return () => {};
  started = true;
  const run = async () => {
    await useUpdates.getState().load();
    if (useUpdates.getState().auto) await useUpdates.getState().check();
  };
  const first = setTimeout(() => void run(), FIRST_CHECK_DELAY);
  const every = setInterval(() => void run(), CHECK_INTERVAL);
  return () => {
    started = false;
    clearTimeout(first);
    clearInterval(every);
  };
}
