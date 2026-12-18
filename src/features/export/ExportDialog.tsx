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
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { saveFile } from '@/lib/files';
import { describeError, useLocale, useT } from '@/i18n';
import { getFullPage } from './fullPage';
import type { Page } from '@/lib/types';
import { readLook } from '@/features/appearance/model';
import { useLibrary } from '@/store/library';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import type { SceneScope } from '@/features/whiteboard/scene';
import { WhiteboardScope } from './WhiteboardScope';
import {
  exportFormatsFor,
  exportPage,
  printPage,
  reportMissing,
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

/**
 * Vrai quand la page `done` franchit un quart du total, la dernière exceptée (la fenêtre
 * d'impression s'ouvre aussitôt) : l'avancement annoncé aux lecteurs d'écran, au plus trois fois.
 */
const crossesQuarter = (done: number, total: number) =>
  done < total && Math.floor((done * 4) / total) > Math.floor(((done - 1) * 4) / total);

export function ExportDialog({ pageId }: { pageId: string }) {
  const t = useT();
  const locale = useLocale();
  const setDialog = useUiStore((s) => s.setDialog);
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState<ExportFormat | 'print' | null>(null);
  // Pages PDF d'un carnet rendues pour l'impression (#669) : l'attente se voit, elle est montrée.
  const [printing, setPrinting] = useState<{ done: number; total: number } | null>(null);
  // Annonce aux lecteurs d'écran : le début de la préparation, puis chaque quart, pas chaque page.
  const [announce, setAnnounce] = useState('');
  // Tableau blanc (lot W1.5) : tout le tableau, la sélection ou un cadre.
  const [scope, setScope] = useState<SceneScope>({ kind: 'board' });
  // Fermer la fenêtre, de quelque façon que ce soit (Échap, croix, clic à côté), la démonte :
  // l'impression en préparation est annulée (#669), rien ne s'imprime ni ne s'annonce. Un export
  // de tableau blanc en cours aussi (lot W1.5) : rien n'est enregistré, la mémoire est rendue.
  const printSignal = useRef<AbortSignal | undefined>(undefined);
  useEffect(() => {
    // Astuce React : le contrôleur naît dans l'effet, pas dans un `useState`. En `StrictMode`,
    // React monte, démonte et remonte chaque effet en développement : un contrôleur créé une fois
    // serait annulé par le faux démontage et le resterait ; ici, le remontage en crée un neuf.
    const controller = new AbortController();
    printSignal.current = controller.signal;
    return () => controller.abort();
  }, []);

  // Page complète : contenu des fiches d'une base (#163), toutes les pages d'un carnet (#2).
  useEffect(() => void getFullPage(pageId).then(setPage), [pageId]);
  const close = () => setDialog(null);

  const run = async (format: ExportFormat) => {
    if (!page) return;
    setBusy(format);
    try {
      const appearance = useLibrary.getState().metas.get(page.id)?.appearance;
      const signal = printSignal.current;
      const result = await exportPage(page, format, readLook(appearance), { scope, signal });
      if (signal?.aborted) return;
      if (await saveFile(result.filename, result.data)) {
        const png = result.png;
        toast(
          png?.reduced
            ? t('exporting.whiteboard.exportedReduced', {
                file: result.filename,
                percent: new Intl.NumberFormat(locale, {
                  style: 'percent',
                  maximumSignificantDigits: 2,
                }).format(png.scale),
                width: new Intl.NumberFormat(locale).format(png.width),
                height: new Intl.NumberFormat(locale).format(png.height),
              })
            : t('exporting.exported', { file: result.filename }),
          'success',
        );
        // Décoration dont l'image est introuvable (#664), fond PDF illisible (#669) : dit,
        // jamais passé sous silence.
        reportMissing(result);
        close();
      }
    } catch (error) {
      // Fenêtre fermée pendant le rendu : l'export est abandonné, sans un mot.
      if (printSignal.current?.aborted) return;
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
        {page?.kind === 'whiteboard' && (
          <WhiteboardScope page={page} value={scope} onChange={setScope} />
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
                  <small>
                    {page.kind === 'whiteboard'
                      ? t(
                          // Un cadre ou la sélection : une seule page, pas une par cadre.
                          format === 'pdf' && scope.kind !== 'board'
                            ? 'exporting.whiteboard.formats.pdfOne'
                            : `exporting.whiteboard.formats.${format as 'png' | 'svg' | 'pdf'}`,
                        )
                      : t(`exporting.formats.${format}.description`)}
                  </small>
                </button>
              );
            })}
        </div>
        <button
          className="btn"
          // Pendant l'impression, le bouton reste actif pour garder le focus (un bouton désactivé le
          // rend à `<body>`) : il est seulement marqué occupé, et un second appui ne fait rien.
          disabled={!page || (!!busy && busy !== 'print')}
          aria-disabled={busy === 'print'}
          aria-busy={busy === 'print'}
          onClick={async () => {
            if (busy) return;
            const signal = printSignal.current;
            setBusy('print');
            setAnnounce(t('exporting.preparingPrint'));
            try {
              const printed = await printPage(page!, {
                signal,
                // Tableau blanc : ce qui est choisi au-dessus (lot W1.5).
                scope: page!.kind === 'whiteboard' ? scope : undefined,
                onProgress: (done, total) => {
                  setPrinting({ done, total });
                  if (crossesQuarter(done, total))
                    setAnnounce(t('exporting.preparingPrintProgress', { done, total }));
                },
              });
              reportMissing(printed);
              close();
            } catch (error) {
              // Fenêtre fermée pendant la préparation : l'impression est annulée, sans un mot.
              if (signal?.aborted) return;
              toast(t('exporting.printFailed', { error: describeError(error) }), 'error');
            } finally {
              setPrinting(null);
              setBusy(null);
              setAnnounce('');
            }
          }}
        >
          {busy === 'print' ? <Loader2 size={15} className="spin" /> : <Printer size={15} />}{' '}
          {busy !== 'print'
            ? t('exporting.print')
            : printing
              ? t('exporting.preparingPrintProgress', printing)
              : t('exporting.preparingPrint')}
        </button>
        {/* Astuce React : une zone `role="status"` présente dès le premier rendu est lue par les
            lecteurs d'écran quand son texte change, sans déplacer le focus. Hors du bouton : à
            l'intérieur, Chromium ne compte pas son texte dans le nom du bouton, qui reste vide. */}
        <p role="status" className="sr-only">
          {announce}
        </p>
      </div>
    </Modal>
  );
}
