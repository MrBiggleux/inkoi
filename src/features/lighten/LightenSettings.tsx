import { Feather } from 'lucide-react';
import { describeError, useT } from '@/i18n';
import { formatSize } from '@/lib/attachments';
import { toast } from '@/store/toasts';
import { lightenPages, stopLighten, useLighten, type LightenReport } from './lighten';
import { imageName } from './report';

/** Compte rendu du dernier passage : ce qui a été fait, ce qui reste, ce qui n'a pas pu l'être. */
function Report({ report }: { report: LightenReport }) {
  const t = useT();
  const quiet =
    !report.pages &&
    !report.kept.length &&
    !report.metadataKept.length &&
    !report.readOnly &&
    !report.failed.length &&
    !report.busy.length &&
    !report.evicted &&
    !report.remaining;
  if (quiet) return <p className="hint">{t('settings.data.lighten.nothing')}</p>;
  return (
    <>
      {report.pages > 0 && (
        <p className="hint">
          {t('settings.data.lighten.summary', {
            pages: t('settings.data.lighten.pages', { count: report.pages }),
            images: t('settings.data.lighten.images', { count: report.images }),
            before: formatSize(report.before),
            after: formatSize(report.after),
          })}
        </p>
      )}
      {report.evicted > 0 && (
        <p className="hint">{t('settings.data.lighten.evicted', { count: report.evicted })}</p>
      )}
      {report.remaining > 0 && (
        <p className="hint">
          {t('settings.data.lighten.interrupted', { count: report.remaining })}
        </p>
      )}
      {report.kept.length > 0 && (
        <>
          <p className="hint">{t('settings.data.lighten.kept', { count: report.kept.length })}</p>
          <ul className="data-lighten-list">
            {report.kept.map((image, index) => (
              <li key={index}>{imageName(image, t)}</li>
            ))}
          </ul>
        </>
      )}
      {report.metadataKept.length > 0 && (
        <>
          <p className="hint">
            {t('settings.data.lighten.metadataKept', { count: report.metadataKept.length })}
          </p>
          <ul className="data-lighten-list">
            {report.metadataKept.map((image, index) => (
              <li key={index}>{imageName(image, t)}</li>
            ))}
          </ul>
        </>
      )}
      {report.readOnly > 0 && (
        <p className="hint">{t('settings.data.lighten.readOnly', { count: report.readOnly })}</p>
      )}
      {report.busy.length > 0 && (
        <>
          <p className="hint">{t('settings.data.lighten.busy', { count: report.busy.length })}</p>
          <ul className="data-lighten-list">
            {report.busy.map((title, index) => (
              <li key={index}>{title || t('common.untitled')}</li>
            ))}
          </ul>
        </>
      )}
      {report.failed.length > 0 && (
        <>
          <p className="hint data-versions-reached">
            {t('settings.data.lighten.failed', { count: report.failed.length })}
          </p>
          <ul className="data-lighten-list">
            {report.failed.map((failure, index) => (
              <li key={index}>
                {t('settings.data.lighten.item', {
                  title: failure.title || t('common.untitled'),
                  name: failure.message,
                })}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/**
 * « Alléger les pages » dans Réglages › Données (ADR 0020 §4) : les images restées dans le
 * contenu des pages deviennent des pièces jointes, une page à la fois. L'action cherche elle-même
 * les pages à faire, s'interrompt entre deux pages et reprend où elle s'est arrêtée ; elle
 * continue si les Réglages se ferment.
 */
export function LightenSettings() {
  const t = useT();
  const run = useLighten((s) => s.run);
  const report = useLighten((s) => s.report);
  const start = () =>
    void lightenPages(null).catch((error: unknown) => toast(describeError(error), 'error'));

  return (
    <div className="card data-lighten">
      <div className="data-legacy-head">
        <Feather size={16} aria-hidden />
        <strong>{t('settings.data.lighten.title')}</strong>
      </div>
      <p className="muted">{t('settings.data.lighten.hint')}</p>
      <div className="data-lighten-run">
        {/* Un seul bouton, qui change de rôle : le focus y reste quand le passage commence. */}
        <button type="button" className="btn" onClick={run ? stopLighten : start}>
          {run ? t('settings.data.lighten.stop') : t('settings.data.lighten.run')}
        </button>
        <span className="hint" role="status">
          {run &&
            (run.title === null
              ? t('settings.data.lighten.searching')
              : t('settings.data.lighten.progress', {
                  done: run.done + 1,
                  total: run.total,
                  title: run.title || t('common.untitled'),
                }))}
        </span>
      </div>
      {report && !run && <Report report={report} />}
    </div>
  );
}
