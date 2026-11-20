/**
 * Icône image d'une page (importée de Notion, ou choisie par l'utilisateur) : image `data:`
 * (SVG compris, sans danger dans une balise `<img>`) ou adresse `https:`. Sinon, un emoji.
 */
export const isImageIcon = (icon: string | null | undefined): icon is string =>
  !!icon &&
  (/^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml);/i.test(icon) || /^https:\/\//i.test(icon));
