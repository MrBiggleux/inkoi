import type { Editor } from '@tiptap/core';
import { Sparkles, Square } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import {
  AI_ACTIONS,
  providerName,
  runAiAction,
  runAiInstruction,
  withoutThinking,
  type AiRun,
} from '@/lib/ai';
import { describeError, useT } from '@/i18n';
import { useAi } from '@/store/ai';
import { useReview } from '@/store/review';
import { useUiStore } from '@/store/ui';
import { AiProviderMark } from './AiProviderMark';
import { AiWritePanel } from './AiWritePanel';

type State =
  | { status: 'idle' }
  /** Réponse en cours : le texte s'affiche au fil de l'eau. */
  | { status: 'running'; label: string; text: string }
  | { status: 'done'; text: string; cancelled: boolean; from: number; to: number }
  | { status: 'error'; message: string };

/** Transforme du texte brut en paragraphes insérables dans l'éditeur. */
function toParagraphs(text: string) {
  return text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => ({ type: 'paragraph', content: [{ type: 'text', text: chunk }] }));
}

/**
 * Menu IA de la barre de sélection : actions prêtes à l'emploi et consigne libre (« Demander à
 * l'IA »), réponse en flux, puis Remplacer / Insérer après / Ignorer. Absent tant que l'IA
 * n'est pas activée dans les réglages.
 */
export function AiSelectionMenu({ editor, pageId }: { editor: Editor; pageId?: string }) {
  const t = useT();
  const provider = useAi((s) => s.config?.provider);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ status: 'idle' });
  const openSettings = useUiStore((s) => s.openSettings);
  // Astuce React : une ref garde la demande en cours sans redessiner le menu ; elle sert à
  // l'arrêter (bouton, fermeture, démontage du composant).
  const current = useRef<AiRun | null>(null);
  useEffect(() => {
    return () => current.current?.cancel();
  }, []);

  /** Lance une demande sur le texte choisi ; `start` choisit l'action ou la consigne. */
  const run = async (
    label: string,
    start: (text: string, onText: (chunk: string) => void) => AiRun,
  ) => {
    const { from, to } = editor.state.selection;
    const text = editor.state.doc.textBetween(from, to, '\n');
    let received = '';
    setState({ status: 'running', label, text: '' });
    const aiRun = start(text, (chunk) => {
      received += chunk;
      setState({ status: 'running', label, text: received });
    });
    current.current = aiRun;
    try {
      const result = await aiRun.done;
      if (current.current !== aiRun) return;
      setState({
        status: 'done',
        text: withoutThinking(result.text || received).trim(),
        cancelled: result.cancelled,
        from,
        to,
      });
    } catch (error) {
      if (current.current === aiRun) setState({ status: 'error', message: describeError(error) });
    } finally {
      if (current.current === aiRun) current.current = null;
    }
  };

  const stop = () => current.current?.cancel();

  const close = () => {
    current.current?.cancel();
    current.current = null;
    setOpen(false);
    setState({ status: 'idle' });
  };

  if (!provider) return null;

  return (
    <div className="ai-menu">
      <span className="separator" />
      <button className="ai-trigger" onClick={() => setOpen((o) => !o)}>
        <Sparkles size={14} /> {t('ai.menu.trigger')}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className="ai-popover"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
          >
            {state.status === 'idle' && (
              <>
                <div className="ai-provider faint">
                  <AiProviderMark provider={provider} size={13} /> {providerName(provider, t)}
                </div>
                <AiWritePanel
                  onWrite={(instruction) =>
                    run(t('ai.menu.writing'), (text, onText) =>
                      runAiInstruction(instruction, text, onText),
                    )
                  }
                />
                <div className="menu-separator" />
                {pageId && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      // Propositions une à une dans la page (#103), pas de réponse dans ce menu.
                      const { from, to } = editor.state.selection;
                      close();
                      void useReview.getState().start(editor, pageId, { from, to });
                    }}
                  >
                    {t('ai.review.menu')}
                  </button>
                )}
                {AI_ACTIONS.map((a) => (
                  <button
                    key={a.id}
                    className="menu-item"
                    onClick={() => run(a.label, (text, onText) => runAiAction(a.id, text, onText))}
                  >
                    {a.label}
                  </button>
                ))}
              </>
            )}
            {state.status === 'running' && (
              <div className="ai-result" aria-live="polite" aria-busy="true">
                <p className="ai-loading">{state.label}…</p>
                {withoutThinking(state.text) && (
                  <p className="ai-text">{withoutThinking(state.text)}</p>
                )}
                <div className="row">
                  <button className="btn small" onClick={stop} autoFocus>
                    <Square size={12} /> {t('ai.menu.stop')}
                  </button>
                </div>
              </div>
            )}
            {state.status === 'error' && (
              <div className="ai-result">
                <p className="ai-error">{state.message}</p>
                <div className="row">
                  <button className="btn small" onClick={() => openSettings('ai')}>
                    {t('ai.menu.configure')}
                  </button>
                  <button className="btn small ghost" onClick={close}>
                    {t('ai.menu.close')}
                  </button>
                </div>
              </div>
            )}
            {state.status === 'done' && (
              <div className="ai-result">
                {state.cancelled && <p className="ai-note">{t('ai.menu.interrupted')}</p>}
                <p className="ai-text">{state.text}</p>
                <div className="row">
                  <button
                    className="btn small primary"
                    onClick={() => {
                      editor
                        .chain()
                        .focus()
                        .insertContentAt(
                          { from: state.from, to: state.to },
                          toParagraphs(state.text),
                        )
                        .run();
                      close();
                    }}
                  >
                    {t('ai.menu.replace')}
                  </button>
                  <button
                    className="btn small"
                    onClick={() => {
                      editor
                        .chain()
                        .focus()
                        .insertContentAt(state.to, toParagraphs(state.text))
                        .run();
                      close();
                    }}
                  >
                    {t('ai.menu.insertAfter')}
                  </button>
                  <button className="btn small ghost" onClick={close}>
                    {t('ai.menu.ignore')}
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
