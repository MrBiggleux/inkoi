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
import { describeError } from '@/i18n';
import { askConfirm } from '@/bestiaire/confirm';
import { JiraWatchSettings } from '@/features/jira/JiraWatchSettings';
import { LocalNetworkOption } from './LocalNetworkOption';

const API_TOKENS_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens';

type AuthType = JiraAuth['type'];

const AUTH_CHOICES: Record<JiraDeployment, { value: AuthType; label: string; hint: string }[]> = {
  cloud: [
    { value: 'basic', label: "E-mail + jeton d'API", hint: 'Recommandé pour Jira Cloud' },
    { value: 'none', label: 'Site public', hint: 'Lecture des tickets publics seulement' },
  ],
  server: [
    { value: 'bearer', label: 'Jeton personnel', hint: 'Recommandé (Jira 8.14 et suivants)' },
    { value: 'basic', label: 'Identifiant + mot de passe', hint: 'Si les jetons sont désactivés' },
    { value: 'none', label: 'Site public', hint: 'Lecture des tickets publics seulement' },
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
    localNetwork: draft.deployment === 'server' && draft.localNetwork,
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
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const choices = AUTH_CHOICES[draft.deployment];
  const tokenPlaceholder = draft.hasToken ? 'Enregistré — laisser vide pour le garder' : '';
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
        <span>Adresse du site</span>
        <input
          className="input"
          autoFocus
          required
          placeholder="https://equipe.atlassian.net ou https://jira.entreprise.fr"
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
        <span>Hébergement</span>
        <Select
          className="setting-select wide"
          aria-label="Hébergement"
          value={draft.deployment}
          options={[
            {
              value: 'cloud',
              label: 'Jira Cloud',
              icon: <Cloud size={15} />,
              hint: 'Site en …atlassian.net',
            },
            {
              value: 'server',
              label: 'Auto-hébergé',
              icon: <Server size={15} />,
              hint: 'Jira Server ou Data Center de votre entreprise',
            },
          ]}
          onChange={(deployment) =>
            set({ deployment, authType: AUTH_CHOICES[deployment][0].value })
          }
        />
      </div>
      {draft.deployment === 'server' && (
        <LocalNetworkOption
          on={draft.localNetwork}
          baseUrl={draft.baseUrl}
          onChange={(localNetwork) => set({ localNetwork })}
        />
      )}
      <div className="field full">
        <span>Connexion</span>
        <Select
          className="setting-select wide"
          aria-label="Connexion"
          value={draft.authType}
          options={choices}
          onChange={(authType) => set({ authType })}
        />
      </div>
      {draft.authType === 'basic' && (
        <label className="field">
          <span>{isCloud ? 'Adresse e-mail Atlassian' : 'Identifiant'}</span>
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
              ? "Jeton d'accès personnel"
              : isCloud
                ? "Jeton d'API"
                : 'Mot de passe'}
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
          ? 'Lecture anonyme : seuls les projets publics sont visibles.'
          : isCloud
            ? "Le jeton d'API remplace votre mot de passe ; vous pouvez le révoquer à tout moment."
            : draft.authType === 'bearer'
              ? "Dans Jira : avatar → Profil → Jetons d'accès personnels (Jira 8.14 ou plus récent)."
              : "Préférez un jeton d'accès personnel si votre version de Jira le permet."}{' '}
        {isCloud && draft.authType === 'basic' && (
          <button
            type="button"
            className="link-btn"
            onClick={() => void openExternal(API_TOKENS_URL)}
          >
            Créer un jeton d'API <ExternalLink size={11} />
          </button>
        )}
      </p>
      <label className="field">
        <span>Nom affiché (facultatif)</span>
        <input
          className="input"
          placeholder="Jira de l'équipe"
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <label className="field">
        <span>Projet par défaut (facultatif)</span>
        <input
          className="input"
          placeholder="PROJ"
          value={draft.defaultProject}
          onChange={(e) => set({ defaultProject: e.target.value })}
        />
      </label>
      <div className="row full">
        <button className="btn primary small" type="submit" disabled={saving}>
          <Check size={13} /> {saving ? 'Vérification…' : 'Enregistrer et tester'}
        </button>
        <button className="btn ghost small" type="button" onClick={onCancel}>
          <X size={13} /> Annuler
        </button>
      </div>
    </form>
  );
}

/** Sites Jira du connecteur : ajout, modification, test de connexion, suppression. */
export function JiraSettings() {
  const { sites, saveSites } = useJira();
  // `null` : aucun formulaire ; `""` : nouveau site ; sinon l'identifiant du site modifié.
  const [editing, setEditing] = useState<string | null>(sites.length ? null : '');
  const [tests, setTests] = useState<Record<string, { ok: boolean; message: string }>>({});

  const test = async (id: string) => {
    setTests((t) => ({ ...t, [id]: { ok: true, message: 'Test en cours…' } }));
    try {
      const result = await testJira(id);
      const who = result.user ? `connecté en tant que ${result.user}` : 'lecture anonyme';
      setTests((t) => ({
        ...t,
        [id]: {
          ok: true,
          message: `${result.serverTitle ?? 'Jira'} ${result.version ?? ''} — ${who}`,
        },
      }));
    } catch (e) {
      setTests((t) => ({ ...t, [id]: { ok: false, message: describeError(e) } }));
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
      title: `Retirer le site ${site.name} ?`,
      message: 'Les tickets déjà insérés restent affichés.',
      confirmLabel: 'Retirer',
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
                  {site.baseUrl} · {site.deployment === 'cloud' ? 'Cloud' : 'Auto-hébergé'}
                  {site.auth.type === 'none' ? ' · public' : ''}
                </small>
                {tests[site.id] && (
                  <span className={`jira-test ${tests[site.id].ok ? 'ok' : 'ko'}`}>
                    {tests[site.id].message}
                  </span>
                )}
              </div>
              <button className="btn small" onClick={() => void test(site.id)}>
                Tester
              </button>
              <button className="icon-btn" title="Modifier" onClick={() => setEditing(site.id)}>
                <Pencil size={14} />
              </button>
              <button className="icon-btn" title="Retirer" onClick={() => void remove(site)}>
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
          <Plus size={13} /> Ajouter un site Jira
        </button>
      )}
      {sites.length > 0 && <JiraWatchSettings />}
    </div>
  );
}
