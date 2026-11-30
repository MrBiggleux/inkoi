import { Maximize2, MoreHorizontal, Plus, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { holdFocus } from '@/app/focus';
import { focusOrigin } from '@/bestiaire/focus';
import { useAnchor } from '@/components/Popover';
import { readRowLayout } from '@/features/recipes/model';
import { RecipePrintButton } from '@/features/recipes/RecipeParts';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import { openRowAsPage } from '@/store/rowTarget';
import { useUiStore } from '@/store/ui';
import { useDatabase } from './context';
import { addRowOnSubmit, useRowActions, useRowFocus } from './rowActions';
import { RowCover, RowHead } from './RowHead';
import { rowCover } from './rowLook';
import { RowBody, RowMenu, RowNav } from './RowSheet';

/**
 * Ligne ouverte en volet (ADR 0021 §4), l'ouverture par défaut : toutes ses propriétés et son
 * contenu riche (#163), par-dessus sa base. Son menu l'ouvre en pleine page ou dans un onglet.
 *
 * Le volet se pose sur la surface de contenu (`main.main`), pas sur la fenêtre : la barre de
 * titre, les onglets et le panneau de droite restent utilisables, et Insérer comme Format
 * agissent sur le contenu de la ligne. Écran étroit : il prend toute la fenêtre (shell.css).
 */
export function RowDrawer({ rowId }: { rowId: string | null }) {
  const { pageId, db } = useDatabase();
  const t = useT();
  const setOpenRow = useUiStore((s) => s.setOpenRow);
  const row = db.rows.find((r) => r.id === rowId);
  const { index, count, addAtEnd } = useRowActions(row);
  // Fiche mise en page (D7.4) : livre de recettes.
  const layout = readRowLayout(db);
  const cover = row ? rowCover(row) : null;
  const menu = useAnchor();
  const close = () => setOpenRow(null);
  const open = !!row;

  /*
   * Élément qui avait le focus avant l'ouverture (la carte, la ligne du tableau), à qui le rendre
   * à la fermeture. Lu pendant le rendu où le volet s'ouvre, pas dans un effet : le titre d'une
   * ligne vierge prend le focus dès son insertion dans la page, avant les effets.
   *
   * Astuce React : ajuster un état pendant le rendu (`if (open !== wasOpen) set…`) relance
   * aussitôt ce rendu avec la nouvelle valeur, avant tout affichage.
   */
  const [origin, setOrigin] = useState(() => (open ? focusOrigin() : null));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOrigin(focusOrigin());
  }

  const drawer = useRef<HTMLElement>(null);
  // Ouverture en cours (voir le nettoyage de l'effet).
  const opening = useRef<object | null>(null);
  // Le focus entre dans le volet à l'ouverture (Tab mène à ses commandes, pas à celles de la
  // base restée dessous) et revient à la fermeture d'où il venait, sinon à la page.
  useEffect(() => {
    if (!open) return;
    const token = {};
    opening.current = token;
    const node = drawer.current;
    // Sur le volet lui-même (`tabIndex={-1}`), pas en attente comme sur la surface de contenu
    // (`restFocus`) : ce qui veille sur le focus après une commande (`holdFocus`) le reprendrait
    // pour le rendre à la page restée dessous.
    if (node && !node.contains(document.activeElement)) node.focus({ preventScroll: true });
    return () => {
      // Un instant plus tard : en développement, React rejoue une fois chaque effet (mode
      // strict), et ce nettoyage-là n'est pas une fermeture. L'effet rejoué a alors déjà posé
      // son propre jeton ; sans cette garde, le titre d'une ligne vierge perdait le focus.
      queueMicrotask(() => {
        if (opening.current !== token) return;
        opening.current = null;
        // `holdFocus` : rendu d'abord d'où il venait, puis surveillé un instant. Le panneau de
        // droite suivait le contenu de la ligne ; resté dans l'un de ses champs (« Insérer »), le
        // focus disparaîtrait avec lui une fois le volet sorti de l'écran.
        holdFocus(origin, node);
      });
    };
    // `origin` est relevé au rendu qui ouvre le volet : le même que celui de cet effet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Ligne précédente, suivante, ou liée : le focus suit la ligne affichée.
  const directionRef = useRowFocus(drawer, row?.id);

  /*
   * Échap quand le focus est hors du volet (panneau de droite, barre de titre) : il se ferme
   * quand même. Dans le volet, `onKeyDown` s'en charge.
   *
   * Astuce React : l'écouteur est posé une fois par volet ouvert ; il lit `close` par une `ref`
   * mise à jour dans un effet, pour toujours appeler la version du dernier rendu sans se réabonner.
   */
  // Un menu de l'éditeur était-il ouvert quand Échap a été pressée ? (voir `onKeyDownCapture`)
  const editorMenu = useRef(false);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (drawer.current?.contains(e.target as Node)) return;
      // Une liste, un menu ou une fenêtre ouverte par-dessus se ferme d'abord (comme `Modal`) ;
      // de même, le repositionnement de la couverture s'annule avant que le volet se ferme.
      if (
        document.querySelector(
          '.select-popover, .popover, .context-menu, [aria-modal="true"], .page-cover.repositioning',
        )
      )
        return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const openFullPage = () => {
    if (!row) return;
    openRowAsPage(pageId, row.id);
    // Le volet disparaît avec le bouton pressé : le focus va à la ligne en pleine page.
    holdFocus(null);
  };

  const presence = (
    <AnimatePresence>
      {row && (
        <>
          <motion.div
            className="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={close}
          />
          <motion.aside
            ref={drawer}
            className="drawer row-drawer"
            aria-label={t('database.row.record')}
            tabIndex={-1}
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            onKeyDownCapture={(e) => {
              // Lu avant l'éditeur : son menu (commande « / », mention, emoji) se ferme en
              // traitant la touche, et n'est plus là quand elle remonte jusqu'ici.
              if (e.key === 'Escape')
                editorMenu.current = !!document.querySelector('.slash-anchor');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                /*
                 * Un menu de l'éditeur se ferme d'abord. Dans le texte du contenu, ProseMirror
                 * annule toujours le comportement par défaut d'Échap (`captureKeyDown`) :
                 * `defaultPrevented` n'y dit donc rien, et le volet ne se fermait jamais depuis
                 * son contenu. On s'y fie ailleurs (champ d'un bloc, liste ouverte).
                 */
                const inText = (e.target as Element).classList?.contains('ProseMirror');
                if (inText ? editorMenu.current : e.defaultPrevented) return;
                // Couverture en cours de repositionnement : Échap l'annule (`PageCover`).
                if (e.currentTarget.querySelector('.page-cover.repositioning')) return;
                close();
              }
              // Ctrl/⌘ + Entrée : ligne suivante vierge, comme dans un formulaire de saisie.
              addRowOnSubmit(e, addAtEnd);
            }}
          >
            <header className="drawer-head">
              <span className="faint">{t('database.row.record')}</span>
              {index >= 0 && (
                <span className="faint row-position">
                  {index + 1} / {count}
                </span>
              )}
              <span className="spacer" />
              <RowNav row={row} directionRef={directionRef} />
              <button
                className="icon-btn"
                title={t('database.row.openFullPage')}
                aria-label={t('database.row.openFullPage')}
                onClick={openFullPage}
              >
                <Maximize2 size={15} />
              </button>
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
              <button className="icon-btn" onClick={close} aria-label={t('common.close')}>
                <X size={16} />
              </button>
            </header>
            {/* Astuce React : la clé remonte le corps à chaque ligne (titre en cours de saisie,
                éditeur du contenu) ; le cadre et sa barre, eux, restent en place. */}
            <div
              key={row.id}
              className={`drawer-body row-sheet${layout ? ' recipe-sheet' : ''}${cover ? ' has-cover' : ''}`}
            >
              {/* En-tête d'une page (ADR 0021 §3) : couverture, icône, titre. */}
              <RowCover row={row} />
              <RowHead row={row} />
              <RowBody row={row} frame="drawer" />
            </div>
            <footer className="drawer-foot">
              <button className="add-row-end" onClick={addAtEnd}>
                <Plus size={15} />
                {t('database.newRow')}
                <span className="kbd">{shortcutText('submit', t)}</span>
              </button>
            </footer>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );

  const sheet = (
    <>
      {/* Hors de `AnimatePresence` : pendant sa sortie animée, le volet est rendu tel qu'il était
          au dernier affichage, menu ouvert compris. Ici, le menu se ferme à l'instant. */}
      {row && <RowMenu row={row} frame="drawer" anchor={menu.anchor} onClose={menu.close} />}
      {presence}
    </>
  );

  // Sans surface de contenu (tests, aperçu isolé) : rendu sur place.
  const surface = typeof document === 'undefined' ? null : document.querySelector('main.main');
  return surface ? createPortal(sheet, surface) : sheet;
}
