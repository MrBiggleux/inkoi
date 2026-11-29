import { readBootAppearance } from '@/features/theme/boot';
import { currentSystemContrast } from '@/features/theme/useSystemContrast';
import { applyTheme, useThemeStore } from '@/store/theme';

/**
 * Sans copie de l'apparence, durée au plus pendant laquelle la fenêtre attend les réglages avant
 * de se montrer quand même, avec le thème par défaut (moteur qui ne répond pas). Large : le
 * contenu a besoin du même moteur, et rien d'autre que le thème n'attend cette lecture.
 */
export const FIRST_PAINT_LIMIT = 2000;

/**
 * Première image : à appeler dans `main.tsx`, avant le premier rendu de React.
 *
 * - **Copie de l'apparence présente** (`features/theme/boot.ts`, tous les lancements sauf le
 *   premier) : le magasin a démarré dessus, et le thème est posé sur le document tout de suite,
 *   contraste du système compris. La première image est la bonne, sans rien attendre.
 * - **Pas de copie** (premier lancement, premier lancement après la mise à jour qui l'a
 *   introduite, stockage vidé) : on ne sait pas encore quel thème a le profil. L'application est
 *   montée et charge son contenu normalement, mais reste invisible sur le fond du système
 *   (`data-boot='pending'`, styles/themes.css) jusqu'à la lecture des réglages : un profil sur
 *   Papeterie ou sur un thème sombre ne voit pas le thème par défaut, même un instant.
 *
 * Dans les deux cas, les réglages sont lus sans attendre le premier rendu ; `App` rejoint cette
 * lecture (`load` ne relit pas pendant qu'une lecture est en cours).
 *
 * Avant cela, le navigateur a pu peindre une page vide : elle est sur le fond du système, ou de
 * la luminosité du thème s'il ne suit pas le système (`public/first-paint.js`, script bloquant
 * d'`index.html`, qui lit la même copie).
 */
export function startAppearance(): void {
  const root = document.documentElement;
  const apply = () => {
    const { theme, systemContrast } = useThemeStore.getState();
    applyTheme(theme, currentSystemContrast(systemContrast));
  };
  const known = readBootAppearance() !== null;
  const ready = useThemeStore.getState().load();
  // Luminosité donnée à la page vide d'avant le démarrage (public/first-paint.js) : elle a servi.
  delete root.dataset.bootKind;
  if (known) {
    apply();
    return;
  }
  root.dataset.boot = 'pending';
  const show = () => {
    if (root.dataset.boot === undefined) return;
    // Le thème est posé avant de montrer, et ses styles calculés tant que les transitions sont
    // coupées (`data-boot`) : rien ne passe en fondu du thème par défaut à celui du profil.
    // React le reposera après son rendu, à l'identique.
    apply();
    void root.offsetWidth;
    delete root.dataset.boot;
  };
  void ready.then(show, show);
  window.setTimeout(show, FIRST_PAINT_LIMIT);
}
