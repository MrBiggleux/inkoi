import { KeyRound, Lock, LockOpen, MoreHorizontal, ShieldCheck } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { Popover, useAnchor } from '@/components/Popover';
import { describeError, useT } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import { AUTO_LOCK_CHOICES, useJournalLock } from '@/store/journalLock';
import { toast } from '@/store/toasts';

/** Longueur minimale d'une phrase secrète (caractères). */
export const PASSPHRASE_MIN = 8;

/**
 * Barre du verrou dans le panneau Journal (#111) : activer, ouvrir, refermer, et le menu des
 * réglages (phrase, délai de verrouillage automatique, retirer le verrouillage).
 */
export function JournalLockBar() {
  const t = useT();
  const status = useJournalLock((s) => s.status);
  const [setup, setSetup] = useState(false);
  const [change, setChange] = useState(false);
  const menu = useAnchor();
  const minutes = useJournalLock((s) => s.autoLockMinutes);
  if (!status) return null;

  // La fenêtre d'activation reste montée quand l'état change : elle montre ensuite la clé de
  // secours, que le passage à « activé » ne doit pas faire disparaître.
  const setupDialog = <EnableJournalLockDialog open={setup} onClose={() => setSetup(false)} />;

  if (!status.enabled || setup)
    return (
      <>
        {!status.enabled && (
          <button
            type="button"
            className="btn small ghost journal-lock-enable"
            onClick={() => setSetup(true)}
          >
            <Lock size={14} aria-hidden /> {t('journal.lock.enable')}
          </button>
        )}
        {setupDialog}
      </>
    );

  if (!status.unlocked) return <JournalUnlockForm />;

  const disable = async () => {
    const ok = await askConfirm({
      title: t('journal.lock.disable'),
      message: t('journal.lock.disableConfirm'),
      confirmLabel: t('journal.lock.disable'),
      danger: true,
    });
    if (!ok) return;
    try {
      await useJournalLock.getState().disable();
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  return (
    <div className="journal-lock-bar">
      <span className="journal-lock-state">
        <LockOpen size={14} aria-hidden /> {t('journal.lock.unlocked')}
      </span>
      <button
        type="button"
        className="btn small"
        onClick={() => void useJournalLock.getState().lock()}
      >
        <Lock size={14} aria-hidden /> {t('journal.lock.lock')}
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label={t('journal.lock.settings')}
        aria-haspopup="menu"
        onClick={menu.toggle}
      >
        <MoreHorizontal size={16} aria-hidden />
      </button>
      <Popover anchor={menu.anchor} onClose={menu.close} className="journal-lock-menu">
        <label className="journal-lock-field">
          <span>{t('journal.lock.autoLock')}</span>
          <Select
            value={String(minutes)}
            options={AUTO_LOCK_CHOICES.map((m) => ({
              value: String(m),
              label: t('journal.lock.minutes', { count: m }),
            }))}
            onChange={(v) => useJournalLock.getState().setAutoLock(Number(v))}
            aria-label={t('journal.lock.autoLock')}
          />
        </label>
        <button
          type="button"
          className="btn small ghost"
          onClick={() => {
            menu.close();
            setChange(true);
          }}
        >
          <KeyRound size={14} aria-hidden /> {t('journal.lock.change')}
        </button>
        <button
          type="button"
          className="btn small ghost danger"
          onClick={() => {
            menu.close();
            void disable();
          }}
        >
          {t('journal.lock.disable')}
        </button>
      </Popover>
      <ChangePassphraseDialog open={change} onClose={() => setChange(false)} />
    </div>
  );
}

/** Ouvre le journal : phrase secrète, ou clé de secours (24 mots). */
export function JournalUnlockForm({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const id = useId();
  const [recovery, setRecovery] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const store = useJournalLock.getState();
      await (recovery ? store.unlockWithRecovery(value) : store.unlock(value));
      setValue('');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={`journal-unlock${compact ? ' compact' : ''}`} onSubmit={(e) => void submit(e)}>
      <p className="journal-unlock-title">
        <Lock size={15} aria-hidden /> {t('journal.lock.locked')}
      </p>
      <label htmlFor={id} className="sr-only">
        {recovery ? t('journal.lock.recoveryLabel') : t('journal.lock.passphrase')}
      </label>
      {recovery ? (
        <textarea
          id={id}
          className="input"
          rows={3}
          value={value}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('journal.lock.recoveryPlaceholder')}
          onChange={(e) => setValue(e.target.value)}
        />
      ) : (
        <input
          id={id}
          className="input"
          type="password"
          value={value}
          autoComplete="current-password"
          placeholder={t('journal.lock.passphrase')}
          onChange={(e) => setValue(e.target.value)}
        />
      )}
      {error && (
        <p className="journal-unlock-error" role="alert">
          {error}
        </p>
      )}
      <div className="journal-unlock-actions">
        <button type="submit" className="btn primary small" disabled={busy || !value.trim()}>
          <LockOpen size={14} aria-hidden />{' '}
          {busy ? t('journal.lock.opening') : t('journal.lock.open')}
        </button>
        <button
          type="button"
          className="btn small ghost"
          onClick={() => {
            setRecovery((r) => !r);
            setValue('');
            setError(null);
          }}
        >
          {recovery ? t('journal.lock.usePassphrase') : t('journal.lock.useRecovery')}
        </button>
      </div>
    </form>
  );
}

/**
 * Activer le verrouillage : la phrase (deux fois) et l'avertissement, puis la clé de secours,
 * montrée une seule fois. Fermer la fenêtre l'efface de l'état React.
 */
export function EnableJournalLockDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const [phrase, setPhrase] = useState('');
  const [again, setAgain] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [noted, setNoted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    // Rien ne reste en mémoire de l'interface : phrase et clé de secours sont oubliées.
    setPhrase('');
    setAgain('');
    setWords(null);
    setUnderstood(false);
    setNoted(false);
    setError(null);
    onClose();
  };
  const tooShort = phrase.length < PASSPHRASE_MIN;
  const mismatch = again.length > 0 && again !== phrase;
  const canCreate = !tooShort && phrase === again && understood && !busy;

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!canCreate) return;
    setBusy(true);
    setError(null);
    try {
      setWords(await useJournalLock.getState().enable(phrase, language));
      setPhrase('');
      setAgain('');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={words && !noted ? () => undefined : close}
      title={words ? t('journal.lock.recoveryTitle') : t('journal.lock.enableTitle')}
      className="journal-lock-dialog"
      closeLabel={t('common.close')}
      footer={
        words ? (
          <button type="button" className="btn primary" disabled={!noted} onClick={close}>
            {t('journal.lock.done')}
          </button>
        ) : (
          <>
            <button type="button" className="btn ghost" onClick={close}>
              {t('journal.lock.cancel')}
            </button>
            <button
              type="submit"
              form="journal-lock-create"
              className="btn primary"
              disabled={!canCreate}
            >
              <ShieldCheck size={15} aria-hidden />{' '}
              {busy ? t('journal.lock.creating') : t('journal.lock.create')}
            </button>
          </>
        )
      }
    >
      {words ? (
        <div className="modal-body journal-recovery">
          <p>{t('journal.lock.recoveryIntro')}</p>
          <ol className="journal-recovery-words" aria-label={t('journal.lock.recoveryLabel')}>
            {words.split(' ').map((word, i) => (
              <li key={i}>{word}</li>
            ))}
          </ol>
          <label className="journal-check">
            <input type="checkbox" checked={noted} onChange={(e) => setNoted(e.target.checked)} />
            {t('journal.lock.noted')}
          </label>
        </div>
      ) : (
        <form
          id="journal-lock-create"
          className="modal-body journal-lock-form"
          onSubmit={(e) => void create(e)}
        >
          <p>{t('journal.lock.enableIntro')}</p>
          <label className="journal-lock-field">
            <span>{t('journal.lock.passphrase')}</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              aria-describedby="journal-lock-hint"
            />
          </label>
          <p id="journal-lock-hint" className="journal-lock-hint">
            {t('journal.lock.minLength', { count: PASSPHRASE_MIN })}
          </p>
          <label className="journal-lock-field">
            <span>{t('journal.lock.again')}</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={again}
              aria-invalid={mismatch}
              onChange={(e) => setAgain(e.target.value)}
            />
          </label>
          {mismatch && <p className="journal-unlock-error">{t('journal.lock.mismatch')}</p>}
          <p className="journal-lock-warning">{t('journal.lock.warning')}</p>
          <label className="journal-check">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
            />
            {t('journal.lock.understood')}
          </label>
          {error && (
            <p className="journal-unlock-error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}

/** Nouvelle phrase secrète (le journal doit être ouvert). */
function ChangePassphraseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const [phrase, setPhrase] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => {
    setPhrase('');
    setAgain('');
    onClose();
  };
  const ok = phrase.length >= PASSPHRASE_MIN && phrase === again && !busy;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    try {
      await useJournalLock.getState().changePassphrase(phrase);
      toast(t('journal.lock.changed'), 'success');
      close();
    } catch (err) {
      toast(describeError(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={close}
      title={t('journal.lock.change')}
      className="journal-lock-dialog"
      closeLabel={t('common.close')}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={close}>
            {t('journal.lock.cancel')}
          </button>
          <button type="submit" form="journal-lock-change" className="btn primary" disabled={!ok}>
            {t('journal.lock.save')}
          </button>
        </>
      }
    >
      <form
        id="journal-lock-change"
        className="modal-body journal-lock-form"
        onSubmit={(e) => void save(e)}
      >
        <label className="journal-lock-field">
          <span>{t('journal.lock.newPassphrase')}</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
          />
        </label>
        <p className="journal-lock-hint">
          {t('journal.lock.minLength', { count: PASSPHRASE_MIN })}
        </p>
        <label className="journal-lock-field">
          <span>{t('journal.lock.again')}</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}
