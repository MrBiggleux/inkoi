import {
  ArrowLeftRight,
  Check,
  CirclePlus,
  CopyX,
  FolderSync,
  CloudAlert,
  CloudCheck,
  CloudDownload,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  LockKeyhole,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { focusLost, restFocus } from '@/bestiaire/focus';
import { Setting, Switch } from '@/components/ui';
import {
  MIN_PASSPHRASE,
  passphraseStrength,
  syncApi,
  type ConnectMode,
  type FolderInfo,
  type ForeignFiles,
  type SyncStatus,
} from '@/lib/sync';
import { isDemo } from '@/lib/platform';
import { relativeTime } from '@/lib/time';
import { useSync, type SyncPhase } from '@/store/sync';
import './sync.css';
import { describeError, useT } from '@/i18n';
import { toast } from '@/store/toasts';
import { useNow } from '@/lib/useNow';
import type { RelocateIntent } from './relocate';
import { MovedNotice, OldFolderNotice, RelocateButton, RelocateDialog } from './RelocateVault';

export function SyncSettings() {
  const t = useT();
  const { status, phase, setStatus, run } = useSync();

  useEffect(() => {
    void useSync.getState().load();
  }, []);

  const step = !status ? null : !status.configured ? 'setup' : !status.unlocked ? 'locked' : 'on';
  const panel = useRef<HTMLDivElement>(null);
  const [relocating, setRelocating] = useState<RelocateIntent | null>(null);
  // Ce qui disparaît avec l'état (écran entier, avertissement) emporte parfois le bouton qui avait
  // le focus : déconnexion, coffre relié à son nouveau dossier, ancien dossier gardé. Une image
  // plus tard, pour laisser une fenêtre qui se ferme rendre d'abord le focus à son bouton.
  const shape =
    step && `${step}|${vaultMissing(status)}|${status?.previousFolder ?? ''}|${relocating ?? ''}`;
  const shown = useRef(shape);
  useEffect(() => {
    const before = shown.current;
    shown.current = shape;
    if (!before || before === shape) return;
    const frame = requestAnimationFrame(() => {
      if (!relocating && panel.current && focusLost()) restFocus(panel.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [shape, relocating]);

  if (!status) return <div className="loading-bar" />;

  const connected = (next: SyncStatus) => {
    setStatus(next);
    void run(true);
  };
  // Coffre déplacé ou dossier changé (M2.5) : un passage confirme que rien n'est à renvoyer.
  const relocated = (next: SyncStatus) => {
    setStatus(next);
    void run();
  };

  return (
    <>
      {/* Astuce React : changer la `key` remonte le contenu, ce qui rejoue son entrée ; l'ancien
          écran disparaît aussitôt, sans sortie animée qui retarderait le suivant (docs/UI.md §4). */}
      <motion.div
        key={step}
        ref={panel}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.14 }}
      >
        {isDemo && <p className="hint muted">{t('sync.demo')}</p>}
        {step === 'setup' ? (
          <Setup defaultName={status.deviceName} onDone={connected} />
        ) : step === 'locked' ? (
          <Unlock
            status={status}
            onDone={connected}
            onDisconnect={setStatus}
            onRelocate={setRelocating}
          />
        ) : (
          <Dashboard
            status={status}
            phase={phase}
            onChange={setStatus}
            onRelocate={setRelocating}
            onRun={() => void run(true)}
          />
        )}
      </motion.div>
      {relocating && (
        <RelocateDialog
          intent={relocating}
          status={status}
          onClose={() => setRelocating(null)}
          onDone={relocated}
        />
      )}
    </>
  );
}

/** Le coffre n'est plus dans son dossier : lecteur déconnecté, ou coffre déplacé ailleurs. */
const vaultMissing = (status: SyncStatus | null) =>
  status?.lastError?.code === 'syncFolderMissing' || status?.lastError?.code === 'notAVault';

/** Champ de phrase secrète avec bouton « afficher ». */
export function SecretInput({
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const t = useT();
  const [visible, setVisible] = useState(false);
  return (
    <div className="secret-input">
      <input
        className="input"
        type={visible ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="new-password"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="icon-btn"
        onClick={() => setVisible(!visible)}
        aria-label={visible ? t('sync.secret.hide') : t('sync.secret.show')}
      >
        {visible ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );
}

function StrengthMeter({ passphrase }: { passphrase: string }) {
  const { score, label } = passphraseStrength(passphrase);
  return (
    <div className="strength" data-score={score} aria-live="polite">
      <div className="strength-bars">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={i <= Math.max(score, passphrase ? 1 : 0) ? 'on' : ''} />
        ))}
      </div>
      {passphrase && <small>{label}</small>}
    </div>
  );
}

function Setup({
  defaultName,
  onDone,
}: {
  defaultName: string;
  onDone: (status: SyncStatus) => void;
}) {
  const t = useT();
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [deviceName, setDeviceName] = useState(defaultName);
  const [remember, setRemember] = useState(true);
  const [replaceLocal, setReplaceLocal] = useState(false);
  // Choix explicite (#171) : sans en-tête, « Rejoindre » attend le coffre au lieu d'en créer un
  // second au même endroit.
  const [wanted, setMode] = useState<ConnectMode>('create');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Un dossier qui contient un coffre ne peut que se rejoindre ; le choix fait revient avec un
  // autre dossier.
  const mode = folder?.exists ? 'join' : wanted;

  const choose = async () => {
    setError(null);
    try {
      const picked = await syncApi.chooseFolder();
      if (picked) setFolder(picked);
    } catch (e) {
      setError(describeError(e));
    }
  };

  /** Relit le dossier : l'outil de synchronisation a peut-être fini de copier le coffre. */
  const recheck = async () => {
    if (!folder) return;
    setChecking(true);
    setError(null);
    try {
      setFolder(await syncApi.inspectFolder(folder.token));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setChecking(false);
    }
  };

  const creating = !!folder && !folder.exists && mode === 'create';
  // Rejoindre un coffre qui n'est pas (encore) là : rien à saisir, on attend.
  const waiting = !!folder && !folder.exists && mode === 'join';
  const valid = creating
    ? passphraseStrength(passphrase).score > 0 && passphrase === confirm
    : passphrase.length > 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!folder || !valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(
        await syncApi.connect({
          folderToken: folder.token,
          passphrase,
          deviceName,
          remember,
          mode,
          replaceLocal: folder.exists && replaceLocal,
        }),
      );
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  };

  return (
    <form className="sync-setup" onSubmit={submit}>
      <div className="section">
        <h3>{t('sync.setup.title')}</h3>
        <p className="hint">{t('sync.setup.intro')}</p>
        <ul className="sync-places">
          <li>
            <CloudCheck size={16} /> <strong>OneDrive</strong>{' '}
            <span>{t('sync.setup.oneDriveAlt')}</span>
          </li>
          <li>
            <HardDrive size={16} /> <strong>NAS</strong> <span>{t('sync.setup.nasAlt')}</span>
          </li>
        </ul>
      </div>

      <div className="section">
        <h3>{t('sync.setup.folderStep')}</h3>
        {/* Avant tout choix de dossier : créer ou rejoindre. Un dossier qui contient déjà un coffre
            ne laisse que « Rejoindre ». */}
        <div className="sync-choice" role="radiogroup" aria-label={t('sync.setup.modeLabel')}>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'create'}
            className={mode === 'create' ? 'active' : ''}
            disabled={folder?.exists}
            onClick={() => (setMode('create'), setError(null))}
          >
            <CirclePlus size={16} aria-hidden />
            <strong>{t('sync.setup.modeCreate')}</strong>
            <small>{t('sync.setup.modeCreateHint')}</small>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'join'}
            className={mode === 'join' ? 'active' : ''}
            onClick={() => (setMode('join'), setError(null))}
          >
            <FolderSync size={16} aria-hidden />
            <strong>{t('sync.setup.modeJoin')}</strong>
            <small>{t('sync.setup.modeJoinHint')}</small>
          </button>
        </div>
        <div className="sync-folder">
          <FolderOpen size={18} aria-hidden />
          <div aria-live="polite">
            {folder && <code>{folder.vaultDir}</code>}
            <small>
              {!folder
                ? t(mode === 'create' ? 'sync.setup.folderCreate' : 'sync.setup.folderJoin')
                : folder.exists
                  ? t('sync.setup.existingVault')
                  : mode === 'create'
                    ? t('sync.setup.newVault')
                    : t('sync.setup.noVaultYet')}
            </small>
          </div>
          {/* Le même bouton avant et après le choix : il garde le focus au retour du dialogue
              natif. */}
          <button
            type="button"
            className={folder ? 'btn small ghost' : 'btn primary'}
            onClick={() => void choose()}
          >
            {folder ? t('sync.setup.change') : t('sync.setup.chooseFolder')}
          </button>
        </div>
        {waiting && (
          <div className="sync-warning" role="status">
            <FolderSync size={16} aria-hidden />
            <div>
              <p>{t('sync.setup.notYet')}</p>
              <button
                type="button"
                className="btn small"
                onClick={() => void recheck()}
                disabled={checking}
              >
                <RefreshCw size={14} className={checking ? 'spin' : undefined} aria-hidden />
                {t('sync.setup.recheck')}
              </button>
            </div>
          </div>
        )}
        {folder && folder.foreign.total > 0 && <ForeignNotice files={folder.foreign} />}
      </div>

      <AnimatePresence>
        {folder && !waiting && (
          <motion.div
            className="section"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
          >
            <h3>{creating ? t('sync.setup.passphraseStep') : t('sync.setup.joinStep')}</h3>
            {creating ? (
              <>
                <p className="hint">{t('sync.setup.passphraseHint')}</p>
                <label className="field">
                  <span>{t('sync.setup.passphraseMin', { min: MIN_PASSPHRASE })}</span>
                  <SecretInput
                    value={passphrase}
                    onChange={(v) => (setPassphrase(v), setError(null))}
                    autoFocus
                  />
                </label>
                <StrengthMeter passphrase={passphrase} />
                <label className="field">
                  <span>{t('sync.setup.confirmation')}</span>
                  <SecretInput value={confirm} onChange={setConfirm} />
                  {confirm && confirm !== passphrase && (
                    <small className="field-error">{t('sync.setup.mismatch')}</small>
                  )}
                </label>
                <div className="sync-warning">
                  <KeyRound size={16} />
                  <p>{t('sync.setup.warning')}</p>
                </div>
              </>
            ) : (
              <>
                <label className="field">
                  <span>{t('sync.passphrase')}</span>
                  <SecretInput
                    value={passphrase}
                    onChange={(v) => (setPassphrase(v), setError(null))}
                    autoFocus
                  />
                </label>
                <div
                  className="sync-choice"
                  role="radiogroup"
                  aria-label={t('sync.setup.localPages')}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!replaceLocal}
                    className={!replaceLocal ? 'active' : ''}
                    onClick={() => setReplaceLocal(false)}
                  >
                    <ArrowLeftRight size={16} />
                    <strong>{t('sync.setup.merge')}</strong>
                    <small>{t('sync.setup.mergeHint')}</small>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={replaceLocal}
                    className={replaceLocal ? 'active' : ''}
                    onClick={() => setReplaceLocal(true)}
                  >
                    <Monitor size={16} />
                    <strong>{t('sync.setup.replace')}</strong>
                    <small>{t('sync.setup.replaceHint')}</small>
                  </button>
                </div>
                {replaceLocal && (
                  <div className="sync-warning" role="note">
                    <ShieldCheck size={16} aria-hidden />
                    <p>{t('sync.setup.replaceSafety')}</p>
                  </div>
                )}
                {!folder.hasPages && <p className="hint">{t('sync.setup.emptyVault')}</p>}
              </>
            )}
            <label className="field">
              <span>{t('sync.deviceName')}</span>
              <input
                className="input"
                value={deviceName}
                maxLength={60}
                onChange={(e) => setDeviceName(e.target.value)}
              />
            </label>
            <Setting title={t('sync.remember')} desc={t('sync.rememberHint')}>
              <Switch on={remember} onChange={setRemember} label={t('sync.rememberSwitch')} />
            </Setting>
            {error && <p className="sync-error">{error}</p>}
            <div className="row">
              <button type="submit" className="btn primary" disabled={!valid || busy}>
                {busy ? <RefreshCw size={15} className="spin" /> : <ShieldCheck size={15} />}
                {busy
                  ? t('sync.setup.preparing')
                  : creating
                    ? t('sync.setup.create')
                    : t('sync.setup.join')}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {!folder && error && <p className="sync-error">{error}</p>}
    </form>
  );
}

function Unlock({
  status,
  onDone,
  onDisconnect,
  onRelocate,
}: {
  status: SyncStatus;
  onDone: (status: SyncStatus) => void;
  onDisconnect: (status: SyncStatus) => void;
  onRelocate: (intent: RelocateIntent) => void;
}) {
  const t = useT();
  const [passphrase, setPassphrase] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Le coffre n'est plus dans le dossier (déplacé depuis un autre appareil) : la phrase ne suffit
  // pas, il faut d'abord dire où il est.
  const [moved, setMoved] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!passphrase || busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await syncApi.unlock(passphrase, remember));
    } catch (e) {
      setError(describeError(e));
      setMoved((e as { code?: string } | null)?.code === 'syncFolderMissing');
      setBusy(false);
    }
  };

  return (
    <>
      <form className="section sync-unlock" onSubmit={submit}>
        <div className="sync-hero locked">
          <LockKeyhole size={22} />
          <div>
            <strong>{t('sync.phase.locked')}</strong>
            <small>{t('sync.unlock.hint')}</small>
          </div>
        </div>
        <label className="field">
          <span>{t('sync.passphrase')}</span>
          <SecretInput
            value={passphrase}
            onChange={(v) => (setPassphrase(v), setError(null))}
            autoFocus
          />
        </label>
        <Setting title={t('sync.remember')} desc={t('sync.rememberHintShort')}>
          <Switch on={remember} onChange={setRemember} label={t('sync.rememberSwitch')} />
        </Setting>
        {error && <p className="sync-error">{error}</p>}
        <div className="row">
          <button type="submit" className="btn primary" disabled={!passphrase || busy}>
            {busy ? <RefreshCw size={15} className="spin" /> : <LockKeyhole size={15} />}{' '}
            {t('sync.unlock.action')}
          </button>
        </div>
      </form>
      <div className="section">
        <h3>{t('sync.vault')}</h3>
        <VaultFolder folder={status.folder} />
        {/* Hors du formulaire : « Changer de dossier… » ne déverrouille pas. */}
        {moved && <MovedNotice onRelocate={onRelocate} />}
        <VaultActions
          unlocked={false}
          missing={moved}
          onRelocate={onRelocate}
          onDisconnect={onDisconnect}
        />
      </div>
    </>
  );
}

/** Icône de chaque état ; son titre est le texte `sync.phase.<état>`. */
const HERO: Record<SyncPhase, { icon: typeof CloudCheck }> = {
  off: { icon: CloudAlert },
  locked: { icon: LockKeyhole },
  idle: { icon: CloudCheck },
  syncing: { icon: RefreshCw },
  error: { icon: CloudAlert },
};

function Dashboard({
  status,
  phase,
  onChange,
  onRelocate,
  onRun,
}: {
  status: SyncStatus;
  phase: SyncPhase;
  onChange: (status: SyncStatus) => void;
  onRelocate: (intent: RelocateIntent) => void;
  onRun: () => void;
}) {
  const t = useT();
  const now = useNow();
  const [name, setName] = useState(status.deviceName);
  const report = status.lastReport;
  const { icon: Icon } = HERO[phase];
  const title = t(`sync.phase.${phase}`);
  const attachments = report ? report.attachmentsSent + report.attachmentsReceived : 0;
  // Fichiers d'un autre appareil pas encore téléchargés ici, appareils pas encore lus (#659).
  const notDownloaded = report?.notDownloaded ?? 0;
  const unread = report?.unreadDevices ?? [];
  const foreign = useForeignFiles(status.folder);

  const saveName = async () => {
    if (name.trim() && name.trim() !== status.deviceName)
      onChange(await syncApi.configure({ deviceName: name }));
  };

  return (
    <>
      <div className="section">
        <div className={`sync-hero ${phase}`}>
          <Icon size={22} className={phase === 'syncing' ? 'spin' : undefined} />
          <div>
            <strong>{title}</strong>
            <small>
              {phase === 'error' && status.lastError
                ? describeError(status.lastError)
                : status.lastSync
                  ? t('sync.lastSync', { when: relativeTime(status.lastSync, now) })
                  : t('sync.firstPending')}
            </small>
          </div>
          <button className="btn small" onClick={onRun} disabled={phase === 'syncing'}>
            <RefreshCw size={14} /> {t('sync.syncNow')}
          </button>
        </div>
        {vaultMissing(status) && <MovedNotice onRelocate={onRelocate} />}
        {notDownloaded > 0 && <NotDownloadedNotice />}
        {report && (
          <div className="sync-stats">
            <span>
              <strong>{report.sent}</strong> {t('sync.stats.sent', { count: report.sent })}
            </span>
            <span>
              <strong>{report.received}</strong>{' '}
              {t('sync.stats.received', { count: report.received })}
            </span>
            <span>
              <strong>{attachments}</strong> {t('sync.stats.attachments', { count: attachments })}
            </span>
            {report.conflicts.length > 0 && (
              <span className="warn">
                <strong>{report.conflicts.length}</strong>{' '}
                {t('sync.stats.conflicts', { count: report.conflicts.length })}
              </span>
            )}
            {report.newer > 0 && (
              <span className="warn">
                <strong>{report.newer}</strong> {t('sync.stats.newer', { count: report.newer })}
              </span>
            )}
            {/* Un ancien rapport (version d'avant M2.3) n'a pas ce compte. */}
            {(report.attachmentsUnremoved ?? 0) > 0 && (
              <span className="warn">
                <strong>{report.attachmentsUnremoved}</strong>{' '}
                {t('sync.stats.unremoved', { count: report.attachmentsUnremoved })}
              </span>
            )}
            {(report.journalsUnhealed ?? 0) > 0 && (
              <span className="warn">
                <strong>{report.journalsUnhealed}</strong>{' '}
                {t('sync.stats.unhealed', { count: report.journalsUnhealed ?? 0 })}
              </span>
            )}
            {report.unreadable > 0 && (
              <span className="warn">
                <strong>{report.unreadable}</strong>{' '}
                {t('sync.stats.unreadable', { count: report.unreadable })}
              </span>
            )}
            {notDownloaded > 0 && (
              <span className="warn">
                <strong>{notDownloaded}</strong>{' '}
                {t('sync.stats.notDownloaded', { count: notDownloaded })}
              </span>
            )}
          </div>
        )}
      </div>

      {report && report.devices.length + unread.length > 0 && (
        <div className="section">
          <h3>{t('sync.devices')}</h3>
          <ul className="sync-devices">
            {report.devices.map((device) => (
              <li key={device.id}>
                <Monitor size={16} />
                <span className="name">{device.name}</span>
                {device.id === status.deviceId && (
                  <span className="tag">{t('sync.thisDevice')}</span>
                )}
                <small>{relativeTime(device.lastSync, now)}</small>
              </li>
            ))}
            {/* Présent dans le coffre, fiche pas encore lisible ici (#659) : son nom est dans la
                fiche, l'identifiant abrégé le distingue d'un autre appareil dans le même cas. */}
            {unread.map((id) => (
              <li key={id} className="unread" title={t('sync.unreadDevice.hint')}>
                <Monitor size={16} />
                <span className="name">{t('sync.unreadDevice.name', { id: id.slice(0, 6) })}</span>
                <small>{t('sync.unreadDevice.state')}</small>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="section">
        <h3>{t('sync.settings')}</h3>
        <Setting title={t('sync.auto')} desc={t('sync.autoHint')}>
          <Switch
            on={status.auto}
            onChange={(auto) => void syncApi.configure({ auto }).then(onChange)}
            label={t('sync.auto')}
          />
        </Setting>
        <Setting title={t('sync.deviceName')} desc={t('sync.deviceNameHint')}>
          <input
            className="input sync-name"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void saveName()}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </Setting>
      </div>

      <div className="section">
        <h3>{t('sync.vault')}</h3>
        <VaultFolder folder={status.folder} />
        <p className="hint">{t('sync.conflictHint')}</p>
        {foreign.files && foreign.files.total > 0 && (
          <ForeignNotice
            files={foreign.files}
            checking={foreign.checking}
            onRecheck={() => void foreign.check()}
          />
        )}
        {status.previousFolder && (
          <OldFolderNotice folder={status.previousFolder} onChange={onChange} />
        )}
        <VaultActions
          unlocked
          missing={vaultMissing(status)}
          onRelocate={onRelocate}
          onDisconnect={onChange}
        />
      </div>
    </>
  );
}

function VaultFolder({ folder }: { folder: string | null }) {
  const t = useT();
  return (
    <div className="sync-folder">
      <ShieldCheck size={18} aria-hidden />
      <div>
        <code>{folder}</code>
        <small>{t('sync.encryption')}</small>
      </div>
    </div>
  );
}

/**
 * Ce que l'on peut faire du coffre relié, chaque action avec la situation où elle sert : « changer
 * de dossier » (le coffre est déjà ailleurs) et « déplacer » (on le transporte) se confondent
 * sinon. Déplacer et copier lisent le coffre : il doit être déverrouillé. Coffre absent :
 * l'avertissement porte déjà « Changer de dossier… », qui ne se répète pas ici.
 */
function VaultActions({
  unlocked,
  missing,
  onRelocate,
  onDisconnect,
}: {
  unlocked: boolean;
  missing: boolean;
  onRelocate: (intent: RelocateIntent) => void;
  onDisconnect: (status: SyncStatus) => void;
}) {
  const t = useT();
  const intents: RelocateIntent[] = [
    ...(missing ? [] : ['change' as const]),
    ...(unlocked ? (['move', 'copy'] as const) : []),
  ];
  return (
    <div className="sync-vault-actions">
      {intents.map((intent) => (
        <Setting
          key={intent}
          title={t(`sync.actions.${intent}`)}
          desc={t(`sync.actions.${intent}Hint`)}
        >
          <RelocateButton intent={intent} onRelocate={onRelocate} />
        </Setting>
      ))}
      <Setting title={t('sync.actions.leave')} desc={t('sync.actions.leaveHint')}>
        <DisconnectButton onDone={onDisconnect} />
      </Setting>
    </div>
  );
}

/**
 * Fichiers du coffre que l'outil de synchronisation n'a pas téléchargés ici (#659) : rien n'est
 * perdu, ils seront lus à leur arrivée, et l'outil doit garder le dossier en entier sur l'appareil.
 * Affiché tant que le dernier passage en a trouvé ; le nombre est dans les comptes au-dessus.
 */
function NotDownloadedNotice() {
  const t = useT();
  return (
    <div className="sync-warning sync-notice" role="status">
      <CloudDownload size={16} aria-hidden />
      <div>
        <strong>{t('sync.notDownloaded.title')}</strong>
        <p>{t('sync.notDownloaded.hint')}</p>
      </div>
    </div>
  );
}

/**
 * Copies en conflit laissées dans le coffre par l'outil de synchronisation (#171). Inkoi les
 * ignore ; elles signalent un outil qui a confondu deux états d'un fichier.
 */
function ForeignNotice({
  files,
  onRecheck,
  checking,
}: {
  files: ForeignFiles;
  onRecheck?: () => void;
  checking?: boolean;
}) {
  const t = useT();
  const more = files.total - files.sample.length;
  return (
    <div className="sync-foreign" role="status">
      <CopyX size={16} aria-hidden />
      <div>
        <strong>{t('sync.foreign.title', { count: files.total })}</strong>
        <p>{t('sync.foreign.hint')}</p>
        <ul>
          {files.sample.map((path) => (
            <li key={path}>
              <code>{path}</code>
            </li>
          ))}
          {more > 0 && <li>{t('sync.foreign.more', { count: more })}</li>}
        </ul>
        {onRecheck && (
          <button type="button" className="btn small" onClick={onRecheck} disabled={checking}>
            <RefreshCw size={14} className={checking ? 'spin' : undefined} aria-hidden />
            {t('sync.foreign.recheck')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Vérification du coffre relié à l'ouverture du tableau de bord : une lecture du dossier. */
function useForeignFiles(folder: string | null) {
  const [files, setFiles] = useState<ForeignFiles | null>(null);
  // Vrai dès le départ : la première lecture part avec l'effet.
  const [checking, setChecking] = useState(true);
  // Dossier absent (NAS éteint…) : l'état de la synchronisation le dit déjà.
  const read = () => syncApi.checkFolder().catch(() => null);
  const check = async () => {
    setChecking(true);
    setFiles(await read());
    setChecking(false);
  };
  // Astuce React : l'effet ne fait qu'attendre la promesse ; l'état n'est écrit qu'à son arrivée
  // (jamais pendant l'effet lui-même), et pas du tout si le composant a disparu entre-temps.
  useEffect(() => {
    let alive = true;
    void read().then((found) => {
      if (!alive) return;
      setFiles(found);
      setChecking(false);
    });
    return () => {
      alive = false;
    };
    // Le coffre a changé de dossier (M2.5) : le nouveau est relu.
  }, [folder]);
  return { files, checking, check };
}

/** Délie l'appareil, après une confirmation sur le bouton lui-même. */
function DisconnectButton({ onDone }: { onDone: (status: SyncStatus) => void }) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(timer);
  }, [confirming]);
  return (
    <button
      type="button"
      className="btn ghost danger"
      title={t('sync.disconnectHint')}
      onClick={() =>
        confirming
          ? // Trousseau qui refuse d'oublier la clé du coffre : rien n'a changé, on le dit.
            void syncApi.disconnect().then(onDone, (e: unknown) => {
              setConfirming(false);
              toast(describeError(e), 'error');
            })
          : setConfirming(true)
      }
    >
      {confirming ? <Check size={15} /> : <Unplug size={15} />}
      {confirming ? t('sync.disconnectConfirm') : t('sync.disconnect')}
    </button>
  );
}
