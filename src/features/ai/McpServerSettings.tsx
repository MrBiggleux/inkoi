import { Copy, Plug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import {
  MCP_TARGETS,
  mcpSnippet,
  toggleSpace,
  type McpServerInfo,
  type McpTarget,
} from '@/lib/mcpServer';
import { isTauri } from '@/lib/platform';
import { spaceName, useSpaces } from '@/store/spaces';
import { toast } from '@/store/toasts';
import './chat.css';

/**
 * Réglages › IA › Serveur MCP d'Inkoi (C4b.3) : interrupteur (désactivé par défaut), espaces
 * exposés et configuration à donner à chaque assistant externe pour qu'il lance `inkoi --mcp`.
 * Repris de Gitsune (`McpSettings`).
 */
export function McpServerSettings() {
  const t = useT();
  const spaces = useSpaces((s) => s.spaces);
  const [info, setInfo] = useState<McpServerInfo | null>(null);
  const [target, setTarget] = useState<McpTarget>('claude');
  // Astuce React : `.then(setInfo)` met l'état à jour hors du corps de l'effet ; l'effet ne
  // tourne qu'au montage (tableau de dépendances vide), comme un `ngOnInit` d'Angular.
  useEffect(() => {
    void backend
      .mcpServerInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  const save = async (enabled: boolean, chosen: string[]) => {
    try {
      setInfo(await backend.mcpServerSet(enabled, chosen));
    } catch (error) {
      toast(describeError(error), 'error');
    }
  };

  if (!info) return null;
  const snippet = mcpSnippet(target, info);
  const all = spaces.map((s) => s.id);
  const exposed = (id: string) => !info.spaces.length || info.spaces.includes(id);

  return (
    <div className="mcp-server-settings">
      <h3>{t('ai.mcpServer.title')}</h3>
      <Setting title={t('ai.mcpServer.enabled')} desc={t('ai.mcpServer.enabledDesc')}>
        <Switch
          on={info.enabled}
          label={t('ai.mcpServer.enabled')}
          onChange={(on) => void save(on, info.spaces)}
        />
      </Setting>
      {info.enabled && (
        <>
          {spaces.length > 1 && (
            <fieldset className="mcp-server-spaces">
              <legend>{t('ai.mcpServer.spaces')}</legend>
              {!info.spaces.length && <p className="hint">{t('ai.mcpServer.allSpaces')}</p>}
              {spaces.map((space) => (
                <Setting key={space.id} title={spaceName(space)}>
                  <Switch
                    on={exposed(space.id)}
                    label={t('ai.mcpServer.spaceLabel', { name: spaceName(space) })}
                    onChange={(on) => void save(true, toggleSpace(info.spaces, all, space.id, on))}
                  />
                </Setting>
              ))}
            </fieldset>
          )}
          <div className="setting column">
            <div>
              <div>{t('ai.mcpServer.add')}</div>
              <div className="desc">{t(`ai.mcpServer.targets.${target}.desc`)}</div>
            </div>
            <div className="mcp-server-row">
              <Select<McpTarget>
                className="setting-select wide"
                value={target}
                onChange={setTarget}
                aria-label={t('ai.mcpServer.add')}
                options={MCP_TARGETS.map((value) => ({
                  value,
                  label: t(`ai.mcpServer.targets.${value}.name`),
                }))}
              />
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(snippet)
                    .then(() => toast(t('ai.mcpServer.copied'), 'success'));
                }}
              >
                <Copy size={14} aria-hidden /> {t('ai.mcpServer.copy')}
              </button>
            </div>
            <pre className="mcp-server-snippet">{snippet}</pre>
            {!isTauri && <p className="hint">{t('ai.mcpServer.demo')}</p>}
            <p className="desc faint">
              <Plug size={12} aria-hidden /> {t('ai.mcpServer.tools')}{' '}
              {info.tools.map((tool, i) => (
                <span key={tool}>
                  {i > 0 && ', '}
                  <code>{tool}</code>
                </span>
              ))}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
