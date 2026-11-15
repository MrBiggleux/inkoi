/** Corbeille (`src/app/TrashDialog.tsx`) et suppression d'une page. */
export const trash = {
  title: 'Corbeille',
  open: 'Ouvrir la corbeille',
  empty: 'La corbeille est vide.',
  intro: {
    one: 'Les pages supprimées y restent {count} jour, avec leurs sous-pages, avant de partir pour de bon.',
    other:
      'Les pages supprimées y restent {count} jours, avec leurs sous-pages, avant de partir pour de bon.',
  },
  introNever:
    "Les pages supprimées y restent, avec leurs sous-pages, jusqu'à ce que vous la vidiez.",
  untitled: 'Sans titre',
  deletedAt: 'Suppression : {date}',
  restore: 'Restaurer',
  restoreNamed: 'Restaurer : {title}',
  restored: '« {title} » est de retour',
  deleteForever: 'Supprimer définitivement',
  deleteForeverNamed: 'Supprimer définitivement : {title}',
  deleteForeverTitle: 'Supprimer « {title} » définitivement ?',
  deleteForeverBody: 'Cette page et ses sous-pages ne pourront plus être restaurées.',
  emptyTrash: 'Vider la corbeille',
  emptyTitle: 'Vider la corbeille ?',
  emptyBody: 'Toutes les pages de la corbeille seront supprimées définitivement.',
  retention: 'Conservation',
  retentionDays: { one: '{count} jour', other: '{count} jours' },
  retentionNever: "Jusqu'au vidage manuel",
  moved: '« {title} » est dans la corbeille',
  undo: 'Annuler',
};
