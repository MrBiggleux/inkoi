import { architectureSample, leaveRequestFlow } from '@/features/diagram/samples';
import { inspirationSample } from '@/features/portfolio/samples';
import { b, calc, doc, h, p, todos, type TemplatePage } from './builders';
import { tasksTemplate, TEMPLATES } from './catalog';
import { createTree } from './instantiate';

/**
 * Pages de la démo (`npm run dev`, ADR 0002) : journal fictif, base, réunion, carnet et un suivi de
 * projet avec les blocs Jira et Confluence, branchés sur le site simulé « Acme (démo) » de `backend/demo.ts`.
 */
function demoExamples(): TemplatePage {
  const jiraDemo = { siteId: 'demo' };
  const tracking: TemplatePage = {
    kind: 'document',
    title: 'Suivi du projet Acme',
    icon: '🎯',
    // Titre posé sur la couverture (#220) : la démo montre l'option.
    cover: { type: 'gradient', value: 'nebuleuse', title: true },
    content: doc(
      p(
        'Tickets du site de démonstration ',
        b('Acme'),
        ' : tapez « / » puis « Jira » pour en ajouter.',
      ),
      h(2, 'Ticket suivi'),
      { type: 'jiraIssue', attrs: { reference: 'ACME-102', ...jiraDemo } },
      h(2, 'Mes tickets'),
      { type: 'jiraList', attrs: { source: { kind: 'mine' }, ...jiraDemo } },
      h(2, 'Tableau du projet'),
      { type: 'jiraBoard', attrs: { boardId: 1, boardName: 'Tableau ACME', ...jiraDemo } },
      h(2, 'Documentation Confluence'),
      p('Collez l’adresse d’une page Confluence pour en afficher la carte.'),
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
    title: 'Processus de congés',
    icon: '🗺️',
    content: leaveRequestFlow(),
  };
  const inspirations: TemplatePage = {
    kind: 'portfolio',
    title: 'Inspirations',
    icon: '🖼️',
    content: inspirationSample(),
  };
  const architecture: TemplatePage = {
    kind: 'diagram',
    title: 'Architecture applicative',
    icon: '🌐',
    content: architectureSample(),
  };
  return {
    kind: 'folder',
    title: 'Démo',
    icon: '🧪',
    children: [
      tracking,
      flow,
      architecture,
      inspirations,
      ...['planning', 'journal', 'crm', 'reunion', 'cornell'].map((id) =>
        TEMPLATES.find((t) => t.id === id)!.build(),
      ),
    ],
  };
}

/**
 * Premier lancement : une page d'accueil, une liste de tâches et quelques exemples ; en démo,
 * un dossier d'exemples en plus.
 */
export async function seedWorkspace({ demo = false }: { demo?: boolean } = {}): Promise<void> {
  const welcome: TemplatePage = {
    kind: 'document',
    title: 'Bienvenue dans Notylus',
    icon: '👋',
    cover: { type: 'gradient', value: 'aurore' },
    content: doc(
      p('Vos notes restent sur votre appareil. ', b('Aucun compte, aucun abonnement.')),
      h(2, 'Pour commencer'),
      todos(
        ['Tapez « / » pour insérer un bloc : titre, liste, citation, code, calcul…', true],
        "Sélectionnez du texte pour le mettre en forme ou demander à l'IA",
        'Ouvrez « Tâches » : kanban, calendrier et rappels',
        'Créez un carnet manuscrit et choisissez son papier (partition, Cornell, millimétré…)',
        'Parcourez les modèles avec le bouton « Nouveau »',
        'Ouvrez la palette de commandes avec Ctrl/⌘ + K',
      ),
      h(2, 'Calculs dans le texte'),
      p(
        "Tapez une opération suivie de « = » et d'une espace, le résultat s'ajoute : 1250 * 12 = 15000",
      ),
      p(
        'Les blocs de calcul (« / » puis Calcul) se mettent à jour à mesure que vous tapez ; le bouton ? liste les fonctions :',
      ),
      calc('SOMME(120; 45,5; 18) * 1.2'.replace('45,5', '45.5')),
    ),
  };
  const examples: TemplatePage = {
    kind: 'folder',
    title: 'Exemples',
    icon: '🗂️',
    children: ['budget', 'projet', 'croquis'].map((id) =>
      TEMPLATES.find((t) => t.id === id)!.build(),
    ),
  };
  const roots = [welcome, tasksTemplate.build(), examples, ...(demo ? [demoExamples()] : [])];
  for (const page of roots) await createTree(page, null);
}
