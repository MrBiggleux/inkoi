import { useEffect, useState } from 'react';
import { holdFocus } from '@/app/focus';
import { describeError, useT } from '@/i18n';
import { formatSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import type { PageWeight } from '@/lib/types';
import { toast, useToasts } from '@/store/toasts';
import { lightenPages, useLighten } from './lighten';
import { reportDetails } from './report';

/**
 * Avertissement de poids (ADR 0020 §5) : une page dont le contenu dépasse 2 Mo parce que ses
 * images y sont encore enregistrées le dit, avec « Alléger cette page ». C'est le cœur qui pèse la
 * page et qui dit si elle peut s'alléger : jamais une entrée du journal.
 */
export function HeavyPageNotice({ pageId }: { pageId: string }) {
  const t = useT();
  const [weight, setWeight] = useState<PageWeight | null>(null);
  const running = useLighten((s) => s.run !== null);

  useEffect(() => {
    // Astuce React : la réponse d'une lecture devenue inutile (autre page ouverte) est ignorée.
    let cancelled = false;
    backend.pageWeight(pageId).then(
      (read) => {
        if (!cancelled) setWeight(read);
      },
      // Poids illisible : pas d'avertissement, la page s'ouvre comme avant.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [pageId]);

  if (!weight?.heavy || !weight.lightenable) return null;

  const lighten = async () => {
    try {
      const report = await lightenPages([pageId]);
      if (!report) return;
      const [failure] = report.failed;
      if (failure) {
        toast(failure.message, 'error');
        return;
      }
      const details = reportDetails(report, t);
      const message = report.images
        ? t('editor.heavy.done', {
            images: t('settings.data.lighten.images', { count: report.images }),
            before: formatSize(report.before),
            after: formatSize(report.after),
          })
        : t('editor.heavy.nothing');
      useToasts
        .getState()
        .push(
          { kind: report.images ? 'success' : 'info', message: [message, ...details].join(' ') },
          details.length ? 10000 : 4000,
        );
      // Rien n'a pu sortir : l'avis ne se répète pas tant que la page reste ouverte.
      if (!report.images) setWeight(null);
      // L'avis disparaît avec le bouton qui avait le focus (page rechargée, ou avis retiré) : le
      // focus va au texte de la page dès qu'il est là, jamais à `<body>` (docs/UI.md §4).
      holdFocus(null);
    } catch (error) {
      toast(describeError(error), 'error');
    }
  };

  return (
    <div className="editor-notice editor-notice-action" role="status">
      <p>{t('editor.heavy.message', { size: formatSize(weight.bytes) })}</p>
      <button type="button" className="btn small" onClick={() => void lighten()} disabled={running}>
        {running ? t('editor.heavy.running') : t('editor.heavy.action')}
      </button>
    </div>
  );
}
