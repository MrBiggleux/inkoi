import { create } from 'zustand';
import { flushPendingSaves } from '@/lib/hooks';
import { attachmentsArrived } from '@/lib/useAttachmentUrl';
import { syncApi, type SyncReport, type SyncStatus } from '@/lib/sync';
import { useToasts } from './toasts';
import { useLibrary } from './library';
import { settleWrites, useWorkspace } from './workspace';
import { useDecorLibrary } from './decorLibrary';
import { useSpaces } from './spaces';
import { useVersions } from './versions';
import { describeError, t } from '@/i18n';

/** Non configurée, coffre verrouillé, à jour, en cours, en erreur. */
export type SyncPhase = 'off' | 'locked' | 'idle' | 'syncing' | 'error';

interface SyncState {
  status: SyncStatus | null;
  phase: SyncPhase;
  load: () => Promise<void>;
  /** Après une action dans les réglages (connexion, déverrouillage…). */
  setStatus: (status: SyncStatus) => void;
  /** Lance un passage ; `manual` affiche aussi le résultat quand rien n'a changé. */
  run: (manual?: boolean) => Promise<SyncReport | null>;
}

/** Délai après une modification locale avant d'envoyer (regroupe une rafale de saisies). */
const AFTER_CHANGE_MS = 10_000;
const INTERVAL_MS = 60_000;
/** Au retour sur la fenêtre, pas plus d'un passage par tranche de 20 s. */
const FOCUS_MIN_GAP_MS = 20_000;

function phaseOf(status: SyncStatus | null): SyncPhase {
  if (!status?.configured) return 'off';
  if (!status.unlocked) return 'locked';
  return status.lastError ? 'error' : 'idle';
}

let running = false;
let again = false;
let lastRun = 0;
// La synchronisation recharge elle-même l'arborescence : ce n'est pas une modification à envoyer.
let refreshing = false;

/**
 * Pages que le cœur vient de modifier dans la base (passage, ou changement de dossier qui reprend
 * le journal de l'ancien, M2.5) : l'arborescence et les pages ouvertes les relisent.
 */
export async function refreshChanged(ids: string[]): Promise<void> {
  if (!ids.length) return;
  refreshing = true;
  await useWorkspace
    .getState()
    .refresh(ids)
    .finally(() => (refreshing = false));
  // Les métadonnées voyagent avec les pages (#86) : épinglés, couvertures, dossiers.
  if (useLibrary.getState().loaded) await useLibrary.getState().load();
}

/** Ce qui est encore à l'écran part dans la base avant une opération du cœur sur le coffre. */
export async function settleScreen(): Promise<void> {
  flushPendingSaves();
  await settleWrites();
}

export const useSync = create<SyncState>((set, get) => ({
  status: null,
  phase: 'off',

  async load() {
    const status = await syncApi.status();
    set({ status, phase: phaseOf(status) });
  },

  setStatus: (status) => set({ status, phase: phaseOf(status) }),

  async run(manual = false) {
    const { status } = get();
    if (!status?.configured || !status.unlocked) return null;
    if (running) {
      again = true;
      return null;
    }
    running = true;
    lastRun = Date.now();
    set({ phase: 'syncing' });
    try {
      // Ce qui est encore à l'écran part d'abord dans la base.
      await settleScreen();
      const report = await syncApi.now();
      const next = await syncApi.status();
      set({ status: next, phase: phaseOf(next) });
      // Espaces reçus d'un autre appareil (E1.5) : relus avant l'arbre, qui les filtre.
      if (report.spacesChanged) await useSpaces.getState().load();
      // « Mes images » d'un autre appareil (#665) : la liste du sélecteur se relit.
      if (report.decorLibraryChanged) void useDecorLibrary.getState().reload();
      // Versions nommées reçues (V1.6) : le panneau Versions relit sa liste.
      if (report.versionsReceived) useVersions.getState().changed();
      // Pièces jointes reçues : une image qui manquait est redemandée (cartes, documents).
      if (report.attachmentsReceived) attachmentsArrived();
      await refreshChanged(report.changed);
      announce(report, manual);
      return report;
    } catch (error) {
      const next = await syncApi.status().catch(() => get().status);
      set({ status: next, phase: 'error' });
      if (manual)
        useToasts
          .getState()
          .push(
            { kind: 'error', message: t('notices.syncFailed', { error: describeError(error) }) },
            8000,
          );
      return null;
    } finally {
      running = false;
      if (again) {
        again = false;
        setTimeout(() => void get().run(), 1000);
      }
    }
  },
}));

function announce(report: SyncReport, manual: boolean) {
  const { push } = useToasts.getState();
  const { open } = useWorkspace.getState();
  for (const conflict of report.conflicts) {
    const title = conflict.title || t('sync.toast.untitled');
    push(
      {
        kind: 'info',
        message: conflict.copyId
          ? t('sync.toast.conflictCopy', { title })
          : t('sync.toast.conflict', { title }),
        ...(conflict.copyId && {
          action: { label: t('sync.toast.viewCopy'), run: () => open(conflict.copyId!) },
        }),
      },
      10000,
    );
  }
  // Coffre passé au format 2 (#102) : les autres appareils doivent être mis à jour.
  if (report.migrated !== null && report.migrated !== undefined) {
    push({ kind: 'info', message: t('sync.toast.migrated') }, 15000);
  }
  // Pages touchées par #635 (#638) : la réparation n'a lieu qu'une fois, ce message aussi.
  if (report.docsRepaired) {
    push(
      { kind: 'info', message: t('sync.toast.repaired', { count: report.docsRepaired }) },
      15000,
    );
  }
  if (report.docsLeftAside) {
    push(
      { kind: 'info', message: t('sync.toast.leftAside', { count: report.docsLeftAside }) },
      15000,
    );
  }
  if (!manual) return;
  const attachments = report.attachmentsSent + report.attachmentsReceived;
  const parts = [
    report.sent && t('sync.toast.sent', { count: report.sent }),
    report.received && t('sync.toast.received', { count: report.received }),
    report.deleted && t('sync.toast.deleted', { count: report.deleted }),
    attachments && t('common.attachments', { count: attachments }),
  ].filter(Boolean);
  push({
    kind: 'success',
    message: parts.length
      ? t('sync.toast.done', { parts: parts.join(', ') })
      : t('sync.toast.upToDate'),
  });
}

/**
 * Synchronisation automatique : au démarrage, toutes les minutes, au retour sur la fenêtre
 * et quelques secondes après une modification. Renvoie la fonction d'arrêt.
 */
export function startSyncLoop(): () => void {
  const { load, run } = useSync.getState();
  const auto = () => !!useSync.getState().status?.auto;
  let changeTimer: ReturnType<typeof setTimeout> | undefined;

  void load().then(() => auto() && setTimeout(() => void run(), 1500));
  const interval = setInterval(() => auto() && void run(), INTERVAL_MS);
  const onFocus = () => auto() && Date.now() - lastRun > FOCUS_MIN_GAP_MS && void run();
  window.addEventListener('focus', onFocus);
  const unsubscribe = useWorkspace.subscribe((state, previous) => {
    if (refreshing || state.pages === previous.pages || !auto()) return;
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => void run(), AFTER_CHANGE_MS);
  });
  return () => {
    clearInterval(interval);
    clearTimeout(changeTimer);
    window.removeEventListener('focus', onFocus);
    unsubscribe();
  };
}
