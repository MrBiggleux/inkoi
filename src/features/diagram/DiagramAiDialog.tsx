import type { JSONContent } from '@tiptap/core';
import { CheckSquare, ListTree, RotateCcw, Sparkles, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { AiProviderMark } from '@/features/ai/AiProviderMark';
import { describeError, useT } from '@/i18n';
import { providerName, startCompletion, type AiRun } from '@/lib/ai';
import { isEngineError } from '@/lib/backend/errors';
import { shortcutText } from '@/lib/shortcuts';
import { useAi } from '@/store/ai';
import { useUiStore } from '@/store/ui';
import {
  completeRequest,
  diagramOutline,
  diagramTasks,
  generateRequest,
  outlineDocument,
  parseCompletion,
  parseGenerated,
  tasksDocument,
  aiTabs,
  type AiTab,
  type DiagramKind,
  type OutlineItem,
} from './diagramAi';
import type { DiagramContent } from './model';
import { diagramSvg } from './svg';
import './diagramAi.css';

export type TransformKind = 'outline' | 'tasks';

type Run =
  | { status: 'idle' }
  | { status: 'running'; text: string }
  | { status: 'done'; diagram: DiagramContent; added: number | null }
  | { status: 'error'; message: string };

/**
 * Assistant du diagramme (#125) : générer une carte mentale ou un logigramme depuis un texte,
 * compléter le diagramme, le transformer en plan ou en tâches. Rien ne s'applique sans passer
 * par l'aperçu : la proposition se dessine ici (même rendu SVG que le bloc diagramme), puis
 * Insérer / Appliquer la pose en un seul pas d'historique. Générer et compléter envoient au
 * fournisseur affiché le seul texte choisi (ou les textes des formes) ; transformer se fait
 * sur l'appareil, sans IA.
 */
export function DiagramAiDialog({
  diagram,
  source = '',
  tab: initialTab,
  replaces,
  transformLabel,
  onApply,
  onTransform,
  onClose,
}: {
  /** Diagramme ouvert ; `null` depuis une sélection de texte (générer seulement). */
  diagram: DiagramContent | null;
  /** Texte de départ (sélection). */
  source?: string;
  tab?: AiTab;
  /** Générer remplace le diagramme ouvert (sinon : insertion d'un nouveau). */
  replaces?: boolean;
  /** Libellé du bouton de transformation (« Créer la page », « Insérer sous le diagramme »). */
  transformLabel?: string;
  onApply: (diagram: DiagramContent) => void;
  onTransform?: (kind: TransformKind, content: JSONContent) => void;
  onClose: () => void;
}) {
  const t = useT();
  const provider = useAi((s) => s.config?.provider);
  const openSettings = useUiStore((s) => s.openSettings);
  const tabs = aiTabs(diagram).filter((tab) => tab !== 'transform' || onTransform);
  const [tab, setTab] = useState<AiTab>(
    initialTab && tabs.includes(initialTab) ? initialTab : tabs[0],
  );
  const [kind, setKind] = useState<DiagramKind>(
    diagram?.mode === 'flow' || diagram?.mode === 'org' ? 'flow' : 'mindmap',
  );
  const [text, setText] = useState(source);
  const [hint, setHint] = useState('');
  const [run, setRun] = useState<Run>({ status: 'idle' });
  const [transform, setTransform] = useState<TransformKind>('outline');
  const current = useRef<AiRun | null>(null);
  // Fermer la fenêtre (ou changer d'onglet) arrête la demande en cours.
  useEffect(() => {
    return () => current.current?.cancel();
  }, []);

  const busy = run.status === 'running';
  const name = provider ? providerName(provider, t) : '';

  const start = async () => {
    if (!provider || busy) return;
    const generate = tab === 'generate';
    if (generate && !text.trim()) return;
    const request = generate ? generateRequest(kind, text.trim()) : completeRequest(diagram!, hint);
    let received = '';
    setRun({ status: 'running', text: '' });
    const aiRun = startCompletion(request, (chunk) => {
      received += chunk;
      setRun({ status: 'running', text: received });
    });
    current.current = aiRun;
    try {
      const result = await aiRun.done;
      if (current.current !== aiRun) return;
      if (result.cancelled) return setRun({ status: 'idle' });
      const answer = result.text || received;
      if (generate) {
        const proposal = parseGenerated(kind, answer, t('diagram.mindmap.central'));
        setRun(
          proposal
            ? { status: 'done', diagram: proposal, added: null }
            : { status: 'error', message: t('diagram.ai.unreadable') },
        );
      } else {
        const done = parseCompletion(diagram!, answer);
        setRun(
          !done
            ? { status: 'error', message: t('diagram.ai.unreadable') }
            : done.added
              ? { status: 'done', diagram: done.diagram, added: done.added }
              : { status: 'error', message: t('diagram.ai.nothingAdded') },
        );
      }
    } catch (error) {
      if (current.current !== aiRun) return;
      setRun(
        isEngineError(error) && error.code === 'cancelled'
          ? { status: 'idle' }
          : { status: 'error', message: describeError(error) },
      );
    } finally {
      if (current.current === aiRun) current.current = null;
    }
  };

  const stop = () => current.current?.cancel();

  const choose = (next: AiTab) => {
    stop();
    current.current = null;
    setRun({ status: 'idle' });
    setTab(next);
  };

  // Transformation : calculée sur l'appareil, montrée avant la création.
  const outline = useMemo(() => (diagram ? diagramOutline(diagram) : []), [diagram]);
  const tasks = useMemo(() => (diagram ? diagramTasks(diagram) : []), [diagram]);
  const transformEmpty = transform === 'outline' ? !outline.length : !tasks.length;

  const preview = useMemo(
    () => (run.status === 'done' ? diagramSvg(run.diagram, 'theme') : null),
    [run],
  );

  const footer =
    tab === 'transform' ? (
      <>
        <button type="button" className="btn" onClick={onClose}>
          {t('common.kit.cancel')}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={transformEmpty}
          onClick={() => {
            onTransform?.(
              transform,
              transform === 'outline' ? outlineDocument(outline) : tasksDocument(tasks),
            );
            onClose();
          }}
        >
          {transformLabel ?? t('diagram.ai.transform.create')}
        </button>
      </>
    ) : busy ? (
      <button type="button" className="btn" onClick={stop}>
        <Square size={13} aria-hidden /> {t('diagram.ai.stop')}
      </button>
    ) : (
      <>
        <button type="button" className="btn" onClick={onClose}>
          {t('common.kit.cancel')}
        </button>
        {run.status === 'done' ? (
          <>
            <button type="button" className="btn" onClick={() => void start()}>
              <RotateCcw size={13} aria-hidden /> {t('diagram.ai.again')}
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                onApply(run.diagram);
                onClose();
              }}
            >
              {tab === 'complete'
                ? t('diagram.ai.apply')
                : replaces
                  ? t('diagram.ai.replace')
                  : t('diagram.ai.insert')}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={!provider || (tab === 'generate' && !text.trim())}
            onClick={() => void start()}
          >
            <Sparkles size={14} aria-hidden /> {t('diagram.ai.run')}
          </button>
        )}
      </>
    );

  return (
    <Modal
      open
      onClose={busy ? stop : onClose}
      title={t('diagram.ai.title')}
      closeLabel={t('common.close')}
      className="dg-ai-dialog"
      width={720}
      footer={footer}
    >
      <div className="modal-body dg-ai">
        {tabs.length > 1 && (
          <div className="dg-ai-tabs" role="tablist" aria-label={t('diagram.ai.title')}>
            {tabs.map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                className={`dg-ai-tab${tab === value ? ' is-active' : ''}`}
                onClick={() => choose(value)}
              >
                {t(`diagram.ai.tabs.${value}`)}
              </button>
            ))}
          </div>
        )}

        {tab !== 'transform' &&
          (provider ? (
            <p className="dg-ai-provider">
              <AiProviderMark provider={provider} size={16} />
              <span>
                {t(tab === 'generate' ? 'diagram.ai.sent' : 'diagram.ai.sentDiagram', {
                  provider: name,
                })}
              </span>
            </p>
          ) : (
            <p className="dg-ai-provider">
              <span>{t('diagram.ai.noAi')}</span>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  onClose();
                  openSettings('ai');
                }}
              >
                {t('diagram.ai.openSettings')}
              </button>
            </p>
          ))}

        {tab === 'generate' && (
          <>
            <fieldset className="dg-ai-kinds" disabled={busy}>
              <legend>{t('diagram.ai.kind')}</legend>
              {(['mindmap', 'flow'] as const).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="dg-ai-kind"
                    checked={kind === value}
                    onChange={() => {
                      setKind(value);
                      setRun({ status: 'idle' });
                    }}
                  />
                  <span>{t(`diagram.ai.kinds.${value}`)}</span>
                </label>
              ))}
            </fieldset>
            <label className="dg-ai-field">
              <span>{t('diagram.ai.source')}</span>
              <textarea
                value={text}
                rows={run.status === 'idle' ? 8 : 3}
                placeholder={t('diagram.ai.sourceHint')}
                disabled={busy}
                autoFocus={!source}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
          </>
        )}

        {tab === 'complete' && (
          <label className="dg-ai-field">
            <span>{t('diagram.ai.hint')}</span>
            <input
              type="text"
              value={hint}
              placeholder={t('diagram.ai.hintPlaceholder')}
              disabled={busy}
              autoFocus
              onChange={(e) => setHint(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void start();
              }}
            />
          </label>
        )}

        {tab !== 'transform' && run.status === 'running' && (
          <div className="dg-ai-stream" role="status" aria-live="polite">
            <span className="dg-ai-running">{t('diagram.ai.running')}</span>
            {run.text && <pre>{run.text}</pre>}
          </div>
        )}
        {tab !== 'transform' && run.status === 'error' && (
          <p className="dg-ai-error" role="alert">
            {run.message}
          </p>
        )}
        {tab !== 'transform' && run.status === 'done' && preview && (
          <figure className="dg-ai-preview">
            <figcaption>
              {t('diagram.ai.preview')}
              {run.added !== null && (
                <span className="dg-ai-added">{t('diagram.ai.added', { count: run.added })}</span>
              )}
            </figcaption>
            {/* SVG produit par `diagramSvg` : textes échappés, ni script ni ressource extérieure. */}
            <div
              className="dg-ai-svg"
              role="img"
              aria-label={t('diagram.ai.preview')}
              dangerouslySetInnerHTML={{ __html: preview.svg }}
            />
            {tab === 'generate' && replaces && (
              <p className="hint">
                {t('diagram.ai.replaceHint', { undo: shortcutText('undo', t) })}
              </p>
            )}
          </figure>
        )}

        {tab === 'transform' && (
          <>
            <fieldset className="dg-ai-kinds">
              <legend>{t('diagram.ai.transform.as')}</legend>
              {(['outline', 'tasks'] as const).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="dg-ai-transform"
                    checked={transform === value}
                    onChange={() => setTransform(value)}
                  />
                  <span>
                    {value === 'outline' ? (
                      <ListTree size={14} aria-hidden />
                    ) : (
                      <CheckSquare size={14} aria-hidden />
                    )}{' '}
                    {t(`diagram.ai.transform.${value}`)}
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="hint">{t('diagram.ai.transform.local')}</p>
            <figure className="dg-ai-preview">
              <figcaption>{t('diagram.ai.preview')}</figcaption>
              {transformEmpty ? (
                <p className="hint">{t('diagram.ai.transform.none')}</p>
              ) : transform === 'outline' ? (
                <OutlinePreview items={outline} />
              ) : (
                <ul className="dg-ai-tasks">
                  {tasks.map((task, i) => (
                    <li key={i}>
                      <Square size={13} aria-hidden /> {task}
                    </li>
                  ))}
                </ul>
              )}
            </figure>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Aperçu du plan : titres pour les branches du premier niveau, listes en dessous. */
function OutlinePreview({ items }: { items: OutlineItem[] }) {
  const sections = items.length === 1 && items[0].children.length ? items[0].children : items;
  const list = (children: OutlineItem[]) => (
    <ul>
      {children.map((child, i) => (
        <li key={i}>
          {child.text}
          {child.children.length > 0 && list(child.children)}
        </li>
      ))}
    </ul>
  );
  if (sections.every((s) => !s.children.length))
    return (
      <ol className="dg-ai-outline">
        {sections.map((s, i) => (
          <li key={i}>{s.text}</li>
        ))}
      </ol>
    );
  return (
    <div className="dg-ai-outline">
      {sections.map((s, i) => (
        <section key={i}>
          <h4>{s.text}</h4>
          {s.children.length > 0 && list(s.children)}
        </section>
      ))}
    </div>
  );
}
