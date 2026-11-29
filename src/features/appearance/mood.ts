import { useMemo } from 'react';
import { useSystemContrast } from '@/features/theme/useSystemContrast';
import { useLibrary } from '@/store/library';
import { useThemeStore } from '@/store/theme';
import { useWorkspace } from '@/store/workspace';
import { moodAttributes, readLook, type PageLook } from './model';

/**
 * Ambiance fixe d'une apparence sous le thème courant (ADR 0019 §4) : les attributs à poser sur le
 * conteneur de la page, ou sur celui de la coque (`moodAttributes`). Vide quand la page suit le
 * thème : sans ambiance, thème déjà de cette famille, contraste élevé ou couleurs forcées.
 *
 * Astuce React : chaque sélecteur ne lit qu'une valeur simple du thème ; le composant n'est rendu
 * de nouveau que si la palette, la coloration du code ou l'ombre change, pas à chaque réglage
 * (l'équivalent d'un `select` NgRx suivi d'un `distinctUntilChanged`).
 */
export function useMoodAttributes(look: PageLook): Record<string, string> {
  const palette = useThemeStore((s) => s.theme.palette);
  const codeColors = useThemeStore((s) => s.theme.codeColors);
  const shadow = useThemeStore((s) => s.theme.shape.shadow);
  const { high } = useSystemContrast();
  return useMemo(
    () => moodAttributes(look, { palette, codeColors, shadow }, high),
    [look, palette, codeColors, shadow, high],
  );
}

/**
 * La page ouverte s'affiche-t-elle en sombre ? Vrai sous un thème sombre, ou quand son ambiance
 * fixe l'assombrit sous un thème clair. Pour ce qui choisit ses couleurs hors du CSS et ne peut
 * donc pas suivre les jetons du conteneur (le rendu des diagrammes Mermaid).
 */
export function usePageDark(): boolean {
  const dark = useThemeStore((s) => s.theme.dark);
  const currentId = useWorkspace((s) => s.currentId);
  const appearance = useLibrary((s) =>
    currentId ? s.metas.get(currentId)?.appearance : undefined,
  );
  const look = useMemo(() => readLook(appearance), [appearance]);
  return useMoodAttributes(look)['data-kind'] === 'dark' || dark;
}
