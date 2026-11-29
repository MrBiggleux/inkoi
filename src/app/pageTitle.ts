/**
 * Titre d'une page : une seule ligne de texte, même si le champ de l'en-tête passe à la ligne à
 * l'écran (`PageHeader`). Un texte collé ou déposé avec des retours à la ligne les perd : chaque
 * saut, avec les espaces qui l'entourent, devient une espace.
 */
export const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ');
