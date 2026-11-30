import { tabKey } from '@/features/tabs/model';
import { flushPendingSaves } from '@/lib/hooks';
import { useTabs } from './tabs';
import { useUiStore } from './ui';
import { useWorkspace } from './workspace';

/*
 * Les trois façons d'ouvrir une ligne de base (ADR 0021 §4). Une ligne se désigne par le couple
 * base et ligne (§1) ; elle n'entre pas dans `pages`, et c'est la vue de sa base qui l'affiche.
 *
 * Avant de changer de façon, ce qui attend d'être enregistré l'est (`settle`) : la fiche que l'on
 * quitte reste montée le temps de sa sortie, et la suivante lirait un contenu déjà dépassé.
 */

/**
 * Écrit tout de suite ce qui attendait : le titre en cours de saisie dans une fiche (il s'écrit en
 * quittant son champ), le contenu, les cellules. Seul un champ d'une fiche perd le focus : celui
 * d'un bouton hors de la fiche (agenda, palette) reste où il est.
 */
function settle() {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest('.row-sheet')) active.blur();
  flushPendingSaves();
}

/** Ferme le volet s'il montre une ligne de cette base : elle va s'afficher autrement. */
function closeDrawer(pageId: string) {
  const { openRow, setOpenRow } = useUiStore.getState();
  if (openRow?.pageId === pageId) setOpenRow(null);
}

/** En volet, par-dessus sa base : l'ouverture par défaut. */
export function openRowInDrawer(pageId: string, rowId: string) {
  settle();
  useWorkspace.getState().open(pageId);
  useUiStore.getState().setOpenRow({ pageId, rowId });
}

/** En pleine page, à la place de ce que montre l'onglet courant (comme un lien). */
export function openRowAsPage(pageId: string, rowId: string) {
  settle();
  closeDrawer(pageId);
  useWorkspace.getState().open(pageId, rowId);
}

/** Dans un nouvel onglet, à droite de l'onglet courant ; s'il existe déjà, il est affiché. */
export function openRowInTab(pageId: string, rowId: string) {
  settle();
  closeDrawer(pageId);
  useTabs.getState().openInNewTab(pageId, rowId);
}

/**
 * Ouvre une ligne depuis ailleurs que sa base (résultat de recherche, agenda) : en volet, comme
 * depuis sa base. Si la ligne a déjà son onglet, c'est lui qui s'affiche : la rouvrir en volet
 * la montrerait à deux endroits.
 */
export function openRow(pageId: string, rowId: string) {
  const key = tabKey({ pageId, rowId });
  if (useTabs.getState().tabs.some((tab) => tabKey(tab) === key)) openRowAsPage(pageId, rowId);
  else openRowInDrawer(pageId, rowId);
}
