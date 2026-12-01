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
   et des captures pour tout changement visible. Aucune CI ne tourne sur les PR : tout se vérifie
   en local avant de pousser, en un seul push (minutes Actions comptées).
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
- Dépôt : celui du remote `origin`, ou `--repo MrBiggleux/inkoi` (le dépôt a été renommé ; une
  copie locale qui pointe encore vers `notylus` fonctionne grâce à la redirection de GitHub).
- Les sessions cloud de Claude Code n'ont ni GitHub CLI ni GraphQL : le script se lance depuis
  le poste de l'auteur.

## Synchronisation automatique (#213)

`bootstrap.mjs` va du backlog vers GitHub ; `scripts/github/sync.mjs` vérifie l'autre sens, pour
qu'aucun ticket ne reste ouvert alors qu'il est traité, et qu'aucune issue ne manque au backlog.
[`backlog.yml`](../.github/workflows/backlog.yml) le lance à chaque PR fusionnée sur `main`, chaque
lundi et à la demande (Actions › Backlog › Run workflow) : un job Linux de moins d'une minute,
avec le jeton fourni par GitHub.

- **Épiques** : une épique ouverte dont toutes les sous-issues sont fermées est fermée, avec un
  commentaire. C'est la seule fermeture automatique.
- **Issues probablement traitées** : une PR fusionnée dont la branche porte le numéro
  (`claude/59-…`), qui cite `#n` sans mot-clé de fermeture (GitHub ne reconnaît que `Closes`,
  `Fixes`, `Resolves`, en anglais), ou qui ferme `#n` vers une autre branche que `main`. Elles
  sont listées, jamais fermées. L'étiquette `backlog: garder ouverte` en écarte une.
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
- **Settings › Actions › General › Workflow permissions** : « Read and write permissions » et
  **« Allow GitHub Actions to create and approve pull requests »** (indispensable à
  release-please).
- **Settings › Secrets and variables › Actions › Variables** : `PUBLICATION_LOCALE` = `true`
  (aucune compilation de release sur Actions, voir [SIGNATURE.md](SIGNATURE.md)).
- **Settings › Branches** : ne pas exiger de checks de CI sur `main` (aucune CI ne tourne sur les PR).
- **Aucune CI sur les pull requests** (novembre 2026, 3 000 minutes par mois épuisées) : les
  vérifications se font en local avant de pousser. La CI complète (`ci.yml`) tourne à la
  publication d'une version, avant la compilation des installateurs, ou à la demande (Actions ›
  CI › Run workflow). CI macOS : à la demande seulement ; l'étiquette `ci:macos` n'a plus d'effet.
  Synchronisation du backlog : chaque lundi et à la demande. Le titre des PR n'est plus vérifié
  par Actions : il suit les Conventional Commits à la main.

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
