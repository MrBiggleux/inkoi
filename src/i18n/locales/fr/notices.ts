/**
 * Textes produits hors des écrans : notifications du système, rappels, toasts des stores et
 * noms donnés aux contenus créés automatiquement (dans la langue du moment de leur création).
 */
export const notices = {
  /** Toast « Ouvrir » d'un rappel ou d'une notification. */
  open: 'Ouvrir',
  reminder: 'Rappel : {title}',
  /** Rappel d'une tâche sans page connue. */
  tasks: 'Tâches',
  /** Heure d'un rappel daté : « {page} à 14:30 ». */
  atTime: ' à {time}',
  due: {
    today: "échéance aujourd'hui",
    tomorrow: 'échéance demain',
    overdue: 'échéance dépassée',
    on: 'échéance le {date}',
  },
  /** Trousseau du système, au lancement (`lib/keychainNotice.ts`). */
  keychain: {
    unread:
      'Trousseau du système refusé ou verrouillé au lancement : des connecteurs, l’IA ou la synchronisation démarrent sans certains de leurs secrets, et aucun secret qui n’a pas pu être lu ne sera effacé. Relancez Inkoi et autorisez l’accès quand le système le demande.',
    quarantine:
      'L’élément des secrets d’Inkoi au trousseau était illisible : il a été copié tel quel sous « {name} » (Trousseaux d’accès, service « Inkoi »), et Inkoi est reparti sans les secrets qu’il contenait. Ressaisissez vos jetons et vos clés ; gardez la copie tant que tout ne remarche pas, puis supprimez-la : elle peut contenir vos jetons et la clé du coffre de synchronisation.',
  },
  /** Icône de la zone de notification (#98). */
  tray: {
    quickNote: 'Note rapide',
    open: 'Ouvrir Inkoi',
    quit: 'Quitter Inkoi',
    tooltip: 'Inkoi : rappels actifs',
  },
  jira: {
    due: 'Échéance Jira : {title}',
    assigned: 'Ticket Jira assigné : {key}',
    assignedMany: {
      one: '{count} ticket Jira vous est assigné',
      other: '{count} tickets Jira vous sont assignés',
    },
    /** Rappel à l'échéance d'un ticket assigné (réglages du suivi Jira). */
    reminders: {
      sameDay: 'Le jour même à 9 h',
      dayBefore: 'La veille à 9 h',
      none: 'Aucun rappel',
    },
  },
  confluence: {
    followTitle: 'Suivre aussi dans Confluence ?',
    followMessage:
      'Inkoi vous ajoutera aux observateurs de « {title} » sur {site} : la page sera suivie dans Inkoi et dans Confluence, qui vous enverra aussi ses propres notifications.',
    followConfirm: 'Suivre dans Confluence',
    unfollowTitle: 'Ne plus suivre aussi dans Confluence ?',
    unfollowMessage:
      'Inkoi a ajouté votre suivi de « {title} » dans Confluence. Le retirer aussi là-bas ?',
    unfollowConfirm: 'Retirer aussi dans Confluence',
    unfollowLocal: 'Seulement dans Inkoi',
    changed: 'Page Confluence modifiée : {title}',
    changedMany: {
      one: '{count} page Confluence suivie a été modifiée',
      other: '{count} pages Confluence suivies ont été modifiées',
    },
    by: 'par {author}',
    version: 'version {version}',
  },
  /** Saisie faite sur une version remplacée entre-temps (autre appareil). */
  staleEdit: {
    copyTitle: '{title} (modifications locales)',
    message:
      '« {title} » a changé sur un autre appareil pendant votre saisie : vos dernières modifications sont dans une copie.',
    openCopy: 'Ouvrir la copie',
  },
  syncFailed: 'Synchronisation impossible : {error}.',
  /** Dossier qui reçoit les pages d'une archive importée. */
  importFolder: 'Données importées — {date}',
  /** Import Notion : fichiers qu'aucune page ne cite. */
  orphanFiles: 'Fichiers sans page',
};
