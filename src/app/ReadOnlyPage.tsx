import { useEffect, useState } from 'react';
import { PREVIEW_ROWS } from '@/features/versions/model';
import { pagePreviewHtml } from '@/features/versions/previewHtml';
import { useT } from '@/i18n';
import { kindInfo } from '@/components/kinds';
import { hasView, isKnownKind } from '@/lib/pageKinds';
import type { Page } from '@/lib/types';
import { useUpdates } from '@/store/updates';

type Preview = { id: string; html: string | null; total: number };

/**
 * Page que cette version d'Inkoi ne sait pas modifier (#94) : le cœur refuse de la réécrire, et
 * aucun éditeur ne s'ouvre ici. Titre, place et corbeille restent utilisables depuis l'en-tête.
 *
 * - Type connu, schéma plus récent (ADR 0020 §7) : la page a été modifiée par une version plus
 *   récente ; elle se lit, rendue par l'export HTML dans un cadre isolé, sans script ni éditeur
 *   (comme l'aperçu d'une version). Une base montre son tableau, puis les fiches de ses lignes.
 * - Type inconnu, ou type sans vue dans cette version (`hasView` : un tableau blanc avant le lot
 *   W1.2 de l'ADR 0023) : rien ne peut en être affiché, seul l'avis l'est. Le contenu n'est pas lu.
 */
export function ReadOnlyPage({ page }: { page: Page }) {
  const t = useT();
  const known = hasView(page.kind);
  // Un type sans vue se nomme dans l'avis ; un type inconnu n'a que son identifiant.
  const kind = isKnownKind(page.kind) ? kindInfo(page.kind).label.toLowerCase() : page.kind;
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    if (!known) return;
    let cancelled = false;
    // Page complète, comme pour un export : une base y porte le contenu des fiches de ses lignes,
    // qui se lisent ainsi sous son tableau. Chargé à la demande, comme l'export lui-même.
    void import('@/features/export/fullPage')
      .then(({ getFullPage }) => getFullPage(page.id))
      .catch(() => page)
      // Sans le titre : l'en-tête de la page le montre déjà, juste au-dessus.
      .then((full) => pagePreviewHtml(full, { title: false }))
      .catch(() => ({ html: null, total: 0 }))
      .then((result) => {
        if (!cancelled) setPreview({ id: page.id, ...result });
      });
    return () => {
      cancelled = true;
    };
  }, [page, known]);

  // Astuce React : l'aperçu gardé porte l'identifiant de sa page ; celui d'une autre page est
  // ignoré au rendu, sans remise à zéro dans l'effet.
  const shown = preview?.id === page.id ? preview : null;
  return (
    <>
      <div className="page-failure-box page-readonly" role="note">
        <strong>{t(known ? 'pages.readOnly.newerTitle' : 'pages.readOnly.title')}</strong>
        <p>{known ? t('pages.readOnly.newerBody') : t('pages.readOnly.body', { kind })}</p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            useUpdates.getState().showDialog(true);
            void useUpdates.getState().check();
          }}
        >
          {t('pages.readOnly.update')}
        </button>
      </div>
      {!known ? null : shown === null ? (
        <div className="loading-bar" role="status" aria-label={t('pages.readOnly.loading')} />
      ) : shown.html === null ? (
        <p className="faint">{t('pages.readOnly.unavailable')}</p>
      ) : (
        <>
          {shown.total > 0 && (
            <p className="faint page-readonly-note">
              {t('pages.readOnly.truncated', { shown: PREVIEW_ROWS, count: shown.total })}
            </p>
          )}
          {/* Cadre sans script ni accès à l'application (`sandbox` vide) : du HTML, rien d'autre. */}
          <iframe
            className="page-readonly-frame"
            title={t('pages.readOnly.frame')}
            sandbox=""
            srcDoc={shown.html}
          />
        </>
      )}
    </>
  );
}
