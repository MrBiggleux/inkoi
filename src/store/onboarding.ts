import { create } from 'zustand';
import { backend } from '@/lib/backend';
import {
  APP_VERSION,
  compareVersions,
  RELEASES,
  releasesSince,
  startupNotice,
  type Release,
} from '@/lib/releaseNotes';

/** Réglage `ui.onboarding` (liste blanche de `src-tauri/src/settings_access.rs`). */
const KEY = 'ui.onboarding';

interface Saved {
  seenVersion: string | null;
  releaseNotes: boolean;
}

/**
 * Navigateur piloté (Playwright, tests) : pas de nouveautés par-dessus l'interface, sauf avec
 * `?notes` dans l'adresse (captures des notes de version en mode démo).
 */
const automated = () => {
  if (typeof navigator === 'undefined' || !navigator.webdriver) return false;
  try {
    return !new URLSearchParams(location.search).has('notes');
  } catch {
    return true;
  }
};

interface OnboardingState {
  loaded: boolean;
  /**
   * Dernière version dont les nouveautés ont été vues (`null` : jamais). Notée à la fermeture
   * des nouveautés, pas à leur ouverture : si l'application s'arrête avant, elles reviennent.
   */
  seenVersion: string | null;
  /** « Afficher les nouveautés après une mise à jour » (faux : « Fermer et ne plus montrer »). */
  releaseNotes: boolean;
  /** Version vue avant cette mise à jour : les suivantes sont marquées « Nouveau ». */
  previousVersion: string | null;
  /** Lit l'état enregistré (sans rien montrer). */
  load: () => Promise<void>;
  setReleaseNotes: (on: boolean) => void;
  /**
   * Au démarrage : vrai s'il faut montrer les nouveautés (mise à jour, une fois par version).
   * Sinon, la version installée est notée (nouvelle installation, nouveautés désactivées).
   */
  greet: (releases?: Release[]) => Promise<boolean>;
  /** Nouveautés lues : la version est notée ; `dontShowAgain` désactive aussi les suivantes. */
  markSeen: (dontShowAgain?: boolean) => void;
}

const save = (state: Saved) => void backend.setSetting(KEY, state);

/**
 * Accueil après une mise à jour (#74, repris de Gitsune `store/onboarding.ts`). Écart : l'état
 * est un réglage du moteur (`ui.onboarding`), pas le `localStorage` du navigateur, et
 * l'installation d'avant les notes se reconnaît à une dernière page ouverte (`ui.lastPage`).
 */
export const useOnboarding = create<OnboardingState>((set, get) => ({
  loaded: false,
  seenVersion: null,
  releaseNotes: true,
  previousVersion: null,
  setReleaseNotes(releaseNotes) {
    set({ releaseNotes });
    save({ seenVersion: get().seenVersion, releaseNotes });
  },
  async load() {
    const saved = await backend.getSetting<Partial<Saved>>(KEY);
    set({
      loaded: true,
      seenVersion: typeof saved?.seenVersion === 'string' ? saved.seenVersion : null,
      releaseNotes: saved?.releaseNotes !== false,
    });
  },
  async greet(releases = RELEASES) {
    await get().load();
    const { seenVersion: seen, releaseNotes: enabled } = get();
    if (automated()) return false;
    // Lu seulement sans état enregistré : une installation qui a déjà servi.
    const knownUser = seen === null && (await backend.getSetting('ui.lastPage')) !== null;
    const notice = startupNotice({
      seen,
      current: APP_VERSION,
      knownUser,
      enabled,
      hasNotes: releasesSince(releases, seen, APP_VERSION).length > 0,
    });
    if (notice === 'releases') {
      set({ previousVersion: seen });
      return true;
    }
    if (seen === null || compareVersions(APP_VERSION, seen) > 0) {
      set({ seenVersion: APP_VERSION });
      save({ seenVersion: APP_VERSION, releaseNotes: enabled });
    }
    return false;
  },
  markSeen(dontShowAgain = false) {
    const releaseNotes = dontShowAgain ? false : get().releaseNotes;
    set({ seenVersion: APP_VERSION, releaseNotes });
    save({ seenVersion: APP_VERSION, releaseNotes });
  },
}));
