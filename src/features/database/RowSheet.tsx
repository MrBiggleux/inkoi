import {
  AppWindow,
  ChevronDown,
  ChevronUp,
  Copy,
  ImagePlus,
  Link2,
  Maximize2,
  PanelRightOpen,
  Plus,
  SmilePlus,
  Trash2,
} from 'lucide-react';
import { lazy, Suspense, type MouseEvent, type RefObject } from 'react';
import { holdFocus } from '@/app/focus';
import { copyRowLink } from '@/app/pageLink';
import { askConfirm } from '@/bestiaire/confirm';
import { focusOrigin } from '@/bestiaire/focus';
import { Popover } from '@/components/Popover';
import { MenuItem, MenuList, MenuSeparator } from '@/components/ui';
import { readRowLayout } from '@/features/recipes/model';
import { RecipeChips, RecipePhoto } from '@/features/recipes/RecipeParts';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import { relativeTime } from '@/lib/time';
import { openRowAsPage, openRowInDrawer, openRowInTab } from '@/store/rowTarget';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { Cell } from './Cell';
import { useDatabase } from './context';
import { PropertyIcon } from './icons';
import type { Row } from './model';
import { deleteRow } from './ops';
import { rowTitle } from './relations';
import { useRowActions, type Direction, type RowFrame } from './rowActions';
import type { RowHeadAdd } from './RowHead';
import { rowCover } from './rowLook';
import { useRowImageMove } from './useRowImageMove';
import { titleProperty } from './values';
import { openFrom, opener, wantsNewTab } from '@/app/pageOpener';

/*
 * Ce que partagent les deux fiches d'une ligne (ADR 0021 §4) : le volet (`RowDrawer`) et la
 * pleine page (`RowPage`). Même contenu, mêmes actions, même menu ; seul le cadre change. Leurs
 * crochets sont dans `rowActions.ts`.
 */

// L'éditeur des documents n'est chargé qu'à l'ouverture d'une ligne.
const RowContentEditor = lazy(() =>
  import('./RowContentEditor').then((m) => ({ default: m.RowContentEditor })),
);

/** Ligne précédente et suivante, dans l'ordre de la vue active. */
export function RowNav({
  row,
  directionRef,
  small = false,
}: {
  row: Row;
  /** Commande de ligne de liste (`.icon-btn.small`) : dans la rangée du fil d'Ariane. */
  small?: boolean;
  /** Ref de `useRowFocus` : le sens du passage y est noté, pour y remettre le focus. */
  directionRef: RefObject<Direction | null>;
}) {
  const t = useT();
  const { openRow } = useDatabase();
  const { previous, next } = useRowActions(row);
  const go = (to: Row | undefined, where: Direction) => {
    if (!to) return;
    directionRef.current = where;
    openRow(to.id);
  };
  /**
   * Ligne voisine dans un nouvel onglet (#518) : Ctrl / ⌘ + clic, clic du milieu ou Ctrl / ⌘ +
   * Entrée. Un clic simple la montre ici (`go`), le focus gardé sur la flèche (`useRowFocus`).
   * Pas de menu : une flèche n'est pas un lien.
   */
  const inTab = (to: Row | undefined) =>
    to ? opener((newTab) => newTab && openRow(to.id, 'tab'), { menu: false }) : {};
  const click = (e: MouseEvent, to: Row | undefined, where: Direction) => {
    if (to && wantsNewTab(e)) openFrom(() => openRow(to.id, 'tab'), true);
    else go(to, where);
  };
  return (
    <>
      <button
        className={small ? 'icon-btn small' : 'icon-btn'}
        data-row-nav="previous"
        title={t('database.row.previous')}
        aria-label={t('database.row.previous')}
        disabled={!previous}
        {...inTab(previous)}
        onClick={(e) => click(e, previous, 'previous')}
      >
        <ChevronUp size={16} />
      </button>
      <button
        className={small ? 'icon-btn small' : 'icon-btn'}
        data-row-nav="next"
        title={t('database.row.next')}
        aria-label={t('database.row.next')}
        disabled={!next}
        {...inTab(next)}
        onClick={(e) => click(e, next, 'next')}
      >
        <ChevronDown size={16} />
      </button>
    </>
  );
}

/**
 * Menu d'une ligne ouverte. En volet : l'ouvrir en pleine page ou dans un onglet ; en pleine
 * page : la rouvrir en volet. Puis les actions de la ligne. Chaque entrée qui retire la fiche de
 * l'écran rend le focus à la page (`holdFocus`) : le bouton du menu disparaît avec elle.
 */
export function RowMenu({
  row,
  frame,
  anchor,
  onClose,
  add,
}: {
  row: Row;
  frame: RowFrame;
  anchor: HTMLElement | null;
  onClose: () => void;
  /** Icône et couverture à ajouter (en-tête d'une ligne en pleine page), ouvertes sous le menu. */
  add?: RowHeadAdd;
}) {
  const t = useT();
  const { pageId, db, change } = useDatabase();
  // Bouton du menu : le choix d'une icône ou d'une couverture s'ouvre sous lui.
  const button = anchor;
  const { duplicate, addAtEnd } = useRowActions(row);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  /** La fiche change de cadre : le focus va à ce qui prend sa place. */
  const leave = (action: () => void) =>
    run(() => {
      action();
      holdFocus(null);
    });

  const remove = async () => {
    // Avant la confirmation : après elle, le focus est revenu au bouton du menu.
    const origin = focusOrigin();
    const ok = await askConfirm({
      title: t('database.row.deleteTitle'),
      confirmLabel: t('database.delete'),
      danger: true,
    });
    if (!ok) return;
    change((d) => deleteRow(d, row.id));
    // Pleine page : la base prend la place de la ligne ; volet : il se ferme. Dans les deux cas
    // le bouton du menu disparaît : le focus va à la page.
    if (frame === 'page') useWorkspace.getState().open(pageId);
    else useUiStore.getState().setOpenRow(null);
    holdFocus(origin);
  };

  return (
    <Popover anchor={anchor} onClose={onClose} placement="bottom-end">
      <MenuList label={t('database.row.actions')} onClose={onClose}>
        {frame === 'drawer' ? (
          <>
            <MenuItem
              icon={<Maximize2 size={15} />}
              label={t('database.row.openFullPage')}
              onClick={leave(() => openRowAsPage(pageId, row.id))}
            />
            <MenuItem
              icon={<AppWindow size={15} />}
              label={t('shell.tabs.openInNewTab')}
              onClick={leave(() => openRowInTab(pageId, row.id))}
            />
          </>
        ) : (
          // Sans `holdFocus` : le volet prend le focus en s'ouvrant.
          <MenuItem
            icon={<PanelRightOpen size={15} />}
            label={t('database.row.openInDrawer')}
            onClick={run(() => openRowInDrawer(pageId, row.id))}
          />
        )}
        {/* Une mention de la ligne, à coller dans une page ou dans une autre ligne (ADR 0021 §5). */}
        <MenuItem
          icon={<Link2 size={15} />}
          label={t('database.row.copyLink')}
          onClick={run(() => void copyRowLink(pageId, row.id, rowTitle(db, row)))}
        />
        {(add?.icon || add?.cover) && <MenuSeparator />}
        {add?.icon && (
          <MenuItem
            icon={<SmilePlus size={15} />}
            label={t('database.row.addIcon')}
            onClick={run(() => button && add.icon?.(button))}
          />
        )}
        {add?.cover && (
          <MenuItem
            icon={<ImagePlus size={15} />}
            label={t('cover.add')}
            onClick={run(() => button && add.cover?.(button))}
          />
        )}
        <MenuSeparator />
        {/* Le volet a son bouton « Nouvelle ligne » en pied ; la page, cette entrée. */}
        {frame === 'page' && (
          <MenuItem
            icon={<Plus size={15} />}
            label={t('database.newRow')}
            hint={shortcutText('submit', t)}
            onClick={leave(addAtEnd)}
          />
        )}
        <MenuItem
          icon={<Copy size={15} />}
          label={t('database.row.duplicate')}
          onClick={run(() => void duplicate())}
        />
        <MenuItem
          icon={<Trash2 size={15} />}
          label={t('database.delete')}
          danger
          onClick={run(() => void remove())}
        />
      </MenuList>
    </Popover>
  );
}

/**
 * Corps d'une ligne ouverte, sous son en-tête : ses propriétés, son contenu riche (#163), ses
 * dates. La mise en page « recette » (D7.4) en est une variante.
 */
export function RowBody({ row, frame }: { row: Row; frame: RowFrame }) {
  const { pageId, db, showPreview } = useDatabase();
  const t = useT();
  const title = titleProperty(db);
  const layout = readRowLayout(db);
  const cover = rowCover(row);
  // « Mettre en couverture » sur les images du contenu (et l'éditeur, pour le geste inverse).
  const imageMove = useRowImageMove(row.id);

  const props = (
    <div className="row-props">
      {db.properties
        .filter((p) => p.id !== title.id)
        .map((p) => (
          <div key={p.id} className="row-prop">
            <span className="row-prop-label">
              <PropertyIcon type={p.type} /> {p.name}
            </span>
            <div className="row-prop-value">
              <Cell row={row} property={p} variant="form" />
            </div>
          </div>
        ))}
    </div>
  );

  return (
    <>
      {/* Recette : sa photo, sauf si c'est la couverture, déjà en bandeau au-dessus. */}
      {layout && cover?.type !== 'image' && <RecipePhoto pageId={pageId} db={db} row={row} />}
      {layout && <RecipeChips db={db} row={row} />}
      {/* Recette : les propriétés se replient sous les pastilles, la recette d'abord. */}
      {layout ? (
        <details className="recipe-props">
          <summary>{t('recipes.allProperties')}</summary>
          {props}
        </details>
      ) : (
        props
      )}
      <section className="row-content-section" aria-label={t('database.row.content')}>
        <Suspense fallback={<div className="row-content loading" aria-busy="true" />}>
          <RowContentEditor
            key={row.id}
            pageId={pageId}
            rowId={row.id}
            overlay={frame === 'drawer'}
            imageCover={imageMove.options}
            onPreview={(preview) => showPreview(row.id, preview)}
          />
        </Suspense>
      </section>
      {/* En pleine page, la dernière modification est dans l'en-tête, comme pour une page. */}
      {frame === 'drawer' && (
        <p className="faint row-dates">
          {t('database.row.dates', {
            created: relativeTime(row.createdAt),
            updated: relativeTime(row.updatedAt),
          })}
        </p>
      )}
    </>
  );
}
