import { focusOrigin } from '@/bestiaire/focus';
import { useShortcut } from '@/lib/hooks';
import { currentTabKey, useTabs } from '@/store/tabs';
import { focusSurface, holdFocus } from './focus';

/**
 * Ferme un onglet sans perdre le focus (docs/UI.md §4). L'onglet de la page affichée emporte ce
 * qui avait le focus (le texte, un bouton de la page), et le bouton de fermeture disparaît avec
 * son onglet : le focus va alors à la page qui prend la place, à son texte dès qu'il est là. Ce
 * qui a gardé le focus (le texte de la page, quand on ferme un autre onglet) le garde.
 */
export function closeTab(key: string) {
  const origin = focusOrigin();
  useTabs.getState().close(key);
  holdFocus(origin);
}

/**
 * Onglet neuf sur l'Accueil (#518) : bouton « + », raccourci `newTab`. Le focus va à l'Accueil,
 * dans l'onglet neuf : Tab mène à ses pages.
 */
export function openNewTab() {
  useTabs.getState().newTab();
  requestAnimationFrame(focusSurface);
}

/** Ferme l'onglet neuf : la page de l'onglet courant revient, et le focus avec elle. */
export function closeFreshTab() {
  const origin = focusOrigin();
  useTabs.getState().closeFresh();
  holdFocus(origin);
}

/** Ferme l'onglet affiché : l'onglet neuf s'il est là (#518), sinon celui de la page courante. */
export function closeCurrentTab() {
  if (useTabs.getState().fresh) return closeFreshTab();
  // L'onglet affiché : une page, ou une ligne ouverte en pleine page (ADR 0021 §4).
  const key = currentTabKey();
  if (key) closeTab(key);
}

/** Raccourcis des onglets (#292, #518), posés une fois par `App`. */
export function useTabShortcuts() {
  useShortcut('nextTab', () => useTabs.getState().cycle(1));
  useShortcut('prevTab', () => useTabs.getState().cycle(-1));
  useShortcut('closeTab', closeCurrentTab);
  useShortcut('reopenTab', () => useTabs.getState().reopen());
  useShortcut('newTab', openNewTab);
}
