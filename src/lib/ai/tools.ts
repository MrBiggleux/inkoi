import {
  replyMessage,
  toolResultsMessage,
  type Message,
  type Reply,
  type ToolCall,
  type ToolResult,
} from '@bestiaire/ai';

/*
 * Outils de l'IA (C4b.1) : les actions des connecteurs activés, proposées au modèle dans la
 * discussion. Le cœur décide ce qui est une lecture (part d'elle-même) ou une écriture (jamais
 * sans confirmation, `inkoi_connectors::ai_tools`) ; ici, la boucle de conversation, pure et
 * testée (`tools.test.ts`).
 */

/** Outil proposable (`ToolSpec` du cœur). */
export interface AiToolSpec {
  name: string;
  connector: string;
  connectorName: string;
  action: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Écriture : confirmation obligatoire. */
  write: boolean;
  /** Outil d'un serveur MCP (C4b.2) : serveur et nom d'origine. */
  mcp?: { server: string; tool: string };
}

export interface AiTools {
  /** Le fournisseur réglé sait appeler des outils (pas Copilot CLI). */
  supported: boolean;
  tools: AiToolSpec[];
}

export type ToolDecision = 'auto' | 'confirmed' | 'refused';
export type ToolOutcome = 'run' | 'refused' | 'blocked';

export interface AiToolResult {
  outcome: ToolOutcome;
  value: unknown;
}

/** Entrée du journal des actions (`ToolLogEntry` du cœur). */
export interface ToolLogEntry {
  at: string;
  tool: string;
  connector: string;
  action: string;
  write: boolean;
  outcome: ToolOutcome;
  ok: boolean;
  input: string;
  error?: string;
}

/** Un tour de conversation (`AiConverseRequest` du cœur). */
export interface AiConverseRequest {
  system: string;
  messages: Message[];
  /** Proposer les outils des connecteurs activés. */
  tools: boolean;
  maxTokens?: number;
}

/** Appel d'outil tel qu'affiché dans la discussion. */
export interface ToolActivity {
  id: string;
  tool: string;
  connectorName: string;
  title: string;
  write: boolean;
  input: unknown;
  status: 'running' | 'awaiting' | 'done' | 'refused' | 'failed';
  error?: string;
}

/** Tours d'outils au plus pour une question (le modèle ne boucle pas sans fin). */
export const MAX_ROUNDS = 6;
/** Taille rendue au modèle du résultat d'un outil (caractères). */
export const RESULT_CHARS = 12_000;

/** Résultat d'un outil, en texte, raccourci pour le modèle. */
export function resultText(value: unknown, max = RESULT_CHARS): string {
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? 'null');
  return text.length > max ? `${text.slice(0, max)}\n[…]` : text;
}

export interface ConversationIO {
  /** Envoie la conversation, rend la réponse (texte en flux de son côté). */
  converse: (messages: Message[]) => Promise<Reply>;
  /** Exécute un appel selon la décision de l'utilisateur. */
  run: (name: string, input: unknown, decision: ToolDecision) => Promise<AiToolResult>;
  /** Demande l'accord pour une écriture ; `false` : refusée. */
  confirm: (call: ToolCall, tool: AiToolSpec) => Promise<boolean>;
  /** Appels de la question, à chaque changement. */
  onActivity: (activity: ToolActivity[]) => void;
  /** Texte d'une erreur, pour le modèle. */
  describe: (error: unknown) => string;
}

/**
 * Conversation avec outils : tant que le modèle demande des outils, les lectures partent
 * d'elles-mêmes, chaque écriture attend l'accord de l'utilisateur (`confirm`) — sans accord,
 * elle n'est **jamais** exécutée. Rend le texte de toutes les réponses, mis bout à bout.
 */
export async function runToolConversation(
  messages: Message[],
  tools: readonly AiToolSpec[],
  io: ConversationIO,
  maxRounds = MAX_ROUNDS,
): Promise<{ text: string; cancelled: boolean; activity: ToolActivity[] }> {
  const conversation = [...messages];
  const texts: string[] = [];
  let activity: ToolActivity[] = [];
  const update = (id: string, patch: Partial<ToolActivity>) => {
    activity = activity.map((a) => (a.id === id ? { ...a, ...patch } : a));
    io.onActivity(activity);
  };
  for (let round = 0; ; round++) {
    // Arrêt ferme : au-delà, plus aucune demande (les derniers appels ont été refusés).
    if (round > maxRounds + 1) return { text: texts.join('\n\n'), cancelled: false, activity };
    const reply = await io.converse(conversation);
    if (reply.text.trim()) texts.push(reply.text.trim());
    if (reply.cancelled || reply.stop !== 'tool-use' || !reply.toolCalls.length)
      return { text: texts.join('\n\n'), cancelled: reply.cancelled, activity };
    conversation.push(replyMessage(reply));
    const results: ToolResult[] = [];
    for (const call of reply.toolCalls) {
      const spec = tools.find((t) => t.name === call.name);
      if (!spec || round >= maxRounds) {
        results.push({
          id: call.id,
          name: call.name,
          content: spec ? 'Trop d’appels d’outils pour cette question.' : 'Outil inconnu.',
          isError: true,
        });
        continue;
      }
      activity = [
        ...activity,
        {
          id: call.id,
          tool: spec.name,
          connectorName: spec.connectorName,
          title: spec.title,
          write: spec.write,
          input: call.arguments,
          status: spec.write ? 'awaiting' : 'running',
        },
      ];
      io.onActivity(activity);
      let decision: ToolDecision = 'auto';
      if (spec.write) {
        decision = (await io.confirm(call, spec)) ? 'confirmed' : 'refused';
        update(call.id, { status: decision === 'refused' ? 'refused' : 'running' });
      }
      try {
        const result = await io.run(spec.name, call.arguments, decision);
        if (result.outcome === 'refused') {
          results.push({
            id: call.id,
            name: call.name,
            content: "L'utilisateur a refusé cette action : rien n'a été fait.",
            isError: true,
          });
        } else {
          update(call.id, { status: 'done' });
          results.push({ id: call.id, name: call.name, content: resultText(result.value) });
        }
      } catch (error) {
        const message = io.describe(error);
        update(call.id, { status: 'failed', error: message });
        results.push({ id: call.id, name: call.name, content: message, isError: true });
      }
    }
    conversation.push(toolResultsMessage(results));
  }
}
