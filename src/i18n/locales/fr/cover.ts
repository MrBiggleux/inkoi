/** Couverture d'une page : choix, repositionnement et disposition. */
export const cover = {
  add: 'Ajouter une couverture',
  change: 'Changer la couverture',
  changeShort: 'Changer',
  reposition: 'Repositionner',
  repositionHint: "Faites glisser l'image pour la repositionner",
  save: 'Enregistrer',
  cancel: 'Annuler',
  remove: 'Retirer la couverture',
  removeShort: 'Retirer',
  /** Couverture d'une page ou d'une ligne de base : l'image passe en tête de son contenu. */
  toContent: 'Déplacer dans le contenu',
  /** Image déplacée entre le contenu d'une page et sa couverture (`usePageImageMove.ts`). */
  imageMove: {
    toCover: 'Image mise en couverture.',
    swapped: 'Image mise en couverture ; l’ancienne couverture a pris sa place dans le contenu.',
    toContent: 'Couverture déplacée en tête du contenu.',
    /** L'image de la couverture était déjà citée par le contenu : aucun bloc n'y est entré. */
    alreadyInContent: 'Couverture retirée : son image est déjà dans le contenu.',
    /** Un autre geste, ou le rechargement de la page après lui, est en cours. */
    busy: 'Le déplacement de l’image n’est pas fini : réessayez dans un instant.',
    /** Couverture retirée ou remplacée alors que son image venait du contenu de la page. */
    removed: 'Couverture retirée : son image venait du contenu de la page.',
    failed: 'L’image n’a pas été déplacée : {error}',
    undo: 'Annuler',
    undoGone: 'Rien à annuler : l’image ou la couverture a changé depuis.',
  },
  tabs: { gallery: 'Galerie', upload: 'Importer', link: 'Lien' },
  gradients: 'Dégradés',
  /** Noms affichés des dégradés, par identifiant (`COVER_GRADIENTS` de contentColors.ts). */
  gradientNames: {
    aurore: 'Aurore',
    lagon: 'Lagon',
    crepuscule: 'Crépuscule',
    menthe: 'Menthe',
    lavande: 'Lavande',
    corail: 'Corail',
    ocean: 'Océan',
    sable: 'Sable',
    foret: 'Forêt',
    peche: 'Pêche',
    nebuleuse: 'Nébuleuse',
    pastel: 'Pastel',
    ardoise: 'Ardoise',
    papier: 'Papier',
  },
  colors: 'Couleurs',
  gradient: 'Dégradé {name}',
  color: 'Couleur {value}',
  chooseImage: 'Choisir une image…',
  preparing: 'Préparation…',
  dropHint:
    'ou glissez-la ici. Elle est réduite puis enregistrée avec la page, et reste disponible hors ligne.',
  linkHint:
    "Fonctionne avec n'importe quelle image publique (Unsplash, Wikimedia…). Elle sera rechargée depuis le web.",
  validate: 'Valider',
  notAnImage: "Ce fichier n'est pas une image.",
  unreadable: 'Impossible de lire cette image.',
  needHttps: "Indiquez l'adresse https:// d'une image.",
  layout: 'Disposition',
  height: 'Hauteur',
  heights: {
    small: 'Basse',
    medium: 'Moyenne',
    large: 'Haute',
  },
  heightHints: {
    small: 'Un bandeau fin, plus de place pour le contenu',
    medium: 'Hauteur habituelle',
    large: 'Pour une image à mettre en valeur',
  },
  titleOn: 'Titre sur la couverture',
  titleOnHint: "L'icône et le titre se posent sur la couverture : le contenu commence plus haut.",
};
