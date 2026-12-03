// Signature du code macOS (docs/SIGNATURE.md, « Signature du code macOS ») : choix de l'identité
// et lecture de ce que `security` et `codesign` répondent. Sans effet de bord : testé par
// macosSigning.test.mjs, appelé par scripts/macos/build.mjs.

/** Nom du certificat créé par la marche à suivre (docs/SIGNATURE.md). */
export const DEFAULT_IDENTITY = 'Inkoi Signature';

/**
 * Identités de signature listées par `security find-identity -p codesigning` (les deux sections,
 * « Matching » et « Valid identities only », sans doublon). Un certificat auto-signé y figure avec
 * une remarque (`CSSMERR_TP_NOT_TRUSTED`) : il sert quand même à signer.
 * @returns {{ hash: string, name: string, remark: string | null }[]}
 */
export function parseIdentities(output) {
  const found = new Map();
  for (const line of output.split('\n')) {
    const match = /^\s*\d+\)\s+([0-9A-F]{40})\s+"(.+)"(?:\s+\((.+)\))?\s*$/.exec(line);
    if (match && !found.has(match[1])) {
      found.set(match[1], { hash: match[1], name: match[2], remark: match[3] ?? null });
    }
  }
  return [...found.values()];
}

/**
 * Identité à donner à Tauri (`APPLE_SIGNING_IDENTITY`) :
 * - celle de l'environnement si elle est définie (`source: 'env'`) ;
 * - sinon le certificat de la marche à suivre, désigné par son empreinte (un nom en double rendrait
 *   `codesign` ambigu) ;
 * - sinon `null` : compilation sans signature stable.
 * Deux certificats au même nom : erreur, à régler dans Trousseaux d'accès.
 * @returns {{ identity: string, label: string, source: 'env' | 'trousseau' } | { error: string } | null}
 */
export function chooseIdentity(env, identities, name = DEFAULT_IDENTITY) {
  const fromEnv = env.APPLE_SIGNING_IDENTITY?.trim();
  if (fromEnv) return { identity: fromEnv, label: fromEnv, source: 'env' };
  const matching = identities.filter((i) => i.name === name);
  if (matching.length > 1) {
    return {
      error: `${matching.length} certificats « ${name} » dans le trousseau (${matching
        .map((i) => i.hash.slice(0, 8))
        .join(', ')}) : n'en gardez qu'un, sinon la signature change d'une compilation à l'autre`,
    };
  }
  if (matching.length === 1) {
    return {
      identity: matching[0].hash,
      label: `${name} (${matching[0].hash.slice(0, 8)}…)`,
      source: 'trousseau',
    };
  }
  return null;
}

/** Exigence désignée lue dans la sortie de `codesign -d -r-` (`designated => …`). */
export function designatedRequirement(output) {
  const match = /designated => (.+)/.exec(output);
  return match ? match[1].trim() : null;
}

/**
 * Champs utiles de `codesign -dv --verbose=4` (écrits sur la sortie d'erreur) : identifiant,
 * autorités (chaîne du certificat), équipe, signature ad hoc, signature de l'éditeur de liens,
 * environnement d'exécution renforcé.
 */
export function signatureDetails(output) {
  const field = (key) => new RegExp(`^${key}=(.*)$`, 'm').exec(output)?.[1]?.trim() ?? null;
  const flags = /flags=0x[0-9a-f]+\(([^)]*)\)/.exec(output)?.[1]?.split(',') ?? [];
  return {
    identifier: field('Identifier'),
    authorities: [...output.matchAll(/^Authority=(.*)$/gm)].map((m) => m[1].trim()),
    team: field('TeamIdentifier'),
    adhoc: field('Signature') === 'adhoc' || flags.includes('adhoc'),
    linkerSigned: flags.includes('linker-signed'),
    runtime: flags.includes('runtime'),
  };
}

/**
 * Application que personne n'a signée : compilée sans certificat, Tauri n'y pose aucune signature.
 * Le paquet n'a pas de sceau de ses ressources (`Contents/_CodeSignature/CodeResources`, `sealed`)
 * et son exécutable ne porte que la signature ad hoc de l'éditeur de liens. `codesign --verify`
 * répond alors « code has no resources but signature indicates they must be present » : ce n'est
 * pas une application abîmée, et le script le dit autrement.
 */
export function isUnsignedBundle({ sealed, details }) {
  return !sealed && details.authorities.length === 0 && (details.adhoc || details.linkerSigned);
}

/**
 * Une exigence désignée tient-elle d'une version à l'autre ? Non si elle porte sur l'empreinte
 * du code (`cdhash`, signature ad hoc : chaque compilation est une autre application pour le
 * trousseau) ; oui si elle porte sur un certificat (`certificate leaf`, `certificate root`,
 * `anchor apple generic`).
 */
export function isStableRequirement(requirement) {
  if (!requirement || /\bcdhash\b/.test(requirement)) return false;
  return /\b(certificate|anchor)\b/.test(requirement);
}
