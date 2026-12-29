# Décisions d'architecture (ADR)

Une décision par fichier : contexte, options, choix proposé, conséquences. Une décision reste au
statut **proposé** tant que l'auteur ne l'a pas validée ; elle passe alors à **accepté** (ou
**rejeté**, avec la raison). Une décision remplacée garde son fichier et pointe vers la suivante.

| N°                                                    | Décision                                                                     | Statut              |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------- |
| [0001](0001-partage-des-fondations.md)                | Partage des fondations du Bestiaire : modules prêts à extraire               | accepté             |
| [0002](0002-version-navigateur.md)                    | Version navigateur réduite à un mode démo                                    | accepté             |
| [0003](0003-modele-de-domaine-relations-recherche.md) | Modèle de domaine typé, relations indexées, recherche FTS5, migrations sûres | accepté             |
| [0004](0004-contrat-interface-moteur.md)              | Contrat interface ↔ moteur unique et événements                              | accepté             |
| [0005](0005-synchronisation-crdt.md)                  | Synchronisation bloc par bloc avec Yjs (`yrs`)                               | accepté             |
| [0006](0006-repartition-rust-typescript.md)           | Ce qui descend en Rust, ce qui reste en TypeScript                           | accepté             |
| [0007](0007-cibles-de-performance.md)                 | Cibles de performance et mesure                                              | accepté             |
| [0008](0008-bibliotheques-de-diagrammes.md)           | Diagrammes : React Flow (xyflow), tableau blanc maison                       | accepté             |
| [0009](0009-plateformes.md)                           | Plateformes : bureau d'abord, iPad dès la phase des carnets                  | accepté             |
| [0010](0010-themes-et-apparence.md)                   | Thèmes : palettes du Bestiaire, apparence par objet, migration               | accepté             |
| [0011](0011-outillage-et-publication.md)              | Outillage et publication alignés sur la suite                                | accepté             |
| [0012](0012-verrouillage-du-journal.md)               | Verrouillage du journal : phrase secrète, puis biométrie                     | accepté             |
| [0013](0013-panneaux-ancrables.md)                    | Panneaux ancrables repris de Makeneko                                        | accepté             |
| [0014](0014-backlog-github-en-code.md)                | Backlog GitHub décrit en code (repris de Kagiryu)                            | accepté             |
| [0015](0015-nom-de-l-application.md)                  | Nom de l'application et convention du Bestiaire                              | accepté : **Inkoi** |
| [0016](0016-projets-livre.md)                         | Projets Livre : parties, notes de bas de page, export PDF et EPUB            | accepté             |
| [0017](0017-espaces.md)                               | Espaces : plusieurs arborescences dans une même base                         | accepté             |
| [0018](0018-versions-des-pages.md)                    | Historique des versions des pages : instantanés dédupliqués                  | accepté             |
| [0019](0019-coque-immersive.md)                       | Coque immersive : l'interface suit la page, palettes propres à Inkoi         | accepté             |
| [0020](0020-images-en-pieces-jointes.md)              | Images des documents : en pièces jointes, plus dans le contenu               | accepté             |
| [0021](0021-lignes-ouvertes-comme-des-pages.md)       | Bases : une ligne s'ouvre comme une page (icône, couverture, onglet, liens)  | accepté             |
| [0022](0022-taille-des-pages-de-carnet.md)            | Carnets : une page à la taille et à l'orientation de son PDF                 | accepté             |
| [0023](0023-tableau-blanc-infini.md)                  | Tableau blanc infini : une vue à part, rangée par régions du plan            | accepté             |
| [0024](0024-mises-a-jour-depuis-github.md)            | Mises à jour depuis les releases GitHub, signature obligatoire               | accepté             |
