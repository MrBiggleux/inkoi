import { Check, ExternalLink, LogIn, PowerOff, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Setting, Switch } from '@/components/ui';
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

/** Fournisseurs avec leur logo officiel (`AiProviderMark`), dans l'ordre du catalogue du kit. */
const providerChoices = (
  t: Translate,
): { value: Choice; label: string; icon: ReactNode; hint: string }[] => [
  {
    value: 'off',
    label: t('ai.settings.off'),
    icon: <PowerOff size={15} />,
    hint: t('ai.settings.offHint'),
  },
  ...AI_PROVIDERS.map((provider) => ({
    value: provider,
    label: providerName(provider, t),
    icon: <AiProviderMark provider={provider} />,
    hint: t(`ai.settings.hints.${provider}`),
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

  // Dernier fournisseur choisi : rallumer l'IA le reprend.
  const lastProvider = useRef<AiService | null>(null);
  /**
   * Interrupteur « Activer les fonctions d'IA » (#303) : éteint, rien de l'IA n'est affiché ni
   * envoyé ; allumé, le dernier fournisseur choisi, sinon GitHub Copilot s'il est installé.
   */
  const enable = async (on: boolean) => {
    setCheck(null);
    if (!on) {
      if (config) lastProvider.current = config.provider;
      await save(null);
      return;
    }
    let provider = lastProvider.current;
    if (!provider) {
      const status = await backend.aiCopilotStatus().catch(() => null);
      provider = status?.installed ? 'copilot' : AI_PROVIDERS[0];
    }
    await save(configFor(provider));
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
   * sur GitHub ; Inkoi ne voit jamais le jeton.
   */
  const connectCopilot = async () => {
    setCheck(null);
    setLogin({});
    try {
      await backend.aiCopilotLogin((device) => setLogin(device));
      setCopilot(await backend.aiCopilotStatus());
      setCheck({ state: 'ok', message: t('ai.settings.copilot.connected') });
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
            ? t('ai.settings.serverModels', { count: found.length })
            : t('ai.settings.serverNoModel'),
        });
      } else if (config.provider === 'copilot') {
        const status = await backend.aiCopilotStatus();
        setCopilot(status);
        setCheck(
          status.installed
            ? { state: 'ok', message: t('ai.settings.copilot.ready') }
            : { state: 'error', message: t('ai.settings.copilot.notFound') },
        );
      } else {
        await backend.aiCheck(config.provider, keyDraft || undefined);
        setCheck({ state: 'ok', message: t('ai.settings.keyAccepted') });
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
      <h3>{t('ai.settings.title')}</h3>
      <p className="hint">
        {t('ai.settings.intro')} {isTauri ? t('ai.settings.introApp') : t('ai.settings.introDemo')}
      </p>

      <Setting
        title={t('ai.settings.enable')}
        desc={config ? t('ai.settings.enabledHint') : t('ai.settings.disabledHint')}
      >
        <Switch on={!!config} onChange={(on) => void enable(on)} label={t('ai.settings.enable')} />
      </Setting>

      {config && (
        <label className="field">
          <span>{t('ai.settings.provider')}</span>
          <Select
            className="setting-select wide"
            aria-label={t('ai.settings.providerLabel')}
            value={config.provider}
            options={providerChoices(t).filter((c) => c.value !== 'off')}
            onChange={choose}
          />
        </label>
      )}

      {keyed && config && (
        <label className="field">
          <span>{t('ai.settings.model')}</span>
          <Select
            className="setting-select wide"
            aria-label={t('ai.settings.model')}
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
              ? t('ai.settings.copilot.searching')
              : copilot.installed
                ? copilot.auth
                  ? copilot.auth.login
                    ? t('ai.settings.copilot.foundAs', {
                        version: copilot.version ?? '',
                        login: copilot.auth.login,
                      })
                    : t('ai.settings.copilot.foundConnected', { version: copilot.version ?? '' })
                  : t('ai.settings.copilot.foundNotConnected', { version: copilot.version ?? '' })
                : t('ai.settings.copilot.missing')}
          </p>
          {copilot && !copilot.installed && (
            <button className="btn small" onClick={() => void backend.openUrl(COPILOT_INSTALL_URL)}>
              <ExternalLink size={13} /> {t('ai.settings.copilot.install')}
            </button>
          )}
          {copilot?.installed && !copilot.auth && !login && (
            <button className="btn small primary" onClick={() => void connectCopilot()}>
              <LogIn size={13} /> {t('ai.settings.copilot.connect')}
            </button>
          )}
          {login && (
            <div className="copilot-login" role="status">
              {login.code ? (
                <>
                  <span>
                    {t('ai.settings.copilot.enterCode')}{' '}
                    <strong className="copilot-code">{login.code}</strong>
                  </span>
                  <div className="row">
                    <button
                      className="btn small primary"
                      onClick={() =>
                        void backend.openUrl(login.url ?? 'https://github.com/login/device')
                      }
                    >
                      <ExternalLink size={13} /> {t('ai.settings.copilot.openGitHub')}
                    </button>
                    <button
                      className="btn small ghost"
                      onClick={() => void backend.aiCopilotLoginCancel()}
                    >
                      {t('ai.settings.copilot.cancel')}
                    </button>
                  </div>
                </>
              ) : (
                <span className="faint">{t('ai.settings.copilot.requestingCode')}</span>
              )}
            </div>
          )}
          <label className="field">
            <span>{t('ai.settings.model')}</span>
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
          <span>{t('ai.settings.server')}</span>
          <Select
            className="setting-select wide"
            aria-label={t('ai.settings.localServer')}
            value={localServerOf(config.endpoint ?? '')?.id ?? 'other'}
            options={[
              ...LOCAL_SERVERS.map((s) => ({ value: s.id as string, label: s.name, hint: s.url })),
              {
                value: 'other',
                label: t('ai.settings.otherAddress'),
                hint: t('ai.settings.otherAddressHint'),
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
            <span>{t('ai.settings.endpoint')}</span>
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
            <span>{t('ai.settings.model')}</span>
            <Combobox
              className="input"
              value={config.model ?? ''}
              suggestions={models}
              placeholder={
                models.length ? t('ai.settings.chooseModel') : t('ai.settings.listFirst')
              }
              onChange={(model) => void save({ ...config, model })}
            />
          </label>
        </>
      )}

      {needsKey && config && (
        <div className="field">
          <label htmlFor="ai-key">{t('ai.settings.apiKey')}</label>
          <div className="row ai-key-row">
            <input
              id="ai-key"
              className="input"
              type="password"
              autoComplete="off"
              value={keyDraft}
              placeholder={hasKey ? t('ai.settings.keySaved') : (keyed?.keyPlaceholder ?? '')}
              onChange={(e) => setKeyDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && keyDraft && void saveKey(keyDraft)}
            />
            <button className="btn" disabled={!keyDraft} onClick={() => void saveKey(keyDraft)}>
              {t('ai.settings.save')}
            </button>
            {hasKey && (
              <button className="btn ghost" onClick={() => void saveKey('')}>
                {t('ai.settings.delete')}
              </button>
            )}
          </div>
          {keyed?.keysUrl && (
            <button
              type="button"
              className="link-btn"
              onClick={() => void backend.openUrl(keyed.keysUrl!)}
            >
              <ExternalLink size={12} /> {t('ai.settings.createKey')}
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
              ? t('ai.settings.listModels')
              : config.provider === 'copilot'
                ? t('ai.settings.checkCopilot')
                : t('ai.settings.checkKey')}
          </button>
          {check && (
            <span className={`ai-check ${check.state}`} role="status">
              {check.state === 'running' && t('ai.settings.checking')}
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
      {config && (
        <>
          <p className="faint">
            {t('ai.settings.active', { provider: providerName(config.provider, t) })}
          </p>
          <div className="ai-where">
            <strong>{t('ai.settings.where.title')}</strong>
            <ul>
              <li>{t('ai.settings.where.selection')}</li>
              <li>{t('ai.settings.where.block')}</li>
              <li>{t('ai.settings.where.slash')}</li>
              <li>{t('ai.settings.where.page')}</li>
              <li>{t('ai.settings.where.assistant')}</li>
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
