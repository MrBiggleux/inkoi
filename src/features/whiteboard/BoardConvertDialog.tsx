import { useEffect, useRef } from 'react';
import { holdFocus } from '@/app/focus';
import { Modal } from '@/bestiaire/Modal';
import { useT } from '@/i18n';
import { useBoardConversion } from '@/store/boardConversion';
import type { ConversionReport } from './fromDiagram';
import './boardConvert.css';

const COUNTS = ['notes', 'frames', 'texts', 'shapes', 'connectors', 'strokes'] as const;
const REMARKS = ['unreadableInk', 'looseConnectors', 'unsized', 'withExtras', 'outside'] as const;

/** Compte rendu d'une conversion : ce qui a été converti, puis ce qu'il faut savoir. */
function Report({ report }: { report: ConversionReport }) {
  const t = useT();
  const counts = COUNTS.filter((key) => report[key] > 0);
  const remarks = REMARKS.filter((key) => report[key] > 0);
  return (
    <>
      {counts.length || remarks.length ? (
        <section aria-labelledby="board-convert-counts">
          <h3 id="board-convert-counts" className="board-convert-heading">
            {t('whiteboard.convert.converted')}
          </h3>
          <ul className="board-convert-counts">
            {counts.map((key) => (
              <li key={key} className="tag">
                {t(`whiteboard.convert.counts.${key}`, { count: report[key] })}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="muted">{t('whiteboard.convert.empty')}</p>
      )}
      {remarks.length > 0 && (
        <section aria-labelledby="board-convert-remarks">
          <h3 id="board-convert-remarks" className="board-convert-heading">
            {t('whiteboard.convert.remarks')}
          </h3>
          <ul className="board-convert-remarks">
            {remarks.map((key) => (
              <li key={key}>{t(`whiteboard.convert.${key}`, { count: report[key] })}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/**
 * Fenêtre de « Convertir en tableau blanc » (ADR 0023 § 5, lot W1.6) : « Conversion en cours… »,
 * puis le compte rendu, avec le choix d'ouvrir le tableau créé ou de rester sur le diagramme.
 * La page affichée ne change pas d'elle-même : l'original reste sous les yeux, la copie est juste
 * après lui dans l'arbre.
 *
 * Focus (docs/UI.md § 4) : dans la fenêtre dès l'ouverture, sur « Ouvrir le tableau blanc » quand
 * le compte rendu arrive ; rendu à l'élément d'origine à la fermeture (`Modal`), ou à la page
 * ouverte quand on ouvre le tableau.
 */
export function BoardConvertDialog() {
  const t = useT();
  const status = useBoardConversion((s) => s.status);
  const dismissed = useBoardConversion((s) => s.dismissed);
  const page = useBoardConversion((s) => s.page);
  const report = useBoardConversion((s) => s.report);
  const { close, openBoard } = useBoardConversion.getState();
  const open = useRef<HTMLButtonElement>(null);
  const done = status === 'done';
  // Le compte rendu remplace « Conversion en cours… » dans la fenêtre déjà ouverte : le focus
  // passe à l'action principale, qui n'existait pas à l'ouverture.
  useEffect(() => {
    if (done) open.current?.focus();
  }, [done]);

  return (
    <Modal
      open={status !== 'idle' && !dismissed}
      onClose={close}
      title={t(done ? 'whiteboard.convert.doneTitle' : 'whiteboard.convert.workingTitle')}
      closeLabel={t('common.close')}
      width={460}
      footer={
        done && (
          <>
            <button type="button" className="btn" onClick={close}>
              {t('common.close')}
            </button>
            <button
              ref={open}
              type="button"
              className="btn primary"
              data-autofocus
              onClick={() => {
                openBoard();
                // Le bouton d'où venait le menu part avec la page du diagramme : le focus va à
                // la page ouverte, jamais à `<body>` (docs/UI.md § 4).
                holdFocus(null);
              }}
            >
              {t('whiteboard.convert.open')}
            </button>
          </>
        )
      }
    >
      <div className="modal-body board-convert">
        {done && page && report ? (
          <>
            <p className="board-convert-done">
              {t('whiteboard.convert.done', { title: page.title })}
            </p>
            <Report report={report} />
          </>
        ) : (
          <p role="status">{t('whiteboard.convert.working')}</p>
        )}
      </div>
    </Modal>
  );
}
