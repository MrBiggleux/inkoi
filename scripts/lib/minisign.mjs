/**
 * Lecture des fichiers de `tauri signer` (format minisign, enveloppé en base64).
 *
 * Une clé publique (`updates.pub`) comme une signature (`*.sig`) tiennent en deux lignes utiles : un
 * commentaire, puis en base64 deux octets d'algorithme, les huit octets de l'identifiant de la clé et
 * la suite (clé ou signature). Comparer les identifiants dit si une signature vient de la clé privée
 * qui va avec une clé publique, sans rien vérifier de plus : la vérification complète est celle de
 * `release.yml` (`verifier_signatures`).
 */

/**
 * Identifiant de la clé d'un fichier `.pub` ou `.sig`, ou `null` : seize chiffres hexadécimaux, écrits
 * comme dans le commentaire de la clé publique (`minisign public key: 35B3…`), octets à l'envers.
 */
export function identifiantDeCle(contenu) {
  const texte = Buffer.from(String(contenu).trim(), 'base64').toString('utf8');
  const ligne = texte.split(/\r?\n/)[1];
  if (!ligne) return null;
  const octets = Buffer.from(ligne.trim(), 'base64');
  if (octets.length < 10) return null;
  return Buffer.from(octets.subarray(2, 10)).reverse().toString('hex').toUpperCase();
}

/** La signature vient-elle de la clé privée qui va avec cette clé publique ? */
export function memeCle(clePublique, signature) {
  const attendue = identifiantDeCle(clePublique);
  return attendue !== null && attendue === identifiantDeCle(signature);
}
