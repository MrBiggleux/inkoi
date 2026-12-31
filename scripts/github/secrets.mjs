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
 * Avec `--apple`, ce sont les secrets de la signature du code macOS et de la notarisation (§ 6 et 7),
 * facultatifs, vérifiés de la même façon avant d'être enregistrés :
 *
 *   node scripts/github/secrets.mjs --apple --certificat Certificat.p12
 *       le certificat seul : `APPLE_CERTIFICATE` (le .p12 en base64) et `APPLE_CERTIFICATE_PASSWORD`
 *   node scripts/github/secrets.mjs --apple --certificat Certificat.p12 --cle-api AuthKey_XXXXXXXXXX.p8
 *       avec la notarisation : `APPLE_API_ISSUER`, `APPLE_API_KEY` et `APPLE_API_KEY_P8` en plus
 *
 *   --identifiant-cle <Key ID>    si le fichier .p8 ne porte plus le nom donné par Apple
 *   --emetteur <Issuer ID>        sinon il est demandé, sans s'afficher
 *   --hors-ligne                  n'interroge pas Apple (`xcrun notarytool history`) pour essayer la clé
 *   --a-blanc                     vérifie tout, n'enregistre rien
 *
 * Vérifié sur le poste : le mot de passe ouvre le .p12, qui contient bien une clé privée ; le
 * certificat n'a pas expiré, et c'est un « Developer ID Application » si l'on notarise ; la clé d'API
 * est une clé P-256, que ses identifiants ont la bonne forme, et qu'Apple l'accepte.
 *
 * Un mot de passe se tape sans s'afficher ; ni lui ni une clé ne passent par l'écran, par une ligne de
 * commande ou par l'historique du terminal. Ils ne quittent le poste que vers `gh secret set`, qui les
 * chiffre pour GitHub. Le script ne crée ni l'environnement, ni clé, ni certificat, ne lit rien dans le
 * trousseau et ne touche à aucun autre réglage du dépôt. Il demande `gh` connecté (`gh auth status`),
 * `npm ci` fait, un vrai terminal pour la saisie, et `openssl` pour lire un .p12.
 */
import { spawnSync } from 'node:child_process';
import { X509Certificate, createPrivateKey } from 'node:crypto';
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
import {
  SECRETS_CERTIFICAT,
  SECRETS_NOTARISATION,
  defautsApple,
  estEmetteur,
  estIdentifiantDeCleApi,
  identifiantDeCleApi,
  jugerCertificat,
} from '../lib/secretsApple.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ENVIRONNEMENT = 'publication';
const CLE = 'TAURI_SIGNING_PRIVATE_KEY';
const MOT_DE_PASSE = 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD';
/** Signature du code et notarisation sous macOS : facultatifs (`--apple`, docs/SIGNATURE.md, § 6). */
const FACULTATIFS = [...SECRETS_CERTIFICAT, ...SECRETS_NOTARISATION];
/** Taille qu'un secret GitHub ne peut pas dépasser. */
const TAILLE_MAX = 48 * 1024;

const { values: options } = parseArgs({
  options: {
    etat: { type: 'boolean', default: false },
    'a-blanc': { type: 'boolean', default: false },
    repo: { type: 'string', default: 'MrBiggleux/inkoi' },
    cle: { type: 'string', default: path.join(homedir(), '.tauri', 'inkoi-updates.key') },
    'cle-publique': { type: 'string', default: path.join(RACINE, 'src-tauri', 'updates.pub') },
    apple: { type: 'boolean', default: false },
    certificat: { type: 'string' },
    'cle-api': { type: 'string' },
    'identifiant-cle': { type: 'string' },
    emetteur: { type: 'string' },
    'hors-ligne': { type: 'boolean', default: false },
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
  const reste = [
    ...manquants.map((nom) => `enregistrer ${nom}`),
    ...enTrop.map((secret) => `supprimer ${secret.name} du dépôt`),
    ...defautsApple(publication.map((secret) => secret.name)),
  ];
  const apple = SECRETS_NOTARISATION.every((nom) => trouve(publication, nom))
    ? ', le code macOS et notariser'
    : SECRETS_CERTIFICAT.every((nom) => trouve(publication, nom))
      ? ' et le code macOS (sans notarisation)'
      : '';
  dire(
    reste.length === 0
      ? `\nTout est en place pour signer les mises à jour${apple}.`
      : `\nReste à faire :\n${reste.map((ligne) => `  - ${ligne}`).join('\n')}`,
  );
}

// --- Saisie -----------------------------------------------------------------------------------

/** Hors terminal (essais) : les lignes de l'entrée, lues une fois, une par question. */
let lignesRecues;
function lignesDeLEntree() {
  lignesRecues ??= new Promise((resolve) => {
    let recu = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (morceau) => (recu += morceau));
    process.stdin.on('end', () => resolve(recu.split(/\r?\n/)));
  });
  return lignesRecues;
}

/** Demande une valeur sans l'afficher. Hors terminal (essais), prend la ligne suivante de l'entrée. */
async function demanderSansAfficher(question) {
  const { stdin, stderr } = process;
  stderr.write(question);
  if (!stdin.isTTY) {
    const lignes = await lignesDeLEntree();
    stderr.write('\n');
    return lignes.shift() ?? '';
  }
  return new Promise((resolve, reject) => {
    stdin.setEncoding('utf8');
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

// --- Secrets Apple : vérification sur le poste ------------------------------------------------

/**
 * Ouvre le .p12 avec `openssl` et rend son certificat, sans jamais en sortir la clé privée. Le mot de
 * passe passe par l'environnement du processus. Un .p12 exporté du trousseau est chiffré à l'ancienne :
 * OpenSSL 3 ne le lit qu'avec `-legacy`, la version livrée avec macOS le lit telle quelle.
 */
function ouvrirCertificat(fichier, motDePasse) {
  const programmes = process.platform === 'darwin' ? ['/usr/bin/openssl', 'openssl'] : ['openssl'];
  let present = false;
  let raison = '';
  for (const programme of programmes) {
    for (const ancien of [[], ['-legacy']]) {
      const lancer = (suite) =>
        spawnSync(
          programme,
          ['pkcs12', '-in', fichier, '-passin', 'env:INKOI_P12', ...ancien, ...suite],
          {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, INKOI_P12: motDePasse },
          },
        );
      const certificats = lancer(['-nokeys', '-clcerts']);
      if (certificats.error) break;
      present = true;
      if (certificats.status !== 0) {
        raison = (certificats.stderr || '').trim();
        if (/invalid password|mac verify (error|failure)/i.test(raison)) {
          echec('le mot de passe n’ouvre pas ce .p12.');
        }
        continue;
      }
      const pem = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(
        certificats.stdout,
      );
      const structure = lancer(['-info', '-noout']);
      if (!pem || !/keybag/i.test(`${structure.stderr}${structure.stdout}`)) {
        echec(
          'ce .p12 ne contient pas de certificat avec sa clé privée : il ne peut pas signer.\n' +
            'L’exporter depuis « Mes certificats » dans Trousseaux d’accès, pas depuis « Certificats ».',
        );
      }
      const certificat = new X509Certificate(pem[0]);
      return {
        nom: /^CN=(.+)$/m.exec(certificat.subject)?.[1] ?? certificat.subject,
        expire: new Date(certificat.validTo),
      };
    }
  }
  if (!present)
    echec('openssl est introuvable : il sert à lire le .p12 (il est livré avec macOS).');
  return echec(`ce .p12 n'a pas pu être lu.\n  ${raison.split('\n').slice(-3).join('\n  ')}`);
}

/** La clé d'API est-elle une clé privée P-256, comme celles d'App Store Connect ? */
function verifierCleApi(fichier) {
  let cle;
  try {
    cle = createPrivateKey(readFileSync(fichier, 'utf8'));
  } catch {
    echec(`${fichier} n'est pas une clé privée lisible (fichier .p8 d'App Store Connect attendu).`);
  }
  if (cle.asymmetricKeyType !== 'ec' || cle.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    echec(`${fichier} n'est pas une clé d'API d'App Store Connect (clé P-256 attendue).`);
  }
}

/**
 * Demande à Apple, comme le fera la notarisation, si la clé, son Key ID et l'Issuer ID vont ensemble.
 * Rend ce qui a pu être vérifié. Les deux identifiants passent en arguments de `notarytool` : ce ne
 * sont pas des secrets, la clé reste dans son fichier.
 */
function essayerCleApi({ fichier, identifiant, emetteur }) {
  if (options['hors-ligne']) return 'non essayée auprès d’Apple (--hors-ligne)';
  if (process.platform !== 'darwin')
    return 'non essayée auprès d’Apple (notarytool n’existe que sous macOS)';
  const essai = spawnSync(
    'xcrun',
    ['notarytool', 'history', '--key', fichier, '--key-id', identifiant, '--issuer', emetteur],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 },
  );
  const sortie = `${essai.stderr || ''}${essai.stdout || ''}`.trim();
  if (
    essai.error?.code === 'ENOENT' ||
    /unable to find utility|is not a developer tool/i.test(sortie)
  ) {
    return 'non essayée auprès d’Apple (notarytool manque : installer Xcode)';
  }
  if (essai.status !== 0) {
    echec(
      'Apple n’accepte pas cette clé d’API avec ces identifiants (Issuer ID, Key ID, accès « Developer »).\n' +
        `  ${sortie.split('\n').slice(-4).join('\n  ')}\n` +
        'Sans réseau, relancer avec --hors-ligne : les identifiants ne seront vérifiés que dans leur forme.',
    );
  }
  return 'acceptée par Apple';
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

async function preparerApple() {
  const aBlanc = options['a-blanc'];
  const p12 = options.certificat;
  const p8 = options['cle-api'];
  if (!p12) {
    echec(
      '--apple demande --certificat <fichier.p12>, et --cle-api <AuthKey_….p8> pour notariser.\n' +
        'Le certificat et la notarisation vont ensemble : release.yml refuse une clé d’API sans certificat.',
    );
  }
  for (const [fichier, quoi] of [[p12, 'certificat'], ...(p8 ? [[p8, 'clé d’API']] : [])]) {
    if (!existsSync(fichier) || statSync(fichier).size === 0)
      echec(`${quoi} introuvable ou vide : ${fichier}`);
  }
  const base64 = readFileSync(p12).toString('base64');
  if (base64.length > TAILLE_MAX) {
    echec(
      `ce .p12 est trop gros pour un secret GitHub (${base64.length} octets en base64, ${TAILLE_MAX} au plus).\n` +
        'N’y exporter que le certificat de signature et sa clé, pas tout un trousseau.',
    );
  }
  const identifiant = p8 ? (options['identifiant-cle'] ?? identifiantDeCleApi(p8)) : null;
  if (p8) {
    if (!identifiant) {
      echec(
        `le Key ID ne se lit pas dans le nom de ${path.basename(p8)} (AuthKey_<Key ID>.p8 attendu).\n` +
          'Le donner par --identifiant-cle <Key ID>.',
      );
    }
    if (!estIdentifiantDeCleApi(identifiant)) {
      echec(`« ${identifiant} » n'est pas un Key ID (dix lettres capitales ou chiffres).`);
    }
    verifierCleApi(p8);
  }
  if (!aBlanc) verifierAcces();

  dire(`Certificat   : ${chemin(p12)}`);
  dire(
    p8
      ? `Clé d'API    : ${chemin(p8)} (Key ID ${identifiant})`
      : 'Notarisation : non demandée (pas de --cle-api)',
  );
  dire(
    aBlanc
      ? 'À blanc : rien ne sera enregistré.'
      : `Cible        : environnement « ${ENVIRONNEMENT} » de ${DEPOT}`,
  );
  dire();

  const motDePasse = await demanderSansAfficher('Mot de passe du .p12 (il ne s’affiche pas) : ');
  if (motDePasse === '') {
    echec(
      'un .p12 sans mot de passe ne convient pas : release.yml ignore un certificat dont le mot de passe est vide.\n' +
        'L’exporter de nouveau avec un mot de passe.',
    );
  }
  const certificat = ouvrirCertificat(p12, motDePasse);
  const avis = jugerCertificat(certificat, { notarisation: Boolean(p8) });
  if (avis.erreurs.length > 0) echec(avis.erreurs.join('\n'));
  dire(
    `✓ Le mot de passe ouvre le certificat « ${certificat.nom} », avec sa clé privée, valable jusqu'au ${certificat.expire.toISOString().slice(0, 10)}.`,
  );
  for (const avertissement of avis.avertissements) dire(`! Attention : ${avertissement}`);

  let emetteur = null;
  if (p8) {
    emetteur =
      options.emetteur ??
      (await demanderSansAfficher('Issuer ID d’App Store Connect (il ne s’affiche pas) : '));
    emetteur = emetteur.trim();
    if (!estEmetteur(emetteur)) {
      echec(
        `l'Issuer ID n'a pas la forme attendue (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx, ${emetteur.length} caractères reçus).`,
      );
    }
    dire(
      `✓ Clé d'API ${identifiant} : clé P-256, ${essayerCleApi({ fichier: p8, identifiant, emetteur })}.`,
    );
  }

  if (aBlanc) {
    dire('\nÀ blanc : rien n’a été enregistré. Relancer sans --a-blanc pour enregistrer.');
    return;
  }

  dire(`\nEnregistrement dans ${DEPOT}`);
  const texte = (valeur) => ({ input: valeur, stdio: ['pipe', 'pipe', 'pipe'] });
  enregistrer('APPLE_CERTIFICATE', texte(base64));
  enregistrer('APPLE_CERTIFICATE_PASSWORD', texte(motDePasse));
  if (p8) {
    enregistrer('APPLE_API_ISSUER', texte(emetteur));
    enregistrer('APPLE_API_KEY', texte(identifiant));
    const descripteur = openSync(p8, 'r');
    try {
      enregistrer('APPLE_API_KEY_P8', { stdio: [descripteur, 'pipe', 'pipe'] });
    } finally {
      closeSync(descripteur);
    }
  }
  dire();
  afficherEtat();
}

try {
  if (options.etat) afficherEtat();
  else if (options.apple) await preparerApple();
  else await preparer();
} catch (erreur) {
  process.stderr.write(`\nErreur : ${erreur.message}\n`);
  process.exitCode = 1;
}
