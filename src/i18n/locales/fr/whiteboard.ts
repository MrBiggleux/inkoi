/**
 * Tableau blanc (ADR 0023) : la vue du lot W1.2 (canevas, outils, zoom), et le banc de mesure du
 * lot W1.0 (#618), qui compare cette vue au mode tableau des diagrammes.
 */
export const whiteboard = {
  canvas: 'Tableau blanc',
  awaiting:
    'Ce tableau arrive d’un autre appareil : il sera modifiable dès que ses dernières modifications auront été reçues.',
  empty: {
    title: 'Un plan sans bord, à vous de le remplir',
    draw: 'Dessiner',
  },
  tools: {
    label: 'Outils du tableau',
    select: 'Sélection : encadrer des tracés pour les déplacer',
    hand: 'Main : déplacer la vue',
    pen: 'Stylo',
    highlighter: 'Surligneur',
    eraser: 'Gomme',
    lasso: 'Lasso : entourer des tracés pour les modifier',
    options: 'Réglages de l’outil',
    ink: 'Encre',
    highlight: 'Couleur du surligneur',
    size: 'Épaisseur',
  },
  zoom: {
    label: 'Zoom',
    reset: 'Zoom : {percent} %. Revenir à 100 %',
    fit: 'Tout afficher',
    minimap: 'Mini-carte',
    minimapHint: 'Mini-carte : cliquer pour aller à un endroit du tableau',
  },
  background: {
    label: 'Fond du tableau',
    none: 'Aucun',
    dots: 'Points',
    grid: 'Quadrillage',
    lines: 'Lignes',
    locked: 'Ce tableau attend ses dernières modifications : son fond ne se change pas encore.',
  },
  info: {
    title: 'Tableau',
    none: 'Aucun objet',
    count: {
      one: '{n} objet, tracés compris',
      other: '{n} objets, tracés compris',
    },
    frames: 'Plan',
    noFrames: 'Aucun cadre',
    untitledFrame: 'Cadre sans titre',
    goTo: 'Aller au cadre « {title} »',
  },
  objects: {
    withText: '{label} : {text}',
    note: 'Post-it',
    shape: 'Forme',
    text: 'Texte',
    image: 'Image',
    frame: 'Cadre',
    unknown: 'Objet créé par une version plus récente d’Inkoi',
    connector: 'Connecteur',
  },
  edge: 'Bord du tableau atteint : la sélection ne peut pas aller plus loin.',
  held: {
    one: 'Ce tracé n’est pas encore enregistré : sa partie du tableau attend ses dernières modifications. Il le sera à leur arrivée, tant que cette page reste ouverte.',
    other:
      'Ces {n} tracés ne sont pas encore enregistrés : leur partie du tableau attend ses dernières modifications. Ils le seront à leur arrivée, tant que cette page reste ouverte.',
  },
  heldLost: {
    one: 'Un tracé n’a pas pu être enregistré avant de quitter le tableau.',
    other: '{n} tracés n’ont pas pu être enregistrés avant de quitter le tableau.',
  },
  stats: 'tuiles {tiles} · {used} / {budget} Mo · oubliées {evicted} · régions {regions}',
  prototype: {
    loading: 'Préparation du tableau de référence…',
    engine: 'Moteur du canevas',
    engines: { canvas: 'Tableau blanc', board: 'Mode tableau (React Flow)' },
  },
};
