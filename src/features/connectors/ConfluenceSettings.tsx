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
import { describeError } from '@/i18n';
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

const AUTH_CHOICES: Record<
  ConfluenceDeployment,
  { value: AuthType; label: string; hint: string }[]
> = {
  cloud: [
    { value: 'basic', label: "E-mail + jeton d'API", hint: 'Le même jeton que pour Jira Cloud' },
    { value: 'none', label: 'Site public', hint: 'Lecture des espaces publics seulement' },
  ],
  server: [
    { value: 'bearer', label: 'Jeton personnel', hint: 'Recommandé (Confluence 7.9 et suivants)' },
    { value: 'basic', label: 'Identifiant + mot de passe', hint: 'Si les jetons sont désactivés' },
    { value: 'none', label: 'Site public', hint: 'Lecture des espaces publics seulement' },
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
    localNetwork: draft.deployment === 'server' && draft.localNetwork,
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
  const jiraSites = useJira((s) => s.sites);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const choices = AUTH_CHOICES[draft.deployment];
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
        <span>Adresse du site</span>
        <input
          className="input"
          autoFocus
          required
          placeholder="https://equipe.atlassian.net ou https://wiki.entreprise.fr"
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
        <span>Hébergement</span>
        <Select
          className="setting-select wide"
          aria-label="Hébergement"
          value={draft.deployment}
          options={[
            {
              value: 'cloud',
              label: 'Confluence Cloud',
              icon: <Cloud size={15} />,
              hint: 'Site en …atlassian.net',
            },
            {
              value: 'server',
              label: 'Auto-hébergé',
              icon: <Server size={15} />,
              hint: 'Confluence Server ou Data Center de votre entreprise',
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
            required={!draft.hasToken && !borrowing}
            placeholder={
              borrowing
                ? `Repris du site Jira « ${twin.name} »`
                : draft.hasToken
                  ? 'Enregistré — laisser vide pour le garder'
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
            label="Reprendre le jeton du site Jira"
            onChange={(borrow) => set({ borrow, token: '' })}
          />
          <span>
            Reprendre le jeton du site Jira « {twin.name} » : même adresse, même compte Atlassian.
            Il passe d’un trousseau à l’autre sans être affiché.
          </span>
        </div>
      )}
      <p className="hint full">
        {draft.authType === 'none'
          ? 'Lecture anonyme : seuls les espaces publics sont visibles, sans favoris ni pages suivies.'
          : isCloud
            ? "Le jeton d'API d'Atlassian sert à la fois pour Jira et Confluence ; il reste dans le trousseau du système."
            : draft.authType === 'bearer'
              ? "Dans Confluence : avatar → Paramètres → Jetons d'accès personnels."
              : "Préférez un jeton d'accès personnel si votre version de Confluence le permet."}{' '}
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
      <label className="field full">
        <span>Nom affiché (facultatif)</span>
        <input
          className="input"
          placeholder="Wiki de l'équipe"
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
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

/**
 * Sites Confluence du connecteur : ajout (ou reprise d'un site Jira Cloud de même adresse),
 * modification, test de connexion, suppression.
 */
export function ConfluenceSettings() {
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
    setTests((t) => ({ ...t, [id]: { ok: true, message: 'Test en cours…' } }));
    try {
      const { user } = await testConfluence(id);
      setTests((t) => ({
        ...t,
        [id]: { ok: true, message: user ? `Connecté en tant que ${user}` : 'Lecture anonyme' },
      }));
    } catch (e) {
      setTests((t) => ({ ...t, [id]: { ok: false, message: describeError(e) } }));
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
      title: `Retirer le site ${site.name} ?`,
      message: 'Les pages déjà insérées restent affichées.',
      confirmLabel: 'Retirer',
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
        <SiteForm initial={draft} onSave={save} onCancel={() => setEditing(null)} />
      ) : (
        <div className="row confluence-add">
          <button className="btn small" onClick={() => startNew(emptyDraft())}>
            <Plus size={13} /> Ajouter un site Confluence
          </button>
          {suggestions.map((site) => (
            <button
              key={site.id}
              className="btn small ghost"
              title={`Même adresse que le site Jira : ${site.baseUrl}`}
              onClick={() => startNew(fromJira(site))}
            >
              <Download size={13} /> Reprendre « {site.name} » de Jira
            </button>
          ))}
        </div>
      )}
      {sites.length > 0 && <ConfluenceWatchSettings />}
    </div>
  );
}
