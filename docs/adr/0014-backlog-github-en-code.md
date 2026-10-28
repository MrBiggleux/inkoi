# 0014. Backlog GitHub décrit en code

- Statut : **accepté** (28 octobre 2026)

## Contexte

`scripts/setup-github-project.sh` crée les labels, applique des labels aux issues d'après le
préfixe du titre et crée le tableau Projects. Il n'a jamais été lancé (AUDIT §6). Il ne gère ni
les jalons, ni les sous-issues, ni la mise à jour des issues existantes.

Kagiryu a résolu ce problème pour la suite :

- `scripts/github/backlog.mjs` est la source unique (labels, jalons, épiques, issues, tailles,
  priorités) ;
- `scripts/github/bootstrap.mjs` est idempotent (`--dry-run`, `--update`, `--dedupe`, verrou),
  crée les sous-issues et le tableau Projects avec ses champs ;
- `docs/github.md` documente les réglages manuels (vues, workflows du tableau).

## Choix proposé

- Reprendre `bootstrap.mjs` de Kagiryu, avec des textes en français. `scripts/github/backlog.mjs`
  reflète [ROADMAP.md](../ROADMAP.md) §5 : mêmes titres, mêmes critères d'acceptation.
- **Remplacer** `scripts/setup-github-project.sh`. Le nouveau script est relançable sans risque :
  il est idempotent par titre et accepte `previousTitles`.
- **Reprendre les issues n° 1 à 21** au lieu de les dupliquer : chaque entrée du backlog peut
  porter `existing: <n°>`. Le script met alors à jour le titre, le corps, les labels et le jalon
  de cette issue (avec `--update`), au lieu d'en créer une nouvelle.
- **Tableau GitHub Projects** :
  - champs Phase, Domaine, Priorité, Taille et Statut ;
  - vues Tableau (kanban par Statut), Roadmap (par jalon) et « Ma semaine » (assignée à moi,
    Statut ∈ Prêt, En cours, En revue).

  Le tableau est créé par `bootstrap.mjs` **depuis le poste de l'auteur**, avec
  `gh auth refresh -s project`. Les sessions cloud n'ont pas accès à GraphQL. Les vues se règlent
  à la main, en suivant `docs/GITHUB.md`.

- `.github/workflows/project.yml` (ajout automatique au tableau) devient inutile : le workflow
  natif « Auto-add » du tableau le remplace sans consommer de minutes Actions.

## Conséquences

- `docs/GITHUB.md` (en français) décrit le cycle de vie : issue, branche par issue, PR en
  brouillon, `Closes #n`, vérifications locales, fusion en squash, release-please.
- Les modèles d'issues et de PR sont mis à jour : champs Domaine et Phase, cases de vérification
  à jour.
