import { create } from 'zustand';
import { flushPendingSaves } from '@/lib/hooks';
import { syncApi, syncAvailable, type SyncReport, type SyncStatus } from '@/lib/sync';
import { useToasts } from './toasts';
import { settleWrites, useWorkspace } from './workspace';
import { describeError } from '@/lib/backend';

/** Hors service, non configurée, coffre verrouillé, à jour, en cours, en erreur. */
export type SyncPhase = 'unavailable' | 'off' | 'locked' | 'idle' | 'syncing' | 'error';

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
  if (!syncAvailable) return 'unavailable';
  if (!status?.configured) return 'off';
  if (!status.unlocked) return 'locked';
  return status.lastError ? 'error' : 'idle';
}

let running = false;
let again = false;
let lastRun = 0;
// La synchronisation recharge elle-même l'arborescence : ce n'est pas une modification à envoyer.
let refreshing = false;

export const useSync = create<SyncState>((set, get) => ({
  status: null,
  phase: syncAvailable ? 'off' : 'unavailable',

  async load() {
    if (!syncAvailable) return;
    const status = await syncApi.status();
    set({ status, phase: phaseOf(status) });
  },

  setStatus: (status) => set({ status, phase: phaseOf(status) }),

  async run(manual = false) {
    const { status } = get();
    if (!syncAvailable || !status?.configured || !status.unlocked) return null;
    if (running) {
      again = true;
      return null;
    }
    running = true;
    lastRun = Date.now();
    set({ phase: 'syncing' });
    try {
      // Ce qui est encore à l'écran part d'abord dans la base.
      flushPendingSaves();
      await settleWrites();
      const report = await syncApi.now();
      const next = await syncApi.status();
      set({ status: next, phase: phaseOf(next) });
      if (report.changed.length) {
        refreshing = true;
        await useWorkspace
          .getState()
          .refresh(report.changed)
          .finally(() => (refreshing = false));
      }
      announce(report, manual);
      return report;
    } catch (error) {
      const next = await syncApi.status().catch(() => get().status);
      set({ status: next, phase: 'error' });
      if (manual)
        useToasts
          .getState()
          .push(
            { kind: 'error', message: `Synchronisation impossible : ${describeError(error)}.` },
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

function plural(count: number, word: string) {
  return `${count} ${word}${count > 1 ? 's' : ''}`;
}

function announce(report: SyncReport, manual: boolean) {
  const { push } = useToasts.getState();
  const { open } = useWorkspace.getState();
  for (const conflict of report.conflicts) {
    const title = conflict.title || 'Sans titre';
    push(
      {
        kind: 'info',
        message: conflict.copyId
          ? `« ${title} » a été modifiée sur deux appareils : la version la plus récente est gardée, l'autre est dans une copie.`
          : `« ${title} » a été modifiée sur deux appareils : la version la plus récente est gardée.`,
        ...(conflict.copyId && {
          action: { label: 'Voir la copie', run: () => open(conflict.copyId!) },
        }),
      },
      10000,
    );
  }
  if (!manual) return;
  const attachments = report.attachmentsSent + report.attachmentsReceived;
  const parts = [
    report.sent && `${plural(report.sent, 'page')} envoyée${report.sent > 1 ? 's' : ''}`,
    report.received && `${plural(report.received, 'page')} reçue${report.received > 1 ? 's' : ''}`,
    report.deleted && `${plural(report.deleted, 'page')} supprimée${report.deleted > 1 ? 's' : ''}`,
    attachments && (attachments > 1 ? `${attachments} pièces jointes` : '1 pièce jointe'),
  ].filter(Boolean);
  push({
    kind: 'success',
    message: parts.length ? `Synchronisé : ${parts.join(', ')}.` : 'Déjà à jour.',
  });
}

/**
 * Synchronisation automatique : au démarrage, toutes les minutes, au retour sur la fenêtre
 * et quelques secondes après une modification. Renvoie la fonction d'arrêt.
 */
export function startSyncLoop(): () => void {
  if (!syncAvailable) return () => undefined;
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
