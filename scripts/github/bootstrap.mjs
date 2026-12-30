#!/usr/bin/env node
/**
 * Crée ou met à jour, sans doublon, ce que décrit scripts/github/backlog.mjs : étiquettes,
 * jalons, épiques, sous-issues, rattachements (épique → sous-issues), dépendances natives
 * (« blocked by ») et tableau GitHub Projects. Repris de Kagiryu (ADR 0014).
 *
 *   gh auth refresh -s project            # une fois : le tableau demande la portée `project`
 *   node scripts/github/bootstrap.mjs --dry-run
 *   node scripts/github/bootstrap.mjs [--repo MrBiggleux/inkoi] [--sans-projet] [--update]
 *   node scripts/github/bootstrap.mjs --seulement G1     # ne crée que cette épique et ses issues
 *
 * - `--dry-run` : lit le dépôt mais n'écrit rien ; affiche ce qui serait créé ou modifié.
 * - Une issue est retrouvée par son `numero` (même fermée ou renommée), sinon par son titre :
 *   relancer le script ne crée jamais de doublon. Deux exécutions ne doivent pas se chevaucher
 *   (fichier verrou).
 * - Sans `--update`, une issue qui diffère du backlog (titre, texte, étiquettes manquantes,
 *   jalon) est seulement signalée. Avec `--update`, elle est réécrite : les cases déjà cochées
 *   et la description d'origine (issues de la v0.1) sont gardées, les étiquettes ajoutées à la
 *   main aussi.
 * - Une issue créée par le script reçoit un numéro : le reporter dans backlog.mjs (`numero`).
 * - `--seulement <clé d'épique>` : seules cette épique et ses sous-issues sont créées, rattachées,
 *   liées par leurs dépendances et posées sur le tableau. Les autres éléments sans issue ne sont
 *   pas créés (des lots réalisés sans issue n'en reçoivent pas après coup), les étiquettes ne sont
 *   pas touchées ; les différences des issues existantes restent signalées, et `--update` ne
 *   réécrit que cette épique et ses sous-issues.
 *
 * Demande GitHub CLI (`gh`) connecté avec les portées `repo` et `project`. Les sessions cloud
 * n'ont pas accès à GraphQL : le tableau se crée depuis le poste de l'auteur (docs/GITHUB.md).
 */
import { execFileSync } from 'node:child_process';
import { closeSync, openSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  corpsEpique,
  corpsIssue,
  corpsMisAJour,
  depotGitHub,
  differences,
  etiquettesEpique,
  etiquettesIssue,
  concerne,
  horsBacklog,
  resoudre,
  titreEpique,
  verifierBacklog,
} from '../lib/github.mjs';
import {
  DOC,
  JALON_DE_PHASE,
  PROJET,
  epiques,
  etiquettes,
  gardees,
  issues,
  jalons,
} from './backlog.mjs';

/** Issue de suivi de la roadmap, parente des épiques. */
const RACINE = 1;

const { values: options } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    repo: { type: 'string' },
    'sans-projet': { type: 'boolean', default: false },
    seulement: { type: 'string' },
    update: { type: 'boolean', default: false },
  },
});
const SIMULATION = options['dry-run'];
/** Clé de la seule épique à créer (`--seulement`), sinon tout le backlog. */
const SEULEMENT = options.seulement;

/** Commande `gh` ; une écriture n'est qu'affichée en simulation. */
function gh(args, { input, ecriture = false } = {}) {
  if (SIMULATION && ecriture) {
    console.log(
      `  [simulation] gh ${args.slice(0, 4).join(' ')}${input ? ` ${input.slice(0, 90)}…` : ''}`,
    );
    return '';
  }
  return execFileSync('gh', args, {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

const ghJson = (args, options) => {
  const sortie = gh(args, options);
  return sortie.trim() ? JSON.parse(sortie) : null;
};

/** Lignes JSON produites par `--jq '… | @json'`. */
const ghLignes = (args) =>
  gh(args)
    .split('\n')
    .filter(Boolean)
    .map((ligne) => JSON.parse(ligne));

/** Appel REST qui écrit (`POST`, `PATCH`) avec un corps JSON. */
const ecrire = (methode, chemin, corps) =>
  ghJson(['api', '-X', methode, chemin, '--input', '-'], {
    input: JSON.stringify(corps),
    ecriture: true,
  });

function depotParDefaut() {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' });
    return depotGitHub(url) ?? 'MrBiggleux/inkoi';
  } catch {
    return 'MrBiggleux/inkoi';
  }
}

const DEPOT = options.repo ?? depotParDefaut();
const PROPRIETAIRE = DEPOT.split('/')[0];

/** Empêche deux exécutions simultanées sur ce poste (cause des doublons). */
function verrouiller() {
  const verrou = path.join(tmpdir(), `inkoi-bootstrap-${DEPOT.replace('/', '-')}.lock`);
  try {
    closeSync(openSync(verrou, 'wx'));
  } catch {
    console.error(
      `Une autre exécution est en cours (verrou ${verrou}). Le supprimer s'il est périmé.`,
    );
    process.exit(1);
  }
  process.on('exit', () => {
    try {
      unlinkSync(verrou);
    } catch {
      // Déjà supprimé.
    }
  });
  process.on('SIGINT', () => process.exit(130));
}

function etiquettesDuDepot() {
  const existantes = new Map(
    ghLignes([
      'api',
      '--paginate',
      `repos/${DEPOT}/labels?per_page=100`,
      '--jq',
      '.[] | {name, color, description} | @json',
    ]).map((e) => [e.name, e]),
  );
  if (SEULEMENT) {
    console.log(`Étiquettes : non touchées (--seulement ${SEULEMENT}).`);
    return;
  }
  let changees = 0;
  for (const { nom, couleur, description } of etiquettes) {
    const actuelle = existantes.get(nom);
    if (actuelle && actuelle.color === couleur && (actuelle.description ?? '') === description)
      continue;
    gh(
      [
        'label',
        'create',
        nom,
        '--repo',
        DEPOT,
        '--color',
        couleur,
        '--description',
        description,
        '--force',
      ],
      { ecriture: true },
    );
    changees++;
  }
  console.log(`Étiquettes : ${etiquettes.length}, dont ${changees} créées ou modifiées.`);
}

function jalonsDuDepot() {
  const existants = new Map(
    ghLignes([
      'api',
      '--paginate',
      `repos/${DEPOT}/milestones?state=all&per_page=100`,
      '--jq',
      '.[] | {title, number} | @json',
    ]).map((j) => [j.title, j.number]),
  );
  let crees = 0;
  for (const { titre, description } of jalons) {
    if (existants.has(titre)) continue;
    const cree = ecrire('POST', `repos/${DEPOT}/milestones`, { title: titre, description });
    existants.set(titre, cree?.number ?? null);
    crees++;
  }
  console.log(`Jalons : ${jalons.length}, dont ${crees} créés.`);
  return existants;
}

/**
 * Les issues du dépôt (ouvertes et fermées), par numéro et par titre, sans les reprises de pull
 * requests ni les numéros vides (`horsBacklog`).
 */
function issuesDuDepot() {
  const toutes = ghLignes([
    'api',
    '--paginate',
    `repos/${DEPOT}/issues?state=all&per_page=100`,
    '--jq',
    '.[] | select(.pull_request | not) | {number, id, title, body, html_url, state, labels: [.labels[].name], milestone: .milestone.number} | @json',
  ]).filter((issue) => !horsBacklog(issue));
  const parTitre = new Map();
  for (const issue of toutes) if (!parTitre.has(issue.title)) parTitre.set(issue.title, issue);
  return { parNumero: new Map(toutes.map((i) => [i.number, i])), parTitre };
}

/**
 * Retrouve ou crée l'issue d'un élément du backlog, puis signale ou corrige ses différences.
 * Renvoie l'issue du dépôt (ou une issue simulée) ; `null` pour un élément sans issue que
 * `--seulement` ne demande pas de créer.
 */
function assurerIssue(depot, element, voulue, bilan) {
  const trouvee =
    (element.numero && depot.parNumero.get(element.numero)) || depot.parTitre.get(voulue.title);
  if (element.numero && !depot.parNumero.has(element.numero))
    console.warn(
      `Attention : #${element.numero} (${element.cle}) introuvable, recherche par titre.`,
    );
  if (!trouvee && !concerne(element.cle, SEULEMENT)) {
    bilan.ignorees++;
    return null;
  }
  if (!trouvee) {
    const creee = ecrire('POST', `repos/${DEPOT}/issues`, voulue) ?? {
      number: `${element.cle} (à créer)`,
      title: voulue.title,
      labels: voulue.labels,
    };
    console.log(`Créée : #${creee.number} ${voulue.title}`);
    if (!SIMULATION)
      console.log(`  → reporter « numero: ${creee.number} » pour ${element.cle} dans backlog.mjs`);
    bilan.creees++;
    return creee;
  }
  const champs = differences(trouvee, voulue);
  if (champs.length) {
    bilan.differentes++;
    // Avec `--seulement`, `--update` ne réécrit que l'épique demandée et ses sous-issues.
    if (!options.update || !concerne(element.cle, SEULEMENT)) {
      console.log(`Diffère du backlog (${champs.join(', ')}) : #${trouvee.number} ${voulue.title}`);
    } else {
      const correctif = {};
      if (champs.includes('titre')) correctif.title = voulue.title;
      if (champs.includes('texte')) correctif.body = corpsMisAJour(voulue.body, trouvee.body);
      if (champs.includes('étiquettes'))
        correctif.labels = [...new Set([...trouvee.labels, ...voulue.labels])];
      if (champs.includes('jalon')) correctif.milestone = voulue.milestone;
      ecrire('PATCH', `repos/${DEPOT}/issues/${trouvee.number}`, correctif);
      console.log(`Mise à jour (${champs.join(', ')}) : #${trouvee.number} ${voulue.title}`);
    }
  }
  return trouvee;
}

/** Rattache `enfants` à `parent` (sous-issues), sans toucher à ceux déjà rattachés. */
function rattacher(parent, enfants) {
  if (typeof parent.number !== 'number') return;
  const deja = new Set(
    ghLignes([
      'api',
      '--paginate',
      `repos/${DEPOT}/issues/${parent.number}/sub_issues?per_page=100`,
      '--jq',
      '.[] | .number | @json',
    ]),
  );
  for (const enfant of enfants) {
    if (typeof enfant.number !== 'number' || deja.has(enfant.number)) continue;
    ecrire('POST', `repos/${DEPOT}/issues/${parent.number}/sub_issues`, {
      sub_issue_id: enfant.id,
      replace_parent: true,
    });
    console.log(`Rattachée : #${enfant.number} sous #${parent.number}`);
  }
}

/** Dépendances natives (« blocked by ») ; ignorées si l'API n'est pas disponible. */
function bloquer(issue, bloquantes) {
  if (typeof issue.number !== 'number' || !bloquantes.length) return;
  let deja;
  try {
    deja = new Set(
      ghLignes([
        'api',
        `repos/${DEPOT}/issues/${issue.number}/dependencies/blocked_by`,
        '--jq',
        '.[] | .number | @json',
      ]),
    );
  } catch {
    return;
  }
  for (const bloquante of bloquantes) {
    if (typeof bloquante.number !== 'number' || deja.has(bloquante.number)) continue;
    ecrire('POST', `repos/${DEPOT}/issues/${issue.number}/dependencies/blocked_by`, {
      issue_id: bloquante.id,
    });
  }
}

function backlogDuDepot(numerosDesJalons) {
  const depot = issuesDuDepot();
  const bilan = { creees: 0, differentes: 0, ignorees: 0 };
  const numeros = new Map(
    [...epiques, ...issues].filter((e) => e.numero).map((e) => [e.cle, e.numero]),
  );
  const parCle = new Map();
  const elements = [];

  const assurer = (element, voulue) => {
    const issue = assurerIssue(depot, element, voulue, bilan);
    if (!issue) return null;
    if (typeof issue.number === 'number') numeros.set(element.cle, issue.number);
    parCle.set(element.cle, issue);
    return issue;
  };

  for (const epique of epiques) {
    const sousIssues = issues.filter((i) => i.epique === epique.cle);
    const issueEpique = assurer(epique, {
      title: titreEpique(epique),
      body: resoudre(corpsEpique(epique, sousIssues, DOC), numeros),
      labels: etiquettesEpique(epique),
      milestone: numerosDesJalons.get(JALON_DE_PHASE[epique.phase]),
    });
    if (issueEpique)
      elements.push({
        cle: epique.cle,
        issue: issueEpique,
        phase: epique.phase,
        domaines: epique.domaines,
        priorite: epique.priorite,
      });
    for (const element of sousIssues) {
      const issue = assurer(element, {
        title: element.titre,
        body: resoudre(corpsIssue(epique, element, DOC), numeros),
        labels: etiquettesIssue(epique, element),
        milestone: numerosDesJalons.get(JALON_DE_PHASE[epique.phase]),
      });
      if (issue)
        elements.push({
          cle: element.cle,
          issue,
          phase: epique.phase,
          domaines: element.domaines ?? epique.domaines,
          priorite: element.priorite ?? epique.priorite,
          taille: element.taille,
        });
    }
  }

  // Issues de la v0.1 gardées : étiquettes et jalon seulement.
  for (const { numero, phase, etiquettes: voulues } of gardees) {
    const issue = depot.parNumero.get(numero);
    if (!issue) {
      console.warn(`Attention : issue gardée #${numero} introuvable.`);
      continue;
    }
    elements.push({
      issue,
      phase,
      domaines: voulues.filter((e) => e.startsWith('area: ')).map((e) => e.slice(6)),
    });
    const champs = differences(issue, {
      title: issue.title,
      labels: voulues,
      milestone: numerosDesJalons.get(JALON_DE_PHASE[phase]),
    });
    if (!champs.length) continue;
    bilan.differentes++;
    if (!options.update || SEULEMENT)
      console.log(`Diffère du backlog (${champs.join(', ')}) : #${numero} ${issue.title}`);
    else
      ecrire('PATCH', `repos/${DEPOT}/issues/${numero}`, {
        labels: [...new Set([...issue.labels, ...voulues])],
        milestone: numerosDesJalons.get(JALON_DE_PHASE[phase]),
      });
  }

  // Hiérarchie : roadmap → épiques → sous-issues, puis dépendances. Avec `--seulement`, pour
  // l'épique demandée et ses sous-issues ; un élément sans issue n'a rien à rattacher.
  const voulus = (liste) => liste.filter((e) => concerne(e.cle, SEULEMENT) && parCle.has(e.cle));
  const avecIssue = (cles) => cles.map((cle) => parCle.get(cle)).filter(Boolean);
  const racine = depot.parNumero.get(RACINE);
  if (racine)
    rattacher(
      racine,
      voulus(epiques).map((e) => parCle.get(e.cle)),
    );
  for (const epique of voulus(epiques))
    rattacher(
      parCle.get(epique.cle),
      avecIssue(issues.filter((i) => i.epique === epique.cle).map((i) => i.cle)),
    );
  for (const element of voulus([...epiques, ...issues]))
    bloquer(parCle.get(element.cle), avecIssue(element.dependances));

  console.log(
    `Issues : ${elements.length} (${epiques.length} épiques), ${bilan.creees} créée(s),` +
      ` ${bilan.differentes} différente(s) du backlog${bilan.differentes && !options.update ? ' (--update pour les corriger)' : ''}` +
      `${bilan.ignorees ? `, ${bilan.ignorees} sans issue laissée(s) telle(s) quelle(s) (--seulement ${SEULEMENT})` : ''}.`,
  );
  return SEULEMENT ? elements.filter((e) => e.cle && concerne(e.cle, SEULEMENT)) : elements;
}

/** Champs du tableau (ADR 0014) ; le Statut est le champ natif du tableau. */
const CHAMPS_DU_PROJET = {
  Phase: ['1', '2', '3', '4', '5', '6', '7', 'Plus tard'],
  Domaine: etiquettes.filter((e) => e.nom.startsWith('area: ')).map((e) => e.nom.slice(6)),
  Priorité: ['Haute', 'Moyenne', 'Basse'],
  Taille: ['S', 'M', 'L'],
};
const PRIORITE_DU_PROJET = { high: 'Haute', medium: 'Moyenne', low: 'Basse' };

/**
 * Tableau GitHub Projects (GraphQL, par `gh project`) : champs Phase, Domaine (le premier de
 * l'issue), Priorité et Taille. Les vues se règlent à la main (docs/GITHUB.md).
 */
function projet(elements) {
  if (SIMULATION) {
    console.log(
      `[simulation] tableau « ${PROJET} » de ${PROPRIETAIRE} : ${elements.length} éléments.`,
    );
    return;
  }
  const liste = ghJson([
    'project',
    'list',
    '--owner',
    PROPRIETAIRE,
    '--format',
    'json',
    '--limit',
    '100',
  ]);
  const memes = liste.projects
    .filter((p) => p.title === PROJET)
    .sort((a, b) => a.number - b.number);
  let tableau = memes[0];
  for (const autre of memes.slice(1))
    console.warn(
      `Attention : plusieurs tableaux « ${PROJET} » ; #${tableau.number} gardé, supprimer ${autre.url} à la main.`,
    );
  if (!tableau) {
    tableau = ghJson([
      'project',
      'create',
      '--owner',
      PROPRIETAIRE,
      '--title',
      PROJET,
      '--format',
      'json',
    ]);
    console.log(`Tableau créé : ${tableau.url}`);
  }
  try {
    gh(['project', 'link', String(tableau.number), '--owner', PROPRIETAIRE, '--repo', DEPOT]);
  } catch {
    // Déjà relié au dépôt.
  }
  const champs = () =>
    ghJson([
      'project',
      'field-list',
      String(tableau.number),
      '--owner',
      PROPRIETAIRE,
      '--format',
      'json',
      '--limit',
      '100',
    ]).fields;
  for (const [nom, valeurs] of Object.entries(CHAMPS_DU_PROJET)) {
    if (champs().some((c) => c.name === nom)) continue;
    gh([
      'project',
      'field-create',
      String(tableau.number),
      '--owner',
      PROPRIETAIRE,
      '--name',
      nom,
      '--data-type',
      'SINGLE_SELECT',
      '--single-select-options',
      valeurs.join(','),
    ]);
  }
  const parNom = new Map(champs().map((c) => [c.name, c]));
  const option = (champ, valeur) => parNom.get(champ).options.find((o) => o.name === valeur)?.id;
  for (const { issue, phase, domaines, priorite, taille } of elements) {
    if (!issue.html_url) continue;
    const element = ghJson([
      'project',
      'item-add',
      String(tableau.number),
      '--owner',
      PROPRIETAIRE,
      '--url',
      issue.html_url,
      '--format',
      'json',
    ]);
    for (const [champ, valeur] of [
      ['Phase', phase ? String(phase) : 'Plus tard'],
      ['Domaine', domaines?.[0]],
      ['Priorité', PRIORITE_DU_PROJET[priorite]],
      ['Taille', taille],
    ]) {
      const choix = valeur && option(champ, valeur);
      if (!choix) continue;
      gh([
        'project',
        'item-edit',
        '--id',
        element.id,
        '--project-id',
        tableau.id,
        '--field-id',
        parNom.get(champ).id,
        '--single-select-option-id',
        choix,
      ]);
    }
  }
  console.log(
    `Tableau « ${PROJET} » : ${elements.length} éléments. Finir avec docs/GITHUB.md §3 (vues).`,
  );
}

function main() {
  const erreurs = verifierBacklog({ epiques, issues });
  if (erreurs.length) {
    console.error(`backlog.mjs invalide :\n- ${erreurs.join('\n- ')}`);
    process.exit(1);
  }
  if (SEULEMENT && !epiques.some((e) => e.cle === SEULEMENT)) {
    console.error(`--seulement : « ${SEULEMENT} » n'est pas la clé d'une épique du backlog.`);
    process.exit(1);
  }
  verrouiller();
  console.log(`${SIMULATION ? '[simulation] ' : ''}Backlog de ${DEPOT}`);
  etiquettesDuDepot();
  const elements = backlogDuDepot(jalonsDuDepot());
  if (!options['sans-projet']) projet(elements);
}

main();
