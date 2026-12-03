#!/usr/bin/env node
/**
 * Compilation d'Inkoi sous macOS (Apple Silicon) avec une signature du code stable
 * (docs/SIGNATURE.md, « Signature du code macOS »).
 *
 * Pourquoi : le trousseau de macOS reconnaît une application à l'exigence désignée de sa signature.
 * Sans certificat, chaque compilation a une signature ad hoc (`cdhash`) propre à elle : macOS la
 * prend pour une autre application et redemande l'accès au trousseau après chaque version, même
 * après « Toujours autoriser ». Signée avec le même certificat, chaque version est reconnue.
 *
 *   npm run app:build:macos                      compile (tauri build --target aarch64-apple-darwin) et vérifie
 *   npm run app:build:macos -- --exiger-signature   refuse de compiler sans certificat
 *   npm run app:build:macos -- -- --bundles app  arguments passés à `tauri build` après `--`
 *   npm run macos:check                          vérifie l'application déjà compilée, sans compiler
 *   node scripts/macos/build.mjs --verifier /Applications/Inkoi.app
 *   node scripts/macos/build.mjs --avertir       avertit seulement (npm run app:build, publication)
 *
 * Identité : `APPLE_SIGNING_IDENTITY` si elle est définie, sinon le certificat « Inkoi Signature »
 * du trousseau (créé une fois, voir la doc), désigné par son empreinte. Sans l'un ni l'autre,
 * l'application se compile quand même, sans signature stable, avec un avertissement. Le script ne
 * crée ni ne modifie aucun certificat ni réglage du trousseau : il lit seulement
 * (`security find-identity`, `codesign -d`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DEFAULT_IDENTITY,
  chooseIdentity,
  designatedRequirement,
  isStableRequirement,
  isUnsignedBundle,
  parseIdentities,
  signatureDetails,
} from '../lib/macosSigning.mjs';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CIBLE = 'aarch64-apple-darwin';
const APPLICATION = path.join(racine, 'target', CIBLE, 'release', 'bundle', 'macos', 'Inkoi.app');
const DOC = 'docs/SIGNATURE.md, « Signature du code macOS »';

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    avertir: { type: 'boolean', default: false },
    verifier: { type: 'boolean', default: false },
    'exiger-signature': { type: 'boolean', default: false },
    aide: { type: 'boolean', default: false },
  },
});

const jaune = (texte) => (process.stdout.isTTY ? `\x1b[33m${texte}\x1b[0m` : texte);
const etape = (texte) => console.log(`==> ${texte}`);
const avertissement = (lignes) => {
  console.warn(jaune(`AVERTISSEMENT : ${lignes[0]}`));
  for (const ligne of lignes.slice(1)) console.warn(jaune(`  ${ligne}`));
};

/** Commande en lecture seule ; sorties renvoyées (codesign écrit ses détails sur stderr). */
function lire(commande, args) {
  const r = spawnSync(commande, args, { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function identite() {
  const { stdout } = lire('security', ['find-identity', '-p', 'codesigning']);
  return chooseIdentity(process.env, parseIdentities(stdout));
}

/** Pas de certificat : ce que l'on perd, et où trouver la marche à suivre. */
function sansCertificat() {
  avertissement([
    'compilation sans signature stable (aucun certificat de signature).',
    'macOS redemandera l’accès au trousseau après chaque nouvelle version, même après « Toujours autoriser ».',
    `Certificat « ${DEFAULT_IDENTITY} » à créer une fois : ${DOC}.`,
  ]);
}

/** Vérifie la signature d'une application compilée ; `true` si elle tient d'une version à l'autre. */
function verifier(application) {
  etape(`Signature de ${application}`);
  if (!existsSync(application)) {
    console.error(`Application introuvable : ${application}`);
    return false;
  }
  const integrite = lire('codesign', [
    '--verify',
    '--deep',
    '--strict',
    '--verbose=2',
    application,
  ]);
  const details = signatureDetails(lire('codesign', ['-dv', '--verbose=4', application]).stderr);
  const exigence = designatedRequirement(lire('codesign', ['-d', '-r-', application]).stdout);
  const stable = isStableRequirement(exigence);
  // Paquet sans sceau : Tauri ne l'a pas signé. `codesign --verify` échoue alors, sans que
  // l'application soit abîmée.
  const scelle = existsSync(path.join(application, 'Contents', '_CodeSignature', 'CodeResources'));
  const nonSignee = integrite.status !== 0 && isUnsignedBundle({ sealed: scelle, details });
  const etat =
    integrite.status === 0
      ? 'valide'
      : nonSignee
        ? 'non vérifiable (application non signée)'
        : 'NON VALIDE';
  console.log(`    Intégrité              ${etat}`);
  console.log(`    Identifiant            ${details.identifier ?? '?'}`);
  console.log(
    `    Certificat             ${details.authorities.join(' ← ') || (details.adhoc ? 'aucun (ad hoc)' : '?')}`,
  );
  console.log(`    Équipe (Team ID)       ${details.team ?? '?'}`);
  console.log(`    Exécution renforcée    ${details.runtime ? 'oui' : 'non'}`);
  console.log(`    Exigence désignée      ${exigence ?? '?'}`);
  if (nonSignee) {
    avertissement([
      'application non signée : compilée sans certificat, Tauri ne l’a pas signée.',
      'Elle se lance sur ce Mac, mais le trousseau ne reconnaîtra pas la version suivante.',
      `Certificat « ${DEFAULT_IDENTITY} » à créer une fois : ${DOC}.`,
    ]);
    return false;
  }
  if (integrite.status !== 0) {
    console.error((integrite.stderr || integrite.stdout).trim());
    return false;
  }
  if (stable) {
    console.log(
      '    → signature stable : les versions signées par ce certificat gardent l’accès au trousseau.',
    );
  } else {
    avertissement([
      'signature propre à cette compilation (cdhash) : le trousseau ne reconnaîtra pas la version suivante.',
    ]);
  }
  return stable;
}

if (options.aide) {
  console.log(
    'npm run app:build:macos [-- --exiger-signature] [-- -- <arguments de tauri build>] · npm run macos:check',
  );
  process.exit(0);
}

if (process.platform !== 'darwin') {
  if (options.avertir) process.exit(0);
  console.error('Ce script compile pour macOS : lancez-le sur un Mac (Apple Silicon).');
  process.exit(1);
}

const choix = identite();

if (options.avertir) {
  if (choix?.error) avertissement([choix.error]);
  else if (choix?.source === 'env') etape(`Signature du code : ${choix.label}`);
  else if (choix) {
    avertissement([
      `certificat « ${DEFAULT_IDENTITY} » trouvé, mais APPLE_SIGNING_IDENTITY n’est pas définie : tauri build ne signera pas.`,
      'Compilez par `npm run app:build:macos`, ou avant `npm run publication` :',
      `export APPLE_SIGNING_IDENTITY=${choix.identity}`,
    ]);
  } else sansCertificat();
  process.exit(0);
}

if (options.verifier) {
  const application = positionals[0] ? path.resolve(positionals[0]) : APPLICATION;
  process.exit(verifier(application) || !options['exiger-signature'] ? 0 : 1);
}

if (choix?.error) {
  console.error(`ERREUR : ${choix.error}`);
  process.exit(1);
}
const env = { ...process.env };
if (choix) {
  etape(`Signature du code : ${choix.label}`);
  env.APPLE_SIGNING_IDENTITY = choix.identity;
} else if (options['exiger-signature']) {
  console.error(`ERREUR : aucun certificat de signature (${DOC}).`);
  process.exit(1);
} else {
  sansCertificat();
}

etape(`tauri build --target ${CIBLE}`);
const build = spawnSync('npx', ['tauri', 'build', '--target', CIBLE, ...positionals], {
  cwd: racine,
  env,
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(build.status ?? 1);
const stable = verifier(APPLICATION);
if (!stable && options['exiger-signature']) process.exit(1);
