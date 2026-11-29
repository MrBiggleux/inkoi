import { useMemo, type ReactNode } from 'react';
import { readLook, shellAttributes } from '@/features/appearance/model';
import { useLibrary } from '@/store/library';
import { useThemeStore } from '@/store/theme';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';

/**
 * Conteneur de la coque (`.app`) : barre de titre, panneaux et page. « L'interface suit la page »
 * (ADR 0019 §1) : il porte la teinte de la page ouverte en variables locales, lues par
 * `shell.css`, jamais `:root` : les fenêtres et les réglages, rendus à côté de lui, gardent la
 * palette de l'application. L'Accueil, la Bibliothèque, GitHub et une page sans fond ni
 * arrière-plan ne teintent rien ; le contraste élevé est écarté par le CSS.
 *
 * Astuce React : ce composant reçoit ses enfants déjà créés par `App`. Quand la teinte change, lui
 * seul est rendu de nouveau : React retrouve les mêmes éléments `children` et ne redessine ni la
 * barre de titre ni les panneaux (l'équivalent d'une projection de contenu `<ng-content>`).
 */
export function AppShell({ children }: { children: ReactNode }) {
  // Réglage lu avant de teinter : pas d'éclair de couleur au démarrage s'il est coupé.
  const follow = useThemeStore((s) => s.loaded && s.followPage);
  const onPage = useUiStore((s) => s.view === 'page');
  const currentId = useWorkspace((s) => s.currentId);
  const appearance = useLibrary((s) =>
    currentId ? s.metas.get(currentId)?.appearance : undefined,
  );
  const look = useMemo(() => readLook(appearance), [appearance]);
  // Feuille : un document seulement, comme dans `PageView`. La liste des pages n'est parcourue
  // que pour une page réglée en feuille.
  const sheet = useWorkspace(
    (s) => !!look.sheet && s.pages.find((p) => p.id === s.currentId)?.kind === 'document',
  );
  const shell = useMemo(
    () => (follow && onPage ? shellAttributes(look, sheet) : null),
    [follow, onPage, look, sheet],
  );
  return (
    <div className="app" style={shell?.style} {...shell?.data}>
      {children}
    </div>
  );
}
