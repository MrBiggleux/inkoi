import { Check, ExternalLink, LogIn, PowerOff, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Combobox, Select } from '@/bestiaire/Select';
import {
  AI_PROVIDERS,
  AI_PROVIDER_KEY,
  COMPATIBLE_EXAMPLES,
  COPILOT_AUTO,
  COPILOT_INSTALL_URL,
  DEFAULT_LOCAL_URL,
  DEFAULT_MODELS,
  KEYED_PROVIDERS,
  LOCAL_SERVERS,
  formatPrice,
  localServerOf,
  providerInfo,
  providerName,
  tierName,
  type AiConfig,
  type AiService,
  type CopilotStatus,
} from '@/lib/ai';
import { describeError, useLocale, useT, type Translate } from '@/i18n';
import { backend } from '@/lib/backend';
import { isTauri } from '@/lib/platform';
import { useAi } from '@/store/ai';
import { AiProviderMark } from './AiProviderMark';

type Choice = AiService | 'off';

const HINTS: Record<AiService, string> = {
  anthropic: "Clé d'API Anthropic",
  openai: "Clé d'API OpenAI",
  gemini: "Clé d'API Google AI Studio",
  copilot: 'Par GitHub Copilot CLI, avec votre abonnement',
  local: 'LM Studio, Ollama, Jan… rien ne quitte la machine',
  compatible: 'Mistral, OpenRouter, Azure OpenAI… avec votre clé',
};

/** Fournisseurs avec leur logo officiel (`AiProviderMark`), dans l'ordre du catalogue du kit. */
const providerChoices = (
  t: Translate,
): { value: Choice; label: string; icon: ReactNode; hint: string }[] => [
  { value: 'off', label: 'Désactivée', icon: <PowerOff size={15} />, hint: "Aucune fonction d'IA" },
  ...AI_PROVIDERS.map((provider) => ({
    value: provider,
    label: providerName(provider, t),
    icon: <AiProviderMark provider={provider} />,
    hint: HINTS[provider],
  })),
];

const isKeyed = (provider: AiService) => KEYED_PROVIDERS.some((p) => p === provider);

/** Réglage initial quand on choisit un fournisseur. */
function configFor(provider: AiService): AiConfig {
  return {
    provider,
    model: DEFAULT_MODELS[provider] || null,
    endpoint: provider === 'local' ? DEFAULT_LOCAL_URL : null,
  };
}

type Check =
  { state: 'running' } | { state: 'ok'; message: string } | { state: 'error'; message: string };

/**
 * Réglages de l'IA, désactivée par défaut. Six fournisseurs, comme Gitsune : la clé de chacun
 * va au trousseau du système (jamais dans les notes) et n'est plus affichée une fois enregistrée.
 */
export function AiSettings() {
  const t = useT();
  const locale = useLocale();
  // `undefined` : en cours de chargement ; `null` : IA désactivée.
  const [config, setConfig] = useState<AiConfig | null | undefined>(undefined);
  const [keyDraft, setKeyDraft] = useState('');
  const [check, setCheck] = useState<Check | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [copilot, setCopilot] = useState<CopilotStatus | null>(null);
  // Connexion de Copilot CLI : code à saisir sur GitHub, pendant l'attente.
  const [login, setLogin] = useState<{ code?: string; url?: string } | null>(null);

  // Le menu IA des pages suit ce réglage (`useAi`) : relu après chaque changement.
  const reload = () =>
    backend.getSetting<AiConfig>(AI_PROVIDER_KEY).then((c) => {
      setConfig(c ?? null);
      void useAi.getState().load();
    });
  useEffect(() => {
    void reload();
  }, []);

  const provider = config?.provider;
  useEffect(() => {
    if (provider === 'copilot') void backend.aiCopilotStatus().then(setCopilot);
  }, [provider]);

  const save = async (next: AiConfig | null) => {
    setConfig(next);
    try {
      await backend.setSetting(AI_PROVIDER_KEY, next);
      void useAi.getState().load();
    } catch (error) {
      setCheck({ state: 'error', message: describeError(error) });
    }
  };

  const choose = (choice: Choice) => {
    setKeyDraft('');
    setCheck(null);
    setModels([]);
    void save(choice === 'off' ? null : configFor(choice));
  };

  const saveKey = async (apiKey: string) => {
    if (!config) return;
    setCheck(null);
    try {
      await backend.setSetting(AI_PROVIDER_KEY, { ...config, apiKey });
      setKeyDraft('');
      await reload();
    } catch (error) {
      setCheck({ state: 'error', message: describeError(error) });
    }
  };

  /**
   * Connexion de Copilot CLI par code d'appareil : la CLI donne un code, l'utilisateur le saisit
   * sur GitHub ; Notylus ne voit jamais le jeton.
   */
  const connectCopilot = async () => {
    setCheck(null);
    setLogin({});
    try {
      await backend.aiCopilotLogin((device) => setLogin(device));
      setCopilot(await backend.aiCopilotStatus());
      setCheck({ state: 'ok', message: 'GitHub Copilot est connecté' });
    } catch (error) {
      setCheck({ state: 'error', message: describeError(error) });
    } finally {
      setLogin(null);
    }
  };

  /** Vérifie la clé (fournisseurs à clé) ou liste les modèles du serveur (local, compatible). */
  const verify = async () => {
    if (!config) return;
    setCheck({ state: 'running' });
    try {
      if (config.provider === 'local' || config.provider === 'compatible') {
        const found = await backend.aiLocalModels(
          config.endpoint ?? '',
          config.provider,
          keyDraft || undefined,
        );
        setModels(found);
        setCheck({
          state: 'ok',
          message: found.length
            ? `Serveur joignable : ${found.length} modèle${found.length > 1 ? 's' : ''}`
            : 'Serveur joignable, mais aucun modèle chargé',
        });
      } else if (config.provider === 'copilot') {
        const status = await backend.aiCopilotStatus();
        setCopilot(status);
        setCheck(
          status.installed
            ? { state: 'ok', message: 'GitHub Copilot CLI est prête' }
            : { state: 'error', message: 'GitHub Copilot CLI est introuvable' },
        );
      } else {
        await backend.aiCheck(config.provider, keyDraft || undefined);
        setCheck({ state: 'ok', message: 'Clé acceptée' });
      }
    } catch (error) {
      setCheck({ state: 'error', message: describeError(error) });
    }
  };

  if (config === undefined) return null;
  const hasKey = config?.hasKey ?? !!config?.apiKey;
  // Fournisseur à clé : modèles proposés, page des clés et début des clés (catalogue du kit).
  const keyed = config && isKeyed(config.provider) ? providerInfo(config.provider) : null;
  const needsKey = keyed || config?.provider === 'compatible';

  return (
    <div className="section ai-settings">
      <h3>Intelligence artificielle</h3>
      <p className="hint">
        Désactivée par défaut. Seul le texte que vous choisissez est envoyé, au fournisseur choisi
        ici, avec votre clé ou votre abonnement ; un modèle local garde tout sur la machine.
        {isTauri
          ? ' Les clés sont rangées dans le trousseau du système, jamais dans vos notes, et ne sont plus affichées une fois enregistrées.'
          : " Version de démonstration : l'IA est simulée, aucune clé n'est enregistrée ni envoyée."}
      </p>

      <label className="field">
        <span>Fournisseur</span>
        <Select
          className="setting-select wide"
          aria-label="Fournisseur d'IA"
          value={config?.provider ?? 'off'}
          options={providerChoices(t)}
          onChange={choose}
        />
      </label>

      {keyed && config && (
        <label className="field">
          <span>Modèle</span>
          <Select
            className="setting-select wide"
            aria-label="Modèle"
            value={config.model || keyed.models[0].id}
            options={keyed.models.map((m) => ({
              value: m.id,
              label: m.name,
              hint: `${tierName(m.tier, t)} · ${formatPrice(m, locale)}`,
            }))}
            onChange={(model) => void save({ ...config, model })}
          />
        </label>
      )}

      {config?.provider === 'copilot' && (
        <>
          <p className="muted">
            {copilot === null
              ? 'Recherche de GitHub Copilot CLI…'
              : copilot.installed
                ? `GitHub Copilot CLI ${copilot.version ?? ''} trouvée${
                    copilot.auth
                      ? `, connectée${copilot.auth.login ? ` (${copilot.auth.login})` : ''}`
                      : ', pas encore connectée à votre compte GitHub'
                  }.`
                : 'GitHub Copilot CLI est introuvable sur cet ordinateur.'}
          </p>
          {copilot && !copilot.installed && (
            <button className="btn small" onClick={() => void backend.openUrl(COPILOT_INSTALL_URL)}>
              <ExternalLink size={13} /> Installer GitHub Copilot CLI
            </button>
          )}
          {copilot?.installed && !copilot.auth && !login && (
            <button className="btn small primary" onClick={() => void connectCopilot()}>
              <LogIn size={13} /> Connecter GitHub Copilot
            </button>
          )}
          {login && (
            <div className="copilot-login" role="status">
              {login.code ? (
                <>
                  <span>
                    Saisissez ce code sur GitHub :{' '}
                    <strong className="copilot-code">{login.code}</strong>
                  </span>
                  <div className="row">
                    <button
                      className="btn small primary"
                      onClick={() =>
                        void backend.openUrl(login.url ?? 'https://github.com/login/device')
                      }
                    >
                      <ExternalLink size={13} /> Ouvrir la page de GitHub
                    </button>
                    <button
                      className="btn small ghost"
                      onClick={() => void backend.aiCopilotLoginCancel()}
                    >
                      Annuler
                    </button>
                  </div>
                </>
              ) : (
                <span className="faint">Demande du code à GitHub Copilot CLI…</span>
              )}
            </div>
          )}
          <label className="field">
            <span>Modèle</span>
            <input
              className="input"
              value={config.model ?? ''}
              placeholder={COPILOT_AUTO}
              onChange={(e) => void save({ ...config, model: e.target.value })}
            />
          </label>
        </>
      )}

      {config?.provider === 'local' && (
        <label className="field">
          <span>Serveur</span>
          <Select
            className="setting-select wide"
            aria-label="Serveur local"
            value={localServerOf(config.endpoint ?? '')?.id ?? 'other'}
            options={[
              ...LOCAL_SERVERS.map((s) => ({ value: s.id as string, label: s.name, hint: s.url })),
              {
                value: 'other',
                label: 'Autre adresse',
                hint: 'llama.cpp sur un autre port, machine du réseau…',
              },
            ]}
            onChange={(id) => {
              const server = LOCAL_SERVERS.find((s) => s.id === id);
              setModels([]);
              void save({ ...config, endpoint: server ? server.url : (config.endpoint ?? '') });
            }}
          />
        </label>
      )}

      {(config?.provider === 'local' || config?.provider === 'compatible') && (
        <>
          <label className="field">
            <span>Adresse de l'API</span>
            {config.provider === 'compatible' ? (
              <Combobox
                className="input"
                value={config.endpoint ?? ''}
                suggestions={COMPATIBLE_EXAMPLES}
                placeholder="https://…/v1"
                onChange={(endpoint) => void save({ ...config, endpoint })}
              />
            ) : (
              <input
                className="input"
                value={config.endpoint ?? ''}
                placeholder={DEFAULT_LOCAL_URL}
                onChange={(e) => void save({ ...config, endpoint: e.target.value })}
              />
            )}
          </label>
          <label className="field">
            <span>Modèle</span>
            <Combobox
              className="input"
              value={config.model ?? ''}
              suggestions={models}
              placeholder={models.length ? 'Choisissez un modèle' : 'Listez les modèles du serveur'}
              onChange={(model) => void save({ ...config, model })}
            />
          </label>
        </>
      )}

      {needsKey && config && (
        <div className="field">
          <label htmlFor="ai-key">Clé d'API</label>
          <div className="row ai-key-row">
            <input
              id="ai-key"
              className="input"
              type="password"
              autoComplete="off"
              value={keyDraft}
              placeholder={
                hasKey
                  ? 'Clé enregistrée (masquée) : tapez pour la remplacer'
                  : (keyed?.keyPlaceholder ?? '')
              }
              onChange={(e) => setKeyDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && keyDraft && void saveKey(keyDraft)}
            />
            <button className="btn" disabled={!keyDraft} onClick={() => void saveKey(keyDraft)}>
              Enregistrer
            </button>
            {hasKey && (
              <button className="btn ghost" onClick={() => void saveKey('')}>
                Supprimer
              </button>
            )}
          </div>
          {keyed?.keysUrl && (
            <button
              type="button"
              className="link-btn"
              onClick={() => void backend.openUrl(keyed.keysUrl!)}
            >
              <ExternalLink size={12} /> Créer une clé
            </button>
          )}
        </div>
      )}

      {config && (
        <div className="row">
          <button
            className="btn primary"
            onClick={() => void verify()}
            disabled={check?.state === 'running'}
          >
            {config.provider === 'local' || config.provider === 'compatible'
              ? 'Lister les modèles'
              : config.provider === 'copilot'
                ? 'Vérifier GitHub Copilot CLI'
                : 'Vérifier la clé'}
          </button>
          {check && (
            <span className={`ai-check ${check.state}`} role="status">
              {check.state === 'running' && 'Vérification…'}
              {check.state === 'ok' && (
                <>
                  <Check size={14} /> {check.message}
                </>
              )}
              {check.state === 'error' && (
                <>
                  <X size={14} /> {check.message}
                </>
              )}
            </span>
          )}
        </div>
      )}
      {config && <p className="faint">Fournisseur actif : {providerName(config.provider, t)}</p>}
    </div>
  );
}
