import { create } from 'zustand';
import { backend } from '@/lib/backend';
import type { JournalStatus } from '@/lib/types';
import { useLibrary } from './library';
import { useWorkspace } from './workspace';

/** Minutes d'inactivité avant le verrouillage automatique (réglage propre à l'appareil). */
export const AUTO_LOCK_KEY = 'inkoi.journal.autoLock';
export const AUTO_LOCK_CHOICES = [1, 5, 10, 30, 60] as const;
export const DEFAULT_AUTO_LOCK = 10;

export function readAutoLock(): number {
  try {
    const value = Number(localStorage.getItem(AUTO_LOCK_KEY));
    return (AUTO_LOCK_CHOICES as readonly number[]).includes(value) ? value : DEFAULT_AUTO_LOCK;
  } catch {
    return DEFAULT_AUTO_LOCK;
  }
}

interface JournalLockState {
  /** État lu dans le moteur (`null` : pas encore lu). Jamais la clé. */
  status: JournalStatus | null;
  /**
   * Augmente à chaque verrouillage : c'est la `key` du contenu de l'application, remonté pour ne
   * rien laisser d'une entrée dans l'état React (ADR 0012).
   */
  generation: number;
  autoLockMinutes: number;
  load: () => Promise<void>;
  /** Active le verrouillage ; renvoie la clé de secours (24 mots), à montrer une seule fois. */
  enable: (passphrase: string, language: string) => Promise<string>;
  unlock: (passphrase: string) => Promise<void>;
  unlockWithRecovery: (words: string) => Promise<void>;
  lock: () => Promise<void>;
  changePassphrase: (passphrase: string) => Promise<void>;
  disable: () => Promise<void>;
  setAutoLock: (minutes: number) => void;
}

/** Titres et métadonnées des entrées changent avec le verrou : l'arbre et la bibliothèque sont relus. */
async function refresh() {
  // La page ouverte est relue : ouverte, l'entrée s'affiche ; fermée, son formulaire apparaît.
  const { currentId } = useWorkspace.getState();
  await useWorkspace.getState().refresh(currentId ? [currentId] : []);
  await useLibrary.getState().load();
}

/**
 * Verrou du journal intime (#111, ADR 0012). Astuce React : un store Zustand plutôt qu'un
 * contexte ; chaque composant lit un seul champ (`unlocked`, `enabled`) et ne se redessine que
 * s'il change, comme un sélecteur NgRx.
 */
export const useJournalLock = create<JournalLockState>()((set, get) => ({
  status: null,
  generation: 0,
  autoLockMinutes: readAutoLock(),
  async load() {
    set({ status: await backend.journalStatus() });
  },
  async enable(passphrase, language) {
    const words = await backend.journalEnable(passphrase, language);
    set({ status: await backend.journalStatus() });
    await refresh();
    return words;
  },
  async unlock(passphrase) {
    set({ status: await backend.journalUnlock(passphrase) });
    await refresh();
  },
  async unlockWithRecovery(words) {
    set({ status: await backend.journalUnlockRecovery(words) });
    await refresh();
  },
  async lock() {
    if (!get().status?.unlocked) return;
    const status = await backend.journalLock();
    set((s) => ({ status, generation: s.generation + 1 }));
    await refresh();
  },
  async changePassphrase(passphrase) {
    await backend.journalChangePassphrase(passphrase);
  },
  async disable() {
    set({ status: await backend.journalDisable() });
    await refresh();
  },
  setAutoLock(minutes) {
    try {
      localStorage.setItem(AUTO_LOCK_KEY, String(minutes));
    } catch {
      // Stockage indisponible : le réglage vaut pour la session.
    }
    set({ autoLockMinutes: minutes });
  },
}));
