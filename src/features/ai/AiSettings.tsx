import { Cpu, PowerOff, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { AI_PROVIDER_KEY, DEFAULT_CLAUDE_MODEL, complete, type ProviderConfig } from '@/lib/ai';
import { isTauri } from '@/lib/platform';
import { backend, describeError } from '@/lib/backend';

const OLLAMA_URL = 'http://localhost:11434/v1';

/**
 * Configuration telle que l'interface la voit. Dans l'application, le cœur ne renvoie jamais la
 * clé : `apiKey` est absente et `hasKey` dit si une clé est enregistrée. Renvoyer la
 * configuration sans `apiKey` garde la clé enregistrée ; une chaîne vide l'efface.
 * Astuce React : le type conditionnel `T extends unknown ? … : never` s'applique à chaque membre
 * de l'union (comme un `Omit` « distributif »), ce qui garde le lien entre `provider` et ses champs.
 */
type Shown<T> = T extends unknown
  ? Omit<T, 'apiKey'> & { apiKey?: string | null; hasKey?: boolean }
  : never;
type ShownConfig = Shown<ProviderConfig>;

export function AiSettings() {
  const [config, setConfig] = useState<ShownConfig | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void backend.getSetting<ShownConfig>(AI_PROVIDER_KEY).then((c) => setConfig(c));
  }, []);

  const keyPlaceholder = (fallback: string) =>
    config?.hasKey ? 'Clé enregistrée (masquée) : tapez pour la remplacer' : fallback;

  const save = async (next: ShownConfig | null) => {
    setConfig(next);
    setStatus(null);
    await backend.setSetting(AI_PROVIDER_KEY, next);
  };

  const test = async () => {
    setStatus('Test en cours…');
    try {
      const result = await complete({
        messages: [{ role: 'user', content: 'Réponds simplement « OK ».' }],
        maxTokens: 64,
      });
      setStatus(`✓ Connexion réussie (${result.model})`);
    } catch (error) {
      setStatus(`✗ ${describeError(error)}`);
    }
  };

  const mode = config?.provider ?? 'off';

  return (
    <div className="section">
      <h3>Fournisseur</h3>
      <p className="hint">
        Sans abonnement : utilisez votre propre clé d'API, ou un modèle local (Ollama, LM Studio)
        pour une IA 100 % hors-ligne.
        {isTauri
          ? " La clé est rangée dans le trousseau du système, jamais dans vos notes : elle n'est plus affichée une fois enregistrée."
          : ' Dans la version web, la clé est stockée dans ce navigateur.'}
      </p>
      <Select
        className="setting-select wide"
        aria-label="Fournisseur d'IA"
        value={mode}
        options={[
          {
            value: 'off',
            label: 'Désactivée',
            icon: <PowerOff size={15} />,
            hint: "Aucune fonction d'IA n'est proposée",
          },
          {
            value: 'anthropic',
            label: 'Claude',
            icon: <Sparkles size={15} />,
            hint: "Votre clé d'API Anthropic",
          },
          {
            value: 'openAiCompatible',
            label: 'Local / compatible OpenAI',
            icon: <Cpu size={15} />,
            hint: 'Ollama, LM Studio ou un service compatible',
          },
        ]}
        onChange={(value) =>
          save(
            value === 'off'
              ? null
              : value === 'anthropic'
                ? { provider: 'anthropic', model: DEFAULT_CLAUDE_MODEL }
                : { provider: 'openAiCompatible', baseUrl: OLLAMA_URL, model: 'llama3.2' },
          )
        }
      />
      <div style={{ height: 16 }} />

      {config?.provider === 'anthropic' && (
        <>
          <label className="field">
            <span>Clé d'API</span>
            <input
              className="input"
              type="password"
              value={config.apiKey ?? ''}
              placeholder={keyPlaceholder('sk-ant-…')}
              onChange={(e) => save({ ...config, apiKey: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Modèle</span>
            <input
              className="input"
              value={config.model ?? ''}
              placeholder={DEFAULT_CLAUDE_MODEL}
              onChange={(e) => save({ ...config, model: e.target.value })}
            />
          </label>
        </>
      )}

      {config?.provider === 'openAiCompatible' && (
        <>
          <label className="field">
            <span>URL de l'API</span>
            <input
              className="input"
              value={config.baseUrl}
              onChange={(e) => save({ ...config, baseUrl: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Modèle</span>
            <input
              className="input"
              value={config.model}
              onChange={(e) => save({ ...config, model: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Clé (optionnelle)</span>
            <input
              className="input"
              type="password"
              value={config.apiKey ?? ''}
              placeholder={keyPlaceholder('')}
              onChange={(e) => save({ ...config, apiKey: e.target.value })}
            />
          </label>
        </>
      )}

      {config && (
        <div className="row">
          <button className="btn primary" onClick={test}>
            Tester la connexion
          </button>
          {status && <span className="muted">{status}</span>}
        </div>
      )}
    </div>
  );
}
