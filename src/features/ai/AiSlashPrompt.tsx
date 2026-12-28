import type { Editor } from '@tiptap/core';
import { FileText, Sparkles, Square } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  cleanAnswer,
  PAGE_PROMPTS,
  providerName,
  runAiWrite,
  withoutThinking,
  type AiRun,
} from '@/lib/ai';
import { keepInside } from '@/lib/keepInside';
import { describeError, useT, type MessageKey } from '@/i18n';
import { useAi, useAiPrompt } from '@/store/ai';
import { useUiStore } from '@/store/ui';
import { AiProviderMark } from './AiProviderMark';
import './ai.css';
import { insertMarkdown, selectionMarkdown } from './aiText';

/** Débuts de consigne proposés : ils remplissent le champ, à compléter. */
const STARTERS: MessageKey[] = [
  'ai.slash.starters.outline',
  'ai.slash.starters.ideas',
  'ai.slash.starters.table',
  'ai.slash.starters.email',
];

/** Actions sur la page : libellé, consigne (`PAGE_PROMPTS` de `lib/ai`). */
const PAGE_ACTIONS = {
  summarize: 'ai.slash.summarizePage',
  continue: 'ai.slash.continuePage',
} as const satisfies Record<keyof typeof PAGE_PROMPTS, MessageKey>;

type State =
  | { status: 'idle' }
  | { status: 'running'; text: string }
  | { status: 'done'; text: string; cancelled: boolean }
  | { status: 'error'; message: string };

/**
 * Invite « / IA » (#21) : demander à l'IA d'écrire à l'endroit du curseur (un plan, une liste,
 * un tableau…), résumer la page ou la poursuivre. Rien de la page ne part sans un choix explicite
 * (case « Avec le contenu de la page » ou action sur la page) ; le journal verrouillé est refusé
 * par le garde commun (`setAiGuard`). La réponse arrive en flux, puis s'insère en blocs.
 */
export function AiSlashPrompt({ editor }: { editor: Editor }) {
  const t = useT();
  const at = useAiPrompt((s) => (s.editor === editor ? s.at : null));
  const pos = useAiPrompt((s) => s.pos);
  const closePrompt = useAiPrompt((s) => s.close);
  const provider = useAi((s) => s.config?.provider);
  const openSettings = useUiStore((s) => s.openSettings);
  const [instruction, setInstruction] = useState('');
  const [withPage, setWithPage] = useState(false);
  const [state, setState] = useState<State>({ status: 'idle' });
  const [lastRun, setLastRun] = useState<(() => void) | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // Astuce React : la demande en cours vit dans une ref (pas d'affichage à refaire) pour pouvoir
  // l'arrêter depuis un bouton, à la fermeture ou au démontage.
  const current = useRef<AiRun | null>(null);
  useEffect(() => {
    return () => current.current?.cancel();
  }, []);
  useLayoutEffect(() => {
    if (at) keepInside(box.current);
  }, [at, state.status]);

  const close = () => {
    current.current?.cancel();
    current.current = null;
    setState({ status: 'idle' });
    setInstruction('');
    setWithPage(false);
    closePrompt();
    editor.commands.focus();
  };

  if (!at || !provider) return null;

  const pageText = (to?: number) =>
    selectionMarkdown(
      editor,
      0,
      Math.min(to ?? editor.state.doc.content.size, editor.state.doc.content.size),
    );

  const start = (prompt: string, context: string | null) => {
    const go = async () => {
      let received = '';
      setState({ status: 'running', text: '' });
      const run = runAiWrite(prompt, context, (chunk) => {
        received += chunk;
        setState({ status: 'running', text: received });
      });
      current.current = run;
      try {
        const result = await run.done;
        if (current.current !== run) return;
        setState({
          status: 'done',
          text: cleanAnswer(result.text || received),
          cancelled: result.cancelled,
        });
      } catch (error) {
        if (current.current === run) setState({ status: 'error', message: describeError(error) });
      } finally {
        if (current.current === run) current.current = null;
      }
    };
    setLastRun(() => () => void go());
    void go();
  };

  const submit = () => {
    const text = instruction.trim();
    if (text) start(text, withPage ? pageText() : null);
  };

  const insert = (text: string) => {
    // Ligne vide où la commande a été tapée : remplacée par la réponse ; sinon, insérée au curseur.
    const $pos = editor.state.doc.resolve(Math.min(pos, editor.state.doc.content.size));
    const empty = $pos.parent.isTextblock && $pos.parent.content.size === 0 && $pos.depth > 0;
    const from = empty ? $pos.before() : $pos.pos;
    const to = empty ? $pos.after() : $pos.pos;
    insertMarkdown(editor, from, to, text);
    close();
  };

  // Portail : dans le volet d'une fiche, `position: fixed` serait faussé (voir `TableGridHost`).
  return createPortal(
    <div
      ref={box}
      className="ai-slash"
      role="dialog"
      aria-label={t('ai.slash.title')}
      style={{ left: at.left, top: at.top }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="ai-provider faint">
        <AiProviderMark provider={provider} size={13} /> {providerName(provider, t)}
      </div>
      {state.status === 'idle' && (
        <>
          <textarea
            ref={field}
            className="input ai-slash-field"
            autoFocus
            rows={2}
            value={instruction}
            placeholder={t('ai.slash.placeholder')}
            aria-label={t('ai.slash.title')}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="ai-slash-row">
            <label className="ai-slash-check">
              <input
                type="checkbox"
                checked={withPage}
                onChange={(e) => setWithPage(e.target.checked)}
              />
              {t('ai.slash.withPage')}
            </label>
            <span className="spacer" />
            <button className="btn small primary" disabled={!instruction.trim()} onClick={submit}>
              <Sparkles size={13} aria-hidden /> {t('ai.slash.write')}
            </button>
          </div>
          <div className="ai-slash-starters" role="group" aria-label={t('ai.slash.starters.label')}>
            {STARTERS.map((key) => (
              <button
                key={key}
                type="button"
                className="chip"
                // Souris : le champ garde le focus (la frappe qui suit y arrive).
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setInstruction(t(key));
                  requestAnimationFrame(() => {
                    const el = field.current;
                    el?.focus();
                    el?.setSelectionRange(el.value.length, el.value.length);
                  });
                }}
              >
                {t(key)}
              </button>
            ))}
          </div>
          <div className="menu-separator" />
          {(Object.keys(PAGE_ACTIONS) as (keyof typeof PAGE_ACTIONS)[]).map((id) => (
            <button
              key={id}
              className="menu-item"
              onClick={() =>
                start(PAGE_PROMPTS[id], id === 'continue' ? pageText(pos) : pageText())
              }
            >
              <FileText size={13} aria-hidden /> {t(PAGE_ACTIONS[id])}
            </button>
          ))}
          <p className="faint ai-slash-note">{t('ai.slash.privacy')}</p>
        </>
      )}
      {state.status === 'running' && (
        <div className="ai-result" aria-live="polite" aria-busy="true">
          <p className="ai-loading">{t('ai.menu.writing')}…</p>
          {withoutThinking(state.text) && <p className="ai-text">{withoutThinking(state.text)}</p>}
          <div className="row">
            <button className="btn small" autoFocus onClick={() => current.current?.cancel()}>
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
              autoFocus
              disabled={!state.text}
              onClick={() => insert(state.text)}
            >
              {t('ai.slash.insert')}
            </button>
            {lastRun && (
              <button className="btn small" onClick={lastRun}>
                {t('ai.slash.retry')}
              </button>
            )}
            <button className="btn small ghost" onClick={close}>
              {t('ai.menu.ignore')}
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
