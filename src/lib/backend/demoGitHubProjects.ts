import type {
  ProjectBoard,
  ProjectField,
  ProjectItem,
  ProjectSummary,
  ProjectView,
} from '@bestiaire/connectors';
import type { DemoIssue } from './demoGitHub';
import { BackendError } from './errors';

/*
 * Projects v2 simulés (C3.5) pour le moteur de démonstration : un projet lié au dépôt de
 * démonstration, avec ses champs (statut, priorité, sprint), ses vues enregistrées et une
 * quarantaine d'éléments, plus un projet d'organisation et un projet fermé. Mêmes formes que
 * `bestiaire_connectors::github::projects`. N'importe que des types et `errors.ts`.
 */

const OWNER = 'camille-demo';

const project = (
  id: string,
  number: number,
  title: string,
  owner: string,
  description: string | null,
  closed = false,
): ProjectSummary => ({
  id,
  number,
  title,
  url: `https://github.com/users/${owner}/projects/${number}`,
  owner,
  description,
  closed,
  linked: false,
  items: 0,
});

const option = (id: string, name: string, color: string | null = null) => ({
  id,
  name,
  color,
  description: null,
});

const STATUS: ProjectField = {
  id: 'PVTSSF_status',
  name: 'Status',
  kind: 'single-select',
  options: [
    option('st_todo', 'Todo', 'gray'),
    option('st_doing', 'In progress', 'yellow'),
    option('st_review', 'En revue', 'purple'),
    option('st_done', 'Done', 'green'),
  ],
};
const PRIORITY: ProjectField = {
  id: 'PVTSSF_priority',
  name: 'Priorité',
  kind: 'single-select',
  options: [
    option('pr_high', 'Haute', 'red'),
    option('pr_mid', 'Moyenne', 'orange'),
    option('pr_low', 'Basse', 'blue'),
  ],
};
const SPRINT: ProjectField = {
  id: 'PVTIF_sprint',
  name: 'Sprint',
  kind: 'iteration',
  options: [
    option('it_14', 'Sprint 14'),
    option('it_13', 'Sprint 13'),
    option('it_12', 'Sprint 12'),
  ],
};
const FIELDS: ProjectField[] = [
  { id: 'PVTF_title', name: 'Title', kind: 'other', options: [] },
  STATUS,
  PRIORITY,
  SPRINT,
];
const VIEWS: ProjectView[] = [
  {
    id: 'PVTV_1',
    number: 1,
    name: 'Tableau',
    layout: 'board',
    columnField: STATUS.id,
    groupField: null,
    filter: null,
  },
  {
    id: 'PVTV_2',
    number: 2,
    name: 'Par sprint',
    layout: 'board',
    columnField: SPRINT.id,
    groupField: null,
    filter: 'is:open',
  },
  {
    id: 'PVTV_3',
    number: 3,
    name: 'Bugs ouverts',
    layout: 'table',
    columnField: null,
    groupField: PRIORITY.id,
    filter: 'label:bug is:open',
  },
];

interface DemoProject {
  summary: ProjectSummary;
  /** Éléments : une issue du dépôt (son numéro) ou un brouillon, et leurs valeurs. */
  items: { id: string; issue?: number; draft?: string; values: Record<string, string> }[];
}

export function createDemoProjects(issues: Map<number, DemoIssue>, repo: string) {
  const pick = <T>(list: readonly T[], n: number) => list[n % list.length];
  const roadmap: DemoProject = {
    summary: {
      ...project('PVT_carnet', 1, 'Feuille de route du carnet', OWNER, 'Sprints et suivi'),
      linked: true,
    },
    items: [],
  };
  for (let n = 1; n <= 40; n++) {
    if (!issues.has(n)) continue;
    const closed = issues.get(n)!.issue.state === 'closed';
    const values: Record<string, string> = {
      [STATUS.id]: closed ? 'st_done' : pick(['st_todo', 'st_doing', 'st_review', 'st_todo'], n),
      [PRIORITY.id]: pick(['pr_high', 'pr_mid', 'pr_low'], n),
    };
    if (n % 5) values[SPRINT.id] = pick(['it_14', 'it_13', 'it_12'], n);
    // Quelques éléments sans statut : la colonne « sans valeur » se voit.
    if (n % 11 === 0) delete values[STATUS.id];
    roadmap.items.push({ id: `PVTI_${n}`, issue: n, values });
  }
  roadmap.items.push(
    { id: 'PVTI_d1', draft: 'Préparer la note de version 2.0', values: { [STATUS.id]: 'st_todo' } },
    { id: 'PVTI_d2', draft: 'Relire l’aide en serbe', values: {} },
  );
  const platform: DemoProject = {
    summary: project('PVT_acme', 4, 'Plateforme Acme', 'acme-demo', 'Projet de l’organisation'),
    items: [
      { id: 'PVTI_a1', draft: 'Choisir l’hébergeur', values: { [STATUS.id]: 'st_doing' } },
      { id: 'PVTI_a2', draft: 'Plan de migration', values: { [STATUS.id]: 'st_todo' } },
    ],
  };
  const archive: DemoProject = {
    summary: project('PVT_old', 2, 'Prototype 2025', OWNER, null, true),
    items: [],
  };
  const projects = [roadmap, platform, archive];
  let nextItem = 1;

  const find = (id: unknown) => {
    const found = projects.find((p) => p.summary.id === id);
    if (!found) throw new BackendError('connectorResourceNotFound', String(id));
    return found;
  };
  const summary = (p: DemoProject): ProjectSummary => ({ ...p.summary, items: p.items.length });

  function itemOf(entry: DemoProject['items'][number]): ProjectItem {
    const issue = entry.issue !== undefined ? issues.get(entry.issue)?.issue : undefined;
    const iteration = entry.values[SPRINT.id];
    const common = {
      id: entry.id,
      status: entry.values[STATUS.id] ?? null,
      iteration: SPRINT.options.find((o) => o.id === iteration)?.name ?? null,
      values: { ...entry.values },
    };
    if (!issue)
      return {
        ...common,
        kind: 'draft-issue',
        contentId: `DI_${entry.id}`,
        number: null,
        title: entry.draft ?? '',
        url: null,
        state: null,
        repository: null,
        labels: [],
        assignees: [],
      };
    return {
      ...common,
      kind: 'issue',
      contentId: issue.id,
      number: issue.number,
      title: issue.title,
      url: issue.url,
      state: issue.state,
      repository: repo,
      labels: issue.labels,
      assignees: issue.assignees,
    };
  }

  /** Actions des projets ; `undefined` : l'action n'en est pas une. */
  function invoke(name: string, input: Record<string, unknown>): unknown {
    switch (name) {
      case 'account_projects':
        return projects.map(summary);
      case 'projects':
        if (input.repo !== repo) return [];
        return [summary(roadmap)];
      case 'project_board': {
        const p = find(input.projectId);
        const board: ProjectBoard = {
          project: summary(p),
          statusField: STATUS,
          fields: FIELDS,
          items: p.items.map(itemOf),
          views: p === roadmap ? VIEWS : [VIEWS[0]],
          truncated: false,
        };
        return board;
      }
      case 'move_project_item': {
        const p = find(input.projectId);
        const item = p.items.find((i) => i.id === input.itemId);
        if (!item) throw new BackendError('connectorResourceNotFound', String(input.itemId));
        const field = String(input.fieldId);
        const value = (input.iterationId ?? input.optionId) as string | null | undefined;
        if (value) item.values[field] = value;
        else delete item.values[field];
        return null;
      }
      case 'add_to_project': {
        const p = find(input.projectId);
        const entry = [...issues.values()].find((e) => e.issue.id === input.contentId);
        if (!entry) throw new BackendError('connectorIssueNotFound', String(input.contentId));
        const existing = p.items.find((i) => i.issue === entry.issue.number);
        if (existing) return { itemId: existing.id };
        const id = `PVTI_new${nextItem++}`;
        p.items.push({ id, issue: entry.issue.number, values: {} });
        return { itemId: id };
      }
      default:
        return undefined;
    }
  }

  return { invoke };
}
