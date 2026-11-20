import type { OneNoteNode } from '../onenote';

/*
 * Carnets OneNote simulés (#299) pour le moteur de démonstration : un compte connecté, un
 * carnet avec un groupe de sections, et des pages avec sous-pages, tâches et encre.
 */

export const DEMO_ONENOTE_NODES: OneNoteNode[] = [
  { id: 'nb-travail', kind: 'notebook', title: 'Travail (démo)', parentId: null },
  { id: 'sg-projets', kind: 'sectionGroup', title: 'Projets', parentId: 'nb-travail' },
  { id: 's-atlas', kind: 'section', title: 'Atlas', parentId: 'sg-projets' },
  { id: 's-reunions', kind: 'section', title: 'Réunions', parentId: 'nb-travail' },
  { id: 'nb-perso', kind: 'notebook', title: 'Personnel (démo)', parentId: null },
  { id: 's-voyages', kind: 'section', title: 'Voyages', parentId: 'nb-perso' },
];

const text = (value: string) => ({ type: 'text', text: value });
const p = (value: string) => ({ type: 'paragraph', content: [text(value)] });
const task = (value: string, checked = false) => ({
  type: 'taskItem',
  attrs: { checked },
  content: [p(value)],
});

export interface DemoOneNotePage {
  id: string;
  title: string;
  level: number;
  content: unknown;
}

/** Pages d'une section, dans l'ordre de OneNote (`level` : sous-page). */
export const DEMO_ONENOTE_PAGES: Record<string, DemoOneNotePage[]> = {
  's-atlas': [
    {
      id: 'pg-lancement',
      title: 'Réunion de lancement',
      level: 0,
      content: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [text('Ordre du jour')] },
          p('Lancement du projet Atlas avec toute l’équipe.'),
          {
            type: 'taskList',
            content: [task('Envoyer le compte rendu'), task('Réserver la salle', true)],
          },
          {
            type: 'drawing',
            attrs: {
              height: 160,
              strokes: [
                {
                  id: 'onenote-0',
                  tool: 'pen',
                  color: 'currentColor',
                  size: 2,
                  points: [
                    { x: 30, y: 120, p: 0.5 },
                    { x: 120, y: 40, p: 0.7 },
                    { x: 210, y: 120, p: 0.5 },
                  ],
                },
              ],
            },
          },
        ],
      },
    },
    {
      id: 'pg-details',
      title: 'Détails techniques',
      level: 1,
      content: { type: 'doc', content: [p('Architecture en trois couches.')] },
    },
    {
      id: 'pg-budget',
      title: 'Budget',
      level: 0,
      content: { type: 'doc', content: [p('Budget prévisionnel à valider.')] },
    },
  ],
  's-reunions': [
    {
      id: 'pg-hebdo',
      title: 'Point hebdomadaire',
      level: 0,
      content: { type: 'doc', content: [p('Tour de table et priorités de la semaine.')] },
    },
  ],
  's-voyages': [
    {
      id: 'pg-lisbonne',
      title: 'Lisbonne',
      level: 0,
      content: {
        type: 'doc',
        content: [
          { type: 'taskList', content: [task('Réserver l’hôtel'), task('Billets de train')] },
        ],
      },
    },
  ],
};

/** Identifiant de page Inkoi d'un élément OneNote simulé (stable d'un import à l'autre). */
export const demoOneNoteId = (id: string) => `onenote-${id}`;
