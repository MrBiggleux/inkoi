// Backlog de Notylus (bientôt Inkoi) : étiquettes, jalons, épiques et issues (ADR 0014).
// Source unique lue par scripts/github/bootstrap.mjs ; vue d'ensemble lisible : docs/ROADMAP.md.
// Les deux se tiennent à jour ensemble : une issue ajoutée ici l'est aussi dans la roadmap.
//
// Références entre issues : clés (`F2.1`) dans `dependances`, et `{{F2.1}}` dans les textes,
// remplacées par les numéros. `numero` : issue déjà créée (retrouvée par son numéro, même si son
// titre a changé) ; sans numéro, l'issue est cherchée par son titre puis créée.

export const PROJET = 'Notylus — Roadmap';

/** Adresse des documents cités dans les issues. */
export const DOC = 'https://github.com/MrBiggleux/notylus/blob/main/docs';

export const etiquettes = [
  { nom: 'type: epic', couleur: '3e4b9e', description: 'Épique : regroupe des sous-issues' },
  { nom: 'type: feature', couleur: '7c5cff', description: 'Nouvelle fonctionnalité' },
  { nom: 'type: fix', couleur: 'd73a4a', description: 'Correction' },
  {
    nom: 'type: refactor',
    couleur: 'c5def5',
    description: 'Restructuration sans changement visible',
  },
  { nom: 'type: perf', couleur: 'f9d0c4', description: 'Performance' },
  { nom: 'type: docs', couleur: '0075ca', description: 'Documentation' },
  { nom: 'type: chore', couleur: 'cfd3d7', description: 'Outillage, CI, dépendances' },
  { nom: 'type: security', couleur: 'b60205', description: 'Sécurité' },
  { nom: 'type: spike', couleur: 'fef2c0', description: 'Prototype ou étude mesurée' },
  { nom: 'area: core', couleur: 'f97316', description: 'Cœur Rust : modèle, SQLite, commandes' },
  { nom: 'area: foundations', couleur: '5319e7', description: 'Fondations communes du Bestiaire' },
  { nom: 'area: editor', couleur: '1d76db', description: 'Éditeur de documents' },
  { nom: 'area: ink', couleur: 'd93f0b', description: 'Encre, stylet et carnets' },
  { nom: 'area: ui', couleur: 'fbca04', description: 'Interface, coque et apparence' },
  { nom: 'area: i18n', couleur: '84cc16', description: 'Langues (fr, en, sr) et notes de version' },
  { nom: 'area: a11y', couleur: '22c55e', description: 'Accessibilité' },
  { nom: 'area: ai', couleur: '8a63d2', description: 'Intelligence artificielle' },
  {
    nom: 'area: diagrams',
    couleur: '0e8a16',
    description: 'Diagrammes, cartes mentales, tableau blanc',
  },
  { nom: 'area: projects', couleur: '006b75', description: 'Projets, roadmap, chronologie' },
  { nom: 'area: github', couleur: '24292f', description: 'Connecteur GitHub (issues, Projects)' },
  { nom: 'area: connectors', couleur: '0e8a16', description: 'Connecteurs et MCP' },
  { nom: 'area: dashboards', couleur: '0052cc', description: 'Tableaux de bord' },
  { nom: 'area: journal', couleur: 'e99695', description: 'Journal intime et bullet journal' },
  {
    nom: 'area: storage',
    couleur: '1d76db',
    description: 'Stockage, recherche et synchronisation',
  },
  { nom: 'area: mobile', couleur: 'c2e0c6', description: 'iPad, Android' },
  { nom: 'area: ci', couleur: 'bfdadc', description: 'Build, CI, publication' },
  { nom: 'phase: 1', couleur: 'b60205', description: 'Phase 1 : fondations' },
  { nom: 'phase: 2', couleur: 'd93f0b', description: 'Phase 2 : refonte visuelle' },
  { nom: 'phase: 3', couleur: 'fbca04', description: 'Phase 3 : cœur' },
  { nom: 'phase: 4', couleur: '0e8a16', description: 'Phase 4 : carnets et journal' },
  { nom: 'phase: 5', couleur: '1d76db', description: 'Phase 5 : diagrammes' },
  { nom: 'phase: 6', couleur: '5319e7', description: 'Phase 6 : projets et GitHub' },
  { nom: 'phase: 7', couleur: '8a63d2', description: 'Phase 7 : tableaux de bord' },
  { nom: 'phase: plus-tard', couleur: 'ededed', description: 'Hors phases, plus tard' },
  { nom: 'priority: high', couleur: 'b60205', description: '' },
  { nom: 'priority: medium', couleur: 'd93f0b', description: '' },
  { nom: 'priority: low', couleur: 'c2e0c6', description: '' },
  {
    nom: 'cross-repo',
    couleur: 'bfd4f2',
    description: 'Demande un changement dans un autre dépôt',
  },
  { nom: 'ci:macos', couleur: '000000', description: 'Lance aussi la CI macOS sur cette PR' },
  {
    nom: 'backlog: garder ouverte',
    couleur: 'ededed',
    description: "Écarte l'issue des « probablement traitées » de scripts/github/sync.mjs",
  },
];

export const jalons = [
  {
    titre: 'Phase 1 — Fondations',
    description:
      'v0.2 : sécurité, outillage, contrat moteur et démo, i18n, thèmes et accessibilité, trousseau et IA, renommage Inkoi, mises à jour, aide, site du Bestiaire.',
  },
  {
    titre: 'Phase 2 — Refonte visuelle',
    description:
      'v0.3 : socle minimal du cœur, coque à panneaux, bibliothèque, dossiers, accueil, apparence par objet.',
  },
  {
    titre: 'Phase 3 — Cœur',
    description:
      "v0.4 : modèle typé, relations, tâches, recherche FTS5, synchronisation Yjs, IA d'écriture.",
  },
  {
    titre: 'Phase 4 — Carnets et journal',
    description:
      'v0.5 : carnets façon GoodNotes, prototype iPad, journal intime, bullet journal, autres usages.',
  },
  {
    titre: 'Phase 5 — Diagrammes',
    description:
      "v0.6 : cartes mentales, flux, tableau blanc, bloc diagramme, génération par l'IA.",
  },
  {
    titre: 'Phase 6 — Projets et GitHub',
    description: 'v0.7 : page Projet, chronologie, connecteur GitHub, outils IA et MCP.',
  },
  {
    titre: 'Phase 7 — Tableaux de bord',
    description: "v0.8 : widgets sur les bases et GitHub, proposés par l'IA.",
  },
  { titre: 'Plus tard', description: 'Issues gardées ouvertes hors des phases planifiées.' },
];

/** Jalon de chaque phase ; 0 : « Plus tard ». */
export const JALON_DE_PHASE = {
  1: 'Phase 1 — Fondations',
  2: 'Phase 2 — Refonte visuelle',
  3: 'Phase 3 — Cœur',
  4: 'Phase 4 — Carnets et journal',
  5: 'Phase 5 — Diagrammes',
  6: 'Phase 6 — Projets et GitHub',
  7: 'Phase 7 — Tableaux de bord',
  0: 'Plus tard',
};

/**
 * Épiques : `cle`, `titre`, `phase`, `domaines` (étiquettes `area: …`), `priorite`, `adr`,
 * `objectif`, `criteres`, `dependances`.
 */
export const epiques = [
  {
    cle: 'F0',
    numero: 26,
    titre: 'Correctifs de sécurité immédiats',
    phase: 1,
    domaines: ['core'],
    priorite: 'high',
    adr: [],
    objectif:
      "Fermer les failles relevées par l'audit avant toute autre chose : écriture de fichiers à un chemin arbitraire, lecture des secrets depuis l'interface et requêtes vers le réseau local (AUDIT §3, S1, S2, S4).",
    criteres: [
      "Plus aucune commande n'écrit à un chemin non choisi par l'utilisateur",
      "Aucun secret n'est lisible depuis l'interface",
      'Les aperçus de liens et le webhook refusent les adresses locales et privées',
    ],
    dependances: [],
  },
  {
    cle: 'F1',
    numero: 27,
    titre: 'Outillage, CI et publication de la suite',
    phase: 1,
    domaines: ['ci'],
    priorite: 'high',
    adr: ['0011', '0014'],
    objectif:
      "Aligner l'outillage sur la suite du Bestiaire : npm, ESLint, Prettier, CI économe, release-please, publication locale signée, backlog en code.",
    criteres: [
      '`npm run format:check && npm run lint && npm run typecheck && npm test` passe',
      'La CI ignore les brouillons et ne lance que les jobs concernés',
      'Une version se publie par `npm run publication`, sans compilation sur Actions',
    ],
    dependances: ['F0'],
  },
  {
    cle: 'F2',
    numero: 28,
    titre: 'Contrat interface ↔ moteur et mode démo',
    phase: 1,
    domaines: ['foundations', 'core'],
    priorite: 'high',
    adr: ['0002', '0004'],
    objectif:
      "Un seul contrat typé entre l'interface et le cœur (`src/lib/backend`), un moteur démo pour `npm run dev`, et la fin de la double implémentation IndexedDB.",
    criteres: [
      'Aucun `invoke` hors de `backend/tauri.ts`',
      "`npm run dev` fonctionne sans Rust avec des données d'exemple",
      "Les données web v0.1 peuvent être exportées puis importées dans l'application",
    ],
    dependances: ['F1'],
  },
  {
    cle: 'F3',
    numero: 29,
    titre: 'Langues : français, anglais, serbe latin',
    phase: 1,
    domaines: ['i18n'],
    priorite: 'high',
    adr: ['0001'],
    objectif:
      "Reprendre le moteur i18n de Gitsune (français comme référence typée) et traduire toute l'interface.",
    criteres: [
      'Une clé manquante ne compile pas',
      "Toute l'interface est disponible en FR, EN et SR latin",
      'Les erreurs du moteur sont traduites (`describeError`)',
    ],
    dependances: ['F2'],
  },
  {
    cle: 'F4',
    numero: 30,
    titre: 'Thèmes du Bestiaire et accessibilité',
    phase: 1,
    domaines: ['a11y', 'ui'],
    priorite: 'high',
    adr: ['0010'],
    objectif:
      'Palettes du Bestiaire (`data-kind`, `data-palette`), contraste élevé qui suit le système, aucune couleur en dur, composants de la suite, clavier partout.',
    criteres: [
      'Tests WCAG verts sur toutes les palettes',
      'Aucune couleur en dur hors `themes.css` (test)',
      'Plus de `<select>` ni de `confirm()` natifs',
      'Thèmes personnalisés v0.1 migrés sans perte',
    ],
    dependances: ['F2'],
  },
  {
    cle: 'F5',
    numero: 31,
    titre: 'Trousseau et IA multi-fournisseurs',
    phase: 1,
    domaines: ['ai', 'foundations'],
    priorite: 'high',
    adr: ['0001'],
    objectif:
      'Secrets au trousseau du système et transport IA de la suite : Claude, OpenAI, Gemini, Copilot, modèle local, compatible OpenAI, en flux et annulable.',
    criteres: [
      "Aucune clé ni jeton en base ou dans l'interface",
      'Six fournisseurs configurables, réponses en flux, bouton Arrêter',
      'IA désactivée par défaut',
    ],
    dependances: ['F0', 'F2'],
  },
  {
    cle: 'F6',
    numero: 32,
    titre: 'Mises à jour, raccourcis, aide et notes de version',
    phase: 1,
    domaines: ['foundations', 'i18n'],
    priorite: 'medium',
    adr: ['0011'],
    objectif:
      'Mises à jour automatiques depuis le site du Bestiaire, raccourcis nommés, palette de commandes, centre de notifications, aide F1 et notes de version.',
    criteres: [
      "L'application se met à jour seule (SHA-256 et minisign vérifiés)",
      "F1 ouvre l'aide dans les trois langues",
      "Les notes de version s'affichent après une mise à jour",
    ],
    dependances: ['F1', 'F3', 'F7'],
  },
  {
    cle: 'F7',
    numero: 33,
    titre: 'Renommage en Inkoi et entrée sur le site du Bestiaire',
    phase: 1,
    domaines: ['ci'],
    priorite: 'medium',
    adr: ['0011', '0015'],
    objectif:
      "Renommer Notylus en Inkoi (ink + koi) avant la première mise à jour automatique, puis l'ajouter au site du Bestiaire.",
    criteres: [
      "Tout ce que l'on voit ou tape porte le nom Inkoi, les anciens noms restent reconnus",
      'Inkoi figure sur le site du Bestiaire dans les trois langues',
    ],
    dependances: ['F1'],
  },
  {
    cle: 'D0',
    numero: 34,
    titre: 'Socle minimal du cœur : migrations sûres, métadonnées, corbeille',
    phase: 2,
    domaines: ['core'],
    priorite: 'high',
    adr: ['0003'],
    objectif:
      'Rendre les migrations sûres (transaction et sauvegarde automatique) et ajouter les métadonnées dont la refonte visuelle a besoin.',
    criteres: [
      'Sauvegarde automatique avant chaque migration',
      'Migration testée sur une base v0.1 réelle',
      'Corbeille avec restauration',
    ],
    dependances: ['F4'],
  },
  {
    cle: 'D1',
    numero: 35,
    titre: 'Coque à panneaux ancrables et finitions',
    phase: 2,
    domaines: ['ui'],
    priorite: 'medium',
    adr: ['0013'],
    objectif:
      'Une coque allégée bâtie sur les panneaux ancrables de la suite, des transitions et des états vides soignés.',
    criteres: [
      'Panneaux déplaçables et disposition gardée',
      'Transitions et états vides illustrés, coupés par « réduire les animations »',
    ],
    dependances: ['F4'],
  },
  {
    cle: 'D2',
    numero: 36,
    titre: 'Bibliothèque de carnets et dossiers élégants',
    phase: 2,
    domaines: ['ui'],
    priorite: 'high',
    adr: [],
    objectif:
      'La bibliothèque façon étagère (couvertures, tranche, élastique, miniatures) et des dossiers personnalisables (DESIGN §2, piste Papeterie).',
    criteres: [
      'Carnets affichés avec leur couverture et la miniature de leur dernière page',
      'Dossiers avec couleur, icône, image, vue grille ou liste',
    ],
    dependances: ['D0', 'D1'],
  },
  {
    cle: 'D3',
    numero: 37,
    titre: 'Accueil personnel',
    phase: 2,
    domaines: ['ui'],
    priorite: 'medium',
    adr: [],
    objectif:
      "Un accueil en widgets choisis par l'utilisateur : récents, épinglés, page du jour, citation du jour, tâches du jour.",
    criteres: [
      "L'application s'ouvre sur l'accueil",
      'Widgets ajoutés, retirés et réorganisés au clavier et à la souris',
    ],
    dependances: ['D2'],
  },
  {
    cle: 'D4',
    numero: 38,
    titre: 'Personnalisation par objet',
    phase: 2,
    domaines: ['ui'],
    priorite: 'medium',
    adr: ['0010'],
    objectif:
      'Apparence par carnet, dossier ou page (police, papier, accent, largeur, fond), polices manuscrites, autocollants et washi tapes, packs de thèmes.',
    criteres: [
      'Apparence propre à un objet, effacée par le contraste élevé',
      'Autocollants recolorables par les jetons',
      'Packs importables et exportables',
    ],
    dependances: ['D0'],
  },
  {
    cle: 'B1',
    numero: 39,
    titre: 'Modèle de domaine typé et performances',
    phase: 3,
    domaines: ['core'],
    priorite: 'high',
    adr: ['0003', '0006', '0007'],
    objectif:
      'Un contenu de page typé et versionné, des types TypeScript générés, des commandes asynchrones, et des mesures de performance de référence.',
    criteres: [
      "`cargo run --release -p notylus-core --example perf` mesure les cibles de l'ADR 0007",
      'Un `kind` inconnu est conservé, jamais réécrit',
    ],
    dependances: ['D0'],
  },
  {
    cle: 'B2',
    numero: 40,
    titre: 'Relations, tâches et recherche plein texte',
    phase: 3,
    domaines: ['core', 'storage'],
    priorite: 'high',
    adr: ['0003'],
    objectif:
      'Relations, tâches et lignes des bases indexées en tables, recherche FTS5, dossiers intelligents.',
    criteres: [
      'Rétroliens < 5 ms et recherche < 50 ms sur 5 000 pages',
      'Rappels calculés côté Rust',
    ],
    dependances: ['B1'],
  },
  {
    cle: 'B3',
    numero: 14,
    titre: 'Synchronisation bloc par bloc (Yjs)',
    phase: 3,
    domaines: ['storage'],
    priorite: 'high',
    adr: ['0005'],
    objectif:
      'Fusion bloc par bloc des documents avec Yjs (`yrs` côté cœur), format du coffre v2 chiffré, migration sans perte.',
    criteres: [
      'Deux appareils modifient le même document sans copie en conflit',
      'Migration v1 vers v2 sans perte',
    ],
    dependances: ['B1'],
  },
  {
    cle: 'C4a',
    numero: 41,
    titre: "IA d'écriture",
    phase: 3,
    domaines: ['ai'],
    priorite: 'medium',
    adr: [],
    objectif:
      'Relecture, rédaction, reformulation, résumé, traduction et discussion avec la page en contexte.',
    criteres: [
      'Propositions de relecture acceptables une à une',
      'Seul le contenu choisi est envoyé',
    ],
    dependances: ['F5', 'B2'],
  },
  {
    cle: 'C5',
    numero: 42,
    titre: 'Carnets façon GoodNotes',
    phase: 4,
    domaines: ['ink', 'mobile'],
    priorite: 'high',
    adr: ['0009'],
    objectif:
      'Carnets de plusieurs pages, lasso, formes, PDF annotés, images et texte, sur tablettes Windows et iPad.',
    criteres: [
      'Carnet de 200 pages ouvert en moins de 400 ms',
      'Latence du trait sous 16 ms',
      'PDF importé, annoté et réexporté',
    ],
    dependances: ['D4', 'B3'],
  },
  {
    cle: 'D5',
    numero: 43,
    titre: 'Journal intime',
    phase: 4,
    domaines: ['journal'],
    priorite: 'high',
    adr: ['0012'],
    objectif:
      'Page du jour, calendrier, souvenirs, humeur et photos, et un journal verrouillable chiffré au repos.',
    criteres: [
      "Journal verrouillé : chiffré, hors index et jamais envoyé à l'IA",
      'Déverrouillage par phrase secrète puis biométrie',
    ],
    dependances: ['D4'],
  },
  {
    cle: 'D6',
    numero: 44,
    titre: 'Bullet journal',
    phase: 4,
    domaines: ['journal'],
    priorite: 'medium',
    adr: [],
    objectif:
      "Saisie rapide à puces et signes, migration des tâches, logs générés et reliés, suivis d'habitudes, au clavier et au stylet.",
    criteres: [
      'Les puces de tâches alimentent le panneau Tâches',
      'Index, future log, monthly et daily log reliés',
    ],
    dependances: ['B2', 'C5'],
  },
  {
    cle: 'D7',
    numero: 45,
    titre: 'Autres usages et refonte des modèles',
    phase: 4,
    domaines: ['ui'],
    priorite: 'medium',
    adr: [],
    objectif:
      "Revoir les 18 modèles avec l'exigence visuelle et ajouter lecture, voyage, recettes, réunion et Cornell.",
    criteres: ['Chaque usage a sa mise en page et ses outils, pas seulement un document'],
    dependances: ['D4'],
  },
  {
    cle: 'C1',
    numero: 46,
    titre: 'Diagrammes',
    phase: 5,
    domaines: ['diagrams'],
    priorite: 'high',
    adr: ['0008'],
    objectif:
      "Cartes mentales au clavier, organigrammes et flux, tableau blanc avec encre, page et bloc, générés par l'IA.",
    criteres: [
      'Un diagramme est une page et un bloc insérable',
      'Format versionné et documenté',
      'Exports SVG, PNG et PDF',
    ],
    dependances: ['C5'],
  },
  {
    cle: 'C2',
    numero: 47,
    titre: 'Projets, roadmap et relations entre bases',
    phase: 6,
    domaines: ['projects'],
    priorite: 'high',
    adr: [],
    objectif:
      'Page Projet, vue Chronologie (frise et Gantt), jalons, relations entre bases et modèle « Projet logiciel ».',
    criteres: [
      'Une roadmap en frise se construit depuis une base',
      'Le modèle « Projet logiciel » assemble idées, roadmap et tâches',
    ],
    dependances: ['B2'],
  },
  {
    cle: 'C3',
    numero: 48,
    titre: 'Connecteur GitHub',
    phase: 6,
    domaines: ['github'],
    priorite: 'high',
    adr: ['0001'],
    objectif:
      'Dépôts, pull requests, issues, statistiques et GitHub Projects v2 (Liste, Kanban) consultables hors ligne et modifiables, reliés aux éléments de roadmap, aux blocs et aux tableaux de bord.',
    criteres: [
      'Connecteur désactivé par défaut, jeton au trousseau',
      'Lecture hors ligne et file des modifications au retour du réseau',
      'Aucune requête par ligne',
    ],
    dependances: ['F5', 'B2'],
  },
  {
    cle: 'C4b',
    numero: 49,
    titre: 'Outils IA et MCP',
    phase: 6,
    domaines: ['ai', 'connectors'],
    priorite: 'medium',
    adr: [],
    objectif:
      "Les actions des connecteurs deviennent des outils de l'IA (avec confirmation), plus un client et un serveur MCP.",
    criteres: [
      'Toute écriture par un outil demande confirmation',
      'Serveurs MCP stdio et HTTP utilisables',
    ],
    dependances: ['C3'],
  },
  {
    cle: 'C6',
    numero: 50,
    titre: 'Tableaux de bord',
    phase: 7,
    domaines: ['dashboards'],
    priorite: 'medium',
    adr: ['0006'],
    objectif:
      "Widgets (indicateur, graphique, liste filtrée, frise) branchés sur les bases, GitHub et Jira, proposés par l'IA.",
    criteres: ['Tableau de bord de 6 widgets sur 20 000 lignes en moins de 200 ms'],
    dependances: ['C2', 'C3'],
  },
  {
    cle: 'C7',
    numero: 165,
    titre: 'Connecteur Jira étendu',
    phase: 1,
    domaines: ['connectors'],
    priorite: 'medium',
    adr: ['0006', '0007'],
    objectif:
      "Au-delà du bloc de ticket : listes d'un filtre enregistré, tableau d'un projet, tickets assignés avec notifications, mentions dans les tâches, rafraîchissement d'un ticket. Briques reprises par les widgets Jira des tableaux de bord.",
    criteres: [
      'Aucune requête par ticket : JQL par lots (`key in (…)`), pagination, cache',
      'Dernier résultat affiché hors ligne',
      'Interrogations périodiques espacées, suspendues hors ligne, réglables et désactivables',
    ],
    dependances: ['F2'],
  },
  {
    cle: 'C8',
    numero: 191,
    titre: 'Connecteur Confluence',
    phase: 1,
    domaines: ['connectors'],
    priorite: 'medium',
    adr: ['0006', '0007'],
    objectif:
      "Relier Notylus à Confluence (Cloud ou auto-hébergé), avec les mêmes comptes Atlassian que Jira : retrouver ses pages favorites (« Starred ») et suivies (« Watched »), suivre une page en particulier et être notifié quand quelqu'un la modifie.",
    criteres: [
      'Jetons uniquement dans le trousseau du système, comme Jira ({{F5.1}})',
      'Aucune requête par page : CQL par lots, pagination, cache',
      'Dernier résultat affiché hors ligne',
      'Interrogations périodiques espacées, suspendues hors ligne, réglables et désactivables',
    ],
    dependances: ['F2'],
  },
  {
    cle: 'C9',
    numero: 196,
    titre: 'Connecteur Google Agenda',
    phase: 1,
    domaines: ['connectors'],
    priorite: 'medium',
    adr: ['0006', '0007'],
    objectif:
      "Récupérer les évènements de Google Agenda et leurs rappels pour les intégrer à la vue calendrier et aux rappels de l'application, en lecture seule, avec un cache local consultable hors ligne.",
    criteres: [
      "Jetons OAuth uniquement dans le trousseau du système, jamais dans l'interface ({{F5.1}})",
      'Synchronisation incrémentale (`syncToken`), aucune requête par évènement',
      'Dernier état affiché hors ligne',
      'Interrogations périodiques espacées, suspendues hors ligne, réglables et désactivables',
    ],
    dependances: ['F2'],
  },
  {
    cle: 'C10',
    numero: 197,
    titre: 'Import depuis Notion',
    phase: 1,
    domaines: ['connectors'],
    priorite: 'medium',
    adr: ['0006'],
    objectif:
      "Faire venir dans Notylus (Inkoi) des documents et des dossiers de Notion, sans perte de structure : d'abord depuis l'export de Notion (fichier ZIP, sans compte ni réseau), puis par l'API de Notion avec un jeton d'intégration.",
    criteres: [
      "L'import n'écrase rien : dossier « Importé de Notion — date », comme l'archive « toutes mes données » ({{F2.3}})",
      'Arborescence, titres, icônes, blocs courants, bases (tableau) et pièces jointes repris ; ce qui ne se convertit pas est signalé dans un rapport, jamais perdu en silence',
      "Jeton d'intégration uniquement dans le trousseau du système",
    ],
    dependances: ['F2'],
  },
  {
    cle: 'L1',
    titre: 'Projets Livre',
    phase: 4,
    domaines: ['editor', 'core'],
    priorite: 'medium',
    adr: ['0016'],
    objectif:
      "Écrire un livre dans Inkoi et le publier : un projet Livre dont les parties (couverture, introduction, table des matières, chapitres, index…) sont des documents de l'arbre, des notes de bas de page, un compteur de mots avec objectifs, et l'assemblage en PDF mis en page et en EPUB.",
    criteres: [
      "Un livre se crée depuis un modèle, ses parties s'ajoutent et se réordonnent dans l'arbre, au clavier comme à la souris",
      "Export PDF : table des matières paginée, notes en bas de page, en-têtes et pieds, format, marges et polices choisis ; 300 pages en moins de 10 s, hors du fil de l'interface",
      'Export EPUB 3 validé par EPUBCheck',
      "Rien n'est perdu si l'on retire le rôle d'une partie ou si l'on ouvre le livre dans une version antérieure",
    ],
    dependances: ['D0', 'B2', 'B3'],
  },
  {
    cle: 'E1',
    titre: 'Espaces et arborescence',
    phase: 4,
    domaines: ['ui', 'core'],
    priorite: 'medium',
    adr: ['0017'],
    objectif:
      "Ranger ses pages dans plusieurs espaces (travail, perso, un livre…), chacun avec son arborescence, et mieux s'y retrouver : menu contextuel complet de l'arbre et bloc « Sommaire des pages » qui reflète une branche de l'arbre.",
    criteres: [
      "Le menu contextuel de l'arbre et le bloc « Sommaire des pages » se livrent sans attendre l'ADR 0017",
      "Les espaces ne s'implémentent qu'après l'acceptation de l'ADR 0017 ; une base existante se retrouve tout entière dans l'espace « Personnel », sans perte",
      "Liens, rétroliens et recherche « dans tous les espaces » continuent de marcher d'un espace à l'autre",
      'Liste des pages et recherche filtrées par un index : aucun parcours de toutes les pages',
    ],
    dependances: ['D0', 'D1', 'B2'],
  },
  {
    cle: 'V1',
    titre: 'Historique des versions',
    phase: 7,
    domaines: ['core', 'storage'],
    priorite: 'high',
    adr: ['0018'],
    objectif:
      "Revenir à une version antérieure de n'importe quelle page (documents, carnets, diagrammes, bases…) : versions automatiques et nommées, aperçu, comparaison et restauration sans perte, journal verrouillé respecté.",
    criteres: [
      "Conforme à l'ADR 0018 (accepté le 25 novembre 2026)",
      "Restaurer ne fait jamais disparaître l'état courant : une version d'avant restauration est toujours créée",
      'Une version d’une entrée scellée du journal reste scellée ; ni l’IA ni le serveur MCP ne voient les versions',
      'Créer une version ne se voit pas à la frappe (2 000 blocs, 20 000 lignes) ; place prise bornée par la conservation',
    ],
    dependances: ['B1', 'B2', 'B3', 'D5'],
  },
  {
    cle: 'I1',
    titre: 'Coque immersive',
    phase: 2,
    domaines: ['ui', 'a11y'],
    priorite: 'high',
    adr: ['0019'],
    objectif:
      "Une interface où l'on écrit sans voir un outil : la coque prend la teinte de la page ouverte, une seule barre en haut, aucune barre de mise en forme permanente, une galerie de styles de page et des palettes propres à Inkoi.",
    criteres: [
      "Conforme à l'ADR 0019 (accepté le 29 novembre 2026)",
      'Texte à 4,5:1 sur chaque teinte de coque (7:1 en contraste élevé), vérifié par les tests ; en contraste élevé ou en couleurs forcées, la coque garde la palette de l’application',
      'Les panneaux ancrables, le mode focus, le CSS libre et toutes les fonctions du README restent',
      'Captures à 1 280 px et à 390 px, en clair et en sombre, à chaque lot ; les comptes de `consistency.baseline.json` baissent',
    ],
    dependances: ['D1', 'D4', 'F4'],
  },
  {
    cle: 'Q1',
    titre: "Capture d'idées",
    phase: 4,
    domaines: ['ui', 'core'],
    priorite: 'medium',
    adr: [],
    objectif:
      "Jeter une idée dans Inkoi sans décider d'abord où elle va : un champ de capture sur l'accueil, la création depuis la palette, un résumé du jour, la capture d'une page web et l'ajout depuis un script.",
    criteres: [
      'Une idée s’écrit en trois gestes au plus depuis l’accueil ou la palette, au clavier seul',
      'Une capture crée ou complète une page, jamais ne la remplace ; un journal verrouillé n’est ni lu ni écrit',
      'Tout fonctionne hors ligne, sauf la capture d’une page web ; aucun service payant',
      'Textes dans les trois langues ; aucun parcours de toutes les pages',
    ],
    dependances: ['D3', 'B2', 'D5'],
  },
  {
    cle: 'M1',
    titre: 'Images des documents',
    phase: 3,
    domaines: ['core', 'editor', 'storage'],
    priorite: 'high',
    adr: ['0020'],
    objectif:
      "Sortir les images du contenu des pages : le bloc image cite une pièce jointe, l'éditeur et les importeurs n'incorporent plus rien, les exports savent la lire, et les pages déjà lourdes s'allègent sur demande.",
    criteres: [
      "Conforme à l'ADR 0020 (accepté le 29 novembre 2026)",
      'Aucune perte : une conversion se fait en transaction, après une version de la page ; aucune pièce jointe n’est supprimée',
      'Aucun export ne perd une image qu’il rendait ; légende, largeur et texte de remplacement gardés',
      'Enregistrer un document de 2 000 blocs et 50 images ne transmet plus les images',
    ],
    dependances: ['B1', 'B3'],
  },
  {
    cle: 'R1',
    titre: 'Lignes ouvertes comme des pages',
    phase: 3,
    domaines: ['ui', 'core', 'editor'],
    priorite: 'high',
    adr: ['0021'],
    objectif:
      "Donner à une ligne de base l'allure et l'adresse d'une page, sans changer son stockage : icône, couverture et en-tête de page dans la fiche, ouverture en pleine page ou dans un onglet, liens vers la ligne, tâches de son contenu.",
    criteres: [
      "Conforme à l'ADR 0021 (accepté le 29 novembre 2026)",
      'Aucune perte : une ligne existante se relit telle quelle, sans migration de `db_rows`',
      'Base de 20 000 lignes : ouverture du tableau et défilement inchangés (mesure avant / après)',
      'Une ligne se désigne partout par le couple base et ligne ; elle n’entre pas dans `pages`',
    ],
    dependances: ['B2', 'I1'],
  },
  {
    cle: 'M2',
    titre: 'Entretien de la base et des pièces jointes',
    phase: 3,
    domaines: ['core', 'storage', 'ui'],
    priorite: 'medium',
    adr: ['0020'],
    objectif:
      "Donner à l'utilisateur de quoi voir et reprendre la place que prennent ses données : la taille de la base et son compactage à la demande, une vue de toutes les pièces jointes avec les pages qui les citent, le nettoyage des pièces jointes que plus rien ne cite, et une option pour réduire les images d'un export.",
    criteres: [
      'Aucune perte : rien n’est supprimé sans une demande explicite et une confirmation ; une pièce jointe citée par une page, une ligne, une version ou la corbeille n’est jamais retirée',
      'Supprimer une pièce jointe demande un amendement accepté de l’ADR 0020, qui dit aujourd’hui qu’aucune n’est supprimée',
      'Les données enregistrées ne sont jamais altérées par un export : la réduction des images est une option, désactivée par défaut',
      'Aucun parcours de toutes les pages hors d’une action lancée par l’utilisateur ; travail lourd hors du fil de l’interface',
      'Textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    dependances: ['M1', 'V1'],
  },
  {
    cle: 'G1',
    numero: 557,
    titre: "Reprise d'une sauvegarde GoodNotes",
    phase: 4,
    domaines: ['ink', 'core'],
    priorite: 'medium',
    adr: ['0006', '0007', '0020'],
    objectif:
      'Reprendre dans Inkoi une sauvegarde complète de GoodNotes (le fichier ZIP de ses carnets), sans passer par un export PDF qui aplatit l’encre : dossiers, carnets, pages, fonds PDF, tracés, zones de texte et images. Puis combler ce qui manque aux carnets d’Inkoi pour que les planificateurs repris y restent utilisables : liens internes des PDF, pages à l’orientation du PDF, carnets de 2 000 pages.',
    criteres: [
      'L’import n’écrase rien : un dossier « Importé de GoodNotes — date », un bilan de ce qui a été repris et de ce qui ne l’a pas été, aucun doublon au réimport',
      'Un tracé repris reste un tracé modifiable (lasso, gomme, couleur), jamais une image du fond',
      'Le lecteur ne plante sur aucun fichier : format inconnu, version plus récente ou fichier tronqué donnent une erreur ou une ligne du bilan',
      'Aucun carnet de l’auteur dans le dépôt : les essais reposent sur des fichiers fabriqués, la validation sur sa sauvegarde reste locale',
      'Lecture et import hors du fil de l’interface ; cibles de performance mesurées avant et après (ADR 0007)',
    ],
    dependances: ['C5', 'M1'],
  },
  {
    cle: 'W1',
    numero: 617,
    titre: 'Tableau blanc infini',
    phase: 5,
    domaines: ['diagrams', 'ink', 'core'],
    priorite: 'medium',
    adr: ['0023', '0008', '0007'],
    objectif:
      'Donner à Inkoi un vrai tableau blanc, sur un plan sans bord : un type de page à part (« Tableau blanc »), d’abord support d’encre, avec post-its, textes, formes, cadres, images et connecteurs, des exports, un bloc insérable dans un document et des modèles. Le contenu est rangé par régions du plan dans le cœur et synchronisé région par région (ADR 0023). Le mode « tableau » des diagrammes reste lisible et modifiable, mais ne se crée plus.',
    criteres: [
      'Aucune perte : les diagrammes en mode tableau existants restent ouverts et modifiables, rien n’est converti d’office ; une version d’avant ne peut rien abîmer d’un tableau qu’elle ne sait pas lire',
      'Le cœur est la source de vérité du rangement, des positions et de l’intégrité ; un objet ou un champ inconnu est gardé tel quel',
      'Cibles de l’ADR 0023 § 6 mesurées sur le tableau de référence (2 000 objets et 20 000 tracés) : latence du trait sous 16 ms, 60 images par seconde au déplacement, ouverture sous 400 ms, enregistrement hors du fil de l’interface',
      'Coque immersive : pas de barre de plus au-dessus de la page ; aucune couleur en dur, contraste élevé respecté, tout au clavier, zones de toucher de 44 px',
      'Local d’abord : aucune ressource réseau pour ouvrir un tableau ; textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    dependances: ['C1', 'C5', 'G1'],
  },
];

/**
 * Sous-issues (une PR chacune) : `cle`, `epique`, `titre` (Conventional Commits, comme la PR),
 * `taille` (S, M, L), `dependances`, `contexte`, `aFaire`, `criteres` ; facultatifs : `priorite`
 * et `domaines` (sinon ceux de l'épique), `etiquettes` (en plus), `corps` (texte libre au lieu du
 * modèle).
 */
export const issues = [
  {
    cle: 'F0.1',
    numero: 51,
    epique: 'F0',
    titre: "fix(core): write_file n'écrit qu'au chemin choisi dans le dialogue natif",
    taille: 'S',
    dependances: [],
    contexte:
      "`src-tauri/src/commands.rs:144` écrit à n'importe quel chemin reçu dans l'en-tête `x-path` (AUDIT S1).",
    aFaire: [
      "Le dialogue d'enregistrement est ouvert côté Rust, qui garde le chemin choisi derrière un jeton à usage unique",
      '`write_file` reçoit le jeton, plus de chemin',
      'Adapter les exports (`src/features/export/`)',
    ],
    criteres: [
      'Un chemin arbitraire est refusé (test)',
      'Tous les exports fonctionnent comme avant',
    ],
    etiquettes: ['type: security'],
  },
  {
    cle: 'F0.2',
    numero: 52,
    epique: 'F0',
    titre: 'fix(core): lecture et écriture des réglages par liste de clés autorisées',
    taille: 'S',
    dependances: [],
    contexte:
      "`get_setting` / `set_setting` sont génériques : l'interface lit la clé d'IA et les jetons Jira, et peut activer un connecteur (AUDIT S2).",
    aFaire: [
      'Liste blanche des clés lisibles et modifiables',
      "Réglages de l'IA renvoyés sans la clé (`hasKey`)",
      '`connectors.enabled` et `sync.*` modifiables seulement par leurs commandes dédiées',
    ],
    criteres: [
      '`get_setting("ai.provider")` ne renvoie plus la clé (test)',
      "Réglages de l'IA et des connecteurs toujours utilisables",
    ],
    etiquettes: ['type: security'],
  },
  {
    cle: 'F0.3',
    numero: 53,
    epique: 'F0',
    titre: 'fix(links): refuser localhost et les adresses privées pour les aperçus et le webhook',
    taille: 'S',
    dependances: [],
    contexte:
      '`link_preview` et le webhook acceptent toute adresse http(s) : risque de SSRF (AUDIT S4).',
    aFaire: [
      'Résolution DNS puis refus des adresses de bouclage, privées et lien-local, y compris après redirection',
      "Délai d'expiration pour le webhook",
    ],
    criteres: [
      'Tests sur 127.0.0.1, 10.x, 192.168.x, ::1 et une redirection vers une adresse privée',
    ],
    priorite: 'medium',
    domaines: ['core', 'connectors'],
    etiquettes: ['type: security'],
  },
  {
    cle: 'F0.4',
    numero: 147,
    epique: 'F0',
    titre:
      "fix(sync): dossier du coffre choisi dans le dialogue natif, jamais fourni par l'interface",
    taille: 'S',
    dependances: ['F0.1'],
    domaines: ['core', 'storage'],
    etiquettes: ['type: security'],
    // Issue ouverte après la création du backlog : texte libre.
    corps: `**Épique :** {{F0}} · **Phase :** 1 · **Taille :** S · **Priorité :** haute
**Dépend de :** {{F0.1}} (même patron de jeton à usage unique)

## Contexte

Le dossier du coffre de synchronisation est choisi côté interface (\`syncApi.pickFolder\` dans \`src/lib/sync.ts\`, dialogue \`open\` du plugin), puis son chemin est passé tel quel à \`sync_inspect(folder)\` et \`sync_connect(request.vaultDir)\` (\`src-tauri/src/sync.rs\`). Le cœur lit alors ce dossier et y **écrit** (en-tête du coffre, dossiers d'appareils, pages chiffrées). Un script injecté dans la page pourrait donc faire écrire le coffre à n'importe quel emplacement, et lire l'existence ou l'en-tête d'un dossier arbitraire. C'est le même problème que {{F0.1}} (AUDIT S1), relevé pendant sa correction.

## À faire

- [ ] Commande \`choose_sync_folder\` : dialogue de choix de dossier ouvert côté Rust, chemin gardé derrière un jeton à usage unique (réutiliser \`save_targets\` de {{F0.1}} ou un équivalent pour les dossiers)
- [ ] \`sync_inspect\` et \`sync_connect\` reçoivent le jeton, plus de chemin
- [ ] Retirer la permission \`dialog:allow-open\` si plus rien ne l'utilise côté interface
- [ ] Mettre à jour \`src/features/sync/SyncSettings.tsx\` et \`src/lib/sync.ts\`

## Critères d'acceptation

- [ ] Un chemin arbitraire passé à \`sync_inspect\` ou \`sync_connect\` est refusé (test)
- [ ] Connexion à un coffre existant et création d'un nouveau coffre fonctionnent comme avant
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

[AUDIT.md](https://github.com/MrBiggleux/notylus/blob/main/docs/AUDIT.md) §3 · {{F0.1}}`,
  },
  {
    cle: 'F1.1',
    numero: 54,
    epique: 'F1',
    titre: 'build: passage à npm, ESLint et Prettier de la suite',
    taille: 'M',
    dependances: ['F0.1', 'F0.2'],
    contexte: 'Notylus utilise pnpm, sans ESLint ni Prettier (ADR 0011).',
    aFaire: [
      'Supprimer `pnpm-lock.yaml` et `packageManager`, générer `package-lock.json`',
      'Reprendre `eslint.config.js` et `.prettierrc.json` de Gitsune, plus `react-hooks/exhaustive-deps`',
      "Règles : pas de `<select>` natif, pas d'`invoke` hors du moteur (avertissement en attendant F2)",
      'PR de reformatage isolée, ajoutée à `.git-blame-ignore-revs`',
      'Mettre à jour README et CLAUDE.md',
    ],
    criteres: [
      '`npm run format:check && npm run lint && npm run typecheck && npm test` passe',
      '`npm run tauri dev` démarre sous Windows sans pnpm',
    ],
  },
  {
    cle: 'F1.2',
    numero: 55,
    epique: 'F1',
    titre: 'ci: CI filtrée par chemins, brouillons ignorés, macOS à la demande, titre de PR',
    taille: 'S',
    dependances: ['F1.1'],
    contexte: 'La CI actuelle lance tout à chaque PR, brouillons compris (AUDIT §4.25).',
    aFaire: [
      'Reprendre `ci.yml` (job `changes`), `ci-macos.yml` (étiquette `ci:macos`) et `pr-title.yml` de Gitsune',
      'Actions épinglées par SHA, délais maximaux par job',
    ],
    criteres: [
      'Une PR en brouillon ne lance aucun job',
      'Une PR qui ne touche que `docs/` ne lance rien',
    ],
  },
  {
    cle: 'F1.3',
    numero: 56,
    epique: 'F1',
    titre: 'build: release-please et CHANGELOG en français',
    taille: 'S',
    dependances: ['F1.2'],
    contexte: "La version vient aujourd'hui d'un tag poussé à la main (`scripts/set-version.mjs`).",
    aFaire: [
      'Reprendre `release-please-config.json` (sections en français, `extra-files` Cargo)',
      '`release.yml` réduit à release-please et au job `verifier`',
      'Supprimer `set-version.mjs`',
    ],
    criteres: ['Une PR `feat:` fusionnée ouvre ou met à jour la PR de release'],
  },
  {
    cle: 'F1.4',
    numero: 57,
    epique: 'F1',
    titre: 'build: publication locale commune à la suite et signature des mises à jour',
    taille: 'M',
    dependances: ['F1.3'],
    contexte:
      'La release compile macOS Intel, un APK et une archive web sur Actions, contre les règles de la suite.',
    aFaire: [
      'Copier `scripts/publication.mjs` et `scripts/lib/publication.mjs` (+ tests), champ `publication` de package.json',
      'Clé minisign (`tauri signer generate`), clé publique compilée, clé privée hors du dépôt',
      'Installateurs Windows, Linux, macOS Apple Silicon uniquement',
      'Ouvrir une issue `cross-repo` pour la liste des applications citée dans le script',
    ],
    criteres: [
      '`npm run publication` produit les installateurs signés et `historique.json`',
      'Plus aucune compilation de release sur Actions',
    ],
  },
  {
    cle: 'F1.5',
    numero: 58,
    epique: 'F1',
    titre: 'chore: backlog GitHub décrit en code et docs/GITHUB.md',
    taille: 'M',
    dependances: ['F1.1'],
    contexte: 'Le backlog a été créé depuis une session ; il doit vivre dans le dépôt (ADR 0014).',
    aFaire: [
      'Reprendre `scripts/github/bootstrap.mjs` de Kagiryu (textes en français) et écrire `backlog.mjs` à partir des issues existantes',
      'Remplacer `scripts/setup-github-project.sh` et supprimer `project.yml`',
      '`docs/GITHUB.md` : cycle de vie, tableau Projects (champs, vues), réglages du dépôt',
      "Modèles d'issues et de PR mis à jour (Domaine, Phase, vérifications npm)",
    ],
    criteres: [
      '`node scripts/github/bootstrap.mjs --dry-run` ne propose aucune création en double',
      "Le tableau Projects se crée depuis le poste de l'auteur",
    ],
  },
  {
    cle: 'F1.6',
    numero: 149,
    epique: 'F1',
    titre: 'refactor: respecter les règles React Compiler de react-hooks 7',
    taille: 'M',
    dependances: ['F1.1'],
    priorite: 'medium',
    domaines: ['ui'],
    // Issue ouverte après la création du backlog : texte libre.
    corps: `**Épique :** {{F1}} · **Phase :** 1 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** {{F1.1}}

## Contexte

La configuration ESLint de la suite (reprise de Gitsune par {{F1.1}}) active les règles « React Compiler » de \`eslint-plugin-react-hooks\` 7 en erreur. Le code existant de Notylus en enfreint 18. Pour ne pas mélanger remaniement et outillage, {{F1.1}} les a passées en **avertissement**. Les corriger demande de vrais changements de logique, chacun à vérifier dans l'application.

- \`set-state-in-effect\` : réinitialiser un état quand une prop change. Remplacer par une \`key\`, un état dérivé ou un calcul pendant le rendu.
- \`refs\` : lecture ou écriture d'une ref pendant le rendu (\`useDebouncedCallback\`, poignée de bloc, dessin).
- \`purity\` : \`Date.now()\` pendant le rendu.
- \`immutability\` : variable réaffectée après le rendu (graphique en anneau).
- \`preserve-manual-memoization\` : \`useMemo\` / \`useCallback\` dont les dépendances empêchent le compilateur.

## À faire

- [ ] \`src/app/PageView.tsx:43\` (set-state-in-effect)
- [ ] \`src/components/ColorPicker.tsx:47\` (set-state-in-effect)
- [ ] \`src/components/LinkCard.tsx:13\` (set-state-in-effect)
- [ ] \`src/components/LinkCard.tsx:22\` (set-state-in-effect)
- [ ] \`src/features/database/CalendarView.tsx:104\` (preserve-manual-memoization)
- [ ] \`src/features/database/CalendarView.tsx:115\` (preserve-manual-memoization)
- [ ] \`src/features/database/Cell.tsx:33\` (purity)
- [ ] \`src/features/editor/BlockHandle.tsx:88\` (refs)
- [ ] \`src/features/editor/JiraIssueBlock.tsx:154\` (set-state-in-effect)
- [ ] \`src/features/editor/JiraIssueBlock.tsx:53\` (set-state-in-effect)
- [ ] \`src/features/editor/LinkTools.tsx:91\` (set-state-in-effect)
- [ ] \`src/features/editor/drawing.tsx:128\` (refs)
- [ ] \`src/features/editor/floatingMenu.tsx:29\` (set-state-in-effect)
- [ ] \`src/features/spreadsheet/Chart.tsx:224\` (immutability)
- [ ] \`src/features/sync/SyncSettings.tsx:321\` (purity)
- [ ] \`src/lib/hooks.ts:26\` (refs)
- [ ] \`src/lib/hooks.ts:42\` (refs)
- [ ] \`src/lib/useLinkPreview.ts:15\` (set-state-in-effect)
- [ ] Rétablir ces règles en erreur dans \`eslint.config.js\`, comme dans Gitsune

## Critères d'acceptation

- [ ] \`npm run lint\` passe avec ces règles en erreur
- [ ] Aucune régression des fonctions du README (aperçus de liens, sélecteur de couleur, tickets Jira, calendrier, tableur, dessin)
- [ ] Une « astuce React » dans \`docs/REACT_NOTES.md\` sur l'état dérivé plutôt que \`setState\` dans un effet

## Références

[CLAUDE.md](https://github.com/MrBiggleux/notylus/blob/main/CLAUDE.md) · ADR 0011 · {{F1.1}}`,
  },
  {
    cle: 'F1.7',
    numero: 155,
    epique: 'F1',
    titre: 'chore(suite): signature locale dans scripts/publication.mjs des autres applications',
    taille: 'S',
    dependances: ['F1.4'],
    priorite: 'medium',
    etiquettes: ['cross-repo'],
    // Issue ouverte après la création du backlog : texte libre.
    corps: `**Épique :** {{F1}} · **Phase :** 1 · **Taille :** S
**Dépend de :** {{F1.4}}

## Contexte

\`scripts/publication.mjs\` est commun aux applications de la suite (« le corriger dans toutes »). Notylus l'a repris dans {{F1.4}} avec deux changements à reporter ailleurs.

1. **Liste des applications** : la doc du script cite Datanuki, Gitsune, Makeneko, Loginu, Snapitachi et Galerisu. Notylus (bientôt Inkoi, ADR 0015) s'y ajoute.
2. **Signature locale des installateurs.** Ailleurs, seule la CI signe (\`release.yml\`, étape « Signer les installateurs »). Une version publiée en local (\`PUBLICATION_LOCALE\`) sort donc **sans** \`.sig\`. Une application qui compile sa clé publique (Gitsune, \`GITSUNE_UPDATE_PUBKEY\`) ne peut alors plus vérifier la mise à jour.
   - Avec \`TAURI_SIGNING_PRIVATE_KEY_PATH\` ou \`TAURI_SIGNING_PRIVATE_KEY\` (+ \`_PASSWORD\`), chaque installateur copié est signé par \`tauri signer sign\`.
   - Le \`.sig\` est écrit à côté et joint à la release.
   - Le réglage \`publication.signature\` (\`true\`) refuse de compiler sans clé, sauf avec \`--sans-signature\`.
   - Fonctions testées : \`cleDeSignature\` et \`nomSignature\` dans \`scripts/lib/publication.mjs\`.

## À faire

- [ ] Gitsune, Makeneko, Datanuki, Loginu, Snapitachi, Galerisu : reprendre \`scripts/publication.mjs\` et \`scripts/lib/publication.mjs\` (+ tests) de Notylus.
- [ ] Chaque application qui vérifie ses mises à jour : \`"signature": true\` dans la section \`publication\` de \`package.json\`, et une doc de la clé (comme \`docs/SIGNATURE.md\`).
- [ ] Après le renommage ({{F7.1}}) : « Notylus » devient « Inkoi » dans la liste, partout.

## Critères d'acceptation

- [ ] \`npm run publication\` produit les \`.sig\` dans toutes les applications dont la clé est fournie.
- [ ] Le même script, octet pour octet, dans toutes les applications.`,
  },
  {
    cle: 'F1.8',
    numero: 213,
    epique: 'F1',
    titre: 'chore(github): synchronisation automatique du backlog et des issues',
    taille: 'M',
    dependances: [],
    priorite: 'medium',
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{F1}} · **Phase :** 1 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** aucune

## Contexte

\`scripts/github/backlog.mjs\` crée et met à jour les issues, mais rien ne vérifie dans l'autre sens que GitHub et le backlog restent d'accord. Avec plusieurs chantiers en parallèle, des tickets restent ouverts alors qu'ils sont traités (PR fusionnée sans \`Closes #n\`, épique dont toutes les sous-issues sont fermées), et des issues ouvertes en cours de route ne sont jamais reportées dans le backlog (#202).

## À faire

- [ ] \`scripts/github/sync.mjs\` (logique sans entrée-sortie dans \`scripts/lib/\`, testée), lançable en local avec \`--dry-run\`
- [ ] Fermer les épiques dont toutes les sous-issues sont fermées, avec un commentaire (seule fermeture automatique)
- [ ] Repérer sans les fermer les issues probablement traitées : PR fusionnée dont la branche porte le numéro, qui cite \`#n\` sans mot-clé de fermeture, ou \`Closes #n\` fusionnée ailleurs que sur \`main\` ; étiquette \`backlog: garder ouverte\` pour les écarter
- [ ] Repérer les écarts avec le backlog : issues absentes de \`backlog.mjs\`, entrées sans \`numero\` dont l'issue existe
- [ ] Une seule issue « Backlog : à vérifier », réécrite à chaque passage (fermée quand il n'y a rien à vérifier)
- [ ] PR « chore(backlog): synchronisation » qui ajoute les issues manquantes à \`backlog.mjs\` (texte libre \`corps\`) et à \`ROADMAP.md\`, et les numéros manquants ; rien n'est poussé sur \`main\`
- [ ] \`.github/workflows/backlog.yml\` : à chaque PR fusionnée sur \`main\`, chaque semaine et à la demande ; Linux seulement, jeton fourni par GitHub
- [ ] \`docs/GITHUB.md\` et \`CLAUDE.md\` à jour

## Critères d'acceptation

- [ ] Aucune issue ordinaire fermée automatiquement
- [ ] Relancer le script ne crée ni doublon de PR ni doublon d'issue de suivi
- [ ] Job de moins d'une minute, sans macOS ni Windows
- [ ] Vérifications locales vertes

## Références

[GITHUB.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/GITHUB.md) · [ADR 0014](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/)`,
  },
  {
    cle: 'F1.9',
    numero: 217,
    epique: 'F1',
    titre:
      'refactor(connectors): passer Jira, Confluence et Webhooks aux paquets partagés du Bestiaire',
    taille: 'M',
    dependances: [],
    domaines: ['connectors'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{F1}} · **Phase :** 1 · **Taille :** M · **Priorité :** haute
**Dépend de :** MrBiggleux/bestiaire#3, MrBiggleux/bestiaire#4, MrBiggleux/bestiaire#5

## Contexte

Passage à l'option (c) de l'ADR 0001 pour les connecteurs : ils sont extraits dans le dépôt \`bestiaire\` (\`crates/bestiaire-*\`, \`packages/*\`), consommés en sous-module \`vendor/bestiaire\`, et partagés avec Gitsune et Baku. Les connecteurs d'Inkoi servent de base ([inventaire](https://github.com/MrBiggleux/baku/blob/claude/friendly-franklin-487tim/docs/shared-packages.md)).

## À faire

- [ ] Préparer : sortir \`notion/\` et \`google_calendar/\` du crate des connecteurs (Notion dépend de \`notylus-core\`) ; remplacer les messages d'erreur en français par des codes ; supprimer l'emprunt du jeton codé en dur \`if id == "confluence"\` (\`src-tauri/src/commands.rs\`)
- [ ] Ajouter le sous-module \`vendor/bestiaire\` (+ \`BESTIAIRE_TOKEN\` dans la CI)
- [ ] Remplacer \`notylus-connectors\` (jira, confluence, webhook), \`bestiaire-secrets\` et \`notylus-net\` par les crates partagés ; \`src/lib/{jira,confluence}.ts\` par \`@bestiaire/connectors\`
- [ ] Mettre à jour le tableau des provenances (\`docs/ARCHITECTURE.md\`)

## Critères d'acceptation

- [ ] Aucune régression des connecteurs (tests et essai sur Jira Cloud / Confluence Cloud)
- [ ] Critères communs (\`CLAUDE.md\`) ; vérifications locales vertes`,
  },
  {
    cle: 'F2.1',
    numero: 59,
    epique: 'F2',
    titre: 'refactor: contrat src/lib/backend unique et erreurs structurées',
    taille: 'L',
    dependances: ['F1.1'],
    contexte:
      'Les appels `invoke` sont dispersés et les erreurs sont des chaînes en français (ADR 0004).',
    aFaire: [
      '`src/lib/backend/index.ts` (interface `Backend`) et `tauri.ts`, en remplacement de `src/lib/storage`',
      '`enum ErrorCode` + macros `err!` / `bail!` dans le cœur, sérialisées en `{ code, subject?, detail? }`',
      'Commandes regroupées par domaine, une permission par groupe (capabilities, `build.rs`)',
      'Règle ESLint : `@tauri-apps/api/core` interdit hors `backend/tauri.ts`',
    ],
    criteres: ['Plus aucun `invoke` ailleurs (lint)', 'Toutes les fonctions du README marchent'],
    domaines: ['foundations', 'core'],
  },
  {
    cle: 'F2.2',
    numero: 60,
    epique: 'F2',
    titre: 'feat: moteur de démo pour npm run dev, sans Rust',
    taille: 'M',
    dependances: ['F2.1'],
    contexte:
      "Comme Gitsune, l'interface doit tourner dans un navigateur avec un moteur simulé (ADR 0002).",
    aFaire: [
      "`backend/demo.ts` en mémoire, données d'exemple (modèles, carnet, base, projet, journal fictif)",
      'Chargement par `await import`, `scripts/check-bundle.mjs` repris de Gitsune',
      'Captures Playwright possibles en mode démo',
    ],
    criteres: [
      "`npm run dev` affiche l'application sans Rust",
      '`npm run build` vérifie le découpage',
    ],
  },
  {
    cle: 'F2.3',
    numero: 61,
    epique: 'F2',
    titre: "feat: export complet des données et retrait d'IndexedDB",
    taille: 'M',
    dependances: ['F2.2'],
    contexte: "La version navigateur complète n'est plus maintenue (ADR 0002, ferme #9).",
    aFaire: [
      "« Exporter toutes mes données » (archive JSON + pièces jointes), dans la dernière version web et dans l'application",
      "Import de l'archive dans l'application de bureau",
      "Supprimer `src/lib/storage/indexeddb.ts` et l'archive web de la release",
    ],
    criteres: ["Aller-retour export → import sans perte (test sur les données d'exemple)"],
    domaines: ['storage'],
  },
  {
    cle: 'F3.1',
    numero: 62,
    epique: 'F3',
    titre: 'feat(i18n): moteur de traduction typé (FR, EN, serbe latin)',
    taille: 'M',
    dependances: ['F2.1'],
    contexte: "Aucune couche i18n aujourd'hui (700 à 900 chaînes en dur).",
    aFaire: [
      'Reprendre `src/i18n/` de Gitsune dans `src/bestiaire/i18n` (ADR 0001) : `Paths<typeof fr>`, pluriels, `useT`, `useLocale`',
      '`describeError` pour les erreurs du moteur',
      'Sélecteur de langue (Select de la suite) et langue du système par défaut',
      '`i18n.test.ts`',
    ],
    criteres: ['Une clé inconnue ne compile pas', 'Dates et nombres formatés selon la langue'],
  },
  {
    cle: 'F3.2',
    numero: 63,
    epique: 'F3',
    titre: 'feat(i18n): traduire la coque, les réglages et les dialogues',
    taille: 'M',
    dependances: ['F3.1'],
    contexte: "Première vague d'extraction.",
    aFaire: ['`src/app/`, `src/features/settings`, `sync`, `connectors`, `ai`, `components/`'],
    criteres: [
      'Aucune chaîne visible en dur dans ces dossiers',
      'Interface utilisable en EN et SR',
    ],
  },
  {
    cle: 'F3.3',
    numero: 64,
    epique: 'F3',
    titre:
      "feat(i18n): traduire l'éditeur, les bases, le tableur, l'encre, les exports et les modèles",
    taille: 'L',
    dependances: ['F3.2'],
    contexte:
      'Seconde vague, à découper par zone si besoin. Les noms de fonctions du tableur restent acceptés en FR et EN.',
    aFaire: [
      '`features/editor`, `database`, `spreadsheet`, `ink`, `export`, `templates`, `cover`',
      "Contenu des modèles et des pages d'exemple traduit",
    ],
    criteres: [
      'Aucune chaîne visible en dur dans `src/` (vérification outillée)',
      'Ferme la partie traduction de #18',
    ],
  },
  {
    cle: 'F4.1',
    numero: 65,
    epique: 'F4',
    titre: 'feat(ui): palettes du Bestiaire et contraste élevé qui suit le système',
    taille: 'M',
    dependances: ['F2.1'],
    contexte: 'Thèmes actuels : variables `--color-*` sans contraste élevé (ADR 0010).',
    aFaire: [
      "`src/styles/themes.css` : `data-kind`, `data-palette`, palettes **Papeterie** (clair, sombre) et **Lanterne** (sombre, clair) d'après les maquettes (`docs/design/maquettes/`), quelques variantes grand public, 2 thèmes à contraste élevé",
      "Retirer de la galerie les 8 thèmes d'éditeurs de code (Darcula, One Dark, Nord, Solarized, GitHub, IntelliJ). Leurs palettes deviennent le réglage « Coloration du code » (automatique par défaut), réservé aux blocs de code",
      "Migrer vers la palette la plus proche les thèmes choisis ou personnels qui reposent sur un thème d'éditeur, en gardant leur coloration du code",
      '`useTheme` : `prefers-contrast`, `forced-colors`, `systemContrast`',
      'Tests WCAG repris de Gitsune',
    ],
    criteres: [
      "La galerie de thèmes ne propose aucun thème d'éditeur de code ; le rendu par défaut correspond aux maquettes retenues (captures avant / après)",
      'Texte ≥ 7:1 en contraste élevé, ≥ 4,5:1 ailleurs (tests)',
      'Le contraste élevé du système bascule le thème',
    ],
  },
  {
    cle: 'F4.2',
    numero: 66,
    epique: 'F4',
    titre: 'refactor(ui): supprimer les couleurs en dur',
    taille: 'L',
    dependances: ['F4.1'],
    contexte: 'Environ 270 couleurs en dur hors `tokens.ts` (AUDIT §4.14).',
    aFaire: [
      "Surfaces de l'interface, `base.css` (`--hue-*`, `--kind-*`), `sheet.css`, `color-picker.css`",
      "Papiers (`paper.ts`), couvertures, surligneur de l'encre",
      'Test : aucun `#hex` dans `src/**/*.css` hors `themes.css`',
    ],
    criteres: ['Rendu inchangé dans les thèmes par défaut (captures avant / après)'],
  },
  {
    cle: 'F4.3',
    numero: 67,
    epique: 'F4',
    titre: 'feat(ui): migrer les thèmes personnalisés v0.1 et éditeur en mode avancé',
    taille: 'M',
    dependances: ['F4.1'],
    contexte: 'Les thèmes exportés en JSON par la v0.1 doivent rester utilisables.',
    aFaire: [
      '`migrateTheme(v1)` pure et testée',
      'Éditeur de couleurs en mode avancé, contraste vérifié en direct',
      'Polices, densité, arrondis, CSS libre gardés',
    ],
    criteres: ['Les 6 thèmes intégrés et un export v0.1 réel migrent sans perte (tests)'],
  },
  {
    cle: 'F4.4',
    numero: 68,
    epique: 'F4',
    titre:
      "feat(a11y): taille du texte de l'interface, focus visibles, réduction des animations étendue",
    taille: 'M',
    dependances: ['F4.1'],
    contexte: "123 tailles en px fixes, pas de réglage de taille du texte de l'interface.",
    aFaire: [
      'Échelle en `rem` et réglage de taille (90 % à 150 %)',
      'Focus visibles partout',
      '`data-motion` et `prefers-reduced-motion` appliqués aussi au CSS',
    ],
    criteres: ["L'interface reste utilisable à 150 %", 'Aucune animation quand elles sont coupées'],
    domaines: ['a11y'],
  },
  {
    cle: 'F4.5',
    numero: 69,
    epique: 'F4',
    titre: 'feat(ui): composants Select, Combobox, Menu, Modal et Splitter de la suite',
    taille: 'M',
    dependances: ['F4.1'],
    contexte: '14 `<select>` natifs et 6 `confirm()` natifs ; `Modal` sans gestion du focus.',
    aFaire: [
      'Reprendre `Select.tsx` + `lib/listbox.ts`, `Menu`, `Splitter`, `Modal` (focus initial, piège, Échap)',
      'Remplacer les 14 `<select>` et les 6 `confirm()`',
      'Règle ESLint active',
    ],
    criteres: ['Plus aucun `<select>` ni `confirm()` natif (lint)'],
  },
  {
    cle: 'F4.6',
    numero: 4,
    epique: 'F4',
    titre: 'feat(a11y): arbre des pages navigable au clavier et glisser-déposer accessible',
    taille: 'M',
    dependances: ['F4.5'],
    contexte:
      "L'arbre n'a ni rôle ni clavier ; le glisser-déposer HTML5 ne marche pas au doigt et ne réordonne pas.",
    aFaire: [
      '`role="tree"`, flèches, Entrée, F2 pour renommer',
      "Glisser-déposer par événements pointeur (patron `store/drag.ts` de Makeneko), réordonnancement entre pages d'un même niveau",
      'Poignée de bloc glissable dans les documents',
    ],
    criteres: ["Tout l'arbre se manipule au clavier et au doigt"],
    domaines: ['a11y', 'ui'],
  },
  {
    cle: 'F4.7',
    numero: 166,
    epique: 'F4',
    titre: 'feat(ui): réglages dans une fenêtre modale redimensionnable',
    taille: 'M',
    dependances: ['F4.5'],
    contexte:
      "Les réglages s'ouvrent dans un tiroir latéral étroit (`SettingsDrawer`), sans navigation entre les sections. Gitsune et Loginu les montrent dans une fenêtre modale redimensionnable.",
    aFaire: [
      'Option `resizable` de `src/bestiaire/Modal.tsx` reprise de Gitsune (`ui.tsx`) et Loginu (`hooks/useModalSize.ts`) : poignée, double-clic sur le titre pour agrandir, taille gardée',
      '`SettingsDialog` à la place de `SettingsDrawer` : sections à gauche (Apparence, Éditeur, IA, Connecteurs, Synchronisation, À propos), dernière section ouverte gardée',
      "Ouverture depuis la barre d'activité, la palette de commandes et `Ctrl+,`",
    ],
    criteres: [
      'Tous les réglages existants restent accessibles et fonctionnent',
      'Fenêtre redimensionnable à la souris, agrandie au clavier, taille retrouvée à la réouverture',
      'Pleine largeur sur écran étroit',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'F4.8',
    numero: 179,
    epique: 'F4',
    titre: 'feat(ui): logos officiels ou icônes colorées des connecteurs',
    taille: 'S',
    dependances: ['F4.1'],
    priorite: 'low',
    contexte:
      "Dans les réglages, les connecteurs n'ont qu'un nom et une description : rien ne les distingue d'un coup d'œil. Gitsune montre le logo de chaque hébergeur et de chaque fournisseur d'IA (`ProviderMark`, `AiProviderMark`).",
    aFaire: [
      '`ConnectorMark` : logo officiel sous licence libre (`src/assets/connectors/`, sources dans son README), sinon icône colorée aux teintes du thème (`--hue-*`)',
      'Logo de Jira ; icône colorée pour Webhook ; teinte stable pour un connecteur inconnu',
      'En-tête des cartes de connecteurs dans les réglages',
    ],
    criteres: [
      'Lisible dans toutes les palettes, contraste élevé compris',
      'Aucune couleur en dur hors des logos de marque (test des couleurs)',
    ],
    domaines: ['ui', 'connectors'],
  },
  {
    cle: 'F4.9',
    numero: 181,
    epique: 'F4',
    titre: 'feat(ui): listes déroulantes de la suite à la place des onglets dans les réglages',
    taille: 'S',
    dependances: ['F4.7'],
    priorite: 'low',
    contexte:
      "Dans les réglages, les choix (fournisseur d'IA, ombres, densité, barre latérale, largeur du texte, hébergement et connexion Jira) sont des boutons segmentés en forme d'onglets : ils prennent de la place, se coupent mal quand les libellés sont longs et ne disent rien de chaque option.",
    aFaire: [
      '`Select` de la suite (`src/bestiaire/Select.tsx`) à la place de `Segmented` dans les réglages : IA, Apparence (ombres, densité, barre latérale, largeur du texte), Jira (hébergement, connexion)',
      'Une icône et une courte description par option quand elles aident à choisir',
      '`Segmented` reste pour les bascules hors des réglages (panneaux, tableur)',
    ],
    criteres: [
      'Tous les choix gardent leur effet et leur valeur enregistrée',
      'Listes utilisables au clavier (flèches, saisie, Échap) dans la fenêtre des réglages',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'F4.10',
    numero: 194,
    epique: 'F4',
    titre: 'feat(ui): connecteurs groupés (configurés, à configurer) et détail repliable',
    taille: 'S',
    dependances: ['F4.8'],
    priorite: 'low',
    contexte:
      "Dans Réglages › Connecteurs, toutes les cartes sont dépliées les unes sous les autres : permissions et réglages de Jira prennent toute la hauteur, et rien ne distingue un connecteur prêt à servir d'un connecteur à installer. Avec Confluence ({{C8.1}}) puis GitHub, la liste s'allonge.",
    aFaire: [
      'Deux groupes : « Installés et configurés » (activé, et configuré quand il en a besoin, par exemple un site Jira) et « Non installés ou à configurer » ; badge « À configurer » pour un connecteur activé sans réglages',
      "Détail repliable (permissions, réglages) : en-tête avec chevron, état gardé à la réouverture ; un connecteur à configurer s'ouvre déplié",
      "Interrupteur d'activation toujours visible dans l'en-tête",
      'Ouverture animée, sans animation si « réduire les animations »',
    ],
    criteres: [
      'En-tête utilisable au clavier (Entrée, Espace), `aria-expanded` et `aria-controls`',
      "Un connecteur change de groupe dès qu'il est activé ou configuré",
    ],
    domaines: ['ui', 'connectors'],
  },
  {
    cle: 'F4.11',
    numero: 219,
    epique: 'F4',
    titre: 'feat(ui): logos officiels de Google Agenda, Notion et des webhooks',
    taille: 'S',
    dependances: ['F4.8'],
    priorite: 'low',
    contexte:
      "Depuis {{F4.8}}, Jira et Confluence ont leur logo officiel dans Réglages › Connecteurs ; Google Agenda, Notion et Webhook n'ont qu'une icône teintée. Ajoutée le 14 novembre 2026 à la demande de l'auteur.",
    aFaire: [
      'Logos de Google Agenda, Notion et des webhooks, même source que Jira et Confluence (SVG Logos, CC0 1.0), sources dans `src/assets/connectors/README.md`',
      '`marks.ts` : logos à la place des icônes teintées, qui restent pour un connecteur sans logo',
      'Pastille claire sous les logos de marque, en sombre aussi (jeton `--logo-plate`)',
    ],
    criteres: [
      'Logos lisibles dans toutes les palettes, clair, sombre et contraste élevé',
      'Aucun script ni ressource extérieure dans les SVG',
    ],
    domaines: ['ui', 'connectors'],
  },
  {
    cle: 'F5.1',
    numero: 6,
    epique: 'F5',
    titre: "feat(security): clés d'IA et jetons Jira dans le trousseau du système",
    taille: 'M',
    dependances: ['F0.2', 'F2.1'],
    contexte: "Clé d'IA et jetons Jira en clair dans `settings` (AUDIT S3).",
    aFaire: [
      'Module `bestiaire-secrets` repris de `gitsune/src-tauri/src/secrets.rs` (cache, `MemoryStore` pour les tests)',
      'Migration : lecture des anciennes valeurs, écriture au trousseau, effacement en base',
      "L'interface ne reçoit que des booléens",
    ],
    criteres: ['Plus aucun secret dans `notylus.db` après migration (test)'],
    domaines: ['foundations', 'core'],
    etiquettes: ['type: security'],
  },
  {
    cle: 'F5.2',
    numero: 70,
    epique: 'F5',
    titre: 'feat(ai): fournisseurs de la suite, réponses en flux et annulation',
    taille: 'L',
    dependances: ['F5.1'],
    contexte: "IA bloquante, deux fournisseurs, sans délai d'expiration (AUDIT §4.11).",
    aFaire: [
      'Module `bestiaire-ai` repris de `gitsune/src-tauri/src/ai.rs` et `copilot.rs` (Gitsune 0.5.0, où les six fournisseurs fonctionnent) : Claude, OpenAI, Gemini, GitHub Copilot (CLI), local (LM Studio, Ollama, Jan, llama.cpp : Chat Completions sans clé), compatible OpenAI',
      'Détection de la CLI Copilot (PATH, npm, Homebrew) et état de sa connexion',
      'Flux SSE par événements `opId`, annulation (`AiJobs`), `check_key`, délais',
      'Remplace `notylus-ai`',
    ],
    criteres: [
      "Réponse affichée au fil de l'eau, bouton Arrêter",
      'Une clé invalide est signalée dans les réglages',
    ],
    domaines: ['ai'],
  },
  {
    cle: 'F5.3',
    numero: 71,
    epique: 'F5',
    titre: "feat(ai): réglages de l'IA de la suite et panneau d'écriture en flux",
    taille: 'M',
    dependances: ['F5.2', 'F4.7'],
    contexte: "Aligner les réglages et l'interface de l'IA sur la suite.",
    aFaire: [
      'Section IA de la fenêtre des réglages ({{F4.7}}) reprise de Gitsune : IA désactivée par défaut, fournisseur, modèles, adresse du serveur local, vérification de la clé',
      '`AiWritePanel`, `AiProviderMark.tsx` et `aiLogos.ts` de Gitsune',
      'Actions actuelles (améliorer, résumer, continuer, traduire, extraire les tâches) portées en flux',
    ],
    criteres: ["Aucune IA visible tant qu'elle n'est pas activée"],
    domaines: ['ai'],
  },
  {
    cle: 'F5.4',
    numero: 218,
    epique: 'F5',
    titre: 'refactor(ai): couche IA reprise du kit du Bestiaire (bestiaire-ai, @bestiaire/ai)',
    taille: 'M',
    dependances: ['F5.2'],
    etiquettes: ['type: refactor', 'cross-repo'],
    // Issue ouverte après la création du backlog : texte libre (dépendance vers le kit).
    corps: `**Épique :** {{F5}} · **Phase :** 1 · **Taille :** M · **Priorité :** haute
**Dépend de :** {{F5.2}}, MrBiggleux/bestiaire#10

## Contexte

Le kit du Bestiaire a désormais sa couche IA, \`bestiaire-ai\` et \`@bestiaire/ai\` (MrBiggleux/bestiaire#10) : partie du crate \`crates/bestiaire-ai\` d'Inkoi, complétée du meilleur de Gitsune, Loginu et Makeneko (reprises sur 429 / 529, flux coupé signalé, erreurs du modèle local citant l'hôte, catalogue unique des modèles, appels d'outils). La copie locale « reprise de Gitsune : corriger ensemble » disparaît au profit du sous-module \`vendor/bestiaire\` (voir « Couche IA » de \`docs/KIT.md\` du kit).

## À faire

- [ ] Monter le sous-module \`vendor/bestiaire\` ; \`error.rs\` suit les nouveaux codes du kit (GitHub : \`pullRequestNotFound\`, \`missingScope\`, \`ssoRequired\`, \`ownPullRequest\`, \`deviceCodeExpired\`, \`authorizationDenied\`, \`deviceFlowDisabled\` ; IA : \`aiProvider\`, \`processFailed\`, \`internal\`, \`aiDisabled\`, \`aiKeystore\`, \`invalidInput\`, \`invalidUrl\`, \`blocked\`), traduits en français, anglais et serbe
- [ ] Supprimer \`crates/bestiaire-ai\` : dépendance \`path\` vers le crate du sous-module
- [ ] \`src-tauri/src/ai.rs\` et \`secrets.rs\` passent par \`bestiaire_ai::Ai\` (client, clés \`ai:<fournisseur>\` au trousseau, demandes en cours) ; clé encore en base (migration des secrets reportée) toujours lue
- [ ] \`src/lib/ai/providers.ts\` remplacé par le catalogue de \`@bestiaire/ai\` ; noms des fournisseurs et des gammes dans les fichiers de langue, prix mis en forme par \`formatPrice\` dans la langue de l'interface
- [ ] Docs : \`ARCHITECTURE.md\`, \`CLAUDE.md\`, ADR 0001

## Critères d'acceptation

- [ ] Règles de l'IA inchangées : désactivée par défaut, seul le texte choisi par l'utilisateur est envoyé, le journal verrouillé ne part jamais, toute écriture par un outil est confirmée
- [ ] Clés déjà enregistrées au trousseau toujours lues (mêmes noms \`ai:<fournisseur>\`)
- [ ] Chaque code d'erreur du kit a son texte dans les trois langues
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues (dès l'épique {{F3}}) ; moteur démo à jour (dès {{F2.2}}) ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

[ROADMAP.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/ROADMAP.md) · [AUDIT.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/AUDIT.md) · [adr/](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/)`,
  },
  {
    cle: 'F6.1',
    numero: 72,
    epique: 'F6',
    titre: 'feat: mises à jour automatiques depuis le site du Bestiaire',
    taille: 'M',
    dependances: ['F1.4', 'F7.1'],
    contexte:
      'Seul Gitsune a un système de mise à jour dans la suite. Adresse du manifeste à confirmer (AUDIT §5).',
    aFaire: [
      'Module `bestiaire-updater` repris de `gitsune/src-tauri/src/updater.rs`',
      '`store/updates.ts`, `UpdateBadge`, dialogue de mise à jour',
      'Vérifier avec le site que les `.sig` sont publiés',
    ],
    criteres: [
      'Une nouvelle version publiée est proposée, téléchargée, vérifiée et installée',
      'Signature invalide = refus (test)',
    ],
    domaines: ['foundations'],
  },
  {
    cle: 'F6.2',
    numero: 73,
    epique: 'F6',
    titre: 'feat: raccourcis nommés, palette à score flou et centre de notifications',
    taille: 'M',
    dependances: ['F3.1'],
    contexte: 'Raccourcis dispersés (⌘⇧Z annule au lieu de rétablir), palette par sous-chaîne.',
    aFaire: [
      '`lib/shortcuts.ts` (`SHORTCUTS`) repris de Gitsune, aucune touche en dur dans un texte',
      'Palette de commandes à score flou et récents',
      '`NotificationCenter` (cloche, historique)',
    ],
    criteres: ['⌘⇧Z rétablit', "Tous les raccourcis listés dans l'aide"],
    domaines: ['foundations', 'ui'],
  },
  {
    cle: 'F6.3',
    numero: 74,
    epique: 'F6',
    titre: 'feat: aide intégrée F1 et notes de version après mise à jour',
    taille: 'M',
    dependances: ['F6.2', 'F1.3'],
    contexte: "Reprendre l'aide et les notes de version de la suite.",
    aFaire: [
      '`src/help/` (fr, en, sr), sujets propres à Notylus',
      '`lib/releaseNotes.ts` lit le CHANGELOG de release-please, traductions EN et SR',
      '`store/onboarding.ts`',
    ],
    criteres: [
      "F1 ouvre l'aide, recherche sans accents",
      'Notes de version affichées après une mise à jour',
    ],
    domaines: ['foundations', 'i18n'],
  },
  {
    cle: 'F7.1',
    numero: 75,
    epique: 'F7',
    titre: 'refactor!: renommer Notylus en Inkoi',
    taille: 'M',
    dependances: ['F1.1'],
    contexte:
      "Nom retenu le 28 octobre 2026 (ADR 0015). À faire avant la première mise à jour automatique (F6.1) et l'entrée sur le site.",
    aFaire: [
      'Vérifier que le nom est libre (dépôts, magasins, marques)',
      'Interface, README, docs, crates `inkoi-*`, événements `inkoi://`, préfixes de réglages, service du trousseau, dossier du coffre `Inkoi/`',
      'Anciens noms reconnus (trousseau, coffre `Notylus/`), identifiant Tauri conservé (précédent de Loginu)',
      'Renommer le dépôt GitHub (en dernier)',
    ],
    criteres: [
      'Une installation v0.1 retrouve ses données, ses clés et son coffre après mise à jour (test)',
    ],
    domaines: ['ci', 'core'],
  },
  {
    cle: 'F7.2',
    numero: 76,
    epique: 'F7',
    titre: "docs: icône (carpe koï), captures et textes d'Inkoi pour le site",
    taille: 'S',
    dependances: ['F7.1'],
    contexte:
      'Le site attend une icône `public/<id>.svg`, des captures 1440 × 900 et les textes dans 3 langues.',
    aFaire: [
      "Icône : visage de la carpe, dans l'esprit des icônes de la suite",
      'Captures WebP en mode démo',
      'Textes : accroche, description, 6 points forts, légendes (fr, en, sr)',
    ],
    criteres: ['Ne jamais annoncer une fonction absente du README'],
    domaines: ['ci', 'ui'],
  },
  {
    cle: 'F7.3',
    numero: 77,
    epique: 'F7',
    titre: 'feat(bestiaire): ajouter Inkoi au site',
    taille: 'S',
    dependances: ['F7.2'],
    contexte: 'PR dans le dépôt `bestiaire`.',
    aFaire: [
      "`scripts/depots.json`, `AppId` et entrée de `src/data/applications.ts`, `src/i18n/applications/{fr,en,sr}.ts`, `public/apps/inkoi.svg`, captures, dégradé `[data-app='inkoi']`",
      'Élargir `RELEASES_TOKEN` au dépôt',
    ],
    criteres: ['Inkoi apparaît sur le site et sa page de téléchargement'],
    domaines: ['ci'],
    etiquettes: ['cross-repo'],
  },
  {
    cle: 'F7.4',
    numero: 78,
    epique: 'F7',
    titre: 'chore(bestiaire): ne plus écrire « six applications » en dur',
    taille: 'S',
    dependances: [],
    contexte:
      'Locales, `index.html`, README, CLAUDE.md, logo à 6 pétales du site, et commentaire de `publication.mjs` dans chaque application.',
    aFaire: [
      'Nombre calculé depuis le catalogue',
      'Logo : pétales calculés',
      'Liste des applications à jour dans toutes les copies de `publication.mjs`',
    ],
    criteres: ['Ajouter une application ne demande plus de changer ces textes'],
    priorite: 'low',
    domaines: ['ci'],
    etiquettes: ['cross-repo'],
  },
  {
    cle: 'D0.1',
    numero: 79,
    epique: 'D0',
    titre: 'feat(core): migrations en transaction et sauvegarde automatique avant migration',
    taille: 'M',
    dependances: [],
    contexte:
      'Migrations non transactionnelles et sans sauvegarde (`store.rs` l.71-74, AUDIT §4.4).',
    aFaire: [
      '`VACUUM INTO` dans `<données>/backups/` avant toute migration, 5 sauvegardes gardées',
      'Chaque migration et son `user_version` dans une transaction',
      'Fixture `tests/fixtures/v0.1.db` produite par la v0.1 (tous les types de page, pièces jointes, réglages, état de sync)',
    ],
    criteres: [
      'Migration de la fixture v0.1 testée champ à champ',
      'Une migration interrompue laisse la base intacte (test)',
    ],
  },
  {
    cle: 'D0.2',
    numero: 80,
    epique: 'D0',
    titre: 'fix(core): ne plus remplacer un contenu illisible par null',
    taille: 'S',
    dependances: ['D0.1'],
    contexte:
      '`get_page` remplace un contenu illisible par `null`, que la sauvegarde suivante écrase (AUDIT §4.5).',
    aFaire: [
      'Erreur `ErrorCode::CorruptContent` et table `pages_quarantine`',
      "Message dans l'interface, sans écrasement",
    ],
    criteres: ["Un contenu corrompu n'est jamais perdu (test)"],
  },
  {
    cle: 'D0.3',
    numero: 81,
    epique: 'D0',
    titre: 'feat(core): métadonnées de page (apparence, épinglé, étiquettes) et corbeille',
    taille: 'M',
    dependances: ['D0.1'],
    contexte: 'La refonte visuelle a besoin de champs nouveaux (ADR 0003).',
    aFaire: [
      'Tables `page_meta` et `trash`, migration',
      'Suppression vers la corbeille, restauration, vidage après 30 jours (réglable)',
      'Commandes du contrat `backend` + moteur démo',
    ],
    criteres: ['Une page supprimée se restaure avec ses sous-pages'],
  },
  {
    cle: 'D1.1',
    numero: 82,
    epique: 'D1',
    titre: 'feat(ui): panneaux ancrables et nouvelle coque allégée',
    taille: 'L',
    dependances: ['F4.5'],
    contexte: "Coque d'outil de développeur, recherche et réglages en double (DESIGN §1).",
    aFaire: [
      'Reprendre `lib/docking.ts`, `store/layout.ts`, `Dock.tsx`, `PanelsMenu.tsx` de Loginu dans `src/bestiaire/docking`',
      "Reprendre `Splitter` de Gitsune dans `src/bestiaire/`, reporté de {{F4.5}} faute d'usage avant la coque (`Menu` arrive avec {{C7.5}})",
      'Panneaux : Pages, Bibliothèque, Tâches, Sommaire, Rétroliens, IA, Propriétés',
      'Disposition par défaut simple, mode focus, une seule recherche',
    ],
    criteres: [
      'Panneaux déplaçables au clavier et à la souris, disposition gardée',
      'Tiroirs sur écran étroit',
    ],
  },
  {
    cle: 'D1.2',
    numero: 83,
    epique: 'D1',
    titre: 'feat(ui): transitions de page, états vides illustrés et micro-animations',
    taille: 'M',
    dependances: ['D1.1'],
    contexte: 'Transitions quasi absentes, états vides textuels.',
    aFaire: [
      'Transitions entre pages (Motion), glisser-déposer animé',
      "Une illustration SVG recolorable par type d'objet vide",
      'Sons discrets facultatifs, désactivés par défaut',
    ],
    criteres: ['Tout est coupé par « réduire les animations »'],
  },
  {
    cle: 'D1.3',
    numero: 285,
    epique: 'D1',
    titre: 'fix(editor): coller sur une sélection quand la barre de mise en forme est affichée',
    taille: 'S',
    dependances: [],
    priorite: 'high',
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** S · **Priorité :** haute

## Contexte

Retour de l'auteur (20 novembre 2026) : du texte est sélectionné, la barre de mise en forme s'affiche ; ⌘/Ctrl + V ne remplace pas la sélection par le texte copié ailleurs tant que la barre est affichée.

## À faire

- [ ] Un clic sur un bouton de la barre ne prend pas le focus à l'éditeur
- [ ] Un collage reçu par la barre (hors champ de saisie) est remis à l'éditeur, à la place de la sélection

## Critères d'acceptation

- [ ] Sélection, barre affichée, collage : la sélection est remplacée
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.4',
    numero: 291,
    epique: 'D1',
    titre: "feat(editor): titre et légende d'un bloc de code",
    taille: 'S',
    dependances: [],
    priorite: 'low',
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** S · **Priorité :** basse

## Contexte

Demande de l'auteur (20 novembre 2026) : un titre (nom de fichier) ou une légende sur un bloc de code.

## À faire

- [ ] Attributs \`title\` et \`caption\` du bloc, champs au-dessus et au-dessous
- [ ] Exports Markdown, HTML, PDF ; import Notion (légende du bloc \`code\`)

## Critères d'acceptation

- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.5',
    numero: 292,
    epique: 'D1',
    titre: 'feat(ui): plusieurs pages ouvertes en onglets',
    taille: 'M',
    dependances: [],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026) : garder plusieurs pages ouvertes en onglets.

## À faire

- [ ] Barre d'onglets au-dessus de la page : ouvrir dans un nouvel onglet (clic du milieu, ⌘/Ctrl + clic, menu), fermer, réordonner, épingler
- [ ] Onglets gardés au redémarrage ; un onglet d'une page supprimée se ferme
- [ ] Raccourcis nommés (onglet suivant, précédent, fermer, rouvrir)
- [ ] Seul l'onglet actif est monté (les autres gardent défilement et sélection)

## Critères d'acceptation

- [ ] Utilisable au clavier
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.6',
    numero: 295,
    epique: 'D1',
    titre:
      'feat(editor): encart de fichiers (dépôt, sélection multiple, fichiers rattachés) et encart de lien',
    taille: 'M',
    dependances: [],
    priorite: 'high',
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** haute

## Contexte

Demande de l'auteur (20 novembre 2026), capture de Notion à l'appui (« Charger ou intégrer un fichier », « Ajouter un lien avec un aperçu visuel du site Web ») : un encart posé dans la page, visible même vide, qui accueille des fichiers par glisser-déposer ou par le sélecteur du système (sélection multiple), puis affiche les fichiers rattachés. Ces encarts vides disparaissent aujourd'hui à l'import Notion.

## À faire

- [ ] Bloc « Fichiers » : zone de dépôt, bouton « Choisir des fichiers » (plusieurs à la fois), liste des fichiers rattachés (icône du type, nom, taille, ouvrir, enregistrer sous, retirer, réordonner)
- [ ] Encart vide de lien : saisie d'une adresse → aperçu du site (bloc d'aperçu existant)
- [ ] Commande \`/\` et titre facultatif de l'encart
- [ ] Import Notion : encarts \`file\`, \`pdf\`, \`bookmark\`, \`embed\` vides gardés comme encarts vides ; remplis, comme fichiers ou aperçus
- [ ] Exports : liste des fichiers ; moteur démo

## Critères d'acceptation

- [ ] Utilisable au clavier (Entrée ouvre le sélecteur), zones de 44 px
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.7',
    numero: 296,
    epique: 'D1',
    titre: 'feat(editor): icône du connecteur sur les commandes / de la section Connecteurs',
    taille: 'S',
    dependances: [],
    priorite: 'low',
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** S · **Priorité :** basse

## Contexte

Demande de l'auteur (20 novembre 2026) : dans le menu des commandes \`/\`, la section Connecteurs montre des icônes génériques ; le logo du connecteur (Jira, Confluence, Google Agenda, Notion…) les distinguerait d'un coup d'œil.

## À faire

- [ ] Logo du connecteur (\`ConnectorMark\`) sur chaque commande de la section Connecteurs

## Critères d'acceptation

- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.8',
    numero: 298,
    epique: 'D1',
    titre: "feat(ui): note rapide depuis l'icône de la zone de notification",
    taille: 'M',
    dependances: [],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026) : garder Inkoi ouvert dans la zone de notification (icône déjà présente depuis {{B2.3}} pour les rappels) et, d'un double-clic sur l'icône, ouvrir une mini-fenêtre pour saisir une note rapide.

## À faire

- [ ] Réglage « Garder Inkoi dans la zone de notification » : fermer la fenêtre la masque au lieu de quitter ; « Quitter » dans le menu de l'icône
- [ ] Double-clic sur l'icône (et entrée « Note rapide » du menu) : petite fenêtre Tauri sans décor, toujours au premier plan, près de l'icône ; titre facultatif, texte (Markdown léger), choix du dossier ou de la page de destination
- [ ] ⌘/Ctrl + Entrée enregistre et ferme, Échap ferme (brouillon gardé) ; raccourci global facultatif (désactivé par défaut)
- [ ] Notes rangées dans « Notes rapides » (ou ajoutées au journal du jour) ; synchronisées comme les autres pages
- [ ] Permissions Tauri limitées à ce qu'il faut à la mini-fenêtre ; moteur démo (fenêtre simulée)

## Critères d'acceptation

- [ ] Fenêtre ouverte en moins de 300 ms (elle reste chargée, masquée)
- [ ] Windows, Linux et macOS
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.9',
    numero: 303,
    epique: 'D1',
    titre:
      "feat(ai): rendre l'IA trouvable quand elle est désactivée (Copilot détecté, Assistant, palette)",
    taille: 'S',
    dependances: [],
    priorite: 'high',
    domaines: ['ai'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** S · **Priorité :** haute

## Contexte

Retour de l'auteur (20 novembre 2026) : « aucune option IA dans l'application, pas de tchat, pas de bouton », alors que GitHub Copilot CLI est connecté sur le poste. L'IA est désactivée par défaut (règle du projet) : tant qu'aucun fournisseur n'est choisi dans Réglages › IA, rien ne s'affiche, et le panneau Assistant est masqué dans la disposition par défaut. Rien n'indique comment l'activer.

## À faire

- [ ] Au démarrage, si aucun fournisseur n'est choisi et que Copilot CLI est installé et connecté (\`aiCopilotStatus\`), une invitation discrète, une seule fois : « GitHub Copilot est disponible sur ce poste. Activer l'IA dans Inkoi ? » → Réglages › IA, Copilot présélectionné ; « Plus tard » ne la remontre pas
- [ ] Bouton « Assistant » dans la barre de titre (ouvre ou ferme le panneau), visible même IA désactivée (le panneau explique alors comment l'activer)
- [ ] Commandes de la palette : « Assistant IA », « Configurer l'IA »
- [ ] Aide : sujet IA, comment l'activer (fournisseurs, Copilot CLI)
- [ ] Rien ne part vers un fournisseur sans le choix explicite de l'utilisateur

## Critères d'acceptation

- [ ] IA toujours désactivée par défaut
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.10',
    numero: 315,
    epique: 'D1',
    titre:
      'feat(editor): page mise en forme façon Craft (feuille sur un arrière-plan, style de page)',
    taille: 'M',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026), captures de Craft à l'appui. Ce n'est pas l'apparence de Craft qui compte, mais la mise en page qu'il permet, comme Publisher en son temps : une page délimitée posée sur un arrière-plan, en défilement continu, avec un contenu enrichi et des éléments décoratifs. Ce travail complète l'apparence par objet ({{D4.1}}) et les styles de page ({{D4.4}}).

## À faire

- [ ] Mode « feuille » d'un document : arrière-plan global (couleur, dégradé ou image), page délimitée au centre (bords arrondis, ombre légère), défilement continu
- [ ] Panneau **Style** de la page :
  - couleurs : arrière-plan, document, texte ;
  - image de couverture ;
  - style de séparateur : ligne, motif, tracé à la main ;
  - police ;
  - « Page large » ;
  - galerie « Tous les styles » de préréglages
- [ ] Couleurs de contenu dans \`contentColors.ts\` ; contraste élevé respecté (la feuille s'efface)
- [ ] Exports HTML et PDF : arrière-plan et feuille repris

## Critères d'acceptation

- [ ] Réglable au clavier ; « réduire les animations » respecté
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.11',
    numero: 316,
    epique: 'D1',
    titre:
      'feat(editor): panneau « Insérer » à glisser-déposer, séparateurs décoratifs et saut de page',
    taille: 'M',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026), capture de Craft à l'appui. Un panneau à droite liste les éléments à ajouter, à glisser-déposer dans la page : texte, page, carte, pièce jointe, image, bloc de code, formule, Mermaid, tableau blanc, collections (tableau, galerie, kanban), lignes décoratives, saut de page, tableau dessiné à la souris.

## À faire

- [ ] Panneau ancrable « Insérer » (dock {{D1.1}}) : les blocs de la commande \`/\` par groupes, déplaçables dans la page (dépôt entre deux blocs) ou insérés au curseur d'un clic ou avec Entrée
- [ ] **Séparateurs décoratifs** : points espacés, pointillés, ligne fine, ligne épaisse, et leur style par défaut (Style de la page)
- [ ] **Saut de page** : espace visible à l'écran, vrai saut à l'impression et dans le PDF
- [ ] « Insérer un tableau » : grille où l'on choisit d'un survol le nombre de lignes et de colonnes
- [ ] Exports (Markdown, HTML, PDF, Word) des nouveaux séparateurs et du saut de page

## Critères d'acceptation

- [ ] Utilisable au clavier (flèches dans le panneau, Entrée insère) ; zones de 44 px
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.12',
    numero: 317,
    epique: 'D1',
    titre:
      'feat(editor): format des blocs façon Craft (styles de texte, cartes de pages, décorations Focus et Bloc)',
    taille: 'M',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026), capture du panneau « Format » de Craft à l'appui.

## À faire

- [ ] Panneau **Format** du bloc courant ou de la sélection :
  - styles de texte : Titre, Sous-titre, En-tête, Fort, Corps, Légende ;
  - gras, italique, barré, code ;
  - case à cocher, dépliant, listes ;
  - retrait ;
  - alignement (gauche, centre, droite, justifié)
- [ ] **Groupes** : une sous-page affichée en lien (Page) ou en **Carte** (aperçu de son contenu, comme les cartes de la capture « Get to Know Craft »), avec une grille de cartes de 1 à 3 colonnes
- [ ] **Décorations** : **Focus** (barre verticale à gauche, comme une citation) et **Bloc** (fond teinté arrondi), applicables à un ou plusieurs blocs voisins
- [ ] Couleur et police par bloc (couleurs de contenu dans \`contentColors.ts\`)
- [ ] Exports : styles, cartes et décorations repris

## Critères d'acceptation

- [ ] Tout au clavier (panneau et raccourcis nommés)
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.13',
    numero: 318,
    epique: 'D1',
    titre: 'feat(editor): blocs de commande exécutables (documentation de développeurs)',
    taille: 'L',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** L · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026) : une variante du bloc de code, le **bloc de commande**. Par exemple \`npm run build\`, à lancer depuis la page pour documenter un produit.

**Principe (précisé par l'auteur)** : c'est du **texte enrichi avec des boutons**, comme un livre interactif pour enfants. On appuie pour jouer un son ou lancer une action, mais **le livre ne fait jamais rien de lui-même**. Aucune exécution automatique, sous aucune forme : ni à l'ouverture, ni à la synchronisation, ni à l'import, ni par un modèle, ni par un outil d'IA. Seul un appui de l'utilisateur sur le bouton du bloc lance la commande.

## À faire

- [ ] Bloc « Commande » (\`/Commande\`, ou conversion d'un bloc de code shell) :
  - la commande, lisible et modifiable comme du texte ;
  - le dossier de travail, choisi par le sélecteur du système et mémorisé **sur l'appareil**, jamais synchronisé ;
  - un titre facultatif ;
  - un bouton ▶ **Exécuter** bien visible
- [ ] **Exécuter = un geste de l'utilisateur, et rien d'autre** :
  - bouton du bloc, ou Entrée quand le bouton a le focus ;
  - jamais déclenché par le chargement de la page, un rafraîchissement, la synchronisation, un import, un lien ou une action de l'IA
- [ ] Première exécution d'une commande sur cet appareil : confirmation (\`askConfirm\`) qui montre la commande exacte et le dossier
  - « Ne plus demander pour cette commande » mémorisé sur l'appareil (empreinte de la commande et du dossier)
  - une commande modifiée, ou arrivée par synchronisation ou import, redemande la confirmation
- [ ] Sortie en direct sous le bloc :
  - sorties standard et d'erreur, couleurs ANSI (rendu de \`@bestiaire/log-render\` si possible) ;
  - code de retour et durée ;
  - bouton **Arrêter** ;
  - la sortie n'est pas enregistrée dans la page (option « Garder la dernière sortie » à voir)
- [ ] Moteur Rust : processus lancé hors du fil de l'interface, flux par évènements, arrêt propre ; la commande Tauri exige l'identifiant du bloc et une exécution demandée par un clic
- [ ] Réglage « Autoriser les blocs de commande », **désactivé par défaut** (le bouton reste visible et explique comment l'activer) ; démo : exécution simulée
- [ ] Shell : \`sh\` sous Linux et macOS, PowerShell sous Windows (réglable)
- [ ] Exports : rendus comme un bloc de code shell, sans bouton ni sortie

## Critères d'acceptation

- [ ] Aucune exécution sans appui explicite sur le bouton, dans aucun cas (tests : ouverture, synchronisation, import, collage)
- [ ] Une commande modifiée redemande la confirmation
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.14',
    numero: 319,
    epique: 'D1',
    titre: "feat(editor): « Insérer en dessous » dans les actions d'un bloc",
    taille: 'S',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** S · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026) : la poignée d'un bloc propose « Insérer au-dessus », il manque l'option inverse.

## À faire

- [ ] « Insérer en dessous » dans les actions de la poignée, juste après « Insérer au-dessus » : une ligne vide sous le bloc, curseur dedans (utile sous un bloc sans texte : ticket, connecteur, base, image)
- [ ] Textes FR / EN / SR, aide

## Critères d'acceptation

- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.15',
    numero: 321,
    epique: 'D1',
    titre: "feat(editor): notes vocales (enregistrement dans l'application, import de dictaphone)",
    taille: 'M',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026) : enregistrer des notes vocales directement dans Inkoi, ou importer les enregistrements d'un dictaphone. La transcription par l'IA est traitée à part (issue suivante).

## À faire

- [ ] Bloc **Note vocale** (\`/Note vocale\`, et bouton dans la note rapide #298) :
  - enregistrer, mettre en pause, arrêter ;
  - durée et niveau du micro en direct ;
  - choix du micro
- [ ] Enregistrement en pièce jointe audio (Opus/WebM, ou M4A selon la plateforme) : lecteur existant du bloc fichier (#295), vitesse de lecture (1×, 1,5×, 2×), position mémorisée
- [ ] Pas de perte : l'enregistrement est écrit au fil de l'eau, et un enregistrement interrompu (fermeture, plantage) est retrouvé au lancement suivant
- [ ] **Import de dictaphone** : plusieurs fichiers audio (MP3, M4A, WAV, OGG, FLAC) d'un coup, par glisser-déposer ou par le sélecteur. Une note par fichier, rangée dans un dossier choisi, datée d'après le fichier (métadonnées, sinon date de modification)
- [ ] Autorisation du micro :
  - macOS : \`NSMicrophoneUsageDescription\` dans \`Info.plist\` ;
  - Windows et Linux : vérifiés ;
  - message clair si l'accès est refusé
- [ ] Synchronisation : la pièce jointe suit le coffre comme les autres
- [ ] Démo : enregistrement par le micro du navigateur

## Critères d'acceptation

- [ ] Au clavier ; zones de 44 px ; indicateur d'enregistrement visible et annoncé aux lecteurs d'écran
- [ ] Aucun son ne quitte l'appareil
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.16',
    numero: 322,
    epique: 'D1',
    titre: 'feat(ai): transcrire une note vocale et en faire une page enrichie',
    taille: 'L',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** L · **Priorité :** moyenne
**Dépend de :** #321

## Contexte

Demande de l'auteur (20 novembre 2026) : transcrire une note vocale (enregistrée ou importée) puis en faire une page enrichie.

## À faire

- [ ] **Transcrire** (menu du bloc Note vocale) : texte horodaté sous l'enregistrement ; un clic sur une phrase lit l'audio à cet endroit
- [ ] Moteurs de transcription, au choix :
  - **sur l'appareil** (Whisper local via whisper.cpp ou un modèle téléchargé à la demande), rien n'est envoyé ;
  - fournisseur d'IA configuré, s'il accepte l'audio (API de transcription)
  - La couche \`bestiaire-ai\` du kit n'a pas d'entrée audio : à ajouter dans le dépôt \`bestiaire\`, puis à monter dans le sous-module
- [ ] **Mettre en forme** (IA, à la demande) :
  - titre, résumé, sections, tâches extraites (cases à cocher), dates en mentions ;
  - Remplacer ou Insérer, comme « Mettre en forme » ({{C4a.2}}) ; un seul Annuler
- [ ] Langue détectée ou choisie (FR, EN, SR)
- [ ] Longs enregistrements : découpage, progression, annulation

## Règles

- IA désactivée par défaut ; seul l'enregistrement choisi part, au clic, avec le nom du fournisseur affiché avant l'envoi
- Le moteur local est proposé en premier

## Critères d'acceptation

- [ ] Transcription locale d'un enregistrement de 10 min sans blocage de l'interface
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D1.17',
    numero: 518,
    epique: 'D1',
    titre:
      "feat(ui): ouvrir une page dans un nouvel onglet depuis un lien, la recherche et l'accueil",
    taille: 'M',
    dependances: [],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** #292

## Contexte

Demande de l'auteur (30 novembre 2026) : la barre d'onglets est là, mais l'application n'en utilise jamais qu'un, faute de savoir comment en ouvrir un autre.

Aujourd'hui, seuls trois endroits ouvrent un nouvel onglet (\`useTabs.openInNewTab\`) : l'arbre des pages (Ctrl / ⌘ + clic, clic du milieu), le menu d'une page (« Ouvrir dans un nouvel onglet ») et la fiche d'une ligne de base. Partout ailleurs, une page s'ouvre par \`useWorkspace.open\` et remplace l'onglet courant : mention et bloc « page » dans un document, rétroliens, fil d'Ariane, résultats de la recherche et de la palette, accueil (récents, favoris, widgets), vue Tâches, vue d'un dossier, bibliothèque, étiquettes, journal. La barre d'onglets n'a pas non plus de bouton pour en ouvrir un, et rien dans l'interface ne dit que le geste existe.

## À faire

- [ ] Un seul geste partout où une page s'ouvre : Ctrl / ⌘ + clic et clic du milieu ouvrent un nouvel onglet, comme dans l'arbre ; au clavier, Ctrl / ⌘ + Entrée sur l'élément qui a le focus. Passer par une fonction commune plutôt que de répéter le test dans chaque écran
- [ ] Endroits à couvrir : mentions et blocs « page » d'un document, rétroliens et sommaire du panneau Infos, fil d'Ariane, recherche et palette de commandes, accueil, vue Tâches (la tâche ouvre sa page ou la fiche de sa ligne), vue d'un dossier, bibliothèque, étiquettes, journal
- [ ] « Ouvrir dans un nouvel onglet » dans le menu contextuel de ces éléments, là où ils en ont un
- [ ] Bouton « + » au bout de la barre d'onglets : nouvel onglet sur l'accueil, avec son raccourci (dans l'aide et la liste des raccourcis)
- [ ] Rendre le geste trouvable : info-bulle du premier onglet ou entrée de la palette « Ouvrir dans un nouvel onglet » pour la page courante
- [ ] À décider : un réglage « ouvrir les liens dans un nouvel onglet » par défaut, ou non
- [ ] Aide (\`src/help/\`) et raccourcis mis à jour dans les trois langues

## Critères d'acceptation

- [ ] Le même geste ouvre un onglet depuis chacun des endroits listés ; un clic simple garde le comportement d'aujourd'hui (remplace l'onglet courant, sauf épinglé)
- [ ] Le nouvel onglet reçoit le focus au clavier ; le focus ne retombe jamais sur \`<body>\`
- [ ] Une page déjà ouverte dans un onglet : cet onglet est montré, pas de doublon
- [ ] Au doigt (390 px), un appui long propose « Ouvrir dans un nouvel onglet » là où un menu existe
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur ni valeur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues ; moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

[ROADMAP.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/ROADMAP.md) · [UI.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/UI.md) · [adr/0019](https://github.com/MrBiggleux/inkoi/tree/main/docs/adr)`,
  },
  {
    cle: 'D1.18',
    numero: 593,
    epique: 'D1',
    titre:
      "fix(editor): un bloc dépliant créé ouvert s'affiche fermé s'il est modifié avant la fin de son ouverture",
    taille: 'S',
    dependances: [],
    priorite: 'low',
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** S · **Priorité :** basse

## Contexte

Un bloc dépliant créé ouvert (\`open: true\`) s'affiche fermé s'il reçoit une modification avant que Tiptap ait fini de l'ouvrir. Vu à la relecture de la PR #589, reproduit sur \`main\` (\`611737f5\`) par un essai sur la vraie vue Tiptap, dans jsdom. **Pas observé dans l'application** : il faut une transaction qui touche le bloc dans le même tour d'exécution que sa création.

La cause est dans la vue de nœud de \`@tiptap/extension-details\` (3.32.1), que \`Toggle\` étend dans \`src/features/editor/blocks.tsx\` :

- à la création, un bloc ouvert est ouvert en différé : \`if (node.attrs.open) setTimeout(() => toggleDetailsContent())\`. Cet appel **inverse** l'état affiché au lieu de le fixer ;
- si une transaction modifie le bloc avant ce délai, \`update\` l'ouvre déjà (\`toggleDetailsContent({ setToValue: true })\`) ; le \`setTimeout\` passe ensuite et le referme.

Ce que l'on obtient alors :

| | classe \`is-open\` | \`aria-expanded\` | contenu | attribut \`open\` du document |
| --- | --- | --- | --- | --- |
| attendu | oui | \`true\` | visible | \`true\` |
| obtenu | non | \`false\` | masqué | \`true\` |

Le document et l'affichage ne disent plus la même chose, et le premier clic sur le bouton ne fait rien de visible : il ouvre le bloc, puis la transaction du clic écrit \`open: false\` et le referme. Il faut un second clic pour l'ouvrir.

Ce qui ne déclenche rien : aucune transaction avant le délai ; une transaction ailleurs dans la page ; une modification du bloc après le délai.

Cas où cela peut arriver, à vérifier : un contenu posé par \`setContent\` ou par une insertion (modèle, import, réponse de l'IA, collage) suivi aussitôt d'une transaction qui touche le bloc ; une mise à jour reçue d'un autre appareil pendant le chargement de la page.

## À faire

- [ ] Écrire l'essai qui échoue : bloc créé ouvert, une frappe dans le bloc avant le délai de Tiptap, puis attendre ; le bloc doit être affiché ouvert (classe, \`aria-expanded\`, contenu visible), et un seul clic doit le fermer
- [ ] Corriger dans la vue de \`Toggle\` (\`blocks.tsx\`), sans modifier \`node_modules\` : l'affichage suit toujours l'attribut \`open\` du nœud courant, quel que soit l'ordre entre la première mise à jour et l'ouverture différée
- [ ] Chercher dans l'application un chemin qui déclenche le défaut (ouverture d'une page, modèle, import, IA, synchronisation) et le noter dans la PR, même s'il n'y en a aucun
- [ ] Signaler le défaut aux auteurs de Tiptap si la dernière version l'a encore (décision de l'auteur)

## Critères d'acceptation

- [ ] Un bloc dépliant dont le document dit \`open: true\` est toujours affiché ouvert, et inversement
- [ ] Un seul clic sur le bouton ouvre ou ferme le bloc, en écriture comme en lecture seule
- [ ] Le compteur de tâches du bloc (PR #589) reste juste dans ce cas
- [ ] Critères communs (\`CLAUDE.md\`) : utilisable au clavier ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

- PR #589 (relecture du 3 décembre 2026), essai « bloc créé ouvert, case cochée avant que Tiptap ne l'ouvre » de \`src/features/editor/taskProgress.test.tsx\`, qui ne vérifie que le compte
- \`src/features/editor/blocks.tsx\` (\`Toggle\`, \`addNodeView\`, \`renderToggleButton\`)
- \`node_modules/@tiptap/extension-details/dist/index.js\` (vue de nœud : \`toggleDetailsContent\`, \`update\`)`,
  },
  {
    cle: 'D1.19',
    numero: 602,
    epique: 'D1',
    titre: 'perf(editor): transcrire un long enregistrement sans décoder tout le son en mémoire',
    taille: 'M',
    dependances: [],
    priorite: 'low',
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D1}} · **Phase :** 2 · **Taille :** M · **Priorité :** basse

## Contexte

Avant de transcrire, l'interface décode le fichier entier en mémoire (\`decodeToPcm\`, \`src/features/voice/decode.ts\`) : \`decodeAudioData\` rend tout le son en flottants 32 bits, à la fréquence du contexte audio et par voie, puis \`OfflineAudioContext\` le ramène à 16 kHz mono, et ce PCM part d'un bloc vers \`transcribe_run\`. La mémoire prise grandit donc avec la durée de l'enregistrement, quel que soit le poids du fichier.

Mesuré le 3 décembre 2026 sur un entretien fabriqué de 30 minutes (Apple M4 Pro, WebKit de Playwright, mêmes appels que \`decodeToPcm\`) :

| Fichier | Taille | Mémoire au plus haut du processus de contenu web |
| --- | --- | --- |
| M4A stéréo, 128 kb/s | 22 Mo | 1,6 Go |
| WAV mono 44,1 kHz | 160 Mo | 2,4 Go |
| WAV stéréo 44,1 kHz | 320 Mo | 3,4 Go |

Au repos, ce processus prend 115 Mo. En ajoutant l'envoi du PCM hors de la page, comme le fait l'application vers le moteur, le plus haut passe à 2,2 Go, 2,9 Go et 3,9 Go. Le décodage lui-même est rapide (une seconde) et le moteur reste à 1,4 Go avec le modèle \`small\`.

Par extrapolation, non mesurée : un WAV stéréo de deux heures demanderait de l'ordre de 14 Go. Sur une machine de 8 Go, ou pour une longue réunion, la page risque d'être tuée ou la transcription d'échouer.

**Pas mesuré** : l'application elle-même (WKWebView du système, WebView2, WebKitGTK), ni un échec réel par manque de mémoire.

## À faire

- [ ] Mesurer dans l'application, sous macOS au moins, pour confirmer l'ordre de grandeur
- [ ] Borner la mémoire du décodage pour qu'elle ne dépende plus de la durée. Pistes, à choisir :
  - décoder par tranches dans la page (découpe du fichier pour les formats qui s'y prêtent) et envoyer le PCM au moteur au fil de l'eau ;
  - décoder dans le cœur Rust, en flux, directement en 16 kHz mono (attention aux formats que la WebView sait lire aujourd'hui : Opus/WebM, M4A, MP3, WAV, Ogg, FLAC) ;
  - à défaut, refuser proprement au-delà d'une durée, avec un message qui le dit, plutôt que d'échouer
- [ ] Ne pas garder en mémoire à la fois le fichier, le son décodé et le PCM plus longtemps que nécessaire
- [ ] Si la mémoire manque malgré tout : une erreur structurée et traduite, jamais une page blanche

## Fini quand

- [ ] Transcrire un WAV stéréo de deux heures garde la mémoire de l'interface sous une borne fixée dans l'issue (à décider après mesure), ou est refusé avec un message clair
- [ ] La transcription d'un enregistrement court donne le même texte qu'avant
- [ ] La mesure avant et après figure dans la PR`,
  },
  {
    cle: 'D2.1',
    numero: 84,
    epique: 'D2',
    titre: 'feat(ui): bibliothèque de carnets en étagère',
    taille: 'L',
    dependances: ['D0.3', 'D1.1'],
    contexte: 'Maquettes : `docs/design/maquettes/captures/a-light-bibliotheque.webp`.',
    aFaire: [
      'Étagère : couverture, tranche, élastique, marque-page, cadenas du journal',
      'Grille de couvertures ou liste, tri, épinglés, filtres par type',
      'Miniatures du contenu pour les pages récentes',
    ],
    criteres: ['Fluide avec 500 carnets (virtualisation)', 'Navigable au clavier'],
  },
  {
    cle: 'D2.2',
    numero: 85,
    epique: 'D2',
    titre: 'feat(ui): éditeur de couverture et miniature de la dernière page',
    taille: 'M',
    dependances: ['D2.1'],
    contexte: "Les carnets n'ont pas de couverture aujourd'hui.",
    aFaire: [
      'Couleurs du thème, motifs (lin, pointillés, vagues, carreaux), image importée, couverture dessinée au stylet',
      'Miniature de la dernière page, générée à la demande et mise en cache',
    ],
    criteres: ['Aucune couleur en dur, couvertures lisibles en contraste élevé'],
  },
  {
    cle: 'D2.3',
    numero: 86,
    epique: 'D2',
    titre: 'feat(ui): dossiers personnalisables',
    taille: 'M',
    dependances: ['D0.3'],
    contexte: 'Maquette : `a-light-dossier.webp`.',
    aFaire: [
      'Couleur, icône ou emoji, image de bannière',
      "Vue grille (pochettes) ou liste, épinglés d'abord, tri",
    ],
    criteres: ['Réglages gardés par dossier et synchronisés'],
  },
  {
    cle: 'D2.4',
    numero: 87,
    epique: 'D2',
    titre: "feat(ui): animation d'ouverture d'un carnet",
    taille: 'S',
    dependances: ['D2.1'],
    contexte: 'La couverture devient la page ouverte.',
    aFaire: ['Élément partagé Motion (`layoutId`)', 'Retour à la bibliothèque animé'],
    criteres: ['Coupée par « réduire les animations »'],
  },
  {
    cle: 'D2.5',
    numero: 220,
    epique: 'D2',
    titre: 'feat(ui): hauteur de la couverture et titre sur la couverture',
    taille: 'S',
    dependances: [],
    contexte:
      "La couverture d'une page a une hauteur fixe et le titre s'affiche dessous : sur un petit écran, l'en-tête prend beaucoup de place avant le contenu. Ajoutée le 14 novembre 2026 à la demande de l'auteur.",
    aFaire: [
      'Hauteur au choix (basse, moyenne par défaut, haute), enregistrée avec la couverture',
      'Option « Titre sur la couverture » : icône, titre et informations posés en bas du bandeau, sur un voile lisible',
      "Menu « Disposition » dans la barre d'actions de la couverture ; textes de la couverture dans les trois langues",
    ],
    criteres: [
      'Les pages existantes gardent leur apparence',
      'Titre lisible sur toutes les couvertures, contraste élevé compris',
    ],
  },
  {
    cle: 'D3.1',
    numero: 88,
    epique: 'D3',
    titre: 'feat(ui): accueil personnel en widgets',
    taille: 'L',
    dependances: ['D2.1'],
    contexte: 'Maquette : `a-light-accueil.webp` (structure bento).',
    aFaire: [
      'Widgets : récents, épinglés, page du jour, citation ou image du jour, tâches du jour, habitudes, « il y a un an » (quand le journal existera)',
      'Ajouter, retirer, réorganiser (dnd-kit, clavier)',
      'Accueil au démarrage (réglable)',
    ],
    criteres: ['Accueil affiché en moins de 800 ms au démarrage'],
  },
  {
    cle: 'D4.1',
    numero: 89,
    epique: 'D4',
    titre: 'feat(ui): panneau Apparence pour un carnet, un dossier ou une page',
    taille: 'M',
    dependances: ['D0.3', 'F4.1'],
    contexte: 'Personnalisation par objet (ADR 0010, couche 3).',
    aFaire: [
      'Police, papier, accent, largeur de page, fond',
      "Variables CSS locales au conteneur de l'objet",
      'Ignorée pour les couleurs en contraste élevé',
    ],
    criteres: ['Deux carnets voisins ont chacun leur apparence'],
  },
  {
    cle: 'D4.2',
    numero: 90,
    epique: 'D4',
    titre: 'feat(ui): polices manuscrites et de journal embarquées',
    taille: 'S',
    dependances: [],
    contexte: 'Polices hors ligne, sous licence OFL (DESIGN §4).',
    aFaire: [
      'Choisir et vérifier les licences (Caveat, Kalam, Patrick Hand, Literata, Fraunces…)',
      'Embarquer en `woff2`, sans requête réseau',
    ],
    criteres: ['Licences notées dans `THIRD_PARTY.md`'],
    priorite: 'low',
  },
  {
    cle: 'D4.3',
    numero: 91,
    epique: 'D4',
    titre: 'feat(ui): autocollants, washi tapes et tampons',
    taille: 'L',
    dependances: ['D4.1'],
    contexte: 'Décorations pour le journal, le bullet journal et les carnets.',
    aFaire: [
      'Bibliothèque de base en SVG recolorable par les jetons',
      'Import PNG ou SVG (SVG assaini)',
      'Poser, déplacer, pivoter, redimensionner dans les documents et les carnets',
    ],
    criteres: ['Aucun SVG importé ne peut exécuter de script (test)'],
  },
  {
    cle: 'D4.4',
    numero: 92,
    epique: 'D4',
    titre: 'feat(ui): packs de thèmes et de papiers importables et exportables',
    taille: 'M',
    dependances: ['F4.3'],
    contexte: 'Partager une apparence complète (reprend la bibliothèque de thèmes de #8).',
    aFaire: [
      'Format pack : JSON + ressources (papiers, autocollants, polices libres)',
      'Plusieurs thèmes personnels : renommer, dupliquer',
    ],
    criteres: ['Un pack exporté puis importé redonne le même rendu'],
  },
  {
    cle: 'D4.5',
    numero: 287,
    epique: 'D4',
    titre: 'feat(page): description de page entre le titre et le contenu',
    taille: 'M',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D4}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026) : comme dans Notion, chaque page peut avoir une description sous le titre, en texte enrichi (Markdown), affichée ou masquée au choix.

## À faire

- [ ] Champ \`description\` (Markdown) dans les métadonnées de page, migration et sync
- [ ] Éditeur léger sous le titre (gras, italique, liens, code), bouton « Ajouter une description », menu « Masquer la description »
- [ ] Reprise depuis Notion (description des bases), exports, recherche
- [ ] Moteur démo

## Critères d'acceptation

- [ ] Description gardée après redémarrage et synchronisée
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D4.6',
    numero: 290,
    epique: 'D4',
    titre: "feat(page): catalogue complet d'emojis et icônes personnelles",
    taille: 'M',
    dependances: [],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D4}} · **Phase :** 2 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026) : le choix d'icône de page ne propose que 36 emojis. Il faut le catalogue complet, avec recherche, et la possibilité d'ajouter ses propres icônes (images).

## À faire

- [ ] Sélecteur : catégories, recherche dans les trois langues (emojibase déjà chargé pour \`:\`), récents, teinte de peau
- [ ] Icônes personnelles : image importée (PNG, JPEG, SVG assaini), réduite, gardée en pièce jointe, bibliothèque réutilisable
- [ ] Icône image partout où l'icône d'une page s'affiche (arbre, onglets, liens, recherche)

## Critères d'acceptation

- [ ] Utilisable au clavier
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'D4.7',
    numero: 663,
    epique: 'D4',
    titre: 'feat(decor): importer des collections de stickers (zips, rangement, recherche)',
    taille: 'L',
    dependances: ['D4.3', 'D4.4'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{D4}} · **Phase :** 2 · **Taille :** L · **Priorité :** moyenne
**Dépend de :** {{D4.3}}, {{D4.4}}

## Contexte

Les boutiques de stickers numériques vendent des zips de centaines de PNG transparents, rangés par couleur puis par type. Cas réel de l'auteur : cinq zips, **1 722 images** (10 couleurs × 168, plus des titres), 24 Mo, plus 31 grandes planches inutiles à l'import (46 Mo).

« Mes images » ({{D4.3}}, {{D4.4}}) ne le permet pas :

- l'import se fait **une image à la fois** (\`DecorPicker.tsx\`, \`<input type="file">\` sans \`multiple\`) ;
- la bibliothèque s'arrête à **200 images** (\`MAX_LIBRARY_IMAGES\`), en silence ;
- elle est une **grille plate**, sans classement ni recherche, et toutes ses vignettes sont montées d'un coup ;
- l'autre voie, un \`.inkoi-pack\` (200 images, 30 Mo décompressés), **remplace le thème** de l'utilisateur même quand le pack ne contient que des images (\`parseTheme(undefined)\` rend le thème par défaut, puis \`chooseTheme\`).

## À faire

- **Import en nombre** : plusieurs images, ou un ou plusieurs \`.zip\`, en une fois. Un dossier entier seulement si les trois WebView le permettent sans nouveau greffon.
- **Aperçu avant d'importer** : les dossiers du zip avec leur nombre d'images, chacun cochable (les planches se décochent), le nom de la collection modifiable.
- **Rangement** : une collection par import, et des étiquettes tirées du chemin des dossiers (ici la couleur et le type), sans rien de propre à un vendeur. \`__MACOSX\`, \`.DS_Store\`, les fichiers cachés et ce qui n'est pas une image sont ignorés ; les noms accentués en NFD (zips de macOS) et les noms de dossiers irréguliers (\`Icone\` / \`Icones\`, \`Forme\` / \`Formes\`) ne font pas deux groupes.
- **Sélecteur** : filtre par collection et par étiquette, recherche sans tenir compte des accents ni de la casse, grille virtualisée (\`@tanstack/react-virtual\`, déjà là). Renommer et retirer une collection entière.
- **Plafond relevé** : 5 000 images au moins. Au-delà, l'import le dit avant de commencer ; plus jamais de coupe silencieuse.
- **Import long** : réduction à 800 px par lots, avancement affiché, annulation possible, interface utilisable pendant ce temps. Une image illisible est comptée et dite, elle n'arrête pas le reste. Un arrêt en cours de route ne laisse pas d'images enregistrées hors de la bibliothèque.
- **Réimport** du même zip : pas de doublons.
- **Pack sans thème** : un \`.inkoi-pack\` dont \`pack.json\` n'a pas de thème garde le thème en place. Un pack avec thème l'applique comme aujourd'hui.
- **Export d'un pack** : ne plus couper en silence à 200 images. Les collections importées d'un zip n'y entrent pas par défaut (elles sont souvent sous licence personnelle).

## Critères d'acceptation

- [ ] 1 700 images fabriquées, en zips de même forme que le cas réel, s'importent en une fois et se retrouvent par couleur, par type et par recherche
- [ ] Ouverture du sélecteur, filtre et défilement mesurés à 200 puis à 5 000 images
- [ ] Une bibliothèque existante garde ses images, et les décorations posées restent, même après le retrait de leur collection
- [ ] Les images de la bibliothèque restent citées (\`citations\`) : jamais proposées au nettoyage des pièces jointes
- [ ] Zip piégé (tailles annoncées, nombre de fichiers, chemins en \`../\`) refusé proprement ; SVG toujours assainis
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues ; moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Hors périmètre

- Synchroniser la bibliothèque entre appareils : \`decor.library\` est un réglage local. Les images posées sur une page suivent déjà la page.
- Choisir une page d'un PDF comme modèle de page de carnet.
- Embarquer des stickers du commerce : aucun n'entre dans le dépôt, les essais se font sur des images fabriquées.`,
  },
  {
    cle: 'B1.1',
    numero: 93,
    epique: 'B1',
    titre: 'perf(core): données de référence et exemple cargo perf',
    taille: 'M',
    dependances: [],
    contexte: "Aucune mesure aujourd'hui (ADR 0007).",
    aFaire: [
      'Générateur déterministe : 5 000 pages, document de 2 000 blocs, carnet de 200 pages, base de 20 000 lignes, 30 000 liens',
      '`cargo run --release -p notylus-core --example perf -- --generate|--run`',
      'Outil de mesure de la latence du trait (mode développeur)',
    ],
    criteres: ['Mesures de référence publiées dans la PR et dans `docs/PERFORMANCE.md`'],
    domaines: ['core'],
    etiquettes: ['type: perf'],
  },
  {
    cle: 'B1.2',
    numero: 94,
    epique: 'B1',
    titre: 'refactor(core): contenu de page typé et versionné, types TypeScript générés',
    taille: 'L',
    dependances: ['B1.1'],
    contexte: 'Le contenu est un JSON opaque (ADR 0003 §1).',
    aFaire: [
      '`PageContent` par type, `schema` par contenu, `Unknown` conservé tel quel',
      'Génération des types TS (`specta` ou `ts-rs`, à arbitrer dans la PR), vérifiée en CI',
      'Format de synchronisation versionné',
    ],
    criteres: ["Un `kind` inconnu n'est jamais réécrit (test)", 'Types TS à jour (CI)'],
  },
  {
    cle: 'B1.3',
    numero: 95,
    epique: 'B1',
    titre: 'perf(core): pool de connexions SQLite et commandes asynchrones',
    taille: 'M',
    dependances: ['B1.1'],
    contexte: 'Une seule connexion derrière un `Mutex`, commandes synchrones sur le fil principal.',
    aFaire: [
      'Pool WAL (une écriture, plusieurs lectures)',
      'Commandes lourdes en `async` + `spawn_blocking`',
    ],
    criteres: ["Aucune commande ne bloque l'interface plus de 16 ms (mesure)"],
    etiquettes: ['type: perf'],
  },
  {
    cle: 'B2.1',
    numero: 96,
    epique: 'B2',
    titre: 'feat(core): relations indexées et rétroliens instantanés',
    taille: 'M',
    dependances: ['B1.2'],
    contexte:
      'Les rétroliens relisent tous les documents à chaque modification (`pageLinks.tsx:198-245`).',
    aFaire: [
      "Table `links` remplie à l'écriture, dans la même transaction",
      'Commande `links_backlinks`, interface branchée dessus',
    ],
    criteres: ['Rétroliens < 5 ms sur 5 000 pages (perf)'],
  },
  {
    cle: 'B2.2',
    numero: 97,
    epique: 'B2',
    titre: 'feat(core): lignes des bases dans une table dédiée',
    taille: 'L',
    dependances: ['B1.2'],
    contexte: 'Les lignes vivent dans le JSON de la page (reprend la partie stockage de #15).',
    aFaire: [
      'Table `db_rows`, migration des bases existantes',
      'Filtres et tris lourds en SQL, vues interactives inchangées',
      'Suite de cas partagée TS / Rust pour les filtres',
    ],
    criteres: [
      'Base de 20 000 lignes : filtre ou tri < 100 ms',
      'Aucune perte à la migration (fixture v0.1)',
    ],
  },
  {
    cle: 'B2.3',
    numero: 98,
    epique: 'B2',
    titre: 'feat(core): tâches matérialisées, agenda et rappels côté Rust',
    taille: 'M',
    dependances: ['B2.2'],
    contexte:
      "L'agenda charge toutes les bases toutes les 30 s ; les rappels ne sonnent que l'application ouverte (reprend la partie bureau de #19).",
    aFaire: [
      'Table `tasks` : lignes datées, cases à cocher des documents (plus tard : puces du bullet journal)',
      'Rappels calculés et notifiés côté Rust',
      'Icône dans la zone de notification et démarrage avec la session (réglables)',
    ],
    criteres: [
      'Un rappel sonne application fermée (fenêtre fermée, processus en zone de notification)',
    ],
  },
  {
    cle: 'B2.4',
    numero: 5,
    epique: 'B2',
    titre: 'feat: recherche plein texte avec extraits',
    taille: 'M',
    dependances: ['B1.2'],
    contexte: 'La palette ne cherche que dans les titres.',
    aFaire: [
      'FTS5 `unicode61 remove_diacritics 2`, indexation par bloc',
      'Commande `search` (bm25, `snippet()`)',
      'Palette : extraits surlignés, ouverture au bon bloc',
    ],
    criteres: ['< 50 ms pour 50 résultats sur 5 000 pages', 'Recherche insensible aux accents'],
    domaines: ['storage', 'ui'],
  },
  {
    cle: 'B2.5',
    numero: 99,
    epique: 'B2',
    titre: 'feat(ui): dossiers intelligents',
    taille: 'M',
    dependances: ['B2.4', 'D0.3'],
    contexte: 'Filtres enregistrés affichés comme des dossiers.',
    aFaire: [
      'Critères : étiquettes, type, dates, texte',
      'Affichage dans la barre latérale et la bibliothèque',
    ],
    criteres: ['Mise à jour immédiate quand une page change'],
    domaines: ['ui'],
  },
  {
    cle: 'B2.6',
    numero: 163,
    epique: 'B2',
    titre: 'feat(database): contenu riche des cartes, éditeur à blocs et commande « / »',
    taille: 'L',
    dependances: ['B2.2'],
    contexte:
      "Le détail d'une ligne n'a qu'un champ « Notes » en texte brut (`Row.notes`) : pas de commande `/` dans une carte de kanban, donc ni blocs des connecteurs (ticket Jira, puis issue GitHub {{C3.4}}), ni cases à cocher, rappels ou mentions. Le contenu vit dans la table des lignes de {{B2.2}} et n'est chargé qu'à l'ouverture de la carte (ADR 0007).",
    aFaire: [
      'Colonne `content` (JSON ProseMirror) dans `db_rows` ; migration sans perte de `notes` en paragraphes, en transaction, après la sauvegarde automatique',
      "Panneau de détail d'une ligne : l'éditeur des documents avec toute la commande `/` (blocs des connecteurs compris), à la place du champ « Notes »",
      'Ouverture de la carte en pleine page, et retour au tableau',
      'Aperçu sur la carte du kanban : avancement des cases à cocher, pastille du ticket lié (Jira, puis GitHub)',
      'Contenu des lignes dans la recherche plein texte ({{B2.4}}) et les rétroliens ({{B2.1}})',
      'Contenu des lignes dans les exports (Markdown, HTML, PDF, Word) et la synchronisation',
    ],
    criteres: [
      "Les notes de la v0.1 se retrouvent à l'identique dans le contenu (test sur une base v0.1 réelle)",
      'Base de 20 000 lignes : ouverture du tableau inchangée, contenu chargé à la demande (mesure avant / après)',
      'Un ticket Jira inséré par `/` dans une carte s’affiche et se met à jour comme dans un document',
    ],
    priorite: 'medium',
    domaines: ['storage', 'editor'],
  },
  {
    cle: 'B2.7',
    numero: 520,
    epique: 'B2',
    titre:
      'feat(core): recherche insensible aux caractères spéciaux (œ, đ, ß, apostrophes, tirets), partout',
    taille: 'M',
    dependances: [],
    priorite: 'medium',
    domaines: ['core'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B2}} · **Phase :** 3 · **Taille :** M · **Priorité :** moyenne

## Contexte

Demande de l'auteur (30 novembre 2026) : une recherche insensible à la casse, aux accents et aux caractères spéciaux, partout.

Aujourd'hui la recherche ignore la casse et les accents qui se décomposent (é, ç, č, š, ž) : \`normalize\` dans le cœur (\`crates/inkoi-core/src/database.rs\`), l'index plein texte (\`unicode61 remove_diacritics 2\`), \`foldText\` dans l'interface (\`src/lib/searchText.ts\`). Mais les lettres qui ne se décomposent pas ne se replient pas, ce que la relecture de la PR #517 a relevé sur les langues de l'auteur :

| Saisie | Titre non trouvé |
| --- | --- |
| \`coeur\`, \`oeuvre\` | Cœur, Œuvre |
| \`dorde\` | Đorđe |
| \`aero\` | Ærø |
| \`strasse\` | Straße |
| \`lodz\`, \`kobenhavn\` | Łódź, København |
| \`fi\` | ﬁnances (ligature) |

S'y ajoute que la règle est recopiée une douzaine de fois dans l'interface (\`.normalize('NFD')\` dans \`MoveDialog.tsx\`, \`tree.ts\`, \`RelationCell.tsx\`, \`database/ops.ts\`, \`ProjectView.tsx\`, \`icons/catalog.ts\`, \`recipes/cooking.ts\`…), avec des variantes : deux écrans ne trouvent pas toujours la même chose.

## À faire

- [ ] Une règle de repli, écrite une fois dans le cœur et une fois dans l'interface, tenue égale par une suite partagée (comme \`row_search_cases.json\`) : casse, accents, et table des lettres qui ne se décomposent pas (œ → oe, æ → ae, ß → ss, đ → d, ł → l, ø → o, ligatures ﬁ ﬂ, digrammes ǆ ǉ ǌ, formes de pleine chasse)
- [ ] À décider pour le serbe latin : « đ » trouvé par « d » seulement, ou aussi par « dj » (Đorđe / Djordje)
- [ ] Caractères spéciaux : apostrophes droite et courbe, traits d'union et tirets, espaces insécables, guillemets ; une saisie sans eux trouve le texte qui les porte, et l'inverse (« aujourd hui », « porte-monnaie » / « porte monnaie »)
- [ ] Index plein texte du cœur (\`search\`, \`row_title_search\`) : le repli se fait avant l'indexation et sur la requête, puisque \`unicode61\` ne connaît pas cette table ; migration et rattrapage en transaction, après la sauvegarde automatique, mesurés sur la base de référence (ADR 0007)
- [ ] Interface : remplacer les copies de \`.normalize('NFD')\` par la fonction commune (arbre des pages, déplacement, palette, « [[ », « / », relations, filtres et tris des bases, bibliothèque, icônes, recettes)
- [ ] Le surlignage d'un résultat tombe au bon endroit quand le texte trouvé n'a pas la longueur de la saisie (« coeur » dans « Cœur »)
- [ ] Les écritures non latines gardent leurs signes (devanagari, arabe vocalisé, grec : comportement de la PR #517)

## Critères d'acceptation

- [ ] Chaque ligne du tableau ci-dessus est trouvée, dans la recherche globale, dans « [[ » et dans le filtre d'une base (suite partagée cœur et interface)
- [ ] Le tri des bases ne change pas : seul ce qui cherche est concerné, pas l'ordre affiché
- [ ] Première ouverture après la mise à jour sous la cible du démarrage ; aucune régression mesurée de la recherche sur 5 000 pages et une base de 20 000 lignes
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur ni valeur en dur ; utilisable au clavier ; textes dans les trois langues ; moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

[ROADMAP.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/ROADMAP.md) · [ARCHITECTURE.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/ARCHITECTURE.md) · [adr/0006 et 0007](https://github.com/MrBiggleux/inkoi/tree/main/docs/adr)`,
  },
  {
    cle: 'B3.1',
    numero: 100,
    epique: 'B3',
    titre: 'feat(sync): format du coffre v2 et documentation',
    taille: 'L',
    dependances: ['B1.2'],
    contexte: 'Format v1 à la page, couplé au JSON de `Page` (ADR 0005).',
    aFaire: [
      'Journal de mises à jour Yjs chiffrées par appareil + instantanés, compactage',
      'Chiffrement et écriture par appareil conservés',
      '`docs/SYNC-FORMAT.md`',
    ],
    criteres: [
      "Tests d'intégration repris et étendus (deux appareils, compactage, fichier incomplet)",
    ],
  },
  {
    cle: 'B3.2',
    numero: 101,
    epique: 'B3',
    titre: 'feat(editor): documents en Yjs',
    taille: 'L',
    dependances: ['B3.1'],
    contexte: "Fusion bloc par bloc dans l'éditeur.",
    aFaire: [
      'Extension TipTap Collaboration (`y-prosemirror`), annuler et rétablir partagés',
      "`yrs` côté cœur, JSON ProseMirror dérivé pour l'index, les relations et les exports",
    ],
    criteres: [
      "Deux modifications concurrentes d'un même document fusionnent sans copie en conflit",
      'Exports inchangés (tests existants)',
    ],
    domaines: ['editor', 'storage'],
  },
  {
    cle: 'B3.3',
    numero: 102,
    epique: 'B3',
    titre: 'feat(sync): migration v1 vers v2 sans perte',
    taille: 'M',
    dependances: ['B3.2'],
    contexte: 'Passage des coffres existants au format 2.',
    aFaire: [
      'Premier passage v2 : chaque page devient une mise à jour initiale',
      'Un appareil v1 voit « format 2 » et demande la mise à jour, sans écraser',
    ],
    criteres: ['Coffre v1 réel migré sans perte (test)'],
  },
  {
    cle: 'B3.4',
    numero: 592,
    epique: 'B3',
    titre:
      "fix(editor): un bloc déplacé sur un appareil garde ce qui s'y tape au même moment sur un autre",
    taille: 'M',
    dependances: ['B3.2'],
    priorite: 'medium',
    domaines: ['editor', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** {{B3.2}}

## Contexte

Trouvé à la relecture de la PR #589 (imbrications de blocs), le 3 décembre 2026.

Dans un document synchronisé, déplacer un bloc est, pour Yjs, une suppression suivie d'une insertion : le bloc déplacé est un nouvel élément. Si un autre appareil tape dans ce même bloc avant d'avoir reçu le déplacement, sa frappe atterrit dans l'élément supprimé et disparaît à la fusion. Les deux appareils finissent sur le même document, valide, mais sans le texte tapé. Rien ne le signale.

Le défaut n'est pas né avec la PR #589 : le glisser-déposer d'un bloc au premier niveau l'avait déjà. Elle ajoute des gestes qui déplacent (Tab et Maj + Tab hors des listes, glisser dans un conteneur, monter et descendre par la poignée), donc des occasions de plus.

Rejoué par un essai, deux éditeurs sur deux documents Yjs :

1. Les deux appareils ont \`encadré(« Encadré »)\`, \`« Texte »\`, \`« Fin »\`.
2. Appareil A : curseur dans « Texte », Tab. Le paragraphe entre dans l'encadré.
3. Appareil B, avant l'échange : ajoute « modifié » à la fin de « Texte ».
4. Échange des mises à jour dans les deux sens.
5. Les deux appareils affichent \`encadré(« Encadré », « Texte »)\` : « modifié » est perdu.

## À faire

- [ ] Choisir l'approche et l'écrire (ADR 0005 à compléter si elle change ce qui est synchronisé) : déplacement qui garde l'élément Yjs, ou report de la frappe perdue dans le bloc déplacé à la fusion, ou à défaut copie de ce qui a été tapé à côté du bloc avec un avertissement
- [ ] Couvrir tous les gestes qui déplacent un bloc : glisser-déposer, Tab et Maj + Tab, monter et descendre par la poignée, « Transformer »
- [ ] Vérifier le même cas dans le cœur (\`yrs\`) pour un déplacement fait par une écriture hors éditeur (page fermée, import, version restaurée)

## Critères d'acceptation

- [ ] L'essai ci-dessus passe : après l'échange, « Texte modifié » est dans l'encadré sur les deux appareils
- [ ] Même garantie pour une frappe faite sur l'appareil qui déplace, et pour deux déplacements concurrents du même bloc (un seul exemplaire du bloc, aucun texte perdu)
- [ ] Un appareil d'une version d'avant lit et réécrit le document sans perte (ADR 0020 §7)
- [ ] Aucune régression de mesure sur le document de 2 000 blocs (ADR 0007)
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues ; moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

- \`src/features/editor/nestingSync.test.ts\` (essais de synchronisation des imbrications), \`src/features/editor/nestingKeys.ts\`, \`src/features/editor/blockDrag.ts\`, \`src/features/editor/collab.ts\`
- [adr/](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/) : 0005 (synchronisation), 0020`,
  },
  {
    cle: 'B3.5',
    numero: 606,
    epique: 'B3',
    titre:
      'fix(editor): une frappe reportée dans un bloc déplacé survit à la réunion de ce bloc avec le précédent',
    taille: 'M',
    dependances: [],
    priorite: 'low',
    domaines: ['editor', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** basse
**Dépend de :** #592

## Contexte

Limite écrite à la fusion de la PR #604 (issue #592), acceptée le 6 décembre 2026.

Depuis #592, une frappe faite dans un bloc qu'un autre appareil déplace au même moment est reportée dans le bloc déplacé. Si l'auteur du déplacement réunit ensuite ce bloc au précédent (Retour arrière en tête du bloc), sans avoir reçu le report, la frappe est perdue. Sans l'extension de #592, elle restait seule dans l'ancien emplacement.

C'est la limite de Yjs sur la réunion de deux paragraphes : le texte joint est réécrit, et ce qui arrive ensuite dans l'ancien bloc part avec lui. Le report la rend visible.

Rejoué par un essai, deux appareils, dans les deux ordres d'identifiants :

1. Les deux appareils ont \`« Début »\`, \`encadré(« Texte »)\`, \`« Fin »\`.
2. Appareil B : dépose « Texte » en fin de page.
3. Appareil A : ajoute « tapé » à la fin de « Texte », puis reçoit le déplacement de B. Sa frappe est reportée dans le bloc neuf et quitte l'encadré.
4. Appareil B, sans rien recevoir : curseur en tête de « Texte », Retour arrière. Le bloc rejoint « Fin ».
5. Échange dans les deux sens : \`« Début »\`, \`encadré(paragraphe vide)\`, \`« FinTexte »\`. « tapé » est perdu.

Fréquence : environ 1 % des suites tirées au hasard quand ce geste fait partie des gestes tirés (53 sur 5 040 à la relecture).

## À faire

- [ ] Choisir l'approche et l'écrire dans l'ADR 0005 : suivre une réunion de paragraphes comme un déplacement du texte joint, ou ne retirer la frappe de l'ancien bloc qu'une fois le report reçu par l'auteur du déplacement, ou autre
- [ ] Couvrir aussi la réunion par Suppr en fin du bloc précédent
- [ ] Même règle dans le cœur (\`yrs\`) et dans l'éditeur

## Critères d'acceptation

- [ ] L'essai « limite » devient un essai de garantie : après l'échange, « tapé » est présent une fois, dans les deux ordres d'identifiants
- [ ] La recherche aléatoire avec Retour arrière en tête de bloc ne trouve plus de suite où la branche perd ce que l'éditeur sans l'extension garde
- [ ] Aucune régression de mesure sur le document de 2 000 blocs (ADR 0007)
- [ ] Critères communs (\`CLAUDE.md\`) : aucune régression des fonctions du README ; vérifications locales vertes

## Références

- \`src/features/editor/blockMoves.ts\`, \`crates/inkoi-core/src/ymove.rs\` (le cœur et l'éditeur donnent la même fusion : cas partagés dans \`crates/inkoi-core/tests/fixtures/ymove_cases.json\`)
- Essai qui fixe la limite, dans \`src/features/editor/blockMoves.test.ts\`, « limites connues » : « limite : une frappe reportée, puis le bloc joint au précédent par l’auteur du déplacement : elle est perdue »
- [ADR 0005](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/0005-synchronisation-crdt.md), limite « Une frappe reportée, puis le bloc joint au précédent par l'auteur du déplacement »
- PR #604 (issue #592), section « Quatrième relecture »`,
  },
  {
    cle: 'B3.6',
    numero: 607,
    epique: 'B3',
    titre:
      "fix(editor): le bloc d'un doublon réglé n'est pas perdu quand l'exemplaire gagnant est un élément de liste",
    taille: 'M',
    dependances: [],
    priorite: 'low',
    domaines: ['editor', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** basse
**Dépend de :** #592

## Contexte

Limite écrite à la fusion de la PR #604 (issue #592), acceptée le 6 décembre 2026.

Quand deux appareils déplacent le même bloc, un exemplaire gagne et l'autre appareil retire le sien. Si l'auteur du gagnant dépose ensuite le bloc dans un conteneur que l'autre appareil vient de supprimer, l'appareil qui a retiré son exemplaire repose le bloc en entier (\`wonOver\` / \`won_over\`). Cette repose ne se fait pas quand l'exemplaire gagnant est un élément de liste : le bloc n'existe plus nulle part. Sans l'extension de #592, l'exemplaire du perdant serait resté.

Le mécanisme : sorti de son élément de liste, le paragraphe est réécrit sur place ; la source arrivée morte est un texte resté là, et \`lostRoots\` / \`lost_roots\` ne descend que dans les éléments, donc la repose en entier ne repose rien.

Rejoué par un essai, deux appareils (A = client 2, B = client 1) :

1. Les deux appareils ont \`« Début »\`, \`« Texte »\`, \`liste(« Un »)\`, \`« Fin »\`, \`encadré(« Encadré »)\`, \`« Bas »\`.
2. A dépose « Texte » en fin de liste ; B le dépose avant « Bas » ; échange. L'exemplaire de la liste gagne, B retire le sien.
3. B supprime l'encadré. A, sans rien recevoir, dépose « Texte » dans l'encadré.
4. Échange : \`« Début »\`, \`liste(« Un », élément vide)\`, \`« Fin »\`, \`« Bas »\`. « Texte » est perdu.

À trois appareils, même perte quand le gagnant est celui qui a déposé dans la liste. Le cas n'est sorti dans aucun des tirages aléatoires de la relecture (2 400 graines par configuration).

## À faire

- [ ] Reposer aussi un texte réécrit sur place quand il est l'exemplaire gagnant arrivé mort, et écrire la règle dans l'ADR 0005
- [ ] Mesurer ce que cela change au cas voisin (un bloc supprimé exprès qui revient) : la règle l'étend aux éléments de liste
- [ ] Même règle dans le cœur (\`yrs\`) et dans l'éditeur ; fusion partagée mise à jour

## Critères d'acceptation

- [ ] L'essai « limite » devient un essai de garantie : « Texte » est présent une fois après l'échange, à deux appareils dans les deux ordres et à trois appareils dans les six
- [ ] L'élément de liste vide laissé derrière est retiré ou gardé de façon écrite
- [ ] La recherche aléatoire ne trouve aucune suite où la branche perd ce que l'éditeur sans l'extension garde
- [ ] Critères communs (\`CLAUDE.md\`) : aucune régression des fonctions du README ; vérifications locales vertes

## Références

- \`src/features/editor/blockMoves.ts\`, \`crates/inkoi-core/src/ymove.rs\` (le cœur et l'éditeur donnent la même fusion : cas partagés dans \`crates/inkoi-core/tests/fixtures/ymove_cases.json\`)
- Essai qui fixe la limite, dans \`src/features/editor/blockMoves.test.ts\`, « limites connues » : « limite : l’exemplaire gagnant, un élément de liste, déposé dans un encadré supprimé par l’autre : le bloc est perdu »
- [ADR 0005](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/0005-synchronisation-crdt.md), limite « Exemplaire gagnant arrivé mort après un doublon »
- PR #604 (issue #592), section « Quatrième relecture »`,
  },
  {
    cle: 'B3.7',
    numero: 608,
    epique: 'B3',
    titre:
      "fix(editor): une frappe entre deux blocs voisins échangés puis remis en place n'est pas perdue",
    taille: 'M',
    dependances: [],
    priorite: 'low',
    domaines: ['editor', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** basse
**Dépend de :** #592

## Contexte

Limite écrite à la fusion de la PR #604 (issue #592), acceptée le 6 décembre 2026. Trouvée par la recherche aléatoire de la quatrième relecture (graine 215) ; elle existait avant.

Monter ou descendre un bloc par la poignée échange deux voisins en réécrivant leurs textes sur place. Quand un appareil échange deux paragraphes, tape dans l'un, les remet en place puis dépose l'autre ailleurs, pendant que le second appareil a déposé le premier au même endroit, la frappe part avec un texte que le report ne suit plus. Sans l'extension de #592, elle reste.

Rejoué par un essai, deux appareils (A = client 3, B = client 2) :

1. Les deux appareils ont \`« Un »\`, \`« Deux »\`, \`liste(« Liste »)\`, \`« Trois »\`.
2. B monte « Deux » (il passe avant « Un »).
3. A dépose « Un » en fin de liste ; A reçoit B.
4. B tape « b0 » à la fin de « Un », redescend « Deux », puis dépose « Deux » en fin de liste.
5. Échange : \`liste(« Liste », « Deux », « Un »)\`, \`« Trois »\`. « b0 » est perdu.

Dans l'autre ordre d'identifiants (A = 2, B = 3), rien n'est perdu. Fréquence : 2 des 14 pertes relevées par les tirages aléatoires de la PR #604 (7 200 suites).

## À faire

- [ ] Suivre une suite d'échanges sur place (le texte d'un bloc passé par deux échanges reste lié à sa source), ou écrire pourquoi ce n'est pas fait
- [ ] Même règle dans le cœur (\`yrs\`) et dans l'éditeur ; fusion partagée mise à jour

## Critères d'acceptation

- [ ] L'essai « limite » devient un essai de garantie : « b0 » est présent une fois après l'échange, dans les deux ordres d'identifiants
- [ ] La recherche aléatoire ne trouve aucune suite où la branche perd ce que l'éditeur sans l'extension garde
- [ ] Aucune régression de mesure sur le document de 2 000 blocs (ADR 0007)
- [ ] Critères communs (\`CLAUDE.md\`) : aucune régression des fonctions du README ; vérifications locales vertes

## Références

- \`src/features/editor/blockMoves.ts\`, \`crates/inkoi-core/src/ymove.rs\` (le cœur et l'éditeur donnent la même fusion : cas partagés dans \`crates/inkoi-core/tests/fixtures/ymove_cases.json\`)
- Essai qui fixe la limite, dans \`src/features/editor/blockMoves.test.ts\`, « limites connues » : « limite : deux voisins échangés sur place puis remis, une frappe entre les deux, l’un déposé ailleurs par chacun : elle est perdue »
- [ADR 0005](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/0005-synchronisation-crdt.md), limite « Deux voisins échangés sur place puis remis, une frappe entre les deux, un bloc déposé de chaque côté »
- PR #604 (issue #592), section « Quatrième relecture »`,
  },
  {
    cle: 'B3.8',
    numero: 609,
    epique: 'B3',
    titre: 'fix(editor): un bloc supprimé exprès ne revient pas après un doublon réglé',
    taille: 'S',
    dependances: [],
    priorite: 'low',
    domaines: ['editor', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** S · **Priorité :** basse
**Dépend de :** #592

## Contexte

Limite écrite à la fusion de la PR #604 (issue #592), acceptée le 6 décembre 2026. Rien n'est perdu : un bloc est en trop.

Quand deux appareils déplacent le même bloc, un exemplaire gagne et l'autre appareil retire le sien. Si l'auteur du gagnant dépose ensuite le bloc dans un conteneur que l'autre appareil vient de supprimer, celui-ci repose le bloc en entier (\`wonOver\` / \`won_over\`), pour qu'il ne disparaisse pas. Mais si l'auteur du gagnant supprime ensuite ce bloc exprès, la repose se fait quand même : le bloc revient sur les deux appareils.

Pourquoi ce n'est pas corrigé dans #604 : une suppression Yjs ne porte pas d'auteur, un type posé dans un conteneur déjà supprimé n'est jamais gardé, et livrée après le dépôt, la suppression arrive de toute façon après la repose.

Rejoué par un essai, deux appareils (A = client 1, B = client 2) :

1. Les deux appareils ont \`« Début »\`, \`« Texte »\`, \`liste(« Un »)\`, \`« Fin »\`, \`encadré(« Encadré »)\`, \`« Bas »\`.
2. A dépose « Texte » en fin de liste ; B le dépose avant « Bas » ; échange. L'exemplaire de B gagne, A retire le sien.
3. A supprime l'encadré. B, sans rien recevoir, dépose « Texte » dans l'encadré, puis supprime « Texte » (ou tout l'encadré).
4. Échange : \`« Début »\`, \`liste(« Un »)\`, \`« Fin »\`, \`« Texte »\`, \`« Bas »\`. « Texte » est revenu.

## À faire

- [ ] Chercher un signal fiable de la suppression voulue. Piste : l'ensemble des suppressions de la mise à jour reçue contient le bloc quand son auteur l'a supprimé lui-même, mais seulement si le dépôt et la suppression arrivent ensemble
- [ ] Décider ce qui se passe quand la suppression arrive après la repose (retirer la repose, ou garder le bloc), et l'écrire dans l'ADR 0005
- [ ] Ne jamais échanger ce retour contre une perte : le cas où l'auteur ne supprime rien doit garder le bloc

## Critères d'acceptation

- [ ] Les deux variantes de l'essai « limite » (le bloc, l'encadré) deviennent des essais de garantie : « Texte » ne revient pas
- [ ] L'essai « un élément sorti de sa liste puis redéposé à sa fin, pendant que l'autre recrée la liste : il reste » passe toujours
- [ ] Même règle dans le cœur (\`yrs\`) et dans l'éditeur ; fusions partagées mises à jour
- [ ] Critères communs (\`CLAUDE.md\`) : aucune régression des fonctions du README ; vérifications locales vertes

## Références

- \`src/features/editor/blockMoves.ts\`, \`crates/inkoi-core/src/ymove.rs\` (le cœur et l'éditeur donnent la même fusion : cas partagés dans \`crates/inkoi-core/tests/fixtures/ymove_cases.json\`)
- Essai qui fixe la limite, dans \`src/features/editor/blockMoves.test.ts\`, « limites connues » : « limite : le bloc déposé par le gagnant dans un encadré supprimé ici, puis supprimé par lui (…), revient »
- [ADR 0005](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/0005-synchronisation-crdt.md), limite « Exemplaire gagnant arrivé mort après un doublon »
- PR #604 (issue #592), section « Quatrième relecture »`,
  },
  {
    cle: 'B3.9',
    numero: 649,
    epique: 'B3',
    titre: "feat(core): faire une copie modifiable d'une page dont le journal n'arrive pas",
    taille: 'M',
    dependances: [],
    priorite: 'medium',
    domaines: ['core', 'ui', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** moyenne

## Contexte

Depuis la PR #648 (#646), une page reçue d'un autre appareil avant son journal Yjs se lit et ne s'écrit plus : document, diagramme, et carnet entier dès qu'une de ses pages attend. L'attente se lève à l'arrivée du journal, en principe le temps d'une copie de fichier.

Elle peut ne jamais finir :

- appareil d'origine perdu, ou qui ne synchronise plus ;
- fichiers du journal jamais copiés par le client de fichiers ;
- journal illisible ici, ou d'un format plus récent.

La page reste alors en lecture seule indéfiniment, sans sortie. Une base existante peut aussi le découvrir dès la mise à jour, si une attente est restée d'un ancien passage.

## Décision (9 décembre 2026)

Dans l'avis de lecture seule, une action **« Faire une copie modifiable »** : elle crée une page sœur avec le contenu présent sur cet appareil, et laisse l'original attendre.

- La copie est une page neuve (nouvel identifiant, états Yjs à elle) : elle se modifie tout de suite et se synchronise comme toute page créée ici.
- L'original ne change pas : si son journal finit par arriver, il se met à jour ; la copie garde ce qui y a été écrit. Rien ne se double, rien ne se perd.
- Aucune règle du cœur ne change, aucun format non plus.

**Écarté** : « Utiliser la copie de cet appareil » sur la page elle-même, qui amorcerait son état. Si le journal arrive ensuite, l'amorce et le vrai journal ont des clients différents : le texte d'un document est doublé, les tracés d'un carnet aussi.

## À faire

- **Cœur** : une commande qui copie une page en attente à côté d'elle (même parent, juste après elle, titre suffixé comme une version restaurée en copie : voir \`restore_version_as_copy\`). Elle vaut pour un document, un diagramme et un carnet ; pour un carnet, elle copie les pages présentes ici, dans l'ordre connu, et dit combien manquent. Elle ne touche ni l'état ni l'attente de l'original.
- **Interface** : l'action dans l'avis du document, du carnet et du diagramme (une seule commande \`.btn.small\`, pas de barre de plus) ; après la copie, la copie s'ouvre et le focus est dans son contenu.
- **Depuis quand** : l'avis dit depuis quand la page attend, si le cœur le sait sans compter les passages (date de réception de la page). L'action reste offerte dès le début de l'attente.
- Textes dans les trois langues (FR, EN, serbe latin).
- Contrat interface ↔ moteur aligné : \`commands.rs\`, \`build.rs\`, permissions, \`backend/index.ts\`, \`tauri.ts\`, \`demo.ts\`.

## Critères d'acceptation

- Une page en attente copiée : la copie s'écrit tout de suite, l'original refuse toujours l'écriture (\`awaitingJournal\`).
- Le journal de l'original arrive après la copie : l'original se met à jour et se rouvre à l'écriture ; la copie garde ses écritures ; aucun texte ni tracé doublé, sur les deux appareils, après les passages.
- La copie rejoint l'autre appareil comme une page créée ici, modifiable des deux côtés.
- Carnet dont une page n'est pas arrivée : la copie porte les pages présentes, et l'interface dit ce qui manque.
- L'action est utilisable au clavier, zone de toucher d'au moins 44 px, captures à 1 280 et 390 px en clair et en sombre.
- Essais avec de vrais passages (\`crates/inkoi-sync/tests/awaiting_journal.rs\`), chacun tenu par une ligne cassée.

## Hors périmètre

- Lever l'attente sur la page elle-même (écarté ci-dessus).
- Protéger contre un appareil resté sur une version d'avant #648 : impossible sans changer le format, dit dans les notes de version.`,
  },
  {
    cle: 'B3.10',
    numero: 635,
    epique: 'B3',
    titre:
      "fix(editor): les modifications d'un document dont l'état ne finit pas par un paragraphe sont perdues à la réouverture",
    taille: 'M',
    dependances: [],
    domaines: ['editor', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** haute

## Contexte

Signalé par l'auteur le 8 décembre 2026 (0.2.0-beta.9, macOS) : sur la page « Bienvenue dans Inkoi », un dégradé posé sur le titre « Pour commencer » depuis l'onglet Format s'affiche, puis a disparu quand on revient sur la page après en avoir ouvert une autre.

Le défaut ne tient pas aux dégradés : sur une telle page, **toute modification faite pendant une ouverture est perdue à la réouverture** (couleur, frappe, bloc ajouté). Aucun message ne le dit.

Pages touchées : tout document dont l'état Yjs gardé par le moteur ne finit pas par un paragraphe. C'est le cas d'un état amorcé par le cœur depuis un contenu qui finit par une liste, un lien de page, un bloc de calcul, une vue de base, des colonnes… : page de bienvenue, modèles, imports (Craft, Notion, Markdown). Une page créée vide dans Inkoi finit par un paragraphe et n'est pas touchée, ce qui explique que le défaut soit passé inaperçu.

## Cause

1. À l'ouverture, l'extension \`trailingNode\` ajoute un paragraphe vide à la fin du document quand il n'y en a pas. \`y-tiptap\` l'écrit dans le \`Y.Doc\` à la première mise à jour de la vue, pendant le montage de l'éditeur : c'est la première structure du client Yjs de cette ouverture (horloge 0).
2. \`CollaborativeEditor\` (\`src/features/editor/DocumentEditor.tsx\`) ne s'abonne aux mises à jour du \`Y.Doc\` que dans un \`useEffect\` (\`ydoc.on('update', onUpdate)\`), donc après ce montage. Yjs n'encode et n'émet \`update\` que s'il y a un écouteur : cette première écriture ne part jamais, et ne laisse aucune trace.
3. Les modifications suivantes de la même ouverture (horloges 1 et suivantes du même client) partent bien par \`saveDoc\`, et le cœur les ajoute (\`append_doc_update\`). Mais Yjs n'intègre les structures d'un client que dans l'ordre : sans l'horloge 0, elles restent en attente (\`pendingStructs\`), dans l'éditeur comme dans \`yrs\`.
4. À la réouverture, l'éditeur relit l'état et ces mises à jour : rien ne s'intègre, la page revient à son état d'avant. Le JSON de la page (\`pages.content\`), écrit depuis l'éditeur, garde la modification jusqu'à l'enregistrement suivant, puis la perd aussi.

Chaque ouverture crée un nouveau client Yjs : chaque ouverture où l'on modifie la page laisse un client de plus sans son horloge 0.

Vu dans une base réelle, en lecture seule : sur 24 documents ayant un état Yjs, 15 ont un état qui ne finit pas par un paragraphe et 5 portent déjà des mises à jour inutilisables (jusqu'à 7 ouvertures pour une même page). Ces structures en attente sont aussi dans l'état partagé (\`doc_states.shared\`) : elles ont été publiées dans le coffre.

## Reproduction

Dans un essai, avec le vrai composant (modèle : \`src/features/lighten/openPage.test.tsx\`) :

- \`backend.getDocState\` rend un état fabriqué par \`prosemirrorJSONToYXmlFragment\` depuis un contenu qui finit par un \`horizontalRule\` (comme une amorce du cœur) ; \`backend.saveDoc\` est espionné ;
- monter \`DocumentEditor\`, poser une marque sur le titre, attendre l'enregistrement différé ;
- une seule mise à jour est enregistrée (la marque), pas celle du paragraphe ajouté ; l'état rejoué avec elle dans un \`Y.Doc\` neuf a une structure en attente et le titre n'a pas sa marque ; la page rouverte non plus ;
- le même essai avec un contenu qui finit par un paragraphe garde la marque.

Le moteur de démonstration ne reproduit pas le défaut : il amorce l'état dans l'éditeur (\`onCreate\`), pas depuis le contenu.

## À faire

- [ ] Éditeur : plus aucune écriture du \`Y.Doc\` ne peut échapper à l'enregistrement. Écouter dès la création du \`Y.Doc\` (avant l'éditeur), ou calculer ce qui part depuis ce que le moteur a déjà (vecteur d'état) plutôt que depuis les évènements reçus ; choisir la voie la plus sûre et la mesurer (document de 2 000 blocs, ADR 0007)
- [ ] Ouvrir une page sans la modifier n'écrit rien : la ligne vide ajoutée à l'ouverture part avec la première vraie modification (ni date de modification, ni version automatique, ni page à publier pour une simple ouverture)
- [ ] Cœur, garde d'intégrité : une mise à jour dont il manque une dépendance n'est plus gardée en silence (\`save_doc\`, \`merge_doc_update\`). Erreur structurée, traduite dans les trois langues, et l'éditeur renvoie alors tout ce que le moteur n'a pas. Décider et écrire ce que fait la synchronisation quand elle reçoit un tel état d'un autre appareil
- [ ] Vérifier ce que deviennent les structures en attente quand l'état est réécrit (\`apply\`, par paquets de \`PENDING_MAX\`) : si \`yrs\` les abandonne en réencodant, c'est une seconde perte, à fermer
- [ ] Réparer les pages déjà touchées, sans perte : rétablir pour chaque client la structure manquante (un paragraphe vide ajouté en fin de document à l'ouverture) pour que ses modifications s'intègrent, si la reconstruction est sûre ; sinon garder les mises à jour de côté et le dire. En transaction, précédée d'une sauvegarde, essayée sur une base fabriquée qui reproduit le cas. La réparation doit aussi valoir pour l'état partagé et pour un autre appareil
- [ ] Chercher le même ordre (première écriture avant l'abonnement) dans les autres éditeurs tenus en Yjs : carnets, diagrammes, notes de bas de page, tâches riches
- [ ] Essais qui échouent aujourd'hui : celui de la reproduction ci-dessus (une marque, puis du texte) ; côté cœur, une mise à jour à dépendance manquante

## Critères d'acceptation

- [ ] Sur une page dont l'état finit par une liste, un bloc de calcul ou un lien de page : un dégradé, une couleur, du texte tapé et un bloc ajouté sont là après être allé sur une autre page puis revenu, et après un redémarrage
- [ ] Ouvrir puis fermer une page sans rien y changer ne modifie ni sa date, ni son état à publier
- [ ] Le cœur ne garde plus de mise à jour inutilisable sans le dire ; aucune saisie n'est perdue quand il en refuse une
- [ ] Les pages déjà touchées retrouvent leurs modifications, ou les gardent de côté avec un message ; rien n'est supprimé
- [ ] Enregistrement d'un document de 2 000 blocs : cible de l'ADR 0007 tenue, mesure avant et après
- [ ] Aucune régression des fonctions listées dans le README (synchronisation à deux appareils, versions, « Alléger les pages »)`,
  },
  {
    cle: 'B3.11',
    numero: 638,
    epique: 'B3',
    titre:
      "fix(core): réparer les pages dont des écritures attendent depuis #635 (combler l'écriture perdue à l'ouverture)",
    taille: 'M',
    dependances: [],
    domaines: ['core', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** haute

## Contexte

#635 (corrigé par #637, version 0.2.0-beta.10) : avant ce correctif, la première écriture de chaque ouverture d'une page par l'éditeur (le paragraphe vide ajouté en fin de document, horloge 0 de son client Yjs) n'était jamais enregistrée. Le correctif empêche toute nouvelle perte, mais ne répare rien : les pages modifiées avant lui gardent, dans \`doc_states.state\`, \`doc_states.shared\`, \`doc_pending\` et le coffre, des structures de clients dont l'horloge 0 manque.

Sur une telle page, trois vues ne disent pas la même chose (analyse de #637) :

- l'**éditeur** (Yjs) exige la continuité des horloges d'un client : il laisse en attente tout ce que ce client a écrit, et ne montre aucune de ses modifications ;
- le **cœur** (yrs 0.28) intègre par-dessus le trou ce qui ne dépend ni par ses voisins ni par son parent de la structure manquante (\`Skip\`) : \`to_json\` montre ces modifications ;
- le **contenu JSON** de la page (dernier enregistrement de l'éditeur) les porte toutes, jusqu'au prochain enregistrement de l'éditeur, qui le réécrit avec sa vue.

Le désaccord dure tant que le trou n'est pas comblé, et il suit la page sur tout appareil qui la reçoit par le coffre.

## Décision de l'auteur (8 décembre 2026)

Réparation **automatique, une fois, précédée d'une sauvegarde** (« Oui, issue et lot »), par l'option D de l'analyse de #637 : pour chaque client touché, combler l'horloge 0 par une structure effacée (GC) de longueur 1. Ses octets ne dépendent que du client (\`01 01 <client> 00 00 01 00\` en v1) : tout appareil fabrique les mêmes, Yjs et yrs les fusionnent sans divergence, et le comblement se publie comme une mise à jour ordinaire.

## Mesure sur la base de l'auteur

Simulation en lecture seule, hors de l'application, avec Yjs (aucune écriture) :

- 5 pages touchées sur 24 documents tenus en Yjs, 14 ouvertures touchées ;
- chaque trou est exactement l'horloge 0, de longueur 1 ;
- une fois les trous comblés, plus rien n'attend, et le nombre de blocs comme le nombre de caractères de chaque page sont inchangés ;
- ce qui revient dans l'éditeur : des attributs de nœuds (cases cochées) et des marques de texte ; aucun texte ;
- rien n'avait été tapé dans les paragraphes perdus ;
- la table \`doc_clients\` est **vide** sur cette base : elle ne dit pas quels clients sont ceux de l'éditeur de cet appareil.

## À faire

- [ ] **Repérer** les pages touchées sans intégrer : état gardé et mises à jour en attente décodés, clients dont les structures connues ne commencent pas à l'horloge 0. Seul le trou \`[0, 1)\` est la signature de #635 : tout autre trou est laissé tel quel.
- [ ] **Ne combler que les clients de cet appareil.** Un trou d'un client étranger peut être une structure pas encore reçue (trois appareils, journaux lus dans un autre ordre) : un GC publié l'effacerait partout. \`doc_clients\` ne suffit pas (vide sur la base de l'auteur) : proposer un critère sûr et le justifier (par exemple ce que cet appareil a lui-même publié dans son journal du coffre, ou l'absence de coffre), avec ce qu'il laisse de côté. Une page dont un trou ne peut pas être attribué à cet appareil n'est pas touchée, et elle est comptée.
- [ ] **Combler** par le cœur, en transaction, après une sauvegarde automatique (\`backup_into\`, comme \`settle_inline_rows\`), **une seule fois** (marqueur), sans parcours de toutes les pages aux lancements suivants. L'état réparé est à publier.
- [ ] **Remettre le contenu d'accord avec l'état** : contenu JSON, index (recherche, tâches, relations) et aperçus dérivés de l'état comblé, par le chemin existant.
- [ ] **Texte tapé dans le paragraphe perdu** : le GC l'efface de l'état (son parent est le GC), il ne reste que dans le contenu JSON. Il ne doit pas disparaître en silence : le reprendre du contenu par une écriture hors de l'éditeur (\`replace_update\`, blocs qui manquent à l'état comblé), ou laisser la page intacte et la compter. Dire lequel et pourquoi.
- [ ] **Version automatique** de chaque page avant sa réparation (V1.2), pour pouvoir revenir en arrière.
- [ ] **Réception par un autre appareil** : le comblement reçu intègre ce qui attendait, et le contenu de la page suit. Même état quel que soit l'ordre, comblement reçu deux fois compris, et deux appareils qui réparent chacun de leur côté convergent.
- [ ] **Le dire une fois** à l'utilisateur après une réparation qui a changé au moins une page (trois langues), sans texte permanent à l'écran.
- [ ] Mesurer le coût du repérage sur le jeu de référence de l'ADR 0007 (5 000 pages) et le noter dans \`docs/PERFORMANCE.md\`.
- [ ] Documentation : \`docs/ARCHITECTURE.md\`, \`docs/SYNC-FORMAT.md\` § 5, et la décision ci-dessus notée dans l'ADR 0005 (complément daté).

## Critères d'acceptation

- [ ] Page fabriquée touchée (écriture dans un bloc existant après un trou à l'horloge 0, comme \`a_write_after_a_gap_in_its_clocks_is_refused_although_yrs_integrates_it\`) : après réparation, rien n'attend, ni dans yrs ni dans Yjs, et l'éditeur rouvert montre la modification (essai avec le vrai \`DocumentEditor\`, comme \`openWrites.test.tsx\`).
- [ ] Le nombre de blocs d'une page réparée ne change pas ; aucun paragraphe vide n'est ajouté.
- [ ] Texte tapé dans le paragraphe perdu : jamais perdu en silence (essai).
- [ ] Trou d'un client qui n'est pas de cet appareil, ou trou qui n'est pas \`[0, 1)\` : page intacte (essai).
- [ ] Réparation rejouée : rien ne change (essai). Sauvegarde faite avant, tout en une transaction.
- [ ] Deux appareils : convergence, dans les deux ordres (essais d'\`inkoi-sync\` et \`src/test/twoDevices.ts\`).
- [ ] Base v0.1 réelle des essais de migration : rien à réparer, rien n'est écrit.
- [ ] Une page sans structure en attente n'est jamais modifiée.
- [ ] Critères communs : textes dans les trois langues, aucune régression des fonctions du README.

## Hors périmètre

- La garde de #637 reste telle quelle.
- Aucune suppression des anciennes mises à jour : elles s'intègrent une fois le trou comblé.`,
  },
  {
    cle: 'B3.12',
    numero: 644,
    epique: 'B3',
    titre:
      "fix(core): une page tenue en Yjs restaurée de la corbeille perd ce qu'un autre appareil y a ajouté entre-temps",
    taille: 'M',
    dependances: [],
    domaines: ['core', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** haute

## Contexte

Trouvé le 8 décembre 2026 pendant la relecture de la PR #643 (tableau blanc, lot W1.1), puis confirmé sur \`main\` (commit \`e87132f\`, version 0.2.0-beta.11) par des essais avec de vrais passages de synchronisation. Le défaut date de la synchronisation des carnets tracé par tracé ({{C5.8}}) et de celle des diagrammes : il est dans les versions déjà publiées.

Sur deux appareils synchronisés, une page tenue en Yjs (carnet, diagramme) mise à la corbeille sur un appareil, modifiée sur l'autre, puis restaurée sur le premier, **perd ce que l'autre appareil a ajouté entre-temps, sur les deux appareils**. Aucun message ne le dit.

## Cause

1. B met la page à la corbeille (\`trash_page\`) : la page quitte la table \`pages\`, son contenu est gardé dans la corbeille, ses états Yjs (\`doc_states\`) restent.
2. A modifie la page et publie le journal. Au passage de B, \`apply_remote_doc\` applique la mise à jour à l'état, mais ne trouve pas de page où ranger le résultat : l'état avance, le contenu gardé dans la corbeille non.
3. B restaure (\`trash_restore\`) : la page revient avec le contenu du jour de la mise à la corbeille, **en retard sur son état**.
4. À la première modification de B, le cœur reporte la page dans l'état (\`reconcile_notebook_states\`, \`reconcile_diagram\`) : ce que la page n'a pas est retiré de l'état, et le retrait part chez tous les appareils.

## Reproduction

À la fin de \`crates/inkoi-sync/tests/notebook_sync.rs\` (échoue sur \`e87132f\`) :

\`\`\`rust
#[test]
fn corbeille_puis_retour() {
    let (folder, a, b, id) = setup();
    let root = folder.path();
    for _ in 0..4 { a.sync(root); b.sync(root); }
    b.store.lock().unwrap().trash_page(&id).unwrap();
    a.write(&id, json!({ "paper": "lined", "pages": [page("p1", &["a", "b"])] }));
    a.sync(root);
    b.sync(root);
    b.store.lock().unwrap().trash_restore(&id, None).unwrap();
    // Ici B ne montre que « a ».
    let mut on_b = b.notebook(&id);
    on_b["pages"][0]["strokes"].as_array_mut().unwrap().push(stroke("c"));
    b.write(&id, on_b);
    for _ in 0..4 { a.sync(root); b.sync(root); }
    let all: Vec<String> = a.strokes(&id).into_iter().flat_map(|(_, s)| s).collect();
    assert!(all.contains(&"b".to_owned()), "le tracé b de A a disparu de chez A");
}
\`\`\`

Constaté : après le tracé \`c\` de B, les deux appareils ont \`["a", "c"]\`. Même résultat pour un diagramme (\`PageKind::Diagram\`, A ajoute le nœud \`n2\`, B restaure puis ajoute \`n3\` : \`n2\` disparaît des deux côtés).

Non sondé : les documents. L'éditeur recharge l'état Yjs à l'ouverture, donc le texte devrait revenir ; restent à vérifier le contenu JSON rangé et ce qui en est tiré (recherche, relations, tâches).

## Attendu

- Une page tenue en Yjs qui revient de la corbeille revient au niveau de ses états, jamais derrière. Règle : un état ne s'aligne jamais sur une page qui ne l'a pas absorbé.
- Tenue dans le cœur (\`crates/inkoi-core/src/trash.rs\`, \`trash_restore\`), dans la transaction de la restauration, pour chaque type tenu en Yjs : carnet (état racine et états de page, page ajoutée ou supprimée ailleurs pendant la corbeille), diagramme, document.
- Chemins voisins à examiner avec la même question : restauration d'un sous-arbre, suppression définitive puis page reçue à nouveau, archive, restauration d'une version nommée, import d'une sauvegarde.
- Essais avec de vrais passages, qui échouent avant le correctif.
- Aucune migration, aucun changement de format du coffre ni des journaux.

## À examiner en même temps

\`update_page\` avec un contenu n'est pas refusé par le cœur pour une page qui attend son journal (\`doc_awaiting\` à \`Some(true)\`) : seule l'interface la tient en lecture seule. Par le cœur seul, une écriture faite pendant l'attente d'un carnet est perdue à l'arrivée du journal. À dire : quels appelants peuvent écrire pendant l'attente, et faut-il refuser dans le cœur (\`readOnlyContent\`), comme le fait le tableau blanc dans #643.

## Hors périmètre

Le tableau blanc : le même cas y est corrigé par #643 (\`absorb_whiteboard_states\`).`,
  },
  {
    cle: 'B3.13',
    numero: 646,
    epique: 'B3',
    titre:
      "fix(core): une écriture faite pendant qu'un journal manque retire ce qu'un autre appareil a ajouté",
    taille: 'L',
    dependances: [],
    domaines: ['core', 'ink', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** L · **Priorité :** haute

## Contexte

Trouvé le 9 décembre 2026 par la PR #645 (retour de la corbeille, #644), qui le décrit sans le corriger, puis confirmé sur \`main\` (commit \`e87132f\`, version 0.2.0-beta.11) par un essai avec de vrais passages de synchronisation. Même famille que #644 : **un état Yjs aligné sur une page qui ne l'a pas absorbé**, cette fois sur le chemin courant, sans corbeille.

Le client de synchronisation des fichiers (iCloud Drive, Dropbox…) copie les journaux d'une page dans n'importe quel ordre. Un appareil peut donc faire un passage alors qu'un journal manque encore. S'il écrit à ce moment-là, ce que l'autre appareil a ajouté est retiré, chez tous. Aucun message ne le dit.

## Cas 1 : page ajoutée à un carnet, son journal arrive après celui du carnet

1. A ajoute une page \`p2\` à un carnet et publie : le journal de l'état racine (ordre des pages) et celui de la page (\`<carnet>#p2\`).
2. B fait un passage alors que seul le journal de la racine est copié. \`notebook_content_from_states\` laisse de côté une page dont l'état n'est pas arrivé : B ne montre pas \`p2\`.
3. B dessine sur une autre page. Le cœur aligne l'état racine sur ce contenu sans \`p2\` (\`reconcile_notebook_states\`).
4. Le journal de \`p2\` arrive : trop tard, la page a disparu de l'ordre. Au repos, \`p2\` est absente des deux appareils.

Reproduction, à la fin de \`crates/inkoi-sync/tests/notebook_sync.rs\` (échoue sur \`e87132f\`) :

\`\`\`rust
#[test]
fn page_ajoutee_dont_le_journal_est_en_route() {
    let (folder, a, b, id) = setup();
    let root = folder.path();
    for _ in 0..4 { a.sync(root); b.sync(root); }
    a.write(&id, json!({ "paper": "lined", "pages": [page("p1", &["a"]), page("p2", &["x"])] }));
    a.sync(root);
    let dir = root.join("devices").join(&a.id).join("docs").join(a.vault.file_name("doc", &format!("{id}#p2")));
    let held = root.join("en-route");
    std::fs::rename(&dir, &held).unwrap();
    b.sync(root);
    let mut on_b = b.notebook(&id);
    on_b["pages"][0]["strokes"].as_array_mut().unwrap().push(stroke("c"));
    b.write(&id, on_b);
    std::fs::rename(&held, &dir).unwrap();
    for _ in 0..4 { a.sync(root); b.sync(root); }
    assert_eq!(a.strokes(&id).len(), 2, "la page p2 de A a disparu");
}
\`\`\`

Constaté : \`[("p1", ["a", "c"])]\` sur les deux appareils.

## Cas 2 : écriture dans une page qui attend son journal

Une page reçue avant son journal attend (\`doc_awaiting\` à \`Some(true)\`). \`update_page\` avec un contenu n'est pas refusé par le cœur dans cet état, et seul l'éditeur de documents (\`DocumentEditor.tsx\`) se met en lecture seule. Un tracé posé dans un carnet reçu sans son journal, ou une forme dans un diagramme, est perdu à l'arrivée du journal (reproduit par le cœur : racine du carnet retenue, écriture, journal rendu).

Peuvent écrire pendant l'attente, d'après la PR #645 : la commande \`pages_update\` (éditeurs de carnets et de diagrammes, tâche cochée depuis l'agenda, \`MoveTextDialog\`, \`ShoppingListDialog\`, \`BlockRefView\`, \`insertTranscript\`), \`restore_version\`, les réimports Notion et Craft. Déjà gardés : \`save_doc\`, \`merge_doc_update\`, \`lighten_page\`, \`move_page_image\`.

## Attendu

- **La règle** : un état ne s'aligne jamais sur une page qui ne l'a pas absorbé. Une partie dont le journal n'est pas arrivé attend, se lit, et ne s'écrit pas ; rien n'est amorcé ni retiré à sa place.
- **Carnet** : une page citée par l'état racine dont l'état n'est pas arrivé attend son journal ; une écriture du carnet ne la retire pas de l'ordre. Même examen pour une page supprimée ailleurs, et pour un diagramme.
- **Cœur** : une écriture de contenu dans une page qui attend son journal est refusée, avec un code d'erreur propre (pas \`readOnlyContent\`, dont le texte parle d'une version plus récente d'Inkoi), traduit dans les trois langues.
- **Interface** : les éditeurs de carnets et de diagrammes se mettent en lecture seule pendant l'attente, comme l'éditeur de documents ; les autres appelants affichent le refus au lieu de perdre l'écriture en silence.
- **Réimports** : une page en attente est passée, le réimport continue.
- **Attente qui ne finit pas** (appareil d'origine perdu) : une sortie, à proposer dans la PR avant de l'écrire.
- Essais avec de vrais passages, en retenant le dossier d'un seul journal, qui échouent avant le correctif.
- Aucune migration, aucun changement de format du coffre ni des journaux. Mesure du tracé enregistré dans un carnet avant et après (chemin chaud, ADR 0007).

## Hors périmètre

Le tableau blanc : la même règle y est tenue par #643 (\`import_whiteboard_received\`, région qui attend son journal).`,
  },
  {
    cle: 'B3.14',
    numero: 647,
    epique: 'B3',
    titre: "fix(core): une page importée d'une archive revient derrière son état Yjs",
    taille: 'M',
    dependances: [],
    priorite: 'medium',
    domaines: ['core', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** moyenne

## Contexte

Trouvé le 9 décembre 2026 par la PR #645 (retour de la corbeille, #644), qui l'a sondé avec de vrais passages de synchronisation et l'a laissé à décider. Même famille : **un état Yjs aligné sur une page qui ne l'a pas absorbé**.

Une archive n'importe que les pages absentes. Si la page est absente (corbeille, suppression) et que son état Yjs a avancé depuis l'archive, la page importée prend le contenu de l'archive et \`import_page_stored\` aligne aussitôt l'état dessus (\`reconcile_doc\`) : ce que les autres appareils ont ajouté depuis l'archive est retiré chez tous.

## Reproduction (d'après la PR #645)

Carnet \`[a]\` archivé sur B, mis à la corbeille sur B, tracé \`b\` ajouté sur A, un passage de chaque côté, archive importée sur B : \`b\` disparaît des deux appareils.

## Décision prise

L'état gagne, et rien n'est perdu :

- la page importée revient au niveau de son état, comme une page reçue du coffre ;
- le contenu de l'archive, s'il en diffère, est gardé en version de la page (ADR 0018), pour qu'on puisse y revenir.

## Attendu

- Tenu dans le cœur, à l'import d'une page d'archive, pour chaque type tenu en Yjs (document, carnet, diagramme).
- Une page sans état, ou dont l'archive est au niveau de l'état, s'importe comme aujourd'hui, sans version de plus.
- Essais avec de vrais passages, qui échouent avant le correctif.
- Aucune migration, aucun changement de format de l'archive, du coffre ni des journaux.`,
  },
  {
    cle: 'B3.15',
    numero: 659,
    epique: 'B3',
    titre:
      "feat(sync): signaler les fichiers du coffre que l'outil de synchronisation n'a pas téléchargés",
    taille: 'M',
    dependances: [],
    domaines: ['core', 'ui', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** haute

## Contexte

Trouvé le 12 décembre 2026 sur les appareils de l'auteur : un Mac et un PC reliés au même coffre, rangé dans un dossier qu'un client de synchronisation de fichiers (ici celui d'un NAS) recopie sur chaque appareil. Ce qui est écrit sur le Mac arrive sur le PC ; ce qui est écrit sur le PC (des cases cochées dans un document) n'arrive jamais sur le Mac, et le Mac ne voit que lui-même dans la liste des appareils, alors que le PC voit les deux.

La fusion n'est pas en cause : un essai à deux appareils (case cochée par l'éditeur du second, puis un passage de chaque côté) fait arriver la case au premier passage.

Sur le Mac, **tous les fichiers écrits par le PC** dans le dossier du coffre (\`devices/<pc>/device.enc\`, \`spaces.enc\`, les fichiers de ses journaux, les pièces jointes qu'il a déposées) ont la bonne taille mais **aucun bloc sur le disque, et ne contiennent que des zéros** : le client de synchronisation en a créé la place sans en télécharger le contenu (mode « à la demande » ou d'économie d'espace). Ils sont restés ainsi plus de deux jours.

Ce que fait Inkoi aujourd'hui devant un tel fichier :

- \`inkoi-sync\` le tient pour illisible (\`Refusal::Unreadable\` dans \`journal.rs\`, lecture en échec dans \`engine.rs\`) et le relit au passage suivant : c'est la règle prévue pour une copie en cours, et rien n'est perdu ;
- le compte rendu du passage le compte (\`SyncReport::unreadable\`), mais **l'écran de synchronisation ne l'affiche pas** : \`SyncSettings.tsx\` montre \`newer\` et \`journalsUnhealed\`, pas \`unreadable\` (seul \`RelocateVault.tsx\` montre le sien) ;
- la fiche de l'autre appareil (\`device.enc\`) ne se lisant pas, il n'apparaît pas dans la liste des appareils, sans explication ;
- les curseurs de lecture (\`sync.docCursors\`) restent vides.

Vu de l'utilisateur : la synchronisation dit avoir réussi, et la moitié de ses modifications n'arrive pas.

## À faire

- **Reconnaître un fichier non téléchargé** : un fichier du coffre de taille non nulle dont le contenu n'est fait que de zéros (ou que le système dit sans données, là où il le dit) n'est pas un fichier abîmé ni une copie en cours comme les autres. Le compter à part dans le compte rendu du passage (\`SyncReport\`), pour les journaux, les versions de pages, les fiches d'appareil, les espaces et les pièces jointes.
- **Le dire** dans l'écran de synchronisation et par l'indicateur (\`SyncIndicator\`), dans les trois langues : combien de fichiers du coffre ne sont pas encore sur cet appareil, que rien n'est perdu, et que le client de synchronisation doit garder ce dossier en entier sur l'appareil (pas de fichiers « à la demande »). Afficher aussi le nombre de fichiers illisibles d'un passage, qui ne l'est pas aujourd'hui.
- **Un appareil dont la fiche ne se lit pas** : le montrer dans la liste des appareils comme présent mais pas encore lu, au lieu de ne pas le montrer.
- **Ne rien changer à la règle de lecture** : le fichier est relu au passage suivant, les curseurs n'avancent que sur une suite complète.
- Documenter dans le guide de synchronisation (et \`docs/ARCHITECTURE.md\`) qu'un coffre demande un dossier gardé en entier sur chaque appareil.

## Critères d'acceptation

- Un coffre où les fichiers d'un autre appareil sont remplis de zéros : le passage réussit, annonce ces fichiers comme non téléchargés (compte exact), n'avance aucun curseur sur eux, et les lit au passage suivant une fois leur contenu arrivé (essai de \`inkoi-sync\` avec de vrais passages).
- Un fichier vraiment abîmé (octets modifiés) reste compté comme illisible, pas comme non téléchargé.
- L'écran de synchronisation montre les deux comptes et le message, dans les trois langues ; l'autre appareil apparaît dans la liste.
- Aucune lecture de plus pour un coffre sain : mesure de \`cargo run --release -p inkoi-sync --example perf\` avant et après.

## Hors périmètre

- Demander au système de télécharger le fichier (API propres à chaque client de synchronisation).
- Toute écriture dans un fichier d'un autre appareil.`,
  },
  {
    cle: 'B3.16',
    numero: 662,
    epique: 'B3',
    titre: 'fix(sync): déplacer le coffre ne tient pas un fichier non téléchargé pour lu',
    taille: 'M',
    dependances: [],
    domaines: ['core', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** haute

## Contexte

Suite de {{B3.15}} (PR #660), point 1 de ses « À décider », retenu par l'auteur le 16 décembre 2026. Un outil de synchronisation réglé « à la demande » laisse des fichiers à leur taille, faits de zéros. Depuis #660, un passage ordinaire les reconnaît, les compte à part et attend. **Le déplacement du coffre (M2.5, {{M2.5}}) ne les reconnaît pas** : il les tient pour lus et abîmés (\`FileReading::Refused\`, \`Opening::Refused\`), ou pour des octets comme les autres.

La PR #660 disait « rien ne se perd ». Une sonde sur \`main\` (\`aec35c21\`, deux appareils, fichiers creux) montre un cas où c'est faux.

### Cas 1 : l'ancien dossier est effacé alors que le nouveau n'a que des zéros

Le Mac est relié à un coffre où les fichiers du PC (fiche, espaces, un journal, deux versions de pages) ne sont pas téléchargés. Il déplace le coffre, puis fait retirer l'ancien dossier :

1. \`copy_vault\` copie les zéros et réussit : le contrôle compare les octets, et des zéros valent des zéros. Rien ne le signale.
2. \`uncovered_files\` rend 0. Un fichier refusé de l'ancien dossier est « couvert » par un double identique (\`Compare::covered\` : \`identical\` pour un journal, une page et une version nommée ; \`same_content\` pour le reste).
3. \`remove_vault\` efface les 5 fichiers du PC de l'ancien dossier.

L'outil de synchronisation propage l'effacement : les vrais octets disparaissent aussi de là où ils étaient encore. Si le PC est toujours là, il peut republier ce qu'il a dans sa base. **S'il ne l'est plus (remplacé, réinstallé), ce que lui seul avait publié et que le Mac n'avait pas encore lu est perdu.**

Seule une pièce jointe creuse arrête l'effacement (\`FolderAhead\`), parce qu'elle doit se déchiffrer dans le nouveau dossier. Sans pièce jointe creuse, rien ne l'arrête.

### Cas 2 : des écritures par-dessus des fichiers pas encore téléchargés

Le nouveau dossier contient déjà le coffre, ses fichiers y sont creux :

- \`complete_vault\` y réécrit la fiche, les espaces et la version de page depuis l'ancien dossier ;
- \`remove_vault\` « répare » la pièce jointe creuse (\`repair_attachment\`) ;
- \`adopt.rs\` (\`published_versions\`) ne compte pas une version de page creuse et republie la page ;
- un fichier de journal creux du nouveau dossier est compté « abîmé » (\`damaged\`).

Le contenu écrit est bon, mais il remplace un fichier dont la vraie version, peut-être plus récente, n'est pas encore arrivée.

## À faire

- **Reconnaître un fichier non téléchargé dans le déplacement**, avec \`crate::placeholder\`, sur les octets déjà lus : « pas lu », jamais « refusé » (\`FileReading::Unknown\`, \`Opening::Unread\`, et l'équivalent pour les versions de pages, les versions nommées et les autres fichiers).
- **Ne jamais effacer un fichier non téléchargé de l'ancien dossier** sur la foi d'un double fait de zéros : il n'est couvert que par un exemplaire du nouveau dossier qui se lit et qui le couvre selon les règles actuelles. Sinon, l'effacement est refusé avant tout retrait, et le dit.
- **Copie (\`copy_vault\`)** : ne plus annoncer une copie réussie sans dire que des fichiers de la source ne sont pas téléchargés. Proposition : refuser la copie avant d'écrire, avec une erreur structurée et le nombre de fichiers (« téléchargez d'abord le dossier en entier »).
- **Complétion (\`complete_vault\`) et réalignement (\`adopt.rs\`)** : ne rien écrire par-dessus un fichier non téléchargé ; le compter et le dire.
- **Textes** dans les trois langues, sur le modèle de l'avis de {{B3.15}}.
- **Au passage (point 2 des « À décider » de #660, retenu)** : compter dans \`SyncReport::unreadable\` les espaces, les clés du journal intime et les listes de retraits **illisibles**, comme les autres fichiers (\`refused\` à la place de \`refused_if_not_downloaded\`), avec un essai par nature.

## Critères d'acceptation

- Cas 1 : avec des fichiers creux dans l'ancien dossier, sans puis avec pièce jointe, aucun fichier de l'ancien dossier n'est effacé, et l'utilisateur voit pourquoi. Une fois les fichiers téléchargés, la copie puis l'effacement aboutissent.
- Cas 2 : aucun fichier creux du nouveau dossier n'est remplacé ; ses vrais octets, une fois arrivés, sont lus au passage suivant.
- Un fichier vraiment abîmé garde le traitement actuel : les essais de \`crates/inkoi-sync/tests/relocate.rs\` passent sans être modifiés.
- Un coffre sain se déplace comme avant, sans lecture de plus : mesure avant et après.
- Un fichier illisible d'espaces, de clés ou de retraits est compté et affiché.

## Décisions déjà prises (16 décembre 2026, « À décider » de #660)

- Un dossier d'appareil sans fiche reste absent de la liste des appareils.
- Les fichiers de **cet** appareil faits de zéros restent réécrits ou réparés comme des fichiers abîmés.
- Une liste de retraits non téléchargée n'est pas vue tant qu'elle n'est pas là : comportement gardé.

## Hors périmètre

- Demander au système de télécharger un fichier.`,
  },
  {
    cle: 'B3.17',
    numero: 665,
    epique: 'B3',
    titre: 'feat(sync): synchroniser la bibliothèque de décorations',
    taille: 'M',
    dependances: [],
    priorite: 'medium',
    domaines: ['core', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{B3}} · **Phase :** 3 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** #662, #663

## Contexte

Une décoration posée sur une page suit la page : elle est dans son contenu, et son image est une pièce jointe, envoyée au coffre avec les autres. **La bibliothèque « Mes images », elle, est un réglage local** (\`decor.library\`).

Les images de la bibliothèque arrivent donc sur les autres appareils, puisque toutes les pièces jointes sont synchronisées, mais leur liste n'y arrive pas. Le sélecteur ne les propose pas, la fenêtre « Pièces jointes » les donne pour inutilisées, et réimporter le même zip crée de nouveaux fichiers. Avec les collections de #663, cela peut représenter des centaines d'images par appareil.

## À faire

- **Publier la bibliothèque** de chaque appareil dans son dossier du coffre, en un fichier chiffré, sur le modèle de \`spaces.enc\` (\`docs/SYNC-FORMAT.md\` § 8) : collections, noms, étiquettes, identifiants des pièces jointes. Les images ne sont pas recopiées.
- **Fusionner** à chaque passage : ajouts des deux côtés gardés, dernier renommage retenu, retraits datés, pour qu'une collection retirée ne revienne pas depuis un autre appareil.
- **Première synchronisation** de deux bibliothèques déjà remplies : union, sans doublon quand l'image est la même.
- **Citations** : les images d'une bibliothèque reçue sont citées sur l'appareil qui la reçoit, et ne sont plus proposées au nettoyage.
- **Image pas encore arrivée** : l'entrée est affichée en attente, jamais retirée.
- **Documentation** : \`docs/SYNC-FORMAT.md\` et \`docs/ARCHITECTURE.md\` à jour.

## Critères d'acceptation

- [ ] Deux appareils : une collection importée sur l'un se pose depuis le sélecteur de l'autre ; retirée sur l'un, elle disparaît de l'autre, et les décorations déjà posées restent
- [ ] Ajouts simultanés hors ligne des deux côtés : rien n'est perdu
- [ ] Un fichier de bibliothèque illisible ou non téléchargé ({{B3.15}}) n'efface rien : il est compté et relu au passage suivant
- [ ] Un appareil resté sur une version antérieure ignore le fichier et continue de se synchroniser
- [ ] Passage sans changement mesuré avant et après, avec 5 000 images : aucun fichier réécrit
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues ; moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Hors périmètre

- Synchroniser les autres réglages (thèmes, styles de page, modèles).`,
  },
  {
    cle: 'C4a.1',
    numero: 103,
    epique: 'C4a',
    titre: 'feat(ai): relecture avec propositions acceptables une à une',
    taille: 'L',
    dependances: ['F5.3'],
    contexte: 'Relecture orthographique et stylistique.',
    aFaire: [
      'Orthographe locale (hunspell, comme `SpellField` de Gitsune), sans IA',
      "Style par l'IA : propositions en marques, accepter ou refuser une à une, tout accepter",
    ],
    criteres: ['Aucun envoi sans action explicite', 'Annulable en une fois'],
  },
  {
    cle: 'C4a.2',
    numero: 104,
    epique: 'C4a',
    titre: 'feat(ai): rédiger, continuer, reformuler, résumer, traduire, extraire les tâches',
    taille: 'M',
    dependances: ['F5.3'],
    contexte: "Actions d'écriture en flux.",
    aFaire: [
      'Actions sur la sélection ou le bloc, résultat en blocs insérables',
      'Extraction de tâches vers la base Tâches',
    ],
    criteres: ['Réponses en flux, Arrêter possible', 'Seul le texte choisi est envoyé'],
  },
  {
    cle: 'C4a.3',
    numero: 7,
    epique: 'C4a',
    titre: 'feat(ai): discussion avec la page en contexte et actions personnelles',
    taille: 'M',
    dependances: ['C4a.2', 'D1.1'],
    contexte: "Reprend #7 (la partie flux est livrée par l'épique F5).",
    aFaire: [
      'Panneau de discussion ancrable, page courante en contexte (sur accord)',
      'Insérer une réponse en blocs en un clic',
      'Actions personnelles (consignes enregistrées)',
    ],
    criteres: ["Le journal verrouillé n'est jamais proposé en contexte"],
  },
  {
    cle: 'C5.1',
    numero: 105,
    epique: 'C5',
    titre: 'spike(mobile): prototype iPad et mesure de la latence du trait',
    taille: 'M',
    dependances: [],
    contexte: "Vérifier WKWebView avant d'investir (ADR 0009 ; reprend la partie iPad de #16).",
    aFaire: [
      'Build Tauri iOS en local',
      'Mesures : latence du trait, pression et inclinaison du Pencil, rejet de la paume, double toucher',
      'Rapport et décision (plan B PencilKit si > 16 ms)',
    ],
    criteres: ['Rapport chiffré dans `docs/` et décision notée'],
    domaines: ['mobile', 'ink'],
    etiquettes: ['type: spike', 'ci:macos'],
  },
  {
    cle: 'C5.2',
    numero: 2,
    epique: 'C5',
    titre: 'feat(ink): carnets de plusieurs pages, miniatures et zoom fluide',
    taille: 'L',
    dependances: ['B1.2'],
    contexte: "Un carnet = une page aujourd'hui.",
    aFaire: [
      '`NotebookContent.pages[]`, migration des carnets existants',
      'Miniatures, insérer, réordonner, papier par page',
      'Zoom fluide (pincer, Ctrl + molette), défilement vertical',
    ],
    criteres: ['Carnet de 200 pages ouvert en < 400 ms', 'Aucun carnet v0.1 perdu'],
  },
  {
    cle: 'C5.3',
    numero: 3,
    epique: 'C5',
    titre: 'feat(ink): outil lasso',
    taille: 'M',
    dependances: ['C5.2'],
    contexte: 'Corriger une note manuscrite sans la réécrire.',
    aFaire: [
      'Sélection au lasso (test point-dans-polygone)',
      'Déplacer, redimensionner, pivoter, recolorer, dupliquer, copier entre pages',
      'Intégré à annuler et rétablir',
    ],
    criteres: ['Utilisable au stylet et à la souris'],
  },
  {
    cle: 'C5.4',
    numero: 106,
    epique: 'C5',
    titre: 'feat(ink): surligneur, gomme par zone, formes reconnues, rejet de la paume',
    taille: 'M',
    dependances: ['C5.2'],
    contexte: 'Outils de base de GoodNotes.',
    aFaire: [
      "Surligneur sous l'encre (couleur du thème)",
      'Gomme par tracé et par zone',
      'Formes reconnues (trait, rectangle, cercle, flèche) après un maintien',
      'Rejet de la paume quand un stylet est détecté',
    ],
    criteres: ['Latence du trait toujours < 16 ms'],
  },
  {
    cle: 'C5.5',
    numero: 107,
    epique: 'C5',
    titre: 'feat(ink): images et zones de texte dans les pages',
    taille: 'M',
    dependances: ['C5.2'],
    contexte: 'Mélanger photos, texte au clavier et encre.',
    aFaire: [
      'Images (import, collage), zones de texte avec police du carnet',
      'Sélection au lasso commune',
    ],
    criteres: ['Exportées en PDF et SVG'],
  },
  {
    cle: 'C5.6',
    numero: 108,
    epique: 'C5',
    titre: "feat(ink): importer un PDF pour l'annoter et exporter le carnet annoté",
    taille: 'L',
    dependances: ['C5.2'],
    contexte: 'Diapositives de cours, formulaires (reprend la partie PDF de #12).',
    aFaire: [
      'Rendu pdf.js en fond de page, une page PDF = une page de carnet',
      'Export du PDF annoté',
    ],
    criteres: ["PDF de 100 pages importé sans bloquer l'interface"],
  },
  {
    cle: 'C5.7',
    numero: 10,
    epique: 'C5',
    titre: "feat(editor): blocs d'encre dans les documents",
    taille: 'M',
    dependances: ['C5.2'],
    contexte: "Écrire au stylet au milieu d'un document.",
    aFaire: [
      'Nœud TipTap `inkBlock` réutilisant `features/ink`',
      'Insertion par `/` ou quand le stylet touche une zone vide',
    ],
    criteres: ['Exporté dans tous les formats'],
    domaines: ['ink', 'editor'],
  },
  {
    cle: 'C5.8',
    numero: 109,
    epique: 'C5',
    titre: 'feat(sync): synchronisation des carnets tracé par tracé',
    taille: 'M',
    dependances: ['B3.3', 'C5.2'],
    contexte: 'Un iPad et un PC écrivent dans le même carnet.',
    aFaire: ['Un tracé = un élément de `Y.Array` par page', 'Migration des carnets existants'],
    criteres: ['Tracés ajoutés en parallèle sur deux appareils tous conservés (test)'],
    domaines: ['ink', 'storage'],
  },
  {
    cle: 'C5.9',
    numero: 628,
    epique: 'C5',
    titre:
      "fix(ink): la page d'un carnet ne s'ajuste pas à la largeur de sa zone, elle est coupée des deux côtés",
    taille: 'S',
    dependances: [],
    domaines: ['ink'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C5}} · **Phase :** 4 · **Taille :** S · **Priorité :** haute

## Contexte

Une page de carnet devrait s'ajuster à la largeur de sa zone (« Largeur ajustée : la colonne des pages (responsive, mobile compris) », \`src/features/ink/NotebookEditor.tsx\`), le zoom se réglant autour de cette largeur. Dans les faits elle garde sa largeur de 1 000 px dès que la zone est plus étroite : la page est coupée des deux côtés, et le zoom affiche « 100 % ».

Vu pendant la relecture de la PR #613, mesuré ensuite sur \`main\` dans le moteur de démonstration (\`npm run dev\`, carnet « Croquis », les deux panneaux ouverts), dans WebKit et dans Chromium :

| Fenêtre | Zone de la page | Page | Coupé de chaque côté |
| --- | --- | --- | --- |
| 1 920 px | 1 000 px | 1 000 px | 0 |
| 1 440 px | 783 px | 1 000 px | 109 px |
| 1 280 px | 623 px | 1 000 px | 189 px |
| 1 024 px | 667 px | 1 000 px | 167 px |
| 390 px (fenêtre réduite depuis 1 280 px) | 329 px | 1 000 px | 336 px |

Ce que l'on perd :

- le bord gauche et le bord droit de la page ne se voient pas sans défiler ou dézoomer à la main ;
- dans Chromium (WebView2 sous Windows), la partie gauche est hors d'atteinte : \`.paper-viewport\` centre son contenu (\`justify-content: center\`) et ne défile que vers la droite (\`scrollLeft\` de 0 à 183 à 1 280 px). Un tracé, une image ou un lien de PDF ({{G1.5}}) qui s'y trouve ne peut être ni vu ni touché à 100 % ;
- dans WebKit (macOS), le défilement va des deux côtés (\`scrollLeft\` de −188 à 189), mais la page s'ouvre quand même coupée.

## Cause

La largeur ajustée se mesure sur \`.notebook-pages\` (\`ResizeObserver\`, \`setBase(contentRect.width / PAGE_WIDTH)\`), et cette colonne a \`width: 100%\` avec \`min-width: min-content\` (\`src/features/ink/notebook.css\`). Sa largeur ne peut donc pas descendre sous celle de la page qu'elle contient : la page, dessinée à l'échelle 1 au premier rendu, tient la colonne à 1 000 px, et l'échelle mesurée reste 1. La mesure ne peut que grandir (fenêtre de 1 920 px : 1 000 px), jamais rétrécir ; réduire la fenêtre ensuite ne change rien. Les deux lignes datent des carnets de plusieurs pages (#280).

## À faire

- [ ] Mesurer la largeur disponible sur un élément que la page ne tient pas ouvert (la zone \`.paper-viewport\`, pas la colonne des pages), pour que la largeur ajustée suive la zone dans les deux sens
- [ ] Garder le défilement horizontal quand le zoom dépasse la largeur ajustée, et rendre toute la page atteignable des deux côtés dans Chromium comme dans WebKit (pas de contenu centré qui déborde à gauche)
- [ ] Vérifier ce qui dépend de l'échelle : point gardé sous le pointeur au zoom, pages montées à l'écran (\`measure\`), retour après un lien suivi ({{G1.5}}), zones de toucher de la couche des liens, miniatures
- [ ] Un essai qui échoue aujourd'hui : zone plus étroite que la page, la page tient dans la zone à 100 %

## Critères d'acceptation

- [ ] À 1 280 px et à 390 px, en clair et en sombre, avec et sans les panneaux : la page entière est visible à 100 %, dans WebKit et dans Chromium
- [ ] Réduire puis agrandir la fenêtre, ouvrir ou fermer un panneau : la page suit, sans à-coup et sans perdre la page en cours
- [ ] Zoom au-delà de la largeur ajustée : toute la page s'atteint en défilant, à gauche comme à droite
- [ ] Latence du trait et cibles des carnets inchangées (ADR 0007) : mesure avant et après
- [ ] Aucune régression des fonctions des carnets listées dans le README (encre, lasso, images, texte, PDF, export)`,
  },
  {
    cle: 'C5.10',
    numero: 664,
    epique: 'C5',
    titre: "fix(export): reprendre les décorations dans les exports et à l'impression",
    taille: 'M',
    dependances: ['D4.3'],
    domaines: ['ink'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C5}} · **Phase :** 4 · **Taille :** M · **Priorité :** haute
**Dépend de :** {{D4.3}}

## Contexte

Les décorations (autocollants, washi tapes, tampons et images importées, {{D4.3}}) s'affichent sur une page, mais **aucun export ne les reprend** : \`src/features/export/\` ne lit nulle part le champ \`decorations\` d'un carnet, ni l'attribut du même nom d'un document.

Constaté le 16 décembre 2026 dans la démo, sur \`4c7d6d15\` : un PDF de 100 pages importé dans un carnet, trois traits et un autocollant sur une page. Dans le PDF exporté, les traits sont à leur place, l'autocollant manque, et rien ne le dit.

## À faire

- **Carnets** : décorations dans l'export PDF (fond vectoriel compris), l'export SVG et l'impression, à leur place, leur taille et leur rotation, **au-dessus de l'encre** comme à l'écran, pour chaque taille de page (ADR 0022).
- **Motifs intégrés** : dessinés en vectoriel. Leurs teintes sont des jetons du thème : à l'export, elles prennent des couleurs fixes lisibles sur papier, déclarées dans \`src/features/theme/contentColors.ts\` avec leurs contrastes.
- **Images importées** : PNG avec transparence et SVG assainis. Une même image posée plusieurs fois n'est écrite qu'une fois dans le PDF.
- **Tampons** : texte traduit et date, comme à l'écran.
- **Documents** : décorations reprises par l'export HTML. Dans un PDF, un Word ou une impression, la mise en page n'est pas celle de l'écran et une position libre n'y a pas d'équivalent exact : si elles ne sont pas reprises, la fenêtre d'export le dit avant l'export.
- **Au passage** : le PDF annoté pèse environ le double de l'original (6,9 Mo donnent 13,6 Mo pour 100 pages). Pistes : \`annotatedPdf.ts\` incorpore les pages une par une (\`embedPage\`) et recopie les ressources communes ; les contenus des pages incorporées semblent écrits sans compression. À mesurer, puis corriger si c'est simple.

## Critères d'acceptation

- [ ] Un carnet avec un motif de chaque sorte et une image tournée : l'écran et les trois sorties superposés, écart mesuré
- [ ] Un carnet sans décoration donne les mêmes exports qu'avant
- [ ] Une pièce jointe manquante n'arrête pas l'export
- [ ] Aucune décoration ne disparaît sans que l'utilisateur en soit prévenu
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues ; moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes`,
  },
  {
    cle: 'C5.11',
    numero: 666,
    epique: 'C5',
    titre: 'feat(ink): dupliquer une page de carnet, avec ou sans son contenu',
    taille: 'S',
    dependances: ['C5.2', 'C5.6'],
    priorite: 'medium',
    domaines: ['ink'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C5}} · **Phase :** 4 · **Taille :** S · **Priorité :** moyenne
**Dépend de :** {{C5.2}}, {{C5.6}}

## Contexte

Un planificateur en PDF (menu de la semaine, suivi du budget…) s'importe bien dans un carnet, mais chaque page ne sert qu'une fois. Le menu d'une page (\`PageStrip.tsx\`) permet d'insérer une page, de la monter, de la descendre et de la supprimer, **pas de la dupliquer**. Pour un nouveau menu chaque semaine, il faut réimporter tout le PDF.

## À faire

- **Dupliquer la page** : copie placée juste après, avec son papier, sa taille, son fond PDF, ses tracés, ses objets et ses décorations.
- **Dupliquer vierge** : seulement le papier, la taille et le fond PDF. C'est le geste pour réutiliser un modèle.
- Les deux dans le menu de la page, au clavier et annulables ; la page créée est affichée et reçoit le focus.
- Le PDF de fond n'est pas recopié : la nouvelle page cite la même pièce jointe et la même page du PDF.

## Critères d'acceptation

- [ ] La copie a ses propres identifiants (page, tracés, objets, décorations) : modifier l'une ne change pas l'autre, y compris après une synchronisation entre deux appareils
- [ ] Une page dont les tracés ne sont pas encore chargés (\`strokeCount\`) se duplique en entier : ses tracés sont lus avant la copie
- [ ] Les liens du PDF continuent de marcher sur la copie
- [ ] Annuler retire la copie, rétablir la remet
- [ ] Mesuré sur un carnet de 200 pages
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues ; moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Hors périmètre

- Copier une page vers un autre carnet, et une bibliothèque de modèles de pages.`,
  },
  {
    cle: 'C5.12',
    numero: 669,
    epique: 'C5',
    titre: "fix(export): reprendre le fond PDF d'un carnet à l'impression",
    taille: 'S',
    dependances: [],
    priorite: 'medium',
    domaines: ['ink'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C5}} · **Phase :** 4 · **Taille :** S · **Priorité :** moyenne
**Dépend de :** #664

## Contexte

Un carnet dont les pages portent un PDF ({{C5.6}}) **s'imprime sans ce fond** : l'encre, les images et les textes sortent sur une feuille blanche, et rien ne le dit. Un planificateur ou un formulaire annoté est donc inutilisable une fois imprimé.

Constaté le 16 décembre 2026 dans la démo, pendant la relecture de la PR #667. Le défaut est déjà sur \`main\` (\`4c7d6d15\`), la PR ne l'a pas introduit.

**Cause** : \`printPage\` (\`src/features/export/print.ts\`) ne lit que les images posées sur les pages (\`notebookImageData\`). L'export SVG ajoute les pages PDF rendues en images (\`notebookPdfImageData\`), l'export PDF glisse les pages d'origine dessous (\`annotatedPdf.ts\`) ; l'impression ne fait ni l'un ni l'autre, et \`svg.ts\` laisse la zone vide quand l'image manque.

Contournement : exporter le carnet en PDF, puis imprimer ce fichier.

## À faire

- **Fond repris à l'impression**, à sa place et à sa taille sous l'encre, pour chaque taille de page (ADR 0022), pages tournées ou rognées comprises. Deux voies à comparer, et à trancher dans la PR :
  - les pages PDF en images, comme l'export SVG : le plus simple, mais 1 240 px de large ne font qu'environ 150 points par pouce sur une feuille A4. Vérifier que le petit texte reste net sur papier, et relever la définition si besoin ;
  - imprimer le PDF annoté lui-même : fond vectoriel, mais l'impression d'un PDF depuis un iframe n'est pas assurée dans les trois WebView.
- **Gros carnets** : les pages sont rendues une à une. Mesurer la durée et la mémoire sur 100 et 200 pages, et montrer que l'impression se prépare si l'attente se voit.
- **Rien en silence** : un PDF absent ou une page illisible n'arrête pas l'impression, mais l'utilisateur en est prévenu, comme pour les décorations manquantes (#664). Même règle pour les exports PDF et SVG, où une page de fond illisible reste blanche sans un mot.

## Critères d'acceptation

- [ ] Un carnet à fond PDF, avec encre, image et décoration : l'impression et le PDF exporté superposés, écart mesuré
- [ ] Pages de tailles différentes, en portrait et en paysage, et une page de PDF tournée : fond à sa place
- [ ] Petit texte du PDF lisible sur papier (définition mesurée, indiquée dans la PR)
- [ ] Un PDF absent : le reste s'imprime, et l'utilisateur est prévenu
- [ ] Un carnet sans PDF donne la même impression qu'avant
- [ ] Durée et mémoire mesurées à 100 et à 200 pages
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues ; moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Hors périmètre

- La feuille blanche que le WebKit de macOS ajoute après chaque page A4 (notée dans \`docs/PERFORMANCE.md\`).`,
  },
  {
    cle: 'C5.13',
    numero: 675,
    epique: 'C5',
    titre: "fix(export): une feuille blanche après chaque page d'un carnet imprimé sur macOS",
    taille: 'S',
    dependances: [],
    priorite: 'medium',
    domaines: ['ink'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C5}} · **Phase :** 4 · **Taille :** S · **Priorité :** moyenne
**Dépend de :** #669

## Contexte

Sur macOS, l'impression d'un carnet ajoute **une feuille blanche après chaque page A4** : un carnet de 100 pages en donne 200. Le défaut est ancien (noté dans \`docs/PERFORMANCE.md\` pendant le lot 3 de l'ADR 0022, hors de ce lot), et il n'apparaît pas dans Chromium.

Constaté avec \`WKWebView.printOperation\` vers un PDF, sur un carnet de 100 pages et sur trois pages fabriquées. Pas encore regardé dans l'application elle-même, ni sur une vraie imprimante.

**Cause** : \`NOTEBOOK_STYLES\` (\`src/features/export/html.ts\`) donne à chaque page \`height: 297mm\`, soit toute la feuille, puis \`break-after: page\`. Dans le WebKit de macOS, la page déborde d'une fraction de millimètre sur la feuille suivante, et le saut laisse celle-ci blanche. Mesuré sur trois pages :

| Règle d'impression de la page | Feuilles | Blanches |
| --- | --- | --- |
| \`297mm\` et \`break-after: page\` (actuelle) | 6 | 3 |
| \`297mm\` et \`break-before: page\` entre deux pages | 6 | 3 |
| \`297mm\`, sans saut | 4 | 1 |
| \`296.9mm\` et \`break-after: page\` | 6 | 3 |
| \`296.5mm\` et \`break-after: page\` | 3 | 0 |
| \`296mm\` et \`break-after: page\` | 3 | 0 |
| \`100vh\` et \`break-after: page\` | 3 | 0 |

Contournement : exporter le carnet en PDF, puis imprimer ce fichier.

## À faire

- **Une feuille par page** sur macOS, pour un carnet comme pour toute page imprimée par les mêmes styles (tableau blanc, diagramme s'ils y passent).
- **Choisir la règle la plus sûre** entre une hauteur un peu réduite (\`296.5mm\`) et \`100vh\`, sans décaler ni réduire visiblement la page : l'écart avec l'export PDF reste mesuré, comme dans #669.
- **Pages en paysage et de tailles différentes** (ADR 0022) : même contrôle, y compris la solution de repli \`max-width: 100%\` du WebKit de macOS, qui imprime ces pages sur une feuille en portrait.
- **Format A5** (\`size: A5\`, fiche de recette) : vérifier que la même marge y est juste.

## Critères d'acceptation

- [ ] Carnet de trois pages A4, puis de 100 pages : autant de feuilles que de pages dans \`WKWebView.printOperation\`, aucune blanche
- [ ] Carnet mêlant portrait, paysage et page haute : aucune feuille blanche
- [ ] Dernière page : pas de feuille blanche à la fin
- [ ] Chromium : même nombre de feuilles qu'avant, écart avec l'export PDF mesuré (0,5 mm au plus)
- [ ] Vérifié dans l'aperçu d'impression de l'application sur macOS
- [ ] Critères communs (\`CLAUDE.md\`) : aucune régression des fonctions du README ; vérifications locales vertes

## Hors périmètre

- L'orientation des feuilles en paysage sur macOS, que WebKit n'applique pas (ADR 0022).`,
  },
  {
    cle: 'D5.1',
    numero: 110,
    epique: 'D5',
    titre: 'feat(journal): page du jour, calendrier et « il y a un an »',
    taille: 'M',
    dependances: ['D4.1'],
    contexte: 'Maquette : `a-light-journal.webp`.',
    aFaire: [
      'Type de page Journal, page du jour créée automatiquement ou par raccourci',
      'Calendrier de navigation, « ce jour-là »',
      'Humeur, météo saisie à la main, photos, clavier ou stylet',
    ],
    criteres: ["Widget « il y a un an » de l'accueil branché"],
  },
  {
    cle: 'D5.2',
    numero: 111,
    epique: 'D5',
    titre: 'feat(security): verrouillage du journal par phrase secrète',
    taille: 'L',
    dependances: ['D5.1'],
    contexte: 'ADR 0012.',
    aFaire: [
      'Clé de données enveloppée (Argon2id), clé de secours de 24 mots',
      'Contenu chiffré au repos (XChaCha20-Poly1305), aucune métadonnée parlante en clair',
      'Verrouillé : hors index, sans miniature, rétrolien ni tâche ; verrouillage automatique',
      'Arbre React remonté au verrouillage (`key`)',
      '`docs/SECURITY.md` : modèle de menace',
    ],
    criteres: [
      'Aucun texte du journal lisible dans `notylus.db` verrouillé (test)',
      "Jamais envoyé à l'IA sans confirmation",
    ],
    etiquettes: ['type: security'],
  },
  {
    cle: 'D5.3',
    numero: 112,
    epique: 'D5',
    titre: 'feat(security): déverrouillage biométrique du journal',
    taille: 'M',
    dependances: ['D5.2'],
    contexte: 'Windows Hello, Touch ID (ADR 0012).',
    aFaire: [
      'Trait `BiometricKeystore` aligné sur la conception de Kagiryu',
      'Enveloppe gardée dans le trousseau protégé par la biométrie',
    ],
    criteres: ['La phrase secrète reste toujours possible'],
    priorite: 'medium',
    etiquettes: ['type: security'],
  },
  {
    cle: 'D6.1',
    numero: 113,
    epique: 'D6',
    titre: 'feat(journal): saisie rapide à puces et signes du bullet journal',
    taille: 'M',
    dependances: ['D5.1'],
    contexte: 'Bullet journal au clavier.',
    aFaire: [
      'Puces : tâche •, événement ○, note –, priorité, inspiration',
      'Migration (>, <), tâche abandonnée barrée',
      'Raccourcis nommés',
    ],
    criteres: ['Tout se fait au clavier'],
  },
  {
    cle: 'D6.2',
    numero: 114,
    epique: 'D6',
    titre: 'feat(journal): index, future log, monthly log et daily log reliés',
    taille: 'M',
    dependances: ['D6.1', 'B2.1'],
    contexte: 'Structure du bullet journal générée.',
    aFaire: ['Génération des logs et liens entre eux', 'Index tenu à jour automatiquement'],
    criteres: ["Navigation d'un log à l'autre en un clic"],
  },
  {
    cle: 'D6.3',
    numero: 115,
    epique: 'D6',
    titre: "feat(journal): suivis d'habitudes, d'humeur et de lecture",
    taille: 'M',
    dependances: ['D6.1', 'C5.2'],
    contexte: 'Grilles cochables au clavier ou au stylet.',
    aFaire: [
      'Grilles de suivi (habitudes, humeur, lecture)',
      'Gabarits manuscrits sur papiers pointillés',
    ],
    criteres: ['Coché au stylet = coché au clavier (même donnée)'],
  },
  {
    cle: 'D6.4',
    numero: 116,
    epique: 'D6',
    titre: 'feat(journal): les puces alimentent le panneau Tâches',
    taille: 'S',
    dependances: ['D6.1', 'B2.3'],
    contexte: 'Les tâches du bullet journal rejoignent les autres.',
    aFaire: ['Puces de tâches matérialisées dans `tasks`'],
    criteres: ['Cocher dans le panneau coche la puce'],
  },
  {
    cle: 'D7.1',
    numero: 117,
    epique: 'D7',
    titre: 'feat(templates): refonte visuelle des 18 modèles',
    taille: 'M',
    dependances: ['D4.1'],
    contexte: 'Les modèles actuels doivent suivre la direction Papeterie.',
    aFaire: [
      'Apparence par objet, couvertures, papiers adaptés',
      'Aperçus du navigateur de modèles regénérés',
    ],
    criteres: ['Textes des modèles dans les trois langues'],
    domaines: ['ui'],
  },
  {
    cle: 'D7.3',
    numero: 232,
    epique: 'D7',
    titre: "feat(portfolio): page Portfolio de médias et bloc d'intégration",
    taille: 'L',
    dependances: [],
    contexte:
      "Demande de l'auteur (15 novembre 2026) : rassembler des images, liens, vidéos YouTube, fichiers… dans une sorte de portfolio, et intégrer ces médias dans les pages.",
    aFaire: [
      'Type de page Portfolio, contenu versionné (`docs/formats/portfolio.md`) : image, vidéo, lien, fichier, note ; titre, légende, étiquettes',
      "Ajout par bouton, glisser-déposer, collage d'une adresse ou d'une image ; pièces jointes avec vignette réduite",
      'Mosaïque, grille, liste ; filtres par type et étiquette ; recherche ; tri ; réordonner',
      'Visionneuse : image, lecteur vidéo, aperçu de lien, PDF ; précédent / suivant au clavier',
      'Bloc de document `/Portfolio`',
    ],
    criteres: [
      'Utilisable au clavier (ajout, parcours, visionneuse, réordonner)',
      "Une image ou un fichier ajouté survit à l'export complet et à la synchronisation",
    ],
    domaines: ['ui'],
  },
  {
    cle: 'D7.2',
    numero: 118,
    epique: 'D7',
    titre:
      'feat(templates): carnets de lecture et de voyage, notes de réunion, Cornell avec résumé',
    taille: 'L',
    dependances: ['D7.1'],
    contexte:
      'Chaque usage a sa mise en page et ses outils (à découper si besoin). Le livre de recettes a ses propres issues ({{D7.4}} à {{D7.8}}).',
    aFaire: [
      'Lecture (fiche livre, citations, avancement)',
      'Voyage (itinéraire, photos, carte hors ligne simplifiée)',
      'Réunion (participants, décisions, actions vers les tâches)',
      'Cornell avec zone de résumé',
    ],
    criteres: ['Actions de réunion visibles dans le panneau Tâches'],
    domaines: ['ui'],
  },
  {
    cle: 'D7.4',
    epique: 'D7',
    titre: 'feat(templates): livre de recettes, galerie et fiche mise en page',
    taille: 'M',
    dependances: ['D7.1'],
    contexte:
      "Demande de l'auteur (21 novembre 2026) : ouvrir un carnet « Livre de recettes » où chaque fiche a sa propre mise en page (photo, ingrédients, nombre de personnes…). Une base pré-réglée : filtres, tris, recherche et synchronisation viennent avec.",
    aFaire: [
      'Modèle « Livre de recettes » : base avec photo, catégorie (entrée, plat, dessert…), personnes, temps de préparation et de cuisson, difficulté, régime, étiquettes, note',
      'Vue Galerie par défaut avec la photo en couverture ; vues « Rapides (moins de 30 min) » et « Par catégorie »',
      'Fiche mise en page (pleine page et volet) : photo en tête, titre, pastilles (personnes, temps, difficulté), ingrédients et étapes en deux colonnes (une seule sur écran étroit), notes et variantes',
      "Impression d'une fiche (A5 ou A4), couleurs de contenu seulement",
      "Trois recettes d'exemple dans le moteur de démonstration ; textes en trois langues, aide",
    ],
    criteres: [
      "Une recette se crée, se filtre et s'imprime sans réglage",
      "Fiche utilisable au clavier et au lecteur d'écran",
    ],
    domaines: ['ui'],
  },
  {
    cle: 'D7.5',
    epique: 'D7',
    titre: 'feat(editor): blocs Ingrédients (recalcul des portions) et Étapes (minuteurs)',
    taille: 'M',
    dependances: ['D7.4'],
    contexte:
      "Ce qui distingue une recette d'un document : des quantités qui suivent le nombre de personnes et des étapes minutées. Sans conversion d'unités ni valeurs nutritionnelles (choix de l'auteur).",
    aFaire: [
      "Bloc Ingrédients : lignes structurées (quantité, unité, ingrédient, précision), saisie libre analysée (« 200 g de farine », « 1/2 citron ») ; seules les quantités d'origine et le nombre de personnes de base sont enregistrés",
      'Choix du nombre de personnes dans la fiche : quantités affichées recalculées et arrondies, fractions lisibles (½, ¾) ; un ingrédient sans quantité (« sel ») reste tel quel',
      'Cases à cocher en cuisinant (état local, non enregistré)',
      'Bloc Étapes : numérotées, minuteur facultatif par étape (« Cuire 12 min »), notification à la fin, plusieurs minuteurs à la fois',
      'Cœur Rust : conversion Yjs, texte indexé par la recherche ; exports HTML, PDF, DOCX et Markdown',
    ],
    criteres: [
      'Recalcul juste pour les quantités entières, décimales et fractionnaires (tests)',
      "Minuteurs annoncés aux lecteurs d'écran, « réduire les animations » respecté",
    ],
  },
  {
    cle: 'D7.6',
    epique: 'D7',
    titre: 'feat(recipes): mode « en cuisine » et liste de courses',
    taille: 'M',
    dependances: ['D7.5'],
    contexte:
      'Cuisiner avec la recette sous les yeux, et préparer les courses de plusieurs recettes.',
    aFaire: [
      'Mode « en cuisine » : plein écran, gros caractères, une étape à la fois avec ses ingrédients et son minuteur, écran maintenu allumé, navigation au clavier, au toucher et par balayage',
      "Liste de courses : choix de recettes et de leurs personnes, ingrédients regroupés et additionnés quand l'unité est la même, classés par rayon (étiquette facultative)",
      'Envoi vers une page de liste à cocher (ou une liste existante) ; aucun service extérieur',
    ],
    criteres: [
      '« 3 œufs » et « 2 œufs » donnent « 5 œufs » ; des unités différentes restent sur deux lignes',
      'Mode « en cuisine » utilisable sans souris',
    ],
  },
  {
    cle: 'D7.7',
    epique: 'D7',
    titre: "feat(recipes): import d'une recette depuis une page web",
    taille: 'S',
    dependances: ['D7.5'],
    contexte:
      'La plupart des sites de cuisine publient leur recette au format schema.org/Recipe (JSON-LD) : elle se lit sans extraire le texte de la page.',
    aFaire: [
      '« Importer depuis une adresse » : page lue seulement à la demande, par le client HTTP commun (refus des adresses locales et privées), désactivé par défaut',
      'Lecture du JSON-LD `Recipe` : titre, photo (téléchargée en pièce jointe), personnes, temps (durées ISO 8601), ingrédients, étapes, catégorie',
      "Aperçu avant l'ajout ; ce qui n'a pas pu être lu est signalé ; lien vers la source gardé dans la fiche",
    ],
    criteres: [
      'Pages fictives de test dans le dépôt (aucune page réelle)',
      "Une page sans recette structurée est signalée, rien n'est inventé",
    ],
  },
  {
    cle: 'D7.8',
    epique: 'D7',
    titre: 'feat(export): livre de recettes en PDF',
    taille: 'M',
    dependances: ['D7.5', 'L1.5'],
    contexte:
      "Imprimer ou offrir son livre de recettes. Reprend l'assemblage des projets Livre (ADR 0016) et l'export PDF du livre ({{L1.5}}).",
    aFaire: [
      'Couverture (photo ou couverture dessinée), sommaire par catégorie, une recette par page (ou deux par page en A4 paysage)',
      'Choix des recettes (toutes, une vue, une sélection) ; mise en page de la fiche reprise',
    ],
    criteres: [
      "Un livre de 100 recettes avec photos sort en moins de 10 s, hors du fil de l'interface",
    ],
  },
  {
    cle: 'C1.1',
    numero: 119,
    epique: 'C1',
    titre: 'feat(diagram): page Diagramme et format versionné',
    taille: 'M',
    dependances: [],
    contexte:
      "ADR 0008 : React Flow (`@xyflow/react`). Avancée le 14 novembre 2026 à la demande de l'auteur (éditeur façon Visio / draw.io), avant le modèle typé (B1.2) : le contenu reste un JSON versionné et validé côté interface.",
    aFaire: [
      'Type de page Diagramme, `DiagramContent { schema, mode, nodes, edges, ink, viewport }`',
      '`docs/formats/diagram.md`',
      'Nœuds et arêtes thémés par les jetons',
    ],
    criteres: ['Licence et poids réel notés dans la PR'],
  },
  {
    cle: 'C1.2',
    numero: 120,
    epique: 'C1',
    titre: 'feat(diagram): cartes mentales au clavier',
    taille: 'L',
    dependances: ['C1.1'],
    contexte: "Clavier d'abord.",
    aFaire: [
      'Tab : enfant, Entrée : frère, Maj+Tab : remonter, Espace : replier, Alt+flèches : réorganiser',
      'Mise en page automatique (`d3-hierarchy`)',
    ],
    criteres: ['Une carte de 500 nœuds reste fluide'],
  },
  {
    cle: 'C1.3',
    numero: 121,
    epique: 'C1',
    titre: 'feat(diagram): organigrammes et flux',
    taille: 'M',
    dependances: ['C1.1'],
    contexte:
      "Formes, connecteurs, alignement. Avancée le 14 novembre 2026 à la demande de l'auteur, juste après #119.",
    aFaire: [
      'Formes de base, connecteurs avec étiquettes',
      'Aimantation et alignement',
      'Barre de style (forme, couleur, texte, tracé, flèches, pointillés), poignées de taille',
      'Guides d’alignement, aligner et répartir, dupliquer, annuler / rétablir',
      'Clavier : Tab, flèches, Entrée, C pour relier, raccourcis Ctrl',
    ],
    criteres: ['Utilisable au clavier'],
  },
  {
    cle: 'C1.4',
    numero: 122,
    epique: 'C1',
    titre: "feat(diagram): tableau blanc libre avec calque d'encre",
    taille: 'L',
    dependances: ['C1.1', 'C5.3'],
    contexte: 'Notes, formes, cadres et encre au stylet.',
    aFaire: [
      'Mode « board » à nœuds libres',
      "Calque d'encre réutilisant `features/ink` et le lasso",
      'Plan B Excalidraw évalué sur prototype si besoin (ADR 0008)',
    ],
    criteres: ['Latence du trait identique aux carnets'],
  },
  {
    cle: 'C1.5',
    numero: 123,
    epique: 'C1',
    titre: 'feat(editor): bloc diagramme et conversion depuis Mermaid',
    taille: 'M',
    dependances: ['C1.3'],
    contexte: 'Un diagramme est aussi un bloc de document.',
    aFaire: [
      'Bloc `diagram` : aperçu SVG, édition en place ou dans la page',
      'Conversion Mermaid → diagramme (flux, organigrammes), blocs Mermaid conservés',
    ],
    criteres: ['Exporté dans tous les formats de document'],
    domaines: ['diagrams', 'editor'],
  },
  {
    cle: 'C1.6',
    numero: 124,
    epique: 'C1',
    titre: 'feat(diagram): exports SVG, PNG et PDF, synchronisation',
    taille: 'M',
    dependances: ['C1.1', 'B3.3'],
    contexte: 'Export et sync des diagrammes.',
    aFaire: ['Export SVG natif, PNG et PDF par le pipeline existant', 'Nœuds et arêtes en `Y.Map`'],
    criteres: ['Modifications concurrentes fusionnées (test)'],
  },
  {
    cle: 'C1.8',
    numero: 230,
    epique: 'C1',
    titre: 'feat(diagram): bibliothèque de formes par catégories',
    taille: 'L',
    dependances: ['C1.3'],
    contexte:
      "Demande de l'auteur (15 novembre 2026) : une bibliothèque riche, classée par catégories et types de diagrammes, comme celles de Visio ou de draw.io.",
    aFaire: [
      'Registre des formes : catégorie, taille par défaut, géométrie, disposition du texte (centré, compartiments, sous une icône, bandeau)',
      'Catégories : général, flèches, logigramme, BPMN, UML, entité-relation, organigramme, réseau et infrastructure, maquettes, pictogrammes',
      'Panneau des formes : recherche, catégories repliables, formes récentes, glisser-déposer sur le canevas, ajout au clavier',
      'Une forme inconnue (version plus récente) est gardée telle quelle et affichée comme un rectangle',
    ],
    criteres: [
      'Plus de 100 formes, nommées dans les trois langues',
      'Utilisable au clavier : recherche, catégories, ajout',
    ],
  },
  {
    cle: 'C1.9',
    numero: 234,
    epique: 'C1',
    titre: 'feat(diagram): import de diagrammes draw.io et Visio',
    taille: 'L',
    dependances: ['C1.8'],
    contexte:
      "Demande de l'auteur (15 novembre 2026) : reprendre les diagrammes faits dans draw.io (diagrams.net) et Microsoft Visio.",
    aFaire: [
      'draw.io : `.drawio`, `.xml`, `.drawio.svg` ; pages compressées ou non ; groupes et couloirs ; texte HTML ; styles',
      'Visio : `.vsdx` ; pages ; formes via leurs masters ; texte ; groupes ; connecteurs',
      'Correspondance avec la bibliothèque de formes ; couleurs ramenées aux teintes du thème',
      'Bouton « Importer » et dépôt sur le canevas ; choix de la page ; compte rendu',
    ],
    criteres: [
      'Tests sur des fichiers draw.io et Visio, compressés ou non',
      '`.vsd` (binaire) refusé avec un message clair',
    ],
  },
  {
    cle: 'C1.7',
    numero: 125,
    epique: 'C1',
    titre: 'feat(ai): générer, compléter et transformer un diagramme',
    taille: 'M',
    dependances: ['C1.2', 'C4a.2'],
    contexte: 'Depuis une sélection ou une page, vers un plan ou des tâches, et inversement.',
    aFaire: [
      "Génération d'une carte mentale ou d'un flux depuis un texte",
      'Compléter un diagramme existant',
      'Transformer en plan de document ou en tâches',
    ],
    criteres: ['Proposition prévisualisée avant insertion'],
    domaines: ['diagrams', 'ai'],
  },
  {
    cle: 'C2.1',
    numero: 126,
    epique: 'C2',
    titre: 'feat(projects): page Projet',
    taille: 'M',
    dependances: ['B2.1'],
    contexte: "Vue d'ensemble d'un projet.",
    aFaire: [
      'Type de page Projet : description, état, liens vers idées, documents, diagrammes, roadmap, tâches',
      'Jalons',
    ],
    criteres: ['Toutes les pages liées visibles depuis le projet'],
  },
  {
    cle: 'C2.2',
    numero: 127,
    epique: 'C2',
    titre: 'feat(database): vue Chronologie (frise et Gantt)',
    taille: 'L',
    dependances: [],
    contexte:
      "Nouvelle vue de base de données, façon Microsoft Project. Avancée le 14 novembre 2026 à la demande de l'auteur, avant le reste de la phase 6 ; les dépendances entre tâches passent à {{C2.3}}, qui apporte la propriété Relation.",
    aFaire: [
      'Frise sur une ou deux dates, glisser pour déplacer ou étirer, au clavier aussi',
      'Colonnes des tâches (début, fin, durée), échelle jours, semaines ou mois, aujourd’hui',
      'Regroupement par une sélection avec barre récapitulative, jalons, avancement',
      'Modèles « Planning de projet », « Gestion de projet » et « Tâches et rappels »',
    ],
    criteres: ['Fluide sur 2 000 lignes, utilisable au clavier'],
    domaines: ['projects', 'editor'],
  },
  {
    cle: 'C2.3',
    numero: 128,
    epique: 'C2',
    titre: 'feat(database): relations entre bases et cumuls',
    taille: 'M',
    dependances: ['B2.2'],
    contexte: 'Reprend la partie relations et rollup de #15.',
    aFaire: [
      "Propriété Relation (une ou plusieurs lignes d'une autre base)",
      'Cumuls : somme, nombre, moyenne, min, max des lignes liées',
      'Dépendances entre tâches dans la chronologie (relation vers la même base, flèches, décalage des suivantes), reportées de {{C2.2}}',
    ],
    criteres: ['Relations indexées dans `links`'],
    domaines: ['projects', 'editor'],
  },
  {
    cle: 'C2.4',
    numero: 129,
    epique: 'C2',
    titre: 'feat(templates): modèle « Projet logiciel »',
    taille: 'S',
    dependances: ['C2.1', 'C2.2', 'C1.2'],
    contexte: "Assemble une carte mentale d'idées, une roadmap et un tableau de tâches.",
    aFaire: ['Modèle dans les trois langues'],
    criteres: ['Utilisé pour piloter Inkoi lui-même'],
    priorite: 'low',
  },
  {
    cle: 'C2.5',
    numero: 284,
    epique: 'C2',
    titre: 'fix(database): pied de tableau des calculs empilé dans la première colonne',
    taille: 'S',
    dependances: [],
    domaines: ['ui'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C2}} · **Phase :** 6 · **Taille :** S · **Priorité :** haute

## Contexte

Retour de l'auteur (20 novembre 2026) : l'affichage des options de calcul en bas des tableaux est cassé. Les cases « Calculer » sans calcul portent la classe \`empty\`, qui reprend le style global des états vides illustrés (\`display: flex\`) : elles sortent de la ligne et s'empilent dans la première colonne.

## À faire

- [ ] Classe propre au pied de tableau (\`aggregate-none\`)
- [ ] Résultat sur une ligne (ellipse si la colonne est étroite)

## Critères d'acceptation

- [ ] Une case de calcul par colonne, alignée sous la colonne
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'C2.6',
    numero: 288,
    epique: 'C2',
    titre: 'feat(database): vues Galerie, Liste et Blog, image des cartes',
    taille: 'L',
    dependances: [],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C2}} · **Phase :** 6 · **Taille :** L · **Priorité :** haute

## Contexte

Demande de l'auteur (20 novembre 2026), captures de Notion à l'appui : une vue en cartes avec image (galerie), une liste simple, et une vue Blog (image d'un côté ; titre, date, description et premières lignes de l'autre). Les images d'une ligne illustrent ses cartes.

## À faire

- [ ] Type de propriété « Fichiers et médias » (images en pièces jointes)
- [ ] Image de carte par vue : première image d'une propriété, première image du contenu, ou aucune ; recadrage ; taille des cartes
- [ ] Vue Galerie : cartes en grille, regroupement repliable, « Nouvelle page »
- [ ] Vue Liste : une ligne par page, icône, titre, propriétés choisies à droite
- [ ] Vue Blog : image, titre, date, description et premières lignes
- [ ] Les deux vues virtualisées, au clavier

## Critères d'acceptation

- [ ] 20 000 lignes fluides (ADR 0007)
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'C2.7',
    numero: 289,
    epique: 'C2',
    titre: 'feat(database): format Monnaie avec devise et deux décimales',
    taille: 'S',
    dependances: [],
    priorite: 'medium',
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C2}} · **Phase :** 6 · **Taille :** S · **Priorité :** moyenne

## Contexte

Demande de l'auteur (20 novembre 2026) : une colonne « Monnaie » qui affiche toujours deux décimales et le symbole d'une devise choisie.

## À faire

- [ ] Choix de la devise (EUR, USD, GBP, CHF, RSD, JPY…) sur la propriété Nombre au format Monnaie
- [ ] Affichage selon la langue (\`Intl.NumberFormat\`), deux décimales, totaux du pied de tableau dans la même devise
- [ ] Reprise des formats monétaires de Notion

## Critères d'acceptation

- [ ] Tests du format
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'C2.8',
    numero: 301,
    epique: 'C2',
    titre: 'feat(database): groupes repliables dans le kanban (colonnes et groupes)',
    taille: 'M',
    dependances: [],
    priorite: 'medium',
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C2}} · **Phase :** 6 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** #288

## Contexte

Demande de l'auteur (20 novembre 2026), capture de Notion à l'appui : un kanban dont les **colonnes** suivent une sélection (la note) et dont les cartes sont réparties en **groupes** repliables qui traversent toutes les colonnes (type de produit : Loisirs, Maison, Musique, Voyage). C'est le « sous-groupe » des vues tableau de Notion.

## À faire

- [ ] Vue kanban : réglages « Colonnes » (sélection actuelle) et « Groupes » (seconde sélection, facultative)
- [ ] Une section par option du groupe (et « Sans … »), repliable, titre et nombre de cartes ; colonnes alignées d'une section à l'autre, en-têtes des colonnes en haut
- [ ] « Nouvelle page » dans chaque case (colonne × groupe) : la carte reçoit les deux valeurs
- [ ] Glisser-déposer d'une case à l'autre : change la colonne et le groupe ; au clavier aussi
- [ ] Import Notion : \`sub_group_by\` d'une vue tableau
- [ ] Sections virtualisées pour une grande base

## Critères d'acceptation

- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'C2.9',
    numero: 722,
    epique: 'C2',
    titre:
      'feat(database): copier une cellule, une ligne, une colonne ou une sélection, comme dans un tableur',
    taille: 'L',
    dependances: [],
    priorite: 'medium',
    contexte:
      'Demande de l’auteur du 29 décembre 2026 : copier des données d’une base, d’une colonne, d’une cellule, d’une ligne ou d’une sélection « façon Excel ». Rien ne se copie aujourd’hui depuis une base : `features/database` n’a aucun code de presse-papiers, et la vue tableau n’a pas de sélection de cellules. Le collage dans une base n’est pas demandé : hors de ce lot, la PR dit s’il mérite une issue.',
    aFaire: [
      'Vue tableau : sélection d’une plage de cellules à la souris (glisser, Maj + clic) et au clavier (Maj + flèches, Ctrl / ⌘ + A pour toute la vue), sans gêner l’édition d’une cellule, l’ouverture d’une ligne ni le glisser d’une ligne',
      'Copier (Ctrl / ⌘ + C et menu contextuel) : la plage part dans le presse-papiers en texte tabulé et en tableau HTML, avec les valeurs telles qu’elles s’affichent (dates et nombres dans la langue, noms des options, titres des lignes liées, cases cochées)',
      '« Copier la ligne » et « Copier la colonne » (menus de la ligne et de la propriété), « Copier la vue » (menu de la vue) : lignes filtrées et triées de la vue, propriétés affichées ; dire si les en-têtes partent avec',
      'Une cellule copiée seule ne donne que sa valeur, sans tabulation ni saut de ligne final',
      'Si le presse-papiers demande le greffon Tauri, il passe par le contrat (`Backend`, `tauri.ts`) ; le moteur de démonstration fait de même',
    ],
    criteres: [
      'Collage vérifié dans un tableur (lignes et colonnes à leur place, cellule de plusieurs lignes gardée entière) et dans un document Inkoi (tableau)',
      'Base de référence de 20 000 lignes (ADR 0007) : sélectionner et copier toute la vue ne bloque pas l’interface ; le tableau reste virtualisé, la copie lit les données et non l’écran',
      'Sélection lisible dans toutes les palettes et en contraste élevé (jetons, aucune couleur en dur) ; utilisable au clavier ; le geste au doigt est dit ; textes dans les trois langues',
      'La copie ne fait que lire : aucune règle d’intégrité réécrite en TypeScript (ADR 0006)',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'C2.10',
    numero: 723,
    epique: 'C2',
    titre: 'feat(database): image de la ligne en vue tableau, dans la cellule du titre',
    taille: 'S',
    dependances: ['C2.6'],
    priorite: 'medium',
    contexte:
      'Demande de l’auteur du 29 décembre 2026 : voir en vue tableau les images ajoutées, dans la cellule du titre par exemple. Le réglage « Image » d’une vue (`card.image` : automatique, contenu, propriété, aucune ; {{C2.6}}) n’existe que pour la galerie, la liste, le blog et le kanban ; un tableau ne montre jamais l’image d’une ligne.',
    aFaire: [
      'Réglage « Image » dans le menu d’une vue tableau, sur « aucune » par défaut : un tableau existant ne change pas',
      'Miniature dans la cellule du titre, avant l’icône et le titre, par `CardCover` et `cardImage.ts` (mêmes sources, même ordre que les cartes) ; pas de cadre vide pour une ligne sans image',
      'Hauteur des lignes : garder la hauteur fixe dont dépend la virtualisation, ou proposer une taille de ligne ; le choix est dit dans la PR, mesures à l’appui',
    ],
    criteres: [
      'Base de référence de 20 000 lignes (ADR 0007) : seules les lignes visibles chargent leur image, défilement mesuré avant et après',
      'La miniature ne change ni le clic sur le titre, ni l’édition de la cellule, ni le glisser de la ligne ; elle a un nom accessible',
      'Captures à 1 280 px et à 390 px, en clair et en sombre ; textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'C2.11',
    numero: 724,
    epique: 'C2',
    titre: 'feat(database): image d’un aperçu de lien comme couverture d’une ligne',
    taille: 'M',
    dependances: ['C2.6'],
    priorite: 'medium',
    contexte:
      'Demande de l’auteur du 29 décembre 2026 : que l’image d’un lien ajouté en mode aperçu puisse servir d’image de couverture à une entrée d’une base. L’image d’une carte vient aujourd’hui de la couverture de la ligne (ADR 0021), d’une propriété Fichiers ou de la première image du contenu (`db_rows::preview` dans le cœur, `cardImage.ts`). Un bloc « aperçu de lien » (`linkPreview`) porte bien l’image de la page liée (`attrs.image`), mais c’est une adresse distante et elle n’est jamais retenue. Retenu avec l’auteur : l’image est recopiée dans Inkoi, pour ne pas interroger le site à chaque affichage de la base et pour l’avoir hors ligne.',
    aFaire: [
      '« Utiliser comme couverture » sur un aperçu de lien, dans le contenu d’une ligne comme dans une page : l’image devient la couverture (ADR 0021)',
      'L’image est téléchargée une fois, par le cœur (`bestiaire-net`), et rangée en pièce jointe (ADR 0020) : type et taille bornés, ni SVG ni `http:` en clair ; un échec est dit clairement et ne change rien',
      'Source « automatique » d’une vue : dire si, sans couverture, sans fichier et sans image dans le contenu, l’image du premier aperçu de lien est retenue ; si oui, elle l’est une fois recopiée, jamais par son adresse distante. Le cœur reste la source de l’aperçu d’une ligne (ADR 0006)',
      'Nouvelle commande alignée partout : `commands.rs`, `build.rs` et permissions, contrat TypeScript, moteur de démonstration',
    ],
    criteres: [
      'Ouvrir une base ne déclenche aucune requête réseau du fait de ce lot (vérifié)',
      'La couverture reste après la suppression du bloc ou du lien ; elle suit la synchronisation, l’archive et la corbeille comme toute pièce jointe',
      'Rien n’est envoyé au site que la demande de l’image elle-même ; utilisable au clavier ; textes et nouveaux codes d’erreur dans les trois langues',
    ],
    domaines: ['editor', 'core'],
  },
  {
    cle: 'C2.12',
    numero: 725,
    epique: 'C2',
    titre: 'feat(database): une ligne neuve reste en place tant qu’elle n’est pas validée',
    taille: 'M',
    dependances: [],
    priorite: 'medium',
    contexte:
      'Demande de l’auteur du 29 décembre 2026 : que la ligne en cours d’ajout ne soit pas prise dans le tri tant que l’ajout n’est pas validé ; « sur une table longue, après avoir donné un nom à la ligne, celle-ci part se perdre dans la grille ». Dans une vue triée, la ligne neuve prend sa place dès la première valeur saisie ; le tableau défile jusqu’à elle (état `fresh` de `TableView.tsx`), mais on la perd de vue. Et une ligne neuve qu’un filtre de la vue écarte disparaît aussitôt.',
    aFaire: [
      'Vue tableau : une ligne créée reste là où elle est apparue (sous le bouton, ou dans son groupe), hors du tri et des filtres de la vue, tant qu’elle est en cours de saisie ; elle se distingue sans phrase d’aide',
      'Elle est validée quand le focus quitte la ligne, par Échap ou au changement de vue : elle rejoint alors sa place dans le tri, ou sort de la vue si un filtre l’écarte, et c’est annoncé (lecteur d’écran compris)',
      'Tab et Maj + Tab passent d’une cellule à l’autre de la ligne sans la valider ; dire ce que fait Entrée dans le titre',
      'L’état « en cours » ne vit que dans l’interface : la ligne est enregistrée dès sa création, comme aujourd’hui, et rien ne change au format ni à la base',
      'Dire si la liste, la galerie et le kanban en ont besoin (elles ouvrent la fiche de la ligne créée)',
    ],
    criteres: [
      'Essai sur une vue triée de 500 lignes : la ligne neuve ne bouge pas pendant la saisie de trois cellules, puis rejoint sa place à la validation',
      'Le focus ne retombe jamais sur `<body>` : après la validation, il est sur la ligne à sa nouvelle place, ou sur le bouton d’ajout si elle a quitté la vue',
      'Vue regroupée et base de 20 000 lignes (ADR 0007) : virtualisation et mesures inchangées',
      'Textes dans les trois langues ; « réduire les animations » respecté si la ligne se déplace en animation',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'C3.1',
    numero: 130,
    epique: 'C3',
    titre: 'feat(github): comptes GitHub et connecteur désactivé par défaut',
    taille: 'M',
    dependances: ['F5.1'],
    contexte: 'Reprendre comptes et fournisseurs de Gitsune (ADR 0001).',
    aFaire: [
      'Module `bestiaire-github` : `accounts.rs`, `providers/github.rs` (REST, GraphQL, scopes), PAT pré-rempli',
      'Connecteur avec manifeste et permissions, désactivé par défaut',
      'Jeton au trousseau',
    ],
    criteres: ['Scopes manquants signalés clairement'],
  },
  {
    cle: 'C3.2',
    numero: 131,
    epique: 'C3',
    titre: 'feat(github): cache local et file des modifications hors ligne',
    taille: 'M',
    dependances: ['C3.1'],
    contexte: 'Consultation hors ligne et envoi au retour du réseau.',
    aFaire: [
      'Cache SQLite des issues, étiquettes, personnes, tableaux',
      'File des modifications, rejouée au retour du réseau',
      'Règle de conflit documentée (le serveur gagne, la modification locale devient un commentaire ou est proposée de nouveau)',
    ],
    criteres: [
      'Tout reste consultable hors ligne',
      'Aucune requête par ligne (lots, alias GraphQL)',
    ],
  },
  {
    cle: 'C3.3',
    numero: 132,
    epique: 'C3',
    titre: 'feat(github): issues (liste, détail, création, modification, commentaires)',
    taille: 'L',
    dependances: ['C3.2'],
    contexte: "Gestion des issues dans l'application.",
    aFaire: [
      'Liste filtrable (état, étiquettes, personnes, jalon)',
      'Détail, création, modification, commentaires, étiquettes, personnes assignées',
    ],
    criteres: ['Liste de 1 000 issues virtualisée et fluide'],
  },
  {
    cle: 'C3.4',
    numero: 133,
    epique: 'C3',
    titre: "feat(editor): bloc d'issue GitHub et collage d'une adresse",
    taille: 'S',
    dependances: ['C3.3'],
    contexte: 'Comme le bloc `jiraIssue`.',
    aFaire: [
      'Bloc `githubIssue` (statut, titre, étiquettes, personne)',
      "Collage d'une adresse ou d'une référence `owner/repo#n`",
    ],
    criteres: ['Affiché hors ligne depuis le cache'],
    domaines: ['github', 'editor'],
  },
  {
    cle: 'C3.5',
    numero: 134,
    epique: 'C3',
    titre: 'feat(github): tableau GitHub Projects v2',
    taille: 'L',
    dependances: ['C3.2'],
    contexte: 'Afficher et manipuler un tableau Projects (GraphQL).',
    aFaire: [
      'Projets du compte et de ses organisations, seulement si Projects est accessible (scope `read:project`) ; sinon, une explication',
      "Issues d'un projet, vues Liste et Kanban (et vues enregistrées du projet)",
      'Colonnes et champs (single select, itération), déplacement de cartes',
      "Ajout d'une issue au tableau",
    ],
    criteres: ['Repris de `github_issues.rs` de Gitsune, requêtes groupées'],
  },
  {
    cle: 'C3.6',
    numero: 135,
    epique: 'C3',
    titre: 'feat(projects): relier un élément de roadmap ou un bloc à une issue',
    taille: 'M',
    dependances: ['C3.3', 'C2.2'],
    contexte: 'Lien page ↔ issue et élément de roadmap ↔ élément du tableau.',
    aFaire: [
      'Relations `issue` et `roadmap-item` dans `links`',
      "État de l'issue visible sur l'élément de roadmap",
    ],
    criteres: ['Lien conservé hors ligne'],
    domaines: ['projects', 'github'],
  },
  {
    cle: 'C3.7',
    numero: 172,
    epique: 'C3',
    titre: "feat(github): vue d'ensemble des dépôts",
    taille: 'M',
    dependances: ['C3.2'],
    contexte:
      'Passer en revue ses dépôts sans ouvrir GitHub, et en faire une source des widgets ({{C6.3}}).',
    aFaire: [
      'Dépôts du compte et de ses organisations : description, langage, dernière activité, issues et PR ouvertes',
      'Filtres (propriétaire, archivés, forks) et recherche',
      'Une requête GraphQL avec alias par page de dépôts, mise en cache',
    ],
    criteres: ['200 dépôts, une requête par page, liste virtualisée', 'Consultable hors ligne'],
  },
  {
    cle: 'C3.8',
    numero: 173,
    epique: 'C3',
    titre: 'feat(github): pull requests ouvertes, assignées et à relire',
    taille: 'M',
    dependances: ['C3.2'],
    contexte:
      "Les PR ouvertes de tous les dépôts, et celles qui attendent l'utilisateur, au même endroit. Gitsune sait déjà les lister (`providers/github.rs`).",
    aFaire: [
      'Recherche GitHub `is:pr is:open` : dépôts suivis, `assignee:@me`, `review-requested:@me`, `author:@me`',
      'État des vérifications, des relectures et des conflits, étiquettes, brouillon',
      'Bloc `/` « Pull requests », source des widgets ({{C6.3}})',
    ],
    criteres: [
      'Une requête de recherche par liste, jamais une par PR',
      'Consultable hors ligne depuis le cache',
    ],
  },
  {
    cle: 'C3.9',
    numero: 174,
    epique: 'C3',
    titre: "feat(github): statistiques d'une personne sur un dépôt",
    taille: 'M',
    dependances: ['C3.7'],
    contexte:
      'Contributions par personne, à partir des statistiques de dépôt de Gitsune (`RepoStats*`).',
    aFaire: [
      'Commits, ajouts et suppressions par semaine (`/stats/contributors` ; réponse 202 : nouvel essai espacé)',
      'PR ouvertes, fusionnées et relues, issues ouvertes et fermées (recherche GitHub, compteurs seuls)',
      'Graphiques thémés, période au choix',
    ],
    criteres: [
      'Statistiques en cache, recalculées au plus une fois par heure',
      'Lisibles en contraste élevé',
    ],
  },
  {
    cle: 'C4b.1',
    numero: 136,
    epique: 'C4b',
    titre: 'feat(ai): actions des connecteurs exposées comme outils',
    taille: 'M',
    dependances: ['C3.1', 'C4a.2'],
    contexte: 'Les actions sont déjà décrites en JSON Schema.',
    aFaire: [
      "Outils pour l'IA à partir des manifestes des connecteurs activés",
      'Confirmation obligatoire pour toute écriture, journal des actions',
    ],
    criteres: ['Aucune écriture sans confirmation (test)'],
  },
  {
    cle: 'C4b.2',
    numero: 13,
    epique: 'C4b',
    titre: 'feat(connectors): client MCP',
    taille: 'L',
    dependances: ['C4b.1'],
    contexte: "Brancher n'importe quel serveur MCP.",
    aFaire: ['Serveurs stdio et HTTP', 'Chaque outil MCP devient une action avec confirmation'],
    criteres: ['Un serveur MCP de référence fonctionne de bout en bout'],
    domaines: ['connectors', 'ai'],
  },
  {
    cle: 'C4b.3',
    numero: 137,
    epique: 'C4b',
    titre: "feat(mcp): serveur MCP d'Inkoi en lecture seule",
    taille: 'M',
    dependances: ['B2.4'],
    contexte: 'Comme Gitsune : exposer pages, recherche et tâches à un assistant externe.',
    aFaire: [
      'Reprendre le transport de `gitsune-core/src/mcp.rs`',
      'Outils : rechercher, lire une page, lister les tâches',
      'Journal verrouillé jamais exposé',
    ],
    criteres: ['Désactivé par défaut'],
    domaines: ['connectors'],
  },
  {
    cle: 'C6.1',
    numero: 138,
    epique: 'C6',
    titre: 'feat(dashboard): page Tableau de bord et grille de widgets',
    taille: 'M',
    dependances: ['B2.2'],
    contexte: 'Nouveau type de page.',
    aFaire: [
      'Grille de widgets redimensionnables, au clavier',
      'Modèle de données des widgets (requête + rendu)',
    ],
    criteres: ['Rendu < 200 ms pour 6 widgets sur 20 000 lignes'],
  },
  {
    cle: 'C6.2',
    numero: 139,
    epique: 'C6',
    titre: 'feat(dashboard): widgets indicateur, graphique, liste filtrée et frise',
    taille: 'L',
    dependances: ['C6.1'],
    contexte: 'Réutiliser les graphiques du tableur ; requêtes côté Rust (ADR 0006).',
    aFaire: [
      'Indicateur, graphique (barres, courbes, aires, anneau), liste filtrée, frise',
      'Requêtes : filtres, regroupements, agrégats en SQL',
    ],
    criteres: ['Graphiques thémés, lisibles en contraste élevé'],
  },
  {
    cle: 'C6.3',
    numero: 140,
    epique: 'C6',
    titre: 'feat(dashboard): widgets GitHub',
    taille: 'M',
    dependances: ['C6.2', 'C3.5', 'C3.7', 'C3.8', 'C3.9'],
    contexte: "Issues ouvertes, avancement d'un jalon, depuis le cache.",
    aFaire: [
      'Widgets branchés sur le cache GitHub',
      "Dépôts ({{C3.7}}), PR ouvertes, assignées ou à relire ({{C3.8}}), statistiques d'une personne ({{C3.9}}), vue Liste ou Kanban d'un projet ({{C3.5}})",
    ],
    criteres: ['Fonctionnent hors ligne'],
    domaines: ['dashboards', 'github'],
  },
  {
    cle: 'C6.4',
    numero: 141,
    epique: 'C6',
    titre: "feat(ai): tableau de bord proposé par l'IA",
    taille: 'M',
    dependances: ['C6.2', 'C4a.2'],
    contexte: "L'IA propose des widgets à partir d'une base.",
    aFaire: [
      "Envoi du schéma et d'un échantillon choisi, jamais toute la base sans accord",
      'Proposition prévisualisée',
    ],
    criteres: ["Rien n'est créé sans validation"],
    domaines: ['dashboards', 'ai'],
  },
  {
    cle: 'C6.5',
    numero: 175,
    epique: 'C6',
    titre: 'feat(dashboard): widgets Jira',
    taille: 'S',
    dependances: ['C6.2', 'C7.1', 'C7.2', 'C7.3'],
    contexte: 'Les vues Jira de {{C7}} deviennent des widgets.',
    aFaire: [
      "Filtre enregistré ({{C7.1}}), tableau d'un projet ({{C7.2}}), mes tickets ({{C7.3}})",
      'Compteurs et graphiques par statut, priorité ou personne',
    ],
    criteres: ['Fonctionnent hors ligne (dernier résultat)'],
    domaines: ['dashboards', 'connectors'],
  },
  {
    cle: 'C7.5',
    numero: 167,
    epique: 'C7',
    titre: "feat(jira): menu contextuel d'un ticket et rafraîchissement groupé",
    taille: 'S',
    dependances: ['F4.5'],
    contexte:
      "Le statut d'un bloc `jiraIssue` ne se met à jour qu'au chargement, ticket par ticket. Premier usage d'un menu contextuel.",
    aFaire: [
      '`Menu` de Gitsune repris dans `src/bestiaire/` (clavier, sous-menus, position)',
      'Clic droit ou touche Menu sur un ticket : « Rafraîchir le statut », « Ouvrir dans Jira », « Copier la clé »',
      'Tickets de la page rafraîchis en une requête JQL `key in (…)`',
    ],
    criteres: [
      'Menu utilisable au clavier (touche Menu, Maj+F10, flèches, Échap)',
      'Une seule requête pour tous les tickets de la page',
    ],
    domaines: ['connectors', 'editor'],
  },
  {
    cle: 'C7.1',
    numero: 168,
    epique: 'C7',
    titre: "feat(jira): tickets d'un filtre enregistré ou d'une requête JQL",
    taille: 'M',
    dependances: ['C7.5'],
    contexte: "Afficher dans une page les tickets d'un filtre favori ou enregistré sur Jira.",
    aFaire: [
      'Filtres favoris et enregistrés (`/rest/api/3/filter/favourite`, `/filter/search`), ou requête JQL libre',
      'Recherche `/rest/api/3/search/jql` paginée (`nextPageToken`), champs demandés seulement',
      'Bloc `/` « Liste Jira » : clé, résumé, statut, personne, priorité, échéance ; tri et colonnes au choix',
      'Dernier résultat gardé en cache local',
    ],
    criteres: [
      '500 tickets chargés par lots de 100, liste virtualisée',
      'Dernier résultat affiché hors ligne',
    ],
    domaines: ['connectors', 'editor'],
  },
  {
    cle: 'C7.2',
    numero: 169,
    epique: 'C7',
    titre: "feat(jira): tableau d'un projet",
    taille: 'M',
    dependances: ['C7.1'],
    contexte: "Voir le tableau (Scrum ou Kanban) d'un projet Jira dans une page.",
    aFaire: [
      'Tableaux du projet (`/rest/agile/1.0/board?projectKeyOrId=`), colonnes de leur configuration',
      'Tickets par colonne (sprint actif pour un tableau Scrum)',
      'Bloc `/` « Tableau Jira », ouverture du ticket, menu contextuel de {{C7.5}}',
    ],
    criteres: [
      'Colonnes et ordre identiques à ceux de Jira',
      'Tableau de 300 tickets chargé par lots, sans requête par ticket',
    ],
    domaines: ['connectors', 'editor'],
  },
  {
    cle: 'C7.3',
    numero: 170,
    epique: 'C7',
    titre: 'feat(jira): mes tickets assignés et notification des nouvelles assignations',
    taille: 'M',
    dependances: ['C7.1'],
    contexte:
      "Un cadre « Mes tickets » toujours à jour, et une notification quand un ticket est assigné à l'utilisateur.",
    aFaire: [
      'Bloc `/` « Mes tickets Jira » (`assignee = currentUser() AND statusCategory != Done`), puis panneau de la coque ({{D1.1}})',
      'Interrogation espacée (5 min par défaut, réglable), suspendue hors ligne ou fenêtre cachée',
      'Notification système pour un ticket nouvellement assigné (comparaison avec le dernier état connu)',
      'Réglages : activer, fréquence, notifications',
    ],
    criteres: [
      'Aucune notification pour les tickets déjà assignés au premier lancement',
      'Une requête par interrogation, quel que soit le nombre de tickets',
    ],
    domaines: ['connectors'],
  },
  {
    cle: 'C7.4',
    numero: 171,
    epique: 'C7',
    titre: 'feat(jira): tickets en cours où je suis mentionné dans les tâches',
    taille: 'M',
    dependances: ['C7.3'],
    contexte:
      "Les tickets en cours où l'utilisateur est mentionné rejoignent la liste des tâches (`AgendaPanel`, puis les tâches du cœur {{B2.3}}).",
    aFaire: [
      'Étude : requête JQL possible pour les mentions (description, commentaires) ; sinon, tickets suivis dont les commentaires récents contiennent la mention',
      'Tickets de catégorie de statut « En cours » ajoutés aux tâches, avec un lien vers le ticket',
      "Tâche retirée quand le ticket quitte « En cours » ; tâche masquable par l'utilisateur",
    ],
    criteres: ['Aucun doublon entre deux interrogations', 'Lecture seule : rien ne part vers Jira'],
    domaines: ['connectors'],
  },
  {
    cle: 'C7.6',
    numero: 202,
    epique: 'C7',
    titre: "feat(jira): tickets assignés dans les tâches, avec rappel à l'échéance",
    taille: 'M',
    dependances: ['C7.3'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C7}} · **Phase :** 1 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** {{C7.3}}

## Contexte

Le suivi de {{C7.3}} récupère déjà les tickets assignés (non terminés) à chaque interrogation, échéance comprise. Ils rejoignent la liste des tâches (\`AgendaPanel\`), et le rappel passe par la boucle des rappels existante (\`store/agenda.ts\`).

## À faire

- [ ] Tickets assignés avec une échéance : tâches datées, rangées dans les groupes existants (en retard, aujourd'hui, demain…), avec un rappel de la boucle existante (notification + toast, jamais deux fois)
- [ ] Tickets assignés sans échéance : section « Jira · assignés » sans date
- [ ] Un clic ouvre le ticket dans Jira ; tâche retirée quand le ticket est terminé ou désassigné ; masquable localement ; échéance modifiée dans Jira : date mise à jour et rappel réarmé
- [ ] Réglages du suivi : « Tickets assignés dans les tâches » (activé par défaut) et rappel (jour même à 9 h par défaut, veille, aucun)

## Critères d'acceptation

- [ ] Aucune requête de plus : les tickets assignés viennent de l'interrogation de {{C7.3}}
- [ ] Lecture seule : rien ne part vers Jira (terminer un ticket depuis les tâches serait une issue à part, avec confirmation)
- [ ] Aucun doublon entre deux interrogations, ni avec les mentions de {{C7.4}}
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues (dès l'épique {{F3}}) ; moteur démo à jour (dès {{F2.2}}) ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

[ROADMAP.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/ROADMAP.md) · [AUDIT.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/AUDIT.md) · [adr/](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/)`,
  },
  {
    cle: 'C8.1',
    numero: 192,
    epique: 'C8',
    titre: 'feat(confluence): connecteur Confluence, pages favorites et suivies',
    taille: 'M',
    dependances: ['F5.1', 'C7.3'],
    contexte:
      "Les pages de documentation vivent souvent dans Confluence, à côté des tickets Jira. L'auteur veut retrouver dans Notylus ses pages favorites (« Starred ») et suivies (« Watched »), sans ouvrir Confluence.",
    aFaire: [
      "Connecteur `confluence` (crate `notylus-connectors`, désactivé par défaut), sites Cloud ou auto-hébergés (Server / Data Center), jetons au trousseau (`connector:confluence:…`) ; reprise des sites Jira déjà configurés quand l'adresse est la même",
      'Pages favorites : CQL `favourite = currentUser()` (ou `/rest/api/content/search`), pages suivies : `watcher = currentUser()`, par lots paginés, champs demandés seulement',
      "Bloc `/` « Pages Confluence » (favorites ou suivies) : titre, espace, dernier auteur, date de modification, ouverture dans le navigateur ; collage d'une adresse de page Confluence → carte de la page",
      'Réglages dans Réglages › Connecteurs (sites, test de connexion), logo dans `ConnectorMark`',
      'Moteur démo : site « Acme (démo) » simulé avec des pages favorites et suivies',
    ],
    criteres: [
      'Une requête par liste, quel que soit le nombre de pages',
      'Dernier résultat affiché hors ligne',
    ],
  },
  {
    cle: 'C8.2',
    numero: 193,
    epique: 'C8',
    titre: 'feat(confluence): suivre une page et notification de ses modifications',
    taille: 'M',
    dependances: ['C8.1'],
    contexte:
      "L'auteur veut suivre une page Confluence précise et être prévenu quand quelqu'un d'autre la modifie.",
    aFaire: [
      "« Suivre cette page » depuis la carte d'une page ou le menu contextuel ; liste des pages suivies dans les réglages du connecteur (retirer le suivi)",
      'Option : suivre aussi la page côté Confluence (watcher), avec confirmation, sinon suivi local seulement',
      'Interrogation espacée (5 min par défaut, réglable), suspendue hors ligne ou fenêtre cachée : une requête CQL `id in (…) and lastmodified > …` pour toutes les pages suivies',
      "Notification système et centre de notifications : page, auteur de la modification, version ; les modifications de l'utilisateur lui-même sont ignorées",
      "Moteur démo : modification simulée d'une page suivie",
    ],
    criteres: [
      'Aucune notification au premier lancement pour les modifications antérieures au suivi',
      'Une requête par interrogation, quel que soit le nombre de pages suivies',
    ],
  },
  {
    cle: 'C9.1',
    numero: 198,
    epique: 'C9',
    titre: 'feat(google-agenda): connecteur Google Agenda, compte et évènements',
    taille: 'L',
    dependances: ['F5.1', 'F4.10'],
    contexte:
      "L'auteur veut voir ses évènements Google Agenda dans Notylus. Google Agenda demande OAuth 2.0 ; une application de bureau utilise le flux « installed app » (adresse de retour en boucle locale, PKCE).",
    aFaire: [
      'Connecteur `google-calendar` (crate `notylus-connectors`, désactivé par défaut, permission réseau limitée à `www.googleapis.com` et `oauth2.googleapis.com`)',
      "Connexion OAuth 2.0 de bureau : navigateur du système, retour sur `127.0.0.1:<port>` éphémère, PKCE, portée `calendar.readonly` ; identifiant client OAuth fourni par l'utilisateur (projet Google Cloud, guide pas à pas dans les réglages) ; jetons et secret client au trousseau, renouvellement automatique, déconnexion qui révoque",
      "Choix des agendas affichés (`calendarList`), couleur de l'agenda reprise",
      'Évènements par fenêtre de dates, puis synchronisation incrémentale (`syncToken`, `410 Gone` → resynchronisation complète), cache local en base',
      "Repli sans OAuth : adresse iCal secrète d'un agenda (lecture seule)",
      'Moteur démo : compte et évènements simulés',
    ],
    criteres: [
      "L'interface ne reçoit que `connected` / `hasToken`, jamais un jeton",
      "Une requête par agenda et par synchronisation, quel que soit le nombre d'évènements",
      'Évènements affichés hors ligne depuis le cache',
    ],
  },
  {
    cle: 'C9.2',
    numero: 199,
    epique: 'C9',
    titre: "feat(google-agenda): évènements dans le calendrier et l'agenda, et leurs rappels",
    taille: 'M',
    dependances: ['C9.1'],
    contexte:
      "Les évènements récupérés doivent apparaître là où l'utilisateur regarde déjà son temps : la vue calendrier des bases (`CalendarView`) et le panneau des échéances (`AgendaPanel`), avec les rappels de l'application.",
    aFaire: [
      "Vue calendrier : évènements Google en surimpression (bascule « Afficher Google Agenda », couleur de l'agenda), journée entière et évènements sur plusieurs jours",
      'Panneau des échéances : évènements du jour et à venir, à côté des tâches, ouverture dans Google Agenda',
      "Rappels : ceux de l'évènement (`reminders.overrides`, sinon `defaultReminders` de l'agenda, méthode `popup`) déclenchent les notifications de l'application, sans doublon après une synchronisation ; réglage pour les couper",
      "Tâches Google (API Google Tasks) : étude, ajoutées si la portée `tasks.readonly` reste simple ; les « Rappels » Google Assistant / Keep n'ont pas d'API publique",
      'Moteur démo : évènements et rappels simulés',
    ],
    criteres: [
      'Lecture seule : rien ne part vers Google',
      "Un rappel ne sonne qu'une fois, même après plusieurs synchronisations",
    ],
  },
  {
    cle: 'C9.3',
    epique: 'C9',
    titre: 'feat(google-agenda): plusieurs comptes Google',
    taille: 'M',
    dependances: ['C9.1', 'C9.2'],
    contexte:
      "L'auteur a plusieurs comptes Google (personnel, travail) et veut voir leurs agendas ensemble. Le connecteur ne gardait qu'un compte : en connecter un autre remplaçait le premier.",
    aFaire: [
      'Réglages : `accounts`, une liste ; chaque compte a un identifiant stable, son adresse, son jeton et ses agendas cochés ; un seul client OAuth pour tous',
      '`connect` ajoute un compte (Google fait choisir lequel) ; reconnecter une adresse déjà présente remplace son jeton, sans doublon ; `disconnect` et `calendars` prennent un `accountId`',
      "Un jeton d'accès en mémoire par compte ; les comptes se synchronisent en parallèle, l'échec de l'un ne retient pas les autres",
      "Accès retiré chez Google : seul ce compte passe « à reconnecter », l'interface dit lequel, les autres continuent",
      "Un agenda visible depuis plusieurs comptes n'apparaît qu'une fois (cache par `calendarId`, qui retient le compte qui l'a lu) ; si ce compte ne peut plus le lire, un autre le relit",
      "Reprise sans perte d'une installation à un seul compte : réglages passés à la nouvelle forme, jeton déplacé au trousseau (nouvelle clé écrite avant que l'ancienne soit effacée), cache gardé",
      'Réglages : liste des comptes (ajouter, reconnecter, déconnecter avec confirmation, relire ses agendas), agendas rangés par compte',
      'Moteur démo : deux comptes simulés, dont un agenda partagé',
    ],
    criteres: [
      "L'identifiant d'un évènement ne change pas (`google:<agenda>:<évènement>`) : un rappel déjà vu ne ressonne pas",
      "Après la mise à jour, le compte déjà connecté l'est toujours, sans reconnexion ; trousseau indisponible ce jour-là : rien n'est perdu, la reprise se refait au lancement suivant",
      "L'interface ne reçoit que `hasToken` pour chaque compte, jamais un jeton ({{F5.1}})",
      'Aucune requête par évènement ; aucun appel à Google dans les tests',
    ],
  },
  {
    cle: 'C9.4',
    numero: 336,
    epique: 'C9',
    titre: 'fix(google-calendar): le compte connecté est perdu à chaque redémarrage',
    taille: 'S',
    dependances: [],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C9}} · **Phase :** 1 · **Taille :** S · **Priorité :** haute

## Contexte

Au lancement, \`src-tauri/src/lib.rs\` relit les réglages enregistrés de chaque connecteur (\`secrets::connector_config\`, jetons remis depuis le trousseau) puis appelle \`connector.configure(saved)\`. Pour Google Agenda, \`configure\` passe par \`GoogleCalendarConfig::from_input(input, &current)\`, qui traite ce qu'il reçoit comme une saisie de l'interface : le compte connecté (jeton d'actualisation) et la liste des agendas ne sont repris que de la configuration **précédente**, vide au lancement. Le connecteur se retrouve donc déconnecté à chaque redémarrage, et les agendas choisis sont oubliés.

C'est voulu pour les saisies de l'interface (test \`l_interface_ne_peut_ni_inventer_un_compte_ni_un_agenda\`), mais pas pour la relecture au démarrage. Les tests du connecteur ne le voyaient pas : leur aide \`connected()\` écrit la configuration directement, sans passer par \`configure\`.

## À faire

- [ ] Test qui reproduit le défaut : configuration connectée → \`serde_json::to_value\` → nouveau connecteur → relecture → le compte est connecté
- [ ] Relecture propre au lancement (\`GoogleCalendarConnector::restore\`), appelée seulement par \`lib.rs\`, qui reprend compte et agendas avec les mêmes contrôles (identifiant client, adresses iCal)

## Critères d'acceptation

- [ ] Le compte Google et les agendas choisis survivent au redémarrage
- [ ] L'interface ne peut toujours pas inventer un compte ni un agenda (\`configure\` inchangé)
- [ ] Trousseau indisponible : le connecteur démarre déconnecté, sans erreur bloquante
- [ ] Critères communs (\`CLAUDE.md\`) : aucune régression des fonctions du README ; vérifications locales vertes`,
  },
  {
    cle: 'C10.1',
    numero: 200,
    epique: 'C10',
    titre: 'feat(import): importer un export Notion (ZIP Markdown et CSV)',
    taille: 'M',
    dependances: ['F2.3'],
    contexte:
      "Notion exporte un espace, une page ou un dossier en ZIP « Markdown & CSV » (pages en `.md`, bases en `.csv`, pièces jointes à côté, identifiants dans les noms de fichiers). Importer ce fichier ne demande ni compte ni réseau : c'est le chemin le plus sûr et il couvre tout ce que l'utilisateur peut exporter.",
    aFaire: [
      'Lecture du ZIP côté Rust (crate `notylus-core` ou module dédié, sans Tauri), ZIP imbriqués compris (gros exports découpés par Notion)',
      "Arborescence : dossiers et sous-pages d'après les chemins, titres sans l'identifiant Notion, icônes quand elles sont présentes",
      'Markdown → blocs de Notylus : titres, listes, cases à cocher, citations, encadrés, code, tableaux, images, séparateurs, liens entre pages réécrits vers les pages importées',
      'CSV des bases → bases de Notylus (colonnes typées au mieux : texte, nombre, date, case, sélection)',
      "Pièces jointes copiées (identifiants vérifiés comme pour l'archive)",
      "Import sans rien écraser, en une transaction, dans un dossier « Importé de Notion — date » ; rapport de ce qui n'a pas pu être converti",
      "Bouton dans Réglages › Données (à côté de l'archive), moteur démo à jour",
    ],
    criteres: [
      'Export Notion fictif de test (dans le dépôt, sans donnée réelle) importé sans perte de texte',
      "Un export de 1 000 pages s'importe en moins de 10 s, hors du fil de l'interface",
    ],
  },
  {
    cle: 'C10.2',
    numero: 201,
    epique: 'C10',
    titre: "feat(notion): connecteur Notion, import de pages et de dossiers par l'API",
    taille: 'L',
    dependances: ['C10.1', 'F5.1', 'F4.10'],
    contexte:
      "Sans passer par l'export, choisir dans Notylus les pages et dossiers Notion à importer. L'API de Notion fonctionne avec un jeton d'intégration interne : l'utilisateur crée l'intégration et partage avec elle les pages voulues.",
    aFaire: [
      "Connecteur `notion` (désactivé par défaut, permission réseau `api.notion.com`), jeton d'intégration au trousseau, guide de création et de partage dans les réglages",
      'Parcours des pages partagées (`/v1/search`), choix des pages et dossiers à importer (arbre avec cases à cocher)',
      'Contenu par `/v1/blocks/{id}/children` (paginé, récursif), bases par `/v1/databases/{id}/query` ; débit limité à 3 requêtes par seconde, reprise sur `429` (`Retry-After`), progression et annulation',
      "Conversion bloc Notion → bloc Notylus partagée avec l'import du ZIP ; fichiers hébergés par Notion téléchargés avant expiration de leur adresse",
      "Même règle d'import : rien n'est écrasé, rapport des blocs non convertis ; réimport d'une page déjà importée : mise à jour seulement avec confirmation",
      'Moteur démo : espace Notion simulé',
    ],
    criteres: [
      'Lecture seule : rien ne part vers Notion',
      "Débit de l'API respecté, import interrompu proprement",
    ],
  },
  {
    cle: 'C10.3',
    epique: 'C10',
    titre: 'feat(import): réimporter met à jour les pages non modifiées',
    taille: 'L',
    dependances: ['C10.1'],
    contexte:
      "Un second import depuis Craft (export ou API Craft Connect) ne réécrit jamais une page déjà importée : pour profiter d'un convertisseur amélioré ou d'un document qui a changé dans Craft, il fallait supprimer l'ancien dossier, et perdre la place, les étiquettes et les liens des pages. Constat du 29 novembre 2026, en comparant un import du 23 novembre à ses originaux.",
    aFaire: [
      "Réglage « Mettre à jour les pages déjà importées », dans Réglages › Imports (export) et dans la fenêtre d'import par l'API Craft Connect ; sans lui, rien ne change",
      "Cœur Rust (`import::reimport`) : empreinte du titre et du contenu importés, notée à l'import (table `page_imports`, migration après sauvegarde, testée sur la base v0.1) ; la forme que l'éditeur donne à une page seulement ouverte a la même empreinte",
      'Page non modifiée dans Inkoi : remplacée après une version « avant un import » (ADR 0018), en gardant identifiant, place, étiquettes, apparence et liens entrants ; page identique : ni réécrite, ni versionnée',
      'Page modifiée dans Inkoi : gardée et nommée au rapport ; second réglage « Remplacer aussi les pages modifiées dans Inkoi », version gardée',
      "Page importée avant ce suivi : tenue pour modifiée dès qu'elle a été réécrite depuis sa création",
      'Sous-page absente de la source, pièce jointe que la page ne cite plus : jamais supprimées, signalées au rapport ; pièces jointes à identifiant stable (pas de copie en double)',
      "Rapport : pages créées, mises à jour, gardées parce que modifiées, inchangées ; par identifiants, sans lire toutes les pages ; import par l'API toujours en lecture seule, au même débit, annulable",
      "Libellés : « Connexions » et « Ajoutez votre première connexion API » (l'onglet de Craft ne s'appelle plus « Imagine »), « API Craft Connect » partout, import par l'API présenté en premier pour un espace entier",
      'Textes en trois langues, aide, moteur de démonstration (espace Craft simulé qui change entre deux imports)',
    ],
    criteres: [
      "Import, modification d'une page dans Inkoi, réimport : la page modifiée est gardée, les autres sont mises à jour avec une version, un troisième import ne change rien (export et API)",
      'Les imports Notion, Markdown et Obsidian gardent leur comportement',
    ],
    domaines: ['core', 'connectors'],
  },
  {
    cle: 'C10.4',
    numero: 286,
    epique: 'C10',
    titre: "fix(notion): arborescence, ordre, icônes, fichiers et vues à l'import",
    taille: 'L',
    dependances: ['C10.1', 'C10.2'],
    priorite: 'high',
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C10}} · **Phase :** 1 · **Taille :** L · **Priorité :** haute
**Dépend de :** {{C10.1}}, {{C10.2}}

## Contexte

Retour de l'auteur (20 novembre 2026) après un import réel : toutes les pages arrivent, mais l'ordre et l'arborescence sont en général perdus ; des icônes manquent ; les encarts de fichiers et de documents intégrés ont disparu ; des vues filtrées des bases manquent.

## À faire

- [ ] Arborescence : une page dont le parent Notion est importé dans le même lot est rangée sous lui, quel que soit l'ordre de découverte (recherche, cases cochées)
- [ ] Ordre : celui des blocs du parent (sous-pages, bases), puis le titre
- [ ] Icônes : emoji, image hébergée par Notion ou externe (téléchargée en pièce jointe), icône personnalisée de l'espace
- [ ] Couvertures hébergées par Notion téléchargées
- [ ] Blocs \`file\`, \`pdf\`, \`video\`, \`audio\`, \`embed\`, \`bookmark\` : encart de fichier ou aperçu de lien, plus jamais un simple paragraphe ou rien
- [ ] Vues des bases : celles que l'API ou l'export décrivent (filtres, tris, regroupement) ; sinon, le rapport d'import le dit

## Critères d'acceptation

- [ ] Tests sur des réponses d'API enregistrées : arbre et ordre conservés
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'C10.5',
    numero: 299,
    epique: 'C10',
    titre: 'feat(import): importer des carnets OneNote (Microsoft Graph)',
    taille: 'L',
    dependances: ['C10.2'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C10}} · **Phase :** 1 · **Taille :** L · **Priorité :** moyenne
**Dépend de :** {{C10.2}}

## Contexte

Demande de l'auteur (20 novembre 2026) : reprendre ses carnets OneNote. Les fichiers \`.one\` / \`.onepkg\` sont un format binaire fermé ; Microsoft Graph donne les carnets, groupes de sections, sections et pages (HTML), avec images, pièces jointes et encre (InkML).

## À faire

- [ ] Connecteur \`onenote\` désactivé par défaut : connexion OAuth de bureau (PKCE, retour sur \`127.0.0.1\`), portée \`Notes.Read\`, comptes personnels et professionnels ; jetons au trousseau, identifiant d'application documenté
- [ ] Choix des carnets et sections (arbre avec cases à cocher, comme Notion)
- [ ] Arborescence : carnet → dossier, groupe de sections et section → page parente, pages et sous-pages (niveau OneNote) dans leur ordre
- [ ] Contenu HTML → blocs Inkoi (titres, listes, cases « À faire », tableaux, images, pièces jointes, liens) ; mise en page libre (positions absolues) ramenée au flux ; encre (\`includeInkML\`) en bloc dessin
- [ ] Débit de Graph respecté (\`429\`, \`Retry-After\`), progression, annulation, rapport des éléments non convertis ; rien n'est écrasé
- [ ] Moteur démo : carnet simulé

## Critères d'acceptation

- [ ] Lecture seule : rien ne part vers OneNote
- [ ] Tests sur des réponses Graph enregistrées
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'C10.6',
    numero: 300,
    epique: 'C10',
    titre: 'feat(import): importer un espace Craft (export Markdown ou ZIP)',
    taille: 'M',
    dependances: ['C10.1'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{C10}} · **Phase :** 1 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** {{C10.1}}

## Contexte

Demande de l'auteur (20 novembre 2026) : reprendre ses documents Craft. Craft exporte un document ou un espace en Markdown (ZIP avec dossiers et images) ; le convertisseur Markdown de l'import Notion ({{C10.1}}) en fait l'essentiel.

## À faire

- [ ] Import d'un export Craft (dossier ou ZIP Markdown) : dossiers, documents, sous-pages (cartes de page), ordre
- [ ] Particularités de Craft : blocs de page imbriqués, cases à cocher, surlignages et couleurs, blocs de code, légendes d'images, liens entre documents réécrits vers les pages importées
- [ ] Étude de l'API de Craft : import direct si elle donne l'arborescence et le contenu
- [ ] Même règle d'import : rien n'est écrasé, rapport des éléments non convertis, bouton dans Réglages › Données

## Critères d'acceptation

- [ ] Export Craft fictif de test (sans donnée réelle) importé sans perte de texte
- [ ] Critères communs (\`CLAUDE.md\`)`,
  },
  {
    cle: 'L1.1',
    epique: 'L1',
    titre: 'feat(editor): notes de bas de page',
    taille: 'L',
    dependances: [],
    contexte:
      "Les notes de bas de page manquent aux documents comme aux livres (ADR 0016 §2). Elles se livrent seules, avant le reste de l'épique.",
    aFaire: [
      'Nœud TipTap `footnote` en ligne et atomique : texte de la note en attribut (texte, marques, liens, mentions), édité dans une petite fenêtre au clic ou au clavier ; numéro calculé, jamais enregistré',
      'Insertion par la commande `/`, le panneau Insérer et un raccourci nommé ; liste des notes en bas du document, avec liens aller et retour',
      'Cœur Rust : conversion Yjs, texte de la note indexé par la recherche, cas partagés TS / Rust',
      'Exports : PDF en bas de page, HTML, DOCX et Markdown (`[^1]`) en fin de document ; imports Markdown et Notion',
      'Textes en trois langues, aide, moteur de démonstration',
    ],
    criteres: [
      'Ajouter, modifier, déplacer ou supprimer une note renumérote les suivantes',
      'Aller-retour Markdown sans perte ; un document à 200 notes reste fluide à la saisie',
    ],
  },
  {
    cle: 'L1.2',
    epique: 'L1',
    titre: 'feat(core): page Livre, rôles des parties et réglages de mise en page',
    taille: 'M',
    dependances: [],
    contexte:
      'Base du projet Livre (ADR 0016 §1) : un type de page dont le contenu est la mise en page, et des enfants qui restent des documents avec un rôle.',
    aFaire: [
      '`PageKind::Book` ; contenu versionné et validé par le cœur (`docs/formats/book.md`) : auteur, langue, format, marges, polices, numérotation des notes, chapitres sur page impaire, en-têtes et pieds',
      '`page_meta.bookRole` synchronisé (cover, titlePage, dedication, introduction, toc, part, chapter, appendix, index, acknowledgements, backCover) ; page sans rôle = chapitre',
      "Commande de lecture du plan du livre (parties dans l'ordre de l'arbre, rôles, mots) sans relire les contenus",
      "Contrat TS, moteur de démonstration (un livre d'exemple), types générés",
    ],
    criteres: [
      'Une version antérieure garde le livre tel quel (type inconnu conservé)',
      'Retirer un rôle ou sortir une page du livre ne perd rien',
    ],
  },
  {
    cle: 'L1.3',
    epique: 'L1',
    titre: "feat(ui): arborescence du livre, panneau de mise en page et couverture à l'accueil",
    taille: 'M',
    dependances: ['L1.2'],
    contexte: "Construire le livre depuis l'arbre et le voir comme un livre (ADR 0016 §1 et §6).",
    aFaire: [
      "Menu du livre dans l'arbre : ajouter la couverture, la page de titre, l'introduction, la table des matières, l'index, une partie, « Ajouter un chapitre » ; icônes par rôle",
      'Page du livre : plan des parties (réordonnables), mots par partie, panneau de mise en page (format, marges, polices) avec aperçu',
      "Carte de l'accueil et de la bibliothèque avec la couverture en image, ou une couverture dessinée (titre, auteur) aux couleurs de contenu",
      "Clavier, lecteurs d'écran, « réduire les animations », trois langues, aide",
    ],
    criteres: [
      'Tout se fait au clavier',
      "Réordonner un chapitre dans l'arbre change l'ordre du livre",
    ],
  },
  {
    cle: 'L1.4',
    epique: 'L1',
    titre: 'spike(export): moteur de composition du livre en PDF',
    taille: 'S',
    dependances: [],
    contexte:
      'Choisir le moteur PDF du livre (ADR 0016 §3) : Typst (crate Rust), pdfmake (déjà là) ou Paged.js (WebView).',
    aFaire: [
      'Prototype de chaque candidat sur un livre de 300 pages : notes de bas de page, table des matières paginée, en-têtes courants, polices de la suite et polices choisies, césure française',
      "Mesures : durée hors du fil de l'interface, poids ajouté à l'installateur, mémoire",
      "Conclusion dans l'ADR 0016 (moteur retenu, raisons, chiffres)",
    ],
    criteres: ["Choix argumenté et chiffré, accepté par l'auteur avant {{L1.5}}"],
    etiquettes: ['type: spike'],
  },
  {
    cle: 'L1.5',
    epique: 'L1',
    titre: 'feat(export): export PDF du livre mis en page',
    taille: 'L',
    dependances: ['L1.1', 'L1.2', 'L1.4'],
    contexte:
      'Assembler le livre et le composer en PDF avec le moteur retenu par {{L1.4}} (ADR 0016 §3).',
    aFaire: [
      "Modèle de livre neutre construit en Rust (parties, blocs, notes rattachées, termes d'index), testé ; partagé avec l'EPUB",
      'Table des matières paginée, notes en bas de page (par chapitre ou sur tout le livre), en-têtes et pieds courants, chapitres sur page impaire, couverture et 4e de couverture',
      'Fenêtre « Exporter le livre » : format, marges, polices, interligne, aperçu des premières pages ; progression et annulation',
      'Images des parties reprises des pièces jointes, aucune ressource réseau',
    ],
    criteres: [
      "300 pages en moins de 10 s, hors du fil de l'interface",
      'Polices embarquées ; texte sélectionnable et liens de la table des matières',
    ],
  },
  {
    cle: 'L1.6',
    epique: 'L1',
    titre: 'feat(export): export EPUB 3 du livre',
    taille: 'M',
    dependances: ['L1.5'],
    contexte: 'Les auteurs auto-édités publient surtout en EPUB (ADR 0016 §3).',
    aFaire: [
      'XHTML par chapitre depuis le modèle de livre, `content.opf`, `nav.xhtml`, `toc.ncx`, couverture, métadonnées (auteur, langue, ISBN facultatif)',
      'Notes `epub:type="footnote"` en fin de chapitre avec lien retour ; index en liens',
      'Archive construite avec fflate, sans nouvelle dépendance ; feuille de style sobre, polices facultatives',
    ],
    criteres: [
      'EPUBCheck ne signale aucune erreur (test lancé en local)',
      'Lisible dans Apple Livres, Calibre et une liseuse Kobo',
    ],
  },
  {
    cle: 'L1.7',
    epique: 'L1',
    titre: 'feat(editor): index manuel du livre',
    taille: 'M',
    dependances: ['L1.5'],
    contexte: "Index généré depuis des termes marqués par l'auteur (ADR 0016 §4).",
    aFaire: [
      'Marque TipTap `indexTerm` (entrée, sous-entrée facultative) posée sur une sélection, listée dans un panneau',
      "Page Index générée à l'export : tri selon la langue du livre, numéros de page en PDF, liens en EPUB",
    ],
    criteres: ['Un terme marqué dans trois chapitres liste ses trois pages'],
  },
  {
    cle: 'L1.8',
    epique: 'L1',
    titre: "feat(editor): compteur de mots et objectifs d'écriture",
    taille: 'M',
    dependances: ['L1.2'],
    contexte:
      'Les écrivains suivent leur avancement : mots du document et du livre, objectif total et objectif du jour (ADR 0016 §5).',
    aFaire: [
      "Nombre de mots calculé par le cœur à l'écriture, depuis le texte extrait pour la recherche (aucun document relu)",
      "Barre d'état du document : mots, signes, temps de lecture ; total et détail par partie pour un livre",
      'Objectifs facultatifs (livre, jour) ; table `writing_days(page_id, day, words)` par migration en transaction avec sauvegarde, non synchronisée ; graphique et série de jours',
      "Widget d'accueil « Écriture du jour »",
    ],
    criteres: [
      "Le compte suit la saisie sans ralentir l'éditeur (cible de l'ADR 0007)",
      "Le journal verrouillé n'entre dans aucun compte partagé",
    ],
  },
  {
    cle: 'L1.9',
    epique: 'L1',
    titre: 'feat(templates): modèles Roman et Essai',
    taille: 'S',
    dependances: ['L1.3'],
    contexte: 'Démarrer un livre prêt à écrire (ADR 0016 §6).',
    aFaire: [
      'Roman : couverture, page de titre, table des matières, trois chapitres',
      "Essai : en plus, introduction, notes de bas de page d'exemple et index",
      'Dans « Nouveau » et la galerie de modèles, en trois langues',
    ],
    criteres: ["Un livre créé depuis un modèle s'exporte en PDF et en EPUB sans retouche"],
  },
  {
    cle: 'L1.10',
    epique: 'L1',
    titre: "feat(ai): définition d'un mot ou d'une expression",
    taille: 'S',
    dependances: [],
    contexte:
      "Demande de l'auteur (23 novembre 2026) : en complément du correcteur, obtenir la définition d'un mot ou d'une expression choisie, dans son contexte.",
    aFaire: [
      'Entrée « Définir » dans le menu du correcteur et dans le menu IA de la sélection, raccourci nommé',
      "Seuls l'expression et sa phrase sont envoyés ; IA désactivée par défaut, journal verrouillé protégé",
      'Bulle : sens dans le contexte, nature, registre, synonymes (remplacent l’expression), insertion en note de bas de page ; réponses gardées pour la session',
    ],
    criteres: ['Tout au clavier ; une seule demande pour la même expression dans la même phrase'],
  },
  {
    cle: 'L1.11',
    epique: 'L1',
    titre: 'feat(import): manuscrit Word découpé en livre',
    taille: 'L',
    dependances: ['L1.3'],
    contexte:
      "Demande de l'auteur (23 novembre 2026) : importer un manuscrit .docx et le découper en parties, chapitres ou articles. Un manuscrit réel n'a souvent aucun style Titre : niveaux hiérarchiques posés à la main, titres en gras d'un corps plus grand, lignes de signature répétées.",
    aFaire: [
      'Lecture du .docx dans le cœur Rust : paragraphes, gras, italique, listes, notes, images, tableaux ; rien de perdu',
      'Repérage des titres : style Titre, puis niveau hiérarchique, puis mise en forme (gras, corps), puis motifs répétés',
      "Aperçu du découpage avant import : niveau de chaque partie (partie, chapitre, article, intertitre), fusion et coupure à la main ; rien n'est créé avant validation",
    ],
    criteres: [
      'Un manuscrit de 260 000 mots s’importe en livre en moins de 10 s, hors du fil de l’interface',
    ],
  },
  {
    cle: 'L1.12',
    epique: 'L1',
    titre: "feat(ai): relecture d'un article ou du livre entier",
    taille: 'M',
    dependances: ['L1.2'],
    contexte:
      'Relire une partie ou tout un livre avec les propositions une à une de la relecture (#103), partie par partie : un livre ne tient pas dans une seule demande.',
    aFaire: [
      'Choix des parties à relire depuis la page du livre ; estimation du volume avant de lancer',
      'Relecture partie par partie, avancement, interruption et reprise ; propositions acceptées ou refusées dans chaque partie',
    ],
    criteres: ['IA désactivée par défaut ; seul le texte des parties choisies est envoyé'],
  },
  {
    cle: 'L1.13',
    numero: 717,
    epique: 'L1',
    titre: 'fix(export): Mermaid et graphiques absents du livre exporté',
    taille: 'M',
    dependances: [],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** L1, Projets Livre (sans issue sur GitHub) · **Phase :** 4 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** #709

## Contexte

Constat fait pendant #700 et #709. Trois blocs disparaissent encore d'un livre exporté en PDF ou en EPUB, sans que rien ne le dise à son auteur :

- **Diagramme Mermaid** (\`mermaid\`) ;
- **Graphique de tableur** (\`sheetChart\`, #20) ;
- **Graphique de base** (\`databaseChart\`, #21).

Le cœur ne garde que le texte d'un bloc qu'il ne connaît pas (\`crates/inkoi-book/src/convert.rs\`). Le contenu de ces trois blocs est dans leurs attributs : le texte obtenu est vide, et le bloc est ignoré.

Ailleurs :

- **Liseuse** (\`src/features/book/partHtml.ts\`) : Mermaid y est montré en code source. Les deux graphiques en sont absents, car leurs données n'y sont pas lues.
- **Export d'un document et impression** : Mermaid sort en code source, un graphique par son titre suivi d'un tableau de ses données (\`withSheetCharts\`, \`withDatabaseCharts\`, \`docBlocks\`).

ADR 0016 (livre).

## À faire

- [ ] Les trois blocs ajoutés aux figures du livre (\`books_figures\`, \`crates/inkoi-book/src/figures.rs\`), rendus en image par l'interface et placés par le cœur, comme un diagramme ou un dessin
- [ ] Mermaid : rendu en thème clair quel que soit le thème de l'application, et sans HTML dans le SVG (\`foreignObject\`), qui risque de ne pas passer par un canevas dans toutes les WebView
- [ ] Graphiques : chiffres lus au moment de l'export, avec le titre du graphique ; couleurs lisibles sur papier, prises dans \`src/features/theme/contentColors.ts\`
- [ ] Liseuse : les trois blocs y sont montrés comme dans le livre exporté
- [ ] Code Mermaid invalide, tableur, base ou graphique supprimé : une phrase remplace le bloc dans le livre et la fenêtre d'export le signale, dans les trois langues
- [ ] Un de ces blocs situé dans un bloc cité est rendu lui aussi

## Critères d'acceptation

- [ ] Les trois blocs figurent dans le PDF, l'EPUB, l'aperçu des premières pages et la liseuse, y compris dans des colonnes, un bloc dépliant ou une liste
- [ ] Un essai couvre le code Mermaid invalide, la source supprimée et le graphique disparu
- [ ] La bibliothèque Mermaid n'est chargée que si le livre contient un de ces blocs
- [ ] EPUBCheck ne signale aucune erreur
- [ ] Un livre sans ces blocs s'exporte comme avant ; l'export d'un document ne change pas

## Hors de cette issue

D'autres blocs sans texte propre donnent eux aussi un texte vide dans le cœur : vue de base, calcul, contenu intégré, aperçu de lien, pièce jointe, lien de page, suivi, portefeuille, blocs Jira, GitHub et Confluence, ainsi que la mention de date, qui disparaît au milieu d'une phrase. Ils ne demandent pas d'image et sont à traiter à part.`,
  },
  {
    cle: 'L1.14',
    numero: 734,
    epique: 'L1',
    titre: "fix(export): contenu perdu dans les cellules de tableau à l'export d'un document",
    taille: 'M',
    dependances: [],
    domaines: ['editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** L1, Projets Livre (sans issue sur GitHub) · **Phase :** 4 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** #729

## Contexte

Constat fait en corrigeant la PR #731 : à l'export d'un document, une cellule de tableau ne garde que son texte brut. « Le jeudi 12 mars 2026 au port » devient « Le au port ». Le défaut est déjà sur \`main\`.

Mesuré sur la branche de la PR #731 (\`a9ecc8d\`) : chaque élément de \`editor_blocks.json\` exporté en HTML, seul puis dans une cellule. Le schéma de l'éditeur accepte tous ces éléments dans une cellule.

| Dans une cellule | Éléments |
| --- | --- |
| **Disparaît en entier** (26) | date et personne mentionnées, formule dans le texte et en bloc, image, pièce jointe, encart de fichiers, lien vers une page, aperçu de lien, intégration, calcul, suivi d'habitudes, transcription, ingrédients, étapes, Mermaid, vues de base, de portfolio et de tableau blanc, tickets Jira (seul, liste, tableau), GitHub (issue, pull requests), Confluence (page, liste) |
| **Perd une partie** | case cochée ou non d'une tâche, puce d'une liste, titre et légende du code, icône d'un encadré, appel et texte d'une note de bas de page |
| **Perd sa mise en forme** | gras et adresse d'un lien (vus) ; les autres marques passent par le même chemin |

Cause : \`docTable\` (\`src/features/export/prosemirror.ts\`) lit la cellule brute avec \`plainText\`, sans passer par \`simplify\`, qui remplace ces éléments par du texte partout ailleurs. Le format commun \`TableData\` ne porte que des chaînes. HTML, Markdown, Word, PDF, impression et liseuse d'un livre partent tous de \`docBlocks\`, donc de ce tableau.

Le livre exporté (PDF, EPUB) suit un autre chemin : \`convert.rs\` convertit chaque cellule en blocs, comme le reste du document. Le livre et l'export d'un document ne sont donc pas d'accord.

## À faire

- [ ] Le contenu d'une cellule passe par \`simplify\`, comme le reste du document : plus aucun texte ne disparaît
- [ ] Cases des tâches, puces, numéros, titre et légende du code, et notes de bas de page gardés dans la cellule
- [ ] Gras, italique, liens et autres marques gardés dans les formats qui les acceptent
- [ ] Image dans une cellule : affichée en HTML, Word et PDF, ou remplacée par son texte là où le format ne le permet pas
- [ ] Markdown : une cellule tient sur une ligne ; les \`|\` et les retours à la ligne restent échappés
- [ ] Les tableaux d'une base de données et d'un tableur, qui partagent \`TableData\`, ne changent pas

**Décidé** : en deux PR.

1. **Le texte perdu** : premier point de la liste, dans \`docTable\`. Cette PR cite l'issue sans la fermer.
2. **La mise en forme et les images** : les autres points, avec des cellules riches dans les quatre formats. Cette PR ferme l'issue.

## Critères d'acceptation

- [ ] Un essai place chaque élément de \`editor_blocks.json\` dans une cellule et vérifie qu'aucun ne disparaît ; il tombe si un nouvel élément est oublié
- [ ] Le même contenu donne le même texte dans une cellule et hors d'une cellule, en HTML, Markdown, Word et PDF
- [ ] Les dates suivent la langue de l'application, ou celle du livre dans la liseuse
- [ ] Un document dont les tableaux ne contiennent que du texte simple s'exporte comme avant

## Hors de cette issue

- **Cellules fusionnées** : vu au passage, une cellule sur deux colonnes n'en occupe qu'une à l'export, et les suivantes se décalent vers la gauche.
- Le rendu de Mermaid et des graphiques en image dans le livre : #717.`,
  },
  {
    cle: 'E1.1',
    epique: 'E1',
    titre: "feat(ui): menu contextuel complet de l'arborescence",
    taille: 'M',
    domaines: ['ui'],
    dependances: [],
    contexte:
      "Le clic droit sur une page de l'arbre n'offre que les actions de la page ouverte. L'auteur demande un vrai menu de l'arborescence, sur les pages, les dossiers et la zone vide.",
    aFaire: [
      'Sur une page ou un dossier : nouvelle sous-page, nouveau dossier ici, ouvrir dans un nouvel onglet ou un panneau, copier le lien, renommer, déplacer, dupliquer, épingler, apparence, exporter, supprimer',
      'Sur un dossier : tout déplier, tout replier, trier les enfants (titre, date) ; sur la zone vide : nouvelle page, nouveau dossier, tout replier',
      "Plusieurs pages sélectionnées (Maj, Ctrl) : déplacer, épingler, exporter et supprimer d'un coup, avec une seule confirmation",
      'Ouverture au clavier (touche Menu, Maj+F10) et appui long au toucher ; textes en trois langues, aide, moteur de démonstration',
    ],
    criteres: [
      'Chaque action du menu existe aussi au clavier et respecte « réduire les animations »',
      "Les actions passent par les commandes existantes du cœur : aucune règle d'arbre réécrite en TypeScript",
    ],
  },
  {
    cle: 'E1.2',
    epique: 'E1',
    titre: 'feat(editor): bloc Sommaire des pages',
    taille: 'M',
    domaines: ['editor'],
    dependances: [],
    contexte:
      "Une table des matières, mais des pages et sous-pages plutôt que des titres du document : un sommaire vivant d'une branche de l'arbre.",
    aFaire: [
      'Bloc `/Sommaire des pages` : racine (la page courante par défaut, ou une autre page), profondeur, sections repliables, icônes, liens vers les pages',
      'Mis à jour seul quand une page est créée, renommée, déplacée ou supprimée ; jamais de copie des titres dans le document',
      'Exports : liste de liens en HTML, PDF, DOCX et Markdown ; texte du sommaire non indexé par la recherche',
      'Textes en trois langues, aide, moteur de démonstration',
    ],
    criteres: [
      "Une branche de 500 pages s'affiche sans ralentir la saisie (liste virtualisée ou dépliée à la demande)",
      'Navigation au clavier dans le sommaire',
    ],
  },
  {
    cle: 'E1.3',
    epique: 'E1',
    titre: 'feat(core): espaces, migration et commandes',
    taille: 'M',
    domaines: ['core'],
    dependances: [],
    contexte: "Modèle des espaces (ADR 0017 §1), après l'acceptation de l'ADR.",
    aFaire: [
      'Table `spaces`, colonne `pages.space_id` indexée ; migration en transaction, après sauvegarde, testée sur une base v0.1 : espace « Personnel » pour toutes les pages',
      "Le cœur tient l'espace des sous-pages : création, déplacement d'une branche d'un espace à l'autre, restauration depuis la corbeille",
      'Commandes `spaces_*` (liste, création, renommage, apparence, ordre, suppression d’un espace vide) ; `spaceId` dans la liste et la recherche des pages',
      'Archive complète avec les espaces ; moteur de démonstration',
    ],
    criteres: [
      'Mesure ADR 0007 sur 5 000 pages réparties en trois espaces, sans régression',
      "Une base existante s'ouvre sans perte, tout dans « Personnel »",
    ],
  },
  {
    cle: 'E1.4',
    epique: 'E1',
    titre: "feat(ui): sélecteur d'espace et filtres par espace",
    taille: 'M',
    domaines: ['ui'],
    dependances: ['E1.3'],
    contexte: "Passer d'un espace à l'autre et retrouver ses pages (ADR 0017 §2 et §3).",
    aFaire: [
      'Sélecteur en tête du panneau Pages (clavier, palette, raccourci nommé), dernier espace retenu par appareil ; créer, renommer, réordonner, supprimer un espace vide',
      "Recherche : l'espace courant d'abord, puis « dans tous les espaces » ; bibliothèque, dossiers intelligents et tâches filtrables par espace",
      "Accueil et tâches : nom de l'espace en étiquette ; réglage de l'espace du journal",
      'Textes en trois langues, aide',
    ],
    criteres: ["Avec un seul espace, l'interface reste celle d'aujourd'hui"],
  },
  {
    cle: 'E1.5',
    epique: 'E1',
    titre: 'feat(sync): espaces dans le coffre',
    taille: 'S',
    domaines: ['storage'],
    dependances: ['E1.3'],
    contexte: 'Les espaces voyagent entre appareils (ADR 0017 §4).',
    aFaire: [
      'Espaces scellés dans le coffre, fusion par espace (la modification la plus récente l’emporte)',
      '`space_id` dans les versions de pages ; une version antérieure l’ignore',
    ],
    criteres: [
      "Un espace créé sur un appareil apparaît sur l'autre ; un espace qui contient des pages n'est jamais supprimé par la synchronisation",
    ],
  },
  {
    cle: 'V1.1',
    epique: 'V1',
    titre: 'feat(core): versions des pages, instantanés dédupliqués et migration',
    taille: 'L',
    dependances: [],
    contexte:
      "Aucun état passé d'une page n'est gardé : Yjs efface le contenu supprimé, le journal du coffre est compacté (ADR 0018, constat).",
    aFaire: [
      'Tables `page_versions` (origine, nom, épinglée, type, schéma, titre, icône, métadonnées, manifeste, taille, empreinte) et `version_chunks` (morceaux compressés, comptés)',
      'Découpage : bloc de premier niveau (document), ligne (base), page (carnet), contenu entier (autres types) ; deux versions identiques de suite jamais créées',
      'Entrées scellées du journal : morceaux scellés avec la clé du journal ; versions exclues de la recherche, des tâches, des liens, de l’IA et du serveur MCP',
      'Migration en transaction après sauvegarde, testée sur une base v0.1 ; commandes `versions_list`, `versions_get`, `versions_create` ; contrat TS et moteur de démonstration',
      'Mesures ajoutées à `examples/perf` et à `docs/PERFORMANCE.md`',
    ],
    criteres: [
      'Version d’un document de 2 000 blocs < 50 ms ; première version de la base de 20 000 lignes < 300 ms, la suivante après une cellule < 30 ms',
      'Supprimer une version libère ses morceaux orphelins, et ceux-là seulement',
    ],
    domaines: ['core', 'storage'],
  },
  {
    cle: 'V1.2',
    epique: 'V1',
    titre: 'feat(core): versions automatiques, avant les opérations risquées, et conservation',
    taille: 'M',
    dependances: ['V1.1'],
    contexte: 'Quand créer une version et combien en garder (ADR 0018 §2 et §3).',
    aFaire: [
      'Dans le chemin d’écriture : version d’avant la première écriture d’une séance (rien depuis 10 minutes), puis au plus une toutes les 10 minutes',
      'Avant une restauration, « Mettre en forme » ou « Traduire la page », l’acceptation de toute une relecture, un import par-dessus une page, une conversion, une migration de contenu, une mise à jour reçue qui retire beaucoup',
      'Éclaircissement au démarrage et en tâche de fond : tout sur 24 h, une par heure sur 7 jours, une par jour sur 30 jours, une par semaine ensuite, jusqu’à la durée choisie ; versions nommées jamais purgées seules',
      'Budget de place (Réglages › Données) et signalement quand il est atteint ; corbeille : les versions suivent la page',
    ],
    criteres: [
      'Aucune version créée à chaque frappe ; l’éclaircissement ne bloque jamais l’interface',
      'Une page restaurée de la corbeille retrouve ses versions',
    ],
    domaines: ['core'],
  },
  {
    cle: 'V1.3',
    epique: 'V1',
    titre: 'feat(ui): panneau Versions, aperçu et versions nommées',
    taille: 'M',
    dependances: ['V1.1'],
    contexte: 'Voir et ouvrir les versions d’une page (ADR 0018 §5).',
    aFaire: [
      'Panneau ancrable « Versions » et entrée « Historique des versions » du menu de la page : liste virtualisée par jour, origine, nom, appareil, résumé de taille',
      'Aperçu en lecture seule dans la zone de la page, barre « Restaurer », « Restaurer comme copie », « Comparer », « Nommer », « Fermer »',
      '« Enregistrer une version… » (menu, raccourci nommé, palette) ; journal verrouillé : dates seulement',
      'Clavier, trois langues, aide F1, moteur de démonstration',
    ],
    criteres: ['Liste des versions < 16 ms ; aperçu d’un document de 2 000 blocs < 200 ms'],
    domaines: ['ui'],
  },
  {
    cle: 'V1.4',
    epique: 'V1',
    titre: 'feat(core): restaurer une version sans perte',
    taille: 'M',
    dependances: ['V1.1', 'V1.3'],
    contexte:
      'Restaurer est une modification ordinaire, qui se fusionne sur les autres appareils (ADR 0018 §4, ADR 0005).',
    aFaire: [
      'Version `before-restore` de l’état courant, puis écriture de la version choisie',
      'Documents, carnets, diagrammes : une transaction Yjs ; bases : différence ligne à ligne (identifiants, relations, tâches conservés) ; autres types : `update_page`',
      '« Restaurer comme copie » : nouvelle page à côté de l’originale',
    ],
    criteres: [
      'Après restauration, la version d’avant est toujours là et se restaure à son tour',
      'Deux appareils synchronisés : la restauration faite sur l’un arrive sur l’autre sans copie en conflit',
    ],
    domaines: ['core', 'storage'],
  },
  {
    cle: 'V1.5',
    epique: 'V1',
    titre: 'feat(ui): comparer deux versions',
    taille: 'L',
    dependances: ['V1.3'],
    contexte: 'Voir ce qui a changé avant de restaurer (ADR 0018 §5).',
    aFaire: [
      'Documents : blocs ajoutés, retirés ou modifiés, mots changés surlignés (jetons `--ok`, `--error`)',
      'Bases : lignes ajoutées, retirées ou modifiées, colonnes changées ; carnets : miniatures côte à côte ; diagrammes : formes ajoutées ou retirées',
      'Plus tard dans l’issue si simple : restaurer un seul bloc ou une seule ligne',
    ],
    criteres: [
      'Comparaison lisible en contraste élevé et au lecteur d’écran (changements annoncés, pas seulement colorés)',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'V1.6',
    epique: 'V1',
    titre: 'feat(sync): versions nommées dans le coffre',
    taille: 'M',
    dependances: ['V1.3'],
    contexte:
      'Étape 2 de l’ADR 0018 §6 : décidée à l’acceptation, après la première livraison (V1.1 à V1.5).',
    aFaire: [
      'Fichiers scellés `devices/<appareil>/versions/<nom>/<id>.enc`, écrits une fois ; format du coffre décidé (2 ou 3)',
      '`docs/SYNC-FORMAT.md` à jour ; test sur deux appareils',
    ],
    criteres: [
      'Une version nommée sur un appareil apparaît sur l’autre ; un appareil plus ancien n’est pas gêné',
    ],
    domaines: ['storage'],
  },
  {
    cle: 'I1.1',
    epique: 'I1',
    titre: "feat(ui): l'interface suit le style de la page",
    taille: 'M',
    dependances: [],
    contexte:
      "L'apparence d'une page s'arrête à son conteneur : autour d'une page bleue ou sombre, la barre latérale, les onglets et les panneaux gardent la palette de l'application (ADR 0019, constat et §1).",
    aFaire: [
      'Teinte de coque déclarée pour chaque arrière-plan et chaque fond de page dans `contentColors.ts`, en clair et en sombre, avec le texte, le texte atténué et l’accent posés dessus',
      'Variables locales sur le conteneur de la coque (`.app`), jamais sur `:root` ; fenêtres modales et réglages à la palette de l’application',
      'Réglage « L’interface suit la page », activé par défaut (Réglages › Apparence et panneau Apparence), dans les trois langues',
      'Ignoré en contraste élevé et en couleurs forcées ; page sans apparence, Accueil, Bibliothèque et arrière-plan en image : palette de l’application',
      'Styles toujours sombres sous un thème clair : vérifier qu’un `data-kind` local suffit, sinon ne teinter la coque que sous un thème sombre',
    ],
    criteres: [
      '`contentColors.test.ts` vérifie chaque paire aux seuils de `themes.test.ts`',
      'Changement de teinte en `var(--motion-duration)` au plus, sans retarder le contenu ; rien ne bouge avec « réduire les animations »',
    ],
    domaines: ['ui', 'a11y'],
  },
  {
    cle: 'I1.2',
    epique: 'I1',
    titre: 'feat(ui): coque calme, onglets dans la barre de titre et zones sans traits',
    taille: 'L',
    dependances: ['I1.1'],
    contexte:
      "Trois barres s'empilent au-dessus du texte et un trait sépare chaque zone (ADR 0019 §2).",
    aFaire: [
      'Onglets dans la barre de titre ; fil d’Ariane dans l’en-tête de la page',
      'Zones distinguées par leur teinte : les traits du dock passent par une variable que la coque règle, sans règle propre à Inkoi dans `src/bestiaire/`',
      'Contenu sur une surface arrondie (multiple de `var(--radius)`) ; lignes de l’arbre et commandes de la coque à `var(--control-h)` au moins, 44 px au toucher',
    ],
    criteres: [
      'Aucune régression des onglets, du glisser-déposer des panneaux ni du mode focus',
      'Comptes de `shell.css` et de `dock.css` en baisse dans `consistency.baseline.json`',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'I1.3',
    epique: 'I1',
    titre: 'feat(editor): barre de mise en forme en option et panneau de droite à quatre onglets',
    taille: 'M',
    dependances: ['I1.2'],
    contexte:
      'La barre du document occupe deux lignes à 1 280 px, et l’Apparence est le sixième de neuf panneaux repliés (ADR 0019 §2).',
    aFaire: [
      'Barre de mise en forme masquée par défaut ; option « Afficher la barre de mise en forme » ; barre flottante sur la sélection, commandes « / » et onglet Format à sa place',
      'Compteurs (mots, signes, temps de lecture) dans l’onglet Infos',
      '`DEFAULT_DOCKING` : Insérer, Format, Style (panneau Apparence) et Infos (sommaire, rétroliens, étiquettes, versions) ; autres panneaux dans le menu Panneaux',
      'Une disposition déjà personnalisée n’est pas touchée',
    ],
    criteres: [
      'Toute commande de la barre reste atteignable au clavier sans elle',
      'Raccourcis et aide à jour dans les trois langues',
    ],
    domaines: ['editor', 'ui'],
  },
  {
    cle: 'I1.4',
    epique: 'I1',
    titre: 'feat(ui): galerie de styles de page, familles et styles de saison',
    taille: 'L',
    dependances: ['I1.1'],
    contexte:
      'Sept préréglages et dix arrière-plans aujourd’hui ; la maquette en propose vingt-deux, en quatre familles (ADR 0019 §4).',
    aFaire: [
      '`LOOK_PRESETS` : une vingtaine de styles en quatre familles (saisons et fêtes, clairs, sombres, matières), noms dans les trois langues',
      'Arrière-plans à motif (lumières, neige, confettis, kraft, lin) en dégradés CSS, sans image, déclarés dans `contentColors.ts` en clair et en sombre',
      'Styles de saison en tête selon la date : fonction pure et testée',
      'Vignettes « petite feuille sur son arrière-plan », avec la police et le séparateur du style ; galerie utilisable au clavier',
    ],
    criteres: [
      'Contrastes de chaque style vérifiés par `contentColors.test.ts`',
      'Aucune migration : une apparence enregistrée reste valide',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'I1.5',
    epique: 'I1',
    titre: 'feat(ui): palettes propres à Inkoi, halos et documentation visuelle',
    taille: 'M',
    dependances: ['I1.2'],
    contexte: 'Les palettes ne sont plus tenues à la famille du Bestiaire (ADR 0019 §3).',
    aFaire: [
      'Paires claire et sombre propres à Inkoi dans `themes.css` ; Papeterie reste la palette par défaut jusqu’à ce lot',
      'Halos : deux dégradés radiaux dérivés de l’accent sur le fond de l’application, absents en contraste élevé, coupés par un réglage de « Formes »',
      '`themes.test.ts` mis à jour avec la palette par défaut',
      'DESIGN §2 et §3, UI §3 et §7 et la section « Cohérence visuelle » de CLAUDE.md réécrits ; README à jour',
    ],
    criteres: [
      'Chaque palette passe les tests de contraste de `themes.test.ts`',
      'Un thème personnel ou un pack existant s’ouvre sans changement',
    ],
    domaines: ['ui', 'a11y'],
  },
  {
    cle: 'Q1.1',
    epique: 'Q1',
    titre: "feat(ui): widget « Capture » de l'accueil",
    taille: 'M',
    dependances: [],
    contexte:
      "L'accueil a huit widgets et aucun champ de saisie : pour noter une idée, il faut ouvrir la note rapide ou créer une page (étude de PrivacyNotes, 29 novembre 2026).",
    aFaire: [
      'Widget `capture` dans `WIDGET_TYPES` : un champ, une destination au choix (page du jour du journal, tâche, note rapide), validation par Entrée',
      'Micro des notes vocales à côté du champ ; la dernière destination choisie est retenue',
      'Journal verrouillé : la destination Journal propose de le déverrouiller, sans rien écrire avant',
      'Après validation, le champ est vidé et garde le focus ; un lien discret ouvre ce qui vient d’être créé',
    ],
    criteres: [
      'Utilisable au clavier seul, zones de toucher de 44 px, création annoncée au lecteur d’écran',
      'Captures à 1 280 px et à 390 px, en clair et en sombre',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'Q1.2',
    epique: 'Q1',
    titre: 'feat(ui): créer depuis la palette avec « + »',
    taille: 'M',
    dependances: [],
    contexte:
      'La palette crée des pages par type et lance des commandes, mais ne crée ni tâche ni entrée de journal à partir d’une phrase.',
    aFaire: [
      'Préfixe `+` : la suite de la saisie devient le titre, et la liste propose le type (tâche, note rapide, entrée de journal, page de chaque type)',
      'Pour une tâche, date comprise dans la saisie (« demain 9h », « lundi ») avec `src/lib/naturalDate.ts`, affichée avant la validation',
      'Raccourci « Ajout rapide » qui ouvre la palette sur `+`, nommé dans `shortcuts.ts` et dans l’aide',
    ],
    criteres: [
      'Une tâche datée se crée sans quitter le clavier',
      'Les commandes et la recherche de pages de la palette ne changent pas',
    ],
    domaines: ['ui'],
  },
  {
    cle: 'Q1.3',
    epique: 'Q1',
    titre: "feat(ui): résumé du jour sur l'accueil",
    taille: 'S',
    dependances: [],
    contexte: 'L’accueil salue, mais ne dit pas ce qui attend aujourd’hui.',
    aFaire: [
      'Une ligne sous le bonjour : événements du jour, tâches en retard, tâches ouvertes, série d’écriture',
      'Chaque élément ouvre la vue correspondante ; un élément à zéro n’est pas affiché',
      'Comptes tirés des index existants (tâches, agenda), sans parcourir les pages',
    ],
    criteres: [
      'Ligne absente quand il n’y a rien à dire ; jamais de phrase d’aide à la place',
      'Ouverture de l’accueil sans ralentissement mesurable sur le jeu de données de référence (ADR 0007)',
    ],
    domaines: ['ui', 'core'],
  },
  {
    cle: 'Q1.4',
    epique: 'Q1',
    titre: 'feat(import): capturer une page web dans une note',
    taille: 'L',
    dependances: [],
    contexte:
      '`inkoi-links` lit l’en-tête d’une page web pour en faire un aperçu de lien ; il ne garde pas le texte d’un article.',
    aFaire: [
      'Lecture du corps de la page avec les garde-fous de `inkoi-links` : http(s), internet public seulement, délai et taille bornés',
      'Extraction du titre, du texte principal et des images utiles, puis conversion en blocs par le cœur',
      'Page créée avec sa source et sa date de capture ; images rangées en pièces jointes, pas dans le contenu de la page',
      'Entrées : commande « / », palette et menu de création ; un échec est expliqué et ne crée rien à moitié',
    ],
    criteres: [
      'Aucune requête sans geste de l’utilisateur ; aucune adresse de l’ordinateur ni du réseau local',
      'Une page capturée se relit hors ligne',
    ],
    domaines: ['core', 'connectors'],
  },
  {
    cle: 'Q1.5',
    epique: 'Q1',
    titre: 'feat(core): ajouter une note rapide depuis une ligne de commande',
    taille: 'M',
    dependances: [],
    contexte:
      'Le serveur MCP d’Inkoi est en lecture seule : un script ou un agent ne peut rien y déposer.',
    aFaire: [
      '`inkoi --capture` : lit l’entrée standard ou un fichier et crée une note dans « Notes rapides », avec un titre et des étiquettes en option',
      'Ajout seul : ne modifie ni ne supprime aucune page ; désactivé par défaut, comme le serveur MCP, qui reste en lecture seule',
      'À décider dans l’issue : passer par l’application quand elle est ouverte, sinon écrire par le cœur, sans conflit avec les documents ouverts',
    ],
    criteres: [
      'Une note envoyée par un script apparaît sans redémarrer l’application',
      'Aucune écriture possible hors de « Notes rapides »',
    ],
    domaines: ['core', 'ai'],
  },
  {
    cle: 'M1.1',
    epique: 'M1',
    titre: 'feat(editor): le bloc image cite une pièce jointe',
    taille: 'M',
    dependances: [],
    contexte:
      'Un nœud `image` ne connaît qu’une `data:` ou une adresse `https:` : toute image d’un document est dans son contenu (ADR 0020, constat et §1).',
    aFaire: [
      'Attribut `attachment` sur le nœud `image`, validé comme les autres identifiants de pièce jointe ; `src` gardé pour une adresse `https:` et pour les `data:` déjà enregistrées',
      'Rendu par l’adresse de la pièce jointe, avec le cache d’adresses existant ; légende, largeur, proportions et texte de remplacement inchangés',
      'Moteur de démonstration : identifiants de pièces jointes avec leur extension, comme le cœur',
      'Vérifier ce que fait un appareil resté sur une version antérieure quand il reçoit une page au nouveau format, et le noter dans l’issue : il ne doit pas perdre l’image en enregistrant',
    ],
    criteres: [
      'Rien ne change pour une page existante ; aucune image nouvelle n’est encore écrite en pièce jointe (lots suivants)',
      'Le schéma lu par les importeurs et celui de l’éditeur restent identiques (tests de schéma)',
    ],
    domaines: ['editor', 'core'],
  },
  {
    cle: 'M1.2',
    epique: 'M1',
    titre: 'feat(export): les exports lisent une image en pièce jointe',
    taille: 'M',
    dependances: ['M1.1'],
    contexte:
      'Aucun export de document ne sait lire une pièce jointe : au mieux « 📎 nom », et le livre la laisse disparaître (ADR 0020 §3).',
    aFaire: [
      'Un seul lecteur d’image pour les exports de l’interface : `data:`, adresse `https:` ou pièce jointe',
      'Markdown et HTML : image incorporée au moment de l’export ; Word et PDF : octets de la pièce jointe ; impression comprise',
      'Livre (Typst, EPUB) : par le lecteur de pièces jointes qui sert déjà aux recettes',
    ],
    criteres: [
      'Aucun export ne perd une image qu’il rendait ; un test par format avec une image en pièce jointe',
      'Une pièce jointe absente du disque donne un export complet, avec le texte de remplacement à sa place',
    ],
    domaines: ['editor', 'core'],
  },
  {
    cle: 'M1.3',
    epique: 'M1',
    titre: 'feat(editor): images ajoutées à la main en pièces jointes',
    taille: 'S',
    dependances: ['M1.2', 'M1.6'],
    contexte:
      'Une image collée, déposée ou insérée par « / » finit toujours en `data:` dans le contenu, sans limite de poids (ADR 0020 §2).',
    aFaire: [
      'Commande « / », collage et glisser-déposer : image préparée, puis enregistrée en pièce jointe ; l’éditeur n’écrit plus de `data:`',
      'Fichier d’origine gardé jusqu’à 5 Mio, réduit au-delà ; GIF et SVG enregistrés tels quels',
      'Annuler et rétablir, copier-coller d’un bloc image entre deux pages, fonctionnement hors ligne',
    ],
    criteres: [
      'Coller une image de 4 Mo n’alourdit pas le contenu de la page',
      'Le focus et la légende se comportent comme avant',
    ],
    domaines: ['editor'],
  },
  {
    cle: 'M1.4',
    epique: 'M1',
    titre: 'feat(import): images importées en pièces jointes',
    taille: 'L',
    dependances: ['M1.2', 'M1.6'],
    contexte:
      'Les importeurs incorporent toute image de 2 Mio ou moins, et celles qu’ils ont pu réduire : une page importée de Craft pèse 22 Mo (ADR 0020, constat).',
    aFaire: [
      'Tous les importeurs (Notion par export et par API, Craft par export et par API, Markdown, Obsidian, Evernote, Keep, Word et Google Docs, OneNote) : une image devient une pièce jointe citée par le nœud image',
      'La limite de 2 Mio disparaît ; fichier d’origine gardé jusqu’à 5 Mio, réduit au-delà',
      'Images distantes d’un import par l’API : téléchargées dans les limites et les permissions du connecteur ; une image injoignable reste une adresse et figure au rapport',
      'Identifiants stables pour le réimport Craft ({{C10.3}}) : pas de fichier en double',
    ],
    criteres: [
      'Une page importée se relit hors ligne, images comprises',
      'Tests des importeurs à jour ; le moteur de démonstration fait de même',
    ],
    domaines: ['core', 'connectors'],
  },
  {
    cle: 'M1.5',
    epique: 'M1',
    titre: 'feat(core): alléger les pages et avertir de leur poids',
    taille: 'M',
    dependances: ['M1.2', 'M1.6'],
    contexte:
      'Les pages déjà importées gardent leurs images incorporées, et rien n’avertit du poids d’une page (ADR 0020 §4 et §5).',
    aFaire: [
      'Action « Alléger les pages » (Réglages › Données) : une page ou toutes, une page à la fois, en transaction, après une version « avant une conversion » ; deux images identiques donnent une seule pièce jointe',
      'Interruptible et reprenable ; une page allégée passe au schéma 2 ({{M1.6}}) : une ancienne version l’ouvre en lecture seule au lieu de retirer ses images',
      'Avertissement quand le contenu d’une page dépasse 2 Mo, avec l’action d’allègement',
      'Mesure ajoutée à `examples/perf` et à `docs/PERFORMANCE.md` : enregistrer un document de 2 000 blocs et 50 images ; `docs/ARCHITECTURE.md` corrigé (mentions périmées des pièces jointes)',
    ],
    criteres: [
      'Une page de 22 Mo passe sous 1 Mo sans perdre une image ni sa légende',
      'Un appareil qui reçoit la page allégée garde sa version d’avant',
    ],
    domaines: ['core', 'storage'],
  },
  {
    cle: 'M1.6',
    epique: 'M1',
    titre: 'feat(core): schéma 2 pour une page qui cite une image en pièce jointe',
    taille: 'M',
    dependances: ['M1.1'],
    contexte:
      'Une version d’Inkoi qui ne connaît pas l’attribut `attachment` le retire en modifiant le bloc image ou un bloc voisin, et la perte se synchronise (établi par {{M1.1}}, ADR 0020 §7).',
    aFaire: [
      'Schéma de contenu 2 pour les documents et les bases (`content::current_schema`) : un document y passe dès que son contenu enregistré cite une image en pièce jointe, une base dès que le contenu d’une de ses lignes en cite une ; une page qui n’en cite aucune reste au schéma 1',
      'Posé par le cœur à l’enregistrement, d’où que vienne l’écriture : éditeur (JSON et Yjs), contenu d’une ligne, import, synchronisation, version restaurée, retour de la corbeille',
      'Message de lecture seule d’une page au schéma plus récent : il invite à mettre Inkoi à jour, dans les trois langues ; moteur de démonstration aligné',
      'À décider dans l’issue : le schéma redescend-il quand la dernière image en pièce jointe est retirée ? Par défaut, non',
    ],
    criteres: [
      'Test avec une version d’avant (schéma 1 seul connu) : la page s’ouvre en lecture seule, rien n’est réécrit, l’attribut `attachment` reste dans le JSON et dans l’état Yjs',
      'Une page sans image en pièce jointe reste modifiable par cette version d’avant',
      'Aucune page existante ne change de schéma à la mise à jour ; le format du coffre ne change pas',
    ],
    domaines: ['core', 'storage'],
  },
  {
    cle: 'R1.1',
    epique: 'R1',
    titre: 'feat(database): icône, couverture et en-tête de page pour une ligne',
    taille: 'M',
    dependances: [],
    contexte:
      'Une ligne de base n’a pas d’icône, sa couverture ne sert qu’aux cartes, et sa fiche montre le titre dans un champ de saisie (ADR 0021, constat, §2 et §3).',
    aFaire: [
      '`Row.icon` (emoji ou image, comme une page) et couverture d’une page (`PageCover`) pour une ligne : `Row.cover` reste une chaîne (l’image), `Row.coverLook` porte la position, la hauteur, le dégradé ou la couleur ; une image passe par une pièce jointe (ADR 0020)',
      'Fiche : couverture, icône et titre avec les composants de l’en-tête d’une page, puis propriétés et contenu ; la mise en page « recette » reste une variante',
      'Icône devant le titre dans les vues (tableau, liste, kanban, galerie, calendrier, chronologie), les relations et la recherche',
      'Moteur de démonstration : une base dont des lignes ont icône et couverture',
      'Vérifier ce que fait un appareil resté sur une version antérieure quand il réécrit une ligne qui porte ces champs, et le noter dans l’issue',
    ],
    criteres: [
      'Aucune migration SQL ; une ligne sans icône ni couverture est inchangée',
      'Base de 20 000 lignes : ouverture et défilement du tableau inchangés (mesure avant / après)',
      'Choix de l’icône et de la couverture au clavier ; focus jamais sur `<body>`',
    ],
    domaines: ['ui', 'core'],
  },
  {
    cle: 'R1.2',
    epique: 'R1',
    titre: 'feat(database): ouvrir une ligne en pleine page et dans un onglet',
    taille: 'L',
    dependances: ['R1.1'],
    contexte:
      'La fiche agrandie est un calque qui masque la barre de titre, les onglets et le panneau de droite ; un onglet ne désigne qu’une page (ADR 0021 §1 et §4).',
    aFaire: [
      'Pleine page sur la surface de la page, dans la coque : fil d’Ariane « base › ligne », précédent et suivant gardés ; le calque actuel disparaît',
      '`Tab` devient `{ pageId, rowId? }` : onglet à l’icône et au titre de la ligne, restauré au lancement ; fermer l’onglet de la base ne ferme pas celui d’une ligne',
      'Menu de la fiche : ouvrir en pleine page, ouvrir dans un onglet ; le volet reste l’ouverture par défaut',
      'Panneau de droite : Insérer et Format agissent sur le contenu de la ligne ouverte, Infos montre son sommaire',
      'Une ligne supprimée ou une base fermée ailleurs : l’onglet se ferme sans erreur',
    ],
    criteres: [
      'Échap ferme le volet où que soit le focus ; en pleine page, le fil d’Ariane ramène à la base',
      'Captures à 1 280 px et à 390 px, en clair et en sombre, comparées à une page ; la coque suit la teinte de la base',
      'Ouvrir une ligne ne charge son contenu qu’à la demande, comme aujourd’hui',
    ],
    domaines: ['ui', 'editor'],
  },
  {
    cle: 'R1.3',
    epique: 'R1',
    titre: 'feat(editor): mentions, liens et rétroliens vers une ligne',
    taille: 'L',
    dependances: ['R1.2'],
    contexte:
      'Une mention ne vise qu’une page, et les liens écrits dans le contenu d’une ligne sont attribués à sa base (ADR 0021 §5).',
    aFaire: [
      'Mention `[[` et bloc « page » : attribut `rowId` ; affichage de l’icône et du titre de la ligne, ouverture de la ligne ; `[[` propose les lignes par l’index de recherche',
      'Table `links` : la cible peut être une ligne, et la source garde la ligne qui porte le lien ; changement additif, en transaction, après la sauvegarde automatique',
      'Rétroliens d’une ligne dans l’onglet Infos ; rétroliens d’une page : la ligne qui la cite est nommée',
      '« Copier le lien » d’une ligne ; une ligne supprimée laisse une mention lisible, sans erreur',
    ],
    criteres: [
      'Les liens existants sont conservés et relus (test sur une base réelle d’avant le lot)',
      'Les index restent calculés par le cœur (ADR 0006) ; aucun parcours de toutes les pages',
      'Le moteur de démonstration fait de même',
    ],
    domaines: ['editor', 'core'],
  },
  {
    cle: 'R1.4',
    epique: 'R1',
    titre: 'feat(core): tâches du contenu d’une ligne dans la vue Tâches',
    taille: 'M',
    dependances: [],
    contexte:
      'La vue Tâches reçoit les dates des cellules d’une base, mais pas les cases à cocher écrites dans le contenu d’une ligne (ADR 0021 §5).',
    aFaire: [
      'Extraction par le cœur des cases à cocher du contenu des lignes, à l’écriture, avec la ligne pour source',
      'Vue Tâches : la tâche nomme sa base et sa ligne, et ouvre la fiche à l’endroit de la case',
      'Cocher depuis la vue Tâches met à jour le contenu de la ligne',
    ],
    criteres: [
      'Base de 20 000 lignes : enregistrer une ligne ne relit pas le contenu des autres',
      'Tests du cœur : ajout, coche, suppression de la ligne, suppression de la base',
    ],
    domaines: ['core', 'ui'],
  },
  {
    cle: 'R1.5',
    epique: 'R1',
    titre: 'feat(import): icône et liens des lignes à l’import Notion',
    taille: 'M',
    dependances: ['R1.1', 'R1.3'],
    contexte:
      'L’import par l’API perd l’icône d’une ligne et renvoie vers la base tout lien qui visait une ligne ; l’import par l’export fait d’une ligne qui a un corps un document à part (ADR 0021 §6).',
    aFaire: [
      'API : icône de la ligne gardée (image hébergée par Notion rangée en pièce jointe) ; un lien vers une ligne mène à la ligne',
      'Export ZIP : le corps d’une ligne va dans la ligne, comme par l’API ; icône tirée du titre',
      'Réimport ({{C10.3}}) : les documents créés par un import précédent ne sont ni déplacés ni supprimés',
    ],
    criteres: [
      'Une base Notion importée affiche ses lignes avec icône, couverture et contenu',
      'Tests des deux importeurs à jour ; le moteur de démonstration fait de même',
    ],
    domaines: ['connectors', 'core'],
  },
  {
    cle: 'M2.1',
    epique: 'M2',
    titre: 'feat(settings): taille de la base et compactage à la demande',
    taille: 'M',
    dependances: ['M1.5'],
    contexte:
      'Le fichier de la base ne rend jamais sa place au disque : aucun compactage n’est lancé hors de la purge des données supprimées. Mesuré au lot {{M1.5}} : 44,0 Mo avant comme après le retrait de versions, 18,3 Mo après un compactage.',
    aFaire: [
      'Réglages › Données : taille du fichier de la base (journal d’écriture compris), des versions et du dossier des pièces jointes',
      'Action « Compacter la base » : la taille avant, puis la taille après ; hors du fil de l’interface, avec un état « en cours »',
      'Refusée pendant une synchronisation, un import ou un allègement ; la place libre nécessaire sur le disque est vérifiée avant de commencer',
      'Contrôle d’intégrité de la base après le compactage ; un échec laisse la base comme elle était',
    ],
    criteres: [
      'Après « Alléger les pages » puis le compactage, la taille affichée baisse, et toutes les pages se relisent',
      'Mesure sur le jeu de référence (ADR 0007) dans `docs/PERFORMANCE.md` : durée du compactage',
      'Carte au modèle de ses voisines (`docs/UI.md`) ; le moteur de démonstration simule les tailles',
    ],
    domaines: ['core', 'storage', 'ui'],
  },
  {
    cle: 'M2.2',
    epique: 'M2',
    titre: 'feat(storage): vue des pièces jointes et de leurs citations',
    taille: 'L',
    dependances: ['M1.5'],
    contexte:
      'Rien ne montre les pièces jointes dans leur ensemble : ni leur poids, ni les pages qui les citent, ni celles que plus rien ne cite (une pièce jointe retirée d’une page reste sur le disque, ADR 0020).',
    aFaire: [
      'Citations calculées par le cœur (ADR 0006) : documents, contenu des lignes, cellules de fichiers, couvertures et icônes, carnets, blocs fichier, vidéo et son ; versions et corbeille comptées à part',
      'À décider dans l’issue : index tenu à l’écriture, ou calcul lancé par la vue seulement ; dans les deux cas aucun parcours à l’ouverture d’une page',
      'Vue « Pièces jointes » (Réglages › Données) : liste virtualisée avec aperçu, nom, type, poids, date, nombre de citations ; tri et recherche',
      'Détail d’une pièce jointe : les pages et les lignes qui la citent, avec un lien qui les ouvre',
      'Filtre « orphelines » : citées par aucune page ni aucune ligne ; une pièce jointe citée seulement par une version ou par la corbeille est dite telle, pas orpheline',
      'Lecture seule dans ce lot : rien n’est supprimé ({{M2.3}})',
    ],
    criteres: [
      'Le compte des citations est juste pour chaque sorte de citation (un test par sorte) ; une entrée du journal verrouillé n’est ni lue ni citée',
      '5 000 pages et 2 000 pièces jointes : la vue s’ouvre et défile sans à-coup (mesure dans `docs/PERFORMANCE.md`)',
      'Utilisable au clavier ; captures à 1 280 et 390 px, en clair et en sombre ; le moteur de démonstration fait de même',
    ],
    domaines: ['core', 'storage', 'ui'],
  },
  {
    cle: 'M2.3',
    epique: 'M2',
    titre: 'feat(storage): nettoyer les pièces jointes orphelines',
    taille: 'M',
    dependances: ['M2.2'],
    contexte:
      'L’ADR 0020 dit qu’aucune pièce jointe n’est supprimée : les fichiers que plus rien ne cite s’accumulent, et une image retirée d’une entrée du journal reste en clair sur le disque (`docs/SECURITY.md`).',
    aFaire: [
      'Amendement de l’ADR 0020, à faire accepter avant tout code : ce qui est orphelin, ce qui ne l’est jamais (cité par une version, par la corbeille), délai avant la suppression définitive, synchronisation',
      'Depuis la vue {{M2.2}} : sélection des orphelines, confirmation qui dit leur nombre et la place rendue',
      'Suppression en deux temps : mises de côté d’abord, récupérables pendant un délai, puis retirées pour de bon',
      'Synchronisation : la suppression suit le coffre sans faire revenir le fichier depuis un autre appareil, ni le retirer d’un appareil où une page le cite encore',
    ],
    criteres: [
      'Une pièce jointe citée par une page, une ligne, une version ou la corbeille n’est jamais retirée (un test par cas)',
      'Une suppression se rattrape pendant le délai ; rien ne part sans confirmation',
      'Essai à deux appareils : aucun fichier perdu là où une page le cite',
    ],
    domaines: ['core', 'storage'],
  },
  {
    cle: 'M2.4',
    epique: 'M2',
    titre: 'feat(export): option pour réduire les images d’un export',
    taille: 'S',
    dependances: ['M1.2'],
    contexte:
      'Depuis le lot {{M1.3}}, un export embarque l’image d’origine : la page d’essai est passée de 1,7 à 6,7 Mo en Markdown et en HTML, de 1,3 à 5,0 Mo en Word. Décision de l’auteur du 30 novembre 2026 : l’export garde les images d’origine par défaut, et la réduction est une option ; les données enregistrées ne sont jamais altérées.',
    aFaire: [
      'Option « Réduire les images » dans la fenêtre d’export, désactivée par défaut : 1 800 px de large au plus, JPEG pour une photo, PNG sinon, comme la règle des images ({{M1.3}})',
      'Markdown, HTML, Word, PDF et livre ; GIF et SVG laissés tels quels',
      'Le choix est retenu par format d’export ; la fenêtre dit le poids estimé avec et sans',
    ],
    criteres: [
      'Sans l’option, l’export est identique à celui d’aujourd’hui (test) ; aucune pièce jointe n’est réécrite',
      'Avec l’option, aucune image ne manque ; légende, largeur et texte de remplacement gardés',
      'Textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['editor', 'core'],
  },
  {
    cle: 'M2.5',
    numero: 514,
    epique: 'M2',
    titre: 'feat(sync): déplacer ou copier le coffre, sans en créer un nouveau',
    taille: 'L',
    dependances: ['M2.1'],
    contexte:
      'Demande de l’auteur (30 novembre 2026) : démarrer une synchronisation sur le coffre actuel, sans en créer un nouveau ; cela revient à déplacer le coffre, et autant proposer d’en faire une copie sur une clé USB, un disque externe ou un espace réseau. Aujourd’hui, changer de dossier oblige à déconnecter l’appareil, puis à créer un coffre neuf (nouvelle phrase secrète, tout est republié, chaque autre appareil doit le rejoindre) ou à copier le dossier « Inkoi » à la main et à le rejoindre : l’appareil y entre sous un nouvel identifiant (`device_id` tiré au sort à chaque connexion), son état de synchronisation est effacé (`clear_sync_state`), tout est republié, et son ancien dossier d’appareil reste dans le coffre. Rien ne fait non plus une copie contrôlée du coffre ailleurs.',
    aFaire: [
      'À décider d’abord : faut-il un ADR (le format du coffre ne devrait pas changer, mais le comportement des autres appareils après un déplacement est à fixer) ; la copie sur un support externe est-elle seulement manuelle, ou aussi rappelée',
      'Déplacer le coffre (Réglages › Synchronisation, appareil connecté) : destination choisie dans le dialogue natif (jeton, comme {{F0.4}}), copie, contrôle de la copie (en-tête et texte de contrôle relus avec la clé, nombre et taille des fichiers), puis l’appareil est relié au nouveau dossier avec le même coffre, le même identifiant d’appareil, la même clé et son état de synchronisation : rien n’est republié',
      'L’ancien dossier n’est jamais supprimé d’office : sa suppression est proposée à part, après confirmation, une fois la copie contrôlée',
      'Changer de dossier sans copier : la destination contient déjà ce même coffre (déplacé par l’outil de synchronisation ou copié à la main) ; l’appareil y est relié tel quel. Un autre coffre dans la destination : refus, avec le message qui le dit',
      'Autres appareils : ce qu’ils voient quand le coffre a bougé (dossier absent ou vide), et le même « Changer de dossier » pour les y relier',
      'Copier le coffre vers un dossier au choix (clé USB, disque externe, partage réseau), contrôlée de la même façon, sans changer le dossier de synchronisation ; la carte dit ce que la copie contient et ne contient pas (chiffrée ; ni réglages propres à l’appareil, ni versions non nommées) et renvoie vers « Toutes mes données » pour une archive complète',
      'Reprendre une copie : vérifier que « Rejoindre › Reprendre le coffre » suffit depuis une copie faite ainsi, et le dire dans l’aide',
      'Refusé pendant un passage de synchronisation (verrou des passages, comme le compactage {{M2.1}}) ; place libre de la destination vérifiée avant de copier ; support retiré ou réseau coupé en cours de copie : la copie partielle est retirée, le coffre d’origine et la configuration ne changent pas',
      'Avancement et annulation pour un gros coffre, hors du fil de l’interface ; `docs/ARCHITECTURE.md` et `docs/SYNC-FORMAT.md` si un fichier du coffre change',
    ],
    criteres: [
      'Après un déplacement, le passage suivant ne republie rien ; les autres appareils, une fois reliés au nouveau dossier, ne voient ni appareil en double ni page revenue',
      'Arrêt brutal à chaque étape (essai) : l’appareil reste relié à l’ancien dossier ou au nouveau, jamais à un coffre incomplet ; aucune page, pièce jointe ni version n’est perdue',
      'Une copie faite sur un support externe se reprend sur un autre ordinateur avec la phrase secrète',
      'Aucun chemin de dossier ne vient de l’interface (dialogue natif et jeton) ; la phrase secrète et la clé ne quittent pas le trousseau, rien de plus n’est écrit en clair dans le coffre',
      'Textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['storage', 'ui'],
  },
  {
    cle: 'G1.1',
    numero: 558,
    epique: 'G1',
    titre: 'spike(ink): lire une sauvegarde GoodNotes (format des carnets)',
    taille: 'M',
    dependances: ['C5.2'],
    contexte:
      'Demande de l’auteur (1er décembre 2026) : GoodNotes sait faire une sauvegarde complète en ZIP, alors qu’Inkoi ne reprend que des PDF exportés un à un, où l’encre est aplatie dans le fond. Premier relevé sur sa sauvegarde (16 carnets, 3 129 pages, 2 273 tracés) : le ZIP contient un fichier `.goodnotesmeta` (dossiers, icône, couleur) et un fichier `.goodnotes` par carnet, lui-même un ZIP : `attachments/` (PDF de fond, images), `notes/` (une page par fichier, journal d’éléments en protobuf préfixés par leur longueur), `index.*.pb`, `thumbnail.jpg`. Les éléments sont compressés en LZ4 au format d’Apple (`bv41`) et rangés dans un conteneur typé (`tpl`). Les zones de texte se lisent déjà (cadre, couleurs, texte en RTF) ; les tracés sont reconnus mais pas décodés jusqu’au bout. Le format n’est pas documenté et peut changer d’une version à l’autre.',
    aFaire: [
      'Décoder un tracé en entier : points, pression, épaisseur, couleur, outil (stylo, surligneur, autres styles)',
      'Lire le journal d’une page comme GoodNotes : éléments supprimés, déplacés ou modifiés après coup',
      'Ordre et taille des pages, titre du carnet, papier, dates (`index.events.pb`) ; ce que sont les autres types d’éléments rencontrés (formes, ruban)',
      'Écrire le format dans `docs/formats/goodnotes.md`, avec ce qui n’est pas compris',
      'Un fabricant de fichiers d’essai (carnet minimal écrit par le code des tests), puisque aucun carnet réel ne peut entrer dans le dépôt',
      'Conclure : lecture fiable ou non, sur quelles versions de GoodNotes, et ce que cela change pour {{G1.2}} à {{G1.4}}',
    ],
    criteres: [
      'Trois pages de la sauvegarde de l’auteur, redessinées depuis le décodage, se superposent à leur export PDF par GoodNotes (comparaison faite en local, captures hors du dépôt)',
      'Un fichier tronqué, d’une version inconnue ou d’un autre format rend une erreur, jamais un plantage ni une lecture partielle prise pour complète',
      'Aucun fichier de la sauvegarde de l’auteur dans le dépôt ni dans une session distante',
    ],
  },
  {
    cle: 'G1.2',
    numero: 559,
    epique: 'G1',
    titre: 'feat(import): importer une sauvegarde GoodNotes, dossiers, carnets et fonds de page',
    taille: 'L',
    dependances: ['G1.1', 'C5.6', 'G1.6'],
    contexte:
      'Après {{G1.1}}. Le modèle des carnets suffit pour cette étape : une page porte déjà son fond PDF (`pdf = { ref, page, width, height }`, {{C5.6}}), et un PDF de plusieurs pages peut servir de fond à autant de pages. Les planificateurs de l’auteur sont en paysage, à la taille de leur PDF : {{G1.6}} passe avant cet import (décision du 7 décembre 2026, après l’étude du format), pour qu’ils n’arrivent pas en petit sur un A4 en portrait.',
    aFaire: [
      'Lecteur dans le cœur (`inkoi-core`, sans Tauri, testable seul) : le ZIP et ses carnets lus en flux, sans tout charger en mémoire (un carnet de la sauvegarde de l’auteur pèse 111 Mo)',
      'Dossiers repris avec leur arborescence et leur icône ; un carnet par fichier `.goodnotes`, ses pages dans l’ordre, chaque PDF de fond gardé une seule fois en pièce jointe',
      'Réglages › Imports : choisir le ZIP (dialogue natif et jeton), avancement, annulation, bilan au format des autres imports',
      'Réimporter la même sauvegarde ne crée pas de doublon ; un carnet modifié dans Inkoi depuis n’est pas écrasé',
      'Commande Tauri alignée aux quatre endroits ; moteur de démonstration : le bilan d’un import simulé',
    ],
    criteres: [
      'La sauvegarde de l’auteur s’importe en entier (essai local) : 16 carnets, 4 dossiers, 3 129 pages, sans erreur et sans bloquer l’interface',
      'Rien n’est écrasé : dossier « Importé de GoodNotes — date » ; ce qui n’est pas repris (tracés, textes, images à ce stade) est dit dans le bilan',
      'Import interrompu ou fichier illisible au milieu : ce qui est arrivé est complet, le reste est listé, aucune page à moitié écrite',
      'Textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['core', 'ink'],
  },
  {
    cle: 'G1.3',
    numero: 560,
    epique: 'G1',
    titre: 'feat(import): tracés d’une sauvegarde GoodNotes',
    taille: 'L',
    dependances: ['G1.2'],
    contexte:
      'Le gain de cet import sur l’export PDF : l’encre arrive en tracés modifiables. Un tracé d’Inkoi a un outil (`pen` ou `highlighter`), une couleur, une taille et des points avec leur pression (`InkStroke`).',
    aFaire: [
      'Convertir chaque tracé décodé ({{G1.1}}) en tracé d’Inkoi, dans le repère de la page (le fond PDF et l’encre restent alignés)',
      'Stylo et surligneur ; un style de stylo qu’Inkoi n’a pas devient un stylo, et le bilan le dit',
      'Éléments supprimés dans GoodNotes : non repris',
      'Surligneur et styles de stylo : vérifiés en local sur le carnet d’essai de l’auteur (`docs/formats/goodnotes.md`, § 12) ; sans ce carnet, le bilan de la PR dit ce qui n’a pas pu l’être',
      'Mesurer l’import et l’ouverture d’un carnet de 713 tracés sur 3 pages, puis d’un carnet de 50 000 tracés fabriqué (ADR 0007)',
    ],
    criteres: [
      'Une page reprise se superpose à son export PDF par GoodNotes (essai local sur la sauvegarde de l’auteur)',
      'Les tracés repris se sélectionnent au lasso, se gomment et se recolorent comme des tracés faits dans Inkoi',
      'Aucun tracé perdu en silence : ceux qui ne se convertissent pas sont comptés dans le bilan, par carnet',
    ],
    domaines: ['core', 'ink'],
  },
  {
    cle: 'G1.4',
    numero: 561,
    epique: 'G1',
    titre: 'feat(import): zones de texte et images d’une sauvegarde GoodNotes',
    taille: 'M',
    dependances: ['G1.2', 'C5.5'],
    contexte:
      'La sauvegarde de l’auteur compte quelques zones de texte (texte en RTF, cadre, couleurs) et environ 750 images posées sur les pages, dont 480 en JPEG 2000, que les moteurs de rendu autres que celui d’Apple n’affichent pas.',
    aFaire: [
      'Zones de texte : position, largeur, taille, couleur et texte, en zone de texte d’Inkoi ({{C5.5}}) ; la mise en forme du RTF est perdue à ce stade, le bilan le dit ({{G1.8}})',
      'Images : PNG et JPEG en images de page, par la règle des images des documents (épique M1) ; JPEG 2000 converti à l’import, dans le cœur',
      'Décodeur JPEG 2000 : choisi par un essai en local sur les 480 images de l’auteur, un décodeur en Rust pur d’abord, à défaut une bibliothèque compilée avec l’application (comme whisper.cpp) ; jamais le décodeur du système, absent hors des systèmes d’Apple',
      'Zones de texte : vérifiées en local sur le carnet d’essai de l’auteur (`docs/formats/goodnotes.md`, § 12)',
      'Une image qui ne se convertit pas est listée, la page arrive sans elle',
    ],
    criteres: [
      'Les zones de texte et les images reprises sont à leur place sur la page (essai local, comparaison à l’export PDF)',
      'Aucune image en JPEG 2000 enregistrée telle quelle : une page reprise s’affiche de la même façon sous Windows, macOS et Linux',
      'Rien de perdu en silence : textes et images non repris comptés dans le bilan',
    ],
    domaines: ['core', 'ink'],
  },
  {
    cle: 'G1.5',
    numero: 562,
    epique: 'G1',
    titre: 'feat(ink): liens d’un PDF cliquables dans un carnet',
    taille: 'M',
    dependances: ['C5.6'],
    contexte:
      'Les planificateurs de l’auteur sont des PDF dont les onglets et le calendrier sont des liens internes : 30 000 à 105 000 par planificateur. Inkoi dessine le PDF en fond de page sans ses liens ; un planificateur repris n’y est pas utilisable.',
    aFaire: [
      'Liens internes d’un PDF de fond : un appui mène à la page du carnet qui porte la page visée ; liens externes ouverts par le navigateur du système, après la confirmation habituelle',
      'Lus à la demande, pour les pages à l’écran seulement, hors du fil de l’interface',
      'L’outil en cours décide : un tracé au stylet ne suit pas un lien ; un mode ou un geste clair pour naviguer, utilisable au clavier',
      'Retour à la page d’où l’on vient',
    ],
    criteres: [
      'Dans un planificateur repris, les onglets et le calendrier mènent à la bonne page',
      'Écrire au stylet sur une zone de lien n’ouvre rien par mégarde',
      'Aucun ralentissement mesurable du défilement d’un carnet dont le PDF a 100 000 liens',
      'Textes dans les trois langues ; utilisable au clavier',
    ],
    domaines: ['ink', 'ui'],
  },
  {
    cle: 'G1.6',
    numero: 563,
    epique: 'G1',
    titre: 'feat(ink): pages de carnet à la taille et à l’orientation de leur PDF',
    taille: 'M',
    dependances: ['C5.6'],
    contexte:
      'Une page de carnet est toujours un A4 en portrait (1000 × 1414 unités) ; la page d’un PDF y est contenue, en haut quand elle est en paysage. Les planificateurs de l’auteur sont en paysage : ils arrivent en petit, avec une demi-page vide dessous.',
    aFaire: [
      'À décider d’abord, par une décision d’architecture : la taille de page devient une propriété de la page (format du carnet, migration, synchronisation, exports, versions d’avant en lecture seule)',
      'Une page créée depuis un PDF prend sa taille et son orientation ; les pages vierges gardent celles du carnet',
      'Défilement, miniatures, zoom, lasso, export PDF et impression avec des pages de tailles différentes',
    ],
    criteres: [
      'Un PDF en paysage remplit sa page ; un carnet déjà annoté ne change pas d’allure ni d’alignement entre l’encre et le fond',
      'Migration en transaction, précédée d’une sauvegarde, testée sur une base v0.1 réelle ; une version d’avant ouvre ces carnets en lecture seule',
      'Export PDF : chaque page à sa taille',
    ],
    domaines: ['ink', 'core'],
  },
  {
    cle: 'G1.7',
    numero: 564,
    epique: 'G1',
    titre: 'perf(ink): carnets de 2 000 pages',
    taille: 'L',
    dependances: ['C5.2', 'C5.6'],
    contexte:
      'La cible de l’ADR 0007 est un carnet de 200 pages ouvert en moins de 400 ms. Les planificateurs de l’auteur comptent 522, 652 et 1 871 pages, sur un seul PDF de 6 à 122 Mo.',
    aFaire: [
      'Amender l’ADR 0007 : cible pour un carnet de 2 000 pages sur un PDF de 120 Mo, et le jeu de données de référence qui va avec',
      'Mesurer d’abord : ouverture, défilement, bande des miniatures, mémoire de pdf.js, enregistrement, synchronisation du carnet et de son PDF',
      'Corriger ce que la mesure montre, sans parcours de toutes les pages pour une opération courante',
    ],
    criteres: [
      'Carnet de 2 000 pages ouvert dans la cible retenue, miniatures à la demande, défilement sans saccade (mesures avant et après dans `docs/PERFORMANCE.md`)',
      'La cible des 200 pages n’est pas dégradée',
      'Mémoire bornée : le PDF n’est jamais décodé en entier',
    ],
    domaines: ['ink', 'core'],
  },
  {
    cle: 'G1.8',
    numero: 565,
    epique: 'G1',
    titre: 'feat(ink): zones de texte enrichies dans les carnets',
    taille: 'M',
    dependances: ['C5.5'],
    contexte:
      'Une zone de texte d’un carnet n’a qu’un texte simple, une taille et une couleur. Celles de GoodNotes ont du gras, des polices, une couleur de fond et une bordure, perdus à l’import ({{G1.4}}).',
    aFaire: [
      'Gras, italique, souligné et couleur par passage ; couleur de fond, bordure et marge de la zone',
      'Le format des zones de texte évolue sans casser les carnets existants ni les versions d’avant',
      'L’import GoodNotes reprend alors la mise en forme du RTF',
    ],
    criteres: [
      'Une zone de texte reprise de GoodNotes garde son gras, sa couleur de fond et sa bordure',
      'Les zones de texte existantes ne changent pas ; export PDF et SVG fidèles',
      'Couleurs enregistrées déclarées dans `contentColors.ts` ; utilisable au clavier',
    ],
    domaines: ['ink', 'editor'],
  },
  {
    cle: 'G1.9',
    numero: 566,
    epique: 'G1',
    titre: 'feat(ink): plan du carnet et signets de pages',
    taille: 'M',
    dependances: ['C5.2'],
    contexte:
      'Un long carnet se parcourt par son plan et ses pages marquées. Inkoi n’a que la bande des miniatures ; le plan d’un PDF (ses signets) n’est pas repris.',
    aFaire: [
      'Marquer une page d’un signet, avec un nom ; liste des signets dans l’onglet Infos du panneau de droite',
      'Plan d’un PDF de fond repris en lecture seule, à côté des signets',
      'Aller à une page par son numéro',
    ],
    criteres: [
      'Un signet survit au réordonnancement et à la suppression d’autres pages',
      'Le plan d’un PDF de 2 000 pages s’affiche sans bloquer l’interface',
      'Textes dans les trois langues ; utilisable au clavier ; pas de barre de plus au-dessus de la page',
    ],
    domaines: ['ink', 'ui'],
  },
  {
    cle: 'W1.0',
    numero: 618,
    epique: 'W1',
    titre: 'spike(whiteboard): prototype mesuré du canevas du tableau blanc',
    taille: 'M',
    dependances: [],
    contexte:
      'ADR 0023 § 2, acceptée le 7 décembre 2026 : le tableau blanc devient un type de page à part, sur un canevas maison, à confirmer par un prototype avant tout autre lot. Le prototype ne touche ni le cœur ni l’encre des carnets et n’enregistre rien : il peut passer avant ou en parallèle des lots de l’épique G1.',
    aFaire: [
      'Canevas maison minimal dans le moteur de démonstration seulement : déplacement, zoom, encre peinte par tuiles de canevas, post-its montés seulement à l’écran',
      'Tableau de référence de l’ADR 0023 § 6 fabriqué par le code : 2 000 objets (1 000 post-its, 400 formes, 300 textes, 100 images, 50 cadres, 150 connecteurs) et 20 000 tracés, sur environ 300 régions',
      'Le même tableau chargé dans le mode tableau actuel des diagrammes (React Flow), pour comparer',
      'Mesures sur les deux : latence du trait (`inkLatency.ts`), images par seconde et tâches longues au déplacement et au zoom, temps d’ouverture, mémoire de la WebView, poids du lot',
      'Écrire les chiffres dans l’ADR 0023 § 2 (amendement) et dans `docs/PERFORMANCE.md`, qui n’a aucun chiffre pour le mode tableau',
    ],
    criteres: [
      'La règle de choix de l’ADR est appliquée et écrite : canevas maison s’il tient les cibles du § 6 ; sinon React Flow avec l’encre en tuiles s’il les tient ; sinon l’ADR est amendée avant le lot suivant',
      'Mesures prises dans WebKit et dans Chromium, méthode notée pour être rejouée',
      'Rien n’est enregistré, aucun type de page n’est ajouté, le cœur n’est pas modifié ; le prototype ne s’ouvre que dans le moteur de démonstration',
    ],
    domaines: ['diagrams', 'ink'],
  },
  {
    cle: 'W1.1',
    numero: 619,
    epique: 'W1',
    titre: 'feat(core): tableau blanc, type de page, rangement par régions et synchronisation',
    taille: 'L',
    dependances: ['W1.0', 'G1.6'],
    contexte:
      'ADR 0023 § 1, 3 et 4. Tout le cœur du tableau blanc, sans rien à l’écran. Après {{W1.0}}, dont le résultat peut amender l’ADR. Le journal du coffre passe au format 4 pour les états d’un tableau : il ne s’écrit qu’après le format 3 des carnets, donc ce lot suit le lot 1 (« Garde-fou ») de l’ADR 0022 ({{G1.6}}) ; les autres lots de l’ADR 0022 ne le bloquent pas.',
    aFaire: [
      '`PageKind::Whiteboard` (`whiteboard`), `WhiteboardContent` au schéma 1 (validation, lecture typée, objets et champs inconnus gardés), format écrit dans `docs/formats/whiteboard.md`',
      'Table `whiteboard_regions` (régions de 2 048 unités) et sa migration d’ajout seul ; cadres et connecteurs dans l’enveloppe ; règle de rangement et bornes calculées par le cœur ; bornes du plan à ±1 000 000 unités',
      'Commandes `whiteboards_regions` et `whiteboards_write`, alignées aux quatre endroits ; types générés ; moteur de démonstration avec un tableau d’exemple',
      'Assemblage par `get_page`, corbeille et restauration des régions (`trash.rs`), archive, versions (un morceau par région), recherche (textes, pas l’encre), citations des pièces jointes',
      'Synchronisation : un état Yjs par région (`<tableau>@<rx>,<ry>`) et un pour l’enveloppe, carte de champs par objet, `Y.Text` par objet à texte, journal du coffre au format 4',
      'Tableau de référence dans le générateur de performances et mesures : enregistrement d’un tracé, amorce des états, passage de synchronisation sans changement',
    ],
    criteres: [
      'Migration en transaction, précédée d’une sauvegarde, essayée sur une base v0.1 réelle, qui reste inchangée',
      'Corbeille puis restauration d’un tableau : contenu identique ; archive aller et retour : contenu identique',
      'Une version d’avant devant un tableau (essai sur le code d’avant) : page de type inconnu gardée telle quelle, journal au format 4 non lu, rien de réécrit',
      'Enregistrement d’un tracé ou d’un objet sous 50 ms hors du fil de l’interface, une seule région relue ; aucune commande synchrone ; aucun parcours de toutes les pages',
      'Un nouveau code d’erreur (écriture hors des bornes du plan) traduit dans les trois langues',
    ],
    domaines: ['core', 'storage'],
  },
  {
    cle: 'W1.2',
    numero: 620,
    epique: 'W1',
    titre: 'feat(whiteboard): canevas infini, déplacement, zoom et encre',
    taille: 'L',
    dependances: ['W1.1'],
    contexte:
      'ADR 0023 § 6 et 7, et l’amendement de son § 2 après le prototype {{W1.0}} : canevas maison gardé, zoom minimum à 2 %, mémoire des tuiles bornée. La vue du tableau blanc, avec l’encre seule : le tracé, la gomme, le lasso, les formes reconnues et la mesure de latence viennent des carnets (`features/ink`). Décision de l’auteur du 17 décembre 2026 (« Oui, tableau d’abord », amendement de la décision 10 de l’ADR 0023) : ce lot et les suivants ({{W1.3}} à {{W1.8}}) passent avant la suite de la reprise GoodNotes ({{G1.2}} à {{G1.4}}) ; la dépendance à {{G1.4}} est levée. Le code de l’encre servant trois écrans, toute évolution s’y vérifie sur les trois.',
    aFaire: [
      'Vue chargée par `React.lazy`, page large, en-tête de la page gardé ; entrée « Tableau blanc » dans « Nouveau », palette de commandes, dossiers, bibliothèque, aide et README',
      'Déplacement (molette, deux doigts, espace + glisser, outil Main) et zoom de 2 % à 800 % sous le pointeur ; stylet seulement et rejet de la paume comme dans les carnets',
      'Encre par tuiles de canevas, seul le tracé en cours redessiné ; régions lues à l’écran et dans leur couronne ; de loin, une région dessinée depuis une image réduite',
      'Mémoire des tuiles bornée selon la plateforme et la densité de l’écran (le prototype atteint 96 Mo à densité 2) ; coût d’un retour sur une zone oubliée mesuré',
      'Palette d’outils compacte posée sur le canevas (sélection, main, stylo, surligneur, gomme, lasso) ; zoom, « tout afficher » et mini-carte en bas à droite ; fond du tableau (aucun, points, quadrillage, lignes) dans l’onglet Style',
      'Clavier : flèches, `+`, `-`, `0`, Maj + 1, Maj + 2, raccourcis déclarés dans `src/lib/shortcuts` ; état vide avec une phrase et une action',
    ],
    criteres: [
      'Sur le tableau de référence : ouverture sous 400 ms, 60 images par seconde et aucune tâche de plus de 50 ms au déplacement et au zoom, latence du trait sous 16 ms au 95ᵉ centile, « tout afficher » sous 200 ms',
      'Latence et 60 images par seconde jugées dans l’application, au stylet ou au pavé, dans WKWebView et WebView2, et sur un poste modeste avec GPU, avant de déclarer les cibles tenues (amendement, point 5)',
      'Les deux remèdes du rendu sur un poste lent (objets dessinés dans les tuiles pendant un geste de zoom, tuiles posées comme des calques du compositeur) restent des options, décision de l’auteur du 7 décembre 2026 : pris seulement si ces mesures les demandent',
      'Pas de barre de plus au-dessus de la page ; la coque suit la teinte de la page ; « réduire les animations » respecté',
      'Captures à 1 280 px et à 390 px, en clair et en sombre, autour d’une page qui teinte la coque ; textes dans les trois langues',
      'Utilisable au clavier, zones de toucher de 44 px, aucune couleur en dur',
    ],
    domaines: ['diagrams', 'ink', 'ui'],
  },
  {
    cle: 'W1.3',
    numero: 621,
    epique: 'W1',
    titre: 'feat(whiteboard): post-its, texte, formes, cadres et images',
    taille: 'L',
    dependances: ['W1.2'],
    contexte:
      'ADR 0023 § 3, 7 et 8. Les objets du tableau blanc, après l’encre ({{W1.2}}). Les images vont en pièces jointes (ADR 0020), jamais dans le contenu.',
    aFaire: [
      'Post-its, textes, formes de base et cadres : création, déplacement, redimensionnement, rotation, empilement (clé `z`), teintes du thème, gras, taille du texte',
      'Images en pièces jointes ; collage depuis le presse-papiers (image → image, texte → post-it ou texte, objets copiés d’un tableau → objets) ; glisser-déposer de fichiers venus d’ailleurs',
      'Barre flottante près de la sélection (teinte, contour, remplissage, police, gras, aligner, devant ou derrière, supprimer), affichée seulement pendant une sélection',
      'Onglets du panneau de droite : Insérer (post-its, formes, images), Infos (plan des cadres, nombre d’objets) ; un clic sur un cadre y amène la vue',
      'Clavier : Tab et Maj + Tab d’un objet à l’autre dans l’ordre de lecture (cadres d’abord), flèches pour déplacer l’objet choisi',
    ],
    criteres: [
      'Les objets ne sont montés qu’à l’écran : les cibles du lot {{W1.2}} tiennent toujours sur le tableau de référence',
      'Le focus ne retombe jamais sur `<body>` (après une création, il est dans le texte à remplir) ; Échap ferme ce qui est ouvert',
      'Couleurs par les teintes du thème, contraste élevé respecté ; un glisser parti de la fenêtre n’importe jamais un fichier',
      'Captures à 1 280 px et à 390 px, en clair et en sombre ; textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['diagrams', 'ui'],
  },
  {
    cle: 'W1.4',
    numero: 622,
    epique: 'W1',
    titre: 'feat(whiteboard): connecteurs et bibliothèque de formes',
    taille: 'M',
    dependances: ['W1.3'],
    contexte:
      'ADR 0023 § 3 et 8. Relier les objets du tableau blanc et y poser les formes de la bibliothèque des diagrammes.',
    aFaire: [
      'Connecteurs entre objets : tracé droit, à angles droits ou courbe (comme `edgePath` des diagrammes), flèche, pointillés, teinte, étiquette',
      'Connecteur dont un bout disparaît : gardé, dessiné en pointillés jusqu’au dernier point connu, sélectionnable et supprimable ; rien ne le supprime d’office',
      'Bibliothèque de formes des diagrammes dans l’onglet Insérer du panneau de droite, posées par clic ou par glisser',
      'Outil connecteur dans la palette ; création et suivi d’un connecteur au clavier',
    ],
    criteres: [
      'Un connecteur suit ses objets quand ils bougent, y compris d’une région à l’autre',
      'Un objet supprimé sur un autre appareil ne fait perdre aucun connecteur',
      'Textes dans les trois langues ; utilisable au clavier ; captures aux deux largeurs, en clair et en sombre',
    ],
    domaines: ['diagrams', 'ui'],
  },
  {
    cle: 'W1.5',
    numero: 623,
    epique: 'W1',
    titre: 'feat(whiteboard): exports PNG, SVG et PDF',
    taille: 'M',
    dependances: ['W1.3'],
    contexte:
      'ADR 0023 § 8. Une seule chaîne de rendu sert l’écran et les exports : tableau entier, cadre ou sélection ; en PDF, une page par cadre.',
    aFaire: [
      'Formats PNG, SVG et PDF déclarés dans `src/features/export/index.ts` pour le type Tableau blanc',
      'Choix de ce qui s’exporte : tableau entier, un cadre, la sélection ; PDF avec une page par cadre',
      'Taille maximale d’une image d’export mesurée dans les trois WebView ; au-delà, l’export réduit l’échelle et le dit',
    ],
    criteres: [
      'Export PNG du tableau de référence entier en moins de 5 s, hors du fil de l’interface',
      'L’export est fidèle à l’écran (encre, objets, connecteurs, fond) ; les couleurs imprimées sont déclarées dans `contentColors.ts`',
      'Textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['diagrams'],
  },
  {
    cle: 'W1.6',
    numero: 624,
    epique: 'W1',
    titre: 'feat(whiteboard): convertir un diagramme en mode tableau en tableau blanc',
    taille: 'M',
    dependances: ['W1.4'],
    contexte:
      'ADR 0023 § 5, qui révise l’ADR 0008. Une page Diagramme en mode `board`, ou un bloc diagramme en mode `board`, reste lisible et modifiable comme aujourd’hui ; seule sa création est retirée, et une conversion à la demande crée une copie.',
    aFaire: [
      '« Convertir en tableau blanc » dans le menu d’une page Diagramme en mode `board` : crée une nouvelle page à côté, sans toucher l’original, avec un compte rendu de ce qui a été converti',
      'Fonction pure et testée de `DiagramContent` vers `WhiteboardContent` : notes, conteneurs, textes, formes, styles, connecteurs et tracés, aux mêmes coordonnées ; une entrée illisible devient un objet inconnu gardé',
      'Retirer la création du mode `board` : bouton « Commencer un tableau blanc » d’un diagramme vide (page et bloc), dossier de démonstration (`templates/seed.ts`) qui crée une page Tableau blanc',
      '`docs/formats/diagram.md` dit que le mode `board` n’est plus créé et renvoie vers `docs/formats/whiteboard.md`',
    ],
    criteres: [
      'Aucune régression : un diagramme en mode `board` existant s’ouvre et se modifie exactement comme avant, dans la page comme dans le bloc',
      'La conversion ne perd rien : tout ce qui n’a pas d’équivalent est gardé en objet inconnu et listé dans le compte rendu',
      'Textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['diagrams'],
  },
  {
    cle: 'W1.7',
    numero: 625,
    epique: 'W1',
    titre: 'feat(editor): bloc tableau blanc dans un document',
    taille: 'M',
    dependances: ['W1.5'],
    contexte:
      'ADR 0023 § 8. Un tableau blanc s’insère dans un document par référence à sa page, avec l’aperçu d’un cadre : pas une copie, un tableau est trop grand pour cela.',
    aFaire: [
      'Bloc « Tableau blanc » dans le menu d’insertion et l’onglet Insérer : choisir un tableau existant ou en créer un, puis le cadre à montrer',
      'Aperçu rendu par la chaîne des exports ({{W1.5}}), mis à jour quand le tableau change ; un clic ouvre le tableau, sur ce cadre',
      'Tableau ou cadre supprimé : le bloc le dit et reste, rien n’est remplacé',
    ],
    criteres: [
      'Le bloc ne copie pas le contenu du tableau ; la page citée apparaît dans les liens et les rétroliens',
      'Un document de 2 000 blocs avec plusieurs aperçus garde ses cibles (ADR 0007) : aperçus rendus à l’écran seulement',
      'Export du document : l’aperçu y figure ; textes dans les trois langues ; utilisable au clavier',
    ],
    domaines: ['editor', 'diagrams'],
  },
  {
    cle: 'W1.8',
    numero: 626,
    epique: 'W1',
    titre: 'feat(whiteboard): modèles de tableau blanc',
    taille: 'S',
    dependances: ['W1.3'],
    contexte:
      'ADR 0023 § 8. Des tableaux prêts à remplir, dans le catalogue existant (`features/templates`).',
    aFaire: [
      'Modèles : rétrospective (celle du dossier de démonstration, en tête), SWOT, carte d’empathie, semaine',
      'Entrées dans le catalogue des modèles et dans l’onglet Insérer d’un tableau (un modèle se pose comme un groupe d’objets)',
    ],
    criteres: [
      'Chaque modèle est fait de cadres, de post-its et de textes ordinaires, modifiables comme les autres',
      'Noms et textes des modèles dans les trois langues ; teintes du thème seulement',
    ],
    domaines: ['diagrams'],
  },
  {
    cle: 'W1.9',
    numero: 653,
    epique: 'W1',
    titre: 'feat(core): tableau blanc tenu en Yjs dès sa création',
    taille: 'M',
    dependances: ['W1.1', 'W1.2'],
    priorite: 'high',
    domaines: ['core', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{W1}} · **Phase :** 5 · **Taille :** M · **Priorité :** haute
**Dépend de :** {{W1.1}} · **Précède :** {{W1.2}}

## Contexte

ADR 0023 § 4, amendements du 8 décembre 2026, « Ce que la règle ne couvre pas », **copie figée lue seule** : un appareil à jour qui rejoint et ne trouve dans le coffre que la version de l'appareil d'avant (ni celle de l'appareil à jour, ni aucun journal du tableau) la prend pour un tableau ordinaire et amorce ses états depuis elle. Si le tableau a été renommé après avoir été dessiné, ces états sont rivaux de ceux des autres appareils. L'ADR laisse ce point « à un lot à part, avant W1.2 ».

La cause : un tableau n'est amorcé qu'une fois synchronisé et à jour partout (\`unseeded_synced_drawings\`, même règle que les carnets et les diagrammes). Sa première version dans le coffre est donc publiée sans \`yjs\` par un appareil à jour, et une version sans \`yjs\` ne dit pas, seule, d'où elle vient.

Aucune version publiée ne crée encore de tableau blanc (la vue arrive avec {{W1.2}}) : c'est ce qui rend le changement peu coûteux maintenant. Après {{W1.2}}, des tableaux non amorcés existeraient et les deux règles devraient coexister.

## Décision prise

Décision de l'auteur du 9 décembre 2026, d'après l'évaluation écrite dans la PR #643 (« Question 12 ») : **un tableau blanc est tenu en Yjs dès sa création**, avant toute écriture et toute publication, synchronisation configurée ou non. L'ADR 0023 § 4 est amendée en ce sens dans ce lot.

Coûts connus et acceptés (mesures de la PR #643, tableau de référence, conteneur de mesure) : des états tenus même sans synchronisation (environ le poids du JSON en plus : 20,5 Mo pour 19,2 Mo) ; Yjs à chaque écriture même sans synchronisation (un tracé : 5,2 à 9,5 ms au lieu de 4,2 à 5,9 ; une écriture d'objet passe par l'état de l'enveloppe, 15,6 à 29,8 ms) ; une règle propre à ce type, là où carnets, diagrammes et documents s'amorcent tard.

## À faire

- [ ] Amorcer les états d'un tableau (enveloppe, et région à son premier tracé) à sa création, par tous les chemins qui créent un tableau
- [ ] Une version de page sans \`yjs\` d'un tableau est toujours la copie figée d'un appareil d'avant : elle n'apporte que ses métadonnées (amendement 1), sans lire les autres versions ; un appareil qui rejoint et ne lit qu'elle attend les journaux, en lecture seule, et n'amorce rien
- [ ] Retirer l'amorce tardive par la synchronisation pour ce type
- [ ] Dire ce que devient un tableau non amorcé trouvé dans une base (créé par une version de développement, reçu par une archive ou la corbeille)
- [ ] Sortie pour une attente sans fin (coffre refait, journaux perdus) : la copie modifiable de {{B3.9}} accepte un tableau blanc qui attend, copié par ses régions (\`whiteboards_write\`), pas par \`update_page\` ; l'avis et son bouton viennent avec la vue ({{W1.2}})
- [ ] ADR 0023 § 4 amendée, datée ; \`docs/SYNC-FORMAT.md\`, \`docs/formats/whiteboard.md\` et \`docs/ARCHITECTURE.md\` à jour

## Critères d'acceptation

- [ ] Essais à vrais passages (\`crates/inkoi-sync/tests/\`) : un appareil qui rejoint et ne lit que la copie figée d'un appareil d'avant, d'un tableau renommé après avoir été dessiné, n'amorce aucun état ; les journaux arrivent ensuite et les trois appareils ont le même tableau
- [ ] Les cas déjà tenus par l'amendement 1 (aller-retour qui s'arrête, renommage par l'appareil d'avant, dessin entre deux passages) le restent
- [ ] Un tableau qui attend se copie avec tout ce qui est présent ici ; l'original continue d'attendre et se met à jour à l'arrivée de son journal, sans rien doubler
- [ ] Ce qui n'est pas réglé est redit : renommage des deux côtés à la fois, appareil d'avant qui republie sa copie figée
- [ ] Mesures avant et après (\`perf --run\`) : création d'un tableau, enregistrement d'un tracé, écriture d'un objet, poids de la base sans synchronisation
- [ ] Aucune migration de données ; base v0.1 inchangée
- [ ] Critères communs (\`CLAUDE.md\`) : moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

[adr/0023](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/0023-tableau-blanc-infini.md) · PR #643 (« Question 12 ») · {{B3.9}} · [SYNC-FORMAT.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/SYNC-FORMAT.md)`,
  },
  {
    cle: 'W1.10',
    numero: 656,
    epique: 'W1',
    titre: "feat(core): l'archive emporte les états Yjs des tableaux blancs",
    taille: 'M',
    dependances: ['W1.2'],
    priorite: 'high',
    domaines: ['core', 'storage'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{W1}} · **Phase :** 5 · **Taille :** M · **Priorité :** haute
**Dépend de :** #653 · **Précède :** {{W1.2}}

## Contexte

Depuis #653 (PR #654), un tableau blanc est tenu en Yjs dès sa création, et un tableau **sans état d'enveloppe** n'a pas été créé ici : il se lit, ne s'écrit pas, et n'est jamais amorcé (ADR 0023 § 4, amendement du 9 décembre 2026).

L'archive « toutes mes données » (\`crates/inkoi-core/src/archive.rs\`) n'emporte pas les états Yjs : \`pages.json\` porte le contenu des pages, rien d'autre. Un tableau restauré d'une archive arrive donc sans état. Constaté à la relecture de la PR #654, par une sonde : un tableau créé ici, exporté, supprimé définitivement puis restauré de l'archive revient **en lecture seule**, même sans synchronisation ; l'on n'en sort que par une copie modifiable. Si l'appareil synchronise, sa page part marquée \`yjs\` et les autres appareils attendent à leur tour des journaux que personne n'a.

Pour un carnet, un diagramme ou un document, l'amorce tardive règle ce cas ; c'est elle que #653 retire pour le tableau. Aucune version publiée ne crée encore de tableau (la vue arrive avec {{W1.2}}) : aucun utilisateur n'a de tableau dans une archive aujourd'hui, ce qui rend le changement de format peu coûteux maintenant.

## Décision prise

Décision de l'auteur du 9 décembre 2026, d'après le point « À décider » n° 1 de la PR #654 (réponse **a**) : **l'archive emporte les états Yjs des tableaux blancs, et l'import les repose.** Le tableau importé est tenu, avec les mêmes états que l'appareil d'origine : il s'écrit aussitôt, et il n'a pas d'état rival si l'archive vient d'un appareil qui synchronise encore.

Écartées : faire de chaque tableau importé un tableau créé ici (états rivaux dès que l'archive vient d'un appareil qui synchronise, si l'identifiant est gardé) ; garder « il attend » pour toute restauration (une sauvegarde restaurée rendrait tous ses tableaux en lecture seule).

## À faire

- [ ] Export : les états d'un tableau (enveloppe et régions), fusionnés avec leurs mises à jour en attente, entrent dans l'archive ; rien pour les autres types de page
- [ ] Import : les états sont reposés avec la page, dans la même transaction ; le tableau importé n'attend pas et s'écrit
- [ ] Une page déjà présente (même identifiant) reste laissée telle quelle, états compris : la règle de l'archive ne change pas
- [ ] Archive d'avant ce lot, ou sortie du moteur de démonstration ou de l'ancienne version web (\`src/lib/archive.ts\`), sans états : elle s'importe toujours ; son tableau attend, comme aujourd'hui (copie modifiable de {{B3.9}})
- [ ] Dire ce que devient le format : numéro de version de l'archive, fichier ajouté, et ce que fait une version d'avant qui lit une archive d'après
- [ ] Dire ce qui se passe quand l'archive est plus ancienne que ce que les autres appareils ont déjà reçu (états d'un même document Yjs, à un moment antérieur), et quand le contenu de \`pages.json\` et l'état ne disent pas la même chose (lequel fait foi)
- [ ] Moteur de démonstration et \`src/lib/archive.ts\` alignés sur ce que l'application exporte et importe
- [ ] \`docs/ARCHITECTURE.md\`, \`docs/formats/whiteboard.md\` et l'ADR 0023 § 4 à jour, datés

## Critères d'acceptation

- [ ] Un tableau créé ici, exporté, supprimé définitivement puis restauré de l'archive, sans synchronisation : il n'attend pas, s'écrit, et a le même contenu
- [ ] Essai à vrais passages (\`crates/inkoi-sync/tests/\`) : deux appareils synchronisés ; l'un restaure une archive du tableau sur une base neuve et rejoint le coffre ; aucun état rival, les deux appareils ont le même tableau après les passages, rien n'est doublé
- [ ] Une archive sans états s'importe sans erreur ; son tableau attend et se copie
- [ ] Une archive importée par-dessus un tableau présent ne change ni son contenu ni ses états
- [ ] Le poids de l'archive est mesuré avant et après sur le tableau de référence (\`perf --generate\`)
- [ ] Aucune migration de données ; base v0.1 inchangée ; une archive d'une version publiée s'importe comme avant
- [ ] Critères communs (\`CLAUDE.md\`) : moteur démo à jour ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

[adr/0023](https://github.com/MrBiggleux/inkoi/blob/main/docs/adr/0023-tableau-blanc-infini.md) · #653 · PR #654 (« À décider », n° 1) · {{B3.9}} · #647 · [formats/whiteboard.md](https://github.com/MrBiggleux/inkoi/blob/main/docs/formats/whiteboard.md)`,
  },
  {
    cle: 'W1.11',
    numero: 701,
    epique: 'W1',
    titre:
      'feat(whiteboard): décorations sur un tableau blanc (autocollants, washi tapes, tampons, images)',
    taille: 'M',
    dependances: ['W1.3'],
    contexte:
      'Demande de l’auteur du 28 décembre 2026. Les décorations (#91 : autocollants, washi tapes, tampons et « Mes images », `features/decor`) se posent sur un document et sur une page de carnet, pas sur un tableau blanc : le tableau n’a que ses formes ({{W1.4}}) et ses images ({{W1.3}}). Décision de l’auteur du 28 décembre 2026 : ce lot passe avant la version 0.2.0-beta.20.',
    aFaire: [
      'La fenêtre des décorations s’ouvre depuis la palette d’un tableau blanc ; la décoration choisie se pose au centre de la vue, sélectionnée',
      'Une décoration est un objet du tableau comme les autres : déplacement, taille, rotation, ordre d’empilement, copie, collage, suppression, lasso, et sa teinte dans la barre de la sélection',
      'Format : dire comment elle se range (nouveau genre d’objet ou image qui cite un motif), dans `docs/formats/whiteboard.md` ; une version d’avant la garde telle quelle, comme tout objet inconnu',
      '« Mes images » : la pièce jointe suit le tableau (synchronisation, archive, corbeille) comme une image de {{W1.3}}',
      'Exports PNG, SVG et PDF, impression et aperçu du bloc ({{W1.5}}, {{W1.7}}) : la décoration y figure',
    ],
    criteres: [
      'Motifs intégrés teintés par les jetons du thème, contraste élevé respecté ; aucune couleur en dur',
      'Tableau de référence de l’ADR 0023 § 6 avec 200 décorations : cibles mesurées avant et après',
      'Utilisable au clavier ; zones de toucher de 44 px ; textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['diagrams'],
  },
  {
    cle: 'W1.12',
    numero: 702,
    epique: 'W1',
    titre: 'feat(ink): reconnaître triangles et losanges, et redresser un tracé déjà posé',
    taille: 'M',
    dependances: ['W1.2'],
    contexte:
      'Demande de l’auteur du 28 décembre 2026. Un tracé tenu immobile une demi-seconde devient une forme nette (`features/ink/shapes.ts`, partagé par les carnets, le bloc Dessin, le diagramme en mode tableau et le tableau blanc), mais seulement une ligne, une flèche, un rectangle, un cercle ou une ellipse ; un triangle reste un gribouillis, et rien ne redresse un tracé une fois le stylet levé. Sans rapport avec la reconnaissance d’écriture (#11). Décision de l’auteur du 28 décembre 2026 : ce lot passe avant la version 0.2.0-beta.20.',
    aFaire: [
      'Reconnaître le triangle et le losange, sans faire baisser la reconnaissance des cinq formes déjà tenues (un rectangle penché n’est pas un losange, un triangle arrondi n’est pas une ellipse)',
      'Tableau blanc : « Redresser » dans la barre de la sélection, pour un ou plusieurs tracés déjà posés ; un tracé qui ne ressemble à rien reste tel quel, et le geste s’annule d’un seul Annuler',
      'Dire, mesures à l’appui, si le redressement après coup vaut aussi pour les carnets et le bloc Dessin (lasso) ou reste au tableau blanc dans ce lot',
      'Le geste « tenir immobile » rendu trouvable sans phrase d’aide permanente (docs/UI.md § 3) : infobulle de l’outil ou aide',
    ],
    criteres: [
      'Essais sur des tracés fabriqués, bruités, à plusieurs tailles et orientations : chaque forme reconnue, et un jeu de tracés libres (lettres, boucles, hachures) qui ne doit rien reconnaître',
      'La forme reste un tracé d’encre (gomme, lasso, couleur), pas un objet : rien ne change au format',
      'Latence du trait de l’ADR 0023 § 6 inchangée : la reconnaissance ne tourne qu’à la tenue immobile ou à la demande',
      'Textes dans les trois langues ; utilisable au clavier',
    ],
    domaines: ['ink', 'diagrams'],
  },
  {
    cle: 'W1.13',
    numero: 703,
    epique: 'W1',
    titre: 'feat(whiteboard): texte riche dans un post-it',
    taille: 'L',
    dependances: ['W1.3', 'W1.5'],
    contexte:
      'Demande de l’auteur du 28 décembre 2026 : « des options de texte avancées, comme on peut les avoir sur les cartes d’un tableau Kanban ». Le texte d’un post-it, d’une forme ou d’un texte libre est aujourd’hui uni : une police, une taille, le gras et l’alignement valent pour tout l’objet. Périmètre confirmé par l’auteur le 28 décembre 2026 : mise en forme à l’intérieur du texte (gras, italique, barré, listes à puces, numérotées et à cocher, liens). Décision de l’auteur du 28 décembre 2026 : ce lot passe avant la version 0.2.0-beta.20.',
    aFaire: [
      'Format du texte riche d’un objet, dans `docs/formats/whiteboard.md` : le champ `text` reste lisible par une version d’avant (texte brut), qui garde le reste tel quel',
      'Édition sur place (`ObjectEditor`) avec les raccourcis habituels (Ctrl/Cmd + B, I…), et les commandes dans la barre de la sélection, pas dans une barre de plus',
      'Une seule chaîne de rendu : l’écran, les exports PNG, SVG et PDF, l’impression et l’aperçu du bloc ({{W1.5}}, {{W1.7}}) dessinent le même texte, coupé aux mêmes endroits (`scene.ts`)',
      'Recherche, liens et rétroliens : le texte d’un post-it reste indexé ; un lien vers une page y figure',
      'Conversion d’un diagramme ({{W1.6}}) et modèles ({{W1.8}}) : inchangés, ou mis à jour si le format bouge',
    ],
    criteres: [
      'Aucune perte : un tableau existant s’ouvre sans changement, et un aller-retour par une version d’avant ne perd pas la mise en forme',
      'Tableau de référence de l’ADR 0023 § 6 (2 000 objets) : 60 images par seconde au déplacement et ouverture sous 400 ms, mesurées avant et après',
      'Texte riche modifiable au clavier seul ; contraste tenu sur chaque teinte de post-it ; textes dans les trois langues ; le moteur de démonstration fait de même',
    ],
    domaines: ['diagrams'],
  },
  {
    cle: 'W1.14',
    numero: 704,
    epique: 'W1',
    titre:
      'feat(whiteboard): tableau blanc sur toute la surface de la page, en-tête posé sur le canevas',
    taille: 'M',
    dependances: ['W1.2'],
    contexte:
      'Demande de l’auteur du 28 décembre 2026 : « j’aimerais que le tableau blanc couvre toute la zone de contenu, y compris le titre. Je ne pense pas qu’il soit intéressant d’y mettre une couverture par exemple, et les informations d’en-têtes pourraient être affichées en transparence afin de maximiser l’espace d’affichage ». L’ADR 0023 § 7 dit aujourd’hui l’inverse : « page large comme un diagramme (`PageView.tsx`, `wide`), en-tête de la page gardé (titre, fil d’Ariane), aucune barre de plus au-dessus ». Le lot commence donc par amender l’ADR. Décision de l’auteur du 28 décembre 2026 : ce lot passe avant la version 0.2.0-beta.20.',
    aFaire: [
      'ADR 0023 § 7 amendée, datée (décision de l’auteur du 28 décembre 2026), soumise à l’auteur avant le code avec une maquette : ce que devient chaque élément de l’en-tête (icône, type, date, titre, menu « … », fil d’Ariane)',
      'Le canevas occupe toute la surface arrondie (`.main`), sans gouttière ; l’en-tête est posé dessus, sans fond, et ne retient le pointeur que sur ses commandes : on dessine sous le titre',
      'Titre toujours modifiable au même endroit ; l’en-tête s’efface pendant un tracé ou un déplacement, et revient ensuite (« réduire les animations » respecté)',
      'Pas de couverture pour ce type de page : l’entrée disparaît du menu ; une couverture déjà enregistrée reste dans les données, sans être affichée',
      'Palette d’outils, zoom et mini-carte : places revues pour ne pas passer sous l’en-tête, à 1 280 px comme à 390 px',
      'docs/UI.md § 3 et docs/DESIGN.md § 2 à jour ; le diagramme et les autres types de page ne changent pas',
    ],
    criteres: [
      'Captures à 1 280 px et à 390 px, en clair et en sombre, avec un tableau vide et un tableau dont des tracés passent sous l’en-tête : le titre reste lisible (contraste tenu, contraste élevé compris)',
      'Coque immersive : aucune barre de plus, la coque prend toujours la teinte de la page ; aucune couleur en dur',
      'Ordre de tabulation : en-tête, puis canevas, puis palette ; Échap et le focus comme avant',
      'Bloc dans un document, exports et impression inchangés ; cibles de l’ADR 0023 § 6 mesurées avant et après',
    ],
    domaines: ['diagrams'],
  },
  {
    cle: 'W1.15',
    numero: 700,
    epique: 'W1',
    titre: 'feat(export): tableaux blancs et diagrammes dans le livre exporté',
    taille: 'M',
    dependances: ['W1.7'],
    domaines: ['diagrams', 'editor'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{W1}} · **Phase :** 5 · **Taille :** M · **Priorité :** moyenne
**Dépend de :** {{W1.7}}

## Contexte

Le PDF et l’EPUB d’un livre sont composés par le cœur, qui ne sait dessiner ni un bloc « Tableau blanc » ni un bloc diagramme. Du premier, il ne reste rien ; du second, au mieux son texte. Rien ne le dit à l’auteur du livre, alors que la liseuse montre l’aperçu du tableau. ADR 0016 (livre) et ADR 0023, « Constats du lot W1.7 », décision 6.

## À faire

- [ ] L’interface rend ces blocs en images avant l’export et les transmet au cœur, qui les place comme les autres images du livre
- [ ] Si un bloc ne peut pas être rendu, une phrase le remplace dans le livre et la fenêtre d’export le signale

## Critères d'acceptation

- [ ] Les deux blocs figurent dans le PDF, l’EPUB et l’aperçu des premières pages
- [ ] EPUBCheck ne signale aucune erreur
- [ ] Un livre sans ces blocs s’exporte comme avant`,
  },
  {
    cle: 'W1.16',
    numero: 708,
    epique: 'W1',
    titre: 'fix(whiteboard): « Tout afficher » ne laisse rien sous les commandes flottantes',
    taille: 'S',
    dependances: ['W1.14'],
    priorite: 'low',
    domaines: ['diagrams'],
    // Issue ouverte en cours de route, reportée par scripts/github/sync.mjs : texte libre.
    corps: `**Épique :** {{W1}} · **Phase :** 5 · **Taille :** S · **Priorité :** basse
**Dépend de :** {{W1.14}}

## Contexte

Constaté en regardant les modèles de tableau blanc ({{W1.8}}, PR #698) ; décision de l'auteur du 28 décembre 2026 : à traiter à part, pour tous les tableaux.

« Tout afficher » (Maj + 1, ou le bouton à côté du zoom) cadre le tableau sur toute la surface du canevas, avec 10 % de marge en tout. Il ne tient pas compte de ce qui est posé dessus : la palette d'outils en bas, et le coin annuler / rétablir et zoom en bas à droite. Le bas d'un tableau haut passe donc dessous. À 1 280 px, sur le modèle « Semaine au tableau », le coin recouvre le post-it « À faire » et la palette recouvre le bas des derniers jours. Il faut déplacer la vue à la main pour les lire.

Le calcul est dans \`fitRect\` (\`src/features/whiteboard/geometry.ts\`), qui ne reçoit que la largeur et la hauteur du canevas. Il sert aussi à la première ouverture (\`firstView\`), à « zoom sur la sélection » et au saut vers un cadre depuis l'onglet Infos (\`showRect\`), et à la vue qui suit un modèle posé (\`placeTemplate\`).

{{W1.14}} agrandit le canevas, pose l'en-tête dessus et revoit la place de ces commandes : ce lot vient après, pour ne régler les marges qu'une fois.

## À faire

- [ ] Le cadrage vise la partie du canevas qu'aucune commande ne recouvre : palette, coin annuler / rétablir et zoom, mini-carte ouverte, en-tête posé sur le canevas ({{W1.14}})
- [ ] La place prise par les commandes est lue à l'écran, pas écrite en dur : elle change avec la largeur, le doigt (44 px), la densité et la taille du texte
- [ ] La même règle pour « tout afficher », le zoom sur la sélection, le saut vers un cadre, la première ouverture et la pose d'un modèle
- [ ] Un canevas trop petit pour laisser une partie libre garde le cadrage actuel, sans zoom absurde

## Critères d'acceptation

- [ ] Après « tout afficher », aucun objet n'est sous une commande, à 1 280 px et à 390 px, pour un tableau haut, un tableau large et chacun des quatre modèles
- [ ] Mini-carte ouverte, puis fermée : même chose
- [ ] « Tout afficher » reste sous la cible de l'ADR 0023 § 6 (200 ms), mesuré avant et après
- [ ] Exports et impression inchangés
- [ ] Critères communs (\`CLAUDE.md\`) : aucune couleur en dur ; utilisable au clavier ; « réduire les animations » respecté ; textes dans les trois langues (dès l'épique {{F3}}) ; moteur démo à jour (dès {{F2.2}}) ; aucune régression des fonctions du README ; vérifications locales vertes

## Références

[ROADMAP.md](https://github.com/MrBiggleux/notylus/blob/main/docs/ROADMAP.md) · [AUDIT.md](https://github.com/MrBiggleux/notylus/blob/main/docs/AUDIT.md) · [adr/](https://github.com/MrBiggleux/notylus/blob/main/docs/adr/)`,
  },
];

/**
 * Issues de la v0.1 gardées ouvertes hors du modèle (titre et texte d'origine) : seuls leurs
 * étiquettes et leur jalon sont tenus ici.
 */
export const gardees = [
  { numero: 8, phase: 0, etiquettes: ['area: ui', 'phase: plus-tard', 'type: feature'] },
  { numero: 11, phase: 0, etiquettes: ['area: ink', 'phase: plus-tard', 'type: feature'] },
  { numero: 12, phase: 0, etiquettes: ['area: storage', 'phase: plus-tard', 'type: feature'] },
  { numero: 15, phase: 0, etiquettes: ['area: editor', 'phase: plus-tard', 'type: feature'] },
  { numero: 16, phase: 0, etiquettes: ['area: mobile', 'phase: plus-tard', 'type: feature'] },
  { numero: 17, phase: 0, etiquettes: ['area: ci', 'phase: plus-tard', 'type: chore'] },
  { numero: 18, phase: 1, etiquettes: ['area: a11y', 'area: i18n', 'phase: 1', 'type: feature'] },
  { numero: 19, phase: 0, etiquettes: ['area: core', 'phase: plus-tard', 'type: feature'] },
  { numero: 20, phase: 0, etiquettes: ['area: editor', 'phase: plus-tard', 'type: feature'] },
  { numero: 21, phase: 0, etiquettes: ['area: editor', 'phase: plus-tard', 'type: feature'] },
];
