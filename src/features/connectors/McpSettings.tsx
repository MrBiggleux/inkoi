import { Check, Pencil, Plus, Server, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { Switch } from '@/components/ui';
import { describeError, useT } from '@/i18n';
import {
  parseArgs,
  serverId,
  testMcpServer,
  transportSummary,
  useMcp,
  type McpEnvVar,
  type McpServer,
  type McpTool,
} from '@/lib/mcp';
import { toast } from '@/store/toasts';
import './mcp.css';

type Draft = {
  id: string | null;
  name: string;
  type: 'stdio' | 'http';
  command: string;
  args: string;
  env: McpEnvVar[];
  url: string;
  token: string;
  hasToken: boolean;
};

const emptyDraft = (): Draft => ({
  id: null,
  name: '',
  type: 'stdio',
  command: '',
  args: '',
  env: [],
  url: '',
  token: '',
  hasToken: false,
});

const draftOf = (server: McpServer): Draft =>
  server.transport.type === 'stdio'
    ? {
        ...emptyDraft(),
        id: server.id,
        name: server.name,
        command: server.transport.command,
        args: server.transport.args.join('\n'),
        env: server.transport.env.map((v) => ({ ...v, secret: '' })),
      }
    : {
        ...emptyDraft(),
        id: server.id,
        name: server.name,
        type: 'http',
        url: server.transport.url,
        hasToken: !!server.transport.hasToken,
      };

/** Fenêtre d'ajout ou de modification d'un serveur MCP. */
function ServerDialog({
  initial,
  onClose,
  onSave,
}: {
  initial: Draft;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<void>;
}) {
  const t = useT();
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const valid =
    draft.name.trim() && (draft.type === 'stdio' ? draft.command.trim() : draft.url.trim());
  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    try {
      await onSave(draft);
      onClose();
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={initial.id ? t('connectors.mcp.editTitle') : t('connectors.mcp.addTitle')}
      closeLabel={t('common.close')}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.kit.cancel')}
          </button>
          <button className="btn primary" disabled={!valid || busy} onClick={() => void submit()}>
            <Check size={15} /> {t('connectors.mcp.save')}
          </button>
        </>
      }
    >
      <form
        className="modal-body mcp-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field full">
          <span>{t('connectors.mcp.name')}</span>
          <input
            className="input"
            autoFocus
            value={draft.name}
            placeholder={t('connectors.mcp.namePlaceholder')}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <label className="field full">
          <span>{t('connectors.mcp.transport')}</span>
          <Select
            className="setting-select"
            aria-label={t('connectors.mcp.transport')}
            value={draft.type}
            options={[
              { value: 'stdio', label: t('connectors.mcp.stdio') },
              { value: 'http', label: t('connectors.mcp.http') },
            ]}
            onChange={(type) => patch({ type })}
          />
        </label>
        {draft.type === 'stdio' ? (
          <>
            <label className="field full">
              <span>{t('connectors.mcp.command')}</span>
              <input
                className="input mono"
                spellCheck={false}
                value={draft.command}
                placeholder="npx"
                onChange={(e) => patch({ command: e.target.value })}
              />
            </label>
            <label className="field full">
              <span>{t('connectors.mcp.args')}</span>
              <textarea
                className="input mono"
                rows={3}
                spellCheck={false}
                value={draft.args}
                placeholder={'-y\n@modelcontextprotocol/server-everything'}
                onChange={(e) => patch({ args: e.target.value })}
              />
            </label>
            <fieldset className="mcp-env">
              <legend>{t('connectors.mcp.env')}</legend>
              <p className="hint">{t('connectors.mcp.envHint')}</p>
              {draft.env.map((v, i) => (
                <div key={i} className="mcp-env-row">
                  <input
                    className="input mono"
                    aria-label={t('connectors.mcp.envName')}
                    placeholder="API_KEY"
                    value={v.id}
                    onChange={(e) =>
                      patch({
                        env: draft.env.map((x, j) =>
                          j === i ? { ...x, id: e.target.value.toUpperCase() } : x,
                        ),
                      })
                    }
                  />
                  <input
                    className="input"
                    type="password"
                    autoComplete="off"
                    aria-label={t('connectors.mcp.envValue')}
                    placeholder={
                      v.hasSecret ? t('connectors.mcp.secretSaved') : t('connectors.mcp.envValue')
                    }
                    value={v.secret}
                    onChange={(e) =>
                      patch({
                        env: draft.env.map((x, j) =>
                          j === i ? { ...x, secret: e.target.value } : x,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('connectors.mcp.removeEnv', { name: v.id })}
                    onClick={() => patch({ env: draft.env.filter((_, j) => j !== i) })}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn small ghost"
                onClick={() => patch({ env: [...draft.env, { id: '', secret: '' }] })}
              >
                <Plus size={13} /> {t('connectors.mcp.addEnv')}
              </button>
            </fieldset>
          </>
        ) : (
          <>
            <label className="field full">
              <span>{t('connectors.mcp.url')}</span>
              <input
                className="input mono"
                spellCheck={false}
                value={draft.url}
                placeholder="https://exemple.fr/mcp"
                onChange={(e) => patch({ url: e.target.value })}
              />
            </label>
            <label className="field full">
              <span>{t('connectors.mcp.token')}</span>
              <input
                className="input"
                type="password"
                autoComplete="off"
                value={draft.token}
                placeholder={
                  draft.hasToken
                    ? t('connectors.mcp.secretSaved')
                    : t('connectors.mcp.tokenOptional')
                }
                onChange={(e) => patch({ token: e.target.value })}
              />
            </label>
          </>
        )}
        <p className="hint">{t('connectors.mcp.confirmHint')}</p>
      </form>
    </Modal>
  );
}

/**
 * Réglages du client MCP (C4b.2) : serveurs stdio ou HTTP, activés un à un, testés (liste des
 * outils). Leurs outils sont proposés à l'Assistant, chaque appel avec votre accord.
 */
export function McpSettings() {
  const t = useT();
  const servers = useMcp((s) => s.servers);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [tested, setTested] = useState<Record<string, McpTool[] | string>>({});
  const [testing, setTesting] = useState<string | null>(null);

  const save = async (draft: Draft) => {
    const id =
      draft.id ??
      serverId(
        draft.name,
        servers.map((s) => s.id),
      );
    const server: McpServer = {
      id,
      name: draft.name.trim(),
      enabled: servers.find((s) => s.id === id)?.enabled ?? true,
      transport:
        draft.type === 'stdio'
          ? {
              type: 'stdio',
              command: draft.command.trim(),
              args: parseArgs(draft.args),
              env: draft.env.filter((v) => v.id.trim()),
            }
          : { type: 'http', url: draft.url.trim(), token: draft.token },
    };
    const next = draft.id ? servers.map((s) => (s.id === id ? server : s)) : [...servers, server];
    await useMcp.getState().save(next);
    setTested((r) => ({ ...r, [id]: [] }));
  };

  const test = async (id: string) => {
    setTesting(id);
    try {
      const { tools } = await testMcpServer(id);
      setTested((r) => ({ ...r, [id]: tools }));
    } catch (error) {
      setTested((r) => ({ ...r, [id]: describeError(error) }));
    } finally {
      setTesting(null);
    }
  };

  const remove = async (server: McpServer) => {
    const ok = await askConfirm({
      title: t('connectors.mcp.removeTitle', { name: server.name }),
      message: t('connectors.mcp.removeMessage'),
      confirmLabel: t('connectors.mcp.remove'),
      danger: true,
    });
    if (ok) await useMcp.getState().save(servers.filter((s) => s.id !== server.id));
  };

  const toggle = (server: McpServer, enabled: boolean) =>
    void useMcp
      .getState()
      .save(servers.map((s) => (s.id === server.id ? { ...s, enabled } : s)))
      .catch((error) => toast(describeError(error), 'error'));

  return (
    <div className="mcp-settings">
      <p className="hint">{t('connectors.mcp.intro')}</p>
      {servers.length === 0 && <p className="faint">{t('connectors.mcp.empty')}</p>}
      <ul className="mcp-servers">
        {servers.map((server) => {
          const result = tested[server.id];
          return (
            <li key={server.id} className="mcp-server">
              <div className="mcp-server-head">
                <Server size={16} aria-hidden />
                <span className="mcp-server-name">{server.name}</span>
                <span className="mcp-server-kind faint">
                  {server.transport.type === 'stdio'
                    ? t('connectors.mcp.stdio')
                    : t('connectors.mcp.http')}
                </span>
                <span className="spacer" />
                <Switch
                  on={server.enabled}
                  label={t('connectors.mcp.enabled', { name: server.name })}
                  onChange={(on) => toggle(server, on)}
                />
              </div>
              <code className="mcp-server-summary">{transportSummary(server.transport)}</code>
              <div className="mcp-server-actions">
                <button
                  className="btn small"
                  disabled={testing === server.id}
                  onClick={() => void test(server.id)}
                >
                  {testing === server.id ? t('connectors.mcp.testing') : t('connectors.mcp.test')}
                </button>
                <button className="btn small ghost" onClick={() => setEditing(draftOf(server))}>
                  <Pencil size={13} /> {t('connectors.mcp.edit')}
                </button>
                <button className="btn small ghost" onClick={() => void remove(server)}>
                  <Trash2 size={13} /> {t('connectors.mcp.remove')}
                </button>
              </div>
              {typeof result === 'string' && (
                <p className="mcp-result ko" role="alert">
                  {result}
                </p>
              )}
              {Array.isArray(result) && result.length > 0 && (
                <div className="mcp-tools" role="status">
                  <p className="mcp-result ok">
                    {t('connectors.mcp.toolsFound', { count: result.length })}
                  </p>
                  <ul>
                    {result.map((tool) => (
                      <li key={tool.name}>
                        <code>{tool.name}</code>
                        {tool.description && (
                          <span className="faint"> — {tool.description.split('\n')[0]}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button className="btn primary" onClick={() => setEditing(emptyDraft())}>
        <Plus size={15} /> {t('connectors.mcp.add')}
      </button>
      {editing && <ServerDialog initial={editing} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  );
}
