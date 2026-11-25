import { describe, expect, it } from 'vitest';
import type { ProjectBoard, ProjectItem } from '@bestiaire/connectors';
import {
  applyMove,
  columnsOf,
  defaultColumnField,
  filterItems,
  hueOf,
  mergeProjects,
  moveInput,
  parseFilter,
} from './projectsModel';

const item = (id: string, patch: Partial<ProjectItem> = {}): ProjectItem => ({
  id,
  kind: 'issue',
  contentId: `C_${id}`,
  number: Number(id.slice(1)),
  title: `Élément ${id}`,
  url: null,
  state: 'open',
  repository: 'acme/api',
  labels: [],
  assignees: [],
  status: null,
  iteration: null,
  values: {},
  ...patch,
});

const project = (id: string, closed = false) => ({
  id,
  number: 1,
  title: id,
  url: '',
  owner: 'acme',
  description: null,
  closed,
  linked: false,
  items: 0,
});

const board: ProjectBoard = {
  project: project('P1'),
  statusField: {
    id: 'F1',
    name: 'Status',
    kind: 'single-select',
    options: [
      { id: 's1', name: 'Todo', color: 'gray', description: null },
      { id: 's2', name: 'In progress', color: 'yellow', description: null },
    ],
  },
  fields: [
    { id: 'F0', name: 'Title', kind: 'other', options: [] },
    {
      id: 'F1',
      name: 'Status',
      kind: 'single-select',
      options: [
        { id: 's1', name: 'Todo', color: 'gray', description: null },
        { id: 's2', name: 'In progress', color: 'yellow', description: null },
      ],
    },
    {
      id: 'F2',
      name: 'Sprint',
      kind: 'iteration',
      options: [{ id: 'i1', name: 'Sprint 1', color: null, description: null }],
    },
  ],
  items: [
    item('I1', {
      values: { F1: 's1' },
      labels: [{ name: 'Bug', color: 'f00', description: null }],
    }),
    item('I2', {
      values: { F1: 's2', F2: 'i1' },
      assignees: [{ login: 'zoe', avatarUrl: '' }],
      kind: 'pull-request',
    }),
    // Réponse gardée avant `values` : seule la colonne « Status » était connue.
    item('I3', { values: undefined as unknown as Record<string, string>, status: 's2' }),
    item('I4', { state: 'closed' }),
  ],
  views: [
    {
      id: 'V1',
      number: 1,
      name: 'Par sprint',
      layout: 'board',
      columnField: 'F2',
      groupField: null,
      filter: 'is:open',
    },
  ],
  truncated: false,
};

describe('Projects GitHub : colonnes, déplacements, filtres', () => {
  it('colonnes du champ choisi, « sans valeur » en tête quand il sert', () => {
    expect(defaultColumnField(board)).toBe('F1');
    expect(defaultColumnField(board, board.views[0])).toBe('F2');
    expect(defaultColumnField(board, { ...board.views[0], columnField: 'disparu' })).toBe('F1');
    const columns = columnsOf(board, 'F1');
    expect(columns.map((c) => [c.id, c.items.map((i) => i.id)])).toEqual([
      [null, ['I4']],
      ['s1', ['I1']],
      ['s2', ['I2', 'I3']],
    ]);
    const sprints = columnsOf(board, 'F2', [board.items[1]]);
    expect(sprints.map((c) => c.id)).toEqual(['i1']);
  });

  it('déplacement : option ou itération, affiché tout de suite', () => {
    expect(moveInput(board, 'I1', 'F2', 'i1')).toEqual({
      projectId: 'P1',
      itemId: 'I1',
      fieldId: 'F2',
      optionId: null,
      iterationId: 'i1',
    });
    expect(moveInput(board, 'I1', 'F1', null)).toMatchObject({ optionId: null, iterationId: null });
    const moved = applyMove(board, 'I1', 'F1', 's2');
    expect(moved.items[0]).toMatchObject({ status: 's2', values: { F1: 's2' } });
    expect(columnsOf(moved, 'F1').find((c) => c.id === 's2')!.items).toHaveLength(3);
    expect(applyMove(board, 'I2', 'F2', null).items[1]).toMatchObject({
      iteration: null,
      values: { F1: 's2' },
    });
  });

  it('filtre façon GitHub : clés connues, négation, guillemets, mots du titre', () => {
    expect(parseFilter('label:bug -assignee:zoe status:"In progress" mot')).toEqual([
      { key: 'label', values: ['bug'], negate: false },
      { key: 'assignee', values: ['zoe'], negate: true },
      { key: 'status', values: ['in progress'], negate: false },
      { key: null, values: ['mot'], negate: false },
    ]);
    const ids = (filter: string) => filterItems(board, filter).map((i) => i.id);
    expect(ids('label:bug')).toEqual(['I1']);
    expect(ids('-assignee:zoe is:open')).toEqual(['I1', 'I3']);
    expect(ids('status:"in progress"')).toEqual(['I2', 'I3']);
    expect(ids('status:todo,"in progress"')).toEqual(['I1', 'I2', 'I3']);
    expect(ids('no:status')).toEqual(['I4']);
    expect(ids('is:pr sprint:"sprint 1"')).toEqual(['I2']);
    expect(ids('inconnu:x I4')).toEqual(['I4']);
    expect(ids('')).toHaveLength(4);
  });

  it('projets fusionnés sans doublon, ouverts d’abord ; teintes connues', () => {
    expect(
      mergeProjects([project('A', true), project('B')], [project('B'), project('C')]).map(
        (p) => p.id,
      ),
    ).toEqual(['B', 'C', 'A']);
    expect(hueOf('purple')).toBe('purple');
    expect(hueOf('turquoise')).toBe('gray');
    expect(hueOf(null)).toBe('gray');
  });
});
