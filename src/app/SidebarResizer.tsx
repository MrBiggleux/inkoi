import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { SIDEBAR_WIDTH } from '@/features/theme/tokens';
import { useT } from '@/i18n';
import { useThemeStore } from '@/store/theme';
import { useUiStore } from '@/store/ui';

/** En dessous de cette largeur, relâcher la poignée replie la barre (comme dans Notion ou VS Code). */
const COLLAPSE_BELOW = 140;
const KEY_STEP = 16;

/**
 * Poignée sur le bord intérieur de la barre latérale : glisser pour la redimensionner,
 * double-clic pour revenir à la largeur par défaut, flèches du clavier une fois sélectionnée.
 */
export function SidebarResizer() {
  const t = useT();
  const width = useThemeStore((s) => s.theme.layout.sidebarWidth);
  const side = useThemeStore((s) => s.theme.layout.sidebarSide);
  const setSidebarWidth = useThemeStore((s) => s.setSidebarWidth);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const drag = useRef<{ startX: number; startWidth: number; raw: number } | null>(null);
  const [collapsing, setCollapsing] = useState(false);
  // Barre à droite : la poignée est à sa gauche et le sens du glissement s'inverse.
  const direction = side === 'left' ? 1 : -1;

  const end = () => {
    document.documentElement.classList.remove('resizing-sidebar');
    setCollapsing(false);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startWidth: width, raw: width };
    // Pas de transition ni de sélection de texte pendant le glissement.
    document.documentElement.classList.add('resizing-sidebar');
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current) return;
    const raw = drag.current.startWidth + (event.clientX - drag.current.startX) * direction;
    drag.current.raw = raw;
    setCollapsing(raw < COLLAPSE_BELOW);
    setSidebarWidth(raw);
  };

  const onPointerUp = () => {
    const current = drag.current;
    drag.current = null;
    end();
    if (current && current.raw < COLLAPSE_BELOW) {
      // La barre se replie et retrouvera sa largeur d'avant à la réouverture.
      setSidebarWidth(current.startWidth);
      toggleSidebar();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const steps: Record<string, number> = {
      ArrowRight: width + KEY_STEP * direction,
      ArrowLeft: width - KEY_STEP * direction,
      Home: SIDEBAR_WIDTH.min,
      End: SIDEBAR_WIDTH.max,
    };
    if (!(event.key in steps)) return;
    event.preventDefault();
    setSidebarWidth(steps[event.key]);
  };

  return (
    <div
      className={`side-resizer${collapsing ? ' collapsing' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('shell.sidebarResizer.label')}
      aria-valuemin={SIDEBAR_WIDTH.min}
      aria-valuemax={SIDEBAR_WIDTH.max}
      aria-valuenow={width}
      title={t('shell.sidebarResizer.hint')}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => setSidebarWidth(SIDEBAR_WIDTH.default)}
      onKeyDown={onKeyDown}
    />
  );
}
