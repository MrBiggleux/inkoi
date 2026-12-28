import type { Message, Reply, ToolCall } from '@bestiaire/ai';
import type { AiToolSpec } from '../ai/tools';
import type { ConnectorInfo } from '../connectors';

/*
 * Outils de l'IA simulés (C4b.1) pour le moteur de démonstration : même catalogue que le cœur
 * (`inkoi_connectors::ai_tools` : actions de compte cachées, lectures listées, tout le reste en
 * écriture) et un « modèle » qui lit les issues ou commente une issue de GitHub. N'importe que
 * des types.
 */

/** Actions de compte jamais proposées (`ai_tools::HIDDEN`). */
const HIDDEN = new Set([
  'test',
  'connect',
  'cancel_connect',
  'disconnect',
  'login_start',
  'login_wait',
  'login_cancel',
  'sync',
]);

/** Lectures de GitHub (`ai_tools::READS`) ; tout le reste demande confirmation. */
const GITHUB_READS = new Set([
  'repositories',
  'repository_overview',
  'repository',
  'issues',
  'issue',
  'issue_titles',
  'issue_meta',
  'pull_requests',
  'my_pull_requests',
  'pull_request_lists',
  'contributor_stats',
  'projects',
  'account_projects',
  'project_board',
  'resolve',
  'rate_limit',
  'commit_pull_request',
  'pull_request',
  'open_pull_requests',
  'workflow_runs',
  'workflow_run',
  'run_jobs',
  'job_log',
  'security_alerts',
  'code_scanning_alerts',
  'code_scanning_alert',
  'code_scanning_instances',
  'sarif_status',
  'issue_snapshots',
]);

const isRead = (connector: string, action: string) =>
  connector === 'github' && GITHUB_READS.has(action);

/** Outils d'un serveur MCP (action `catalog` du connecteur). */
export interface DemoServerTools {
  server: string;
  serverName: string;
  tools: {
    name: string;
    title?: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }[];
}

/** Nom d'outil MCP (`ai_tools::mcp_tool_name`) : `mcp__<serveur>__<outil>`, 64 caractères. */
export const mcpToolName = (server: string, tool: string) =>
  `mcp__${server}__${tool.replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 64);

export function demoToolCatalog(
  connectors: readonly ConnectorInfo[],
  mcpServers: readonly DemoServerTools[] = [],
): AiToolSpec[] {
  // Outils MCP : toujours des écritures (`ai_tools::mcp_catalog`).
  const mcpTools: AiToolSpec[] = mcpServers.flatMap((s) =>
    s.tools.map((tool) => ({
      name: mcpToolName(s.server, tool.name),
      connector: 'mcp',
      connectorName: s.serverName,
      action: tool.name,
      title: tool.title ?? tool.name,
      description: `${s.serverName} (MCP) — ${tool.title ?? tool.name} : ${tool.description} (l'utilisateur doit confirmer chaque appel)`,
      inputSchema: tool.inputSchema,
      write: true,
      mcp: { server: s.server, tool: tool.name },
    })),
  );
  return [
    ...connectors
      .filter((c) => c.enabled && c.id !== 'mcp')
      .flatMap((c) =>
        c.actions
          .filter((a) => !HIDDEN.has(a.id))
          .map((a) => {
            const write = !isRead(c.id, a.id);
            return {
              name: `${c.id}__${a.id}`,
              connector: c.id,
              connectorName: c.name,
              action: a.id,
              title: a.title,
              description: `${c.name} — ${a.title} : ${a.description}${write ? " (écriture : l'utilisateur doit la confirmer)" : ''}`,
              inputSchema: a.inputSchema as Record<string, unknown>,
              write,
            };
          }),
      ),
    ...mcpTools,
  ];
}

const REPO = 'camille-demo/carnet';

const textOf = (message: Message | undefined) =>
  (message?.content ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('');

/**
 * Réponse simulée d'un tour : au premier tour, appel d'un outil GitHub selon la question
 * (« commente #3 … » → écriture, « issues / tickets / PR » → lecture) ; au tour suivant, résumé
 * du résultat, ou prise en compte du refus. `null` : pas d'outil, réponse ordinaire.
 */
export function demoToolReply(
  messages: readonly Message[],
  tools: readonly AiToolSpec[],
): Reply | null {
  const last = messages[messages.length - 1];
  const result = last?.content.find((p) => p.type === 'toolResult');
  if (result && result.type === 'toolResult') {
    if (result.isError)
      return reply(
        /refusé/.test(result.content)
          ? "D'accord, je n'ai rien publié. Dites-moi si vous voulez changer le texte."
          : `L'action n'a pas abouti : ${result.content}`,
      );
    if (result.name.startsWith('mcp__')) {
      const out = JSON.parse(result.content) as { text?: string };
      return reply(`Le serveur MCP a répondu : **${out.text ?? ''}**`);
    }
    if (result.name === 'github__comment_issue') {
      const url = (JSON.parse(result.content) as { url?: string }).url;
      return reply(
        `C'est fait : le commentaire est publié${url ? ` ([voir sur GitHub](${url}))` : ''}.`,
      );
    }
    const list = (JSON.parse(result.content) as { items?: { number: number; title: string }[] })
      .items;
    return reply(
      list?.length
        ? `Voici les issues ouvertes de **${REPO}** :\n\n${list
            .slice(0, 5)
            .map((i) => `- #${i.number} ${i.title}`)
            .join('\n')}`
        : 'Aucune issue ouverte.',
    );
  }
  const question = textOf(last).split('---\n').pop() ?? '';
  const has = (name: string) => tools.some((t) => t.name === name);
  // Outil MCP : « echo … » ou « additionne a et b » vers le premier serveur qui l'a.
  const mcpEcho = tools.find((t) => t.mcp?.tool === 'echo');
  const mcpAdd = tools.find((t) => t.mcp?.tool === 'add');
  const numbers = /(\d+(?:[.,]\d+)?)\D+(\d+(?:[.,]\d+)?)/.exec(question);
  if (mcpAdd && /additionn|somme|\badd\b/i.test(question) && numbers)
    return reply('Je demande le calcul au serveur MCP ; il partira après votre accord.', [
      {
        id: `demo-${Date.now()}`,
        name: mcpAdd.name,
        arguments: {
          a: Number(numbers[1].replace(',', '.')),
          b: Number(numbers[2].replace(',', '.')),
        },
      },
    ]);
  if (mcpEcho && /\b(echo|mcp)\b/i.test(question))
    return reply("J'envoie le message au serveur MCP ; il partira après votre accord.", [
      {
        id: `demo-${Date.now()}`,
        name: mcpEcho.name,
        arguments: { message: question.replace(/.*?\b(echo|mcp)\b\s*:?\s*/i, '') || 'Bonjour' },
      },
    ]);
  const comment = /comment\w*\s.*#(\d+)/i.exec(question);
  if (comment && has('github__comment_issue'))
    return reply('Je prépare le commentaire ; il partira après votre accord.', [
      {
        id: `demo-${Date.now()}`,
        name: 'github__comment_issue',
        arguments: {
          repo: REPO,
          number: Number(comment[1]),
          body: 'Merci ! Je regarde ça cette semaine.',
        },
      },
    ]);
  if (/issue|ticket|\bpr\b|pull/i.test(question) && has('github__issues'))
    return reply('Je regarde les issues ouvertes.', [
      {
        id: `demo-${Date.now()}`,
        name: 'github__issues',
        arguments: { repo: REPO, state: 'open', limit: 5 },
      },
    ]);
  return null;
}

function reply(text: string, toolCalls: ToolCall[] = []): Reply {
  return { text, toolCalls, stop: toolCalls.length ? 'tool-use' : 'end', cancelled: false };
}
