import type { Editor } from '@tiptap/core';
import { create } from 'zustand';
import { batchSegments, parseReview, reviewRequest, reviewSegments } from '@/features/ai/review';
import { currentAnchors, reviewKey } from '@/features/ai/reviewPlugin';
import { describeError, LANGUAGES } from '@/i18n';
import { startCompletion, type AiRun } from '@/lib/ai';
import { useLanguageStore } from './language';

interface ReviewStore {
  /** Relecture demandée depuis le menu d'une page, lancée par son éditeur une fois ouvert. */
  requested: string | null;
  /** Page relue, ou `null`. */
  pageId: string | null;
  status: 'idle' | 'running' | 'done' | 'error';
  /** Demandes terminées sur le total (une page longue part en plusieurs fois). */
  batch: number;
  batches: number;
  error: string | null;
  request: (pageId: string) => void;
  start: (editor: Editor, pageId: string, range?: { from: number; to: number }) => Promise<void>;
  stop: () => void;
  /** Ferme le panneau et retire les propositions restantes. */
  close: (editor?: Editor | null) => void;
}

let current: AiRun | null = null;
let counter = 0;
const nextId = () => `r${++counter}`;

/**
 * « Relire et corriger » (#103) : demandes à l'IA et état du panneau. Rien ne part sans un clic
 * (menu de la page, barre de sélection) ; seul le texte des blocs choisis est envoyé.
 */
export const useReview = create<ReviewStore>((set, get) => ({
  requested: null,
  pageId: null,
  status: 'idle',
  batch: 0,
  batches: 0,
  error: null,

  request(pageId) {
    set({ requested: pageId });
  },

  async start(editor, pageId, range) {
    get().stop();
    const { state } = editor;
    const segments = reviewSegments(state.doc, range?.from, range?.to);
    const batches = batchSegments(segments);
    editor.view.dispatch(state.tr.setMeta(reviewKey, { type: 'start', anchors: segments }));
    set({
      requested: null,
      pageId,
      status: 'running',
      batch: 0,
      batches: batches.length,
      error: null,
    });
    // Nom de la langue de l'interface, pour les raisons données par le modèle.
    const language =
      LANGUAGES.find((l) => l.code === useLanguageStore.getState().language)?.name ?? 'English';
    for (const batch of batches) {
      const run = startCompletion(reviewRequest(batch, language), () => undefined);
      current = run;
      try {
        const answer = await run.done;
        if (current !== run || editor.isDestroyed) return;
        const wanted = new Set(batch.map((s) => s.i));
        // Positions actuelles des blocs : la page a pu changer pendant la demande.
        const live = currentAnchors(editor.state).filter((a) => wanted.has(a.i));
        const proposals = parseReview(answer.text, live, nextId);
        editor.view.dispatch(
          editor.state.tr
            .setMeta(reviewKey, { type: 'add', proposals })
            .setMeta('addToHistory', false),
        );
        set({ batch: get().batch + 1 });
        if (answer.cancelled) break;
      } catch (error) {
        if (current === run) set({ status: 'error', error: describeError(error) });
        return;
      }
    }
    current = null;
    set({ status: 'done' });
  },

  stop() {
    current?.cancel();
    current = null;
    if (get().status === 'running') set({ status: 'done' });
  },

  close(editor) {
    get().stop();
    if (editor && !editor.isDestroyed)
      editor.view.dispatch(
        editor.state.tr.setMeta(reviewKey, { type: 'clear' }).setMeta('addToHistory', false),
      );
    set({ pageId: null, status: 'idle', batch: 0, batches: 0, error: null });
  },
}));
