import { currentLocale, t, type Messages } from '@/i18n';
import type { PageKind } from '@/lib/types';
import { localizeFormula } from '@/lib/formula';
import { useLanguageStore } from '@/store/language';
import { BOOK_ROLE_KEY, ROLE_ICONS } from '@/lib/book';
import { trackerNode } from '@/features/journal/trackers';
import { styled } from './looks';
import { recipeBook } from '@/features/recipes/template';
import { emptyDiagram } from '@/features/diagram/ops';
import { shapeDef } from '@/features/diagram/library';
import type { DiagramEdge, DiagramHue, DiagramNode, ShapeKind } from '@/features/diagram/model';
import { emptyPortfolio } from '@/features/portfolio/ops';
import { boardToWhiteboard } from '@/features/whiteboard/fromDiagram';
import { BOARD_TEMPLATES, type BoardTemplateId } from '@/features/whiteboard/activeBoard';
import { boardTemplateContent } from '@/features/whiteboard/templates';
import { outlineToMindmap, type OutlineItem } from '@/features/diagram/diagramAi';
import { INKS, SHEET_BAR_COLORS, SHEET_RULE_STYLES } from '@/features/theme/contentColors';
import { uid } from '@/lib/id';
import { weekdayNames, workdayNames } from '@/lib/weekdays';
import { trackerSheets } from '@/features/journal/trackerSheets';
import type { BookRole } from '@/lib/types';
import {
  b,
  bullets,
  calc,
  callout,
  columns,
  datedTodos,
  database,
  day,
  doc,
  empty,
  footnote,
  h,
  indexed,
  i,
  mark,
  notebook,
  numbered,
  p,
  quote,
  sheet,
  todos,
  type TemplatePage,
} from './builders';

/** Nom propre de l'exemple (identique dans toutes les langues). */
// i18n-ignore
const OWNER = 'Inès';

/** Formule écrite avec les noms de fonctions de la langue de l'interface (`SOMME` / `SUM`). */
const formula = (expr: string) =>
  localizeFormula(expr, useLanguageStore.getState().language !== 'fr');

/**
 * Catalogue des modèles. Noms, descriptions et points forts sont lus dans la langue courante à
 * chaque accès (accesseurs) ; le contenu est construit par `build()`, dans la langue de
 * l'interface au moment de la création : il appartient ensuite à l'utilisateur.
 */

export type TemplateCategory = 'productivite' | 'travail' | 'personnel' | 'etudes' | 'creatif';

const CATEGORY_IDS: TemplateCategory[] = [
  'productivite',
  'travail',
  'personnel',
  'etudes',
  'creatif',
];

export const CATEGORIES: { id: TemplateCategory; readonly label: string }[] = CATEGORY_IDS.map(
  (id) => ({
    id,
    get label() {
      return t(`templates.categories.${id}`);
    },
  }),
);

export interface Template {
  id: string;
  readonly name: string;
  readonly description: string;
  category: TemplateCategory;
  icon: string;
  /** Type de la page principale (aperçu, filtre). */
  kind: PageKind;
  /** Points forts affichés sur la carte. */
  readonly features: string[];
  build: () => TemplatePage;
}

export type TemplateId = keyof Messages['templates']['catalog'];
type FeatureKey = keyof Messages['templates']['features'];

/** Modèle du catalogue : nom, description et points forts traduits à chaque lecture. */
function template(spec: {
  id: TemplateId;
  category: TemplateCategory;
  icon: string;
  kind: PageKind;
  features: FeatureKey[];
  build: () => TemplatePage;
}): Template {
  const { features, build, ...rest } = spec;
  return {
    ...rest,
    // Apparence et couverture de la direction « Papeterie » (#117), ajoutées à la page principale.
    build: () => styled(spec.id, build()),
    get name() {
      return t(`templates.catalog.${spec.id}.name`);
    },
    get description() {
      return t(`templates.catalog.${spec.id}.description`);
    },
    get features() {
      return features.map((f) => t(`templates.features.${f}`));
    },
  };
}

/** Jours de la semaine dans la langue courante, dans l'ordre de sa semaine (`lib/weekdays.ts`). */
const weekdays = (width: 'long' | 'short') => weekdayNames(currentLocale(), width);

/** Options « À faire / En cours / Terminé » (la dernière marque une tâche terminée). */
const status = () => ({
  todo: t('samples.status.todo'),
  doing: t('samples.status.doing'),
  done: t('samples.status.done'),
});
const statusOptions = (s: ReturnType<typeof status>) => [
  `${s.todo}:gray`,
  `${s.doing}:blue`,
  `${s.done}:green!`,
];

export const tasksTemplate = template({
  id: 'taches',
  category: 'productivite',
  icon: '✅',
  kind: 'database',
  features: ['kanban', 'reminders', 'calendar'],
  build: () => {
    const s = status();
    const P = {
      task: t('samples.tasks.props.task'),
      status: t('samples.tasks.props.status'),
      priority: t('samples.tasks.props.priority'),
      tags: t('samples.tasks.props.tags'),
      due: t('samples.tasks.props.due'),
    };
    const prio = {
      high: t('samples.priority.high'),
      medium: t('samples.priority.medium'),
      low: t('samples.priority.low'),
    };
    const tag = {
      personal: t('samples.tasks.tags.personal'),
      work: t('samples.tasks.tags.work'),
      home: t('samples.tasks.tags.home'),
      shopping: t('samples.tasks.tags.shopping'),
    };
    return {
      kind: 'database',
      title: t('samples.tasks.title'),
      icon: '✅',
      content: database(
        [
          { name: P.task, type: 'title' },
          { name: P.status, type: 'select', options: statusOptions(s) },
          {
            name: P.priority,
            type: 'select',
            options: [`${prio.high}:red`, `${prio.medium}:orange`, `${prio.low}:gray`],
          },
          {
            name: P.tags,
            type: 'multiSelect',
            options: [
              `${tag.personal}:purple`,
              `${tag.work}:blue`,
              `${tag.home}:green`,
              `${tag.shopping}:yellow`,
            ],
          },
          { name: P.due, type: 'date', withTime: true, reminder: '15' },
        ],
        [
          {
            [P.task]: t('samples.tasks.rows.meeting'),
            [P.status]: s.doing,
            [P.priority]: prio.high,
            [P.tags]: [tag.work],
            [P.due]: day(0, '17:00'),
          },
          {
            [P.task]: t('samples.tasks.rows.garage'),
            [P.status]: s.todo,
            [P.priority]: prio.medium,
            [P.tags]: [tag.personal],
            [P.due]: day(1, '10:00'),
          },
          {
            [P.task]: t('samples.tasks.rows.bulbs'),
            [P.status]: s.todo,
            [P.priority]: prio.low,
            [P.tags]: [tag.home, tag.shopping],
            [P.due]: day(3, '18:30'),
          },
          {
            [P.task]: t('samples.tasks.rows.report'),
            [P.status]: s.todo,
            [P.priority]: prio.high,
            [P.tags]: [tag.work],
            [P.due]: day(-1, '12:00'),
          },
          {
            [P.task]: t('samples.tasks.rows.tickets'),
            [P.status]: s.done,
            [P.priority]: prio.medium,
            [P.tags]: [tag.personal],
            [P.due]: day(-2, '20:00'),
          },
        ],
        [
          { name: t('samples.tasks.views.board'), type: 'board', by: P.status },
          { name: t('samples.tasks.views.list'), type: 'table', sort: [P.due, 'asc'] },
          { name: t('samples.tasks.views.calendar'), type: 'calendar', by: P.due },
          {
            name: t('samples.tasks.views.timeline'),
            type: 'timeline',
            by: P.due,
            group: P.status,
            scale: 'day',
          },
        ],
      ),
    };
  },
});

const projectTemplate = template({
  id: 'projet',
  category: 'travail',
  icon: '🚀',
  kind: 'database',
  features: ['kanban', 'planning', 'customFields'],
  build: () => {
    const P = {
      ticket: t('samples.project.props.ticket'),
      stage: t('samples.project.props.stage'),
      owner: t('samples.project.props.owner'),
      estimate: t('samples.project.props.estimate'),
      type: t('samples.project.props.type'),
      start: t('samples.project.props.start'),
      milestone: t('samples.project.props.milestone'),
      approved: t('samples.project.props.approved'),
      priority: t('samples.project.props.priority'),
    };
    const priority = {
      high: t('samples.project.priorities.high'),
      medium: t('samples.project.priorities.medium'),
      low: t('samples.project.priorities.low'),
    };
    const stage = {
      backlog: t('samples.project.stages.backlog'),
      todo: t('samples.project.stages.todo'),
      doing: t('samples.project.stages.doing'),
      review: t('samples.project.stages.review'),
      shipped: t('samples.project.stages.shipped'),
    };
    const type = {
      feature: t('samples.project.types.feature'),
      bug: t('samples.project.types.bug'),
      design: t('samples.project.types.design'),
      tech: t('samples.project.types.tech'),
    };
    return {
      kind: 'database',
      title: t('samples.project.title'),
      cover: { type: 'gradient', value: 'aurore' },
      icon: '🚀',
      content: database(
        [
          { name: P.ticket, type: 'title' },
          {
            name: P.stage,
            type: 'select',
            options: [
              `${stage.backlog}:gray`,
              `${stage.todo}:yellow`,
              `${stage.doing}:blue`,
              `${stage.review}:purple`,
              `${stage.shipped}:green!`,
            ],
          },
          { name: P.owner, type: 'text' },
          { name: P.estimate, type: 'number' },
          {
            name: P.type,
            type: 'multiSelect',
            options: [
              `${type.feature}:blue`,
              `${type.bug}:red`,
              `${type.design}:pink`,
              `${type.tech}:brown`,
            ],
          },
          { name: P.start, type: 'date' },
          { name: P.milestone, type: 'date' },
          { name: P.approved, type: 'checkbox' },
          {
            name: P.priority,
            type: 'select',
            options: [`${priority.high}:red`, `${priority.medium}:orange`, `${priority.low}:gray`],
          },
        ],
        [
          {
            [P.ticket]: t('samples.project.rows.mockups'),
            [P.priority]: priority.high,
            [P.stage]: stage.review,
            [P.owner]: 'Camille',
            [P.estimate]: 3,
            [P.type]: [type.design],
            [P.start]: day(1),
            [P.milestone]: day(4),
          },
          {
            [P.ticket]: t('samples.project.rows.auth'),
            [P.priority]: priority.high,
            [P.stage]: stage.doing,
            [P.owner]: 'Lucas',
            [P.estimate]: 5,
            [P.type]: [type.feature, type.tech],
            [P.start]: day(-1),
            [P.milestone]: day(9),
          },
          {
            [P.ticket]: t('samples.project.rows.pdfCrash'),
            [P.priority]: priority.medium,
            [P.stage]: stage.todo,
            [P.owner]: OWNER,
            [P.estimate]: 1,
            [P.type]: [type.bug],
            [P.start]: day(2),
            [P.milestone]: day(2),
          },
          {
            [P.ticket]: t('samples.project.rows.loadTests'),
            [P.priority]: priority.low,
            [P.stage]: stage.backlog,
            [P.estimate]: 2,
            [P.type]: [type.tech],
          },
          {
            [P.ticket]: t('samples.project.rows.pricing'),
            [P.priority]: priority.high,
            [P.stage]: stage.shipped,
            [P.owner]: 'Camille',
            [P.estimate]: 2,
            [P.type]: [type.feature],
            [P.start]: day(-6),
            [P.milestone]: day(-3),
            [P.approved]: true,
          },
        ],
        [
          {
            name: t('samples.project.views.board'),
            type: 'board',
            by: P.stage,
            sub: P.priority,
          },
          { name: t('samples.project.views.all'), type: 'table' },
          { name: t('samples.project.views.milestones'), type: 'calendar', by: P.milestone },
          {
            name: t('samples.project.views.planning'),
            type: 'timeline',
            by: P.start,
            end: P.milestone,
            group: P.stage,
          },
        ],
      ),
    };
  },
});

const planningTemplate = template({
  id: 'planning',
  category: 'travail',
  icon: '📅',
  kind: 'database',
  features: ['timeline', 'progress', 'milestones'],
  build: () => {
    const s = status();
    const P = {
      task: t('samples.planning.props.task'),
      phase: t('samples.planning.props.phase'),
      start: t('samples.planning.props.start'),
      end: t('samples.planning.props.end'),
      progress: t('samples.planning.props.progress'),
      owner: t('samples.planning.props.owner'),
      status: t('samples.planning.props.status'),
      dependsOn: t('samples.planning.props.dependsOn'),
    };
    const phase = {
      scoping: t('samples.planning.phases.scoping'),
      design: t('samples.planning.phases.design'),
      build: t('samples.planning.phases.build'),
      launch: t('samples.planning.phases.launch'),
    };
    const row = (key: keyof Messages['samples']['planning']['rows']) =>
      t(`samples.planning.rows.${key}`);
    return {
      kind: 'database',
      title: t('samples.planning.title'),
      icon: '📅',
      content: database(
        [
          { name: P.task, type: 'title' },
          {
            name: P.phase,
            type: 'select',
            options: [
              `${phase.scoping}:purple`,
              `${phase.design}:blue`,
              `${phase.build}:orange`,
              `${phase.launch}:green`,
            ],
          },
          { name: P.start, type: 'date' },
          { name: P.end, type: 'date' },
          { name: P.progress, type: 'number', numberFormat: 'percent' },
          { name: P.owner, type: 'text' },
          { name: P.status, type: 'select', options: statusOptions(s) },
          { name: P.dependsOn, type: 'relation' },
        ],
        [
          {
            [P.task]: row('workshops'),
            [P.phase]: phase.scoping,
            [P.start]: day(-14),
            [P.end]: day(-10),
            [P.progress]: 1,
            [P.owner]: 'Camille',
            [P.status]: s.done,
          },
          {
            [P.task]: row('brief'),
            [P.dependsOn]: [row('workshops')],
            [P.phase]: phase.scoping,
            [P.start]: day(-8),
            [P.progress]: 1,
            [P.status]: s.done,
          },
          {
            [P.task]: row('mockups'),
            [P.dependsOn]: [row('brief')],
            [P.phase]: phase.design,
            [P.start]: day(-7),
            [P.end]: day(-1),
            [P.progress]: 1,
            [P.owner]: OWNER,
            [P.status]: s.done,
          },
          {
            [P.task]: row('architecture'),
            [P.dependsOn]: [row('brief')],
            [P.phase]: phase.design,
            [P.start]: day(-4),
            [P.end]: day(2),
            [P.progress]: 0.7,
            [P.owner]: 'Lucas',
            [P.status]: s.doing,
          },
          {
            [P.task]: row('development'),
            [P.dependsOn]: [row('mockups')],
            [P.phase]: phase.build,
            [P.start]: day(1),
            [P.end]: day(15),
            [P.progress]: 0.2,
            [P.owner]: 'Lucas',
            [P.status]: s.doing,
          },
          {
            [P.task]: row('content'),
            [P.dependsOn]: [row('mockups')],
            [P.phase]: phase.build,
            [P.start]: day(6),
            [P.end]: day(13),
            [P.progress]: 0,
            [P.owner]: 'Camille',
            [P.status]: s.todo,
          },
          {
            [P.task]: row('acceptance'),
            [P.dependsOn]: [row('development'), row('content')],
            [P.phase]: phase.build,
            [P.start]: day(16),
            [P.end]: day(21),
            [P.progress]: 0,
            [P.owner]: OWNER,
            [P.status]: s.todo,
          },
          {
            [P.task]: row('training'),
            [P.dependsOn]: [row('acceptance')],
            [P.phase]: phase.launch,
            [P.start]: day(22),
            [P.end]: day(23),
            [P.progress]: 0,
            [P.status]: s.todo,
          },
          {
            [P.task]: row('golive'),
            [P.dependsOn]: [row('training')],
            [P.phase]: phase.launch,
            [P.start]: day(24),
            [P.progress]: 0,
            [P.status]: s.todo,
          },
          { [P.task]: row('review'), [P.phase]: phase.launch, [P.progress]: 0, [P.status]: s.todo },
        ],
        [
          {
            name: t('samples.planning.views.planning'),
            type: 'timeline',
            by: P.start,
            end: P.end,
            progress: P.progress,
            group: P.phase,
            scale: 'week',
            dependency: P.dependsOn,
          },
          { name: t('samples.planning.views.table'), type: 'table', sort: [P.start, 'asc'] },
          { name: t('samples.planning.views.board'), type: 'board', by: P.status },
        ],
      ),
    };
  },
});

/**
 * « Projet logiciel » (C2.4) : une page Projet et, rangées dessous, une carte mentale d'idées,
 * une roadmap fléchée (chronologie avec dépendances), le tableau des tâches et les notes de
 * version. De quoi piloter Inkoi lui-même.
 */
const softwareTemplate = template({
  id: 'logiciel',
  category: 'travail',
  icon: '🧭',
  kind: 'project',
  features: ['mindmap', 'dependencies', 'kanban', 'milestones'],
  build: () => {
    type SW = Messages['samples']['software'];
    const idea = (key: keyof SW['ideas'], ...children: (keyof SW['ideas'])[]): OutlineItem => ({
      text: t(`samples.software.ideas.${key}`),
      children: children.map((c) => ({ text: t(`samples.software.ideas.${c}`), children: [] })),
    });
    const ideas = outlineToMindmap(
      {
        title: t('samples.software.title'),
        items: [
          idea('users', 'needs', 'personas'),
          idea('features', 'core', 'sync', 'export'),
          idea('tech', 'architecture', 'tests', 'perf'),
          idea('launch', 'site', 'announce'),
        ],
      },
      t('samples.software.title'),
    );
    // Roadmap : reprend les propriétés du modèle « Planning de projet ».
    const R = {
      task: t('samples.planning.props.task'),
      phase: t('samples.planning.props.phase'),
      start: t('samples.planning.props.start'),
      end: t('samples.planning.props.end'),
      progress: t('samples.planning.props.progress'),
      dependsOn: t('samples.planning.props.dependsOn'),
    };
    const phase = (key: keyof SW['roadmap']['phases']) =>
      t(`samples.software.roadmap.phases.${key}`);
    const step = (key: keyof SW['roadmap']['rows']) => t(`samples.software.roadmap.rows.${key}`);
    const roadmap: TemplatePage = {
      kind: 'database',
      title: t('samples.software.roadmap.title'),
      icon: '🗺️',
      projectRole: 'roadmap',
      content: database(
        [
          { name: R.task, type: 'title' },
          {
            name: R.phase,
            type: 'select',
            options: [
              `${phase('discovery')}:purple`,
              `${phase('mvp')}:blue`,
              `${phase('beta')}:orange`,
              `${phase('v1')}:green`,
            ],
          },
          { name: R.start, type: 'date' },
          { name: R.end, type: 'date' },
          { name: R.progress, type: 'number', numberFormat: 'percent' },
          { name: R.dependsOn, type: 'relation' },
        ],
        (
          [
            ['interviews', 'discovery', -10, -4, 1, []],
            ['mockups', 'discovery', -3, 3, 0.6, ['interviews']],
            ['foundation', 'mvp', -2, 8, 0.3, ['interviews']],
            ['core', 'mvp', 9, 30, 0, ['foundation', 'mockups']],
            ['beta', 'beta', 31, 44, 0, ['core']],
            ['fixes', 'beta', 45, 56, 0, ['beta']],
            ['release', 'v1', 60, null, 0, ['fixes']],
          ] as [
            keyof SW['roadmap']['rows'],
            keyof SW['roadmap']['phases'],
            number,
            number | null,
            number,
            (keyof SW['roadmap']['rows'])[],
          ][]
        ).map(([key, ph, from, to, done, after]) => ({
          [R.task]: step(key),
          [R.phase]: phase(ph),
          [R.start]: day(from),
          ...(to !== null && { [R.end]: day(to) }),
          [R.progress]: done,
          [R.dependsOn]: after.map(step),
        })),
        [
          {
            name: t('samples.planning.views.planning'),
            type: 'timeline',
            by: R.start,
            end: R.end,
            progress: R.progress,
            group: R.phase,
            scale: 'week',
            dependency: R.dependsOn,
          },
          { name: t('samples.planning.views.table'), type: 'table', sort: [R.start, 'asc'] },
        ],
      ),
    };
    // Tâches : reprend les étapes, types et priorités du modèle « Gestion de projet ».
    const T = {
      ticket: t('samples.project.props.ticket'),
      stage: t('samples.project.props.stage'),
      type: t('samples.project.props.type'),
      priority: t('samples.project.props.priority'),
      estimate: t('samples.project.props.estimate'),
    };
    type PR = Messages['samples']['project'];
    const stage = (key: keyof PR['stages']) => t(`samples.project.stages.${key}`);
    const type = (key: keyof PR['types']) => t(`samples.project.types.${key}`);
    const priority = (key: keyof PR['priorities']) => t(`samples.project.priorities.${key}`);
    const tasks: TemplatePage = {
      kind: 'database',
      title: t('samples.software.tasks.title'),
      icon: '✅',
      projectRole: 'tasks',
      content: database(
        [
          { name: T.ticket, type: 'title' },
          {
            name: T.stage,
            type: 'select',
            options: [
              `${stage('backlog')}:gray`,
              `${stage('todo')}:yellow`,
              `${stage('doing')}:blue`,
              `${stage('review')}:purple`,
              `${stage('shipped')}:green!`,
            ],
          },
          {
            name: T.type,
            type: 'select',
            options: [
              `${type('feature')}:blue`,
              `${type('bug')}:red`,
              `${type('design')}:pink`,
              `${type('tech')}:gray`,
            ],
          },
          {
            name: T.priority,
            type: 'select',
            options: [
              `${priority('high')}:red`,
              `${priority('medium')}:yellow`,
              `${priority('low')}:gray`,
            ],
          },
          { name: T.estimate, type: 'number' },
        ],
        (
          [
            ['ci', 'shipped', 'tech', 'high', 2],
            ['schema', 'review', 'tech', 'high', 3],
            ['login', 'doing', 'design', 'medium', 3],
            ['sync', 'todo', 'feature', 'high', 8],
            ['crash', 'todo', 'bug', 'high', 2],
            ['keyboard', 'backlog', 'feature', 'medium', 5],
            ['docs', 'backlog', 'design', 'low', 2],
            ['icon', 'backlog', 'design', 'low', 1],
          ] as [
            keyof SW['tasks']['rows'],
            keyof PR['stages'],
            keyof PR['types'],
            keyof PR['priorities'],
            number,
          ][]
        ).map(([key, st, ty, pr, points]) => ({
          [T.ticket]: t(`samples.software.tasks.rows.${key}`),
          [T.stage]: stage(st),
          [T.type]: type(ty),
          [T.priority]: priority(pr),
          [T.estimate]: points,
        })),
        [
          { name: t('samples.project.views.board'), type: 'board', by: T.stage },
          { name: t('samples.project.views.all'), type: 'table' },
        ],
      ),
    };
    const notes: TemplatePage = {
      kind: 'document',
      title: t('samples.software.notes.title'),
      icon: '📝',
      projectRole: 'document',
      content: doc(
        p(t('samples.software.notes.intro')),
        h(2, t('samples.software.notes.next')),
        h(3, t('samples.software.notes.added')),
        bullets(t('samples.software.notes.addedItem')),
        h(3, t('samples.software.notes.fixed')),
        bullets(t('samples.software.notes.fixedItem')),
      ),
    };
    return {
      kind: 'project',
      title: t('samples.software.title'),
      icon: '🧭',
      content: {
        status: 'active',
        description: t('samples.software.description'),
        start: day(-10),
        target: day(60),
        milestones: [
          { id: uid(), title: t('samples.software.milestones.mvp'), date: day(30), done: false },
          { id: uid(), title: t('samples.software.milestones.beta'), date: day(44), done: false },
          { id: uid(), title: t('samples.software.milestones.v1'), date: day(60), done: false },
        ],
        links: [],
      },
      children: [
        ...(ideas
          ? [
              {
                kind: 'diagram' as const,
                title: t('samples.software.ideas.title'),
                icon: '💡',
                projectRole: 'idea' as const,
                content: ideas,
              },
            ]
          : []),
        roadmap,
        tasks,
        notes,
      ],
    };
  },
});

const crmTemplate = template({
  id: 'crm',
  category: 'travail',
  icon: '🤝',
  kind: 'database',
  features: ['emailLinks', 'sum', 'pipeline'],
  build: () => {
    const P = {
      name: t('samples.crm.props.name'),
      company: t('samples.crm.props.company'),
      status: t('samples.crm.props.status'),
      email: t('samples.crm.props.email'),
      phone: t('samples.crm.props.phone'),
      value: t('samples.crm.props.value'),
      lastContact: t('samples.crm.props.lastContact'),
    };
    const st = {
      prospect: t('samples.crm.statuses.prospect'),
      talking: t('samples.crm.statuses.talking'),
      client: t('samples.crm.statuses.client'),
      inactive: t('samples.crm.statuses.inactive'),
    };
    const content = database(
      [
        { name: P.name, type: 'title' },
        { name: P.company, type: 'text' },
        {
          name: P.status,
          type: 'select',
          options: [
            `${st.prospect}:yellow`,
            `${st.talking}:blue`,
            `${st.client}:green`,
            `${st.inactive}:gray`,
          ],
        },
        { name: P.email, type: 'email' },
        { name: P.phone, type: 'phone' },
        { name: P.value, type: 'number', numberFormat: 'currency' },
        { name: P.lastContact, type: 'date' },
      ],
      [
        {
          [P.name]: 'Claire Martin',
          [P.company]: 'Atelier Lumen',
          [P.status]: st.client,
          [P.email]: 'claire@lumen.fr',
          [P.value]: 4800,
          [P.lastContact]: day(-6),
        },
        {
          [P.name]: 'Hugo Bernard',
          [P.company]: 'Nordia',
          [P.status]: st.talking,
          [P.email]: 'hugo@nordia.eu',
          [P.phone]: '06 12 34 56 78',
          [P.value]: 12000,
          [P.lastContact]: day(-1),
        },
        {
          [P.name]: 'Sofia Rossi',
          [P.company]: 'Vela Studio',
          [P.status]: st.prospect,
          [P.email]: 'sofia@vela.studio',
          [P.value]: 2500,
        },
        {
          [P.name]: 'Malik Diallo',
          [P.company]: 'Brique & Co',
          [P.status]: st.client,
          [P.email]: 'malik@brique.co',
          [P.value]: 7600,
          [P.lastContact]: day(-21),
        },
        {
          // i18n-ignore : nom propre d'exemple.
          [P.name]: 'Léa Fontaine',
          [P.company]: 'Pollen',
          [P.status]: st.talking,
          [P.email]: 'lea@pollen.io',
          [P.value]: 5400,
          [P.lastContact]: day(3),
        },
        {
          [P.name]: 'Tomás Herrera',
          [P.company]: 'Cobalto',
          [P.status]: st.inactive,
          [P.email]: 'tomas@cobalto.es',
          [P.value]: 1200,
          [P.lastContact]: day(-60),
        },
        {
          [P.name]: 'Nina Petrović',
          [P.company]: 'Dunav Lab',
          [P.status]: st.prospect,
          [P.email]: 'nina@dunavlab.rs',
          [P.value]: 3900,
          [P.lastContact]: day(10),
        },
      ],
      [
        { name: t('samples.crm.views.contacts'), type: 'table' },
        { name: t('samples.crm.views.pipeline'), type: 'board', by: P.status },
      ],
    );
    content.views[0].aggregates = { [content.properties[5].id]: 'sum' };
    return { kind: 'database', title: t('samples.crm.title'), icon: '🤝', content };
  },
});

const readingTemplate = template({
  id: 'lecture',
  category: 'personnel',
  icon: '📚',
  kind: 'database',
  features: ['kanban', 'ratings', 'average'],
  build: () => {
    const P = {
      title: t('samples.reading.props.title'),
      author: t('samples.reading.props.author'),
      status: t('samples.reading.props.status'),
      genre: t('samples.reading.props.genre'),
      rating: t('samples.reading.props.rating'),
      pages: t('samples.reading.props.pages'),
      pagesRead: t('samples.reading.props.pagesRead'),
      progress: t('samples.reading.props.progress'),
    };
    const st = {
      toRead: t('samples.reading.statuses.toRead'),
      reading: t('samples.reading.statuses.reading'),
      read: t('samples.reading.statuses.read'),
    };
    const genre = {
      novel: t('samples.reading.genres.novel'),
      essay: t('samples.reading.genres.essay'),
      scifi: t('samples.reading.genres.scifi'),
      crime: t('samples.reading.genres.crime'),
      comics: t('samples.reading.genres.comics'),
    };
    const content = database(
      [
        { name: P.title, type: 'title' },
        { name: P.author, type: 'text' },
        {
          name: P.status,
          type: 'select',
          options: [`${st.toRead}:gray`, `${st.reading}:blue`, `${st.read}:green!`],
        },
        {
          name: P.genre,
          type: 'multiSelect',
          options: [
            `${genre.novel}:purple`,
            `${genre.essay}:orange`,
            `${genre.scifi}:blue`,
            `${genre.crime}:red`,
            `${genre.comics}:yellow`,
          ],
        },
        { name: P.rating, type: 'number' },
        // Avancement (#118) : pages lues sur le total, en pourcentage arrondi.
        { name: P.pages, type: 'number' },
        { name: P.pagesRead, type: 'number' },
        {
          name: P.progress,
          type: 'formula',
          formula: formula(`ARRONDI(prop("${P.pagesRead}") / prop("${P.pages}") * 100; 0)`),
        },
      ],
      [
        {
          [P.title]: t('samples.reading.books.stranger'),
          [P.author]: 'Albert Camus',
          [P.status]: st.read,
          [P.genre]: [genre.novel],
          [P.rating]: 5,
          [P.pages]: 184,
          [P.pagesRead]: 184,
        },
        {
          [P.title]: 'Dune',
          [P.author]: 'Frank Herbert',
          [P.status]: st.reading,
          [P.genre]: [genre.scifi],
          [P.pages]: 896,
          [P.pagesRead]: 312,
        },
        {
          [P.title]: 'Sapiens',
          [P.author]: 'Yuval Noah Harari',
          [P.status]: st.toRead,
          [P.genre]: [genre.essay],
          [P.pages]: 512,
          [P.pagesRead]: 0,
        },
        {
          [P.title]: t('samples.reading.books.hound'),
          [P.author]: 'Arthur Conan Doyle',
          [P.status]: st.read,
          [P.genre]: [genre.crime],
          [P.rating]: 4,
          [P.pages]: 256,
          [P.pagesRead]: 256,
        },
      ],
      [
        { name: t('samples.reading.views.shelf'), type: 'board', by: P.status },
        { name: t('samples.reading.views.all'), type: 'table' },
      ],
    );
    content.views[1].aggregates = { [content.properties[4].id]: 'average' };
    // Fiche de chaque livre (#118) : citations et notes, dans le contenu riche de la ligne (#163).
    const sheet = doc(
      h(2, t('samples.reading.sheet.quotes')),
      quote(t('samples.reading.sheet.quote')),
      h(2, t('samples.reading.sheet.notes')),
      p(i(t('samples.reading.sheet.note'))),
    );
    content.rows = content.rows.map((row) => ({ ...row, content: structuredClone(sheet) }));
    return {
      kind: 'database',
      title: t('samples.reading.title'),
      icon: '📚',
      cover: { type: 'gradient', value: 'sable' },
      content,
    };
  },
});

const budgetTemplate = template({
  id: 'budget',
  category: 'personnel',
  icon: '💰',
  kind: 'spreadsheet',
  features: ['formulas', 'chart', 'currency'],
  build: () => {
    const row = (key: keyof Messages['samples']['budget']['rows']) =>
      t(`samples.budget.rows.${key}`);
    return {
      kind: 'spreadsheet',
      title: t('samples.budget.title'),
      icon: '💰',
      content: sheet(
        [
          [
            t('samples.budget.headers.category'),
            t('samples.budget.headers.planned'),
            t('samples.budget.headers.actual'),
            t('samples.budget.headers.difference'),
            t('samples.budget.headers.share'),
          ],
          [row('housing'), 950, 950, '=B2-C2', '=C2/$C$9'],
          [row('groceries'), 420, 465.3, '=B3-C3', '=C3/$C$9'],
          [row('transport'), 120, 96.5, '=B4-C4', '=C4/$C$9'],
          [row('leisure'), 150, 182, '=B5-C5', '=C5/$C$9'],
          [row('health'), 60, 25, '=B6-C6', '=C6/$C$9'],
          [row('savings'), 300, 300, '=B7-C7', '=C7/$C$9'],
          [],
          [
            t('samples.budget.total'),
            formula(`=SOMME(B2:B7)`),
            formula(`=SOMME(C2:C7)`),
            '=B9-C9',
            formula(`=SI(D9>=0; "${t('samples.budget.within')}"; "${t('samples.budget.over')}")`),
          ],
        ],
        {
          bold: [0, 8],
          formats: { B: 'currency', C: 'currency', D: 'currency', E: 'percent' },
          widths: { 0: 140, 4: 130 },
          charts: [{ type: 'bar', title: t('samples.budget.chart'), range: 'A1:C7' }],
          // Dépassements en rouge, parts du réel en barres de données.
          rules: [
            {
              range: 'D2:D7',
              kind: 'less',
              value: '0',
              fill: SHEET_RULE_STYLES[0].fill,
              color: SHEET_RULE_STYLES[0].color,
            },
            { range: 'E2:E7', kind: 'bars', bar: SHEET_BAR_COLORS[0] },
          ],
        },
      ),
    };
  },
});

const invoiceTemplate = template({
  id: 'devis',
  category: 'travail',
  icon: '🧾',
  kind: 'spreadsheet',
  features: ['formulas', 'vat', 'currency'],
  build: () => {
    const row = (key: keyof Messages['samples']['invoice']['rows']) =>
      t(`samples.invoice.rows.${key}`);
    return {
      kind: 'spreadsheet',
      title: t('samples.invoice.title'),
      icon: '🧾',
      content: sheet(
        [
          [
            t('samples.invoice.headers.item'),
            t('samples.invoice.headers.quantity'),
            t('samples.invoice.headers.unitPrice'),
            t('samples.invoice.headers.total'),
          ],
          [row('workshop'), 2, 650, '=B2*C2'],
          [row('mockups'), 1, 1800, '=B3*C3'],
          [row('development'), 8, 600, '=B4*C4'],
          [row('golive'), 1, 400, '=B5*C5'],
          [],
          ['', '', t('samples.invoice.totalExcl'), formula(`=SOMME(D2:D5)`)],
          ['', '', t('samples.invoice.vat'), formula(`=ARRONDI(D7*20%; 2)`)],
          ['', '', t('samples.invoice.totalIncl'), '=D7+D8'],
        ],
        {
          bold: [0, 8],
          formats: { C: 'currency', D: 'currency' },
          widths: { 0: 220, 2: 140, 3: 120 },
        },
      ),
    };
  },
});

const habitsTemplate = template({
  id: 'habitudes',
  category: 'productivite',
  icon: '🌱',
  kind: 'spreadsheet',
  features: ['formulas', 'percentage', 'chart'],
  build: () => {
    const row = (key: keyof Messages['samples']['habits']['rows']) =>
      t(`samples.habits.rows.${key}`);
    return {
      kind: 'spreadsheet',
      title: t('samples.habits.title'),
      icon: '🌱',
      content: sheet(
        [
          [
            t('samples.habits.headers.habit'),
            t('samples.habits.headers.success'),
            ...weekdays('short'),
          ],
          [row('meditate'), formula(`=MOYENNE(C2:I2)`), 1, 1, 0, 1, 1, 0, 1],
          [row('walk'), formula(`=MOYENNE(C3:I3)`), 1, 0, 1, 1, 0, 1, 1],
          [row('read'), formula(`=MOYENNE(C4:I4)`), 0, 1, 1, 1, 1, 1, 0],
          [row('screens'), formula(`=MOYENNE(C5:I5)`), 1, 1, 0, 0, 1, 0, 0],
        ],
        {
          bold: [0],
          formats: { B: 'percent' },
          widths: { 0: 180, 2: 56, 3: 56, 4: 56, 5: 56, 6: 56, 7: 56, 8: 56 },
          charts: [{ type: 'bar', title: t('samples.habits.chart'), range: 'A1:B5' }],
        },
      ),
    };
  },
});

const meetingTemplate = template({
  id: 'reunion',
  category: 'travail',
  icon: '🗓️',
  kind: 'document',
  features: ['checkboxes'],
  build: () => ({
    kind: 'document',
    title: t('samples.meeting.title', {
      date: new Date().toLocaleDateString(currentLocale(), { day: 'numeric', month: 'long' }),
    }),
    icon: '🗓️',
    content: doc(
      p(b(t('samples.meeting.participantsLabel')), t('samples.meeting.participants')),
      p(b(t('samples.meeting.goalLabel')), t('samples.meeting.goal')),
      h(2, t('samples.meeting.agenda')),
      numbered(
        t('samples.meeting.agendaItems.sprint'),
        t('samples.meeting.agendaItems.feedback'),
        t('samples.meeting.agendaItems.planning'),
      ),
      h(2, t('samples.meeting.notes')),
      bullets(t('samples.meeting.notesItems.sprint'), t('samples.meeting.notesItems.testers')),
      h(2, t('samples.meeting.decisions')),
      quote(t('samples.meeting.decision')),
      h(2, t('samples.meeting.actions')),
      // Actions datées (#118) : chaque date les envoie dans le panneau Tâches.
      p(i(t('samples.meeting.actionsHint'))),
      datedTodos(
        [t('samples.meeting.actionItems.lucas'), day(2)],
        [t('samples.meeting.actionItems.ines'), day(5)],
        [t('samples.meeting.actionItems.camille'), day(-1), true],
      ),
    ),
  }),
});

const journalTemplate = template({
  id: 'journal',
  category: 'personnel',
  icon: '📔',
  kind: 'document',
  features: ['routine'],
  build: () => ({
    kind: 'document',
    title: new Date().toLocaleDateString(currentLocale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }),
    cover: { type: 'gradient', value: 'peche' },
    icon: '📔',
    content: doc(
      h(2, t('samples.journal.morning')),
      p(i(t('samples.journal.grateful'))),
      numbered('', '', ''),
      p(i(t('samples.journal.priorities'))),
      todos('', '', ''),
      h(2, t('samples.journal.evening')),
      p(i(t('samples.journal.wentWell'))),
      empty(),
      p(i(t('samples.journal.learned'))),
      empty(),
    ),
  }),
});

/** Suivis du mois (#115) : habitudes, humeur et lectures en grilles, cochées au clavier ou au stylet. */
const trackersTemplate = template({
  id: 'suivis',
  category: 'personnel',
  icon: '📊',
  kind: 'document',
  features: ['trackers', 'routine'],
  build: () => {
    const named = (kind: 'habit' | 'mood' | 'reading', title: string, rows: string[] = []) => {
      const node = trackerNode(kind);
      return {
        ...node,
        attrs: {
          ...node.attrs,
          title,
          rows: rows.length
            ? rows.map((label, n) => ({ id: `${kind}-${n}`, label }))
            : node.attrs.rows,
        },
      };
    };
    return {
      kind: 'document',
      title: t('samples.trackers.title'),
      icon: '📊',
      content: doc(
        p(i(t('samples.trackers.intro'))),
        named('habit', t('samples.trackers.habits'), [
          t('samples.trackers.habitRows.sport'),
          t('samples.trackers.habitRows.water'),
          t('samples.trackers.habitRows.read'),
          t('samples.trackers.habitRows.bed'),
        ]),
        named('mood', t('samples.trackers.mood')),
        named('reading', t('samples.trackers.reading'), ['', '']),
      ),
    };
  },
});

/** Les mêmes suivis à la main (#115) : un carnet sur papier pointillé, trois pages tracées. */
const handTrackersTemplate = template({
  id: 'suivisManuscrits',
  category: 'personnel',
  icon: '🖋️',
  kind: 'notebook',
  features: ['handwriting', 'dotPaper'],
  build: () => {
    const now = new Date();
    const locale = currentLocale();
    const month = now.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    const months = Array.from({ length: 12 }, (_, m) =>
      new Date(2026, m, 1, 12).toLocaleDateString(locale, { month: 'narrow' }),
    );
    return {
      kind: 'notebook',
      title: t('samples.trackers.handTitle'),
      icon: '🖋️',
      content: trackerSheets(
        {
          habits: t('samples.trackers.habits'),
          mood: t('samples.trackers.mood'),
          reading: t('samples.trackers.reading'),
          book: t('samples.trackers.columns.book'),
          author: t('samples.trackers.columns.author'),
          started: t('samples.trackers.columns.started'),
          finished: t('samples.trackers.columns.finished'),
          rating: t('samples.trackers.columns.rating'),
          moods: [1, 2, 3, 4, 5].map((m) => t(`journal.mood.m${m as 1 | 2 | 3 | 4 | 5}`)) as [
            string,
            string,
            string,
            string,
            string,
          ],
          hint: t('samples.trackers.handHint'),
        },
        {
          month: month.charAt(0).toLocaleUpperCase(locale) + month.slice(1),
          year: String(now.getFullYear()),
          months,
        },
      ),
    };
  },
});

const weekTemplate = template({
  id: 'semaine',
  category: 'productivite',
  icon: '📅',
  kind: 'document',
  features: ['checkboxes'],
  build: () => ({
    kind: 'document',
    title: t('samples.week.title'),
    cover: { type: 'gradient', value: 'lavande' },
    icon: '📅',
    content: doc(
      h(2, t('samples.week.goals')),
      todos(
        t('samples.week.goalItems.presentation'),
        t('samples.week.goalItems.sport'),
        t('samples.week.goalItems.parents'),
      ),
      // Du lundi au vendredi, dans la langue courante.
      ...workdayNames(currentLocale()).flatMap((d) => [h(3, d), todos('')]),
      h(3, t('samples.week.weekend')),
      bullets(t('samples.week.outings')),
    ),
  }),
});

const revisionTemplate = template({
  id: 'revision',
  category: 'etudes',
  icon: '🎓',
  kind: 'document',
  features: ['calcBlock', 'highlight'],
  build: () => ({
    kind: 'document',
    title: t('samples.revision.title'),
    icon: '🎓',
    content: doc(
      h(2, t('samples.revision.definition')),
      p(
        t('samples.revision.definitionBefore'),
        mark(t('samples.revision.definitionMark')),
        t('samples.revision.definitionAfter'),
      ),
      quote(t('samples.revision.formula')),
      h(2, t('samples.revision.application')),
      p(t('samples.revision.car')),
      calc('0.5 * 1200 * 25^2'),
      p(t('samples.revision.faster')),
      calc('ARRONDI(0.5 * 1200 * 36.1^2 / (0.5 * 1200 * 25^2); 2)'),
      h(2, t('samples.revision.questions')),
      todos(
        t('samples.revision.questionItems.double'),
        t('samples.revision.questionItems.braking'),
      ),
    ),
  }),
});

/**
 * Carnet Cornell (#118) : le papier trace les trois zones (mots-clés, notes, résumé en bas) ;
 * leurs noms sont des zones de texte ordinaires, à déplacer ou effacer.
 */
function cornellNotebook() {
  const content = notebook('cornell');
  const label = (key: 'cornellCues' | 'cornellNotes' | 'cornellSummary', x: number, y: number) => ({
    id: uid(),
    text: t(`samples.notebooks.${key}`),
    x,
    y,
    width: 240,
    size: 28,
    color: INKS[0],
    rotate: 0,
  });
  // Zones du papier Cornell (`paper.ts`) : en-tête 120, colonne 280, résumé à 260 du bas.
  content.pages[0].texts = [
    label('cornellCues', 20, 128),
    label('cornellNotes', 300, 128),
    label('cornellSummary', 20, 1162),
  ];
  return content;
}

const cornellTemplate = template({
  id: 'cornell',
  category: 'etudes',
  icon: '✍️',
  kind: 'notebook',
  features: ['cornell'],
  build: () => ({
    kind: 'notebook',
    title: t('samples.notebooks.cornell'),
    icon: '✍️',
    content: cornellNotebook(),
  }),
});

/** Méthode Cornell au clavier (#118) : mots-clés et notes en colonnes, résumé encadré en bas. */
const cornellDocTemplate = template({
  id: 'cornellDoc',
  category: 'etudes',
  icon: '🗒️',
  kind: 'document',
  features: ['cornell', 'summaryArea'],
  build: () => ({
    kind: 'document',
    title: t('samples.cornell.title'),
    icon: '🗒️',
    content: doc(
      columns(
        [1, 2],
        [
          h(3, t('samples.cornell.cues')),
          p(t('samples.cornell.cueItems.chlorophyll')),
          p(t('samples.cornell.cueItems.where')),
          p(t('samples.cornell.cueItems.equation')),
        ],
        [
          h(3, t('samples.cornell.notes')),
          p(t('samples.cornell.noteItems.chlorophyll')),
          p(t('samples.cornell.noteItems.where')),
          p(t('samples.cornell.noteItems.equation')),
        ],
      ),
      callout(
        '📝',
        'yellow',
        p(b(t('samples.cornell.summary'))),
        p(i(t('samples.cornell.summaryText'))),
      ),
    ),
  }),
});

const musicTemplate = template({
  id: 'partition',
  category: 'creatif',
  icon: '🎼',
  kind: 'notebook',
  features: ['music'],
  build: () => ({
    kind: 'notebook',
    title: t('samples.notebooks.music'),
    icon: '🎼',
    content: notebook('music', 'white'),
  }),
});

const tabTemplate = template({
  id: 'tablature',
  category: 'creatif',
  icon: '🎸',
  kind: 'notebook',
  features: ['music'],
  build: () => ({
    kind: 'notebook',
    title: t('samples.notebooks.tablature'),
    icon: '🎸',
    content: notebook('tablature', 'white'),
  }),
});

const sketchTemplate = template({
  id: 'croquis',
  category: 'creatif',
  icon: '🎨',
  kind: 'notebook',
  features: ['drawing'],
  build: () => ({
    kind: 'notebook',
    title: t('samples.notebooks.sketch'),
    icon: '🎨',
    content: notebook('dots'),
  }),
});

const storyboardTemplate = template({
  id: 'storyboard',
  category: 'creatif',
  icon: '🎬',
  kind: 'notebook',
  features: ['panels'],
  build: () => ({
    kind: 'notebook',
    title: t('samples.notebooks.storyboard'),
    icon: '🎬',
    content: notebook('storyboard', 'white'),
  }),
});

const darkBoardTemplate = template({
  id: 'ardoise',
  category: 'etudes',
  icon: '🧮',
  kind: 'notebook',
  features: ['darkPaper'],
  build: () => ({
    kind: 'notebook',
    title: t('samples.notebooks.blackboard'),
    icon: '🧮',
    content: notebook('grid', 'dark'),
  }),
});

/**
 * Carte simplifiée d'un séjour (#118), sans fond de carte ni connexion : les lieux en tableau
 * blanc, placés à peu près, reliés par le trajet en pointillé. On les déplace, on trace au stylet.
 * Décrite comme un diagramme en mode tableau, et posée en page Tableau blanc par la conversion
 * (ADR 0023 § 5, lot W1.6) : plus aucun modèle ne crée de diagramme en mode `board`.
 */
function tripMap([airport, hotel, belem, dinner, sintra]: string[]) {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const place = (
    id: string,
    shape: ShapeKind,
    x: number,
    y: number,
    text: string,
    hue?: DiagramHue,
  ) =>
    nodes.push({
      id,
      shape,
      x,
      y,
      width: shapeDef(shape).width,
      height: shapeDef(shape).height,
      text,
      ...(hue && { style: { hue } }),
    });
  place('airport', 'ellipse', 560, 40, airport, 'blue');
  place('hotel', 'rounded', 400, 240, hotel, 'purple');
  place('belem', 'ellipse', 80, 320, belem, 'green');
  place('dinner', 'ellipse', 400, 420, dinner, 'orange');
  place('sintra', 'ellipse', 40, 40, sintra, 'green');
  place('hint', 'note', 640, 300, t('samples.trip.map.hint'));
  const route = (id: string, source: string, target: string) =>
    edges.push({ id, source, target, sourceSide: 'bottom', targetSide: 'top', dashed: true });
  route('r1', 'airport', 'hotel');
  route('r2', 'hotel', 'belem');
  route('r3', 'hotel', 'dinner');
  route('r4', 'hotel', 'sintra');
  return { ...emptyDiagram('board'), nodes, edges, viewport: { x: 60, y: 30, zoom: 0.9 } };
}

/** Livre de recettes (D7.4) : galerie de photos, fiche mise en page et imprimable. */
const recipesTemplate = template({
  id: 'recettes',
  category: 'personnel',
  icon: '🍳',
  kind: 'database',
  features: ['recipeSheet', 'printable'],
  build: recipeBook,
});

const tripTemplate = template({
  id: 'voyage',
  category: 'personnel',
  icon: '✈️',
  kind: 'folder',
  features: ['folder', 'calendar', 'budget'],
  build: () => {
    const P = {
      step: t('samples.trip.itinerary.props.step'),
      type: t('samples.trip.itinerary.props.type'),
      when: t('samples.trip.itinerary.props.when'),
      booked: t('samples.trip.itinerary.props.booked'),
      link: t('samples.trip.itinerary.props.link'),
    };
    const type = {
      transport: t('samples.trip.itinerary.types.transport'),
      lodging: t('samples.trip.itinerary.types.lodging'),
      visit: t('samples.trip.itinerary.types.visit'),
      restaurant: t('samples.trip.itinerary.types.restaurant'),
    };
    const step = (key: keyof Messages['samples']['trip']['itinerary']['rows']) =>
      t(`samples.trip.itinerary.rows.${key}`);
    const cost = (key: keyof Messages['samples']['trip']['budget']['rows']) =>
      t(`samples.trip.budget.rows.${key}`);
    return {
      kind: 'folder',
      title: t('samples.trip.title'),
      cover: { type: 'gradient', value: 'lagon' },
      icon: '✈️',
      children: [
        {
          kind: 'database',
          title: t('samples.trip.itinerary.title'),
          icon: '🗺️',
          content: database(
            [
              { name: P.step, type: 'title' },
              {
                name: P.type,
                type: 'select',
                options: [
                  `${type.transport}:blue`,
                  `${type.lodging}:purple`,
                  `${type.visit}:green`,
                  `${type.restaurant}:orange`,
                ],
              },
              { name: P.when, type: 'date', withTime: true, reminder: '60' },
              { name: P.booked, type: 'checkbox' },
              { name: P.link, type: 'url' },
            ],
            [
              {
                [P.step]: step('flight'),
                [P.type]: type.transport,
                [P.when]: day(20, '08:15'),
                [P.booked]: true,
              },
              {
                [P.step]: step('hotel'),
                [P.type]: type.lodging,
                [P.when]: day(20, '15:00'),
                [P.booked]: true,
              },
              { [P.step]: step('belem'), [P.type]: type.visit, [P.when]: day(21, '10:00') },
              { [P.step]: step('dinner'), [P.type]: type.restaurant, [P.when]: day(21, '20:00') },
              { [P.step]: step('sintra'), [P.type]: type.visit, [P.when]: day(22, '09:30') },
            ],
            [
              { name: t('samples.trip.itinerary.views.calendar'), type: 'calendar', by: P.when },
              {
                name: t('samples.trip.itinerary.views.list'),
                type: 'table',
                sort: [P.when, 'asc'],
              },
            ],
          ),
        },
        // Photos et carte simplifiée hors ligne (#118).
        {
          kind: 'portfolio',
          title: t('samples.trip.photos'),
          icon: '📷',
          content: emptyPortfolio(),
        },
        {
          kind: 'whiteboard',
          title: t('samples.trip.map.title'),
          icon: '🧭',
          content: boardToWhiteboard(
            tripMap([
              t('samples.trip.map.airport'),
              step('hotel'),
              step('belem'),
              step('dinner'),
              step('sintra'),
            ]),
          ).content,
        },
        {
          kind: 'document',
          title: t('samples.trip.packing.title'),
          icon: '🧳',
          content: doc(
            h(2, t('samples.trip.packing.essentials')),
            todos(
              [t('samples.trip.packing.essentialItems.id'), true],
              t('samples.trip.packing.essentialItems.chargers'),
              t('samples.trip.packing.essentialItems.adapter'),
              t('samples.trip.packing.essentialItems.toiletries'),
            ),
            h(2, t('samples.trip.packing.clothes')),
            todos(
              t('samples.trip.packing.clothesItems.shoes'),
              t('samples.trip.packing.clothesItems.jacket'),
              t('samples.trip.packing.clothesItems.swimsuit'),
            ),
          ),
        },
        {
          kind: 'spreadsheet',
          title: t('samples.trip.budget.title'),
          icon: '💶',
          content: sheet(
            [
              [t('samples.trip.budget.headers.item'), t('samples.trip.budget.headers.amount')],
              [cost('flights'), 180],
              [cost('hotel'), 360],
              [cost('meals'), 200],
              [cost('visits'), 85],
              [cost('transport'), 40],
              [],
              [t('samples.trip.budget.total'), formula(`=SOMME(B2:B6)`)],
              [t('samples.trip.budget.perDay'), '=B8/3'],
            ],
            {
              bold: [0, 7],
              formats: { B: 'currency' },
              widths: { 0: 160 },
              charts: [{ type: 'pie', title: t('samples.trip.budget.chart'), range: 'A1:B6' }],
            },
          ),
        },
      ],
    };
  },
});

// --- Livres (L1.9, ADR 0016 §6) ----------------------------------------------------

/** Partie d'un livre : un document, avec son rôle (un chapitre n'en a pas besoin) et son icône. */
const bookPart = (
  role: BookRole,
  title: string,
  ...content: Record<string, unknown>[]
): TemplatePage => ({
  kind: 'document',
  title,
  icon: ROLE_ICONS[role],
  content: doc(...content),
  ...(role !== 'chapter' && { appearance: { [BOOK_ROLE_KEY]: role } }),
});

/** Mise en page de départ : A5, langue de l'interface (césure, EPUB). */
const bookContent = () => ({
  language: useLanguageStore.getState().language,
  format: { preset: 'a5' },
});

/** Pages de début communes : couverture, page de titre, table des matières. */
const frontMatter = () => [
  bookPart('cover', t('pages.book.roles.cover')),
  bookPart('titlePage', t('pages.book.roles.titlePage')),
  bookPart('toc', t('pages.book.roles.toc')),
];

const chapterTitle = (n: number) => t('pages.book.newChapter', { n });

const novelTemplate = template({
  id: 'roman',
  category: 'creatif',
  icon: '📕',
  kind: 'book',
  features: ['bookChapters', 'pdfEpub'],
  build: () => ({
    kind: 'book',
    title: t('templates.book.novelTitle'),
    icon: '📕',
    content: bookContent(),
    children: [
      ...frontMatter(),
      bookPart('chapter', chapterTitle(1), p(i(t('templates.book.novel1')))),
      bookPart('chapter', chapterTitle(2), p(i(t('templates.book.novel2')))),
      bookPart('chapter', chapterTitle(3), p(i(t('templates.book.novel3')))),
    ],
  }),
});

const essayTemplate = template({
  id: 'essai',
  category: 'creatif',
  icon: '📘',
  kind: 'book',
  features: ['bookChapters', 'notesIndex', 'pdfEpub'],
  build: () => {
    // Termes marqués pour l'index (L1.7), présents dans les textes de départ.
    const terms = t('templates.book.indexTerms').split(',');
    // Premier chapitre : une note de bas de page d'exemple au bout du paragraphe.
    const first = indexed(t('templates.book.essay1'), terms);
    const withNote = {
      ...first,
      content: [...(first.content as unknown[]), footnote(t('templates.book.footnote'))],
    };
    return {
      kind: 'book',
      title: t('templates.book.essayTitle'),
      icon: '📘',
      content: bookContent(),
      children: [
        ...frontMatter(),
        bookPart(
          'introduction',
          t('pages.book.roles.introduction'),
          p(i(t('templates.book.intro'))),
        ),
        bookPart('chapter', chapterTitle(1), withNote),
        bookPart('chapter', chapterTitle(2), indexed(t('templates.book.essay2'), terms)),
        bookPart('chapter', chapterTitle(3), indexed(t('templates.book.essay3'), terms)),
        // Vide : l'index est produit à l'export, depuis les termes marqués.
        bookPart('index', t('pages.book.roles.index')),
      ],
    };
  },
});

/**
 * Modèles de tableau blanc (ADR 0023 § 8, lot W1.8) : rétrospective, SWOT, carte d'empathie,
 * semaine. Chacun crée une page Tableau blanc faite de cadres, de post-its et de textes
 * ordinaires, décrits une seule fois dans `whiteboard/templates.ts` ; l'onglet Insérer d'un
 * tableau pose les mêmes en groupe. Les objets partent sans clé d'empilement : `instantiate.ts`
 * les écrit par `whiteboards_write`, et le cœur les empile dans l'ordre (ADR 0006).
 */
const BOARD_SPECS: Record<BoardTemplateId, { category: TemplateCategory; icon: string }> = {
  retrospective: { category: 'travail', icon: '🔁' },
  swot: { category: 'travail', icon: '🎯' },
  empathie: { category: 'creatif', icon: '💬' },
  semaineTableau: { category: 'productivite', icon: '🗓️' },
};
const boardTemplates = BOARD_TEMPLATES.map((id) =>
  template({
    id,
    ...BOARD_SPECS[id],
    kind: 'whiteboard',
    features: ['stickyNotes', 'frames'],
    build: () => ({
      kind: 'whiteboard',
      title: t(`templates.catalog.${id}.name`),
      icon: BOARD_SPECS[id].icon,
      content: boardTemplateContent(id),
    }),
  }),
);

export const TEMPLATES: Template[] = [
  // Les tableaux blancs d'abord, la rétrospective du dossier de démonstration en tête (§ 8).
  ...boardTemplates,
  tasksTemplate,
  habitsTemplate,
  weekTemplate,
  projectTemplate,
  planningTemplate,
  softwareTemplate,
  crmTemplate,
  meetingTemplate,
  invoiceTemplate,
  budgetTemplate,
  readingTemplate,
  journalTemplate,
  trackersTemplate,
  handTrackersTemplate,
  tripTemplate,
  recipesTemplate,
  revisionTemplate,
  cornellTemplate,
  cornellDocTemplate,
  darkBoardTemplate,
  musicTemplate,
  tabTemplate,
  sketchTemplate,
  storyboardTemplate,
  novelTemplate,
  essayTemplate,
];
