#!/usr/bin/env node
/**
 * Synchronise le backlog et les issues de GitHub (#213), dans le sens inverse de bootstrap.mjs :
 *
 * - ferme les épiques dont toutes les sous-issues sont fermées (seule fermeture automatique) ;
 * - repère les issues probablement traitées mais ouvertes, sans les fermer ;
 * - repère les écarts avec `backlog.mjs` : issues absentes, numéros manquants ou inconnus ;
 * - avec `--pr`, ouvre ou met à jour la PR « chore(backlog): synchronisation » qui reporte les
 *   issues manquantes (texte libre `corps`) dans `backlog.mjs` et `docs/ROADMAP.md` ;
 * - tient à jour l'issue « Backlog : à vérifier » (fermée quand il n'y a rien à vérifier).
 *
 *   node scripts/github/sync.mjs --dry-run      # lit le dépôt et affiche le bilan, sans rien écrire
 *   node scripts/github/sync.mjs [--repo MrBiggleux/inkoi] [--pr]
 *
 * Lancé par `.github/workflows/backlog.yml` (avec `--pr`) à chaque PR fusionnée sur `main`, chaque
 * semaine et à la demande. Demande GitHub CLI (`gh`) connecté, ou `GH_TOKEN` dans une action.
 * `--pr` change de branche dans la copie locale : à lancer sur une copie propre.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  TITRE_SUIVI,
  cleSuivante,
  corpsPr,
  corpsSuivi,
  ecartsBacklog,
  entreeDepuisIssue,
  epiqueDuCorps,
  epiquesAFermer,
  insererDansBacklog,
  insererDansRoadmap,
  issueDeConfiance,
  issuesProbablementTraitees,
} from '../lib/backlogSync.mjs';
import { depotGitHub, verifierBacklog } from '../lib/github.mjs';
import * as backlog from './backlog.mjs';

const RACINE_DU_DEPOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FICHIER_BACKLOG = path.join(RACINE_DU_DEPOT, 'scripts/github/backlog.mjs');
const FICHIER_ROADMAP = path.join(RACINE_DU_DEPOT, 'docs/ROADMAP.md');
/** Branche de la PR de synchronisation, réécrite à chaque passage. */
const BRANCHE = 'backlog/synchronisation';
const TITRE_PR = 'chore(backlog): synchronisation avec GitHub';

const { values: options } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    repo: { type: 'string' },
    pr: { type: 'boolean', default: false },
  },
});
const SIMULATION = options['dry-run'];

const executer = (commande, args, { input } = {}) =>
  execFileSync(commande, args, {
    cwd: RACINE_DU_DEPOT,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  });

/** Lignes JSON produites par `gh api --jq '… | @json'`. */
const lignes = (args) =>
  executer('gh', args)
    .split('\n')
    .filter(Boolean)
    .map((ligne) => JSON.parse(ligne));

/** Appel REST qui écrit ; seulement affiché en simulation. */
function ecrire(methode, chemin, corps) {
  if (SIMULATION) {
    console.log(`  [simulation] ${methode} ${chemin}`);
    return null;
  }
  const sortie = executer('gh', ['api', '-X', methode, chemin, '--input', '-'], {
    input: JSON.stringify(corps),
  });
  return sortie.trim() ? JSON.parse(sortie) : null;
}

function depotParDefaut() {
  try {
    return depotGitHub(executer('git', ['remote', 'get-url', 'origin'])) ?? 'MrBiggleux/inkoi';
  } catch {
    return 'MrBiggleux/inkoi';
  }
}

const DEPOT = options.repo ?? process.env.GITHUB_REPOSITORY ?? depotParDefaut();

function lireDepot() {
  const issues = lignes([
    'api',
    '--paginate',
    `repos/${DEPOT}/issues?state=all&per_page=100`,
    '--jq',
    '.[] | select(.pull_request | not) | {number, title, body, state, auteur: .user.login, association: .author_association, labels: [.labels[].name]} | @json',
  ]);
  const prs = lignes([
    'api',
    '--paginate',
    `repos/${DEPOT}/pulls?state=closed&per_page=100`,
    '--jq',
    '.[] | select(.merged_at) | {number, title, body, headRef: .head.ref, baseRef: .base.ref, mergedAt: .merged_at} | @json',
  ]);
  const defaut = executer('gh', ['api', `repos/${DEPOT}`, '--jq', '.default_branch']).trim();
  // Sous-issues des seules épiques ouvertes : une requête par épique ouverte, pas par issue.
  const sousIssues = new Map(
    issues
      .filter((i) => i.state === 'open' && i.labels.includes('type: epic'))
      .map((epique) => [
        epique.number,
        lignes([
          'api',
          '--paginate',
          `repos/${DEPOT}/issues/${epique.number}/sub_issues?per_page=100`,
          '--jq',
          '.[] | {number, state} | @json',
        ]),
      ]),
  );
  return { issues, prs, defaut, sousIssues };
}

function fermerEpiques(epiques) {
  for (const epique of epiques) {
    ecrire('POST', `repos/${DEPOT}/issues/${epique.number}/comments`, {
      body: 'Toutes les sous-issues de cette épique sont fermées : fermeture automatique par `scripts/github/sync.mjs` (#213). La rouvrir si une sous-issue reste à faire.',
    });
    ecrire('PATCH', `repos/${DEPOT}/issues/${epique.number}`, {
      state: 'closed',
      state_reason: 'completed',
    });
    epique.state = 'closed';
    console.log(`Épique fermée : #${epique.number} ${epique.title}`);
  }
}

/** Entrées à ajouter au backlog, avec des clés suivies (deux issues d'une même épique). */
function entreesManquantes(absentes) {
  const travail = [...backlog.issues];
  const entrees = [];
  for (const issue of absentes) {
    const epique = backlog.epiques.find((e) => e.numero === epiqueDuCorps(issue.body));
    if (!epique || issue.labels.includes('type: epic')) continue;
    const cle = cleSuivante(epique.cle, travail);
    const entree = entreeDepuisIssue(issue, backlog, cle);
    if (!entree) continue;
    travail.push({ cle, epique: epique.cle });
    entrees.push(entree);
  }
  return entrees;
}

/** PR de synchronisation ouverte (la plus récente), ou `null`. */
function prOuverte() {
  const proprietaire = DEPOT.split('/')[0];
  return (
    lignes([
      'api',
      `repos/${DEPOT}/pulls?state=open&head=${proprietaire}:${BRANCHE}`,
      '--jq',
      '.[] | {number} | @json',
    ])[0]?.number ?? null
  );
}

/**
 * Écrit les entrées dans backlog.mjs et ROADMAP.md, les vérifie, puis pousse la branche et
 * ouvre (ou met à jour) la PR. Renvoie son numéro, ou `null`.
 */
async function synchroniserFichiers({ entrees, numeros, defaut }) {
  const ouverte = SIMULATION || !options.pr ? null : prOuverte();
  if (!entrees.length && !numeros.length) {
    if (ouverte) {
      ecrire('POST', `repos/${DEPOT}/issues/${ouverte}/comments`, {
        body: 'Le backlog est déjà à jour : PR fermée par `scripts/github/sync.mjs`.',
      });
      ecrire('PATCH', `repos/${DEPOT}/pulls/${ouverte}`, { state: 'closed' });
    }
    return null;
  }
  for (const e of entrees) console.log(`À reporter : #${e.numero} → ${e.cle}`);
  for (const n of numeros) console.log(`Numéro à reporter : ${n.cle} → #${n.numero}`);
  if (SIMULATION || !options.pr) return null;

  executer('git', ['checkout', '-B', BRANCHE, `origin/${defaut}`]);
  const backlogMis = insererDansBacklog(readFileSync(FICHIER_BACKLOG, 'utf8'), {
    entrees,
    numeros,
  });
  const { markdown, oubliees } = insererDansRoadmap(readFileSync(FICHIER_ROADMAP, 'utf8'), entrees);
  writeFileSync(FICHIER_BACKLOG, backlogMis);
  writeFileSync(FICHIER_ROADMAP, markdown);
  try {
    // L'action installe Prettier à part (`PRETTIER`) ; en local, celui du projet.
    const prettier = process.env.PRETTIER;
    executer(prettier ?? 'npx', [
      ...(prettier ? [] : ['--no-install', 'prettier']),
      '--write',
      FICHIER_BACKLOG,
      FICHIER_ROADMAP,
    ]);
  } catch {
    console.warn('Prettier indisponible : fichiers laissés tels quels.');
  }
  // Le backlog modifié doit rester valide (clés, titres, numéros uniques, références connues).
  const relu = await import(`${pathToFileURL(FICHIER_BACKLOG).href}?t=${Date.now()}`);
  const erreurs = verifierBacklog(relu);
  if (erreurs.length)
    throw new Error(`backlog.mjs invalide après report :\n- ${erreurs.join('\n- ')}`);

  executer('git', ['add', FICHIER_BACKLOG, FICHIER_ROADMAP]);
  executer('git', [
    '-c',
    'user.name=github-actions[bot]',
    '-c',
    'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit',
    '-m',
    `${TITRE_PR}\n\nRefs #213`,
  ]);
  executer('git', ['push', '--force', 'origin', BRANCHE]);
  const corps = corpsPr({ entrees, numeros, oubliees });
  if (ouverte) {
    ecrire('PATCH', `repos/${DEPOT}/pulls/${ouverte}`, { body: corps });
    return ouverte;
  }
  const creee = ecrire('POST', `repos/${DEPOT}/pulls`, {
    title: TITRE_PR,
    head: BRANCHE,
    base: defaut,
    body: corps,
  });
  return creee?.number ?? null;
}

/** Réécrit l'issue de suivi, la rouvre au besoin, ou la ferme s'il n'y a rien à vérifier. */
function mettreAJourSuivi(issues, corps) {
  const existantes = issues.filter((i) => i.title === TITRE_SUIVI && issueDeConfiance(i));
  const suivi = existantes.find((i) => i.state === 'open') ?? existantes[0];
  if (!corps) {
    if (suivi?.state === 'open') {
      ecrire('PATCH', `repos/${DEPOT}/issues/${suivi.number}`, {
        body: 'Rien à vérifier : backlog et issues sont synchronisés.',
        state: 'closed',
        state_reason: 'completed',
      });
      console.log(`Suivi : rien à vérifier, #${suivi.number} fermée.`);
    }
    return;
  }
  if (!suivi) {
    const creee = ecrire('POST', `repos/${DEPOT}/issues`, {
      title: TITRE_SUIVI,
      body: corps,
      labels: ['type: chore', 'area: ci'],
    });
    if (creee) epingler(creee.number);
    console.log(`Suivi : #${creee?.number ?? '(à créer)'} créée.`);
    return;
  }
  if (suivi.state === 'open' && (suivi.body ?? '').trim() === corps.trim()) return;
  ecrire('PATCH', `repos/${DEPOT}/issues/${suivi.number}`, { body: corps, state: 'open' });
  if (suivi.state !== 'open') epingler(suivi.number);
  console.log(`Suivi : #${suivi.number} mise à jour.`);
}

/** Épingle l'issue de suivi (GraphQL) ; sans conséquence si ce n'est pas possible. */
function epingler(numero) {
  if (SIMULATION) return;
  try {
    executer('gh', ['issue', 'pin', String(numero), '--repo', DEPOT]);
  } catch {
    console.warn(`Épinglage de #${numero} impossible (GraphQL indisponible ?).`);
  }
}

async function main() {
  console.log(`${SIMULATION ? '[simulation] ' : ''}Synchronisation du backlog de ${DEPOT}`);
  const { issues, prs, defaut, sousIssues } = lireDepot();

  const fermees = epiquesAFermer(issues, sousIssues);
  fermerEpiques(fermees);

  const traitees = issuesProbablementTraitees({ issues, prs, defaut });
  const ecarts = ecartsBacklog({ issues, backlog });
  const entrees = entreesManquantes(ecarts.absentes);
  const reportees = new Set(entrees.map((e) => e.numero));
  const pr = await synchroniserFichiers({ entrees, numeros: ecarts.sansNumero, defaut });
  // À reporter à la main : sans épique connue (ouvertes seulement), ou toutes sans PR.
  const nonReportees = ecarts.absentes.filter((i) =>
    reportees.has(i.number) ? pr === null : i.state === 'open',
  );

  const corps = corpsSuivi({ fermees, traitees, ecarts, nonReportees, pr });
  mettreAJourSuivi(issues, corps);

  const bilan = [
    `Épiques fermées : ${fermees.length}`,
    `Issues probablement traitées, encore ouvertes : ${traitees.length}`,
    `Issues à reporter dans le backlog : ${entrees.length} (+ ${ecarts.sansNumero.length} numéro(s))${pr ? ` → PR #${pr}` : ''}`,
    `Issues absentes du backlog, à reporter à la main : ${nonReportees.length}`,
    `Numéros du backlog introuvables : ${ecarts.numerosInconnus.length}`,
  ];
  console.log(bilan.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Synchronisation du backlog\n\n${bilan.map((l) => `- ${l}`).join('\n')}\n`,
    );
  if (SIMULATION && corps) console.log(`\n--- Issue « ${TITRE_SUIVI} » ---\n${corps}`);
}

await main();
