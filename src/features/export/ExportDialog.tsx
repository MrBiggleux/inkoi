import {
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType2,
  Loader2,
  Printer,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { saveFile } from '@/lib/files';
import { describeError } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { exportFormatsFor, exportPage, FORMAT_LABELS, printPage, type ExportFormat } from './index';

const FORMAT_INFO: Record<ExportFormat, { icon: LucideIcon; description: string }> = {
  pdf: { icon: FileText, description: 'Mise en page A4, prête à partager' },
  docx: { icon: FileType2, description: 'Modifiable dans Word, LibreOffice, Pages' },
  markdown: { icon: FileCode2, description: 'Texte brut structuré (Obsidian, GitHub…)' },
  html: { icon: FileCode2, description: 'Page autonome, lisible dans un navigateur' },
  csv: { icon: FileSpreadsheet, description: 'Ouvrable dans Excel ou LibreOffice Calc' },
  svg: { icon: FileImage, description: 'Image vectorielle, nette à toutes les tailles' },
};

export function ExportDialog({ pageId }: { pageId: string }) {
  const setDialog = useUiStore((s) => s.setDialog);
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState<ExportFormat | 'print' | null>(null);

  useEffect(() => void backend.getPage(pageId).then(setPage), [pageId]);
  const close = () => setDialog(null);

  const run = async (format: ExportFormat) => {
    if (!page) return;
    setBusy(format);
    try {
      const result = await exportPage(page, format);
      if (await saveFile(result.filename, result.data)) {
        toast(`Exporté : ${result.filename}`, 'success');
        close();
      }
    } catch (error) {
      toast(`Export impossible : ${describeError(error)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open
      onClose={close}
      title={`Exporter « ${page?.title || 'Sans titre'} »`}
      className="export-dialog"
    >
      <div className="modal-body">
        <div className="format-grid">
          {page &&
            exportFormatsFor(page.kind).map((format) => {
              const { icon: Icon, description } = FORMAT_INFO[format];
              return (
                <button
                  key={format}
                  className="format-card"
                  disabled={!!busy}
                  onClick={() => void run(format)}
                >
                  {busy === format ? <Loader2 size={20} className="spin" /> : <Icon size={20} />}
                  <strong>{FORMAT_LABELS[format].label}</strong>
                  <small>{description}</small>
                </button>
              );
            })}
        </div>
        <button
          className="btn"
          disabled={!page || !!busy}
          onClick={async () => {
            setBusy('print');
            await printPage(page!);
            setBusy(null);
            close();
          }}
        >
          <Printer size={15} /> Imprimer…
        </button>
      </div>
    </Modal>
  );
}
