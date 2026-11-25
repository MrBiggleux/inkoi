import { afterEach, describe, expect, it } from 'vitest';
import { readProject } from '@/features/project/model';
import type { DatabaseContent } from '@/features/database/model';
import { backend } from '@/lib/backend';
import { useLanguageStore } from '@/store/language';
import type { TemplatePage } from './builders';
import { TEMPLATES } from './catalog';
import { createTree } from './instantiate';

afterEach(() => useLanguageStore.setState({ language: 'fr' }));

const build = () => TEMPLATES.find((t) => t.id === 'logiciel')!.build() as TemplatePage;

describe('modèle « Projet logiciel » (C2.4)', () => {
  it.each(['fr', 'en', 'sr'] as const)('projet, idées, roadmap, tâches, notes (%s)', (lang) => {
    useLanguageStore.setState({ language: lang });
    const project = build();
    expect(project.kind).toBe('project');
    expect(readProject(project.content).milestones).toHaveLength(3);
    expect(project.children?.map((c) => [c.kind, c.projectRole])).toEqual([
      ['diagram', 'idea'],
      ['database', 'roadmap'],
      ['database', 'tasks'],
      ['document', 'document'],
    ]);
    // Carte mentale : un sujet central et quatre branches.
    expect((project.children![0].content as { mode: string }).mode).toBe('mindmap');
    // Roadmap : chaque étape après la première dépend d'une autre, la vue suit la relation.
    const roadmap = project.children![1].content as DatabaseContent;
    const dependsOn = roadmap.properties.find((p) => p.type === 'relation')!;
    const linked = roadmap.rows.map((r) => (r.cells[dependsOn.id] as string[]).length);
    expect(linked[0]).toBe(0);
    expect(linked.slice(1).every((n) => n > 0)).toBe(true);
    expect(roadmap.views[0]).toMatchObject({ type: 'timeline', dependency: dependsOn.id });
    // Tâches : un kanban par étape.
    const tasks = project.children![2].content as DatabaseContent;
    expect(tasks.views[0].type).toBe('board');
    expect(tasks.rows).toHaveLength(8);
  });

  it('les sous-pages sont rattachées au projet avec leur rôle', async () => {
    const id = await createTree(build(), null);
    const links = readProject((await backend.getPage(id)).content).links;
    expect(links.map((l) => l.role)).toEqual(['idea', 'roadmap', 'tasks', 'document']);
    const pages = await backend.listPages();
    for (const link of links) expect(pages.find((p) => p.id === link.pageId)?.parentId).toBe(id);
  });
});
