# 0013. Panneaux ancrables

- Statut : **accepté** (28 octobre 2026)
- Modifié par l'ADR [0019](0019-coque-immersive.md) (29 novembre 2026) : la disposition par défaut passe à
  un panneau de droite à quatre onglets (Insérer, Format, Style, Infos). Les panneaux ancrables restent.

## Contexte

Notylus a une barre d'activité et des panneaux fixes : pages, tâches et rappels. La vision ajoute
plusieurs panneaux : sommaire, rétroliens, IA, propriétés d'un diagramme, issues GitHub, miniatures
d'un carnet, calendrier du journal, détail d'une ligne de base…

Dans la suite :

- **Gitsune** n'a pas de panneaux ancrables (disposition fixe + `Splitter`).
- **Makeneko** les a créés, façon Visual Studio :
  - `src/lib/docking.ts` (modèle testé : zones gauche, droite, bas et tout en bas, groupes
    d'onglets côte à côte ou superposés) ;
  - `store/layout.ts` ;
  - `components/workspace/Dock.tsx` (onglets glissables, guides de dépôt).
- **Loginu** les a repris (« corriger ensemble »), avec la migration des anciennes dispositions
  (`migrateLayout`).

## Choix proposé

- Reprendre le **modèle de Loginu** (la copie la plus récente, avec migration), sous
  `src/bestiaire/docking/` (ADR 0001) :
  - `lib/docking.ts` ;
  - `store/layout.ts` ;
  - `Dock.tsx` ;
  - `PanelsMenu.tsx`.
- **Panneaux de Notylus** : Pages, Bibliothèque, Tâches, Sommaire, Rétroliens, IA, Propriétés,
  GitHub, Miniatures, Calendrier.
- La disposition par défaut reste **simple** : barre latérale à gauche, rien à droite. Les
  panneaux sont révélés à la demande, pour ne pas reproduire l'effet « outil de développeur »
  critiqué dans DESIGN §1.
- **Mode focus** : un raccourci masque tous les panneaux pendant l'écriture.
- Sur tablette (iPad), les panneaux deviennent des tiroirs. Pas de glisser-déposer d'onglets
  au doigt.

## Conséquences

- La coque (`src/app/`) est réécrite autour du dock en phase 2. Ce n'est pas fait en phase 1, pour
  ne pas refaire deux fois les écrans.
- Le premier correctif trouvé pendant la reprise est reporté dans Makeneko et Loginu (issue
  `cross-repo`).
