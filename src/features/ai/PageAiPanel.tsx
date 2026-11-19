import type { Editor } from '@tiptap/core';
import { Languages, Square, Undo2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { useLocale, useT } from '@/i18n';
import { languageName, TRANSLATION_LANGUAGES, type TranslationLanguage } from '@/lib/ai';
import { useLanguageStore } from '@/store/language';
import { usePageAi } from '@/store/pageAi';

/** Langue proposée : l'anglais, ou le français si l'interface est en anglais. */
const defaultTarget = (ui: string): TranslationLanguage => (ui === 'en' ? 'fr' : 'en');

/**
 * Panneau de « Traduire la page » et « Mettre en forme » (#104) : choix de la langue, avancement
 * avec Arrêter, puis le résultat avec Annuler (un seul retour en arrière pour toute la page).
 */
export function PageAiPanel({ editor, pageId }: { editor: Editor; pageId: string }) {
  const t = useT();
  const locale = useLocale();
  const mine = usePageAi((s) => s.pageId === pageId);
  const requested = usePageAi((s) => s.requested?.pageId === pageId);
  const status = usePageAi((s) => s.status);
  const action = usePageAi((s) => s.action);
  const done = usePageAi((s) => s.done);
  const total = usePageAi((s) => s.total);
  const kept = usePageAi((s) => s.kept);
  const applied = usePageAi((s) => s.applied);
  const error = usePageAi((s) => s.error);
  const [language, setLanguage] = useState<TranslationLanguage>(() =>
    defaultTarget(useLanguageStore.getState().language),
  );

  // Demande du menu de la page : langue à choisir, ou mise en forme lancée aussitôt.
  useEffect(() => {
    if (!requested) return;
    const kind = usePageAi.getState().take(pageId);
    if (kind === 'translate') usePageAi.getState().choose(pageId);
    else if (kind === 'format') void usePageAi.getState().start(editor, pageId, { kind: 'format' });
  }, [requested, editor, pageId]);
  // Page quittée : la demande s'arrête.
  useEffect(() => {
    return () => {
      if (usePageAi.getState().pageId === pageId) usePageAi.getState().close();
    };
  }, [pageId]);

  if (!mine || status === 'idle') return null;
  const close = () => usePageAi.getState().close();
  const target = action?.kind === 'translate' ? languageName(action.language, locale) : '';
  const label =
    action?.kind === 'translate'
      ? t('ai.page.translating', { language: target })
      : t('ai.page.formatting');

  return (
    <aside
      className="review-panel page-ai-panel"
      aria-label={t('ai.page.title')}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && status !== 'running') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <header className="review-head">
        <strong>{status === 'choosing' ? t('ai.page.translate') : label}</strong>
        <span className="spacer" />
        {status !== 'running' && (
          <button
            className="icon-btn"
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={close}
          >
            <X size={15} aria-hidden />
          </button>
        )}
      </header>

      {status === 'choosing' && (
        <div className="review-actions page-ai-choose">
          <Select<TranslationLanguage>
            className="setting-select"
            aria-label={t('ai.page.language')}
            value={language}
            options={TRANSLATION_LANGUAGES.map((code) => ({
              value: code,
              label: languageName(code, locale),
            }))}
            onChange={setLanguage}
          />
          <button
            className="btn small primary"
            autoFocus
            onClick={() =>
              void usePageAi.getState().start(editor, pageId, { kind: 'translate', language })
            }
          >
            <Languages size={13} aria-hidden /> {t('ai.page.go')}
          </button>
        </div>
      )}

      {status === 'running' && (
        <div className="review-actions" aria-live="polite" aria-busy="true">
          <span className="faint">{t('ai.page.progress', { done, total })}</span>
          <span className="spacer" />
          <button className="btn small" autoFocus onClick={() => usePageAi.getState().stop()}>
            <Square size={12} aria-hidden /> {t('ai.menu.stop')}
          </button>
        </div>
      )}

      {(status === 'done' || status === 'error') && (
        <>
          {error && <p className="ai-error">{error}</p>}
          {status === 'done' && (
            <p className="review-reason" role="status">
              {applied ? t('ai.page.applied', { count: applied }) : t('ai.page.nothing')}
            </p>
          )}
          {kept > 0 && <p className="review-reason">{t('ai.page.kept', { count: kept })}</p>}
          <div className="review-actions">
            {applied > 0 && (
              <button
                className="btn small"
                onClick={() => {
                  editor.commands.undo();
                  close();
                }}
              >
                <Undo2 size={13} aria-hidden /> {t('ai.page.undo')}
              </button>
            )}
            <button className="btn small primary" autoFocus onClick={close}>
              {t('ai.page.keep')}
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
