/** Textes communs à plusieurs écrans. */
export const common = {
  close: 'Fermer',
  /** Page ou élément sans titre. */
  untitled: 'Sans titre',
  justNow: "à l'instant",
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
