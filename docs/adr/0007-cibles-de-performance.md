# 0007. Cibles de performance et mesure

- Statut : **accepté** (28 octobre 2026)

## Contexte

Gitsune fixe des cibles (« 50 000 commits ») et les mesure avec
`cargo run --release -p gitsune-core --example perf`. Notylus n'a ni cible ni mesure. Aujourd'hui,
les rétroliens et l'agenda relisent tout à chaque modification (AUDIT §4).

## Jeu de données de référence

`cargo run --release -p notylus-core --example perf -- --generate <dossier>` crée une base
synthétique **déterministe** (graine fixe) qui contient :

- 5 000 pages, dont 3 500 documents, 500 carnets, 300 bases, 200 tableurs, 300 dossiers,
  100 diagrammes, 50 projets et 50 tableaux de bord ;
- un document de 2 000 blocs (titres, listes, tableaux, images, 300 mentions) ;
- un carnet de 200 pages (50 000 tracés) ;
- une base de 20 000 lignes et 15 propriétés, dont 2 formules ;
- 30 000 liens et 2 000 tâches datées.

`--run` mesure ensuite chaque opération deux fois (froid, puis chaud).

## Cibles (machine de référence : portable milieu de gamme, 4 cœurs, SSD)

| Opération                                            | Cible                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| Démarrage de l'application jusqu'à l'accueil affiché | < 800 ms                                                      |
| Ouverture d'un document de 2 000 blocs               | < 300 ms                                                      |
| Frappe dans ce document                              | aucune tâche longue > 50 ms (profil Chromium)                 |
| Enregistrement (relations et index compris)          | < 30 ms, sans bloquer l'interface                             |
| Rétroliens d'une page                                | < 5 ms                                                        |
| Recherche plein texte (5 000 pages)                  | < 50 ms pour les 50 premiers résultats                        |
| Ouverture d'un carnet de 200 pages                   | < 400 ms, miniatures à la demande                             |
| Latence du trait (du pointeur à l'écran)             | < 16 ms, soit une image à 60 Hz ; < 9 ms visé à 120 Hz (iPad) |
| Base de 20 000 lignes : vue tableau                  | défilement à 60 i/s (virtualisation), filtre ou tri < 100 ms  |
| Tableau de bord de 6 widgets sur cette base          | < 200 ms                                                      |
| Passage de synchronisation sans changement           | < 300 ms                                                      |
| Taille de l'installateur Windows                     | < 15 Mo                                                       |

## Règles (dans `CLAUDE.md`)

- Les règles de performance de Gitsune s'appliquent :
  - pas de parcours complet dans une boucle ;
  - aucune requête réseau par ligne (lots, alias GraphQL, cache) ;
  - listes virtualisées (`@tanstack/react-virtual`) ;
  - `memo` et sélecteurs Zustand étroits ;
  - `React.lazy` pour les vues lourdes.
- Toute PR qui touche un chemin chaud joint les chiffres de `perf` avant et après.
- La latence du trait se mesure avec un outil intégré (mode développeur : horodatage
  `pointermove` → `requestAnimationFrame`).

## Conséquences

- L'exemple `perf` et le générateur sont livrés **au début** de la phase 3, avant les
  optimisations.
- Les cibles servent de critères d'acceptation dans les issues.
