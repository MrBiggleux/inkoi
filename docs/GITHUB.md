# Organisation GitHub : backlog, issues, Projects et releases

## Cycle de vie d'une évolution

1. **Issue** : un besoin = une issue, décrite dans le backlog
   ([`scripts/github/backlog.mjs`](../scripts/github/backlog.mjs)) ou créée depuis un modèle
   (bug, fonctionnalité). Étiquettes `type: …`, `area: …` (domaine), `phase: …`,
   `priority: …` ; jalon de la phase. Une épique (`type: epic`) regroupe ses sous-issues, et
   la roadmap (#1) regroupe les épiques.
2. **Branche** : une par issue (`claude/59-contrat-backend`, `feat/…`).
3. **PR en brouillon** tant qu'elle n'est pas prête. Titre en
   [Conventional Commits](https://www.conventionalcommits.org/fr/), description avec `Closes #n`
   et des captures pour tout changement visible. Tout se vérifie en local avant
   de pousser, en un seul push ; la CI tourne aussi sur les PR quand le dépôt est public.
4. **Fusion**, selon le cas :

   | Cas                                                      | Fusion           | Pourquoi                                                                                              |
   | -------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------- |
   | PR seule (une issue)                                     | **Squash**       | le titre de la PR devient le commit sur `main`, donc une ligne du changelog                           |
   | Pile de PR, branche d'intégration (`claude/integration`) | **Merge commit** | les commits gardent leur identité : les PR du dessus se rebranchent sur `main` sans rebase ni conflit |

   Avec un merge commit, release-please lit chaque commit de la branche : ils suivent tous les
   Conventional Commits (un commit par sujet, pas de « fix: coquille » isolé). Une pile est
   l'exception, quand une PR dépend vraiment de la précédente ; une série de PR se regroupe plutôt
   dans une branche d'intégration, fusionnée d'un bloc, puis les PR d'origine se ferment sans
   fusion.

5. **Release** : release-please tient à jour la PR « chore(main): release x.y.z » (CHANGELOG
   en français). La fusionner crée le tag et la release ; les installateurs se compilent et se
   signent ensuite sur un poste (`npm run publication -- --release`, voir
   [SIGNATURE.md](SIGNATURE.md)).

## Le backlog en code (ADR 0014)

`scripts/github/backlog.mjs` est la source unique des étiquettes, jalons, épiques et
sous-issues ; [ROADMAP.md](ROADMAP.md) en est la vue lisible. Les deux se modifient ensemble.
`scripts/github/bootstrap.mjs` applique le backlog au dépôt :

```sh
gh auth login && gh auth refresh -s project   # une fois
node scripts/github/bootstrap.mjs --dry-run    # ce qui serait créé ou modifié, sans rien écrire
node scripts/github/bootstrap.mjs              # crée ce qui manque, signale les différences
node scripts/github/bootstrap.mjs --update     # réécrit les issues qui diffèrent du backlog
```

- Une issue est retrouvée par son `numero`, même fermée ou renommée, sinon par son titre :
  relancer le script ne crée pas de doublon. Une issue créée par le script affiche son numéro,
  à reporter dans `backlog.mjs`.
- Ajouter une issue : une entrée dans `issues` (clé `F2.4`, épique, titre en Conventional
  Commits, taille, dépendances, contexte, à faire, critères), puis la ligne correspondante dans
  ROADMAP.md. Les références `{{F2.1}}` des textes deviennent `#59`.
- `--update` garde les cases cochées sur GitHub, la description d'origine des issues de la
  v0.1 et les étiquettes ajoutées à la main.
- `--sans-projet` : tout sauf le tableau Projects.
- `--seulement G1` : ne crée que cette épique et ses sous-issues (rattachements, dépendances et tableau
  compris). Les autres éléments sans issue ne sont pas créés : des lots réalisés sans issue n'en reçoivent pas
  après coup. Les étiquettes ne sont pas touchées, et `--update` ne réécrit alors que cette épique. À combiner
  avec `--sans-projet` tant que le tableau n'est pas en place : sans lui, le script crée le tableau.
- Dépôt : celui du remote `origin`, ou `--repo MrBiggleux/inkoi`. Une copie locale qui pointe encore vers
  `notylus` vise l'ancien dépôt, pas celui-ci : voir « Dépôt neuf ».
- Les sessions cloud de Claude Code n'ont ni GitHub CLI ni GraphQL : le script se lance depuis
  le poste de l'auteur.

## Dépôt neuf (30 décembre 2026)

Le dépôt a été recréé avant d'être rendu public : l'ancien, gardé privé sous le nom `inkoi-archive`, portait une
adresse personnelle dans ses commits. Ce qui en découle :

- **Historique** : les commits ont été réécrits avec l'adresse `noreply` de GitHub. Contenu, dates, messages et
  étiquettes de version sont les mêmes ; les identifiants de 192 commits ont changé, et leurs signatures sont
  perdues. Les identifiants cités dans le `CHANGELOG`, les docs et les jeux d'essai sont ceux du nouvel
  historique ; les textes des issues, repris tels quels, citent encore les anciens.
- **Numéros** : chaque issue a gardé le sien, de 1 à 734. Les issues ont été transférées, avec leurs
  commentaires, leurs étiquettes, leurs jalons et leurs sous-issues.
- **Pull requests d'origine** : une pull request ne se transfère pas. Chacune est reprise par une issue fermée
  au même numéro, étiquetée « pull request d'origine », avec son titre, sa description et ses commentaires.
  « #643 » mène donc toujours au texte de la PR 643 ; son code est dans l'historique.
- **Numéros vides** : les numéros que GitHub n'avait jamais attribués sont tenus par une issue fermée
  « Numéro non attribué ».
- **Secrets** : un secret ne se copie pas d'un dépôt à l'autre. Les deux secrets de signature des mises à jour
  se remettent dans l'environnement `publication` (`node scripts/github/secrets.mjs`, docs/SIGNATURE.md § 6).

`bootstrap.mjs` et `sync.mjs` ignorent ces reprises et ces numéros vides (`horsBacklog`,
`scripts/lib/github.mjs`) : la reprise d'une PR porte le titre du lot qu'elle a livré, et passerait sinon pour
son issue.

## Synchronisation automatique (#213)

`bootstrap.mjs` va du backlog vers GitHub ; `scripts/github/sync.mjs` vérifie l'autre sens, pour
qu'aucun ticket ne reste ouvert alors qu'il est traité, et qu'aucune issue ne manque au backlog.
[`backlog.yml`](../.github/workflows/backlog.yml) le lance chaque
lundi et à la demande (Actions › Backlog › Run workflow) : un job Linux de moins d'une minute,
avec le jeton fourni par GitHub.

- **Épiques** : une épique ouverte dont toutes les sous-issues sont fermées est fermée, avec un
  commentaire. C'est la seule fermeture automatique.
- **Issues probablement traitées** : une PR fusionnée dont la branche porte le numéro
  (`claude/59-…`), qui cite `#n` sans mot-clé de fermeture (GitHub ne reconnaît que `Closes`,
  `Fixes`, `Resolves`, en anglais), ou qui ferme `#n` vers une autre branche que `main`. Elles
  sont listées, jamais fermées. L'étiquette `backlog: garder ouverte` en écarte une.
- **Issues d'inconnus** (dépôt public) : ni reportées, ni rapprochées par leur titre. Seules comptent celles de
  l'auteur, d'un collaborateur ou de l'automate. Pour en retenir une, l'ajouter à la main au backlog avec son
  `numero`, reformulée.
- **Écarts avec le backlog** : issue absente de `backlog.mjs`, entrée sans `numero` dont l'issue
  existe, `numero` introuvable.
- **Issue « Backlog : à vérifier »** : épinglée, réécrite à chaque passage, fermée quand il ne
  reste rien à vérifier. Elle liste ce qui demande un avis.
- **PR « chore(backlog): synchronisation avec GitHub »** (branche `backlog/synchronisation`) :
  ajoute à `backlog.mjs` les issues manquantes dont l'épique est connue (en-tête
  « **Épique :** #n », texte libre `corps`, références converties en `{{clé}}`), leur ligne dans
  ROADMAP.md §5 et les numéros manquants. Réécrite à chaque passage, fermée si le backlog est déjà
  à jour. Ouverte par le jeton de GitHub, elle ne déclenche pas la CI (seuls ces deux fichiers
  changent ; la relire suffit).

```sh
node scripts/github/sync.mjs --dry-run   # bilan et texte de l'issue de suivi, sans rien écrire
node scripts/github/sync.mjs --pr        # comme l'action (change de branche : copie propre)
```

Une issue ouverte en cours de route reprend l'en-tête des autres (« **Épique :** #n · **Phase :**
… · **Taille :** … ») : la PR de synchronisation la reporte alors d'elle-même.

## Site public (GitHub Pages)

Le dossier `site/` est le site public d'Inkoi : une page d'accueil et les règles de confidentialité, en anglais
(`site/index.html`, `site/privacy/`) et en français (`site/fr/`, `site/fr/confidentialite/`). Pages statiques, sans
script ni construction ; elles ne font pas partie de l'application (`public/`, lui, est embarqué dans l'application).
Leurs adresses, sous `https://mrbiggleux.github.io/inkoi/`, servent à l'écran de consentement de Google (connecteur
Google Agenda) et aux fiches des boutiques d'applications.

- **Publier** : Actions › Site public › Run workflow, ou une étiquette de version (`site.yml`). Jamais sur un push
  de branche ni sur une PR.
- **Adresse de contact** : celle de l'auteur, à la fin des deux pages de règles (choisie le 1er décembre 2026). La
  publication refuse un repère `CONTACT_EMAIL` qui y serait resté.
- **Tenir les règles à jour** : elles décrivent ce que le code fait (ce que le connecteur Google Agenda lit, où
  c'est gardé, ce que l'assistant d'IA peut envoyer). Une PR qui change l'un de ces points change aussi
  `site/privacy/index.html` et `site/fr/confidentialite/index.html`, avec leur date.
- **Réglage à faire une fois** : Settings › Pages › Build and deployment › Source : « GitHub Actions ». Le dépôt
  peut rester privé (GitHub Pro) : le site publié est public.

## Mise en place (une seule fois)

### 1. Réglages du dépôt

- **Settings › General › Pull Requests** : autoriser **Squash merging** (message par défaut
  « Pull request title ») et **Allow merge commits** (message par défaut « Pull request title and
  description ») ; pas de rebase merging. Cocher « Automatically delete head branches ».
- **Settings › Actions › General › Workflow permissions** : « Read repository contents » (chaque workflow déclare
  ses droits) et **« Allow GitHub Actions to create and approve pull requests »** (indispensable à
  release-please).
- **Settings › Secrets and variables › Actions › Variables** : `PUBLICATION_LOCALE` = `true`
  (aucune compilation de release sur Actions, voir [SIGNATURE.md](SIGNATURE.md)).
- **Quand la CI tourne** : à la publication d'une version, avant la compilation des installateurs, et à la demande
  (Actions › CI › Run workflow). Sur un dépôt **public**, aussi sur chaque PR hors brouillon (`ci.yml`) et chaque lundi sous
  macOS (`ci-macos.yml`) ; sur un dépôt privé, ces jobs sont sautés et ne coûtent rien (3 000 minutes par mois
  épuisées en novembre 2026). Synchronisation du backlog : chaque lundi et à la demande. Le titre des PR n'est
  pas vérifié par Actions : il suit les Conventional Commits à la main.

#### Passage en public

À faire **avant** de changer la visibilité :

1. Relire ce qui devient visible de tous : code, historique, issues, PR, commentaires, **journaux Actions** et
   fichiers des releases. Les références des PR (`refs/pull/*`) ne se réécrivent pas : une donnée citée dans une
   vieille branche y reste. Un fork créé pendant que le dépôt est public reste public ensuite.
2. Contrôler les **adresses d'auteur** de l'historique (`git log --all --format='%ae%n%ce' | sort | uniq -c`) : une
   adresse personnelle, au lieu de l'adresse `noreply` de GitHub, devient lisible par tous. L'accepter, ou réécrire
   l'historique avant l'ouverture (les références des PR garderaient l'ancienne). Pour la suite : Settings du compte ›
   Emails › « Keep my email addresses private » et « Block command line pushes that expose my email ».
3. Supprimer les anciennes exécutions (Actions › un workflow › « … » › Delete workflow run) et les liens de
   sessions que l'on ne veut pas montrer.
4. Ranger les secrets de signature dans l'environnement `publication` ([SIGNATURE.md](SIGNATURE.md), § 5.6), puis
   versionner `src-tauri/updates.pub` (§ 1).

Puis Settings › General › Danger Zone › **Change visibility**, et **aussitôt** :

1. **Lancer `node scripts/github/protection.mjs`** (`--dry-run` pour voir sans écrire). Il lit chaque réglage et
   n'écrit que ce qui s'écarte : sur un dépôt en règle, il n'écrit rien et le dit. Sur un dépôt privé, il saute les
   réglages qui n'existent que sur un dépôt public : le relancer après l'ouverture. L'auteur est le seul
   contributeur :
   - `main` : ni suppression ni push forcé, une PR et les trois checks de `ci.yml` obligatoires. L'auteur peut passer
     outre dans une PR seulement, car celles ouvertes par `GITHUB_TOKEN` (release-please, backlog) ne déclenchent pas
     la CI ; sinon, fermer la PR et la rouvrir ;
   - étiquettes `v*` : ni déplacées ni supprimées, sans exception. Pour en corriger une, désactiver la règle le temps
     de le faire ;
   - pull requests réservées aux collaborateurs, accord exigé pour les workflows de tout contributeur externe, jeton
     des workflows en lecture par défaut ;
   - signalement privé des failles, alertes et correctifs Dependabot, analyse des secrets avec protection au push,
     CodeQL en « Default setup ». Pas de workflow CodeQL à ajouter : les deux modes s'excluent.
2. Relire les **accès** que le script affiche : aucun autre collaborateur, ni invitation, ni clé de déploiement en
   écriture, ni ruleset qu'il ne connaît pas. Il ne retire rien lui-même.
3. Un job de `ci.yml` renommé se renomme aussi dans `scripts/lib/protection.mjs` (un test le vérifie), puis le script
   se relance : sinon le check attendu n'arrive jamais et bloque les fusions. Le nom d'un ruleset ne se change pas
   dans le script sans le changer sur GitHub : le script en créerait un second.
4. Révoquer le jeton `BESTIAIRE_TOKEN` (Settings du compte › Developer settings) et supprimer le secret : plus
   aucun workflow ne le lit depuis que `bestiaire` est public.
5. Publier une version, l'installer à la main, puis publier la suivante : elle doit être proposée et s'installer
   (ADR 0024). Tant que le dépôt est privé, la recherche de mises à jour répond 404.

### 2. Tableau GitHub Projects

`node scripts/github/bootstrap.mjs` crée le tableau **Inkoi — Roadmap**, le relie au dépôt, y
ajoute les épiques et les issues et remplit ses champs :

| Champ    | Valeurs                                    |
| -------- | ------------------------------------------ |
| Phase    | 1 à 7, Plus tard                           |
| Domaine  | le premier domaine de l'issue (`area: …`)  |
| Priorité | Haute, Moyenne, Basse                      |
| Taille   | S, M, L                                    |
| Status   | champ natif : colonnes réglées à l'étape 3 |

### 3. Réglages manuels du tableau

`gh` ne sait pas créer les vues ni les automatismes du tableau : ils se règlent une fois, dans
le navigateur.

1. **Status** (menu du champ › Edit) : `Backlog`, `Prêt`, `En cours`, `En revue`, `Terminé`.
2. **Workflows** (menu `⋯` › Workflows) :
   - _Auto-add to project_ : filtre `is:issue,pr is:open` sur le dépôt (remplace
     l'ancien workflow `project.yml`, sans minutes Actions) ;
   - _Item added to project_ → Status `Backlog` ;
   - _Item closed_ et _Pull request merged_ → Status `Terminé`.
3. **Vues** :
   - **Tableau** : disposition Board, colonnes par Status, filtre `-label:"type: epic"` ;
   - **Roadmap** : disposition Roadmap, groupée par jalon (Milestone), dates du jalon ;
   - **Ma semaine** : disposition Table, filtre `assignee:@me status:Prêt,"En cours","En revue"`.
   - **Épiques** (facultatif) : disposition Table, filtre `label:"type: epic"`, avec la colonne
     « Sub-issues progress ».

### 4. Jalons

Un jalon par phase (« Phase 1 — Fondations »…), créés par le script avec leur description.
L'avancement d'une phase se lit dans **Issues › Milestones**.
