import {
  ArrowLeftRight,
  Check,
  CloudAlert,
  CloudCheck,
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
import { useEffect, useState, type FormEvent } from 'react';
import { Setting, Switch } from '@/components/ui';
import {
  MIN_PASSPHRASE,
  passphraseStrength,
  syncApi,
  syncAvailable,
  type FolderInfo,
  type SyncStatus,
} from '@/lib/sync';
import { relativeTime } from '@/lib/time';
import { useSync, type SyncPhase } from '@/store/sync';
import './sync.css';

/** Message d'erreur du moteur, en phrase (les messages Rust commencent par une minuscule). */
const errorText = (error: unknown) => {
  const text = String(error);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export function SyncSettings() {
  const { status, phase, setStatus, run } = useSync();

  useEffect(() => {
    void useSync.getState().load();
  }, []);

  if (!syncAvailable) {
    return (
      <div className="section">
        <h3>Synchronisation</h3>
        <p className="hint">
          La synchronisation entre appareils passe par un dossier de votre ordinateur (OneDrive,
          Google Drive, NAS…) : elle est disponible dans l'application de bureau.
        </p>
      </div>
    );
  }
  if (!status) return <div className="loading-bar" />;

  const connected = (next: SyncStatus) => {
    setStatus(next);
    void run(true);
  };

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={!status.configured ? 'setup' : !status.unlocked ? 'locked' : 'on'}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
      >
        {!status.configured ? (
          <Setup defaultName={status.deviceName} onDone={connected} />
        ) : !status.unlocked ? (
          <Unlock onDone={connected} onDisconnect={setStatus} />
        ) : (
          <Dashboard
            status={status}
            phase={phase}
            onChange={setStatus}
            onRun={() => void run(true)}
          />
        )}
      </motion.div>
    </AnimatePresence>
  );
}

/** Champ de phrase secrète avec bouton « afficher ». */
function SecretInput({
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
        aria-label={visible ? 'Masquer' : 'Afficher'}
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
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [deviceName, setDeviceName] = useState(defaultName);
  const [remember, setRemember] = useState(true);
  const [replaceLocal, setReplaceLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async () => {
    setError(null);
    try {
      const picked = await syncApi.chooseFolder();
      if (picked) setFolder(picked);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const creating = !!folder && !folder.exists;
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
          replaceLocal,
        }),
      );
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <form className="sync-setup" onSubmit={submit}>
      <div className="section">
        <h3>Synchroniser vos appareils</h3>
        <p className="hint">
          Notylus dépose vos pages dans un dossier que vous synchronisez déjà. Tout est chiffré sur
          cet appareil avant d'y être écrit : le service de stockage ne voit que des fichiers
          illisibles.
        </p>
        <ul className="sync-places">
          <li>
            <CloudCheck size={16} /> <strong>OneDrive</strong>{' '}
            <span>ou Google Drive pour ordinateur</span>
          </li>
          <li>
            <HardDrive size={16} /> <strong>NAS</strong>{' '}
            <span>partage réseau, Synology Drive, Syncthing…</span>
          </li>
        </ul>
      </div>

      <div className="section">
        <h3>1. Dossier</h3>
        {folder ? (
          <div className="sync-folder">
            <FolderOpen size={18} />
            <div>
              <code>{folder.vaultDir}</code>
              <small>
                {folder.exists
                  ? 'Coffre existant : saisissez sa phrase secrète'
                  : 'Un nouveau coffre sera créé ici'}
              </small>
            </div>
            <button type="button" className="btn small ghost" onClick={choose}>
              Changer
            </button>
          </div>
        ) : (
          <>
            <p className="hint">
              Sur le premier appareil, choisissez par exemple votre dossier OneDrive : un
              sous-dossier « Notylus » y sera créé. Sur les suivants, choisissez le même dossier.
            </p>
            <button type="button" className="btn primary" onClick={choose}>
              <FolderOpen size={15} /> Choisir un dossier…
            </button>
          </>
        )}
      </div>

      <AnimatePresence>
        {folder && (
          <motion.div
            className="section"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
          >
            <h3>2. {creating ? 'Phrase secrète du coffre' : 'Rejoindre le coffre'}</h3>
            {creating ? (
              <>
                <p className="hint">
                  Une phrase de plusieurs mots est à la fois solide et facile à retenir (« grenier
                  citron vélo tempête »).
                </p>
                <label className="field">
                  <span>Phrase secrète ({MIN_PASSPHRASE} caractères au moins)</span>
                  <SecretInput
                    value={passphrase}
                    onChange={(v) => (setPassphrase(v), setError(null))}
                    autoFocus
                  />
                </label>
                <StrengthMeter passphrase={passphrase} />
                <label className="field">
                  <span>Confirmation</span>
                  <SecretInput value={confirm} onChange={setConfirm} />
                  {confirm && confirm !== passphrase && (
                    <small className="field-error">Les deux saisies diffèrent.</small>
                  )}
                </label>
                <div className="sync-warning">
                  <KeyRound size={16} />
                  <p>
                    Notez-la en lieu sûr. Elle n'est jamais enregistrée dans le dossier : sans elle,
                    personne (ni vous) ne pourra relire le coffre.
                  </p>
                </div>
              </>
            ) : (
              <>
                <label className="field">
                  <span>Phrase secrète</span>
                  <SecretInput
                    value={passphrase}
                    onChange={(v) => (setPassphrase(v), setError(null))}
                    autoFocus
                  />
                </label>
                {folder.hasPages && (
                  <div className="sync-choice" role="radiogroup" aria-label="Pages de cet appareil">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!replaceLocal}
                      className={!replaceLocal ? 'active' : ''}
                      onClick={() => setReplaceLocal(false)}
                    >
                      <ArrowLeftRight size={16} />
                      <strong>Fusionner</strong>
                      <small>Les pages de cet appareil s'ajoutent à celles du coffre.</small>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={replaceLocal}
                      className={replaceLocal ? 'active' : ''}
                      onClick={() => setReplaceLocal(true)}
                    >
                      <Monitor size={16} />
                      <strong>Reprendre le coffre</strong>
                      <small>
                        Cet appareil ne garde que les pages du coffre. Idéal pour une nouvelle
                        installation.
                      </small>
                    </button>
                  </div>
                )}
              </>
            )}
            <label className="field">
              <span>Nom de cet appareil</span>
              <input
                className="input"
                value={deviceName}
                maxLength={60}
                onChange={(e) => setDeviceName(e.target.value)}
              />
            </label>
            <Setting
              title="Mémoriser la clé sur cet appareil"
              desc="Dans le trousseau du système : pas de phrase à ressaisir au démarrage."
            >
              <Switch on={remember} onChange={setRemember} label="Mémoriser la clé" />
            </Setting>
            {error && <p className="sync-error">{error}</p>}
            <div className="row">
              <button type="submit" className="btn primary" disabled={!valid || busy}>
                {busy ? <RefreshCw size={15} className="spin" /> : <ShieldCheck size={15} />}
                {busy
                  ? 'Préparation de la clé…'
                  : creating
                    ? 'Créer le coffre et synchroniser'
                    : 'Rejoindre et synchroniser'}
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
  onDone,
  onDisconnect,
}: {
  onDone: (status: SyncStatus) => void;
  onDisconnect: (status: SyncStatus) => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!passphrase || busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await syncApi.unlock(passphrase, remember));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <form className="section" onSubmit={submit}>
      <div className="sync-hero locked">
        <LockKeyhole size={22} />
        <div>
          <strong>Coffre verrouillé</strong>
          <small>Saisissez la phrase secrète pour reprendre la synchronisation.</small>
        </div>
      </div>
      <label className="field">
        <span>Phrase secrète</span>
        <SecretInput
          value={passphrase}
          onChange={(v) => (setPassphrase(v), setError(null))}
          autoFocus
        />
      </label>
      <Setting title="Mémoriser la clé sur cet appareil" desc="Dans le trousseau du système.">
        <Switch on={remember} onChange={setRemember} label="Mémoriser la clé" />
      </Setting>
      {error && <p className="sync-error">{error}</p>}
      <div className="row">
        <button type="submit" className="btn primary" disabled={!passphrase || busy}>
          {busy ? <RefreshCw size={15} className="spin" /> : <LockKeyhole size={15} />}{' '}
          Déverrouiller
        </button>
        <DisconnectButton onDone={onDisconnect} />
      </div>
    </form>
  );
}

/** Rafraîchit l'affichage des durées relatives (« il y a 2 minutes »). */
function useNow(every: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

const HERO: Record<SyncPhase, { title: string; icon: typeof CloudCheck }> = {
  unavailable: { title: 'Indisponible', icon: CloudAlert },
  off: { title: 'Désactivée', icon: CloudAlert },
  locked: { title: 'Coffre verrouillé', icon: LockKeyhole },
  idle: { title: 'À jour', icon: CloudCheck },
  syncing: { title: 'Synchronisation…', icon: RefreshCw },
  error: { title: 'Synchronisation en échec', icon: CloudAlert },
};

function Dashboard({
  status,
  phase,
  onChange,
  onRun,
}: {
  status: SyncStatus;
  phase: SyncPhase;
  onChange: (status: SyncStatus) => void;
  onRun: () => void;
}) {
  const now = useNow(30_000);
  const [name, setName] = useState(status.deviceName);
  const report = status.lastReport;
  const { title, icon: Icon } = HERO[phase];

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
                ? errorText(status.lastError)
                : status.lastSync
                  ? `Dernière synchronisation ${relativeTime(status.lastSync, now)}`
                  : 'Première synchronisation en attente'}
            </small>
          </div>
          <button className="btn small" onClick={onRun} disabled={phase === 'syncing'}>
            <RefreshCw size={14} /> Synchroniser
          </button>
        </div>
        {report && (
          <div className="sync-stats">
            <span>
              <strong>{report.sent}</strong> envoyée{report.sent > 1 ? 's' : ''}
            </span>
            <span>
              <strong>{report.received}</strong> reçue{report.received > 1 ? 's' : ''}
            </span>
            <span>
              <strong>{report.attachmentsSent + report.attachmentsReceived}</strong> pièce
              {report.attachmentsSent + report.attachmentsReceived > 1 ? 's' : ''} jointe
              {report.attachmentsSent + report.attachmentsReceived > 1 ? 's' : ''}
            </span>
            {report.conflicts.length > 0 && (
              <span className="warn">
                <strong>{report.conflicts.length}</strong> conflit
                {report.conflicts.length > 1 ? 's' : ''}
              </span>
            )}
          </div>
        )}
      </div>

      {report && report.devices.length > 0 && (
        <div className="section">
          <h3>Appareils reliés</h3>
          <ul className="sync-devices">
            {report.devices.map((device) => (
              <li key={device.id}>
                <Monitor size={16} />
                <span className="name">{device.name}</span>
                {device.id === status.deviceId && <span className="tag">cet appareil</span>}
                <small>{relativeTime(device.lastSync, now)}</small>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="section">
        <h3>Réglages</h3>
        <Setting
          title="Synchronisation automatique"
          desc="Au démarrage, chaque minute et peu après vos modifications."
        >
          <Switch
            on={status.auto}
            onChange={(auto) => void syncApi.configure({ auto }).then(onChange)}
            label="Synchronisation automatique"
          />
        </Setting>
        <Setting title="Nom de cet appareil" desc="Affiché sur vos autres appareils.">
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
        <h3>Coffre</h3>
        <div className="sync-folder">
          <ShieldCheck size={18} />
          <div>
            <code>{status.folder}</code>
            <small>
              Chiffré de bout en bout : XChaCha20-Poly1305, clé dérivée de votre phrase par
              Argon2id.
            </small>
          </div>
        </div>
        <p className="hint">
          Une page modifiée sur deux appareils entre deux synchronisations garde sa version la plus
          récente ; l'autre est conservée dans une copie « (version en conflit) ».
        </p>
        <DisconnectButton onDone={onChange} />
      </div>
    </>
  );
}

/** Délie l'appareil, après une confirmation sur le bouton lui-même. */
function DisconnectButton({ onDone }: { onDone: (status: SyncStatus) => void }) {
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
      title="Les pages restent sur cet appareil et dans le dossier ; la clé est retirée du trousseau."
      onClick={() => (confirming ? void syncApi.disconnect().then(onDone) : setConfirming(true))}
    >
      {confirming ? <Check size={15} /> : <Unplug size={15} />}
      {confirming ? 'Confirmer la déconnexion' : 'Déconnecter cet appareil'}
    </button>
  );
}
