/** Accueil personnel (#88). */
export const home = {
  title: 'Accueil',
  greeting: {
    night: 'Bonne nuit.',
    morning: 'Bonjour.',
    afternoon: 'Bon après-midi.',
    evening: 'Bonsoir.',
  },
  customize: 'Personnaliser l’accueil',
  done: 'Terminé',
  dailyPage: 'Page du jour',
  empty: 'L’accueil est vide.',
  emptyHint: 'Personnalisez-le pour y ajouter des widgets.',
  add: 'Ajouter un widget',
  remove: 'Retirer « {name} »',
  handle: 'Déplacer « {name} »',
  handleTip: 'Glisser pour déplacer · Maj + flèches pour la taille',
  /** Taille d'un widget (poignée du coin, au pointeur ou aux flèches). */
  resize: 'Redimensionner « {name} »',
  size: {
    columns: { one: '{count} colonne', other: '{count} colonnes' },
    rows: { one: '{count} rangée', other: '{count} rangées' },
    value: '{columns} sur {rows}',
    changed: '« {name} » : {size}.',
    cancelled: 'Taille de « {name} » inchangée.',
    narrow:
      'Sur un écran étroit, la taille des widgets ne change pas : elle vaut pour les écrans larges.',
  },
  /** Sélecteur de widgets : groupes et précision sous chaque nom. */
  groups: { journal: 'Journal', work: 'Travail', pages: 'Pages' },
  descriptions: {
    today: 'Les premières lignes de la page du jour, ou de quoi l’écrire.',
    quote: 'Une citation du domaine public, une nouvelle chaque jour.',
    tasks: 'Les tâches en retard et du jour, à cocher sur place.',
    recents: 'Les pages ouvertes récemment, en tranches de livres.',
    pinned: 'Les pages épinglées, à portée de clic.',
    jira: 'Les tickets Jira qui vous sont assignés.',
    onThisDay: 'L’entrée du journal écrite ce jour-là, les années passées.',
    writing: 'Les mots écrits aujourd’hui, la série de jours et les objectifs.',
  },
  widgets: {
    today: 'Page du jour',
    quote: 'Citation du jour',
    tasks: 'Aujourd’hui',
    recents: 'Récents',
    pinned: 'Épinglés',
    jira: 'Mes tickets Jira',
    onThisDay: 'Il y a un an',
    writing: 'Écriture du jour',
  },
  onThisDay: {
    empty:
      'Rien à cette date les années passées. La page du jour d’aujourd’hui apparaîtra ici dans un an.',
    open: 'Ouvrir l’entrée du {date}',
  },
  today: {
    empty: 'Pas encore de page aujourd’hui.',
    write: 'Écrire la page du jour',
    open: 'Ouvrir la page du jour',
  },
  tasks: {
    empty: 'Rien de prévu aujourd’hui.',
    overdue: 'en retard',
    all: 'Toutes les tâches',
  },
  recents: { empty: 'Les pages ouvertes récemment apparaîtront ici.' },
  pinned: { empty: 'Épinglez une page (menu de la page) pour la retrouver ici.' },
  jira: {
    notReady: 'Configurez Jira (avec un compte) pour voir ici les tickets qui vous sont assignés.',
    configure: 'Configurer Jira',
    empty: 'Aucun ticket ne vous est assigné.',
    loading: 'Chargement des tickets…',
    overdue: 'en retard · {date}',
    all: 'Tout voir dans Jira',
    refresh: 'Actualiser',
  },
  /** Citations du domaine public, une par jour. */
  quotes: {
    q1: { text: 'Écrire, c’est une façon de parler sans être interrompu.', author: 'Jules Renard' },
    q2: { text: 'Je ne peins pas l’être, je peins le passage.', author: 'Montaigne' },
    q3: { text: 'Le cœur a ses raisons que la raison ne connaît point.', author: 'Blaise Pascal' },
    q4: { text: 'Il faut cultiver notre jardin.', author: 'Voltaire' },
    q5: { text: 'Ce que l’on conçoit bien s’énonce clairement.', author: 'Nicolas Boileau' },
    q6: {
      text: 'Nous n’avons pas trop peu de temps, mais nous en perdons beaucoup.',
      author: 'Sénèque',
    },
    q7: { text: 'Rien ne sert de courir ; il faut partir à point.', author: 'Jean de La Fontaine' },
    q8: { text: 'On ne se baigne jamais deux fois dans le même fleuve.', author: 'Héraclite' },
    q9: { text: 'Un voyage de mille lieues commence par un pas.', author: 'Lao-tseu' },
  },
  /** Réorganisation au clavier ou à la souris (lecteurs d'écran). */
  dnd: {
    instructions:
      'Pour déplacer un widget, appuyez sur Espace ou Entrée, puis utilisez les flèches. Espace ou Entrée le pose, Échap annule. Maj + flèches change sa taille.',
    picked: '« {name} » saisi.',
    over: '« {name} » placé en position {position} sur {count}.',
    dropped: '« {name} » posé en position {position} sur {count}.',
    cancelled: 'Déplacement de « {name} » annulé.',
  },
  settings: {
    startup: 'Afficher l’accueil au démarrage',
    startupHint: 'Sinon, Inkoi rouvre la dernière page.',
  },
};
