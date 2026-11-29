import { create } from 'zustand';
import { userMessage, type ToolCall } from '@bestiaire/ai';
import {
  chatRequest,
  isLockedJournal,
  TOOLS_HINT,
  readPersonalActions,
  type ChatMessage,
  type ChatPage,
  type PersonalAction,
} from '@/features/ai/chat';
import { withAttachmentImages } from '@/features/export/images';
import { docToMarkdown } from '@/features/export/markdown';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { cleanAnswer, passesAiGuard, startCompletion, type AiRun } from '@/lib/ai';
import { runToolConversation, type AiTools, type AiToolSpec } from '@/lib/ai/tools';
import { BackendError } from '@/lib/backend/errors';
import { useLibrary } from './library';
import { useWorkspace } from './workspace';

const ACTIONS_KEY = 'ai.actions';

let counter = 0;
const newId = () => `${Date.now().toString(36)}-${++counter}`;
let current: AiRun | null = null;

/** Page courante telle qu'elle peut être partagée, ou la raison de ne pas la proposer. */
export function sharablePage(): { id: string; title: string } | 'none' | 'kind' | 'locked' {
  const { currentId, pages } = useWorkspace.getState();
  const page = pages.find((p) => p.id === currentId);
  if (!page) return 'none';
  if (page.kind !== 'document') return 'kind';
  if (isLockedJournal(useLibrary.getState().metas.get(page.id)?.appearance)) return 'locked';
  return { id: page.id, title: page.title || t('common.untitled') };
}

/** Écriture d'un outil en attente de l'accord de l'utilisateur (C4b.1). */
export interface PendingWrite {
  call: ToolCall;
  tool: AiToolSpec;
  answer: (accepted: boolean) => void;
}

interface ChatStore {
  messages: ChatMessage[];
  running: boolean;
  /** Accord pour joindre la page ouverte à chaque question (désactivé par défaut). */
  includePage: boolean;
  setIncludePage: (on: boolean) => void;
  /** Outils des connecteurs proposés au modèle (C4b.1, désactivés par défaut). */
  toolsOn: boolean;
  setToolsOn: (on: boolean) => void;
  /** Outils proposables et capacité du fournisseur (relus à l'ouverture du panneau). */
  tools: AiTools | null;
  loadTools: () => Promise<void>;
  /** Écriture qui attend l'accord de l'utilisateur. */
  pending: PendingWrite | null;
  send: (text: string) => Promise<void>;
  stop: () => void;
  clear: () => void;
}

/**
 * Discussion avec l'IA (#7). La conversation vit le temps de la session (rien n'est enregistré) ;
 * la page n'est lue et envoyée qu'à l'envoi d'une question, si l'accord est donné.
 */
export const useChat = create<ChatStore>((set, get) => ({
  messages: [],
  running: false,
  includePage: false,
  setIncludePage: (includePage) => set({ includePage }),
  toolsOn: false,
  setToolsOn: (toolsOn) => set({ toolsOn }),
  tools: null,
  async loadTools() {
    const tools = await backend.aiTools().catch(() => null);
    set({ tools });
  },
  pending: null,

  async send(text) {
    const question = text.trim();
    if (!question || get().running) return;
    const user: ChatMessage = { id: newId(), role: 'user', text: question };
    const answer: ChatMessage = { id: newId(), role: 'assistant', text: '' };
    const history = [...get().messages, user];
    set({ messages: [...history, answer], running: true });
    const update = (patch: Partial<ChatMessage>) =>
      set({ messages: get().messages.map((m) => (m.id === answer.id ? { ...m, ...patch } : m)) });
    try {
      let page: ChatPage | null = null;
      const target = get().includePage ? sharablePage() : 'none';
      if (typeof target === 'object') {
        const full = await backend.getPage(target.id);
        // Même Markdown que l'export : une image en pièce jointe y est incorporée, comme une
        // image `data:` l'a toujours été (ADR 0020). `chatRequest` ne garde que le début.
        const content = await withAttachmentImages(full.content);
        page = { title: target.title, markdown: docToMarkdown(target.title, content) };
      }
      const request = chatRequest(history, page);
      const tools = get().toolsOn ? get().tools : null;
      if (tools?.supported && tools.tools.length) {
        // Outils des connecteurs (C4b.1) : conversation en plusieurs tours ; les lectures
        // partent d'elles-mêmes, chaque écriture attend l'accord (`pending`).
        if (!(await passesAiGuard(request))) throw new BackendError('cancelled');
        let streamed = '';
        let opId = '';
        current = {
          done: Promise.resolve({ text: '', cancelled: true }),
          cancel: () => {
            get().pending?.answer(false);
            if (opId) void backend.aiCancel(opId);
          },
        };
        const result = await runToolConversation([userMessage(request.prompt)], tools.tools, {
          converse: async (messages) => {
            opId = crypto.randomUUID();
            if (streamed) streamed += '\n\n';
            return backend.aiConverse(
              { opId, system: request.system + TOOLS_HINT, messages, tools: true, maxTokens: 4096 },
              (chunk) => {
                streamed += chunk;
                update({ text: streamed });
              },
            );
          },
          run: (name, input, decision) => backend.aiToolRun(name, input, decision),
          confirm: (call, tool) =>
            new Promise<boolean>((resolve) =>
              set({
                pending: {
                  call,
                  tool,
                  answer: (accepted) => {
                    set({ pending: null });
                    resolve(accepted);
                  },
                },
              }),
            ),
          onActivity: (activity) => update({ tools: activity }),
          describe: describeError,
        });
        update({
          text: cleanAnswer(result.text),
          cancelled: result.cancelled,
          tools: result.activity,
        });
        return;
      }
      let received = '';
      const run = startCompletion(request, (chunk) => {
        received += chunk;
        update({ text: received });
      });
      current = run;
      const result = await run.done;
      update({ text: cleanAnswer(result.text || received), cancelled: result.cancelled });
    } catch (error) {
      update({ text: describeError(error), error: true });
    } finally {
      current = null;
      set({ running: false });
    }
  },

  stop() {
    current?.cancel();
  },

  clear() {
    current?.cancel();
    get().pending?.answer(false);
    set({ messages: [], running: false, pending: null });
  },
}));

interface ActionsStore {
  actions: PersonalAction[];
  loaded: boolean;
  load: () => Promise<void>;
  save: (actions: PersonalAction[]) => Promise<void>;
  add: (name: string, prompt: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

/** Actions personnelles (#7) : consignes enregistrées dans les réglages de l'appareil. */
export const usePersonalActions = create<ActionsStore>((set, get) => ({
  actions: [],
  loaded: false,
  async load() {
    const value = await backend.getSetting<unknown>(ACTIONS_KEY).catch(() => null);
    set({ actions: readPersonalActions(value), loaded: true });
  },
  async save(actions) {
    set({ actions });
    await backend.setSetting(ACTIONS_KEY, actions);
  },
  async add(name, prompt) {
    await get().save([...get().actions, { id: newId(), name: name.trim(), prompt: prompt.trim() }]);
  },
  async remove(id) {
    await get().save(get().actions.filter((a) => a.id !== id));
  },
}));
