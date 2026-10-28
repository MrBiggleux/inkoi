import type { Editor } from '@tiptap/core';
import { Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { AI_ACTIONS, runAiAction, type AiActionId } from '@/lib/ai';
import { useUiStore } from '@/store/ui';
import { describeError } from '@/lib/backend';

type State =
  | { status: 'idle' }
  | { status: 'loading'; label: string }
  | { status: 'done'; text: string; from: number; to: number }
  | { status: 'error'; message: string };

/** Transforme du texte brut en paragraphes insérables dans l'éditeur. */
function toParagraphs(text: string) {
  return text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => ({ type: 'paragraph', content: [{ type: 'text', text: chunk }] }));
}

export function AiSelectionMenu({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ status: 'idle' });
  const openSettings = useUiStore((s) => s.openSettings);

  const run = async (id: AiActionId, label: string) => {
    const { from, to } = editor.state.selection;
    const text = editor.state.doc.textBetween(from, to, '\n');
    setState({ status: 'loading', label });
    try {
      const result = await runAiAction(id, text);
      setState({ status: 'done', text: result.text, from, to });
    } catch (error) {
      setState({ status: 'error', message: describeError(error) });
    }
  };

  const close = () => {
    setOpen(false);
    setState({ status: 'idle' });
  };

  return (
    <div className="ai-menu">
      <button className="ai-trigger" onClick={() => setOpen((o) => !o)}>
        <Sparkles size={14} /> IA
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className="ai-popover"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
          >
            {state.status === 'idle' &&
              AI_ACTIONS.map((a) => (
                <button key={a.id} className="menu-item" onClick={() => run(a.id, a.label)}>
                  {a.label}
                </button>
              ))}
            {state.status === 'loading' && <p className="ai-loading">{state.label}…</p>}
            {state.status === 'error' && (
              <div className="ai-result">
                <p className="ai-error">{state.message}</p>
                <div className="row">
                  <button className="btn small" onClick={() => openSettings('ai')}>
                    Configurer l'IA
                  </button>
                  <button className="btn small ghost" onClick={close}>
                    Fermer
                  </button>
                </div>
              </div>
            )}
            {state.status === 'done' && (
              <div className="ai-result">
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
                    Remplacer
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
                    Insérer après
                  </button>
                  <button className="btn small ghost" onClick={close}>
                    Ignorer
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
