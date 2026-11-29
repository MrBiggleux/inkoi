import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  GitCompareArrows,
  Pencil,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { JournalUnlockForm } from '@/features/journal/JournalLock';
import { useLocale, useT, type MessageKey } from '@/i18n';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import type { Page, PageKind, PageVersion, VersionSummary } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useVersions } from '@/store/versions';
import { restoreVersion, restoreVersionAsCopy } from './actions';
import { CompareView } from './CompareView';
import { ORIGIN_ICONS } from './origins';
import { neighbour, previewContent, PREVIEW_ROWS } from './model';
import './versions.css';

/** Types dont l'export HTML sert d'aperçu ; les autres montrent un résumé. */
const PREVIEWABLE = new Set<PageKind>([
  'document',
  'notebook',
  'database',
  'spreadsheet',
  'diagram',
]);

type Shown =
  | { state: 'loading' }
  | { state: 'locked' }
  | { state: 'failed' }
  | { state: 'ready'; version: PageVersion; html: string | null; total: number };

/** HTML autonome de la version, par l'export (chargé à la demande, comme l'impression). */
async function previewHtml(version: PageVersion): Promise<{ html: string | null; total: number }> {
  const { page } = version;
  if (!PREVIEWABLE.has(page.kind)) return { html: null, total: 0 };
  const { content, total } = previewContent(page.kind, page.content);
  // Images en pièces jointes (ADR 0020) : incorporées dans l'aperçu, que le cadre isolé ne
  // pourrait pas aller chercher. Une version cite ses pièces jointes, jamais supprimées.
  const [{ pageToHtml }, images, shown] = await Promise.all([
    import('@/features/export/html'),
    page.kind === 'notebook'
      ? import('@/features/export/notebookImages').then((m) => m.notebookImageData(content))
      : Promise.resolve(undefined),
    import('@/features/export/images').then((m) => m.withPageImages({ ...page, content } as Page)),
  ]);
  return { html: pageToHtml(shown, images), total };
}

/**
 * Aperçu d'une version (V1.3, ADR 0018 §5), à la place de la page : barre (versions voisines,
 * nom, suppression, fermeture) et contenu rendu par l'export HTML dans un cadre isolé, sans
 * script ni éditeur. Rien n'y est modifiable, donc rien ne peut réécrire la page.
 */
export function VersionPreview({ pageId, versionId }: { pageId: string; versionId: string }) {
  const t = useT();
  const locale = useLocale();
  const nonce = useVersions((s) => s.nonce);
  const [shown, setShown] = useState<{ id: string; value: Shown } | null>(null);
  const [list, setList] = useState<VersionSummary[]>([]);
  const [busy, setBusy] = useState(false);
  // Comparer (V1.5) : le mode reste choisi en passant d'une version à l'autre.
  const [comparing, setComparing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    backend.getVersion(versionId).then(
      async (version) => {
        const { html, total } = await previewHtml(version).catch(() => ({ html: null, total: 0 }));
        if (!cancelled)
          setShown({ id: versionId, value: { state: 'ready', version, html, total } });
      },
      (error: unknown) => {
        if (cancelled) return;
        const locked = isEngineError(error) && error.code === 'journalLocked';
        setShown({ id: versionId, value: { state: locked ? 'locked' : 'failed' } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [versionId, nonce]);

  useEffect(() => {
    let cancelled = false;
    void backend.listVersions(pageId).then((versions) => !cancelled && setList(versions));
    return () => {
      cancelled = true;
    };
  }, [pageId, nonce]);

  // Le focus va sur le titre de l'aperçu : Échap le ferme aussitôt, Tab mène à la barre.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [versionId]);

  const summary = list.find((v) => v.id === versionId);
  const value = shown?.id === versionId ? shown.value : { state: 'loading' as const };
  const close = () => useVersions.getState().closePreview();
  const go = (step: 1 | -1) => {
    const next = neighbour(list, versionId, step);
    if (next) useVersions.getState().openPreview(pageId, next.id);
  };
  const older = neighbour(list, versionId, 1);
  const newer = neighbour(list, versionId, -1);
  const date = summary
    ? new Date(summary.createdAt).toLocaleString(locale, {
        dateStyle: 'long',
        timeStyle: 'short',
      })
    : '';

  const rename = () =>
    useUiStore
      .getState()
      .setDialog({ type: 'version', pageId, versionId, label: summary?.label ?? null });
  const remove = async () => {
    const ok = await askConfirm({
      title: t('versions.preview.deleteTitle'),
      message: t('versions.preview.deleteMessage', { date }),
      confirmLabel: t('versions.preview.delete'),
      danger: true,
    });
    if (!ok) return;
    await backend.deleteVersion(versionId);
    toast(t('versions.preview.deleted'), 'success');
    const next = older ?? newer;
    if (next) useVersions.getState().openPreview(pageId, next.id);
    else close();
    useVersions.getState().changed();
  };

  // Restaurer (V1.4) : rien n'est perdu, l'état courant est gardé d'abord ; pas de confirmation,
  // « Annuler » dans la notification suffit.
  const ready = value.state === 'ready' && !busy;
  const restore = async () => {
    setBusy(true);
    if (!(await restoreVersion(pageId, versionId))) setBusy(false);
  };
  const copy = async () => {
    if (value.state !== 'ready') return;
    setBusy(true);
    const title = t('versions.restore.copyTitle', {
      title: value.version.page.title || t('common.untitled'),
      date,
    });
    if (!(await restoreVersionAsCopy(versionId, title))) setBusy(false);
  };
  const sealed = !!summary?.sealed;

  const Icon = summary ? ORIGIN_ICONS[summary.origin] : Eye;
  return (
    <section
      className="version-preview"
      aria-label={t('versions.preview.label')}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header className="version-bar">
        <div className="version-bar-title">
          <Icon size={18} aria-hidden />
          <div>
            <h2 ref={heading} tabIndex={-1}>
              {summary ? t('versions.preview.heading', { date }) : t('versions.preview.loading')}
              {summary?.label && <span className="version-bar-label"> · {summary.label}</span>}
            </h2>
            <p className="faint">
              {summary && `${t(`versions.origins.${summary.origin}` as MessageKey)} · `}
              {t('versions.preview.readOnly')}
            </p>
          </div>
        </div>
        <div className="version-bar-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={!older}
            onClick={() => go(1)}
            aria-label={t('versions.preview.older')}
            data-tip={t('versions.preview.older')}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!newer}
            onClick={() => go(-1)}
            aria-label={t('versions.preview.newer')}
            data-tip={t('versions.preview.newer')}
          >
            <ChevronRight size={18} />
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => void restore()}
            disabled={!ready}
          >
            <RotateCcw size={15} aria-hidden /> {t('versions.restore.restore')}
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={comparing}
            onClick={() => setComparing((on) => !on)}
            disabled={value.state !== 'ready'}
          >
            {comparing ? <Eye size={15} aria-hidden /> : <GitCompareArrows size={15} aria-hidden />}{' '}
            {comparing ? t('versions.compare.back') : t('versions.compare.button')}
          </button>
          {!sealed && (
            <button type="button" className="btn" onClick={() => void copy()} disabled={!ready}>
              <Copy size={15} aria-hidden /> {t('versions.restore.copy')}
            </button>
          )}
          <button type="button" className="btn" onClick={rename} disabled={!summary}>
            <Pencil size={15} aria-hidden />{' '}
            {summary?.label ? t('versions.preview.rename') : t('versions.preview.name')}
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={() => void remove()}
            disabled={!summary}
          >
            <Trash2 size={15} aria-hidden /> {t('versions.preview.delete')}
          </button>
          <button type="button" className="btn" onClick={close}>
            <X size={15} aria-hidden /> {t('versions.preview.close')}
          </button>
        </div>
      </header>
      {value.state === 'loading' ? (
        <div className="loading-bar" role="status" aria-label={t('versions.preview.loading')} />
      ) : value.state === 'locked' ? (
        <div className="page-failure-box">
          <JournalUnlockForm />
        </div>
      ) : value.state === 'failed' ? (
        <p className="page-failure-box" role="alert">
          {t('versions.preview.failed')}
        </p>
      ) : comparing ? (
        <CompareView version={value.version} />
      ) : value.html === null ? (
        <p className="page-failure-box">{t('versions.preview.unavailable')}</p>
      ) : (
        <>
          {value.total > 0 && (
            <p className="faint version-truncated">
              {t('versions.preview.truncated', { shown: PREVIEW_ROWS, count: value.total })}
            </p>
          )}
          {/* Cadre sans script ni accès à l'application (`sandbox` vide) : du HTML, rien d'autre. */}
          <iframe
            className="version-frame"
            title={t('versions.preview.frame')}
            sandbox=""
            srcDoc={value.html}
          />
        </>
      )}
    </section>
  );
}
