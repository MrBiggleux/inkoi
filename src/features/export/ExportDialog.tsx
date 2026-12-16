import {
  Image as ImageIcon,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType2,
  Loader2,
  Printer,
  type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { saveFile } from '@/lib/files';
import { describeError, useT } from '@/i18n';
import { getFullPage } from './fullPage';
import type { Page } from '@/lib/types';
import { readLook } from '@/features/appearance/model';
import { useLibrary } from '@/store/library';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import {
  exportFormatsFor,
  exportPage,
  printPage,
  reportMissingDecorations,
  unplacedDecorations,
  type ExportFormat,
} from './index';

const FORMAT_ICONS: Record<ExportFormat, LucideIcon> = {
  pdf: FileText,
  docx: FileType2,
  markdown: FileCode2,
  html: FileCode2,
  csv: FileSpreadsheet,
  xlsx: FileSpreadsheet,
  svg: FileImage,
  png: ImageIcon,
};

// Un livre a sa propre fenêtre (L1.5) : mise en page, aperçu Typst, PDF du livre entier.
const BookExportDialog = lazy(() =>
  import('@/features/book/BookExportDialog').then((m) => ({ default: m.BookExportDialog })),
);

export function ExportDialog({ pageId }: { pageId: string }) {
  const t = useT();
  const setDialog = useUiStore((s) => s.setDialog);
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState<ExportFormat | 'print' | null>(null);

  // Page complète : contenu des fiches d'une base (#163), toutes les pages d'un carnet (#2).
  useEffect(() => void getFullPage(pageId).then(setPage), [pageId]);
  const close = () => setDialog(null);

  const run = async (format: ExportFormat) => {
    if (!page) return;
    setBusy(format);
    try {
      const appearance = useLibrary.getState().metas.get(page.id)?.appearance;
      const result = await exportPage(page, format, readLook(appearance));
      if (await saveFile(result.filename, result.data)) {
        toast(t('exporting.exported', { file: result.filename }), 'success');
        // Décoration dont l'image est introuvable (#664) : dit, jamais passé sous silence.
        reportMissingDecorations(result.missingDecorations);
        close();
      }
    } catch (error) {
      toast(t('exporting.failed', { error: describeError(error) }), 'error');
    } finally {
      setBusy(null);
    }
  };

  // Décorations que seul l'export HTML d'un document reprend (#664) : dit avant l'export.
  const unplaced = page ? unplacedDecorations(page) : 0;

  if (page?.kind === 'book')
    return (
      <Suspense fallback={null}>
        <BookExportDialog page={page} />
      </Suspense>
    );

  return (
    <Modal
      open
      onClose={close}
      title={t('exporting.title', { title: page?.title || t('exporting.untitled') })}
      className="export-dialog"
    >
      <div className="modal-body">
        {unplaced > 0 && (
          <p className="page-notice" role="note">
            {t(
              page!.kind === 'database'
                ? 'exporting.decorations.database'
                : 'exporting.decorations.document',
              { count: unplaced },
            )}
          </p>
        )}
        <div className="format-grid">
          {page &&
            exportFormatsFor(page.kind).map((format) => {
              const Icon = FORMAT_ICONS[format];
              return (
                <button
                  key={format}
                  className="format-card"
                  disabled={!!busy}
                  onClick={() => void run(format)}
                >
                  {busy === format ? <Loader2 size={20} className="spin" /> : <Icon size={20} />}
                  <strong>{t(`exporting.formats.${format}.label`)}</strong>
                  <small>{t(`exporting.formats.${format}.description`)}</small>
                </button>
              );
            })}
        </div>
        <button
          className="btn"
          disabled={!page || !!busy}
          onClick={async () => {
            setBusy('print');
            const printed = await printPage(page!);
            reportMissingDecorations(printed.missingDecorations);
            setBusy(null);
            close();
          }}
        >
          <Printer size={15} /> {t('exporting.print')}
        </button>
      </div>
    </Modal>
  );
}
