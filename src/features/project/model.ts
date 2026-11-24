import { uid } from '@/lib/id';
import type { PageKind, PageSummary } from '@/lib/types';

/*
 * Page Projet (C2.1, `docs/formats/project.md`) : état, dates, description, jalons et pages
 * rattachées. Le cœur vérifie la forme du contenu et indexe les pages rattachées (`links.rs`) :
 * chacune voit le projet dans ses rétroliens. Ce module est pur : lecture tolérante (une version
 * plus récente peut ajouter des champs, ils sont gardés), opérations sans effet de bord.
 */

export const PROJECT_STATUSES = ['idea', 'active', 'paused', 'done'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Rôle d'une page dans le projet : elle est rangée dans la section correspondante. */
export const LINK_ROLES = ['idea', 'document', 'diagram', 'roadmap', 'tasks', 'other'] as const;
export type LinkRole = (typeof LINK_ROLES)[number];

export interface Milestone {
  id: string;
  title: string;
  /** `YYYY-MM-DD`, ou `null` sans date. */
  date: string | null;
  done: boolean;
}

export interface ProjectLink {
  pageId: string;
  role: LinkRole;
}

export interface ProjectContent {
  status: ProjectStatus;
  description: string;
  /** Début et échéance du projet (`YYYY-MM-DD`). */
  start: string | null;
  target: string | null;
  milestones: Milestone[];
  links: ProjectLink[];
  /** Champs d'une version plus récente : gardés tels quels. */
  [extra: string]: unknown;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (value: unknown): string | null =>
  typeof value === 'string' && DAY.test(value) ? value : null;
const isRole = (value: unknown): value is LinkRole => LINK_ROLES.includes(value as LinkRole);

export function emptyProject(): ProjectContent {
  return {
    status: 'active',
    description: '',
    start: null,
    target: null,
    milestones: [],
    links: [],
  };
}

/** Contenu d'une page Projet, valeurs par défaut comprises ; `null` (page neuve) donne un projet vide. */
export function readProject(raw: unknown): ProjectContent {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyProject();
  const value = raw as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const object = (v: unknown) =>
    v && typeof v === 'object' ? (v as Record<string, unknown>) : ({} as Record<string, unknown>);
  const milestones = list(value.milestones).flatMap((m): Milestone[] => {
    const o = object(m);
    return typeof o.id === 'string'
      ? [
          {
            ...o,
            id: o.id,
            title: typeof o.title === 'string' ? o.title : '',
            date: day(o.date),
            done: o.done === true,
          },
        ]
      : [];
  });
  // Une page n'est rattachée qu'une fois (la première l'emporte).
  const seen = new Set<string>();
  const links = list(value.links).flatMap((l): ProjectLink[] => {
    const o = object(l);
    if (typeof o.pageId !== 'string' || seen.has(o.pageId)) return [];
    seen.add(o.pageId);
    return [{ ...o, pageId: o.pageId, role: isRole(o.role) ? o.role : 'other' }];
  });
  return {
    ...value,
    status: PROJECT_STATUSES.includes(value.status as ProjectStatus)
      ? (value.status as ProjectStatus)
      : 'active',
    description: typeof value.description === 'string' ? value.description : '',
    start: day(value.start),
    target: day(value.target),
    milestones,
    links,
  };
}

/* ── Jalons ─────────────────────────────────────────────────────────────── */

export function addMilestone(
  project: ProjectContent,
  title: string,
  date: string | null = null,
): [ProjectContent, string] {
  const id = uid();
  return [
    { ...project, milestones: [...project.milestones, { id, title, date, done: false }] },
    id,
  ];
}

export function updateMilestone(
  project: ProjectContent,
  id: string,
  patch: Partial<Omit<Milestone, 'id'>>,
): ProjectContent {
  return {
    ...project,
    milestones: project.milestones.map((m) => (m.id === id ? { ...m, ...patch } : m)),
  };
}

export function removeMilestone(project: ProjectContent, id: string): ProjectContent {
  return { ...project, milestones: project.milestones.filter((m) => m.id !== id) };
}

/** Déplace un jalon d'un cran (`-1` vers le haut, `1` vers le bas). */
export function moveMilestone(project: ProjectContent, id: string, step: -1 | 1): ProjectContent {
  const index = project.milestones.findIndex((m) => m.id === id);
  const to = index + step;
  if (index < 0 || to < 0 || to >= project.milestones.length) return project;
  const milestones = [...project.milestones];
  [milestones[index], milestones[to]] = [milestones[to], milestones[index]];
  return { ...project, milestones };
}

/** Jalons dans l'ordre du calendrier : datés d'abord, puis sans date (ordre saisi). */
export function milestonesByDate(project: ProjectContent): Milestone[] {
  return project.milestones
    .map((m, index) => ({ m, index }))
    .sort((a, b) => {
      if (a.m.date && b.m.date) return a.m.date.localeCompare(b.m.date) || a.index - b.index;
      if (a.m.date || b.m.date) return a.m.date ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ m }) => m);
}

/** Avancement : jalons atteints sur le total. */
export function progress(project: ProjectContent): { done: number; total: number } {
  return {
    done: project.milestones.filter((m) => m.done).length,
    total: project.milestones.length,
  };
}

/** Prochain jalon à atteindre (le plus tôt daté, sinon le premier sans date). */
export function nextMilestone(project: ProjectContent): Milestone | null {
  return milestonesByDate(project).find((m) => !m.done) ?? null;
}

/** Un jalon daté non atteint dont la date est passée. */
export const isLate = (milestone: Milestone, today: string) =>
  !milestone.done && !!milestone.date && milestone.date < today;

/* ── Pages rattachées ───────────────────────────────────────────────────── */

/** Rôle proposé pour une page selon son type. */
export function defaultRole(kind: PageKind | string): LinkRole {
  switch (kind) {
    case 'document':
    case 'book':
      return 'document';
    case 'diagram':
      return 'diagram';
    case 'notebook':
    case 'portfolio':
      return 'idea';
    case 'database':
    case 'spreadsheet':
      return 'tasks';
    default:
      return 'other';
  }
}

export function attachPage(
  project: ProjectContent,
  pageId: string,
  role: LinkRole,
): ProjectContent {
  if (project.links.some((l) => l.pageId === pageId)) return setRole(project, pageId, role);
  return { ...project, links: [...project.links, { pageId, role }] };
}

export function detachPage(project: ProjectContent, pageId: string): ProjectContent {
  return { ...project, links: project.links.filter((l) => l.pageId !== pageId) };
}

export function setRole(project: ProjectContent, pageId: string, role: LinkRole): ProjectContent {
  return {
    ...project,
    links: project.links.map((l) => (l.pageId === pageId ? { ...l, role } : l)),
  };
}

/** Une page du projet, et d'où elle vient : rattachée à la main, ou rangée sous le projet. */
export interface ProjectPage {
  page: PageSummary;
  role: LinkRole;
  source: 'link' | 'child';
}

/**
 * Toutes les pages du projet, par rôle : les pages rattachées (rôle choisi), puis les pages
 * rangées sous le projet dans l'arborescence (rôle déduit du type). Une page rattachée et rangée
 * dessous n'apparaît qu'une fois ; une page rattachée disparue (supprimée, autre appareil pas
 * encore synchronisé) est passée sans être retirée du projet.
 */
export function projectPages(
  projectId: string,
  project: ProjectContent,
  pages: readonly PageSummary[],
): Map<LinkRole, ProjectPage[]> {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const children = new Map<string, PageSummary[]>();
  for (const p of pages) {
    if (!p.parentId) continue;
    const list = children.get(p.parentId);
    if (list) list.push(p);
    else children.set(p.parentId, [p]);
  }
  const groups = new Map<LinkRole, ProjectPage[]>(LINK_ROLES.map((role) => [role, []]));
  const seen = new Set<string>([projectId]);
  for (const link of project.links) {
    const page = byId.get(link.pageId);
    if (!page || seen.has(page.id)) continue;
    seen.add(page.id);
    groups.get(link.role)!.push({ page, role: link.role, source: 'link' });
  }
  // Descendants, dans l'ordre de l'arborescence (un dossier est traversé, pas listé).
  const walk = (parentId: string) => {
    const list = [...(children.get(parentId) ?? [])].sort((a, b) => a.position - b.position);
    for (const page of list) {
      if (!seen.has(page.id) && page.kind !== 'folder') {
        seen.add(page.id);
        const role = defaultRole(page.kind);
        groups.get(role)!.push({ page, role, source: 'child' });
      }
      walk(page.id);
    }
  };
  walk(projectId);
  return groups;
}

/** Identifiants de toutes les pages du projet (tâches à remonter). */
export function projectPageIds(groups: Map<LinkRole, ProjectPage[]>): Set<string> {
  return new Set([...groups.values()].flat().map((p) => p.page.id));
}
