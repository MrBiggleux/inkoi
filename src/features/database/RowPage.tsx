import { MoreHorizontal } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { holdFocus } from '@/app/focus';
import { focusLost } from '@/bestiaire/focus';
import { PageBreadcrumb } from '@/components/PageHead';
import { PageIcon } from '@/components/PageIcon';
import { useAnchor } from '@/components/Popover';
import { readRowLayout } from '@/features/recipes/model';
import { RecipePrintButton } from '@/features/recipes/RecipeParts';
import { useT } from '@/i18n';
import { relativeTime } from '@/lib/time';
import { useDatabase } from './context';
import { addRowOnSubmit, useRowActions, useRowFocus } from './rowActions';
import { RowCover, RowHead } from './RowHead';
import { rowCover } from './rowLook';
import { RowBody, RowMenu, RowNav } from './RowSheet';

/**
 * Ligne ouverte en pleine page (ADR 0021 §4) : sur la surface de contenu, à la place de la vue de
 * sa base. La barre de titre, les onglets et le panneau de droite restent ; la coque garde la
 * teinte de la base. C'est la mise en page d'une page ordinaire : le bandeau sur toute la largeur,
 * puis, dans la colonne du texte, le fil d'Ariane, l'icône, le titre, les propriétés et le contenu.
 *
 * - Fil d'Ariane : les pages parentes de la base, puis la base, qui y ramène. À sa droite, la
 *   place de la ligne dans la vue active et ses voisines.
 * - La ligne ne quitte pas sa base : rendue par `DatabaseView`, elle écrit par elle, et passer de
 *   la base à l'une de ses lignes ne relit rien.
 * - Une ligne absente (supprimée) ne rend rien : la base prend aussitôt sa place (`useRowTabs`).
 */
export function RowPage({ rowId }: { rowId: string }) {
  const { pageId, db } = useDatabase();
  const t = useT();
  const row = db.rows.find((r) => r.id === rowId);
  const { index, count, addAtEnd } = useRowActions(row);
  const menu = useAnchor();
  const sheet = useRef<HTMLDivElement>(null);
  // Ligne précédente, suivante, ou liée : le focus suit la ligne affichée.
  const directionRef = useRowFocus(sheet, row?.id);
  /*
   * La page de la ligne quitte l'écran alors qu'elle avait le focus (sa base mise à la corbeille,
   * remplacée par la synchronisation, son onglet fermé) : il va à la page qui prend sa place, pas
   * sur `<body>` (docs/UI.md §4). Ce qui l'a pris entre-temps (l'arbre, un onglet) le garde.
   */
  const shown = useRef<object | null>(null);
  useEffect(() => {
    const token = {};
    shown.current = token;
    return () => {
      // Un instant plus tard : en développement, React rejoue une fois chaque effet (mode strict).
      queueMicrotask(() => {
        if (shown.current !== token) return;
        shown.current = null;
        if (focusLost()) holdFocus(null);
      });
    };
  }, []);
  if (!row) return null;
  // Fiche mise en page (D7.4) : livre de recettes.
  const layout = readRowLayout(db);
  const cover = rowCover(row);

  return (
    <div
      ref={sheet}
      className={`row-page row-sheet${layout ? ' recipe-sheet' : ''}`}
      // Ctrl/⌘ + Entrée : ligne suivante vierge, comme dans le volet.
      onKeyDown={(e) => void addRowOnSubmit(e, addAtEnd)}
    >
      {/* Astuce React : la même clé sur le bandeau, l'en-tête et le corps les remonte à chaque
          ligne (repositionnement en cours, titre en saisie, éditeur du contenu). */}
      <RowCover key={`cover:${row.id}`} row={row} />
      <div className={`page page-row${cover ? ' has-cover' : ''}`}>
        <RowHead
          key={`head:${row.id}`}
          row={row}
          before={
            <div className="row-crumbs">
              <PageBreadcrumb pageId={pageId} self />
              {index >= 0 && (
                <span className="faint row-position">
                  {index + 1} / {count}
                </span>
              )}
              <RowNav row={row} directionRef={directionRef} small />
            </div>
          }
          meta={
            <div className="page-meta">
              <span className="kind-pill kind-database">
                <PageIcon kind="database" size={12} />
                <span className="kind-pill-label">{t('database.row.record')}</span>
              </span>
              {/* Comme sous la pastille d'une page : la dernière modification. */}
              <span className="faint">
                {t('shell.pageHeader.modified', { time: relativeTime(row.updatedAt) })}
              </span>
            </div>
          }
          actions={(add) => (
            <>
              {layout && <RecipePrintButton pageId={pageId} db={db} row={row} />}
              <button
                className="icon-btn"
                title={t('database.row.actions')}
                aria-label={t('database.row.actions')}
                aria-haspopup="menu"
                aria-expanded={!!menu.anchor}
                onClick={menu.toggle}
              >
                <MoreHorizontal size={17} />
              </button>
              <RowMenu row={row} frame="page" anchor={menu.anchor} onClose={menu.close} add={add} />
            </>
          )}
        />
        <RowBody key={`body:${row.id}`} row={row} frame="page" />
      </div>
    </div>
  );
}
