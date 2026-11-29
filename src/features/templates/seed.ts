import { createDecoration } from '@/features/decor/model';
import {
  architectureSample,
  launchMindmap,
  leaveRequestFlow,
  retroBoard,
} from '@/features/diagram/samples';
import { inspirationSample } from '@/features/portfolio/samples';
import { demoDashboard, linkDemoDashboard } from '@/features/dashboard/samples';
import { attachedImagesSample } from '@/features/editor/samples';
import type { DatabaseContent } from '@/features/database/model';
import { demoProject, linkDemoProject } from '@/features/project/samples';
import { t } from '@/i18n';
import { localizeFormula } from '@/lib/formula';
import { uid } from '@/lib/id';
import { useLanguageStore } from '@/store/language';
import { b, calc, doc, h, p, todos, type TemplatePage, indexed } from './builders';
import { BOOK_ROLE_KEY } from '@/lib/book';
import { tasksTemplate, TEMPLATES } from './catalog';
import { createTree } from './instantiate';
import { shortcutText } from '@/lib/shortcuts';
import { isoDate } from '@/lib/time';

/**
 * Démo : « Contacts » gagne une vue Tableau regroupée par statut, avec le total de la première
 * vue au pied. Le modèle « CRM » reste tel quel, et aucun profil existant ne change.
 */
function withGroupedTable(page: TemplatePage): TemplatePage {
  const content = page.content as DatabaseContent;
  const status = content.properties.find((p) => p.type === 'select');
  if (!status) return page;
  return {
    ...page,
    content: {
      ...content,
      views: [
        ...content.views,
        {
          id: uid(),
          name: t('samples.demo.byStatus'),
          type: 'table',
          groupBy: status.id,
          aggregates: content.views[0]?.aggregates,
        },
      ],
    },
  };
}

/**
 * Pages de la démo (`npm run dev`, ADR 0002) : journal fictif, base, réunion, carnet et un suivi de
 * projet avec les blocs Jira et Confluence, branchés sur le site simulé « Acme (démo) » de `backend/demo.ts`.
 * Les textes sont écrits dans la langue de l'interface au moment de la création.
 */
function demoExamples(): TemplatePage {
  const jiraDemo = { siteId: 'demo' };
  const tracking: TemplatePage = {
    kind: 'document',
    title: t('samples.demo.tracking.title'),
    icon: '🎯',
    // Titre posé sur la couverture (#220) : la démo montre l'option.
    cover: { type: 'gradient', value: 'nebuleuse', title: true },
    content: doc(
      p(
        t('samples.demo.tracking.introBefore'),
        b('Acme'),
        // Note de bas de page (L1.1) : la démo montre l'appel et la liste sous le document.
        {
          type: 'footnote',
          attrs: { content: [{ type: 'text', text: t('samples.demo.tracking.footnote') }] },
        },
        t('samples.demo.tracking.introAfter'),
      ),
      h(2, t('samples.demo.tracking.issue')),
      { type: 'jiraIssue', attrs: { reference: 'ACME-102', ...jiraDemo } },
      h(2, t('samples.demo.tracking.mine')),
      { type: 'jiraList', attrs: { source: { kind: 'mine' }, ...jiraDemo } },
      h(2, t('samples.demo.tracking.board')),
      {
        type: 'jiraBoard',
        attrs: { boardId: 1, boardName: t('samples.demo.tracking.boardName'), ...jiraDemo },
      },
      h(2, t('samples.demo.tracking.docs')),
      p(t('samples.demo.tracking.confluenceHint')),
      {
        type: 'confluencePage',
        attrs: {
          reference: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/102',
          ...jiraDemo,
        },
      },
      { type: 'confluenceList', attrs: { kind: 'favourites', ...jiraDemo } },
    ),
  };
  const flow: TemplatePage = {
    kind: 'diagram',
    title: t('samples.demo.flow'),
    icon: '🗺️',
    content: leaveRequestFlow(),
  };
  const inspirations: TemplatePage = {
    kind: 'portfolio',
    title: t('samples.demo.inspirations'),
    icon: '🖼️',
    content: inspirationSample(),
  };
  const architecture: TemplatePage = {
    kind: 'diagram',
    title: t('samples.demo.architecture'),
    icon: '🌐',
    content: architectureSample(),
  };
  const mindmap: TemplatePage = {
    kind: 'diagram',
    title: t('samples.demo.mindmap'),
    icon: '🧠',
    content: launchMindmap(),
  };
  const whiteboard: TemplatePage = {
    kind: 'diagram',
    title: t('samples.demo.board'),
    icon: '🖍️',
    content: retroBoard(),
  };
  // Livre d'exemple (L1.2) : parties à rôle et chapitres (rôle par défaut).
  const part = (role: string, title: string, ...children: TemplatePage[]): TemplatePage => ({
    kind: 'document',
    title,
    content: doc(),
    ...(role !== 'chapter' && { appearance: { [BOOK_ROLE_KEY]: role } }),
    ...(children.length && { children }),
  });
  // Quelques termes marqués pour l'index du livre (L1.7).
  const terms = t('samples.demo.book.indexTerms').split(',');
  const chapter = (title: string, text: string) => ({
    ...part('chapter', title),
    content: doc(indexed(text, terms)),
  });
  const book: TemplatePage = {
    kind: 'book',
    title: t('samples.demo.book.title'),
    icon: '📕',
    content: { author: t('samples.demo.book.author'), format: { preset: 'a5' } },
    children: [
      part('cover', t('samples.demo.book.cover')),
      part('titlePage', t('samples.demo.book.titlePage')),
      part(
        'part',
        t('samples.demo.book.part'),
        chapter(t('samples.demo.book.chapter1'), t('samples.demo.book.text1')),
        chapter(t('samples.demo.book.chapter2'), t('samples.demo.book.text2')),
      ),
      part('index', t('samples.demo.book.index')),
    ],
  };
  // Étiquettes de la démo, dans l'ordre des pages ci-dessous : de quoi remplir le panneau.
  const tag = (k: 'work' | 'project' | 'ideas' | 'personal' | 'meetings') =>
    t(`samples.demo.tags.${k}`);
  const demoTags: (string[] | undefined)[] = [
    [tag('work'), tag('project')],
    [tag('personal')],
    [tag('work')],
    [tag('work'), tag('project')],
    [tag('ideas')],
    [tag('project')],
    undefined,
    [tag('work')],
    [tag('work'), tag('meetings')],
    [tag('ideas')],
    [tag('personal')],
  ];
  return {
    kind: 'folder',
    title: t('samples.demo.folder'),
    icon: '🧪',
    children: [
      tracking,
      book,
      flow,
      mindmap,
      whiteboard,
      architecture,
      inspirations,
      ...['planning', 'journal', 'crm', 'reunion', 'cornell', 'recettes'].map((id) => {
        const page = TEMPLATES.find((t) => t.id === id)!.build();
        return id === 'crm' ? withGroupedTable(page) : page;
      }),
    ]
      .map((page, i) => ({ ...page, tags: demoTags[i] }))
      // Projet (C2.1) : ses pages rattachées sont posées après la création (`linkDemoProject`).
      .concat({ ...demoProject(), tags: [tag('work'), tag('project')] })
      // Tableau de bord (C6.1) : ses widgets visent la base « Contacts » (`linkDemoDashboard`).
      .concat({ ...demoDashboard(), tags: [tag('work')] }),
  };
}

/**
 * Premier lancement : une page d'accueil, une liste de tâches et quelques exemples ; en démo,
 * un dossier d'exemples en plus.
 */
export async function seedWorkspace({ demo = false }: { demo?: boolean } = {}): Promise<void> {
  const welcome: TemplatePage = {
    kind: 'document',
    title: t('samples.welcome.title'),
    icon: '👋',
    cover: { type: 'gradient', value: 'aurore' },
    description: t('samples.welcome.description'),
    content: doc(
      p(t('samples.welcome.intro'), b(t('samples.welcome.introBold'))),
      h(2, t('samples.welcome.start')),
      todos(
        [t('samples.welcome.steps.slash'), true],
        t('samples.welcome.steps.select'),
        t('samples.welcome.steps.tasks'),
        t('samples.welcome.steps.notebook'),
        t('samples.welcome.steps.templates'),
        t('samples.welcome.steps.palette', { keys: shortcutText('palette', t) }),
      ),
      h(2, t('samples.welcome.calcTitle')),
      p(t('samples.welcome.inlineCalc')),
      p(t('samples.welcome.calcBlocks')),
      calc(
        localizeFormula(
          'SOMME(120; 45.5; 18) * 1.2',
          useLanguageStore.getState().language !== 'fr',
        ),
      ),
    ),
  };
  const examples: TemplatePage = {
    kind: 'folder',
    title: t('samples.examples'),
    icon: '🗂️',
    children: ['budget', 'projet', 'croquis'].map((id) =>
      TEMPLATES.find((t) => t.id === id)!.build(),
    ),
  };
  if (demo) {
    // Démo : des tâches avec leurs détails (échéance, rappel, répétition, priorité, indicateur).
    const day = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return isoDate(d);
    };
    const details: Record<number, Record<string, unknown>> = {
      2: { due: day(0), time: '14:00', reminder: '15', priority: 'high' },
      3: { due: day(1), repeat: 'weekly', flagged: true },
      4: { due: day(-1), priority: 'medium' },
    };
    const [, , list] = (welcome.content as { content: { content: { attrs: object }[] }[] }).content;
    list.content.forEach((item, index) => {
      if (details[index])
        item.attrs = { ...item.attrs, id: `demo-task-${index}`, ...details[index] };
    });
    // Démo : une washi tape et un tampon sur la page d'accueil (#91).
    welcome.content = {
      ...(welcome.content as object),
      attrs: {
        decorations: [
          {
            ...createDecoration('washi', 'stripes', 'accent', { x: 900, y: 10 }, 'demo-washi'),
            rotate: 32,
          },
          createDecoration('stamp', 'favorite', 'error', { x: 860, y: 250 }, 'demo-stamp'),
        ],
      },
    };
  }
  const roots = [welcome, tasksTemplate.build(), examples];
  if (demo) {
    // Page d'essai des images en pièces jointes (ADR 0020), à la suite des exemples : ses
    // illustrations sont enregistrées dans le moteur avant la page qui les cite.
    const folder = demoExamples();
    roots.push({
      ...folder,
      children: [...(folder.children ?? []), await attachedImagesSample()],
    });
  }
  for (const page of roots) await createTree(page, null);
  if (demo) {
    await linkDemoProject();
    await linkDemoDashboard();
  }
}
