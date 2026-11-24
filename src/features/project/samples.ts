import { datedTodos, doc, h, p, type TemplatePage } from '@/features/templates/builders';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { isoDate } from '@/lib/time';
import { attachPage, readProject, type LinkRole } from './model';

/** Date relative au jour de création de la démo. */
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return isoDate(d);
};

/**
 * Projet de la démo (C2.1) : « Refonte du site », avec ses jalons (un atteint, un en retard) et
 * un cahier des charges rangé dessous, aux tâches datées. Les pages d'exemple déjà créées sont
 * rattachées ensuite par `linkDemoProject`.
 */
export function demoProject(): TemplatePage {
  return {
    kind: 'project',
    title: t('samples.demo.project.title'),
    icon: '🚀',
    content: {
      status: 'active',
      description: t('samples.demo.project.description'),
      start: day(-21),
      target: day(40),
      milestones: [
        {
          id: 'demo-m1',
          title: t('samples.demo.project.milestones.brief'),
          date: day(-14),
          done: true,
        },
        {
          id: 'demo-m2',
          title: t('samples.demo.project.milestones.mockups'),
          date: day(-2),
          done: false,
        },
        {
          id: 'demo-m3',
          title: t('samples.demo.project.milestones.beta'),
          date: day(18),
          done: false,
        },
        {
          id: 'demo-m4',
          title: t('samples.demo.project.milestones.launch'),
          date: day(40),
          done: false,
        },
      ],
      links: [],
    },
    children: [
      {
        kind: 'document',
        title: t('samples.demo.project.spec'),
        icon: '📝',
        content: doc(
          p(t('samples.demo.project.specIntro')),
          h(2, t('samples.demo.project.specTasks')),
          datedTodos(
            [t('samples.demo.project.tasks.review'), day(-1), true],
            [t('samples.demo.project.tasks.copy'), day(3)],
            [t('samples.demo.project.tasks.form'), day(9)],
          ),
        ),
      },
    ],
  };
}

/** Rattache au projet de la démo des pages d'exemple, retrouvées par leur titre. */
export async function linkDemoProject(): Promise<void> {
  const pages = await backend.listPages();
  const project = pages.find(
    (p) => p.kind === 'project' && p.title === t('samples.demo.project.title'),
  );
  if (!project) return;
  const wanted: [string, LinkRole][] = [
    [t('samples.demo.mindmap'), 'idea'],
    [t('samples.planning.title'), 'roadmap'],
    [t('samples.demo.board'), 'idea'],
    [t('samples.demo.architecture'), 'diagram'],
  ];
  let content = readProject((await backend.getPage(project.id)).content);
  for (const [title, role] of wanted) {
    const page = pages.find((p) => p.title === title && p.id !== project.id);
    if (page) content = attachPage(content, page.id, role);
  }
  await backend.updatePage(project.id, { content });
}
