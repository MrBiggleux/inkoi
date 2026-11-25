import { Check, Copy, ExternalLink, LogIn, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Select } from '@/bestiaire/Select';
import { describeError, useLocale, useT } from '@/i18n';
import {
  cancelGitHubLogin,
  GITHUB_COM,
  hostName,
  isDotcom,
  newTokenUrl,
  scopeStatus,
  startGitHubLogin,
  testGitHub,
  useGitHub,
  waitGitHubLogin,
  type AccountCheck,
  type DeviceLogin,
  type DeviceLoginResult,
  type GitHubAccount,
  type GitHubAuth,
} from '@/lib/github';
import { openExternal } from '@/lib/links';
import { toast } from '@/store/toasts';
import { GitHubOutbox } from './GitHubOutbox';
import { LocalNetworkOption } from './LocalNetworkOption';
import '@/features/jira/jira.css';
import './github.css';

type AuthType = GitHubAuth['type'];

interface Draft {
  id: string;
  name: string;
  host: string;
  authType: AuthType;
  token: string;
  /** Un jeton est déjà enregistré : le laisser vide le conserve. */
  hasToken: boolean;
  /** GitHub Enterprise Server du réseau local, déclaré par l'utilisateur. */
  localNetwork: boolean;
}

const emptyDraft = (): Draft => ({
  id: '',
  name: '',
  host: GITHUB_COM,
  authType: 'pat',
  token: '',
  hasToken: false,
  localNetwork: false,
});

const toDraft = (account: GitHubAccount): Draft => ({
  id: account.id,
  name: account.name,
  host: account.host,
  authType: account.auth.type,
  token: '',
  hasToken: account.auth.type !== 'none' && !!account.auth.hasToken,
  localNetwork: !!account.localNetwork,
});

function toAccount(draft: Draft, previous?: GitHubAccount): GitHubAccount {
  // Jeton vide : le cœur garde celui du trousseau (même type de connexion).
  const auth: GitHubAuth =
    draft.authType === 'pat'
      ? { type: 'pat', token: draft.token.trim() }
      : draft.authType === 'oauth'
        ? { type: 'oauth', token: '' }
        : { type: 'none' };
  return {
    ...previous,
    id: draft.id,
    name: draft.name.trim(),
    host: draft.host.trim() || GITHUB_COM,
    auth,
    localNetwork: draft.localNetwork,
  };
}

/** Résultat d'un test, gardé par compte jusqu'au prochain. */
type TestState =
  | { status: 'running' }
  | { status: 'ok'; check: AccountCheck }
  | { status: 'error'; message: string };

/**
 * Connexion par code (OAuth « device flow ») : Inkoi affiche un code, l'utilisateur l'entre sur
 * la page de GitHub, le cœur reçoit le jeton et enregistre le compte. Le jeton ne passe jamais
 * par l'interface.
 *
 * Astuce React : l'attente en cours est annulée au démontage par la fonction rendue par
 * `useEffect` (comme `ngOnDestroy`) ; une ref garde le flux courant sans redessiner.
 */
function DeviceLoginBox({
  host,
  name,
  localNetwork,
  accountId,
  hint,
  onDone,
}: {
  host: string;
  name?: string;
  localNetwork?: boolean;
  /** Compte à reconnecter ; sinon un nouveau compte. */
  accountId?: string;
  /** Aide affichée à côté du bouton, tant qu'aucun code n'est demandé. */
  hint?: string;
  onDone: (result: DeviceLoginResult) => void;
}) {
  const t = useT();
  const [login, setLogin] = useState<DeviceLogin | null>(null);
  const [starting, setStarting] = useState(false);
  const flow = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (flow.current) void cancelGitHubLogin(flow.current).catch(() => {});
    };
  }, []);

  const start = async () => {
    setStarting(true);
    try {
      const code = await startGitHubLogin({
        host,
        name: name?.trim() || undefined,
        localNetwork,
        ...(accountId && { accountId }),
      });
      flow.current = code.flowId;
      setLogin(code);
      const result = await waitGitHubLogin(code.flowId);
      flow.current = null;
      setLogin(null);
      onDone(result);
    } catch (e) {
      // Annulée par l'utilisateur : rien à signaler.
      if (flow.current) toast(describeError(e), 'error');
      flow.current = null;
      setLogin(null);
    } finally {
      setStarting(false);
    }
  };

  const cancel = () => {
    const id = flow.current;
    flow.current = null;
    setLogin(null);
    if (id) void cancelGitHubLogin(id).catch(() => {});
  };

  if (!login)
    return (
      <>
        <button
          type="button"
          className="btn small"
          disabled={starting}
          onClick={() => void start()}
        >
          <LogIn size={13} />{' '}
          {accountId ? t('github.settings.device.reconnect') : t('github.settings.device.start')}
        </button>
        {hint && <small className="faint">{hint}</small>}
      </>
    );
  return (
    <div className="github-device" role="group" aria-label={t('github.settings.device.code')}>
      <span className="faint">{t('github.settings.device.code')}</span>
      <output className="github-device-code" aria-live="polite">
        {login.userCode}
      </output>
      <div className="row">
        <button
          type="button"
          className="btn primary small"
          onClick={async () => {
            await navigator.clipboard.writeText(login.userCode).catch(() => {});
            await openExternal(login.verificationUri);
          }}
        >
          <Copy size={13} /> {t('github.settings.device.copyAndOpen')}
        </button>
        <button type="button" className="btn ghost small" onClick={cancel}>
          <X size={13} /> {t('connectors.cancel')}
        </button>
      </div>
      <small className="faint">
        {t('github.settings.device.waiting')}{' '}
        {t('github.settings.device.expires', {
          minutes: Math.max(1, Math.round(login.expiresIn / 60)),
        })}
      </small>
    </div>
  );
}

/** Formulaire d'un compte : serveur, connexion (code ou jeton personnel), nom affiché. */
function AccountForm({
  initial,
  deviceLogin,
  onSave,
  onConnected,
  onCancel,
}: {
  initial: Draft;
  deviceLogin: boolean;
  onSave: (draft: Draft) => Promise<void>;
  onConnected: (result: DeviceLoginResult) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const dotcom = isDotcom(draft.host);
  // La connexion par code ne se choisit pas : elle s'obtient par le bouton. Un compte déjà
  // connecté ainsi la garde.
  const choices: AuthType[] =
    initial.authType === 'oauth' ? ['oauth', 'pat', 'none'] : ['pat', 'none'];

  return (
    <form
      className="jira-form github-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave(draft).finally(() => setSaving(false));
      }}
    >
      <label className="field full">
        <span>{t('github.settings.server')}</span>
        <input
          className="input"
          autoFocus
          placeholder={GITHUB_COM}
          value={draft.host}
          onChange={(e) => set({ host: e.target.value })}
        />
        <small className="faint">{t('github.settings.serverHint')}</small>
      </label>
      {!dotcom && (
        <LocalNetworkOption
          on={draft.localNetwork}
          baseUrl={draft.host.includes('://') ? draft.host : `https://${draft.host}`}
          onChange={(localNetwork) => set({ localNetwork })}
        />
      )}
      {deviceLogin && !initial.id && (
        <div className="full github-device-start">
          <DeviceLoginBox
            host={draft.host}
            name={draft.name}
            localNetwork={draft.localNetwork}
            hint={t('github.settings.device.hint')}
            onDone={onConnected}
          />
          <span className="github-or">{t('github.settings.orToken')}</span>
        </div>
      )}
      <div className="field full">
        <span>{t('connectors.site.connection')}</span>
        <Select
          className="setting-select wide"
          aria-label={t('connectors.site.connection')}
          value={draft.authType}
          options={choices.map((value) => ({
            value,
            label: t(`github.settings.auth.${value}`),
            hint: t(`github.settings.authHint.${value}`),
          }))}
          onChange={(authType) => set({ authType })}
        />
      </div>
      {draft.authType === 'pat' && (
        <label className="field full">
          <span>{t('connectors.site.personalToken')}</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required={!draft.hasToken}
            placeholder={draft.hasToken ? t('connectors.site.tokenSaved') : 'ghp_… / github_pat_…'}
            value={draft.token}
            onChange={(e) => set({ token: e.target.value })}
          />
        </label>
      )}
      <p className="hint full">
        {draft.authType === 'none'
          ? t('github.settings.anonymousHint')
          : draft.authType === 'oauth'
            ? t('github.settings.oauthHint')
            : t('github.settings.tokenHint')}{' '}
        {draft.authType === 'pat' && (
          <button
            type="button"
            className="link-btn"
            onClick={() => void openExternal(newTokenUrl(draft.host))}
          >
            {t('github.settings.createToken')} <ExternalLink size={11} />
          </button>
        )}
      </p>
      <label className="field full">
        <span>{t('connectors.site.displayName')}</span>
        <input
          className="input"
          placeholder={t('github.settings.namePlaceholder')}
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <div className="row full">
        <button className="btn primary small" type="submit" disabled={saving}>
          <Check size={13} />{' '}
          {saving ? t('connectors.site.checking') : t('connectors.site.saveAndTest')}
        </button>
        <button className="btn ghost small" type="button" onClick={onCancel}>
          <X size={13} /> {t('connectors.cancel')}
        </button>
      </div>
    </form>
  );
}

/** Résultat du test d'un compte : identité, limite de débit, portées manquantes. */
function TestResult({ account, state }: { account: GitHubAccount; state: TestState }) {
  const t = useT();
  const locale = useLocale();
  if (state.status === 'running')
    return <span className="jira-test">{t('connectors.site.testing')}</span>;
  if (state.status === 'error') return <span className="jira-test ko">{state.message}</span>;
  const { check } = state;
  const scopes = scopeStatus(check, account);
  const number = new Intl.NumberFormat(locale);
  const who =
    scopes.kind === 'anonymous'
      ? t('github.settings.anonymous')
      : t('github.settings.connectedAs', { login: check.login });
  const rate = check.rateLimit
    ? ` · ${t('github.settings.rateLimit', {
        remaining: number.format(check.rateLimit.remaining),
        limit: number.format(check.rateLimit.limit),
      })}`
    : '';
  return (
    <>
      <span className="jira-test ok">
        {who} · {t(`github.settings.kinds.${check.tokenKind}`)}
        {rate}
      </span>
      {scopes.kind === 'missing' && (
        <span className="github-scopes warn" role="status">
          {t('github.settings.missingScopes', { scopes: scopes.scopes.join(', ') })}{' '}
          <button
            type="button"
            className="link-btn"
            onClick={() => void openExternal(newTokenUrl(account.host))}
          >
            {t('github.settings.newToken')} <ExternalLink size={11} />
          </button>
        </span>
      )}
      {scopes.kind === 'unknown' && (
        <span className="github-scopes" role="status">
          {t('github.settings.unknownScopes')}
        </span>
      )}
    </>
  );
}

/** Comptes GitHub du connecteur : ajout, connexion par code, test des droits, suppression. */
export function GitHubSettings() {
  const t = useT();
  const { accounts, deviceLogin, saveAccounts } = useGitHub();
  // `null` : aucun formulaire ; `""` : nouveau compte ; sinon l'identifiant du compte modifié.
  const [editing, setEditing] = useState<string | null>(accounts.length ? null : '');
  const [tests, setTests] = useState<Record<string, TestState>>({});

  const test = async (id: string) => {
    setTests((all) => ({ ...all, [id]: { status: 'running' } }));
    try {
      const check = await testGitHub(id);
      setTests((all) => ({ ...all, [id]: { status: 'ok', check } }));
    } catch (e) {
      setTests((all) => ({ ...all, [id]: { status: 'error', message: describeError(e) } }));
    }
  };

  const save = async (draft: Draft) => {
    const previous = accounts.find((a) => a.id === draft.id);
    const account = toAccount(draft, previous);
    const next = previous
      ? accounts.map((a) => (a.id === draft.id ? account : a))
      : [...accounts, account];
    try {
      await saveAccounts(next);
      setEditing(null);
      const saved = useGitHub.getState().accounts;
      const id = draft.id || saved[saved.length - 1]?.id;
      if (id) await test(id);
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  // Le cœur a enregistré le compte connecté par code : on le teste aussitôt.
  const connected = ({ account, check }: DeviceLoginResult) => {
    setEditing(null);
    toast(t('github.settings.device.done', { login: check.login }), 'success');
    setTests((all) => ({ ...all, [account.id]: { status: 'ok', check } }));
  };

  const remove = async (account: GitHubAccount) => {
    const ok = await askConfirm({
      title: t('github.settings.removeTitle', { name: account.name || hostName(account.host) }),
      message: t('github.settings.removeMessage'),
      confirmLabel: t('connectors.site.remove'),
      danger: true,
    });
    if (!ok) return;
    await saveAccounts(accounts.filter((a) => a.id !== account.id));
  };

  return (
    <div className="jira-settings github-settings">
      <div className="jira-sites">
        {accounts.map((account) =>
          editing === account.id ? (
            <AccountForm
              key={account.id}
              initial={toDraft(account)}
              deviceLogin={deviceLogin}
              onSave={save}
              onConnected={connected}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div key={account.id} className="jira-site-row github-account-row">
              <div className="grow">
                <strong>{account.name || hostName(account.host)}</strong>
                <small>
                  {hostName(account.host)}
                  {account.login ? ` · @${account.login}` : ''} ·{' '}
                  {t(`github.settings.auth.${account.auth.type}`)}
                </small>
                {tests[account.id] && <TestResult account={account} state={tests[account.id]} />}
              </div>
              {deviceLogin && account.auth.type === 'oauth' && (
                <DeviceLoginBox host={account.host} accountId={account.id} onDone={connected} />
              )}
              <button className="btn small" onClick={() => void test(account.id)}>
                <RefreshCw size={13} /> {t('connectors.site.test')}
              </button>
              <button
                className="icon-btn"
                title={t('connectors.site.edit')}
                aria-label={t('connectors.site.edit')}
                onClick={() => setEditing(account.id)}
              >
                <Pencil size={14} />
              </button>
              <button
                className="icon-btn"
                title={t('connectors.site.remove')}
                aria-label={t('connectors.site.remove')}
                onClick={() => void remove(account)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ),
        )}
      </div>
      {editing === '' ? (
        <AccountForm
          initial={emptyDraft()}
          deviceLogin={deviceLogin}
          onSave={save}
          onConnected={connected}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <button className="btn small github-add" onClick={() => setEditing('')}>
          <Plus size={13} /> {t('github.settings.addAccount')}
        </button>
      )}
      <GitHubOutbox />
    </div>
  );
}
