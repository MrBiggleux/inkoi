# 0006. Ce qui descend en Rust, ce qui reste en TypeScript

- Statut : **accepté** (28 octobre 2026)

## Contexte

Aujourd'hui, l'essentiel de la logique vit en TypeScript. Le cœur Rust ne sert presque qu'à
stocker du JSON. Il faut un critère explicite pour ne pas tout réécrire, ni rien.

## Critères

Une logique **descend en Rust** si au moins l'un de ces critères s'applique :

1. **Sécurité** : elle touche à un secret, au système de fichiers, au réseau, au chiffrement, ou
   elle doit être vraie même si l'interface est compromise.
2. **Intégrité des données** : c'est une règle que toute écriture doit respecter (cycles,
   cascade, relations, index, migrations). Elle doit exister **une seule fois**.
3. **Volume** : elle parcourt beaucoup de données (recherche, relations, agenda, agrégats de
   tableaux de bord sur 20 000 lignes, rendu d'export lourd).
4. **Fonctionnement sans interface** : rappels avec l'application fermée, synchronisation en
   tâche de fond, serveur MCP, futur client mobile.

Elle **reste en TypeScript** si elle est interactive, propre à l'affichage, ou si c'est une
fonction pure déjà testée dont le portage n'apporterait rien de mesurable.

## Application

| Logique                                                     | Où                                                                                                        | Raison                                                                                                                                                                                           |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stockage, migrations, corbeille, cycles, positions, cascade | Rust                                                                                                      | 2 (déjà là, à dédoubler)                                                                                                                                                                         |
| Relations, rétroliens, tâches, agenda, rappels              | Rust                                                                                                      | 2, 3, 4                                                                                                                                                                                          |
| Recherche FTS5                                              | Rust                                                                                                      | 3                                                                                                                                                                                                |
| IA (requêtes, flux, clés), outils et confirmations          | Rust                                                                                                      | 1                                                                                                                                                                                                |
| GitHub, Jira, MCP (client et serveur), aperçus de liens     | Rust                                                                                                      | 1, 4                                                                                                                                                                                             |
| Synchronisation et chiffrement, verrouillage du journal     | Rust                                                                                                      | 1, 2, 4                                                                                                                                                                                          |
| Requêtes des tableaux de bord (filtres, groupes, agrégats)  | Rust                                                                                                      | 3. Le TS garde le rendu des graphiques.                                                                                                                                                          |
| **Moteur de formules** (`src/lib/formula`)                  | **TS**, pour l'instant                                                                                    | Pure, testée (50 tests), interactive. À porter seulement si les tableaux de bord doivent évaluer des formules côté Rust sur de gros volumes : décision reportée à la phase 7, mesures à l'appui. |
| **`database/ops.ts`** (filtres, tris, vues)                 | **TS** pour les vues interactives ; les mêmes filtres existent en SQL côté Rust pour les requêtes lourdes | Une suite de tests partagée (cas en JSON) garantit l'équivalence                                                                                                                                 |
| Exports Markdown, HTML, docx, PDF                           | TS                                                                                                        | Liés au rendu, déjà testés (42 tests). PDF des carnets multi-pages : à mesurer.                                                                                                                  |
| Encre (saisie, lissage, rendu)                              | TS                                                                                                        | Latence : tout reste dans le fil de l'interface. Le Rust stocke et indexe.                                                                                                                       |
| Mise en page des diagrammes                                 | TS                                                                                                        | Interactive (ADR 0008)                                                                                                                                                                           |

## Conséquences

- Pour chaque issue de la phase 3, la PR indique quel critère justifie le déplacement.
- Une fonction pure TS déplacée en Rust garde ses cas de test, exportés en JSON et rejoués des
  deux côtés pendant la transition.
