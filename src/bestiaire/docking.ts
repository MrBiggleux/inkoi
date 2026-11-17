/**
 * Ancrage des panneaux, comme les fenêtres d'outils de Visual Studio. Repris de Loginu
 * `src/lib/docking.ts` (d1cbe0a), lui-même repris de Makeneko : corriger ensemble. Écarts :
 *
 * - **générique** : les identifiants des panneaux et la disposition d'origine viennent de
 *   l'application (`P` devient un paramètre `P`), pour ne dépendre de rien dans Inkoi
 *   (ADR 0001) ;
 * - pas de reprise des dispositions des versions 1 et 2 de Loginu (`fromLegacyAreas`).
 *
 * Quatre zones : à gauche et à droite (sur toute la hauteur, au-dessus de « tout en bas »),
 * sous la page (`bottom`, largeur partagée avec elle) et tout en bas de la fenêtre (`footer`,
 * toute la largeur). Une zone contient un ou plusieurs **groupes** d'onglets : côte à côte dans
 * les zones du bas, superposés sur les côtés. Un panneau se déplace d'un groupe à l'autre
 * (glisser son onglet, ou menu du clic droit), ouvre un nouveau groupe à côté d'un autre, se
 * ferme, se rouvre à sa place ; une zone se replie sans perdre ses panneaux. Opérations
 * immuables, testées (`docking.test.ts`).
 */

export const ZONES = ['left', 'right', 'bottom', 'footer'] as const;
export type Zone = (typeof ZONES)[number];

/** Zone dont les groupes sont côte à côte (sinon superposés) ; sa taille est une hauteur. */
export const horizontal = (zone: Zone) => zone === 'bottom' || zone === 'footer';

/** Groupe d'onglets. */
export interface DockGroup<P extends string = string> {
  id: string;
  /** Panneaux, dans l'ordre des onglets (fermés compris : ils se rouvrent ici). */
  panels: P[];
  /** Onglet affiché. */
  active: P | null;
  /** Part de la zone (relative aux autres groupes). */
  weight: number;
}

export interface Docking<P extends string = string> {
  zones: Record<Zone, DockGroup<P>[]>;
  /** Panneaux fermés (rouverts par le menu Panneaux ou un raccourci). */
  hidden: P[];
  /** Zones repliées : leurs panneaux restent en place, la zone est masquée. */
  collapsed: Zone[];
}

const group = <P extends string>(id: string, panels: P[], weight = 1): DockGroup<P> => ({
  id,
  panels,
  active: panels[0] ?? null,
  weight,
});

let counter = 0;
const newId = () => `g${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Zone et groupe d'un panneau. */
export function locate<P extends string>(
  docking: Docking<P>,
  panel: P,
): { zone: Zone; group: DockGroup<P> } {
  for (const zone of ZONES)
    for (const g of docking.zones[zone]) if (g.panels.includes(panel)) return { zone, group: g };
  return { zone: 'bottom', group: docking.zones.bottom[0] ?? group<P>('bottom', []) };
}

export const zoneOf = <P extends string>(docking: Docking<P>, panel: P) =>
  locate(docking, panel).zone;

/** Panneaux ouverts d'un groupe, dans l'ordre. */
export const groupPanels = <P extends string>(docking: Docking<P>, g: DockGroup<P>) =>
  g.panels.filter((p) => !docking.hidden.includes(p));

/** Onglet affiché d'un groupe : celui choisi s'il est ouvert, sinon le premier ouvert. */
export function groupActive<P extends string>(docking: Docking<P>, g: DockGroup<P>): P | null {
  const open = groupPanels(docking, g);
  return g.active && open.includes(g.active) ? g.active : (open[0] ?? null);
}

/** Groupes d'une zone qui ont un panneau ouvert. */
export const visibleGroups = <P extends string>(docking: Docking<P>, zone: Zone) =>
  docking.zones[zone].filter((g) => groupPanels(docking, g).length > 0);

/** Panneaux ouverts d'une zone, tous groupes confondus. */
export const openPanels = <P extends string>(docking: Docking<P>, zone: Zone) =>
  docking.zones[zone].flatMap((g) => groupPanels(docking, g));

/** Onglet affiché du groupe d'un panneau. */
export const frontPanel = <P extends string>(docking: Docking<P>, panel: P) =>
  groupActive(docking, locate(docking, panel).group);

/** Zone visible : au moins un panneau ouvert, et pas repliée. */
export const zoneVisible = <P extends string>(docking: Docking<P>, zone: Zone) =>
  !docking.collapsed.includes(zone) && openPanels(docking, zone).length > 0;

/** Panneau à l'écran : ouvert, onglet affiché de son groupe, zone visible. */
export function panelShown<P extends string>(docking: Docking<P>, panel: P) {
  const { zone } = locate(docking, panel);
  return (
    !docking.hidden.includes(panel) &&
    zoneVisible(docking, zone) &&
    frontPanel(docking, panel) === panel
  );
}

/** Copie des zones où `f` remplace un groupe (par son identifiant). */
function mapGroup<P extends string>(
  docking: Docking<P>,
  id: string,
  f: (g: DockGroup<P>) => DockGroup<P>,
): Docking<P> {
  const zones = { ...docking.zones };
  for (const zone of ZONES) zones[zone] = zones[zone].map((g) => (g.id === id ? f(g) : g));
  return { ...docking, zones };
}

/** Affiche un panneau : rouvert, sa zone dépliée, son onglet au premier plan. */
export function showPanel<P extends string>(docking: Docking<P>, panel: P): Docking<P> {
  const { zone, group: g } = locate(docking, panel);
  return mapGroup(
    {
      ...docking,
      hidden: docking.hidden.filter((p) => p !== panel),
      collapsed: docking.collapsed.filter((z) => z !== zone),
    },
    g.id,
    (x) => ({ ...x, active: panel }),
  );
}

/** Ferme un panneau (son onglet disparaît de son groupe). */
export function hidePanel<P extends string>(docking: Docking<P>, panel: P): Docking<P> {
  return docking.hidden.includes(panel)
    ? docking
    : { ...docking, hidden: [...docking.hidden, panel] };
}

/** Ferme les panneaux d'un groupe (ils se rouvriront dans ce groupe). */
export function hideGroup<P extends string>(docking: Docking<P>, id: string): Docking<P> {
  const g = ZONES.flatMap((z) => docking.zones[z]).find((x) => x.id === id);
  return g ? g.panels.reduce((d, p) => hidePanel(d, p), docking) : docking;
}

/** Replie ou déplie une zone. */
export function setCollapsed<P extends string>(
  docking: Docking<P>,
  zone: Zone,
  collapsed: boolean,
): Docking<P> {
  const others = docking.collapsed.filter((z) => z !== zone);
  return { ...docking, collapsed: collapsed ? [...others, zone] : others };
}

/**
 * Bouton de fermeture d'un groupe (et `togglePanel`) : replie la zone si le groupe y est
 * seul (ses panneaux restent en place), sinon ferme le groupe.
 */
export function closeGroup<P extends string>(
  docking: Docking<P>,
  zone: Zone,
  id: string,
): Docking<P> {
  return visibleGroups(docking, zone).length <= 1
    ? setCollapsed(docking, zone, true)
    : hideGroup(docking, id);
}

/**
 * Raccourci : affiche le panneau s'il n'est pas à l'écran, sinon ferme
 * son groupe comme son bouton de fermeture.
 */
export function togglePanel<P extends string>(docking: Docking<P>, panel: P): Docking<P> {
  if (!panelShown(docking, panel)) return showPanel(docking, panel);
  const { zone, group: g } = locate(docking, panel);
  return closeGroup(docking, zone, g.id);
}

/**
 * Où déposer un panneau : dans une zone (premier groupe, ou nouveau groupe si elle est
 * vide), dans un groupe à la position `index` de ses onglets, ou dans un nouveau groupe
 * avant ou après un groupe (à gauche / à droite en bas, au-dessus / au-dessous sur les côtés).
 */
export type DockTarget =
  { zone: Zone } | { group: string; index?: number } | { group: string; split: 'before' | 'after' };

/** Déplace un panneau ; il devient l'onglet affiché de son groupe, la zone se déplie. */
export function movePanel<P extends string>(
  docking: Docking<P>,
  panel: P,
  target: DockTarget,
): Docking<P> {
  const from = locate(docking, panel).group;
  // Nouveau groupe à côté de son propre groupe, dont il est le seul panneau : rien à faire.
  if ('split' in target && target.group === from.id && from.panels.length === 1)
    return showPanel(docking, panel);
  const before = 'index' in target && target.group === from.id ? from.panels.indexOf(panel) : -1;

  // Retiré de son groupe ; un groupe vidé disparaît.
  const zones = {} as Record<Zone, DockGroup<P>[]>;
  for (const zone of ZONES)
    zones[zone] = docking.zones[zone]
      .map((g) =>
        g.id === from.id
          ? {
              ...g,
              panels: g.panels.filter((p) => p !== panel),
              active: g.active === panel ? null : g.active,
            }
          : g,
      )
      .filter((g) => g.panels.length > 0 || g.id === ('group' in target ? target.group : ''));

  if ('zone' in target) {
    const list = zones[target.zone];
    const first = list.find((g) => g.panels.some((p) => !docking.hidden.includes(p))) ?? list[0];
    zones[target.zone] = first
      ? list.map((g) => (g === first ? { ...g, panels: [...g.panels, panel] } : g))
      : [group(newId(), [panel])];
  } else {
    for (const zone of ZONES) {
      const index = zones[zone].findIndex((g) => g.id === target.group);
      if (index < 0) continue;
      const g = zones[zone][index];
      const list = [...zones[zone]];
      if ('split' in target) {
        const half = g.weight / 2;
        list[index] = { ...g, weight: half };
        list.splice(
          target.split === 'before' ? index : index + 1,
          0,
          group(newId(), [panel], half),
        );
      } else {
        const panels = [...g.panels];
        // Dans le même groupe, l'indice visé compte encore le panneau déplacé.
        let at = target.index ?? panels.length;
        if (before >= 0 && before < at) at -= 1;
        panels.splice(Math.max(0, Math.min(at, panels.length)), 0, panel);
        list[index] = { ...g, panels };
      }
      zones[zone] = list.filter((x) => x.panels.length > 0);
      break;
    }
  }
  return showPanel({ ...docking, zones }, panel);
}

/** Parts des groupes d'une zone (poignées entre les groupes), par identifiant de groupe. */
export function resizeGroups<P extends string>(
  docking: Docking<P>,
  sizes: Record<string, number>,
): Docking<P> {
  const zones = { ...docking.zones };
  for (const zone of ZONES)
    zones[zone] = zones[zone].map((g) =>
      g.id in sizes ? { ...g, weight: Math.max(0.05, sizes[g.id]) } : g,
    );
  return { ...docking, zones };
}

/**
 * Disposition lue : panneaux inconnus retirés, panneaux ajoutés depuis à leur place d'origine
 * (`defaults`), chaque panneau une fois.
 */
export function normalizeDocking<P extends string>(
  saved: unknown,
  defaults: Docking<P>,
  ids: readonly P[],
): Docking<P> {
  const isPanel = (p: unknown): p is P =>
    typeof p === 'string' && (ids as readonly string[]).includes(p);
  const raw = (saved ?? {}) as {
    zones?: Record<string, unknown>;
    hidden?: unknown;
    collapsed?: unknown;
  };
  if (!raw.zones) return defaults;
  const zones: Record<Zone, DockGroup<P>[]> = { left: [], right: [], bottom: [], footer: [] };
  const seen = new Set<P>();
  const take = (list: unknown) =>
    (Array.isArray(list) ? list : []).filter((p): p is P => {
      if (!isPanel(p) || seen.has(p)) return false;
      seen.add(p);
      return true;
    });
  for (const zone of ZONES) {
    const value = raw.zones[zone];
    if (!Array.isArray(value)) continue;
    for (const item of value as Partial<DockGroup<P>>[]) {
      const panels = take(item?.panels);
      if (!panels.length) continue;
      zones[zone].push({
        id: typeof item.id === 'string' && item.id ? item.id : newId(),
        panels,
        active: isPanel(item.active) && panels.includes(item.active) ? item.active : panels[0],
        weight: typeof item.weight === 'number' && item.weight > 0 ? item.weight : 1,
      });
    }
  }
  const valid = <T extends string>(list: unknown, allowed: readonly T[]) =>
    Array.isArray(list) ? (list.filter((x) => allowed.includes(x)) as T[]) : [];
  const hidden = valid(raw.hidden, ids);
  // Panneaux inconnus de la disposition enregistrée : à leur place d'origine, fermés s'ils
  // le sont par défaut.
  for (const panel of ids) {
    if (seen.has(panel)) continue;
    const home = locate(defaults, panel);
    const existing = zones[home.zone].find((g) => g.id === home.group.id) ?? zones[home.zone][0];
    if (existing) existing.panels.push(panel);
    else zones[home.zone].push(group(home.group.id, [panel]));
    if (defaults.hidden.includes(panel) && !hidden.includes(panel)) hidden.push(panel);
  }
  return { zones, hidden, collapsed: valid(raw.collapsed, ZONES) };
}
