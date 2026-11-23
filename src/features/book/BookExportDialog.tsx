import { BookOpen, FileText, Loader2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { currentLocale, describeError, useT } from '@/i18n';
import {
  backend,
  isEngineError,
  type BookExportRequest,
  type BookPreview,
  type BookProgress,
} from '@/lib/backend';
import { exportFilename } from '@/features/export/filename';
import { saveFile } from '@/lib/files';
import type { BookContent, Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { BookLayout } from './BookLayout';
import './book.css';

/** Pages composées pour l'aperçu. */
const PREVIEW_PAGES = 6;

let lastOp = 0;
const nextOp = (kind: string) => `book-${kind}-${Date.now()}-${++lastOp}`;

type Format = 'pdf' | 'epub';

/**
 * Fenêtre « Exporter le livre » (L1.5) : réglages de la page, du texte et des options (les mêmes
 * que le panneau de mise en page, enregistrés dans le livre), aperçu des premières pages composé
 * par le cœur (Typst), puis export PDF ou EPUB 3 (L1.6) avec l'avancement et l'annulation.
 *
 * Astuce React : l'aperçu est relancé par un compteur (`version`) incrémenté après chaque
 * enregistrement, plutôt que par le contenu lui-même : l'effet ne dépend que d'un nombre, et le
 * nettoyage de l'effet annule la composition précédente si une autre la remplace.
 */
export function BookExportDialog({ page }: { page: Page }) {
  const t = useT();
  const setDialog = useUiStore((s) => s.setDialog);
  const [version, setVersion] = useState(0);
  const [preview, setPreview] = useState<BookPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  // Dernière version de l'aperçu terminée : il se compose tant qu'elle diffère de `version`.
  const [composed, setComposed] = useState(-1);
  const previewing = composed !== version;
  const [progress, setProgress] = useState<BookProgress | null>(null);
  // Format en cours d'export (sablier sur son bouton).
  const [format, setFormat] = useState<Format>('pdf');
  const exportOp = useRef<string | null>(null);

  const request = useCallback(
    (opId: string): BookExportRequest => ({
      opId,
      bookId: page.id,
      language: currentLocale(),
      contentsLabel: t('pages.book.export.contents'),
    }),
    [page.id, t],
  );

  useEffect(() => {
    const opId = nextOp('preview');
    let live = true;
    backend
      .bookPreview(request(opId), PREVIEW_PAGES)
      .then((p) => {
        if (!live) return;
        setPreview(p);
        setPreviewError(null);
      })
      .catch((e: unknown) => {
        if (live && !(isEngineError(e) && e.code === 'cancelled'))
          setPreviewError(describeError(e));
      })
      .finally(() => live && setComposed(version));
    return () => {
      live = false;
      void backend.bookCancel(opId);
    };
  }, [request, version]);

  const close = () => {
    if (exportOp.current) void backend.bookCancel(exportOp.current);
    setDialog(null);
  };

  const exportAs = async (target: Format) => {
    const opId = nextOp(target);
    exportOp.current = opId;
    setFormat(target);
    setProgress({ step: 'assemble', done: 0, total: 1 });
    try {
      const blob =
        target === 'pdf'
          ? await backend.bookExportPdf(request(opId), setProgress)
          : await backend.bookExportEpub(request(opId), setProgress);
      const file = exportFilename(page.title, target);
      if (await saveFile(file, blob)) {
        toast(t('exporting.exported', { file }), 'success');
        setDialog(null);
      }
    } catch (e) {
      if (isEngineError(e) && e.code === 'cancelled')
        toast(t('pages.book.export.cancelled'), 'info');
      else toast(t('exporting.failed', { error: describeError(e) }), 'error');
    } finally {
      exportOp.current = null;
      setProgress(null);
    }
  };

  const cancel = () => {
    if (exportOp.current) void backend.bookCancel(exportOp.current);
  };

  const busy = progress !== null;
  const percent =
    progress && progress.total > 0
      ? Math.round(
          (progress.step === 'assemble' ? (progress.done / progress.total) * 0.3 : 0.3) * 100 +
            (progress.step === 'done' ? 70 : 0),
        )
      : 0;

  return (
    <Modal
      open
      onClose={close}
      title={t('pages.book.export.title', { title: page.title || t('exporting.untitled') })}
      className="book-export-dialog"
    >
      <div className="modal-body book-export">
        <div className="book-export-settings">
          <BookLayout
            pageId={page.id}
            content={(page.content ?? {}) as BookContent}
            sections={['page', 'type', 'options']}
            spread={false}
            onSaved={() => setVersion((v) => v + 1)}
          />
        </div>
        <section className="book-export-preview" aria-labelledby="book-export-preview-title">
          <header>
            <h3 id="book-export-preview-title">{t('pages.book.export.preview')}</h3>
            <span className="book-export-count" aria-live="polite">
              {previewing ? (
                <>
                  <Loader2 size={14} className="spin" aria-hidden />{' '}
                  {t('pages.book.export.composing')}
                </>
              ) : (
                preview && t('pages.book.export.pages', { count: preview.pages, n: preview.pages })
              )}
            </span>
            <button
              type="button"
              className="icon-btn small"
              aria-label={t('pages.book.export.refresh')}
              disabled={previewing}
              onClick={() => setVersion((v) => v + 1)}
            >
              <RefreshCw size={14} aria-hidden />
            </button>
          </header>
          {previewError ? (
            <p className="book-error" role="alert">
              {previewError}
            </p>
          ) : (
            <ol className="book-export-pages" aria-busy={previewing}>
              {preview?.svg.map((svg, i) => (
                <li key={i}>
                  {/* Image SVG : affichée en <img>, aucun script ni lien n'y est actif. */}
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
                    alt={t('pages.book.export.pageAlt', { n: i + 1 })}
                  />
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      <footer className="modal-footer book-export-footer">
        {busy && (
          <div className="book-export-progress">
            <progress max={100} value={percent} aria-label={t('pages.book.export.progress')} />
            <span aria-live="polite">
              {progress.step === 'assemble'
                ? t('pages.book.export.reading', { done: progress.done, total: progress.total })
                : format === 'pdf'
                  ? t('pages.book.export.typesetting')
                  : t('pages.book.export.packaging')}
            </span>
          </div>
        )}
        {busy ? (
          <button type="button" className="btn" onClick={cancel}>
            {t('pages.book.export.cancel')}
          </button>
        ) : (
          <button type="button" className="btn" onClick={close}>
            {t('common.close')}
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void exportAs('epub')}
          data-tip={t('pages.book.export.epubHint')}
        >
          {busy && format === 'epub' ? (
            <Loader2 size={15} className="spin" aria-hidden />
          ) : (
            <BookOpen size={15} aria-hidden />
          )}{' '}
          {t('pages.book.export.exportEpub')}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => void exportAs('pdf')}
        >
          {busy && format === 'pdf' ? (
            <Loader2 size={15} className="spin" aria-hidden />
          ) : (
            <FileText size={15} aria-hidden />
          )}{' '}
          {t('pages.book.export.exportPdf')}
        </button>
      </footer>
    </Modal>
  );
}
