/** Identifiant court et unique, suffisant pour des éléments locaux (lignes, options, vues). */
export const uid = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12);
