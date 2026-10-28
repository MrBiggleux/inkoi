import { b, calc, doc, h, p, todos, type TemplatePage } from './builders';
import { tasksTemplate, TEMPLATES } from './catalog';
import { createTree } from './instantiate';

/** Premier lancement : une page d'accueil, une liste de tâches et quelques exemples. */
export async function seedWorkspace(): Promise<void> {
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
  for (const page of [welcome, tasksTemplate.build(), examples]) await createTree(page, null);
}
