// Déplacer ou copier le coffre, sans en créer un nouveau (M2.5, #514).
//
// Trois intentions pour une même fenêtre : « déplacer » (copie contrôlée puis bascule, ou simple
// changement de dossier si la destination contient déjà ce coffre), « copier » (copie contrôlée,
// le dossier de synchronisation ne change pas) et « changer de dossier » (le coffre a bougé :
// l'appareil est relié au dossier où il se trouve). Le dossier se choisit dans la boîte de
// dialogue native, ouverte par le cœur : l'interface ne manipule qu'un jeton.
import { FolderInput, FolderOpen, FolderOutput, FolderSync, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Setting, Switch } from '@/components/ui';
import { describeError, useT } from '@/i18n';
import { formatDiskSize } from '@/lib/attachments';
import {
  syncApi,
  type DestinationInfo,
  type RelocateMode,
  type RelocateProgress,
  type RelocateResult,
  type SyncStatus,
} from '@/lib/sync';
import { refreshChanged, settleScreen } from '@/store/sync';
import { toast } from '@/store/toasts';
import { outcomeOf, type RelocateIntent } from './relocate';
import { SecretInput } from './SyncSettings';

type Phase =
  | { kind: 'choose' }
  | { kind: 'running'; opId: string; progress: RelocateProgress | null; cancelling: boolean }
  | { kind: 'done'; mode: RelocateMode; result: RelocateResult };

export function RelocateDialog({
  intent,
  status,
  onClose,
  onDone,
}: {
  intent: RelocateIntent;
  status: SyncStatus;
  onClose: () => void;
  /** Déplacement ou changement de dossier fait : le nouvel état de la synchronisation. */
  onDone: (status: SyncStatus, mode: RelocateMode) => void;
}) {
  const t = useT();
  const [destination, setDestination] = useState<DestinationInfo | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'choose' });
  const [passphrase, setPassphrase] = useState('');
  // Comme au déverrouillage : la clé dérivée de la phrase peut rester au trousseau du système.
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const footerButton = useRef<HTMLButtonElement>(null);
  // Opération en cours, pour l'interrompre si la fenêtre disparaît.
  const running = useRef<string | null>(null);
  // Changement de dossier fait, pas encore annoncé à l'écran des réglages : il l'est à la
  // fermeture, pour que le compte rendu reste affiché (l'écran peut démonter cette fenêtre en
  // changeant d'état : coffre déverrouillé, erreur levée).
  const pending = useRef<(() => void) | null>(null);

  const outcome = destination ? outcomeOf(intent, destination, status.unlocked) : null;
  // Coffre verrouillé ici (clé non mémorisée) : la phrase secrète ouvre la destination.
  const needsPassphrase = outcome?.mode === 'relink' && !status.unlocked;

  // Astuce React : le nettoyage d'un effet sans dépendance ne tourne qu'au démontage. La copie
  // ne continue pas dans le dos d'une fenêtre fermée : elle est annulée, et retirée par le cœur.
  useEffect(() => {
    return () => {
      if (running.current) void syncApi.cancelRelocate(running.current);
      pending.current?.();
    };
  }, []);

  // Le bouton qui avait le focus disparaît quand l'étape change : il passe à celui du pied de la
  // fenêtre (annuler, puis fermer), jamais à la page restée dessous.
  const step = phase.kind;
  useEffect(() => {
    if (step !== 'choose') footerButton.current?.focus();
  }, [step]);

  const choose = async () => {
    setError(null);
    setBusy(true);
    try {
      const picked = await syncApi.chooseDestination();
      if (picked) setDestination(picked);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const recheck = async () => {
    if (!destination) return;
    setError(null);
    setBusy(true);
    try {
      setDestination(await syncApi.inspectDestination(destination.token));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    if (!destination || !outcome?.mode || (needsPassphrase && !passphrase)) return;
    const mode = outcome.mode;
    const opId = crypto.randomUUID();
    running.current = opId;
    setError(null);
    setPhase({ kind: 'running', opId, progress: null, cancelling: false });
    try {
      // Changer de dossier reprend le journal de l'ancien : ce qui est à l'écran part d'abord
      // dans la base, et les pages qui en sortent changées sont relues dès que le cœur les
      // annonce, même si la suite échoue (la base les a déjà enregistrées).
      await settleScreen();
      const result = await syncApi.relocate(
        {
          folderToken: destination.token,
          opId,
          mode,
          ...(needsPassphrase && { passphrase, remember }),
        },
        (progress) =>
          setPhase((current) =>
            current.kind === 'running' && current.opId === opId
              ? { ...current, progress }
              : current,
          ),
        (changed) =>
          void refreshChanged(changed).catch((e: unknown) =>
            toast(t('sync.relocate.refreshFailed', { error: describeError(e) }), 'error'),
          ),
      );
      running.current = null;
      setPassphrase('');
      setPhase({ kind: 'done', mode, result });
      if (mode !== 'copy')
        pending.current = () => {
          pending.current = null;
          onDone(result.status, mode);
        };
    } catch (e) {
      running.current = null;
      setPhase({ kind: 'choose' });
      setError(describeError(e));
      // Le dossier a pu changer pendant l'essai (copie retirée, coffre arrivé) : on le relit.
      void syncApi
        .inspectDestination(destination.token)
        .then(setDestination)
        .catch(() => undefined);
    }
  };

  const cancel = () => {
    if (phase.kind !== 'running' || phase.cancelling) return;
    setPhase({ ...phase, cancelling: true });
    void syncApi.cancelRelocate(phase.opId);
  };

  const title = t(`sync.relocate.${intent}Title`);
  const startLabel =
    outcome?.mode === 'relink' || intent === 'change'
      ? t('sync.relocate.startRelink')
      : intent === 'copy'
        ? t('sync.relocate.startCopy')
        : t('sync.relocate.startMove');

  return (
    <Modal
      open
      onClose={phase.kind === 'running' ? cancel : onClose}
      title={title}
      className="sync-relocate"
      footer={
        phase.kind === 'running' ? (
          <button
            type="button"
            ref={footerButton}
            className="btn"
            onClick={cancel}
            disabled={phase.cancelling}
          >
            {phase.cancelling ? t('sync.relocate.cancelling') : t('sync.relocate.cancel')}
          </button>
        ) : phase.kind === 'done' ? (
          <button type="button" ref={footerButton} className="btn primary" onClick={onClose}>
            {t('common.close')}
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={onClose}>
              {t('common.close')}
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => void start()}
              disabled={!outcome?.mode || busy || (needsPassphrase && !passphrase)}
            >
              {startLabel}
            </button>
          </>
        )
      }
    >
      <div className="modal-body sync-relocate-body">
        {phase.kind === 'done' ? (
          <Summary mode={phase.mode} result={phase.result} />
        ) : (
          <>
            <p className="hint">{t(`sync.relocate.${intent}Intro`)}</p>
            {intent === 'copy' && <p className="hint">{t('sync.relocate.copyContains')}</p>}
            <div className="sync-folder">
              <FolderOpen size={18} aria-hidden />
              <div aria-live="polite">
                {destination ? (
                  <>
                    <code>{destination.vaultDir}</code>
                    {outcome && <small>{t(`sync.relocate.state.${outcome.note}`)}</small>}
                  </>
                ) : (
                  <small>{t('sync.relocate.noFolder')}</small>
                )}
              </div>
              {/* Le même bouton avant et après le choix : il garde le focus au retour du
                  dialogue natif. */}
              <button
                type="button"
                className={destination ? 'btn small ghost' : 'btn small'}
                data-autofocus
                onClick={() => void choose()}
                disabled={busy || phase.kind === 'running'}
              >
                {destination ? t('sync.relocate.chooseAnother') : t('sync.relocate.choose')}
              </button>
            </div>
            {outcome?.mode === null && outcome.recheck && phase.kind === 'choose' && (
              <button
                type="button"
                className="btn small"
                onClick={() => void recheck()}
                disabled={busy}
              >
                <RefreshCw size={14} className={busy ? 'spin' : undefined} aria-hidden />
                {t('sync.relocate.recheck')}
              </button>
            )}
            {needsPassphrase && phase.kind === 'choose' && (
              <>
                <label className="field">
                  <span>{t('sync.relocate.passphraseHint')}</span>
                  <SecretInput
                    value={passphrase}
                    onChange={(value) => (setPassphrase(value), setError(null))}
                  />
                </label>
                <Setting title={t('sync.remember')} desc={t('sync.rememberHintShort')}>
                  <Switch on={remember} onChange={setRemember} label={t('sync.rememberSwitch')} />
                </Setting>
              </>
            )}
            {phase.kind === 'running' && <Progress progress={phase.progress} />}
            {error && (
              <p className="sync-error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function Progress({ progress }: { progress: RelocateProgress | null }) {
  const t = useT();
  const label = !progress
    ? t('sync.relocate.preparing')
    : progress.verifying
      ? t('sync.relocate.verifying')
      : t('sync.relocate.progress', {
          done: progress.filesDone,
          total: progress.filesTotal,
          size: formatDiskSize(progress.bytesTotal),
        });
  return (
    <div className="sync-relocate-progress" role="status">
      <p>
        <RefreshCw size={14} className="spin" aria-hidden /> {label}
      </p>
      {/* Sans valeur, la barre est indéterminée : préparation (relier, changer de dossier). */}
      <progress
        max={progress?.bytesTotal || 1}
        value={progress ? progress.bytesDone : undefined}
        aria-label={t('sync.relocate.progressLabel')}
      />
    </div>
  );
}

function Summary({ mode, result }: { mode: RelocateMode; result: RelocateResult }) {
  const t = useT();
  const counts = { count: result.files, size: formatDiskSize(result.bytes) };
  // Changer de dossier : ce que le dossier n'avait pas de ce que l'appareil avait publié.
  const republish = result.republish.pages + result.republish.docs;
  return (
    <div className="sync-relocate-done" role="status">
      <p>
        {mode === 'move'
          ? t('sync.relocate.doneMove', counts)
          : mode === 'copy'
            ? t('sync.relocate.doneCopy', counts)
            : t('sync.relocate.doneRelink')}
      </p>
      {result.carried > 0 && (
        <p>
          {t('sync.relocate.carried', {
            count: result.carried,
            size: formatDiskSize(result.bytes),
          })}
        </p>
      )}
      {mode === 'relink' && result.sourceMissing && <p>{t('sync.relocate.sourceMissing')}</p>}
      {result.unreadable > 0 && (
        <p>{t('sync.relocate.unreadable', { count: result.unreadable })}</p>
      )}
      {result.notDownloaded > 0 && (
        <p>{t('sync.relocate.notDownloaded', { count: result.notDownloaded })}</p>
      )}
      {result.pendingPages > 0 && (
        <p>{t('sync.relocate.pendingPages', { count: result.pendingPages })}</p>
      )}
      {result.journalDamaged > 0 && (
        <p>{t('sync.relocate.journalDamaged', { count: result.journalDamaged })}</p>
      )}
      {result.journalGaps > 0 && (
        <p>{t('sync.relocate.journalGaps', { count: result.journalGaps })}</p>
      )}
      {result.journalNewer > 0 && (
        <p>{t('sync.relocate.journalNewer', { count: result.journalNewer })}</p>
      )}
      {mode === 'relink' && (
        <p>
          {republish > 0
            ? t('sync.relocate.republish', { count: republish })
            : t('sync.relocate.nothingToSend')}
        </p>
      )}
      {mode === 'move' && <p className="hint">{t('sync.relocate.otherDevices')}</p>}
      {mode === 'copy' && <p className="hint">{t('sync.relocate.copyContains')}</p>}
    </div>
  );
}

/**
 * Demande la fenêtre pour une intention. Elle est rendue par `SyncSettings`, hors de ce qui la
 * demande : un passage automatique peut faire paraître ou disparaître l'avertissement et la ligne
 * qui portent ce bouton, sans fermer une fenêtre ouverte.
 */
export function RelocateButton({
  intent,
  className = 'btn',
  onRelocate,
}: {
  intent: RelocateIntent;
  className?: string;
  onRelocate: (intent: RelocateIntent) => void;
}) {
  const t = useT();
  const Icon = { move: FolderOutput, copy: FolderInput, change: FolderSync }[intent];
  return (
    <button type="button" className={className} onClick={() => onRelocate(intent)}>
      <Icon size={15} aria-hidden /> {t(`sync.relocate.${intent}`)}
    </button>
  );
}

/**
 * Le coffre n'est plus dans le dossier de synchronisation : lecteur déconnecté, ou coffre déplacé
 * depuis un autre appareil. Dans le second cas, l'appareil se relie au nouveau dossier.
 */
export function MovedNotice({ onRelocate }: { onRelocate: (intent: RelocateIntent) => void }) {
  const t = useT();
  return (
    <div className="sync-warning sync-notice" role="status">
      <FolderSync size={16} aria-hidden />
      <div>
        <strong>{t('sync.moved.title')}</strong>
        <p>{t('sync.moved.hint')}</p>
        <RelocateButton intent="change" className="btn small" onRelocate={onRelocate} />
      </div>
    </div>
  );
}

/**
 * L'ancien dossier du coffre, resté en place après un déplacement : jamais retiré d'office. Sa
 * suppression se demande ici, après confirmation ; le cœur la refuse si le nouveau dossier ne
 * contient pas tout ce que l'ancien contient.
 */
export function OldFolderNotice({
  folder,
  onChange,
}: {
  folder: string;
  onChange: (status: SyncStatus) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: 'remove' | 'forget') => {
    if (action === 'remove') {
      const confirmed = await askConfirm({
        title: t('sync.oldFolder.confirmTitle'),
        message: t('sync.oldFolder.confirmMessage', { folder }),
        confirmLabel: t('sync.oldFolder.remove'),
        danger: true,
      });
      if (!confirmed) return;
    }
    setBusy(true);
    setError(null);
    try {
      const { repaired, status: next } = await syncApi.oldFolder(action);
      if (action === 'remove')
        toast(
          repaired > 0
            ? t('sync.oldFolder.removedRepaired', { count: repaired })
            : t('sync.oldFolder.removed'),
          'success',
        );
      onChange(next);
    } catch (e) {
      // Refus (un autre appareil y écrit encore, passage en cours) : rien n'a été supprimé.
      setError(describeError(e));
      setBusy(false);
    }
  };

  return (
    <div className="sync-warning sync-notice" role="status">
      <FolderOpen size={16} aria-hidden />
      <div>
        <strong>{t('sync.oldFolder.title')}</strong>
        <code>{folder}</code>
        <p>{t('sync.oldFolder.hint')}</p>
        {error && (
          <p className="sync-error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button
            type="button"
            className="btn small"
            onClick={() => void act('forget')}
            disabled={busy}
          >
            {t('sync.oldFolder.keep')}
          </button>
          <button
            type="button"
            className="btn small ghost danger"
            onClick={() => void act('remove')}
            disabled={busy}
          >
            <Trash2 size={14} aria-hidden /> {t('sync.oldFolder.remove')}
          </button>
        </div>
      </div>
    </div>
  );
}
