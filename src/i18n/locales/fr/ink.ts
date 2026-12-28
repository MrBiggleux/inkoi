/** Carnets manuscrits : outils, encres, papiers et barre d'outils. */
export const ink = {
  toolbar: "Outils d'écriture",
  awaiting:
    'Ce carnet arrive d’un autre appareil : il sera modifiable dès que ses dernières modifications auront été reçues.',
  tools: {
    pen: 'Stylo',
    highlighter: 'Surligneur',
    eraser: 'Gomme',
    lasso: 'Lasso : entourer des tracés, images ou textes pour les modifier',
    text: 'Texte : cliquer sur la page pour écrire au clavier',
    links: 'Liens : suivre les onglets et les liens du PDF (rien ne s’écrit dans ce mode)',
  },
  /** Nom d'une encre, pour les lecteurs d'écran. */
  color: 'Encre : {name}',
  /** Noms des encres de `INKS` (contentColors.ts), dans le même ordre ; `auto` suit le papier. */
  inks: {
    auto: 'Automatique',
    navy: 'Bleu nuit',
    red: 'Rouge',
    green: 'Vert',
    ochre: 'Ocre',
    violet: 'Violet',
    blue: 'Bleu',
  },
  size: 'Épaisseur {size}',
  paper: 'Papier',
  choosePaper: 'Choisir le papier',
  /** Motif du choix du papier éteint (ADR 0022 §6) : info-bulle, lecteur d'écran, message à l'appui. */
  paperLocked: 'Le PDF remplit cette page : son papier ne se voit pas, il n’y a rien à choisir.',
  penOnly: 'Stylet seul',
  penOnlyHint:
    'Ignore le doigt et la paume : seul le stylet écrit, le doigt fait défiler. S’active de lui-même au premier stylet.',
  /** Surligneurs de `HIGHLIGHTERS` (contentColors.ts), dans le même ordre (#106). */
  highlightColor: 'Surligneur : {name}',
  highlights: {
    yellow: 'Jaune',
    green: 'Vert',
    pink: 'Rose',
    blue: 'Bleu',
  },
  /** Gomme par tracé ou par zone (#106). */
  eraser: {
    mode: 'Mode de la gomme',
    stroke: 'Tracé',
    area: 'Zone',
    strokeHint: 'Efface chaque tracé touché en entier',
    areaHint: 'N’efface que la partie touchée : le tracé est coupé',
  },
  /** Formes reconnues après un maintien (#106, #702). */
  shapes: {
    label: 'Formes',
    hint: 'Tenez le stylet immobile en fin de tracé : un trait, une flèche, un rectangle, un cercle, un triangle ou un losange devient net',
    /** Infobulle du stylo et du surligneur du tableau blanc, tant que « Formes » est actif. */
    tool: '{tool} : tenu immobile en fin de tracé, il en fait une forme nette',
  },
  palm: {
    detected: 'Stylet détecté : le doigt et la paume n’écrivent plus, le doigt fait défiler.',
  },
  undo: 'Annuler',
  redo: 'Rétablir',
  clearPage: 'Effacer la page',
  clearConfirm: {
    title: 'Effacer tous les tracés de la page ?',
    message: 'Le bouton Annuler de la barre d’outils les rétablit.',
    confirm: 'Effacer',
  },
  /** Outil lasso (#3). */
  lasso: {
    selection: {
      one: 'Sélection : {count} élément',
      other: 'Sélection : {count} éléments',
    },
    keyboard:
      'Flèches pour déplacer (Maj : plus loin), + et − pour la taille, [ et ] pour pivoter, Suppr pour effacer, Échap pour désélectionner.',
    actions: 'Sélection',
    copy: 'Copier la sélection',
    duplicate: 'Dupliquer la sélection',
    delete: 'Supprimer la sélection',
    paste: 'Coller dans la page en cours',
    /** Redresser après coup (#702) : les tracés choisis qui ressemblent à une forme. */
    straighten: 'Redresser',
    straightenHint: 'Redresser : les tracés qui ressemblent à une forme deviennent nets',
    straightened: {
      one: '{count} tracé redressé.',
      other: '{count} tracés redressés.',
    },
    straightenNone: 'Rien à redresser : aucun tracé choisi ne ressemble à une forme.',
    copied: {
      one: '{count} élément copié : collez-le sur n’importe quelle page.',
      other: '{count} éléments copiés : collez-les sur n’importe quelle page.',
    },
  },
  /** Images et zones de texte des pages (#107). */
  /** PDF à annoter (#108). */
  pdf: {
    import: 'PDF',
    importHint:
      'Importer un PDF à annoter : une page du carnet par page du PDF (aussi par glisser-déposer)',
    importing: 'Lecture du PDF… {done} / {total} pages',
    imported: { one: '{count} page importée.', other: '{count} pages importées.' },
    tooLarge: 'PDF trop lourd (200 Mo ou 1 000 pages au plus).',
    unreadable: 'PDF illisible ou protégé par un mot de passe.',
    missing: 'PDF introuvable',
  },
  /** Liens du PDF en fond (#562), suivis avec l'outil « Liens ». */
  links: {
    group: 'Liens du PDF',
    /** Nom d'un lien pour un lecteur d'écran : son rang suffit, la cible n'est connue qu'à l'appui. */
    internal: 'Lien {index} sur {count}',
    external: 'Lien {index} sur {count}, hors d’Inkoi : {url}',
    unknown: 'Ce lien ne mène à aucune page du PDF.',
    removed: 'La page {page} du PDF n’est plus dans ce carnet.',
    back: 'Revenir à la page {index} ({keys})',
    open: {
      /** L'hôte, en entier et à part : c'est lui qui dit où l'on va. */
      title: 'Ouvrir dans le navigateur ?',
      message: 'Ce lien du PDF mène hors d’Inkoi.\nSite : {host}\nAdresse complète : {url}',
      mailTitle: 'Écrire un courriel ?',
      mailMessage:
        'Ce lien du PDF ouvre un nouveau courriel dans votre messagerie.\nDestinataires : {to}',
      confirm: 'Ouvrir',
      failed: 'Le lien n’a pas pu être ouvert.',
    },
  },
  objects: {
    image: 'Image',
    text: 'Zone de texte',
    textEditor: 'Texte de la zone',
    keyboard:
      'Flèches pour déplacer (Maj : plus loin), + et − pour la taille, [ et ] pour pivoter, Suppr pour retirer ; Entrée pour écrire dans une zone de texte, Échap pour terminer.',
    addImage: 'Image',
    addImageHint: 'Poser une image sur la page (aussi par collage ou glisser-déposer)',
    importFailed: 'Image illisible ou trop lourde.',
    font: 'Police des zones de texte',
  },
  /** Polices de `NOTEBOOK_FONTS` (pageObjects.ts). */
  fonts: {
    caveat: 'Caveat (manuscrite)',
    kalam: 'Kalam (manuscrite)',
    patrickHand: 'Patrick Hand (manuscrite)',
    inter: 'Inter',
    serif: 'Serif',
  },
  /** Pages d'un carnet (#2). */
  pages: {
    title: 'Pages du carnet',
    toggle: 'Afficher ou masquer les miniatures des pages',
    label: 'Page {index} sur {total}',
    strokes: {
      one: '{count} tracé',
      other: '{count} tracés',
    },
    add: 'Ajouter une page',
    insertAfter: 'Insérer une page après',
    duplicate: 'Dupliquer la page',
    duplicateBlank: 'Dupliquer vierge',
    duplicateFailed: 'La page n’a pas été dupliquée : ses tracés n’ont pas pu être lus.',
    duplicateSize:
      'La page n’a pas été dupliquée : sa taille n’est pas de celles que cette version d’Inkoi sait écrire.',
    moveUp: 'Monter la page',
    moveDown: 'Descendre la page',
    remove: 'Supprimer la page',
    removeConfirm: {
      title: 'Supprimer cette page ?',
      message: {
        one: 'Elle contient {count} tracé.',
        other: 'Elle contient {count} tracés.',
      },
    },
  },
  zoom: {
    label: 'Zoom',
    in: 'Zoom avant ({keys}, ou pincer à deux doigts)',
    out: 'Zoom arrière',
    reset: 'Revenir à la largeur de la page',
  },
  categories: {
    ecriture: 'Écriture',
    quadrillage: 'Quadrillages',
    musique: 'Musique',
    organisation: 'Organisation',
    dessin: 'Dessin',
  },
  paperColors: {
    white: 'Blanc',
    cream: 'Crème',
    gray: 'Gris',
    dark: 'Ardoise',
  },
  papers: {
    blank: { label: 'Vierge', description: 'Page unie, sans motif.' },
    lined: { label: 'Lignée', description: 'Lignes horizontales régulières.' },
    linedWide: { label: 'Grands interlignes', description: 'Lignes espacées pour écrire gros.' },
    college: { label: 'Cahier (marge)', description: 'Lignes, en-tête et marge rouge.' },
    calligraphy: {
      label: 'Calligraphie / Seyès',
      description: 'Réglure française : interlignes fins, verticales et marge.',
    },
    grid: { label: 'Carreaux', description: 'Grands carreaux réguliers.' },
    gridSmall: { label: 'Petits carreaux', description: 'Quadrillage fin de 5 mm.' },
    dots: { label: 'Pointillés', description: 'Grille de points discrète.' },
    graph: { label: 'Millimétré', description: 'Graduations fines et repères forts.' },
    isometric: { label: 'Isométrique', description: 'Trame à 30° pour la perspective.' },
    hexagon: { label: 'Hexagones', description: "Nid d'abeille pour schémas et cartes." },
    music: { label: 'Partition', description: 'Portées de cinq lignes.' },
    tablature: { label: 'Tablature guitare', description: 'Portées de six cordes.' },
    tasks: { label: 'Liste de tâches', description: 'Case à cocher sur chaque ligne.' },
    cornell: { label: 'Cornell', description: "En-tête, colonne d'indices, notes et résumé." },
    storyboard: { label: 'Storyboard', description: 'Six cases 16:9 avec légendes.' },
  },
  /** Mode développeur (#93). */
  latency:
    'Mesure de la latence du trait : médiane {median} ms · 95 % {p95} ms · max {max} ms ({count} points)',
  latencySlow: 'au-dessus de 16 ms',
};
