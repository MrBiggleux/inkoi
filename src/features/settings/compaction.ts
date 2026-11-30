import { create } from 'zustand';
import { useLighten, type LightenReport } from '@/features/lighten/lighten';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import type { Compaction } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';

/**
 * Ce que dit la carte après un passage : son compte rendu, la place qui a manqué ou l'erreur
 * (gardée telle quelle, décrite à l'affichage : dans la langue du moment). `since` : le compte
 * rendu d'allègement d'alors ; un allègement fait depuis le rend périmé, il n'est plus affiché,
 * sauf une anomalie relevée après la recopie (`isDamagedAfter`), qui reste.
 */
export type CompactionOutcome = { since: LightenReport | null } & (
  | { kind: 'done'; compaction: Compaction }
  | { kind: 'room'; needed: number; available: number }
  | { kind: 'failed'; error: unknown }
);

/**
 * La base a été compactée, puis son contrôle a relevé une anomalie : le seul échec qui demande
 * d'agir (exporter ses données). Il ne s'efface pas seul.
 */
export const isDamagedAfter = (outcome: CompactionOutcome | null) =>
  outcome?.kind === 'failed' &&
  isEngineError(outcome.error) &&
  outcome.error.code === 'compactedDamaged';

interface CompactionState {
  /** Un compactage est en cours (le cœur tient la base). */
  running: boolean;
  /** Ce qu'a donné le dernier passage. */
  outcome: CompactionOutcome | null;
  /** Passages finis, réussis ou non : la carte relit les tailles à chacun. */
  done: number;
}

/**
 * État du compactage (M2.1), hors de la carte : il continue si les Réglages se ferment, et la
 * carte rouverte le retrouve en cours, puis son compte rendu (comme `useLighten`).
 */
export const useCompaction = create<CompactionState>(() => ({
  running: false,
  outcome: null,
  done: 0,
}));

/**
 * Compacte la base, une fois à la fois : rien pendant un compactage ou un allègement des pages
 * (qui rend la base entre deux pages, le cœur ne le verrait pas). Le résultat va dans le store,
 * erreurs comprises : la carte le dit à l'endroit où l'action a été lancée.
 */
export async function compactDatabase(): Promise<void> {
  if (useCompaction.getState().running || useLighten.getState().run) return;
  const since = useLighten.getState().report;
  useCompaction.setState({ running: true, outcome: null });
  let outcome: CompactionOutcome;
  try {
    outcome = { since, kind: 'done', compaction: await backend.compactDatabase() };
  } catch (error) {
    outcome =
      isEngineError(error) && error.code === 'diskSpace' && error.subject && error.detail
        ? { since, kind: 'room', needed: Number(error.subject), available: Number(error.detail) }
        : { since, kind: 'failed', error };
  }
  useCompaction.setState((state) => ({ running: false, outcome, done: state.done + 1 }));
  // Les Réglages ont pu être fermés entre-temps : cette anomalie-là doit atteindre l'utilisateur
  // où qu'il soit, par un message qui reste (durée 0, gardé aussi dans les notifications).
  if (isDamagedAfter(outcome) && outcome.kind === 'failed')
    useToasts.getState().push(
      {
        kind: 'error',
        message: describeError(outcome.error),
        action: {
          label: t('settings.data.storage.openData'),
          run: () => useUiStore.getState().openSettings('data'),
        },
      },
      0,
    );
}
