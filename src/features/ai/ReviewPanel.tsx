import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { Check, ChevronDown, ChevronUp, CheckCheck, Square, X } from 'lucide-react';
import { useEffect } from 'react';
import { useT } from '@/i18n';
import { useReview } from '@/store/review';
import type { ReviewProposal } from './review';
import { keepVersion } from '@/lib/versions';
import { reviewKey, reviewState } from './reviewPlugin';

/** Accepte des propositions en une seule transaction : un seul « Annuler » les retire toutes. */
function accept(editor: Editor, proposals: ReviewProposal[]) {
  const tr = editor.state.tr;
  // De la fin vers le début : les positions des suivantes restent justes.
  for (const p of [...proposals].sort((a, b) => b.from - a.from))
    tr.insertText(p.replacement, p.from, p.to);
  tr.setMeta(reviewKey, { type: 'remove', ids: proposals.map((p) => p.id) });
  editor.view.dispatch(tr);
}

const reject = (editor: Editor, ids: string[]) =>
  editor.view.dispatch(editor.state.tr.setMeta(reviewKey, { type: 'remove', ids }));

/**
 * Panneau de « Relire et corriger » (#103) : la proposition en cours (extrait, remplacement,
 * raison), Accepter, Refuser, précédente et suivante, puis Tout accepter ou Tout refuser. Les
 * propositions sont aussi montrées dans la page (`reviewPlugin.ts`).
 */
export function ReviewPanel({ editor, pageId }: { editor: Editor; pageId: string }) {
  const t = useT();
  const mine = useReview((s) => s.pageId === pageId);
  const requested = useReview((s) => s.requested === pageId);
  const status = useReview((s) => s.status);
  const batch = useReview((s) => s.batch);
  const batches = useReview((s) => s.batches);
  const error = useReview((s) => s.error);
  const review = useEditorState({ editor, selector: ({ editor: e }) => reviewState(e.state) });

  // Relecture demandée depuis le menu de la page : lancée dès que l'éditeur est là.
  useEffect(() => {
    if (requested && editor.isEditable) void useReview.getState().start(editor, pageId);
  }, [requested, editor, pageId]);
  // Page quittée : la demande en cours s'arrête, les propositions partent avec l'éditeur.
  useEffect(() => {
    return () => {
      if (useReview.getState().pageId === pageId) useReview.getState().close();
    };
  }, [pageId]);

  const proposals = review?.proposals ?? [];
  const index = proposals.findIndex((p) => p.id === review?.active);
  const current = index >= 0 ? proposals[index] : proposals[0];

  // La proposition en cours est amenée à l'écran (sans animation : « réduire les animations »).
  useEffect(() => {
    if (!current) return;
    editor.view.dom
      .querySelector(`.review-old[data-review="${current.id}"]`)
      ?.scrollIntoView({ block: 'center' });
  }, [current, editor]);

  if (!mine) return null;
  const go = (step: -1 | 1) => {
    if (!proposals.length) return;
    const next = proposals[(Math.max(index, 0) + step + proposals.length) % proposals.length];
    editor.view.dispatch(editor.state.tr.setMeta(reviewKey, { type: 'active', id: next.id }));
  };
  const close = () => useReview.getState().close(editor);

  return (
    <aside
      className="review-panel"
      aria-label={t('ai.review.title')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <header className="review-head">
        <strong>{t('ai.review.title')}</strong>
        <span className="faint" aria-live="polite">
          {status === 'running'
            ? t('ai.review.running', { done: batch, total: batches })
            : t('ai.review.count', { count: proposals.length })}
        </span>
        <span className="spacer" />
        {status === 'running' && (
          <button
            className="icon-btn"
            title={t('ai.menu.stop')}
            onClick={() => useReview.getState().stop()}
          >
            <Square size={13} aria-hidden />
          </button>
        )}
        <button
          className="icon-btn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={close}
        >
          <X size={15} aria-hidden />
        </button>
      </header>

      {error && <p className="ai-error">{error}</p>}

      {current ? (
        <div className="review-card">
          <p className="review-change">
            <del>{current.original}</del>
            <span aria-hidden> → </span>
            <ins>{current.replacement || t('ai.review.delete')}</ins>
          </p>
          {current.reason && <p className="review-reason">{current.reason}</p>}
          <div className="review-actions">
            <button
              className="btn small primary"
              autoFocus
              onClick={() => accept(editor, [current])}
            >
              <Check size={13} aria-hidden /> {t('ai.review.accept')}
            </button>
            <button className="btn small" onClick={() => reject(editor, [current.id])}>
              {t('ai.review.reject')}
            </button>
            <span className="spacer" />
            <span className="faint">
              {index + 1 || 1} / {proposals.length}
            </span>
            <button
              className="icon-btn"
              aria-label={t('ai.review.previous')}
              title={t('ai.review.previous')}
              onClick={() => go(-1)}
            >
              <ChevronUp size={15} aria-hidden />
            </button>
            <button
              className="icon-btn"
              aria-label={t('ai.review.next')}
              title={t('ai.review.next')}
              onClick={() => go(1)}
            >
              <ChevronDown size={15} aria-hidden />
            </button>
          </div>
        </div>
      ) : (
        status !== 'running' &&
        !error && <p className="faint review-empty">{t('ai.review.none')}</p>
      )}

      {proposals.length > 1 && (
        <footer className="review-foot">
          <button
            className="btn small"
            onClick={() =>
              // Relecture acceptée en bloc : l'état d'avant reste dans l'historique (V1.2).
              void keepVersion(pageId, 'before-ai').then(() => accept(editor, proposals))
            }
          >
            <CheckCheck size={13} aria-hidden /> {t('ai.review.acceptAll')}
          </button>
          <button
            className="btn small ghost"
            onClick={() =>
              reject(
                editor,
                proposals.map((p) => p.id),
              )
            }
          >
            {t('ai.review.rejectAll')}
          </button>
        </footer>
      )}
    </aside>
  );
}
