// Repris de Loginu `src/components/dock/Dock.tsx` et `PanelsMenu.tsx` (d1cbe0a), eux-mêmes
// repris de Makeneko : corriger ensemble. Écarts :
// - générique : panneaux, textes et disposition passent par `DockProvider` (ADR 0001) ;
// - `DockLayout` pose la page et les quatre zones (zones latérales en tiroirs sur écran
//   étroit, mode focus) ;
// - menus par le menu contextuel du kit (`contextMenu.ts`), ouverts aussi au clavier (Maj+F10,
//   touche Menu) : un panneau se déplace sans souris ;
// - poignées de zone réglables au clavier (flèches, Origine) ;
// - pastille facultative sur un onglet (`badge`) ;
// - tiroirs fermés par Échap où que soit le focus, et focus rendu quand une zone disparaît avec
//   lui (`useDockFocus`).
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronUp,
  Columns2,
  PanelBottom,
  PanelsTopLeft,
  RotateCcw,
  Rows2,
  SquareStack,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  Fragment,
  useEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { isMenuKey, openMenu, openMenuBelow, openMenuFrom, type MenuItem } from './contextMenu';
import {
  groupActive,
  groupPanels,
  horizontal,
  locate,
  visibleGroups,
  zoneVisible,
  ZONES,
  type DockGroup,
  type DockTarget,
  type Zone,
} from './docking';
import { beginDrag, useDrag, useDropSurface, useDropTarget } from './dockDrag';
import { useDock, useNarrowScreen, type DockLabels } from './dockContext';
import { GROUP_RATIO_LIMITS, type LayoutStore } from './dockLayout';
import { focusLost, restFocus } from './focus';
import './dock.css';

/** Icône de chaque zone (menu d'un onglet, guides de dépôt). */
const ZONE_ICONS: Record<Zone, LucideIcon> = {
  left: ArrowLeftToLine,
  right: ArrowRightToLine,
  bottom: PanelBottom,
  footer: ArrowDownToLine,
};

/**
 * Espace de travail : zones de gauche et de droite sur toute la hauteur, la page au centre
 * avec la zone du bas, et la zone « tout en bas » sur toute la largeur. En mode focus, la page
 * seule ; sur écran étroit, les zones latérales s'ouvrent en tiroirs par-dessus la page.
 */
export function DockLayout({ children }: { children: ReactNode }) {
  const { store, labels } = useDock();
  const focus = store((s) => s.focus);
  const docking = store((s) => s.docking);
  const narrow = useNarrowScreen();
  const left = zoneVisible(docking, 'left');
  // Écran étroit : un seul tiroir à la fois (celui de gauche d'abord).
  const drawer =
    focus || !narrow ? null : left ? 'left' : zoneVisible(docking, 'right') ? 'right' : null;
  const closeDrawers = () => {
    const { collapse } = store.getState();
    collapse('left');
    collapse('right');
  };
  const main = useRef<HTMLDivElement>(null);
  useDockFocus(drawer, closeDrawers, main);
  return (
    <div className={`dock-workspace${focus ? ' focus' : ''}${narrow ? ' narrow' : ''}`}>
      <div className="dock-row">
        {!focus && <DockZone zone="left" />}
        <div className="dock-center">
          <div ref={main} className="dock-main">
            {children}
          </div>
          {!focus && !narrow && <DockZone zone="bottom" />}
        </div>
        {!focus && !(narrow && left) && <DockZone zone="right" />}
        {drawer && (
          <button
            type="button"
            className="dock-backdrop"
            aria-label={labels.closeDrawer}
            onClick={closeDrawers}
          />
        )}
      </div>
      {!focus && !narrow && <DockZone zone="footer" />}
      <DockGuides />
    </div>
  );
}

/** Bouton ou lien pressé : celui qui ouvre un tiroir, même si le navigateur ne lui donne pas le focus. */
const PRESSABLE = 'button, [role="button"], a[href]';

/**
 * Focus du dock : il ne retombe pas sur `<body>` quand une zone disparaît avec lui.
 *
 * - **Tiroir** (écran étroit) : Échap le referme où que soit le focus, et pas seulement depuis
 *   l'intérieur du tiroir ; une liste, un popover, un menu ou une fenêtre ouverts par-dessus se
 *   ferment d'abord. Refermé (Échap, fond, bouton, choix d'une page), il rend le focus à
 *   l'élément qui l'avait à son ouverture : le bouton qui l'a ouvert, le plus souvent.
 * - **Zone repliée ou fermée** alors que le focus y était (bouton de fermeture, raccourci, mode
 *   focus, fenêtre rétrécie) : le focus va à la page.
 *
 * Sous macOS, WebKit ne donne pas le focus à un bouton cliqué : le bouton pressé juste avant
 * l'ouverture est donc retenu à part, et sert quand le focus n'était nulle part.
 */
function useDockFocus(
  drawer: Zone | null,
  closeDrawers: () => void,
  main: RefObject<HTMLDivElement | null>,
) {
  const { focusPage } = useDock();
  // Astuce React : une ref garde ces repères d'un rendu à l'autre sans rien redessiner.
  const track = useRef<{ inZone: boolean; pressed: Element | null; opener: Element | null }>({
    inZone: false,
    pressed: null,
    opener: null,
  });
  const toPage = () => {
    if (focusPage) focusPage();
    if (focusLost() && main.current) restFocus(main.current);
  };
  // La dernière version des fonctions, sans relancer les effets à chaque rendu.
  const latest = useRef({ closeDrawers, toPage });
  useEffect(() => {
    latest.current = { closeDrawers, toPage };
  });

  useEffect(() => {
    const t = track.current;
    const onFocus = (e: FocusEvent) => {
      t.inZone = !!(e.target as Element | null)?.closest?.('.dock');
    };
    const onPress = (e: PointerEvent) => {
      t.pressed = (e.target as Element | null)?.closest?.(PRESSABLE) ?? null;
    };
    // Une touche entre le clic et l'ouverture : le tiroir ne vient pas de ce bouton.
    const onKey = () => {
      t.pressed = null;
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, []);

  useEffect(() => {
    if (!drawer) return;
    const t = track.current;
    const active = document.activeElement;
    t.opener = active && active !== document.body ? active : t.pressed;
    // Fenêtre qui passe sous le seuil : une zone ancrée est un tiroir le temps d'un rendu, avant
    // que l'application ne la replie. Jamais affiché, ce tiroir-là n'a pas de focus à rendre.
    let seen = false;
    const frame = requestAnimationFrame(() => {
      seen = true;
    });
    const onEscape = (e: KeyboardEvent, behind: boolean) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Le focus est resté dans la page, sous le voile (tiroir ouvert par un raccourci) : le
      // tiroir, au-dessus, se ferme avant que la page ne traite la touche. Ailleurs, la touche
      // est d'abord à sa cible (champ en cours de saisie, sélection de l'arbre, palette).
      if (behind !== !!main.current?.contains(e.target as Node | null)) return;
      // Une liste, un popover ou un menu ouvert se ferme seul d'abord (comme pour `Modal`).
      if (document.querySelector('.select-popover, .popover, .context-menu')) return;
      if ((e.target as Element | null)?.closest?.('[data-own-escape]')) return;
      e.preventDefault();
      if (behind) e.stopPropagation();
      latest.current.closeDrawers();
    };
    const first = (e: KeyboardEvent) => onEscape(e, true);
    const last = (e: KeyboardEvent) => onEscape(e, false);
    document.addEventListener('keydown', first, true);
    document.addEventListener('keydown', last);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', first, true);
      document.removeEventListener('keydown', last);
      // Tiroir refermé : le focus revient d'où il venait, sauf s'il est déjà parti ailleurs.
      const { opener } = t;
      t.opener = null;
      if (!seen || !focusLost()) return;
      t.inZone = false;
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
      if (focusLost()) latest.current.toPage();
    };
  }, [drawer, main]);

  // Après chaque changement de disposition : une zone a-t-elle disparu avec le focus ?
  useEffect(() => {
    const t = track.current;
    if (!t.inZone || !focusLost()) return;
    t.inZone = false;
    latest.current.toPage();
  });
}

/**
 * Zone d'ancrage : ses groupes d'onglets, superposés sur les côtés ou côte à côte en bas,
 * séparés par des poignées, et la poignée de redimensionnement de la zone.
 */
export function DockZone({ zone }: { zone: Zone }) {
  const { store, panels } = useDock();
  const docking = store((s) => s.docking);
  const size = store((s) => s.sizes[zone]);
  if (!zoneVisible(docking, zone)) return null;

  const row = horizontal(zone);
  const groups = visibleGroups(docking, zone);
  // Astuce CSS : des `flex-grow` dont la somme est inférieure à 1 ne distribuent qu'une
  // partie de la place libre ; les parts, normalisées, se partagent toute la zone.
  const total = groups.reduce((sum, g) => sum + g.weight, 0);
  const style: CSSProperties = row ? { height: size } : { width: size };

  return (
    <section className={`dock dock-${zone}`} style={style}>
      <Resizer zone={zone} />
      {groups.map((group, i) => {
        const active = groupActive(docking, group);
        return (
          <Fragment key={group.id}>
            {i > 0 && <GroupSplitter zone={zone} a={groups[i - 1]} b={group} />}
            <div className="dock-group" style={{ flexGrow: total > 0 ? group.weight / total : 1 }}>
              <header className="dock-head">
                <GroupTabs group={group} />
                <HideButton zone={zone} group={group} />
              </header>
              <div
                className="dock-body"
                role="tabpanel"
                id={active ? `dock-panel-${active}` : undefined}
              >
                {active && panels[active] && (
                  <Fragment key={active}>{panels[active].render(zone)}</Fragment>
                )}
              </div>
              <GroupGuides zone={zone} group={group} />
            </div>
          </Fragment>
        );
      })}
    </section>
  );
}

/**
 * Bouton de fermeture d'un groupe : replie la zone s'il y est seul (le menu Panneaux la
 * rouvre telle quelle), sinon ferme le groupe (ses panneaux se rouvriront à cette place).
 */
function HideButton({ zone, group }: { zone: Zone; group: DockGroup }) {
  const { store, labels } = useDock();
  const alone = store((s) => visibleGroups(s.docking, zone).length <= 1);
  const title = alone ? labels.collapse : labels.closeGroup;
  return (
    <button
      type="button"
      className="icon-btn small dock-hide"
      title={title}
      aria-label={title}
      onClick={() => store.getState().closeGroup(zone, group.id)}
    >
      <X size={14} />
    </button>
  );
}

/** Entrées du menu d'un onglet : l'ancrer ailleurs, le fermer, replier sa zone. */
function panelMenu(store: LayoutStore, labels: DockLabels, panel: string): MenuItem[] {
  const { docking, move, hide, collapse, resetLayout } = store.getState();
  const { zone, group } = locate(docking, panel);
  return [
    ...ZONES.map((z) => {
      const Icon = ZONE_ICONS[z];
      return {
        label: labels.dock[z],
        icon: z === zone ? <Check size={14} /> : <Icon size={14} />,
        disabled: z === zone,
        onClick: () => move(panel, { zone: z }),
      };
    }),
    {
      label: horizontal(zone) ? labels.splitBeside : labels.splitStacked,
      icon: horizontal(zone) ? <Columns2 size={14} /> : <Rows2 size={14} />,
      disabled: group.panels.length < 2,
      onClick: () => move(panel, { group: group.id, split: 'after' }),
    },
    '-',
    { label: labels.close, icon: <X size={14} />, onClick: () => hide(panel) },
    { label: labels.collapse, icon: <ChevronsDownUp size={14} />, onClick: () => collapse(zone) },
    '-',
    { label: labels.reset, icon: <RotateCcw size={14} />, onClick: resetLayout },
  ];
}

/**
 * Onglets d'un groupe : un clic affiche le panneau, un glisser l'ancre ailleurs (guides de
 * dépôt), un clic droit ou Maj+F10 ouvre son menu. La barre d'onglets reçoit aussi un
 * panneau déposé, à la position marquée (pour réordonner les onglets).
 */
function GroupTabs({ group }: { group: DockGroup }) {
  const { store, panels: registry, labels } = useDock();
  const docking = store((s) => s.docking);
  const panels = groupPanels(docking, group);
  const active = groupActive(docking, group);
  const surfaceId = `dock-tabs:${group.id}`;
  const target = useDropTarget<number>(surfaceId);

  useDropSurface<number>(surfaceId, {
    over: (x) => {
      const strip = document.querySelector(`[data-drop-surface="${surfaceId}"]`);
      const tabs = [...(strip?.querySelectorAll<HTMLElement>('[data-panel-tab]') ?? [])];
      // Avant le premier onglet dont le milieu est à droite du pointeur, sinon à la fin.
      const at = tabs.findIndex((el) => {
        const rect = el.getBoundingClientRect();
        return x < rect.left + rect.width / 2;
      });
      return at < 0 ? group.panels.length : group.panels.indexOf(panels[at]);
    },
    drop: (data, index) => store.getState().move(data.panel, { group: group.id, index }),
  });

  return (
    <div
      className={`dock-tabs${target !== null ? ' drop' : ''}`}
      role="tablist"
      data-drop-surface={surfaceId}
    >
      {panels.map((panel) => {
        const definition = registry[panel];
        if (!definition) return null;
        const { title, icon: Icon, badge } = definition;
        const marker = target !== null && group.panels.indexOf(panel) === target;
        return (
          <button
            key={panel}
            type="button"
            role="tab"
            data-panel-tab={panel}
            aria-selected={active === panel}
            aria-controls={active === panel ? `dock-panel-${panel}` : undefined}
            className={`dock-tab${active === panel ? ' active' : ''}${marker ? ' drop-before' : ''}`}
            title={labels.tabHint}
            onClick={() => store.getState().show(panel)}
            onContextMenu={(e) => openMenu(e, panelMenu(store, labels, panel))}
            onKeyDown={(e) => {
              if (!isMenuKey(e)) return;
              e.preventDefault();
              openMenuFrom(e.currentTarget, panelMenu(store, labels, panel));
            }}
            onPointerDown={(e) => beginDrag(e, { kind: 'panel', panel })}
          >
            <Icon size={14} aria-hidden />
            <span className="dock-tab-label">{title}</span>
            {!!badge && (
              <span className="dock-badge" aria-hidden>
                {badge > 99 ? '99+' : badge}
              </span>
            )}
          </button>
        );
      })}
      {target !== null && target >= group.panels.length && <span className="dock-tab-marker" />}
    </div>
  );
}

type Place = 'before' | 'tabs' | 'after';

/**
 * Guides d'un groupe pendant le glisser d'un onglet : au centre, l'ajouter à ses onglets ;
 * de part et d'autre, ouvrir un nouveau groupe à côté (à gauche / à droite en bas,
 * au-dessus / au-dessous sur les côtés). La place visée se dessine en transparence.
 */
function GroupGuides({ zone, group }: { zone: Zone; group: DockGroup }) {
  const dragging = useDrag((s) => s.data !== null);
  const prefix = `dock-group:${group.id}:`;
  const target = useDrag((s) =>
    s.surface?.startsWith(prefix) ? (s.surface.slice(prefix.length) as Place) : null,
  );
  if (!dragging) return null;
  const row = horizontal(zone);
  return (
    <div className={`group-guides ${row ? 'row' : 'column'}`}>
      {target && <div className={`group-preview ${target}`} />}
      <div className="group-compass">
        {(['before', 'tabs', 'after'] as const).map((place) => (
          <GroupGuide key={place} prefix={prefix} place={place} group={group.id} row={row} />
        ))}
      </div>
    </div>
  );
}

function GroupGuide({
  prefix,
  place,
  group,
  row,
}: {
  prefix: string;
  place: Place;
  group: string;
  row: boolean;
}) {
  const { store, labels } = useDock();
  const id = `${prefix}${place}`;
  const active = useDrag((s) => s.surface === id);
  const target: DockTarget = place === 'tabs' ? { group } : { group, split: place };
  useDropSurface<Place>(id, {
    over: () => place,
    drop: (data) => store.getState().move(data.panel, target),
  });
  const before = place === 'before';
  const Icon =
    place === 'tabs'
      ? SquareStack
      : row
        ? before
          ? ChevronLeft
          : ChevronRight
        : before
          ? ChevronUp
          : ChevronDown;
  const label =
    place === 'tabs'
      ? labels.dropTab
      : row
        ? before
          ? labels.dropLeft
          : labels.dropRight
        : before
          ? labels.dropAbove
          : labels.dropBelow;
  return (
    <div
      className={`dock-guide small${active ? ' active' : ''}`}
      data-drop-surface={id}
      title={label}
      aria-label={label}
    >
      <Icon size={15} />
    </div>
  );
}

/**
 * Guides de dépôt pendant le glisser d'un onglet, comme Visual Studio : une flèche au bord
 * gauche, droit et bas de l'espace de travail (tout en bas : sur toute la largeur), et une
 * boussole au centre (en bas : sous la page) ; la zone visée se dessine en transparence avant
 * le dépôt, et le nom du panneau suit le pointeur.
 */
function DockGuides() {
  const { store, panels, labels } = useDock();
  const data = useDrag((s) => s.data);
  const x = useDrag((s) => s.x);
  const y = useDrag((s) => s.y);
  const target = useDrag((s) =>
    s.surface?.startsWith('dock-guide:') ? (s.target as Zone | null) : null,
  );
  const sizes = store((s) => s.sizes);
  const docking = store((s) => s.docking);
  if (!data || !panels[data.panel]) return null;

  const shown = (zone: Zone) => (zoneVisible(docking, zone) ? sizes[zone] : 0);
  // Aperçu de la zone visée, à sa place réelle.
  const preview = (zone: Zone): CSSProperties => {
    const footer = shown('footer');
    switch (zone) {
      case 'footer':
        return { height: sizes.footer };
      case 'bottom':
        return {
          height: sizes.bottom,
          left: shown('left') + 4,
          right: shown('right') + 4,
          bottom: footer + 4,
        };
      default:
        return { width: sizes[zone], bottom: footer + 4 };
    }
  };
  const { title, icon: Icon } = panels[data.panel];

  return (
    <div className="dock-guides">
      {target && <div key={target} className={`dock-preview ${target}`} style={preview(target)} />}
      {(['left', 'right', 'footer'] as const).map((zone) => (
        <Guide key={zone} zone={zone} edge active={target === zone} />
      ))}
      <div className="dock-compass" aria-label={labels.dockHere}>
        {(['left', 'bottom', 'right'] as const).map((zone) => (
          <Guide key={zone} zone={zone} active={target === zone} />
        ))}
      </div>
      <div className="drag-ghost" style={{ left: x + 12, top: y + 12 }}>
        <Icon size={13} /> {title}
      </div>
    </div>
  );
}

function Guide({ zone, edge = false, active }: { zone: Zone; edge?: boolean; active: boolean }) {
  const { store, labels } = useDock();
  const id = `dock-guide:${zone}:${edge ? 'edge' : 'center'}`;
  useDropSurface<Zone>(id, {
    over: () => zone,
    drop: (data) => store.getState().move(data.panel, { zone }),
  });
  const Icon = ZONE_ICONS[zone];
  return (
    <div
      className={`dock-guide ${zone}${edge ? ' edge' : ''}${active ? ' active' : ''}`}
      data-drop-surface={id}
      title={labels.dock[zone]}
    >
      <Icon size={18} />
    </div>
  );
}

/**
 * Poignée entre deux groupes d'une zone : partage leur place (glisser, flèches du clavier,
 * double-clic pour une part égale).
 */
function GroupSplitter({ zone, a, b }: { zone: Zone; a: DockGroup; b: DockGroup }) {
  const { store, labels } = useDock();
  const row = horizontal(zone);
  // Astuce React : une ref garde l'état du glissement sans redessiner à chaque pixel.
  const drag = useRef<{ start: number; size: number } | null>(null);
  const share = a.weight / (a.weight + b.weight);
  const resize = (fraction: number) => {
    const [min, max] = GROUP_RATIO_LIMITS;
    const total = a.weight + b.weight;
    const first = Math.min(max, Math.max(min, fraction)) * total;
    store.getState().resizeGroups({ [a.id]: first, [b.id]: total - first });
  };
  return (
    <div
      className={`dock-split ${row ? 'beside' : 'stacked'}`}
      role="separator"
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(share * 100)}
      aria-label={labels.resizeGroups}
      tabIndex={0}
      title={labels.resizeGroups}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add('dragging');
        // Place des deux groupes : de part et d'autre de la poignée.
        const before = e.currentTarget.previousElementSibling?.getBoundingClientRect();
        const after = e.currentTarget.nextElementSibling?.getBoundingClientRect();
        const size = row
          ? (before?.width ?? 0) + (after?.width ?? 0)
          : (before?.height ?? 0) + (after?.height ?? 0);
        drag.current = { start: (row ? e.clientX : e.clientY) - share * size, size };
        document.body.classList.add(row ? 'resizing-col' : 'resizing-row');
      }}
      onPointerMove={(e) => {
        if (!drag.current?.size) return;
        resize(((row ? e.clientX : e.clientY) - drag.current.start) / drag.current.size);
      }}
      onPointerUp={(e) => {
        drag.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
        e.currentTarget.classList.remove('dragging');
        document.body.classList.remove('resizing-col', 'resizing-row');
      }}
      onDoubleClick={() => resize(0.5)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.03;
        const more = row ? 'ArrowRight' : 'ArrowDown';
        const less = row ? 'ArrowLeft' : 'ArrowUp';
        if (e.key === more) resize(share + step);
        else if (e.key === less) resize(share - step);
        else if (e.key === 'Home' || e.key === 'Enter') resize(0.5);
        else return;
        e.preventDefault();
      }}
    />
  );
}

/** Place gardée par la page quand on agrandit une zone. */
const KEEP_WIDTH = 320;
const KEEP_HEIGHT = 160;

/**
 * Taille maximale de la zone : la sienne plus ce que la page peut céder. Mesurée au début du
 * glisser : pas de plafond fixe, un grand écran laisse un panneau très large.
 */
function maxSize(zone: Zone, dock: HTMLElement) {
  const measure = (el: Element | null, vertical: boolean) =>
    el ? (vertical ? el.getBoundingClientRect().height : el.getBoundingClientRect().width) : 0;
  const own = measure(dock, horizontal(zone));
  const workspace = dock.closest('.dock-workspace');
  switch (zone) {
    case 'left':
    case 'right':
      return own + measure(workspace?.querySelector('.dock-center') ?? null, false) - KEEP_WIDTH;
    case 'bottom':
      return own + measure(workspace?.querySelector('.dock-main') ?? null, true) - KEEP_HEIGHT;
    case 'footer':
      return own + measure(workspace?.querySelector('.dock-row') ?? null, true) - KEEP_HEIGHT;
  }
}

/**
 * Poignée de redimensionnement de la zone, sur son bord intérieur : glisser, flèches du
 * clavier (Maj : plus vite), double-clic ou Origine pour la taille d'origine.
 */
function Resizer({ zone }: { zone: Zone }) {
  const { store, labels, defaultSizes } = useDock();
  const size = store((s) => s.sizes[zone]);
  const row = horizontal(zone);
  // Agrandir : vers la page (à droite pour la zone de gauche, vers le haut en bas…).
  const sign = zone === 'left' ? 1 : -1;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const start = row ? e.clientY : e.clientX;
    const startSize = store.getState().sizes[zone];
    const max = maxSize(zone, handle.parentElement!);
    handle.classList.add('dragging');
    document.body.classList.add(row ? 'resizing-row' : 'resizing-col');

    const move = (ev: PointerEvent) => {
      const delta = (row ? ev.clientY : ev.clientX) - start;
      store.getState().resize(zone, startSize + sign * delta, max);
    };
    const up = () => {
      handle.classList.remove('dragging');
      document.body.classList.remove('resizing-row', 'resizing-col');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    const grow = row ? 'ArrowUp' : zone === 'left' ? 'ArrowRight' : 'ArrowLeft';
    const shrink = row ? 'ArrowDown' : zone === 'left' ? 'ArrowLeft' : 'ArrowRight';
    const max = maxSize(zone, e.currentTarget.parentElement!);
    const { resize } = store.getState();
    if (e.key === grow) resize(zone, size + step, max);
    else if (e.key === shrink) resize(zone, size - step, max);
    else if (e.key === 'Home') resize(zone, defaultSizes[zone], max);
    else return;
    e.preventDefault();
  };

  return (
    <div
      className={`dock-resizer dock-resizer-${zone}`}
      role="separator"
      aria-orientation={row ? 'horizontal' : 'vertical'}
      aria-valuenow={size}
      aria-label={labels.resizeZone}
      tabIndex={0}
      title={labels.resizeZone}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => store.getState().resize(zone, defaultSizes[zone])}
    />
  );
}

/**
 * Bouton « Panneaux » de la barre de titre : un panneau par ligne, coché s'il est ouvert,
 * pour l'afficher ou le fermer où qu'il soit ancré ; puis « Disposition d'origine ».
 */
export function PanelsMenu({ order }: { order: readonly string[] }) {
  const { store, panels, labels } = useDock();
  const open = (element: HTMLElement) => {
    const { docking, show, hide, focus, setFocus, resetLayout } = store.getState();
    const items: MenuItem[] = [
      `#${labels.panels}`,
      ...order
        .filter((id) => panels[id])
        .map((id) => {
          const zone = locate(docking, id).zone;
          const shown = !docking.hidden.includes(id) && zoneVisible(docking, zone);
          const Icon = panels[id].icon;
          return {
            label: panels[id].title,
            icon: shown ? <Check size={14} /> : <Icon size={14} />,
            shortcut: labels.dock[zone],
            onClick: () => {
              if (shown) return hide(id);
              // En mode focus, les panneaux sont masqués : en afficher un fait sortir de ce mode.
              if (focus) setFocus(false);
              show(id);
            },
          };
        }),
      '-',
      { label: labels.reset, icon: <RotateCcw size={14} />, onClick: resetLayout },
    ];
    openMenuBelow(element, items);
  };
  return (
    <button
      type="button"
      className="icon-btn"
      title={labels.menu}
      aria-label={labels.menu}
      aria-haspopup="menu"
      onClick={(e) => open(e.currentTarget)}
    >
      <PanelsTopLeft size={16} />
    </button>
  );
}
