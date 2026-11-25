import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { create } from 'zustand';
import {
  answerBlocks,
  applyRuns,
  pageRequest,
  pageRuns,
  type PageAiAction,
  type PageRun,
} from '@/features/ai/pageAi';
import { describeError, t } from '@/i18n';
import { startCompletion, type AiRun } from '@/lib/ai';
import { keepVersion } from '@/lib/versions';

interface PageAiStore {
  /** Action demandée depuis le menu d'une page, prise par son éditeur une fois ouvert. */
  requested: { pageId: string; kind: 'translate' | 'format' } | null;
  pageId: string | null;
  action: PageAiAction | null;
  status: 'idle' | 'choosing' | 'running' | 'done' | 'error';
  done: number;
  total: number;
  /** Blocs avec du texte gardés tels quels (contenu enrichi). */
  kept: number;
  /** Morceaux remplacés à la fin. */
  applied: number;
  error: string | null;
  request: (pageId: string, kind: 'translate' | 'format') => void;
  /** Le panneau prend la demande : choix de la langue, ou départ direct. */
  take: (pageId: string) => 'translate' | 'format' | null;
  choose: (pageId: string) => void;
  start: (editor: Editor, pageId: string, action: PageAiAction) => Promise<void>;
  stop: () => void;
  close: () => void;
}

let current: AiRun | null = null;
let stopped = false;

/**
 * « Traduire la page » et « Mettre en forme » (#104) : un morceau à la fois, la page en lecture
 * seule pendant ce temps (les réponses remplacent des blocs précis). Arrêter garde ce qui est
 * déjà traduit ; tout est appliqué en une transaction, donc un seul « Annuler ».
 */
export const usePageAi = create<PageAiStore>((set, get) => ({
  requested: null,
  pageId: null,
  action: null,
  status: 'idle',
  done: 0,
  total: 0,
  kept: 0,
  applied: 0,
  error: null,

  request(pageId, kind) {
    set({ requested: { pageId, kind } });
  },

  take(pageId) {
    const requested = get().requested;
    if (requested?.pageId !== pageId) return null;
    set({ requested: null });
    return requested.kind;
  },

  choose(pageId) {
    set({ pageId, action: null, status: 'choosing', error: null });
  },

  async start(editor, pageId, action) {
    get().stop();
    stopped = false;
    // Toute la page va changer : son état d'avant reste dans l'historique (V1.2).
    await keepVersion(pageId, 'before-ai');
    const { runs, kept } = pageRuns(editor);
    set({
      pageId,
      action,
      status: 'running',
      done: 0,
      total: runs.length,
      kept,
      applied: 0,
      error: null,
    });
    const results: { run: PageRun; blocks: PMNode[] | null }[] = [];
    const wasEditable = editor.isEditable;
    const startDoc = editor.state.doc;
    editor.setEditable(false);
    try {
      for (const run of runs) {
        if (stopped) break;
        const aiRun = startCompletion(pageRequest(action, run.markdown), () => undefined);
        current = aiRun;
        const answer = await aiRun.done;
        if (editor.isDestroyed) return;
        // Une réponse coupée par Arrêter n'est pas appliquée : un morceau à moitié traduit
        // perdrait la fin du texte.
        if (!answer.cancelled) results.push({ run, blocks: answerBlocks(editor, answer.text) });
        set({ done: get().done + 1 });
      }
    } catch (error) {
      set({ status: 'error', error: describeError(error) });
    } finally {
      current = null;
      if (!editor.isDestroyed) {
        editor.setEditable(wasEditable);
        // Page changée entre-temps (synchronisation depuis un autre appareil) : les positions ne
        // tiennent plus, rien n'est appliqué plutôt que de remplacer le mauvais texte.
        const changed = !editor.state.doc.eq(startDoc);
        if (changed) set({ status: 'error', error: t('ai.page.changed') });
        const applied = changed ? 0 : applyRuns(editor, results);
        if (get().status === 'running') set({ status: 'done', applied });
        else set({ applied });
      }
    }
  },

  stop() {
    stopped = true;
    current?.cancel();
  },

  close() {
    get().stop();
    set({
      pageId: null,
      action: null,
      status: 'idle',
      done: 0,
      total: 0,
      kept: 0,
      applied: 0,
      error: null,
    });
  },
}));
