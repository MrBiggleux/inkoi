#!/usr/bin/env node
/**
 * Droits et protections du dépôt : l'auteur est le seul à pouvoir y contribuer
 * (docs/GITHUB.md, « Passage en public »).
 *
 *   node scripts/github/protection.mjs --dry-run   # bilan, sans rien écrire
 *   node scripts/github/protection.mjs             # applique ce qui manque
 *
 * Chaque réglage est lu d'abord et n'est écrit que s'il s'écarte de ce qui est voulu : relancer
 * le script sur un dépôt en règle n'écrit rien. Un ruleset se retrouve par son nom. Les accès
 * (collaborateurs, clés, secrets) sont affichés, jamais retirés.
 *
 * Certains réglages n'existent que sur un dépôt public et sont sautés sur un dépôt privé.
 *
 * Demande GitHub CLI (`gh`) connecté avec le compte de l'auteur, portée `repo`.
 */
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { depotGitHub } from '../lib/github.mjs';
import { RULESETS, ecarts } from '../lib/protection.mjs';

const { values: options } = parseArgs({
  options: { 'dry-run': { type: 'boolean', default: false }, repo: { type: 'string' } },
});
const SIMULATION = options['dry-run'];

function depotParDefaut() {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' });
    return depotGitHub(url) ?? 'MrBiggleux/inkoi';
  } catch {
    return 'MrBiggleux/inkoi';
  }
}

const DEPOT = options.repo ?? depotParDefaut();
let echecs = 0;
let aFaire = 0;

function api(methode, chemin, corps) {
  const args = ['api', '-X', methode, `repos/${DEPOT}${chemin}`];
  if (corps) args.push('--input', '-');
  const sortie = execFileSync('gh', args, {
    input: corps ? JSON.stringify(corps) : undefined,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return sortie.trim() ? JSON.parse(sortie) : null;
}

const raison = (erreur) => String(erreur.stderr || erreur.message).trim();

/** Une écriture refusée n'empêche pas les suivantes ; elle est signalée, et le script finit en échec. */
function ecrire(nom, methode, chemin, corps) {
  if (SIMULATION) {
    aFaire += 1;
    console.log(`  [simulation] ${nom}`);
    return;
  }
  try {
    api(methode, chemin, corps);
    console.log(`  ✓ ${nom}`);
  } catch (erreur) {
    echecs += 1;
    console.error(`  ✗ ${nom} : ${raison(erreur)}`);
  }
}

/**
 * Lit un réglage et ne l'écrit que s'il n'est pas en place. Une lecture qui échoue (GitHub répond
 * 404 pour une alerte désactivée) vaut « pas en place ».
 */
function assurer(nom, enPlace, methode, chemin, corps) {
  let fait = false;
  try {
    fait = enPlace();
  } catch {
    fait = false;
  }
  if (fait) console.log(`  = ${nom}`);
  else ecrire(nom, methode, chemin, corps);
}

function afficher(nom, chemin, extraire) {
  try {
    const valeurs = extraire(api('GET', chemin));
    console.log(`  ${nom} : ${valeurs.length ? valeurs.join(', ') : 'aucun'}`);
  } catch (erreur) {
    echecs += 1;
    console.error(`  ✗ ${nom}, lecture impossible : ${raison(erreur)}`);
  }
}

const depot = api('GET', '');
const PUBLIC = depot.visibility === 'public';
console.log(`${DEPOT} (${PUBLIC ? 'public' : 'privé'})`);

console.log('\nAccès à relire :');
afficher('Collaborateurs', '/collaborators?per_page=100', (l) =>
  l.map((c) => `${c.login} (${c.role_name})`),
);
afficher('Invitations en attente', '/invitations', (l) =>
  l.map((i) => i.invitee?.login ?? i.email ?? `n° ${i.id}`),
);
afficher('Clés de déploiement', '/keys', (l) =>
  l.map((c) => `${c.title} (${c.read_only ? 'lecture' : 'écriture'})`),
);
afficher('Webhooks', '/hooks', (l) => l.map((h) => new URL(h.config.url).host));
afficher('Secrets du dépôt (à ranger dans « publication »)', '/actions/secrets', (r) =>
  r.secrets.map((s) => s.name),
);
afficher('Environnements', '/environments', (r) =>
  r.environments.map(
    (e) =>
      `${e.name} (${e.deployment_branch_policy ? 'branches limitées' : 'toutes les branches'})`,
  ),
);

console.log('\nRulesets (« = » : déjà en place) :');
try {
  const existants = api('GET', '/rulesets?per_page=100');
  for (const regles of RULESETS) {
    const id = existants.find((r) => r.name === regles.name)?.id;
    if (!id) {
      ecrire(`${regles.name} (création)`, 'POST', '/rulesets', regles);
      continue;
    }
    // La liste ne donne que les noms : le détail se lit ruleset par ruleset.
    const differences = ecarts(regles, api('GET', `/rulesets/${id}`));
    if (differences.length === 0) console.log(`  = ${regles.name}`);
    else {
      const nom = `${regles.name} (mise à jour : ${differences.join(', ')})`;
      ecrire(nom, 'PUT', `/rulesets/${id}`, regles);
    }
  }
  const voulus = new Set(RULESETS.map((regles) => regles.name));
  const inconnus = existants.filter((r) => !voulus.has(r.name)).map((r) => r.name);
  if (inconnus.length) console.log(`  À relire, absents du script : ${inconnus.join(' ; ')}`);
} catch (erreur) {
  echecs += 1;
  console.error(`  ✗ Lecture des rulesets impossible : ${raison(erreur)}`);
}

console.log('\nDroits et sécurité :');
assurer(
  'Pull requests réservées aux collaborateurs',
  () => depot.pull_request_creation_policy === 'collaborators_only',
  'PATCH',
  '',
  { pull_request_creation_policy: 'collaborators_only' },
);
// Chaque workflow déclare ses droits. L'accord donné à Actions pour ouvrir des PR sert à
// release-please et à la synchronisation du backlog.
const JETON = { default_workflow_permissions: 'read', can_approve_pull_request_reviews: true };
assurer(
  'Jeton des workflows en lecture par défaut',
  () => ecarts(JETON, api('GET', '/actions/permissions/workflow')).length === 0,
  'PUT',
  '/actions/permissions/workflow',
  JETON,
);
assurer(
  'Alertes Dependabot',
  // 204 sans contenu quand elles sont actives, 404 sinon.
  () => api('GET', '/vulnerability-alerts') === null,
  'PUT',
  '/vulnerability-alerts',
);
assurer(
  'Correctifs de sécurité Dependabot',
  () => api('GET', '/automated-security-fixes').enabled === true,
  'PUT',
  '/automated-security-fixes',
);

if (PUBLIC) {
  const FORKS = { approval_policy: 'all_external_contributors' };
  assurer(
    'Workflows des forks : accord pour tout contributeur externe',
    () =>
      ecarts(FORKS, api('GET', '/actions/permissions/fork-pr-contributor-approval')).length === 0,
    'PUT',
    '/actions/permissions/fork-pr-contributor-approval',
    FORKS,
  );
  assurer(
    'Signalement privé des failles',
    () => api('GET', '/private-vulnerability-reporting').enabled === true,
    'PUT',
    '/private-vulnerability-reporting',
  );
  const SECRETS = {
    security_and_analysis: {
      secret_scanning: { status: 'enabled' },
      secret_scanning_push_protection: { status: 'enabled' },
    },
  };
  assurer(
    'Analyse des secrets et protection au push',
    () => ecarts(SECRETS, depot).length === 0,
    'PATCH',
    '',
    SECRETS,
  );
  assurer(
    'CodeQL (réglage par défaut)',
    () => api('GET', '/code-scanning/default-setup').state === 'configured',
    'PATCH',
    '/code-scanning/default-setup',
    // Sans liste de langages : GitHub analyse ceux qu'il trouve dans le dépôt.
    { state: 'configured' },
  );
} else {
  console.log('  Dépôt privé : relancer ce script juste après l’ouverture pour les accords des');
  console.log('  forks, le signalement des failles, l’analyse des secrets et CodeQL.');
}

if (SIMULATION) {
  console.log(
    aFaire ? `\n${aFaire} réglage(s) à écrire.` : '\nRien à écrire : le dépôt est en règle.',
  );
}
if (echecs) {
  console.error(`\n${echecs} point(s) en échec, à régler dans Settings.`);
  process.exitCode = 1;
}
