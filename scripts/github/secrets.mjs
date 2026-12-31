#!/usr/bin/env node
/**
 * Secrets de publication d'Inkoi sur GitHub (docs/SIGNATURE.md, § 6).
 *
 * `release.yml` signe les mises à jour avec deux secrets, rangés dans l'environnement `publication`
 * (pas dans les secrets du dépôt : seul le job de compilation les lit) :
 *
 * - `TAURI_SIGNING_PRIVATE_KEY` : le contenu de `~/.tauri/inkoi-updates.key` ;
 * - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` : son mot de passe.
 *
 * Un secret ne se relit pas une fois enregistré : une erreur ne se verrait qu'à la publication, après
 * une compilation. Ce script vérifie donc d'abord, sur le poste, que le mot de passe ouvre la clé et
 * que la clé est celle de `src-tauri/updates.pub`, puis enregistre exactement ce qu'il a vérifié.
 *
 *   node scripts/github/secrets.mjs --etat      ce qui est en place (noms et dates, jamais de valeur)
 *   node scripts/github/secrets.mjs --a-blanc   vérifie la clé et le mot de passe, n'enregistre rien
 *   node scripts/github/secrets.mjs             vérifie, puis enregistre les deux secrets
 *
 *   --repo <propriétaire/dépôt>   dépôt visé (par défaut MrBiggleux/inkoi)
 *   --cle <fichier>               clé privée (par défaut ~/.tauri/inkoi-updates.key)
 *   --cle-publique <fichier>      clé publique (par défaut src-tauri/updates.pub)
 *
 * Le mot de passe se tape sans s'afficher ; ni lui ni la clé ne passent par l'écran, par une ligne de
 * commande ou par l'historique du terminal. Ils ne quittent le poste que vers `gh secret set`, qui les
 * chiffre pour GitHub. Le script ne crée ni l'environnement ni aucune clé, et ne touche à aucun autre
 * réglage du dépôt. Il demande `gh` connecté (`gh auth status`) et `npm ci` fait.
 */
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { identifiantDeCle, memeCle } from '../lib/minisign.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ENVIRONNEMENT = 'publication';
const CLE = 'TAURI_SIGNING_PRIVATE_KEY';
const MOT_DE_PASSE = 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD';
/** Signature du code et notarisation sous macOS : facultatifs, saisis à la main (docs/SIGNATURE.md, § 6). */
const FACULTATIFS = [
  'APPLE_CERTIFICATE',
  'APPLE_CERTIFICATE_PASSWORD',
  'APPLE_API_ISSUER',
  'APPLE_API_KEY',
  'APPLE_API_KEY_P8',
];

const { values: options } = parseArgs({
  options: {
    etat: { type: 'boolean', default: false },
    'a-blanc': { type: 'boolean', default: false },
    repo: { type: 'string', default: 'MrBiggleux/inkoi' },
    cle: { type: 'string', default: path.join(homedir(), '.tauri', 'inkoi-updates.key') },
    'cle-publique': { type: 'string', default: path.join(RACINE, 'src-tauri', 'updates.pub') },
  },
});
const DEPOT = options.repo;

const dire = (texte = '') => process.stdout.write(`${texte}\n`);
/** Chemin relatif à la racine pour un fichier du dépôt, complet pour un autre. */
const chemin = (fichier) => {
  const relatif = path.relative(RACINE, path.resolve(fichier));
  return relatif.startsWith('..') ? path.resolve(fichier) : relatif;
};
/** Arrête le script par une exception, pour que les `finally` fassent leur ménage. */
function echec(texte) {
  throw new Error(texte);
}

/** Lance `gh` et rend sa sortie ; `null` s'il échoue (l'appelant décide quoi en dire). */
function gh(args) {
  const resultat = spawnSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (resultat.error)
    echec(`gh est introuvable (${resultat.error.message}). L'installer : https://cli.github.com`);
  return resultat.status === 0 ? resultat.stdout : null;
}

const jsonGh = (args) => {
  const sortie = gh(args);
  return sortie === null ? null : JSON.parse(sortie || '[]');
};

/** Noms et dates des secrets d'une portée ; `null` quand GitHub refuse la lecture. */
const secrets = (portee) =>
  jsonGh(['secret', 'list', '--repo', DEPOT, ...portee, '--json', 'name,updatedAt']);

function verifierAcces() {
  if (gh(['auth', 'status']) === null) echec('gh n’est pas connecté : lancer `gh auth login`.');
  if (gh(['api', `repos/${DEPOT}/environments/${ENVIRONNEMENT}`]) === null) {
    echec(
      `l'environnement « ${ENVIRONNEMENT} » de ${DEPOT} est introuvable ou illisible.\n` +
        'Le créer d’abord : Settings › Environments (docs/SIGNATURE.md, § 6).',
    );
  }
}

// --- État -------------------------------------------------------------------------------------

function afficherEtat() {
  verifierAcces();
  const jour = (date) => new Date(date).toISOString().slice(0, 10);
  const publication = secrets(['--env', ENVIRONNEMENT]) ?? [];
  const depot = secrets([]) ?? [];
  const dependabot = secrets(['--app', 'dependabot']) ?? [];
  const trouve = (liste, nom) => liste.find((secret) => secret.name === nom);

  dire(`Dépôt : ${DEPOT}`);
  dire(`\nEnvironnement « ${ENVIRONNEMENT} » (lu par le job de compilation de release.yml)`);
  for (const nom of [CLE, MOT_DE_PASSE]) {
    const secret = trouve(publication, nom);
    dire(
      `  ${secret ? '✓' : '✗'} ${nom}${secret ? `  (enregistré le ${jour(secret.updatedAt)})` : '  manque'}`,
    );
  }
  for (const nom of FACULTATIFS) {
    const secret = trouve(publication, nom);
    dire(
      `  ${secret ? '✓' : '·'} ${nom}${secret ? `  (enregistré le ${jour(secret.updatedAt)})` : '  facultatif, absent'}`,
    );
  }

  const enTrop = depot.filter((secret) =>
    [CLE, MOT_DE_PASSE, ...FACULTATIFS].includes(secret.name),
  );
  const autres = depot.filter((secret) => !enTrop.includes(secret));
  dire('\nSecrets du dépôt (lisibles par tous ses workflows)');
  if (depot.length === 0) dire('  aucun, comme attendu');
  for (const secret of enTrop) {
    dire(`  ! ${secret.name} : à supprimer, sa place est dans l'environnement`);
    dire(`      gh secret delete ${secret.name} --repo ${DEPOT}`);
  }
  for (const secret of autres) dire(`  · ${secret.name}  (aucun workflow d'Inkoi ne le demande)`);

  dire('\nSecrets de Dependabot');
  dire(
    dependabot.length === 0
      ? '  aucun, comme attendu'
      : dependabot.map((s) => `  · ${s.name}`).join('\n'),
  );

  const variables = jsonGh(['variable', 'list', '--repo', DEPOT, '--json', 'name,value']) ?? [];
  const locale = variables.find((variable) => variable.name === 'PUBLICATION_LOCALE');
  dire('\nVariable PUBLICATION_LOCALE');
  dire(
    locale?.value === 'true'
      ? '  true : release.yml ne compile rien de lui-même, les secrets ne servent qu’à un lancement manuel'
      : '  absente : release.yml compile et signe à chaque version',
  );

  const actions = jsonGh(['api', `repos/${DEPOT}/actions/permissions`]);
  dire('\nGitHub Actions');
  dire(
    actions === null
      ? '  état illisible'
      : actions.enabled
        ? '  actif'
        : '  suspendu : aucun workflow ne part',
  );

  const manquants = [CLE, MOT_DE_PASSE].filter((nom) => !trouve(publication, nom));
  dire(
    manquants.length === 0 && enTrop.length === 0
      ? '\nTout est en place pour signer les mises à jour.'
      : `\nReste à faire : ${[...manquants.map((nom) => `enregistrer ${nom}`), ...enTrop.map((s) => `supprimer ${s.name} du dépôt`)].join(', ')}.`,
  );
}

// --- Saisie -----------------------------------------------------------------------------------

/** Demande une valeur sans l'afficher. Hors terminal (essais), lit la première ligne de l'entrée. */
function demanderSansAfficher(question) {
  const { stdin, stderr } = process;
  stderr.write(question);
  return new Promise((resolve, reject) => {
    stdin.setEncoding('utf8');
    if (!stdin.isTTY) {
      let recu = '';
      stdin.on('data', (morceau) => (recu += morceau));
      stdin.on('end', () => {
        stderr.write('\n');
        resolve(recu.split(/\r?\n/)[0]);
      });
      return;
    }
    let valeur = '';
    const finir = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', surFrappe);
      stderr.write('\n');
    };
    function surFrappe(morceau) {
      for (const touche of morceau) {
        if (touche === '\r' || touche === '\n' || touche === '\u0004') {
          finir();
          return resolve(valeur);
        }
        if (touche === '\u0003') {
          finir();
          return reject(new Error('annulé'));
        }
        if (touche === '\u007f' || touche === '\b') valeur = valeur.slice(0, -1);
        else valeur += touche;
      }
    }
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', surFrappe);
  });
}

// --- Vérification sur le poste ----------------------------------------------------------------

/**
 * Signe un fichier d'essai comme le fera `release.yml` et compare la signature à la clé publique.
 * Le mot de passe passe par l'environnement du processus, jamais par ses arguments.
 */
function verifierCle(motDePasse) {
  const tauri = path.join(RACINE, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  if (!existsSync(tauri)) echec('la CLI de Tauri manque : lancer `npm ci` à la racine du dépôt.');
  const dossier = mkdtempSync(path.join(tmpdir(), 'inkoi-secrets-'));
  try {
    const essai = path.join(dossier, 'essai.txt');
    writeFileSync(essai, 'inkoi\n');
    const environnement = { ...process.env };
    delete environnement[CLE];
    const signe = spawnSync(process.execPath, [tauri, 'signer', 'sign', essai], {
      cwd: dossier,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...environnement,
        TAURI_SIGNING_PRIVATE_KEY_PATH: options.cle,
        [MOT_DE_PASSE]: motDePasse,
      },
    });
    if (signe.status !== 0 || !existsSync(`${essai}.sig`)) {
      const raison = (signe.stderr || signe.stdout || '').trim().split('\n').slice(-3).join('\n  ');
      echec(
        `la clé n'a pas pu signer : mot de passe refusé, ou fichier de clé illisible.\n  ${raison}`,
      );
    }
    const publique = readFileSync(options['cle-publique'], 'utf8');
    const signature = readFileSync(`${essai}.sig`, 'utf8');
    if (!memeCle(publique, signature)) {
      echec(
        `cette clé privée n'est pas celle de ${chemin(options['cle-publique'])}.\n` +
          `  clé publique du dépôt : ${identifiantDeCle(publique) ?? 'illisible'}\n` +
          `  clé qui vient de signer : ${identifiantDeCle(signature) ?? 'illisible'}\n` +
          'Les applications installées refuseraient les versions signées avec elle.',
      );
    }
    return identifiantDeCle(publique);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

// --- Enregistrement ---------------------------------------------------------------------------

/** Enregistre un secret de l'environnement ; la valeur arrive par l'entrée de `gh`, jamais en argument. */
function enregistrer(nom, entree) {
  const resultat = spawnSync(
    'gh',
    ['secret', 'set', nom, '--env', ENVIRONNEMENT, '--repo', DEPOT],
    {
      encoding: 'utf8',
      ...entree,
    },
  );
  if (resultat.status !== 0)
    echec(`${nom} n'a pas été enregistré.\n  ${(resultat.stderr || '').trim()}`);
  dire(`  ✓ ${nom}`);
}

async function preparer() {
  const aBlanc = options['a-blanc'];
  for (const [fichier, quoi] of [
    [options.cle, 'clé privée'],
    [options['cle-publique'], 'clé publique'],
  ]) {
    if (!existsSync(fichier) || statSync(fichier).size === 0)
      echec(`${quoi} introuvable ou vide : ${fichier}`);
  }
  if (!aBlanc) verifierAcces();

  dire(`Clé privée   : ${options.cle}`);
  dire(`Clé publique : ${chemin(options['cle-publique'])}`);
  dire(
    aBlanc
      ? 'À blanc : rien ne sera enregistré.'
      : `Cible        : environnement « ${ENVIRONNEMENT} » de ${DEPOT}`,
  );
  dire();

  const motDePasse = await demanderSansAfficher('Mot de passe de la clé (il ne s’affiche pas) : ');
  const identifiant = verifierCle(motDePasse);
  dire(`✓ Le mot de passe ouvre la clé, et la clé est celle du dépôt (${identifiant}).`);

  if (aBlanc) {
    dire('\nÀ blanc : rien n’a été enregistré. Relancer sans --a-blanc pour enregistrer.');
    return;
  }

  dire(`\nEnregistrement dans ${DEPOT}`);
  const descripteur = openSync(options.cle, 'r');
  try {
    enregistrer(CLE, { stdio: [descripteur, 'pipe', 'pipe'] });
  } finally {
    closeSync(descripteur);
  }
  if (motDePasse === '') {
    dire(`  · ${MOT_DE_PASSE} : clé sans mot de passe, rien à enregistrer`);
  } else {
    enregistrer(MOT_DE_PASSE, { input: motDePasse, stdio: ['pipe', 'pipe', 'pipe'] });
  }
  dire();
  afficherEtat();
}

try {
  if (options.etat) afficherEtat();
  else await preparer();
} catch (erreur) {
  process.stderr.write(`\nErreur : ${erreur.message}\n`);
  process.exitCode = 1;
}
