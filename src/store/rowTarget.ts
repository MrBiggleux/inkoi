import { tabKey } from '@/features/tabs/model';
import { flushPendingSaves } from '@/lib/hooks';
import { useTabs } from './tabs';
import { useUiStore } from './ui';
import { useWorkspace } from './workspace';

/*
 * Les trois façons d'ouvrir une ligne de base (ADR 0021 §4). Une ligne se désigne par le couple
 * base et ligne (§1) ; elle n'entre pas dans `pages`, et c'est la vue de sa base qui l'affiche.
 *
 * Changer de façon passe par `useWorkspace.open`, qui écrit d'abord ce qui attendait (titre ou
 * cellule en cours de saisie, enregistrements retardés) et ferme le volet : la fiche que l'on
 * quitte reste montée le temps de sa sortie, et la suivante lit la base après ces écritures.
 */

/** En volet, par-dessus sa base : l'ouverture par défaut. */
export function openRowInDrawer(pageId: string, rowId: string) {
  // La saisie en cours, même si la base est déjà affichée (`open` ne fait alors rien de plus).
  flushPendingSaves();
  useWorkspace.getState().open(pageId);
  useUiStore.getState().setOpenRow({ pageId, rowId });
}

/** En pleine page, à la place de ce que montre l'onglet courant (comme un lien). */
export function openRowAsPage(pageId: string, rowId: string) {
  useWorkspace.getState().open(pageId, rowId);
}

/** Dans un nouvel onglet, à droite de l'onglet courant ; s'il existe déjà, il est affiché. */
export function openRowInTab(pageId: string, rowId: string) {
  useTabs.getState().openInNewTab(pageId, rowId);
}

/**
 * Ouvre une ligne depuis ailleurs que sa base (résultat de recherche, agenda) : en volet, comme
 * depuis sa base. Si la ligne a déjà son onglet, c'est lui qui s'affiche : la rouvrir en volet
 * la montrerait à deux endroits. `newTab` (Ctrl / ⌘ + clic, clic du milieu, #518) : dans un
 * nouvel onglet, en pleine page.
 */
export function openRow(pageId: string, rowId: string, newTab = false) {
  if (newTab) return openRowInTab(pageId, rowId);
  const key = tabKey({ pageId, rowId });
  if (useTabs.getState().tabs.some((tab) => tabKey(tab) === key)) openRowAsPage(pageId, rowId);
  else openRowInDrawer(pageId, rowId);
}
