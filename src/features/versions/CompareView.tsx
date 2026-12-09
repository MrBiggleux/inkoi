import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getFullPage } from '@/features/export/fullPage';
import { pageSize, type PageSize } from '@/features/ink/pageSize';
import { useT, type MessageKey } from '@/i18n';
import type { Page, PageVersion } from '@/lib/types';
import {
  changedFields,
  compareDatabases,
  compareDiagrams,
  compareDocuments,
  compareNotebooks,
  countChanges,
  type Change,
  type DocEntry,
  type TextPart,
} from './compare';
import { notebookPageAt, notebookThumb } from './notebookThumb';

/** Au-delà, la liste des changements s'arrête (le reste est compté, pas montré). */
const SHOWN = 500;
/** Pages de carnet montrées avec leurs miniatures. */
const THUMBS = 60;

/**
 * Comparaison d'une version avec la page actuelle (V1.5, ADR 0018 §5) : ce qui a été ajouté,
 * retiré ou modifié depuis la version. Chaque changement est écrit (« Ajouté », « Retiré »,
 * « Modifié ») et pas seulement coloré : lisible en contraste élevé et au lecteur d'écran.
 */
export function CompareView({ version }: { version: PageVersion }) {
  const t = useT();
  const pageId = version.summary.pageId;
  const [current, setCurrent] = useState<{ id: string; page: Page | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getFullPage(pageId).then(
      (page) => !cancelled && setCurrent({ id: pageId, page }),
      () => !cancelled && setCurrent({ id: pageId, page: null }),
    );
    return () => {
      cancelled = true;
    };
  }, [pageId]);

  const page = current?.id === pageId ? current.page : undefined;
  if (page === undefined)
    return <div className="loading-bar" role="status" aria-label={t('versions.compare.loading')} />;
  if (page === null) return <p className="page-failure-box">{t('versions.compare.failed')}</p>;
  if (page.kind !== version.page.kind)
    return <p className="page-failure-box">{t('versions.compare.otherKind')}</p>;
  return <Comparison before={version.page as Page} after={page} />;
}

function Comparison({ before, after }: { before: Page; after: Page }) {
  const t = useT();
  // Astuce React : `useMemo` ne refait la comparaison (coûteuse pour 2 000 blocs) que si l'une
  // des deux pages change, pas à chaque rendu.
  const body = useMemo(() => {
    switch (after.kind) {
      case 'document':
        return {
          kind: 'document' as const,
          entries: compareDocuments(before.content, after.content),
        };
      case 'database':
        return {
          kind: 'database' as const,
          result: compareDatabases(before.content, after.content),
        };
      case 'notebook':
        return {
          kind: 'notebook' as const,
          entries: compareNotebooks(before.content, after.content),
        };
      case 'diagram':
        return {
          kind: 'diagram' as const,
          entries: compareDiagrams(before.content, after.content),
        };
      default:
        return { kind: 'fields' as const, fields: changedFields(before.content, after.content) };
    }
  }, [before, after]);

  const counts =
    body.kind === 'database'
      ? countChanges(body.result.rows)
      : body.kind === 'fields'
        ? { added: 0, removed: 0, modified: body.fields.length }
        : countChanges(body.entries);
  const titleChanged = before.title !== after.title;
  const iconChanged = (before.icon ?? null) !== (after.icon ?? null);
  const columns = body.kind === 'database' ? body.result.columns : null;
  const nothing =
    !counts.added &&
    !counts.removed &&
    !counts.modified &&
    !titleChanged &&
    !iconChanged &&
    !(columns && (columns.added.length || columns.removed.length || columns.renamed.length));

  return (
    <section className="version-compare" aria-label={t('versions.compare.label')}>
      <p className="version-compare-summary" role="status">
        {nothing
          ? t('versions.compare.none')
          : [
              t('versions.compare.summary.added', { count: counts.added }),
              t('versions.compare.summary.removed', { count: counts.removed }),
              t('versions.compare.summary.modified', { count: counts.modified }),
            ].join(' · ')}
      </p>
      {(titleChanged || iconChanged) && (
        <ul className="version-compare-list">
          {titleChanged && (
            <Item change="modified">
              {t('versions.compare.title')}{' '}
              <Parts
                parts={[
                  { text: before.title || t('common.untitled'), change: 'removed' },
                  { text: ' ' },
                  { text: after.title || t('common.untitled'), change: 'added' },
                ]}
              />
            </Item>
          )}
          {iconChanged && (
            <Item change="modified">
              {t('versions.compare.icon', { before: before.icon ?? '—', after: after.icon ?? '—' })}
            </Item>
          )}
        </ul>
      )}
      {body.kind === 'document' && <DocumentChanges entries={body.entries} />}
      {body.kind === 'database' && (
        <>
          {columns &&
            (columns.added.length > 0 ||
              columns.removed.length > 0 ||
              columns.renamed.length > 0) && (
              <ul className="version-compare-list">
                {columns.added.map((name) => (
                  <Item key={`a:${name}`} change="added">
                    {t('versions.compare.column', { name })}
                  </Item>
                ))}
                {columns.removed.map((name) => (
                  <Item key={`r:${name}`} change="removed">
                    {t('versions.compare.column', { name })}
                  </Item>
                ))}
                {columns.renamed.map(([from, to]) => (
                  <Item key={`n:${from}`} change="modified">
                    {t('versions.compare.renamed', { from, to })}
                  </Item>
                ))}
              </ul>
            )}
          <Limited count={body.result.rows.length}>
            <ul className="version-compare-list">
              {body.result.rows.slice(0, SHOWN).map((row) => (
                <Item key={`${row.change}:${row.id}`} change={row.change}>
                  <strong>{row.title || t('common.untitled')}</strong>
                  {row.cells.map((cell) => (
                    <span key={cell.name} className="version-compare-cell">
                      {t('versions.compare.cell', { name: cell.name })}{' '}
                      <Parts
                        parts={[
                          ...(cell.before
                            ? [{ text: cell.before, change: 'removed' as const }]
                            : []),
                          ...(cell.before && cell.after ? [{ text: ' ' }] : []),
                          ...(cell.after ? [{ text: cell.after, change: 'added' as const }] : []),
                        ]}
                      />
                    </span>
                  ))}
                  {row.contentChanged && (
                    <span className="version-compare-cell faint">
                      {t('versions.compare.sheet')}
                    </span>
                  )}
                </Item>
              ))}
            </ul>
          </Limited>
        </>
      )}
      {body.kind === 'notebook' && (
        <NotebookChanges before={before} after={after} entries={body.entries} />
      )}
      {body.kind === 'diagram' && (
        <Limited count={body.entries.length}>
          <ul className="version-compare-list">
            {body.entries.slice(0, SHOWN).map((entry) => (
              <Item key={`${entry.kind}:${entry.id}`} change={entry.change}>
                {t(`versions.compare.${entry.kind}`, { text: entry.text || '—' })}
              </Item>
            ))}
          </ul>
        </Limited>
      )}
      {body.kind === 'fields' && body.fields.length > 0 && (
        <p className="faint">{t('versions.compare.fields', { fields: body.fields.join(', ') })}</p>
      )}
    </section>
  );
}

/** Un changement : son libellé écrit (pas seulement sa couleur), puis son contenu. */
function Item({ change, children }: { change: Change; children: ReactNode }) {
  const t = useT();
  return (
    <li className={`version-change ${change}`}>
      <span className="version-change-badge">
        {t(`versions.compare.changes.${change}` as MessageKey)}
      </span>
      <div className="version-change-body">{children}</div>
    </li>
  );
}

/** Texte avec ses parties ajoutées (`ins`) et retirées (`del`), annoncées au lecteur d'écran. */
function Parts({ parts }: { parts: TextPart[] }) {
  const t = useT();
  return (
    <>
      {parts.map((part, i) =>
        part.change === 'added' ? (
          <ins key={i}>
            <span className="sr-only">{t('versions.compare.insStart')}</span>
            {part.text}
            <span className="sr-only">{t('versions.compare.insEnd')}</span>
          </ins>
        ) : part.change === 'removed' ? (
          <del key={i}>
            <span className="sr-only">{t('versions.compare.delStart')}</span>
            {part.text}
            <span className="sr-only">{t('versions.compare.delEnd')}</span>
          </del>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

function DocumentChanges({ entries }: { entries: DocEntry[] }) {
  const t = useT();
  const changes = entries.filter((e) => e.change !== 'same').length;
  return (
    <Limited count={changes}>
      <ul className="version-compare-list">
        {entries.slice(0, SHOWN * 2).map((entry, i) =>
          entry.change === 'same' ? (
            <li key={i} className="version-same faint">
              {t('versions.compare.same', { count: entry.count })}
            </li>
          ) : (
            <Item key={i} change={entry.change}>
              {entry.change === 'modified' ? (
                <Parts parts={entry.parts} />
              ) : (
                <span>{entry.text || t('versions.compare.empty')}</span>
              )}
            </Item>
          ),
        )}
      </ul>
    </Limited>
  );
}

/**
 * Miniature d'une page de carnet : SVG en image (aucun script ne s'y exécute), à la taille de la
 * page (ADR 0022 §5). Toutes ont la même largeur ; la hauteur suit les proportions de la page.
 * `like` : taille de la page de l'autre côté, que prend la place vide d'une page absente.
 */
function Thumb({
  content,
  index,
  label,
  like,
}: {
  content: unknown;
  index: number | null;
  label: string;
  like: PageSize;
}) {
  const thumb = useMemo(() => notebookThumb(content, index), [content, index]);
  const { width, height } = thumb?.size ?? like;
  const style = { aspectRatio: `${width} / ${height}` };
  return thumb ? (
    <img
      className="version-thumb"
      style={style}
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(thumb.svg)}`}
      alt={label}
    />
  ) : (
    <span className="version-thumb empty" style={style} aria-hidden />
  );
}

function NotebookChanges({
  before,
  after,
  entries,
}: {
  before: Page;
  after: Page;
  entries: ReturnType<typeof compareNotebooks>;
}) {
  const t = useT();
  return (
    <Limited count={entries.length} limit={THUMBS}>
      <ul className="version-compare-list">
        {entries.slice(0, THUMBS).map((entry) => (
          <Item key={`${entry.change}:${entry.id}`} change={entry.change}>
            <span>
              {t('versions.compare.notebookPage', { n: entry.after ?? entry.before ?? 0 })}
              {' · '}
              {t('versions.compare.strokes', { before: entry.strokes[0], after: entry.strokes[1] })}
            </span>
            <span className="version-thumbs">
              <Thumb
                content={before.content}
                index={entry.before}
                label={t('versions.compare.thumbBefore', { n: entry.before ?? 0 })}
                like={pageSize(notebookPageAt(after.content, entry.after))}
              />
              <Thumb
                content={after.content}
                index={entry.after}
                label={t('versions.compare.thumbAfter', { n: entry.after ?? 0 })}
                like={pageSize(notebookPageAt(before.content, entry.before))}
              />
            </span>
          </Item>
        ))}
      </ul>
    </Limited>
  );
}

/** Liste coupée au-delà de `SHOWN` changements, avec le nombre de ceux qui ne sont pas montrés. */
function Limited({
  count,
  limit = SHOWN,
  children,
}: {
  count: number;
  limit?: number;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <>
      {children}
      {count > limit && (
        <p className="faint">{t('versions.compare.more', { count: count - limit })}</p>
      )}
    </>
  );
}
