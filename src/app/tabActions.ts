import { focusOrigin } from '@/bestiaire/focus';
import { useTabs } from '@/store/tabs';
import { holdFocus } from './focus';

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
