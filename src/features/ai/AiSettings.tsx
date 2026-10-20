import { useEffect, useState } from "react";
import { Segmented } from "@/components/ui";
import { AI_PROVIDER_KEY, DEFAULT_CLAUDE_MODEL, complete, type ProviderConfig } from "@/lib/ai";
import { isTauri } from "@/lib/platform";
import { storage } from "@/lib/storage";

const OLLAMA_URL = "http://localhost:11434/v1";

export function AiSettings() {
  const [config, setConfig] = useState<ProviderConfig | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void storage.getSetting<ProviderConfig>(AI_PROVIDER_KEY).then((c) => setConfig(c));
  }, []);

  const save = async (next: ProviderConfig | null) => {
    setConfig(next);
    setStatus(null);
    await storage.setSetting(AI_PROVIDER_KEY, next);
  };

  const test = async () => {
    setStatus("Test en cours…");
    try {
      const result = await complete({ messages: [{ role: "user", content: "Réponds simplement « OK »." }], maxTokens: 64 });
      setStatus(`✓ Connexion réussie (${result.model})`);
    } catch (error) {
      setStatus(`✗ ${String(error)}`);
    }
  };

  const mode = config?.provider ?? "off";

  return (
    <div className="section">
      <h3>Fournisseur</h3>
      <p className="hint">
        Sans abonnement : utilisez votre propre clé d'API, ou un modèle local (Ollama, LM Studio) pour une IA 100 % hors-ligne.
        {!isTauri && " Dans la version web, la clé est stockée dans ce navigateur."}
      </p>
      <Segmented
        value={mode}
        options={[
          { value: "off", label: "Désactivée" },
          { value: "anthropic", label: "Claude" },
          { value: "openAiCompatible", label: "Local / compatible OpenAI" },
        ]}
        onChange={(value) =>
          save(
            value === "off"
              ? null
              : value === "anthropic"
                ? { provider: "anthropic", apiKey: "", model: DEFAULT_CLAUDE_MODEL }
                : { provider: "openAiCompatible", baseUrl: OLLAMA_URL, model: "llama3.2", apiKey: null },
          )
        }
      />
      <div style={{ height: 16 }} />

      {config?.provider === "anthropic" && (
        <>
          <label className="field">
            <span>Clé d'API</span>
            <input className="input" type="password" value={config.apiKey} placeholder="sk-ant-…" onChange={(e) => save({ ...config, apiKey: e.target.value })} />
          </label>
          <label className="field">
            <span>Modèle</span>
            <input className="input" value={config.model ?? ""} placeholder={DEFAULT_CLAUDE_MODEL} onChange={(e) => save({ ...config, model: e.target.value })} />
          </label>
        </>
      )}

      {config?.provider === "openAiCompatible" && (
        <>
          <label className="field">
            <span>URL de l'API</span>
            <input className="input" value={config.baseUrl} onChange={(e) => save({ ...config, baseUrl: e.target.value })} />
          </label>
          <label className="field">
            <span>Modèle</span>
            <input className="input" value={config.model} onChange={(e) => save({ ...config, model: e.target.value })} />
          </label>
          <label className="field">
            <span>Clé (optionnelle)</span>
            <input className="input" type="password" value={config.apiKey ?? ""} onChange={(e) => save({ ...config, apiKey: e.target.value || null })} />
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
