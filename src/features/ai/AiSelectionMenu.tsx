import type { Editor } from '@tiptap/core';
import { BookA, ChevronLeft, ListPlus, Sparkles, Square, Waypoints } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import {
  AI_ACTIONS,
  cleanAnswer,
  languageName,
  providerName,
  runAiAction,
  runAiInstruction,
  runAiTranslation,
  tasksFromAnswer,
  TRANSLATION_LANGUAGES,
  withoutThinking,
  type AiRun,
} from '@/lib/ai';
import { describeError, useLocale, useT } from '@/i18n';
import { useAi, useAiMenu } from '@/store/ai';
import { usePersonalActions } from '@/store/chat';
import { useReview } from '@/store/review';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { keepInView } from '@/lib/keepInside';
import { AiProviderMark } from './AiProviderMark';
import { AiWritePanel } from './AiWritePanel';
import { defineRange } from './define';
import { definableTerm } from '@/lib/ai/define';
import { addTasksToDatabase, insertMarkdown, selectionMarkdown, taskDatabases } from './aiText';

// Assistant du diagramme (#125) : chargé à la première demande (formes, rendu SVG, carte mentale).
const DiagramAiDialog = lazy(() =>
  import('@/features/diagram/DiagramAiDialog').then((m) => ({ default: m.DiagramAiDialog })),
);

type State =
  | { status: 'idle' }
  /** Choix de la langue de traduction. */
  | { status: 'languages' }
  /** Réponse en cours : le texte s'affiche au fil de l'eau. */
  | { status: 'running'; label: string; text: string }
  | {
      status: 'done';
      text: string;
      cancelled: boolean;
      from: number;
      to: number;
      /** Tâches extraites (« Extraire les tâches »), à ajouter à une base. */
      tasks: string[] | null;
    }
  | { status: 'error'; message: string };

/**
 * Menu IA de la barre de sélection : actions prêtes à l'emploi (améliorer, reformuler, résumer,
 * continuer, traduire, extraire les tâches) et consigne libre (« Demander à l'IA »), réponse en
 * flux avec Arrêter, puis Remplacer / Insérer après / Ignorer. Le texte choisi part en Markdown
 * et la réponse revient en blocs (#104). Le poignée d'un bloc l'ouvre sur ce bloc (`useAiMenu`).
 * Absent tant que l'IA n'est pas activée dans les réglages.
 */
export function AiSelectionMenu({ editor, pageId }: { editor: Editor; pageId?: string }) {
  const t = useT();
  const locale = useLocale();
  const provider = useAi((s) => s.config?.provider);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ status: 'idle' });
  // « Faire un diagramme » : texte choisi et position où poser le bloc proposé.
  const [diagramFrom, setDiagramFrom] = useState<{ text: string; at: number } | null>(null);
  const openSettings = useUiStore((s) => s.openSettings);
  // Mes actions (#7) : consignes enregistrées, en plus des actions prêtes à l'emploi.
  const personal = usePersonalActions((s) => s.actions);
  const personalLoaded = usePersonalActions((s) => s.loaded);
  useEffect(() => {
    if (open && !personalLoaded) void usePersonalActions.getState().load();
  }, [open, personalLoaded]);
  // Astuce React : une ref garde la demande en cours sans redessiner le menu ; elle sert à
  // l'arrêter (bouton, fermeture, démontage du composant).
  const current = useRef<AiRun | null>(null);
  useEffect(() => {
    return () => current.current?.cancel();
  }, []);
  // Le menu s'ouvre sous le bouton IA, aligné à sa droite : près de la marge gauche, il sortirait
  // de la zone de l'éditeur. Astuce React : `useLayoutEffect` le recale avant que l'écran ne soit
  // repeint, sans image intermédiaire mal placée.
  const popover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) keepInView(popover.current);
  }, [open, state.status]);

  // « Demander à l'IA » depuis la poignée d'un bloc : le bloc est déjà sélectionné.
  const openNonce = useAiMenu((s) => s.nonce);
  const seenNonce = useRef(openNonce);
  useEffect(() => {
    if (openNonce === seenNonce.current) return;
    seenNonce.current = openNonce;
    setOpen(true);
  }, [openNonce]);

  /** Lance une demande sur le texte choisi ; `start` choisit l'action ou la consigne. */
  const run = async (
    label: string,
    start: (text: string, onText: (chunk: string) => void) => AiRun,
    tasks = false,
  ) => {
    const { from, to } = editor.state.selection;
    const text = selectionMarkdown(editor, from, to);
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
      const answer = cleanAnswer(result.text || received);
      setState({
        status: 'done',
        text: answer,
        cancelled: result.cancelled,
        from,
        to,
        tasks: tasks ? tasksFromAnswer(answer) : null,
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
    <div
      className="ai-menu"
      // Échap ferme le menu, depuis le menu ou depuis son bouton, et rend le texte.
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          close();
          editor.commands.focus();
        }
      }}
    >
      <span className="separator" />
      <button
        type="button"
        className="ai-trigger"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Sparkles size={14} /> {t('ai.menu.trigger')}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={popover}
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
                {definableTerm(
                  editor.state.doc.textBetween(
                    editor.state.selection.from,
                    editor.state.selection.to,
                    ' ',
                  ),
                ) && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      // Bulle de définition (le mot ou l'expression et sa phrase seulement).
                      const { from, to } = editor.state.selection;
                      close();
                      defineRange(editor.view, from, to, true);
                    }}
                  >
                    <BookA size={13} aria-hidden /> {t('ai.define.menu')}
                  </button>
                )}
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
                <button
                  className="menu-item"
                  onClick={() => {
                    // Le bloc proposé se pose après le dernier bloc de la sélection.
                    const { from, to } = editor.state.selection;
                    const $to = editor.state.doc.resolve(to);
                    const at = $to.depth ? $to.after(1) : to;
                    const text = selectionMarkdown(editor, from, to);
                    close();
                    setDiagramFrom({ text, at });
                  }}
                >
                  <Waypoints size={13} aria-hidden /> {t('diagram.ai.selection')}
                </button>
                {AI_ACTIONS.map((a) => (
                  <button
                    key={a.id}
                    className="menu-item"
                    onClick={() =>
                      run(
                        a.label,
                        (text, onText) => runAiAction(a.id, text, onText),
                        a.id === 'todo',
                      )
                    }
                  >
                    {a.label}
                  </button>
                ))}
                <button className="menu-item" onClick={() => setState({ status: 'languages' })}>
                  {t('ai.actions.translateTo')}
                </button>
                {personal.length > 0 && <div className="menu-separator" />}
                {personal.map((a) => (
                  <button
                    key={a.id}
                    className="menu-item"
                    title={a.prompt}
                    onClick={() =>
                      run(a.name, (text, onText) => runAiInstruction(a.prompt, text, onText))
                    }
                  >
                    <Sparkles size={13} aria-hidden /> {a.name}
                  </button>
                ))}
              </>
            )}
            {state.status === 'languages' && (
              <div className="ai-languages" role="group" aria-label={t('ai.actions.translateTo')}>
                <button
                  className="menu-item"
                  autoFocus
                  onClick={() => setState({ status: 'idle' })}
                >
                  <ChevronLeft size={14} aria-hidden /> {t('ai.actions.translateTo')}
                </button>
                <div className="menu-separator" />
                {TRANSLATION_LANGUAGES.map((code) => {
                  const name = languageName(code, locale);
                  return (
                    <button
                      key={code}
                      className="menu-item"
                      onClick={() =>
                        run(t('ai.actions.translating', { language: name }), (text, onText) =>
                          runAiTranslation(code, text, onText),
                        )
                      }
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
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
                    autoFocus
                    onClick={() => {
                      insertMarkdown(editor, state.from, state.to, state.text);
                      close();
                    }}
                  >
                    {t('ai.menu.replace')}
                  </button>
                  <button
                    className="btn small"
                    onClick={() => {
                      // Après le bloc qui contient la fin de la sélection : une réponse en
                      // plusieurs blocs ne coupe pas le paragraphe en deux.
                      const $to = editor.state.doc.resolve(state.to);
                      const after = $to.depth ? $to.after(1) : state.to;
                      insertMarkdown(editor, after, after, state.text);
                      close();
                    }}
                  >
                    {t('ai.menu.insertAfter')}
                  </button>
                  <button className="btn small ghost" onClick={close}>
                    {t('ai.menu.ignore')}
                  </button>
                </div>
                {state.tasks && state.tasks.length > 0 && (
                  <TasksToDatabase tasks={state.tasks} onDone={close} />
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      {diagramFrom && (
        <Suspense fallback={null}>
          <DiagramAiDialog
            diagram={null}
            source={diagramFrom.text}
            onApply={(diagram) => {
              // Un seul pas d'historique : « Annuler » retire le bloc.
              editor
                .chain()
                .focus()
                .insertContentAt(diagramFrom.at, { type: 'diagram', attrs: { diagram } })
                .run();
            }}
            onClose={() => setDiagramFrom(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

/** Ajout des tâches extraites à une base (« Tâches » proposée d'abord). */
function TasksToDatabase({ tasks, onDone }: { tasks: string[]; onDone: () => void }) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const bases = useMemo(() => taskDatabases(pages), [pages]);
  const [target, setTarget] = useState(bases[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  if (!bases.length) return <p className="faint ai-note">{t('ai.tasks.noDatabase')}</p>;
  const base = bases.find((b) => b.id === target) ?? bases[0];
  return (
    <div className="ai-tasks">
      <span className="faint">{t('ai.tasks.count', { count: tasks.length })}</span>
      <div className="row">
        <Select<string>
          className="setting-select"
          aria-label={t('ai.tasks.database')}
          value={base.id}
          options={bases.map((b) => ({ value: b.id, label: b.title || t('common.untitled') }))}
          onChange={setTarget}
        />
        <button
          className="btn small"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const count = await addTasksToDatabase(base.id, tasks);
              toast(
                t('ai.tasks.added', { count, title: base.title || t('common.untitled') }),
                'success',
              );
              onDone();
            } catch (error) {
              toast(describeError(error), 'error');
              setBusy(false);
            }
          }}
        >
          <ListPlus size={13} aria-hidden /> {t('ai.tasks.add')}
        </button>
      </div>
    </div>
  );
}
