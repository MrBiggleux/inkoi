import { describe, expect, it } from 'vitest';
import type { PageSummary } from '@/lib/types';
import {
  addMilestone,
  attachPage,
  detachPage,
  emptyProject,
  isLate,
  milestonesByDate,
  moveMilestone,
  nextMilestone,
  progress,
  projectPageIds,
  projectPages,
  readProject,
  removeMilestone,
  setRole,
  updateMilestone,
} from './model';

const page = (id: string, kind: string, parentId: string | null, position = 0): PageSummary =>
  ({
    id,
    kind,
    parentId,
    position,
    title: id,
    icon: null,
    spaceId: 'personal',
    updatedAt: '',
  }) as PageSummary;

describe('lecture du contenu', () => {
  it('page neuve et contenu abîmé : un projet vide, valeurs par défaut', () => {
    expect(readProject(null)).toEqual(emptyProject());
    expect(readProject([])).toEqual(emptyProject());
    const read = readProject({
      status: 'inconnu',
      description: 3,
      start: '1er mars',
      target: '2026-12-31',
      milestones: [{ id: 'm1', title: 'Bêta', date: 'hier', done: 'oui' }, { title: 'sans id' }],
      links: [
        { pageId: 'a', role: 'diagram' },
        { pageId: 'a', role: 'idea' },
        { pageId: 'b', role: 'inconnu' },
        { role: 'idea' },
      ],
      futur: { garde: true },
    });
    expect(read).toMatchObject({
      status: 'active',
      description: '',
      start: null,
      target: '2026-12-31',
      milestones: [{ id: 'm1', title: 'Bêta', date: null, done: false }],
      links: [
        { pageId: 'a', role: 'diagram' },
        { pageId: 'b', role: 'other' },
      ],
      futur: { garde: true },
    });
  });
});

describe('jalons', () => {
  it('ajouter, modifier, ordonner, retirer ; avancement et prochain jalon', () => {
    let p = emptyProject();
    let a: string, b: string, c: string;
    [p, a] = addMilestone(p, 'Maquettes', '2026-12-10');
    [p, b] = addMilestone(p, 'Idées');
    [p, c] = addMilestone(p, 'Cahier des charges', '2026-12-01');
    expect(milestonesByDate(p).map((m) => m.id)).toEqual([c, a, b]);
    expect(nextMilestone(p)?.id).toBe(c);
    p = updateMilestone(p, c, { done: true });
    expect(nextMilestone(p)?.id).toBe(a);
    expect(progress(p)).toEqual({ done: 1, total: 3 });
    expect(isLate(p.milestones[0], '2026-12-11')).toBe(true);
    expect(isLate(p.milestones[2], '2026-12-11')).toBe(false);
    p = moveMilestone(p, b, -1);
    expect(p.milestones.map((m) => m.id)).toEqual([b, a, c]);
    expect(moveMilestone(p, b, -1)).toBe(p);
    p = removeMilestone(p, a);
    expect(p.milestones.map((m) => m.id)).toEqual([b, c]);
  });
});

describe('pages du projet', () => {
  const pages = [
    page('projet', 'project', null),
    page('dossier', 'folder', 'projet', 3),
    page('carte', 'diagram', 'projet', 1),
    page('note', 'document', 'dossier', 0),
    page('base', 'database', 'projet', 2),
    page('ailleurs', 'document', null),
    page('esquisse', 'notebook', null),
  ];

  it('pages rattachées par rôle, puis sous-pages par type, sans doublon', () => {
    let p = emptyProject();
    p = attachPage(p, 'ailleurs', 'document');
    p = attachPage(p, 'base', 'roadmap');
    p = attachPage(p, 'disparue', 'idea');
    p = attachPage(p, 'esquisse', 'idea');
    const groups = projectPages('projet', p, pages);
    const ids = (role: string) => groups.get(role as never)!.map((x) => `${x.page.id}:${x.source}`);
    expect(ids('document')).toEqual(['ailleurs:link', 'note:child']);
    expect(ids('roadmap')).toEqual(['base:link']);
    expect(ids('diagram')).toEqual(['carte:child']);
    expect(ids('idea')).toEqual(['esquisse:link']);
    expect(ids('tasks')).toEqual([]);
    // Le dossier est traversé, pas listé ; la page disparue est passée.
    expect([...projectPageIds(groups)].sort()).toEqual([
      'ailleurs',
      'base',
      'carte',
      'esquisse',
      'note',
    ]);
  });

  it('rattacher deux fois change le rôle ; détacher', () => {
    let p = attachPage(emptyProject(), 'a', 'idea');
    p = attachPage(p, 'a', 'diagram');
    expect(p.links).toEqual([{ pageId: 'a', role: 'diagram' }]);
    p = setRole(p, 'a', 'tasks');
    expect(p.links[0].role).toBe('tasks');
    expect(detachPage(p, 'a').links).toEqual([]);
  });
});
