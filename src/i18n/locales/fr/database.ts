/** Bases de données : noms des vues et vue Chronologie. */
export const database = {
  views: {
    table: 'Tableau',
    board: 'Kanban',
    calendar: 'Calendrier',
    timeline: 'Chronologie',
  },
  /** Vue en ligne d'un document : « Afficher une base de données en … ». */
  viewsIn: {
    table: 'tableau',
    board: 'kanban',
    calendar: 'calendrier',
    timeline: 'chronologie',
  },
  timeline: {
    start: 'Début',
    end: 'Fin',
    progress: 'Avancement',
    group: 'Regrouper par',
    none: 'Aucune',
    noEnd: 'Aucune (jalons)',
    scale: 'Échelle',
    scales: { day: 'Jours', week: 'Semaines', month: 'Mois' },
    today: "Aujourd'hui",
    task: 'Tâche',
    duration: 'Durée',
    days: { one: '{count} j', other: '{count} j' },
    milestone: 'Jalon',
    unscheduled: 'À planifier',
    schedule: 'Planifier {title} le {date}',
    noGroup: 'Sans valeur',
    newTask: 'Nouvelle tâche',
    untitled: 'Sans titre',
    week: 'S{number}',
    needDate:
      'La chronologie place les lignes selon une propriété de type « Date » (début), et une seconde pour la fin.',
    createDates: 'Créer les propriétés « Début » et « Fin »',
    barLabel: '{title} : du {start} au {end}, {progress} %',
    milestoneLabel: '{title} : jalon le {start}',
    keyboardHint:
      'Flèches : déplacer d’un jour · Maj + flèches : changer la fin · Alt + flèches : changer le début · Entrée : ouvrir',
    tasks: { one: '{count} tâche', other: '{count} tâches' },
  },
};
