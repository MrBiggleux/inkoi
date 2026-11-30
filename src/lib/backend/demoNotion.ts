import type { NotionItem } from '../notion';
import type { PageKind } from '../types';

/*
 * Espace Notion simulé du moteur de démonstration (connecteur `notion`) : quatre pages et une
 * base fictives, avec le même résultat qu'un import par l'API (identifiants Notion repris,
 * sous-pages et base incorporées). N'importe que des types (scripts/check-bundle.mjs).
 */

const id = (digit: string) =>
  `${digit.repeat(8)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(12)}`;

export const NOTION_IDS = {
  roadmap: id('a'),
  sprint: id('b'),
  bugs: id('c'),
  bugsSource: id('d'),
  welcome: id('e'),
};

const item = (
  idValue: string,
  object: NotionItem['object'],
  title: string,
  icon: string | null,
  parentId: string | null,
  pageId = idValue,
): NotionItem => ({
  id: idValue,
  object,
  pageId,
  databaseId: object === 'data_source' ? pageId : null,
  title,
  icon,
  parentId,
  url: `https://www.notion.so/${idValue.replaceAll('-', '')}`,
  lastEdited: '2026-10-29T16:20:00.000Z',
});

export const DEMO_NOTION_ITEMS: NotionItem[] = [
  item(NOTION_IDS.roadmap, 'page', 'Feuille de route', '🗺️', null),
  item(NOTION_IDS.sprint, 'page', 'Sprint 12', '🏃', NOTION_IDS.roadmap),
  item(
    NOTION_IDS.bugsSource,
    'data_source',
    'Anomalies',
    '🐞',
    NOTION_IDS.roadmap,
    NOTION_IDS.bugs,
  ),
  item(NOTION_IDS.welcome, 'page', 'Guide d’accueil', '👋', null),
];

export interface DemoNotionPage {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  kind: PageKind;
  content: unknown;
}

const text = (value: string, marks?: object[]) => ({
  type: 'text',
  text: value,
  ...(marks && { marks }),
});
const p = (...content: object[]) => ({ type: 'paragraph', content });
const h = (level: number, value: string) => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
const task = (value: string, checked: boolean) => ({
  type: 'taskItem',
  attrs: { checked },
  content: [p(text(value))],
});

/** Pages d'un élément et de ses descendants, dans l'ordre de lecture. */
export function demoNotionPages(rootId: string): DemoNotionPage[] {
  const pages: Record<string, () => DemoNotionPage[]> = {
    [NOTION_IDS.roadmap]: () => [
      {
        id: NOTION_IDS.roadmap,
        parentId: null,
        title: 'Feuille de route',
        icon: '🗺️',
        kind: 'document',
        content: {
          type: 'doc',
          content: [
            h(1, 'Trimestre en cours'),
            p(
              text('Trois objectifs, revus chaque lundi en '),
              text('réunion d’équipe', [{ type: 'bold' }]),
              text('.'),
            ),
            {
              type: 'taskList',
              content: [task('Publier la bêta', true), task('Ouvrir l’import Notion', false)],
            },
            {
              type: 'callout',
              attrs: { emoji: '📌', color: 'blue' },
              content: [p(text('Données fictives (démo).'))],
            },
            { type: 'pageLink', attrs: { pageId: NOTION_IDS.sprint, title: 'Sprint 12' } },
            {
              type: 'databaseView',
              attrs: { pageId: NOTION_IDS.bugs, viewId: null, prefer: null },
            },
          ],
        },
      },
      ...demoNotionPages(NOTION_IDS.sprint),
      ...demoNotionPages(NOTION_IDS.bugsSource),
    ],
    [NOTION_IDS.sprint]: () => [
      {
        id: NOTION_IDS.sprint,
        parentId: NOTION_IDS.roadmap,
        title: 'Sprint 12',
        icon: '🏃',
        kind: 'document',
        content: {
          type: 'doc',
          content: [
            h(2, 'Objectif'),
            p(text('Stabiliser l’export PDF avant la bêta. Retour à la '), {
              type: 'pageMention',
              attrs: { pageId: NOTION_IDS.roadmap, title: 'Feuille de route' },
            }),
            // Un lien vers une ligne de base mène à la ligne (lot R1.5), comme par l'API.
            p(text('Anomalie à suivre : '), {
              type: 'pageMention',
              attrs: { pageId: NOTION_IDS.bugs, rowId: 'r0', title: 'Export PDF tronqué' },
            }),
            {
              type: 'bulletList',
              content: [{ type: 'listItem', content: [p(text('Démo vendredi'))] }],
            },
          ],
        },
      },
    ],
    [NOTION_IDS.bugsSource]: () => {
      const [title, status, done] = ['p1', 'p2', 'p3'];
      const [open, fixed] = ['o1', 'o2'];
      return [
        {
          id: NOTION_IDS.bugs,
          parentId: NOTION_IDS.roadmap,
          title: 'Anomalies',
          icon: '🐞',
          kind: 'database',
          content: {
            properties: [
              { id: title, name: 'Nom', type: 'title' },
              {
                id: status,
                name: 'Statut',
                type: 'select',
                options: [
                  { id: open, name: 'Ouvert', color: 'red' },
                  { id: fixed, name: 'Corrigé', color: 'green', done: true },
                ],
              },
              { id: done, name: 'Vérifié', type: 'checkbox' },
            ],
            rows: [
              ['Export PDF tronqué', open, false],
              ['Raccourci Ctrl+K inactif', fixed, true],
            ].map(([name, option, checked], index) => ({
              id: `r${index}`,
              cells: { [title]: name, [status]: option, [done]: checked },
              createdAt: '2026-10-20T08:00:00.000Z',
              updatedAt: '2026-10-29T08:00:00.000Z',
              // Icône et corps de la ligne gardés à l'import (lot R1.5), comme par l'API.
              ...(index === 0 && {
                icon: '📄',
                content: {
                  type: 'doc',
                  content: [p(text('Les tableaux larges sont coupés à droite de la page.'))],
                },
              }),
            })),
            views: [
              { id: 'v1', name: 'Tableau', type: 'table' },
              { id: 'v2', name: 'Kanban', type: 'board', groupBy: status },
            ],
            activeViewId: 'v1',
          },
        },
      ];
    },
    [NOTION_IDS.welcome]: () => [
      {
        id: NOTION_IDS.welcome,
        parentId: null,
        title: 'Guide d’accueil',
        icon: '👋',
        kind: 'document',
        content: {
          type: 'doc',
          content: [
            h(1, 'Bienvenue'),
            p(text('Page fictive importée depuis l’espace Notion simulé.')),
          ],
        },
      },
    ],
  };
  return pages[rootId]?.() ?? [];
}
