import { Check, Cloud, ExternalLink, Pencil, Plus, Server, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Select } from '@/bestiaire/Select';
import {
  suggestDeployment,
  testJira,
  useJira,
  type JiraAuth,
  type JiraDeployment,
  type JiraSite,
} from '@/lib/jira';
import { openExternal } from '@/lib/links';
import { toast } from '@/store/toasts';
import '@/features/jira/jira.css';
import { describeError, useT, type MessageKey } from '@/i18n';
import { askConfirm } from '@/bestiaire/confirm';
import { JiraWatchSettings } from '@/features/jira/JiraWatchSettings';
import { LocalNetworkOption } from './LocalNetworkOption';

const API_TOKENS_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens';

type AuthType = JiraAuth['type'];

/** Choix de connexion par hébergement ; libellés et aides sont des clés de traduction. */
const AUTH_CHOICES: Record<
  JiraDeployment,
  { value: AuthType; label: MessageKey; hint: MessageKey }[]
> = {
  cloud: [
    { value: 'basic', label: 'connectors.site.auth.basicCloud', hint: 'jira.settings.cloudHint' },
    { value: 'none', label: 'connectors.site.auth.public', hint: 'jira.settings.publicHint' },
  ],
  server: [
    { value: 'bearer', label: 'connectors.site.auth.bearer', hint: 'jira.settings.bearerHint' },
    {
      value: 'basic',
      label: 'connectors.site.auth.basicServer',
      hint: 'connectors.site.auth.basicServerHint',
    },
    { value: 'none', label: 'connectors.site.auth.public', hint: 'jira.settings.publicHint' },
  ],
};

interface Draft {
  id: string;
  name: string;
  baseUrl: string;
  deployment: JiraDeployment;
  authType: AuthType;
  username: string;
  token: string;
  /** Un jeton est déjà enregistré : le laisser vide le conserve. */
  hasToken: boolean;
  defaultProject: string;
  /** Data Center du réseau local, déclaré par l'utilisateur (auto-hébergé seulement). */
  localNetwork: boolean;
}

const emptyDraft = (): Draft => ({
  id: '',
  name: '',
  baseUrl: '',
  deployment: 'cloud',
  authType: 'basic',
  username: '',
  token: '',
  hasToken: false,
  defaultProject: '',
  localNetwork: false,
});

function toDraft(site: JiraSite): Draft {
  return {
    id: site.id,
    name: site.name,
    baseUrl: site.baseUrl,
    deployment: site.deployment,
    authType: site.auth.type,
    username: site.auth.type === 'basic' ? site.auth.username : '',
    token: '',
    hasToken: site.auth.type !== 'none' && !!site.auth.hasToken,
    defaultProject: site.defaultProject ?? '',
    localNetwork: !!site.localNetwork,
  };
}

function toSite(draft: Draft): JiraSite {
  const auth: JiraAuth =
    draft.authType === 'basic'
      ? { type: 'basic', username: draft.username.trim(), token: draft.token }
      : draft.authType === 'bearer'
        ? { type: 'bearer', token: draft.token }
        : { type: 'none' };
  return {
    id: draft.id,
    name: draft.name.trim(),
    baseUrl: draft.baseUrl.trim(),
    deployment: draft.deployment,
    auth,
    defaultProject: draft.defaultProject.trim() || null,
    // Cloud compris : un proxy d'entreprise (Zscaler…) peut faire résoudre l'adresse publique
    // en adresse privée ; c'est l'utilisateur qui le déclare.
    localNetwork: draft.localNetwork,
  };
}

/** Formulaire d'un site : adresse, type d'hébergement et identifiants adaptés. */
function SiteForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: Draft;
  onSave: (draft: Draft) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const choices = AUTH_CHOICES[draft.deployment].map((c) => ({
    value: c.value,
    label: t(c.label),
    hint: t(c.hint),
  }));
  const tokenPlaceholder = draft.hasToken ? t('connectors.site.tokenSaved') : '';
  const isCloud = draft.deployment === 'cloud';

  return (
    <form
      className="jira-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave(draft).finally(() => setSaving(false));
      }}
    >
      <label className="field full">
        <span>{t('connectors.site.address')}</span>
        <input
          className="input"
          autoFocus
          required
          placeholder={t('jira.settings.addressPlaceholder')}
          value={draft.baseUrl}
          onChange={(e) => {
            const baseUrl = e.target.value;
            const deployment = suggestDeployment(baseUrl);
            // L'hébergement se devine à l'adresse ; l'authentification suit si elle n'existe pas de l'autre côté.
            const authType = AUTH_CHOICES[deployment].some((c) => c.value === draft.authType)
              ? draft.authType
              : AUTH_CHOICES[deployment][0].value;
            set({ baseUrl, deployment, authType });
          }}
        />
      </label>
      <div className="field full">
        <span>{t('connectors.site.hosting')}</span>
        <Select
          className="setting-select wide"
          aria-label={t('connectors.site.hosting')}
          value={draft.deployment}
          options={[
            {
              value: 'cloud',
              label: t('jira.settings.cloud'),
              icon: <Cloud size={15} />,
              hint: t('connectors.site.cloudHint'),
            },
            {
              value: 'server',
              label: t('connectors.site.selfHosted'),
              icon: <Server size={15} />,
              hint: t('jira.settings.serverHint'),
            },
          ]}
          onChange={(deployment) =>
            set({ deployment, authType: AUTH_CHOICES[deployment][0].value })
          }
        />
      </div>
      <LocalNetworkOption
        on={draft.localNetwork}
        baseUrl={draft.baseUrl}
        onChange={(localNetwork) => set({ localNetwork })}
      />
      <div className="field full">
        <span>{t('connectors.site.connection')}</span>
        <Select
          className="setting-select wide"
          aria-label={t('connectors.site.connection')}
          value={draft.authType}
          options={choices}
          onChange={(authType) => set({ authType })}
        />
      </div>
      {draft.authType === 'basic' && (
        <label className="field">
          <span>{isCloud ? t('connectors.site.email') : t('connectors.site.username')}</span>
          <input
            className="input"
            required
            autoComplete="username"
            value={draft.username}
            onChange={(e) => set({ username: e.target.value })}
          />
        </label>
      )}
      {draft.authType !== 'none' && (
        <label className={`field${draft.authType === 'bearer' ? ' full' : ''}`}>
          <span>
            {draft.authType === 'bearer'
              ? t('connectors.site.personalToken')
              : isCloud
                ? t('connectors.site.apiToken')
                : t('connectors.site.password')}
          </span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            required={!draft.hasToken}
            placeholder={tokenPlaceholder}
            value={draft.token}
            onChange={(e) => set({ token: e.target.value })}
          />
        </label>
      )}
      <p className="hint full">
        {draft.authType === 'none'
          ? t('jira.settings.anonymousHint')
          : isCloud
            ? t('jira.settings.cloudTokenHint')
            : draft.authType === 'bearer'
              ? t('jira.settings.bearerTokenHint')
              : t('jira.settings.passwordHint')}{' '}
        {isCloud && draft.authType === 'basic' && (
          <button
            type="button"
            className="link-btn"
            onClick={() => void openExternal(API_TOKENS_URL)}
          >
            {t('connectors.site.createApiToken')} <ExternalLink size={11} />
          </button>
        )}
      </p>
      <label className="field">
        <span>{t('connectors.site.displayName')}</span>
        <input
          className="input"
          placeholder={t('jira.settings.namePlaceholder')}
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <label className="field">
        <span>{t('jira.settings.defaultProject')}</span>
        <input
          className="input"
          placeholder="PROJ"
          value={draft.defaultProject}
          onChange={(e) => set({ defaultProject: e.target.value })}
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

/** Sites Jira du connecteur : ajout, modification, test de connexion, suppression. */
export function JiraSettings() {
  const t = useT();
  const { sites, saveSites } = useJira();
  // `null` : aucun formulaire ; `""` : nouveau site ; sinon l'identifiant du site modifié.
  const [editing, setEditing] = useState<string | null>(sites.length ? null : '');
  const [tests, setTests] = useState<Record<string, { ok: boolean; message: string }>>({});

  const test = async (id: string) => {
    setTests((all) => ({ ...all, [id]: { ok: true, message: t('connectors.site.testing') } }));
    try {
      const result = await testJira(id);
      const who = result.user
        ? t('jira.settings.connectedAs', { user: result.user })
        : t('jira.settings.anonymous');
      setTests((all) => ({
        ...all,
        [id]: {
          ok: true,
          message: `${result.serverTitle ?? 'Jira'} ${result.version ?? ''} — ${who}`,
        },
      }));
    } catch (e) {
      setTests((all) => ({ ...all, [id]: { ok: false, message: describeError(e) } }));
    }
  };

  const save = async (draft: Draft) => {
    const site = toSite(draft);
    const next = draft.id ? sites.map((s) => (s.id === draft.id ? site : s)) : [...sites, site];
    try {
      await saveSites(next);
      setEditing(null);
      const saved = useJira.getState().sites;
      const id = draft.id || saved[saved.length - 1]?.id;
      if (id) await test(id);
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const remove = async (site: JiraSite) => {
    const ok = await askConfirm({
      title: t('connectors.site.removeTitle', { name: site.name }),
      message: t('jira.settings.removeMessage'),
      confirmLabel: t('connectors.site.remove'),
      danger: true,
    });
    if (!ok) return;
    await saveSites(sites.filter((s) => s.id !== site.id));
  };

  return (
    <div className="jira-settings">
      <div className="jira-sites">
        {sites.map((site) =>
          editing === site.id ? (
            <SiteForm
              key={site.id}
              initial={toDraft(site)}
              onSave={save}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div key={site.id} className="jira-site-row">
              <div className="grow">
                <strong>{site.name}</strong>
                <small>
                  {site.baseUrl} ·{' '}
                  {site.deployment === 'cloud'
                    ? t('connectors.site.cloud')
                    : t('connectors.site.selfHosted')}
                  {site.auth.type === 'none' ? ` · ${t('connectors.site.public')}` : ''}
                </small>
                {tests[site.id] && (
                  <span className={`jira-test ${tests[site.id].ok ? 'ok' : 'ko'}`}>
                    {tests[site.id].message}
                  </span>
                )}
              </div>
              <button className="btn small" onClick={() => void test(site.id)}>
                {t('connectors.site.test')}
              </button>
              <button
                className="icon-btn"
                title={t('connectors.site.edit')}
                onClick={() => setEditing(site.id)}
              >
                <Pencil size={14} />
              </button>
              <button
                className="icon-btn"
                title={t('connectors.site.remove')}
                onClick={() => void remove(site)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ),
        )}
      </div>
      {editing === '' ? (
        <SiteForm initial={emptyDraft()} onSave={save} onCancel={() => setEditing(null)} />
      ) : (
        <button className="btn small" style={{ marginTop: 10 }} onClick={() => setEditing('')}>
          <Plus size={13} /> {t('jira.settings.addSite')}
        </button>
      )}
      {sites.length > 0 && <JiraWatchSettings />}
    </div>
  );
}
