import { createDecoration } from '@/features/decor/model';
import {
  architectureSample,
  launchMindmap,
  leaveRequestFlow,
  retroInk,
} from '@/features/diagram/samples';
import { artworkSvg, ink, inspirationSample } from '@/features/portfolio/samples';
import { demoDashboard, linkDemoDashboard } from '@/features/dashboard/samples';
import {
  attachedImagesSample,
  attachmentsSample,
  linkLayoutsSample,
} from '@/features/editor/samples';
import type { DatabaseContent, Row } from '@/features/database/model';
import { VIEW_KEYS } from '@/features/database/ops';
import { COVER_COLORS } from '@/features/theme/contentColors';
import { backend } from '@/lib/backend';
import { demoProject, linkDemoProject } from '@/features/project/samples';
import {
  boardReportSample,
  linkDemoBoardViews,
  whiteboardSample,
} from '@/features/whiteboard/samples';
import { boardTemplateContent } from '@/features/whiteboard/templates';
import { sizedNotebookSample } from '@/features/ink/samples';
import { t } from '@/i18n';
import { localizeFormula } from '@/lib/formula';
import { uid } from '@/lib/id';
import { useLanguageStore } from '@/store/language';
import { b, calc, database, doc, h, p, todos, type TemplatePage, indexed } from './builders';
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
 * Démo : « Carnet de notes », une base dont les lignes s'ouvrent comme des pages (ADR 0021).
 * Plusieurs lignes ont une icône et une couverture (dégradé, couleur ; l'image et l'icône en image
 * sont des pièces jointes, posées par `attachDemoNotebook`), une ligne n'a ni l'une ni l'autre, et
 * chaque sorte de vue y est, pour voir l'icône devant le titre partout. Aucun modèle ne change.
 */
function demoNotebook(): TemplatePage {
  const n = <K extends string>(group: 'props' | 'tags' | 'rows' | 'summaries', key: K) =>
    t(`samples.demo.notes.${group}.${key}` as Parameters<typeof t>[0]);
  const P = {
    name: n('props', 'name'),
    tag: n('props', 'tag'),
    date: n('props', 'date'),
    end: n('props', 'end'),
    summary: n('props', 'summary'),
    related: n('props', 'related'),
  };
  const day = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return isoDate(d);
  };
  const note = (
    key: 'reading' | 'travel' | 'garden' | 'shopping' | 'club' | 'plain',
    tag: 'reading' | 'travel' | 'home',
    from: number,
    related?: 'reading' | 'travel' | 'garden',
  ) => ({
    [P.name]: n('rows', key),
    [P.tag]: n('tags', tag),
    [P.date]: day(from),
    [P.end]: day(from + 3),
    [P.summary]: n('summaries', key),
    ...(related && { [P.related]: [n('rows', related)] }),
  });
  const content = database(
    [
      { name: P.name, type: 'title' },
      {
        name: P.tag,
        type: 'select',
        options: [
          `${n('tags', 'reading')}:purple`,
          `${n('tags', 'travel')}:blue`,
          `${n('tags', 'home')}:green`,
        ],
      },
      { name: P.date, type: 'date' },
      { name: P.end, type: 'date' },
      { name: P.summary, type: 'text' },
      { name: P.related, type: 'relation' },
    ],
    [
      note('reading', 'reading', -2, 'travel'),
      note('travel', 'travel', 1),
      note('garden', 'home', 3, 'reading'),
      note('shopping', 'home', 0, 'garden'),
      note('club', 'travel', 5),
      note('plain', 'home', 7),
    ],
    [
      { name: t(VIEW_KEYS.table), type: 'table' },
      { name: t(VIEW_KEYS.gallery), type: 'gallery' },
      { name: t(VIEW_KEYS.list), type: 'list' },
      { name: t('samples.demo.notes.byTag'), type: 'board', by: P.tag },
      { name: t(VIEW_KEYS.blog), type: 'blog' },
      { name: t(VIEW_KEYS.calendar), type: 'calendar', by: P.date },
      { name: t(VIEW_KEYS.timeline), type: 'timeline', by: P.date, end: P.end },
    ],
  );
  // Kanban : la couverture des lignes sur les cartes (elle n'y est pas affichée par défaut).
  for (const view of content.views) if (view.type === 'board') view.card = { image: 'auto' };
  const body = doc(p(t('samples.demo.notes.body')));
  const looks: Partial<Row>[] = [
    { icon: '📚', coverLook: { type: 'gradient', value: 'aurore' }, content: body },
    { icon: '🧭', coverLook: { type: 'color', value: COVER_COLORS[2], height: 'small' } },
    { icon: '🌱', content: body },
    { icon: '🛒' },
    { coverLook: { type: 'gradient', value: 'menthe' } },
    {},
  ];
  content.rows = content.rows.map((row, i) => ({ ...row, ...looks[i] }));
  return { kind: 'database', title: t('samples.demo.notes.title'), icon: '🗒️', content };
}

/**
 * Démo : l'image de couverture du « Plan du potager » et l'icône en image du « Compte rendu du
 * club photo », enregistrées en pièces jointes comme le fait la fiche (ADR 0020 et 0021) : une
 * illustration dessinée pour Inkoi, sans ressource extérieure. Le club photo a aussi une image
 * dans son contenu, légendée, à mettre en couverture (« Mettre en couverture ») ; la couverture
 * du potager se déplace, elle, dans son contenu.
 */
async function attachDemoNotebook(): Promise<void> {
  const summary = (await backend.listPages()).find(
    (page) => page.kind === 'database' && page.title === t('samples.demo.notes.title'),
  );
  if (!summary) return;
  const content = (await backend.getPage(summary.id)).content as DatabaseContent;
  const save = (name: string, svg: string) =>
    backend.saveAttachment(new Blob([svg], { type: 'image/svg+xml' }), name);
  const cover = await save('potager.svg', artworkSvg(ink('green'), ink('yellow'), 960, 420, 'sun'));
  const icon = await save(
    'club-photo.svg',
    artworkSvg(ink('blue'), ink('purple'), 128, 128, 'grid'),
  );
  const photo = await save('quais.svg', artworkSvg(ink('orange'), ink('blue'), 960, 540, 'waves'));
  const titleId = content.properties.find((property) => property.type === 'title')?.id ?? '';
  const titled = (key: 'garden' | 'club') => (row: Row) =>
    row.cells[titleId] === t(`samples.demo.notes.rows.${key}`);
  const rows = content.rows.map((row) =>
    titled('garden')(row)
      ? { ...row, cover, coverLook: { y: 60 } }
      : titled('club')(row)
        ? {
            ...row,
            icon,
            content: doc(p(t('samples.demo.notes.summaries.club')), {
              type: 'image',
              attrs: { attachment: photo, caption: t('samples.demo.notes.photoCaption') },
            }),
          }
        : row,
  );
  await backend.updatePage(summary.id, { content: { ...content, rows } });
}

/**
 * Démo de la vue « Pièces jointes » (M2.2) : une illustration retirée de la page d'essai des
 * images après une version (citée par cette version seulement), et une autre que rien ne cite
 * (orpheline). Les autres pièces jointes de la démo sont citées par leur page ou leur ligne.
 */
async function attachDemoLeftovers(): Promise<void> {
  const summary = (await backend.listPages()).find(
    (page) => page.kind === 'document' && page.title === t('samples.demo.images.title'),
  );
  const save = (name: string, svg: string) =>
    backend.saveAttachment(new Blob([svg], { type: 'image/svg+xml' }), name);
  await save('affiche.svg', artworkSvg(ink('pink'), ink('orange'), 600, 840, 'grid'));
  // Une orpheline déjà mise de côté (M2.3) : la vue montre le filtre et l'action « Remettre ».
  const sketch = await save(
    'esquisse.svg',
    artworkSvg(ink('blue'), ink('pink'), 600, 600, 'waves'),
  );
  await backend.setAttachmentsAside([sketch]);
  if (!summary) return;
  const page = await backend.getPage(summary.id);
  const content = page.content as { type: string; content: unknown[] };
  const plan = await save(
    'ancien-plan.svg',
    artworkSvg(ink('green'), ink('blue'), 800, 500, 'waves'),
  );
  const block = {
    type: 'attachment',
    attrs: { id: plan, name: 'ancien-plan.svg', mime: 'image/svg+xml', size: 0 },
  };
  await backend.updatePage(summary.id, {
    content: { ...content, content: [...content.content, block] },
  });
  await backend.createVersion(summary.id);
  await backend.updatePage(summary.id, { content });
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
  // Rétrospective : une page Tableau blanc, celle du modèle « Rétrospective » du catalogue (ADR
  // 0023 § 8, lot W1.8), une seule description pour les deux (`whiteboard/templates.ts`). La
  // démonstration y ajoute trois traits d'encre, par-dessus : un modèle fourni par l'application
  // n'en porte pas. `retroBoard`, le diagramme d'où elle vient, reste pour les essais de la
  // conversion (lot W1.6) ; plus aucun diagramme en mode `board` n'est créé.
  const retro = boardTemplateContent('retrospective');
  const whiteboard: TemplatePage = {
    kind: 'whiteboard',
    title: t('samples.demo.board'),
    icon: '🖍️',
    content: {
      ...retro,
      items: [...retro.items, ...retroInk().map((stroke) => ({ ...stroke, type: 'stroke' }))],
    },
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
      demoNotebook(),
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
    // Pages d'essai des images en pièces jointes (ADR 0020), des dispositions des liens et des pièces
    // jointes, à la suite des exemples : les illustrations et les fichiers sont enregistrés dans le
    // moteur avant la page qui les cite.
    const folder = demoExamples();
    roots.push({
      ...folder,
      children: [
        ...(folder.children ?? []),
        await attachedImagesSample(),
        linkLayoutsSample(),
        await attachmentsSample(),
        // Tableau blanc d'exemple (ADR 0023) : en démo seulement, comme tout ce dossier. Il montre
        // ce que la rétrospective convertie n'a pas : connecteurs, forme de la bibliothèque,
        // objets rangés dans d'autres régions du plan.
        whiteboardSample(),
        // Document qui cite deux tableaux par des blocs « Tableau blanc » (lot W1.7) ; ses blocs
        // sont posés après la création (`linkDemoBoardViews`).
        boardReportSample(),
        // Carnet dont une page porte sa taille (ADR 0022, lot 2) : en démo seulement. L'application
        // n'en pose une qu'à l'import d'un PDF (lot 4), jamais au premier lancement.
        sizedNotebookSample(),
      ],
    });
  }
  for (const page of roots) await createTree(page, null);
  if (demo) {
    await linkDemoProject();
    await linkDemoDashboard();
    await linkDemoBoardViews();
    await attachDemoNotebook();
    await attachDemoLeftovers();
  }
}
