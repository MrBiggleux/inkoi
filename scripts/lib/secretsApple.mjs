/**
 * Règles des secrets Apple de `release.yml` (docs/SIGNATURE.md, § 6 et 7), sans rien lire ni écrire :
 * ce que `scripts/github/secrets.mjs` vérifie avant d'enregistrer, et ce qu'il dit de l'état du dépôt.
 */

/** Signature du code : le `.p12` en base64 et son mot de passe. Ils vont ensemble. */
export const SECRETS_CERTIFICAT = ['APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD'];
/** Notarisation : clé d'API App Store Connect. Ils vont ensemble, avec le certificat. */
export const SECRETS_NOTARISATION = ['APPLE_API_ISSUER', 'APPLE_API_KEY', 'APPLE_API_KEY_P8'];

const JOUR = 24 * 60 * 60 * 1000;
/** En dessous, le certificat est signalé : il expirerait avant quelques versions. */
export const MARGE_EXPIRATION = 60 * JOUR;

/** Key ID d'une clé d'API, lu dans le nom que lui donne Apple (`AuthKey_<Key ID>.p8`) ; sinon `null`. */
export function identifiantDeCleApi(fichier) {
  const nom = String(fichier).split(/[\\/]/).pop() ?? '';
  return /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(nom)?.[1] ?? null;
}

/** Un Key ID : dix lettres capitales ou chiffres. */
export const estIdentifiantDeCleApi = (valeur) => /^[A-Z0-9]{10}$/.test(valeur);

/** Un Issuer ID : un identifiant universel (`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`). */
export const estEmetteur = (valeur) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valeur);

/** Apple ne notarise que ce qui est signé par un certificat « Developer ID Application ». */
export const estDeveloperId = (nom) => /^Developer ID Application: /.test(nom ?? '');

/**
 * Ce certificat peut-il servir ? `erreurs` arrête tout, `avertissements` se lit avant de continuer.
 * `nom` est le nom commun du certificat, `expire` sa date de fin de validité.
 */
export function jugerCertificat({ nom, expire }, { notarisation, maintenant = new Date() }) {
  const erreurs = [];
  const avertissements = [];
  const jour = expire.toISOString().slice(0, 10);
  if (expire <= maintenant) {
    erreurs.push(`le certificat « ${nom} » a expiré le ${jour}.`);
  } else if (expire - maintenant < MARGE_EXPIRATION) {
    avertissements.push(`le certificat expire le ${jour} : prévoir son remplacement.`);
  }
  if (notarisation && !estDeveloperId(nom)) {
    erreurs.push(
      `la notarisation demande un certificat « Developer ID Application », pas « ${nom} » : Apple refuserait l'application.`,
    );
  }
  if (!notarisation && !estDeveloperId(nom)) {
    avertissements.push(
      'certificat hors Developer ID : la signature est stable pour le trousseau, mais macOS avertira au premier lancement sur un autre Mac.',
    );
  }
  return { erreurs, avertissements };
}

/**
 * Ce que `release.yml` ferait de travers avec ces secrets-là (noms présents dans l'environnement).
 * Liste vide : aucun secret Apple, ou un ensemble complet.
 */
export function defautsApple(presents) {
  const a = (nom) => presents.includes(nom);
  const defauts = [];
  const [certificat, motDePasse] = SECRETS_CERTIFICAT;
  if (a(certificat) !== a(motDePasse)) {
    const manque = a(certificat) ? motDePasse : certificat;
    defauts.push(`${manque} manque : release.yml compilerait sans signature stable`);
  }
  if (SECRETS_NOTARISATION.some(a)) {
    const manquants = [certificat, ...SECRETS_NOTARISATION].filter((nom) => !a(nom));
    if (manquants.length > 0) {
      defauts.push(
        `notarisation incomplète (${manquants.join(', ')}) : release.yml s'arrêterait avant de compiler`,
      );
    }
  }
  return defauts;
}
