import { BookA, Copy, Loader2, Superscript, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Popover } from '@/components/Popover';
import { currentLocale, describeError, useT } from '@/i18n';
import {
  cachedDefinition,
  definitionKey,
  definitionNote,
  parseDefinition,
  rememberDefinition,
  runDefinition,
  type Definition,
} from '@/lib/ai/define';
import { isEngineError } from '@/lib/backend';
import { useDefinition, type DefinitionRequest } from '@/store/definition';
import { toast } from '@/store/toasts';
import './definition.css';

type State =
  | { status: 'loading' }
  | { status: 'done'; definition: Definition }
  | { status: 'error'; message: string };

/**
 * Bulle de définition (« Définir », menu du correcteur, menu IA ou {key:define}) : la réponse de
 * l'IA pour l'expression choisie, dans la langue de l'interface. Les synonymes remplacent
 * l'expression d'un clic ; « Insérer en note » ajoute la définition en note de bas de page.
 * Une seule bulle à la fois, montée une fois dans l'application.
 */
export function DefinitionPopover() {
  const request = useDefinition((s) => s.request);
  if (!request) return null;
  // Astuce React : la clé remonte le composant à chaque nouvelle demande ; l'état (réponse,
  // erreur) repart de zéro sans effet de remise à zéro.
  return (
    <DefinitionBubble key={`${request.from}:${request.to}:${request.term}`} request={request} />
  );
}

function DefinitionBubble({ request }: { request: DefinitionRequest }) {
  const t = useT();
  const close = useDefinition((s) => s.close);
  const [anchorEl, setAnchorEl] = useState<HTMLSpanElement | null>(null);
  const language = currentLocale();
  const key = definitionKey(request.term, request.context, language);
  const [state, setState] = useState<State>(() => {
    const cached = cachedDefinition(key);
    return cached ? { status: 'done', definition: cached } : { status: 'loading' };
  });

  useEffect(() => {
    if (cachedDefinition(key)) return;
    let received = '';
    const run = runDefinition(request.term, request.context, language, (chunk) => {
      received += chunk;
    });
    let live = true;
    run.done
      .then((result) => {
        if (!live) return;
        const definition = parseDefinition(result.text || received, request.term);
        if (!definition.senses.length) {
          setState({ status: 'error', message: t('ai.define.empty') });
          return;
        }
        if (!result.cancelled) rememberDefinition(key, definition);
        setState({ status: 'done', definition });
      })
      .catch((error: unknown) => {
        if (!live) return;
        if (isEngineError(error) && error.code === 'cancelled') close();
        else setState({ status: 'error', message: describeError(error) });
      });
    return () => {
      live = false;
      run.cancel();
    };
  }, [key, request.term, request.context, language, t, close]);

  const finish = () => {
    close();
    request.view.focus();
  };

  /** L'expression est-elle toujours là où elle était ? (le document a pu changer) */
  const stillThere = () => {
    const { doc } = request.view.state;
    return (
      request.to <= doc.content.size &&
      doc.textBetween(request.from, request.to, ' ').replace(/\s+/g, ' ').trim() === request.term
    );
  };

  const replaceBy = (synonym: string) => {
    if (!stillThere()) return toast(t('ai.define.moved'), 'error');
    const { view } = request;
    view.dispatch(view.state.tr.insertText(synonym, request.from, request.to).scrollIntoView());
    finish();
  };

  const insertNote = (definition: Definition) => {
    if (!stillThere()) return toast(t('ai.define.moved'), 'error');
    const { view } = request;
    const type = view.state.schema.nodes.footnote;
    if (!type) return;
    const node = type.create({
      content: [{ type: 'text', text: definitionNote(definition) }],
    });
    view.dispatch(view.state.tr.insert(request.to, node).scrollIntoView());
    toast(t('ai.define.noteAdded'), 'success');
    finish();
  };

  const copy = async (definition: Definition) => {
    await navigator.clipboard.writeText(
      [definitionNote(definition), ...definition.senses.slice(1)].join('\n'),
    );
    toast(t('ai.define.copied'), 'success');
  };

  const canNote = !!request.view.state.schema.nodes.footnote && request.view.editable;

  return (
    <>
      {/* Repère invisible posé sur l'expression : la bulle s'y accroche. */}
      <span
        ref={setAnchorEl}
        className="definition-anchor"
        style={{
          left: request.rect.left,
          top: request.rect.top,
          width: request.rect.width,
          height: request.rect.height,
        }}
        aria-hidden
      />
      <Popover anchor={anchorEl} onClose={finish} className="definition-popover">
        <div
          role="dialog"
          aria-label={t('ai.define.title', { term: request.term })}
          className="definition"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              finish();
            }
          }}
        >
          <header>
            <BookA size={15} aria-hidden />
            <strong>{state.status === 'done' ? state.definition.lemma : request.term}</strong>
            {state.status === 'done' && state.definition.partOfSpeech && (
              <em className="definition-pos">{state.definition.partOfSpeech}</em>
            )}
            <button
              type="button"
              className="icon-btn small"
              aria-label={t('ai.define.close')}
              autoFocus={request.keyboard && state.status !== 'done'}
              onClick={finish}
            >
              <X size={14} aria-hidden />
            </button>
          </header>
          {state.status === 'loading' && (
            <p className="definition-loading" aria-live="polite">
              <Loader2 size={14} className="spin" aria-hidden /> {t('ai.define.loading')}
            </p>
          )}
          {state.status === 'error' && (
            <p className="ai-error" role="alert">
              {state.message}
            </p>
          )}
          {state.status === 'done' && (
            <>
              <ol className="definition-senses" aria-live="polite">
                {state.definition.senses.map((sense, i) => (
                  <li key={i}>{sense}</li>
                ))}
              </ol>
              {state.definition.register && (
                <p className="definition-register">
                  {t('ai.define.register', { register: state.definition.register })}
                </p>
              )}
              {state.definition.synonyms.length > 0 && request.view.editable && (
                <div
                  className="definition-synonyms"
                  role="group"
                  aria-label={t('ai.define.synonyms')}
                >
                  <span>{t('ai.define.synonyms')}</span>
                  {state.definition.synonyms.map((synonym, i) => (
                    <button
                      key={synonym}
                      type="button"
                      className="chip"
                      title={t('ai.define.replaceBy', { synonym })}
                      autoFocus={request.keyboard && i === 0}
                      onClick={() => replaceBy(synonym)}
                    >
                      {synonym}
                    </button>
                  ))}
                </div>
              )}
              <div className="definition-actions">
                {canNote && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => insertNote(state.definition)}
                  >
                    <Superscript size={13} aria-hidden /> {t('ai.define.insertNote')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => void copy(state.definition)}
                >
                  <Copy size={13} aria-hidden /> {t('ai.define.copy')}
                </button>
              </div>
              <p className="definition-source faint">{t('ai.define.source')}</p>
            </>
          )}
        </div>
      </Popover>
    </>
  );
}
