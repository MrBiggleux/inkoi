import {
  Check,
  Cloud,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  Server,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Select } from '@/bestiaire/Select';
import { Switch } from '@/components/ui';
import { describeError, useT, type MessageKey } from '@/i18n';
import {
  hostOf,
  testConfluence,
  useConfluence,
  type ConfluenceAuth,
  type ConfluenceDeployment,
  type ConfluenceSite,
} from '@/lib/confluence';
import { ConfluenceWatchSettings } from '@/features/confluence/ConfluenceWatchSettings';
import { suggestDeployment, useJira, type JiraSite } from '@/lib/jira';
import { LocalNetworkOption } from './LocalNetworkOption';
import { openExternal } from '@/lib/links';
import { toast } from '@/store/toasts';
import '@/features/jira/jira.css';
import '@/features/confluence/confluence.css';

const API_TOKENS_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens';

type AuthType = ConfluenceAuth['type'];

/** Choix de connexion par hébergement ; libellés et aides sont des clés de traduction. */
const AUTH_CHOICES: Record<
  ConfluenceDeployment,
  { value: AuthType; label: MessageKey; hint: MessageKey }[]
> = {
  cloud: [
    {
      value: 'basic',
      label: 'connectors.site.auth.basicCloud',
      hint: 'confluence.settings.cloudHint',
    },
    {
      value: 'none',
      label: 'connectors.site.auth.public',
      hint: 'confluence.settings.publicHint',
    },
  ],
  server: [
    {
      value: 'bearer',
      label: 'connectors.site.auth.bearer',
      hint: 'confluence.settings.bearerHint',
    },
    {
      value: 'basic',
      label: 'connectors.site.auth.basicServer',
      hint: 'connectors.site.auth.basicServerHint',
    },
    {
      value: 'none',
      label: 'connectors.site.auth.public',
      hint: 'confluence.settings.publicHint',
    },
  ],
};

interface Draft {
  id: string;
  name: string;
  baseUrl: string;
  deployment: ConfluenceDeployment;
  authType: AuthType;
  username: string;
  token: string;
  /** Un jeton est déjà enregistré : le laisser vide le conserve. */
  hasToken: boolean;
  /**
   * Reprendre le jeton d'un site Jira de même adresse, s'il y en a un (le cœur le lit au
   * trousseau) : oui par défaut.
   */
  borrow: boolean;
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
  borrow: true,
  localNetwork: false,
});

function toDraft(site: ConfluenceSite): Draft {
  return {
    id: site.id,
    name: site.name,
    baseUrl: site.baseUrl,
    deployment: site.deployment,
    authType: site.auth.type,
    username: site.auth.type === 'basic' ? site.auth.username : '',
    token: '',
    hasToken: site.auth.type !== 'none' && !!site.auth.hasToken,
    borrow: true,
    localNetwork: !!site.localNetwork,
  };
}

/** Brouillon repris d'un site Jira : même adresse, même compte, jeton repris par le cœur. */
function fromJira(site: JiraSite): Draft {
  return {
    ...emptyDraft(),
    name: site.name,
    baseUrl: site.baseUrl,
    deployment: site.deployment,
    authType: site.auth.type,
    username: site.auth.type === 'basic' ? site.auth.username : '',
    localNetwork: !!site.localNetwork,
  };
}

function toSite(draft: Draft, tokenFrom: string | null): ConfluenceSite {
  const auth: ConfluenceAuth =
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
    // Cloud compris : un proxy d'entreprise (Zscaler…) peut faire résoudre l'adresse publique
    // en adresse privée ; c'est l'utilisateur qui le déclare.
    localNetwork: draft.localNetwork,
    ...(tokenFrom ? { tokenFrom } : {}),
  };
}

/** Site Jira de même hôte, avec un jeton enregistré du même type : son jeton peut être repris. */
function jiraTwin(draft: Draft, jiraSites: JiraSite[]): JiraSite | null {
  const host = hostOf(draft.baseUrl);
  if (!host || draft.authType === 'none') return null;
  return (
    jiraSites.find(
      (s) =>
        hostOf(s.baseUrl) === host &&
        s.auth.type !== 'none' &&
        s.auth.type === draft.authType &&
        !!s.auth.hasToken,
    ) ?? null
  );
}

/** Formulaire d'un site : adresse, type d'hébergement et identifiants adaptés. */
function SiteForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: Draft;
  onSave: (draft: Draft, tokenFrom: string | null) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const jiraSites = useJira((s) => s.sites);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const choices = AUTH_CHOICES[draft.deployment].map((c) => ({
    value: c.value,
    label: t(c.label),
    hint: t(c.hint),
  }));
  const isCloud = draft.deployment === 'cloud';
  const twin = jiraTwin(draft, jiraSites);
  const borrowing = !!twin && draft.borrow && !draft.token && !draft.hasToken;

  return (
    <form
      className="jira-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave(draft, borrowing ? twin.id : null).finally(() => setSaving(false));
      }}
    >
      <label className="field full">
        <span>{t('connectors.site.address')}</span>
        <input
          className="input"
          autoFocus
          required
          placeholder={t('confluence.settings.addressPlaceholder')}
          value={draft.baseUrl}
          onChange={(e) => {
            const baseUrl = e.target.value;
            const deployment = suggestDeployment(baseUrl);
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
              label: t('confluence.settings.cloud'),
              icon: <Cloud size={15} />,
              hint: t('connectors.site.cloudHint'),
            },
            {
              value: 'server',
              label: t('connectors.site.selfHosted'),
              icon: <Server size={15} />,
              hint: t('confluence.settings.serverHint'),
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
            required={!draft.hasToken && !borrowing}
            placeholder={
              borrowing
                ? t('confluence.settings.borrowedFrom', { name: twin.name })
                : draft.hasToken
                  ? t('connectors.site.tokenSaved')
                  : ''
            }
            value={draft.token}
            onChange={(e) => set({ token: e.target.value })}
          />
        </label>
      )}
      {twin && !draft.hasToken && (
        <div className="full confluence-borrow">
          <Switch
            on={draft.borrow}
            label={t('confluence.settings.borrow')}
            onChange={(borrow) => set({ borrow, token: '' })}
          />
          <span>{t('confluence.settings.borrowHint', { name: twin.name })}</span>
        </div>
      )}
      <p className="hint full">
        {draft.authType === 'none'
          ? t('confluence.settings.anonymousHint')
          : isCloud
            ? t('confluence.settings.cloudTokenHint')
            : draft.authType === 'bearer'
              ? t('confluence.settings.bearerTokenHint')
              : t('confluence.settings.passwordHint')}{' '}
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
      <label className="field full">
        <span>{t('connectors.site.displayName')}</span>
        <input
          className="input"
          placeholder={t('confluence.settings.namePlaceholder')}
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

/**
 * Sites Confluence du connecteur : ajout (ou reprise d'un site Jira Cloud de même adresse),
 * modification, test de connexion, suppression.
 */
export function ConfluenceSettings() {
  const t = useT();
  const { sites, saveSites } = useConfluence();
  const jiraSites = useJira((s) => s.sites);
  // `null` : aucun formulaire ; `""` : nouveau site ; sinon l'identifiant du site modifié.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [tests, setTests] = useState<Record<string, { ok: boolean; message: string }>>({});

  // Sites Jira Cloud pas encore repris : Confluence y vit à la même adresse.
  const hosts = new Set(sites.map((s) => hostOf(s.baseUrl)));
  const suggestions = jiraSites.filter(
    (s) => s.deployment === 'cloud' && !hosts.has(hostOf(s.baseUrl)),
  );

  const test = async (id: string) => {
    setTests((all) => ({ ...all, [id]: { ok: true, message: t('connectors.site.testing') } }));
    try {
      const { user } = await testConfluence(id);
      setTests((all) => ({
        ...all,
        [id]: {
          ok: true,
          message: user
            ? t('confluence.settings.connectedAs', { user })
            : t('confluence.settings.anonymous'),
        },
      }));
    } catch (e) {
      setTests((all) => ({ ...all, [id]: { ok: false, message: describeError(e) } }));
    }
  };

  const save = async (next: Draft, tokenFrom: string | null) => {
    const site = toSite(next, tokenFrom);
    const all = next.id ? sites.map((s) => (s.id === next.id ? site : s)) : [...sites, site];
    try {
      await saveSites(all);
      setEditing(null);
      const saved = useConfluence.getState().sites;
      const id = next.id || saved[saved.length - 1]?.id;
      if (id) await test(id);
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const remove = async (site: ConfluenceSite) => {
    const ok = await askConfirm({
      title: t('connectors.site.removeTitle', { name: site.name }),
      message: t('confluence.settings.removeMessage'),
      confirmLabel: t('connectors.site.remove'),
      danger: true,
    });
    if (!ok) return;
    await saveSites(sites.filter((s) => s.id !== site.id));
  };

  const startNew = (initial: Draft) => {
    setDraft(initial);
    setEditing('');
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
        <SiteForm initial={draft} onSave={save} onCancel={() => setEditing(null)} />
      ) : (
        <div className="row confluence-add">
          <button className="btn small" onClick={() => startNew(emptyDraft())}>
            <Plus size={13} /> {t('confluence.settings.addSite')}
          </button>
          {suggestions.map((site) => (
            <button
              key={site.id}
              className="btn small ghost"
              title={t('confluence.settings.fromJiraTitle', { url: site.baseUrl })}
              onClick={() => startNew(fromJira(site))}
            >
              <Download size={13} /> {t('confluence.settings.fromJira', { name: site.name })}
            </button>
          ))}
        </div>
      )}
      {sites.length > 0 && <ConfluenceWatchSettings />}
    </div>
  );
}
