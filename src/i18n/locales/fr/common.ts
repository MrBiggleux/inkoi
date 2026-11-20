/** Textes communs à plusieurs écrans. */
export const common = {
  close: 'Fermer',
  selectAll: 'Tout sélectionner',
  unselectAll: 'Tout décocher',
  /** Libellé suivi de son raccourci : « Dupliquer (Ctrl+D) ». */
  withShortcut: '{label} ({keys})',
  /** Noms des touches, pour les raccourcis (`src/lib/shortcuts.ts`) sous Windows et Linux. */
  keys: {
    ctrl: 'Ctrl',
    alt: 'Alt',
    shift: 'Maj',
    enter: 'Entrée',
    escape: 'Échap',
    tab: 'Tab',
    space: 'Espace',
    delete: 'Suppr',
    up: '↑',
    down: '↓',
    left: '←',
    right: '→',
    click: 'clic',
    wheel: 'molette',
    pageUp: 'Page préc.',
    pageDown: 'Page suiv.',
  },
  /** Libellé suivi d'une valeur (typographie de la langue : espace avant « : » en français). */
  labelled: '{label} : {value}',
  /** Textes des composants du kit (`src/bestiaire`), fournis par `KitLabelsProvider`. */
  kit: {
    cancel: 'Annuler',
    maximize: 'Agrandir',
    restore: 'Rétablir la taille',
    resize: 'Glisser pour redimensionner, double-clic pour la taille par défaut',
  },
  /** Page ou élément sans titre. */
  untitled: 'Sans titre',
  justNow: "à l'instant",
  /** Dates relatives et heures (`src/lib/naturalDate.ts`). */
  days: {
    today: "Aujourd'hui",
    tomorrow: 'Demain',
    yesterday: 'Hier',
    /** « Demain à 9:00 », « jeudi 22 octobre 2026 à 09:00 ». */
    at: '{day} à {time}',
  },
  units: { b: 'o', kb: 'Ko', mb: 'Mo', gb: 'Go' },
  pages: { one: '{count} page', other: '{count} pages' },
  attachments: { one: '{count} pièce jointe', other: '{count} pièces jointes' },
  /** Page dont le contenu n'a pas pu être lu (mis en quarantaine par le cœur). */
  corruptPage: {
    title: 'Contenu illisible',
    body: "Le contenu de cette page n'a pas pu être lu. Il a été mis de côté tel quel, sans rien effacer, et figure dans les exports (quarantine.json). Le titre, l'icône et les sous-pages restent utilisables.",
    reset: "Repartir d'une page vide",
    resetConfirm:
      "La page repartira d'un contenu vide. L'original reste conservé à part et ne sera pas effacé.",
    failed: "La page n'a pas pu être ouverte",
  },
};
