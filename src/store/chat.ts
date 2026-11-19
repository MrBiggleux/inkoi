import { create } from 'zustand';
import {
  chatRequest,
  isLockedJournal,
  readPersonalActions,
  type ChatMessage,
  type ChatPage,
  type PersonalAction,
} from '@/features/ai/chat';
import { docToMarkdown } from '@/features/export/markdown';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { cleanAnswer, startCompletion, type AiRun } from '@/lib/ai';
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

interface ChatStore {
  messages: ChatMessage[];
  running: boolean;
  /** Accord pour joindre la page ouverte à chaque question (désactivé par défaut). */
  includePage: boolean;
  setIncludePage: (on: boolean) => void;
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
        page = { title: target.title, markdown: docToMarkdown(target.title, full.content) };
      }
      let received = '';
      const run = startCompletion(chatRequest(history, page), (chunk) => {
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
    set({ messages: [], running: false });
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
