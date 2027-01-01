# Performances

Cibles, jeu de données et règles : [ADR 0007](adr/0007-cibles-de-performance.md). Ce document garde les
**mesures de référence** ; toute PR qui touche un chemin chaud y joint ses chiffres avant et après.

## Mesurer

```bash
# Base de référence déterministe (graine fixe : la même base, octet pour octet, d'une machine à l'autre)
cargo run --release -p inkoi-core --example perf -- --generate <dossier>
# Mesures du cœur, chaque opération à froid puis à chaud, sur une copie de la base
cargo run --release -p inkoi-core --example perf -- --run <dossier>
# Passage de synchronisation sur la même base
cargo run --release -p inkoi-sync --example perf -- <dossier>
# Journal Yjs du coffre v2 : document de 2 000 blocs, 10 000 mises à jour (sans base)
cargo run --release -p inkoi-sync --example journal
```

La base (`<dossier>/notylus.db`, 142 Mo) contient :

- **5 000 pages** :
  - 3 500 documents, 500 carnets, 350 bases, 250 tableurs, 300 dossiers et 100 diagrammes ;
  - les projets et les tableaux de bord de l'ADR comptent comme bases et tableurs, en attendant leurs types de page ;
- un **document de 2 000 blocs** : titres, paragraphes, listes, tableaux, images et 300 mentions ;
- un **carnet de 200 pages et 50 000 tracés** (#2) ;
- un **tableau blanc de 20 000 tracés et 2 000 objets** sur 320 régions (ADR 0023), en plus des 5 000 pages, avec
  une graine à part : il ne change rien aux autres pages ;
- une **base de 20 000 lignes** et 15 propriétés, dont 2 formules ;
- **30 000 liens** (mentions de pages) et **2 000 tâches datées**, réparties à moitié entre la grande base et des documents ;
- quelques pages épinglées.

Elle s'ouvre telle quelle dans l'application. Les opérations que le cœur ne fait pas encore sont mesurées par la
**méthode actuelle** de l'application, qui lit toutes les pages concernées : rétroliens, recherche dans le contenu,
agenda. Ces lignes sont le point de départ des optimisations de la phase 3 (B2).

**Latence du trait** : Réglages › Général › Développeur › « Mesurer la latence du trait ». Au-dessus d'un carnet
s'affichent la médiane, le 95ᵉ centile et le maximum des 240 derniers points. Chaque `pointermove` dessiné est
horodaté, puis mesuré au `requestAnimationFrame` suivant (`features/ink/inkLatency.ts`).

**Moteur de compression** : `flate2` compresse les versions, le journal du coffre et les archives avec `miniz_oxide`,
sauf si une dépendance active `zlib-rs`, plus rapide et un peu moins compact. Typst (export du livre) l'active :
l'**application** compile donc avec `zlib-rs`, alors que `-p inkoi-core` et `-p inkoi-sync`, compilés seuls, gardent
`miniz_oxide`. Les tailles et durées de compression ci-dessous sont celles de `miniz_oxide`. Relevé du 29 décembre 2026
sur un Mac, `inkoi-core` compilé avec chacun : versions 27,9 Mo contre 33,1 Mo avec `zlib-rs`, export d'un tableau
780 ms contre 480 ms. Pour savoir lequel est pris : `cargo tree -p <crate> -e features -i flate2`.

## Mesures de référence (18 novembre 2026)

Machine : conteneur Linux, Intel Xeon 2,1 GHz, 4 cœurs, SSD, build `--release`. Ce n'est pas la machine de
référence de l'ADR (portable milieu de gamme) : les chiffres valent pour comparer avant et après, pas comme verdict
définitif. « Écart » : ✅ si la mesure **à froid** tient la cible, ⚠️ si seule la mesure à chaud la tient.

### Cœur

Base : 5000 pages, document de 2000 blocs, carnet de 50000 tracés, base de 20000 lignes, 30000 liens, 2000 tâches datées ; 871 pages citent la page la plus liée ; 3510 pages contiennent le mot cherché.

| Opération                                                              |   Froid (ms) |   Chaud (ms) | Cible (ms) | Écart      | Remarque                                                                  |
| ---------------------------------------------------------------------- | -----------: | -----------: | ---------: | ---------- | ------------------------------------------------------------------------- |
| Ouverture de la base, arborescence et métadonnées                      |         28.3 |         23.8 |          — |            | part du démarrage (< 800 ms)                                              |
| Ouverture du document de 2 000 blocs (lecture)                         |          5.6 |          1.8 |        300 | ✅         | hors rendu de l'éditeur                                                   |
| Enregistrement de ce document                                          |         16.2 |          9.2 |         30 | ✅         | sans relations ni index (pas encore)                                      |
| Rétroliens d'une page (index `links`, #96, mesuré le 18 novembre 2026) |    2.0 à 2.7 |    1.8 à 2.2 |          5 | ✅         | table remplie à l'écriture ; avant : 79 ms en relisant tous les documents |
| Recherche dans les titres (palette actuelle)                           |         21.4 |         21.4 |         50 | ✅         |                                                                           |
| Recherche dans le contenu (FTS5, #5, 50 résultats avec extrait)        |  17.4 à 18.9 |  16.0 à 17.1 |         50 | ✅         | avant : 1,7 s en relisant toutes les pages                                |
| Ouverture du carnet de 200 pages (page légère)                         |    3,0 à 7,0 |    2,1 à 3,9 |        400 | ✅         | tracés des pages lus à leur affichage (#2)                                |
| Tracés de 3 pages affichées du carnet                                  |   8,9 à 13,9 |    4,9 à 8,9 |          — |            | en défilant                                                               |
| Lecture complète du carnet (50 000 tracés)                             |  965 à 1 050 |    589 à 617 |          — |            | synchronisation, export, corbeille                                        |
| Ouverture de la base de 20 000 lignes (lecture)                        |         93.4 |         37.7 |          — |            | lignes dans le JSON (avant #97)                                           |
| Base de 20 000 lignes : filtre « contient » (cœur, #97)                |  38.7 à 44.5 |  36.4 à 41.9 |        100 | ✅         | lecture des seules cellules utiles                                        |
| Base de 20 000 lignes : filtre et deux tris (cœur, #97)                | 69.3 à 106.3 |  66.4 à 70.2 |        100 | ⚠️ à froid | clés de tri calculées une fois                                            |
| Tableau de bord : 6 widgets sur la base de 20 000 lignes (cœur, C6.1)  |         80.2 |         86.1 |        200 | ✅         | lignes lues une fois pour tous (une requête par widget : ≈ 6 × 42 ms)     |
| Tableau de bord : 6 widgets agrégés sur 20 000 lignes (cœur, C6.2)     |  85.6 à 98.0 | 84.8 à 112.0 |        200 | ✅         | somme, moyenne par statut, mois, lieux, liste, frise : une seule lecture  |
| Version d'un document de 2 000 blocs (cœur, V1.1) : première, suivante |         13.3 |          7.7 |         50 | ✅         | froid : première version ; chaud : après un bloc modifié                  |
| Version de la base de 20 000 lignes (cœur, V1.1) : première, suivante  |        186.6 |         29.2 |   300 / 30 | ✅         | une seule ligne nouvelle ; suivante à la limite de la cible               |
| Aperçu d'une version d'un document de 2 000 blocs (cœur, V1.1)         |          7.8 |          5.8 |        200 | ✅         | contenu réassemblé depuis ses morceaux                                    |
| Liste des versions d'une page (cœur, V1.1)                             |          0.1 |          0.0 |         16 | ✅         | sans contenu                                                              |
| Agenda (méthode actuelle : lire bases et documents)                    |        241.9 |        252.1 |          — |            | tâches matérialisées à venir (B2)                                         |

Versions des pages (V1.1, 25 novembre 2026, dernier passage dans le tableau) : en cours d'optimisation, manifeste
binaire, petits morceaux rangés sans compression, empreinte BLAKE3 et paires ligne / contenu hachées sans copie ont fait
passer la version suivante de la base de 64,7 à 29,2 ms et la première de 558,6 à 186,6 ms. La version
suivante de la base reste à la limite de sa cible sur cette machine (sans instructions SHA du processeur).
Place prise : 9,8 Mo pour deux versions du document et deux de la base de 20 000 lignes.

Widgets agrégés (C6.2, 25 novembre 2026, deux passages) : la machine était ce jour-là plus lente d'environ 25 %
(filtre « contient » à 52 ms, widgets de C6.1 remesurés à 93,5 à 97,8 ms) ; regrouper, agréger et trier ne coûtent
presque rien de plus que lire les cellules utiles.

Bases de données (#97, même machine, 18 novembre 2026) : enregistrer une cellule de la base de 20 000 lignes (le
contenu complet arrive de l'interface), et filtrer ou trier dans les vues (`visibleRows`, Node, mesures de développement).

| Opération                              | Avant (`main`) |        Après | Cible |
| -------------------------------------- | -------------: | -----------: | ----: |
| Enregistrement d'une cellule, froid    |   357 à 366 ms | 122 à 148 ms |     — |
| Enregistrement d'une cellule, chaud    |   215 à 236 ms |  85 à 116 ms |     — |
| Vue : filtre « contient » sur une date |       1 169 ms |   35 à 59 ms |   100 |
| Vue : tri par titre                    |       1 726 ms |  68 à 101 ms |   100 |
| Vue : tri par date                     |      21 291 ms |   30 à 32 ms |   100 |
| Vue : filtre puis tri                  |              — |   60 à 75 ms |   100 |

Pool de connexions (#95, même machine, 18 novembre 2026) : lire une page légère pendant qu'une transaction enregistre
huit fois le document de 2 000 blocs.

| Opération                                                             | Froid (ms) |  Chaud (ms) | Cible (ms) | Écart | Remarque                      |
| --------------------------------------------------------------------- | ---------: | ----------: | ---------: | ----- | ----------------------------- |
| Lecture d'une page pendant un enregistrement long (lecteur du pool)   |  1.9 à 2.8 |   0.2 à 0.3 |         16 | ✅    | WAL : n'attend pas l'écrivain |
| Même lecture sur la connexion d'écriture (fonctionnement d'avant #95) |       65.0 | 68.4 à 69.8 |          — |       | attend la fin de l'écriture   |

### Contenu riche des fiches (#163)

Base de 20 000 lignes de la référence ; le contenu d'une fiche ne voyage plus avec la base (aperçu seulement).

| Opération                                         | Avant (ms, froid / chaud) | Après (ms, froid / chaud) | Cible (ms) | Écart    |
| ------------------------------------------------- | ------------------------: | ------------------------: | ---------: | -------- |
| Ouverture de la base (lecture, comme l'interface) |         84 à 99 / 38 à 44 |         89 à 99 / 44 à 46 |          — | inchangé |
| Enregistrement d'une cellule                      |       155 à 159 / 82 à 86 |       149 à 160 / 76 à 87 |        100 | inchangé |
| Fiche : lecture de son contenu                    |                         — |                 0,1 / 0,0 |         16 | ✅       |
| Fiche : enregistrement de son contenu             |                         — |                 4,7 / 4,2 |        100 | ✅       |

- Premier essai (enregistrement par la réécriture de toute la base) : 170 à 230 ms ; la fiche n'écrit plus que sa ligne,
  son bloc de recherche et les liens de la base.

### Documents en Yjs (#101)

Document de 2 000 blocs de la base de référence ; une saisie est un caractère tapé dans un paragraphe existant, chaque
mesure faisant une vraie modification. Valeurs relevées sur trois passages.

| Opération                                            | Froid (ms) | Chaud (ms) | Cible (ms) | Écart        | Remarque                                       |
| ---------------------------------------------------- | ---------: | ---------: | ---------: | ------------ | ---------------------------------------------- |
| Saisie, JSON seul (chemin d'avant #101, référence)   |    15 à 24 |    13 à 22 |         30 | ✅           |                                                |
| État Yjs : amorce (première ouverture), puis lecture |    30 à 37 |        0,2 |        300 | ✅           | état de 450 Ko                                 |
| Saisie depuis l'éditeur (mise à jour Yjs et JSON)    |    25 à 29 |    19 à 20 |         30 | ✅           | mise à jour ajoutée à la suite (`doc_pending`) |
| Écriture hors de l'éditeur (agenda, modèles) en Yjs  |  voir note |    21 à 30 |         30 | ✅ (à chaud) | état relu et réécrit une fois, blocs changés   |

- Premier essai (mise à jour fusionnée à l'état à chaque saisie) : 31 ms par saisie et des pointes à 124 ms ;
  la mise à jour est désormais ajoutée à la suite et l'état n'est réécrit que toutes les 64 mises à jour.
- Note : les pointes à froid de 90 à 260 ms (écriture hors de l'éditeur, et parfois « Enregistrement de ce document »
  sans Yjs) sont les points de contrôle du journal WAL de SQLite, déclenchés par le volume écrit ; huit écritures de
  suite donnent 16 à 21 ms sans état Yjs (une pointe à 117–131 ms) et 21 à 35 ms avec.
- Synchronisation, passage sans changement : 41 à 49 ms (49 ms avant), cible 300 ms.

Les commandes ne s'exécutent plus sur le fil de l'interface (#95, test `commands_do_not_run_on_the_main_thread`) :
une lecture lente ou une attente de verrou ne fige plus la fenêtre, quelle que soit sa durée.

### Renommer, déplacer, enregistrer sans renvoyer la page (audit, lot 3)

Avant, `pages_update` (titre, icône, couverture), `pages_move` et `pages_save_doc` relisaient la page entière (une base
réassemblée avec ses 20 000 lignes, un document de 2 000 blocs) pour la renvoyer à l'interface, qui n'en gardait que
le résumé de la barre latérale. Ils ne renvoient plus que ce résumé (`PageSummary`) ; `pages_update_fields` écrit les
champs sans lire le contenu. Même base de référence, deux passages :

| Opération (base de 20 000 lignes)             | Froid (ms) | Chaud (ms) | Cible (ms) | Écart | Remarque                                       |
| --------------------------------------------- | ---------: | ---------: | ---------: | ----- | ---------------------------------------------- |
| Renommer, chemin d'avant (page entière relue) |        116 |         48 |          — |       | référence, IPC non comprise                    |
| Renommer (`update_page_fields`)               |  1,3 à 1,7 |  0,8 à 1,0 |         16 | ✅    | contenu ni lu ni renvoyé                       |
| Déplacer (`move_page`)                        |  0,7 à 1,0 |  0,4 à 0,8 |         16 | ✅    | idem                                           |
| Saisie depuis l'éditeur (`save_doc`), avant   |    29 à 40 |    22 à 33 |         30 |       | même machine, `main`                           |
| Saisie depuis l'éditeur (`save_doc`), après   |    23 à 30 |    19 à 26 |         30 | ✅    | gain surtout dans l'IPC (document non renvoyé) |

Compteur de mots (L1.8) : `save_doc` relit en plus les mots de la page (texte de `search_text`, deux fois au plus
par page et par jour, une fois ensuite). Même base, document de 2 000 blocs, un passage :

| Opération                                         | Froid (ms) | Chaud (ms) | Cible (ms) | Écart | Remarque                         |
| ------------------------------------------------- | ---------: | ---------: | ---------: | ----- | -------------------------------- |
| Saisie depuis l'éditeur (`save_doc`), avec compte |       22,5 |       17,0 |         30 | ✅    | dans l'écart des mesures d'avant |

La synchronisation (`sync_db`) prend son instantané de l'état local sur un lecteur du pool : l'écrivain n'est plus tenu
pendant cette lecture, une saisie n'attend plus le début d'un passage. Durée du passage inchangée.

### Document de 2 000 blocs et 50 images (ADR 0020 §5, lot M1.5)

Mesure ajoutée au jeu de l'ADR 0007. `--run` ajoute 50 photos de synthèse (JPEG de 1 200 × 900 px, ≈ 0,35 Mo
chacune, toutes différentes) au document de 2 000 blocs, d'abord dans son contenu en `data:`, comme les laissait
un import d'avant l'ADR 0020 : la page pèse 23,0 Mo. Une saisie est un caractère tapé dans l'éditeur (`save_doc` :
mise à jour Yjs et JSON du document). Puis la page, tenue en Yjs, est allégée (`lighten_page`, éléments image
modifiés en place dans son état) : 0,45 Mo. Apple M4 Pro, macOS, build `--release`, 30 novembre 2026, deux
passages :

| Opération                                                             |  Froid (ms) |  Chaud (ms) | Cible (ms) | Écart | Remarque                                                   |
| --------------------------------------------------------------------- | ----------: | ----------: | ---------: | ----- | ---------------------------------------------------------- |
| Saisie depuis l'éditeur, document de 2 000 blocs (référence)          | 11,9 à 12,1 | 10,8 à 12,0 |         30 | ✅    | sans les 50 images                                         |
| Saisie dans le document aux 50 images incorporées (23,0 Mo)           |   171 à 172 |   130 à 134 |         30 | ❌    | le contenu entier est réécrit à chaque saisie              |
| Allègement de ce document : 50 images sorties, puis plus rien à faire |   647 à 660 |   2,1 à 2,3 |          — |       | une transaction ; l'écrivain est tenu pendant ce temps     |
| Saisie dans ce document allégé (0,45 Mo, 50 images en pièces jointes) |   8,5 à 9,0 |   7,4 à 8,1 |         30 | ✅    | le contenu ne porte plus que l'identifiant de chaque image |

- Une page restée avec ses images dans son contenu dépasse la cible d'enregistrement de 4 à 6 fois : c'est ce que
  dit l'avertissement de poids au-delà de 2 Mo, et ce que « Alléger les pages » règle.
- L'allègement lit chaque image pour en retirer les métadonnées et en connaître les proportions : ≈ 13 ms par
  image ici. Pendant ce temps l'écrivain est tenu ; les lectures passent (lecteurs du pool), une écriture attend.
  L'interface convertit une page à la fois et rend la main entre deux.
- La pesée d'une page à son ouverture (`page_weight`) : 18 à 19 ms pour une page de 65 Mo (base sur disque), la
  liste des pages à faire (`lighten_candidates`) autant sur cette base d'une page.
- **Base aux nombreuses fiches à image** (essai de la relecture, caisse d'essai en `opt-level = 1`, photos de
  900 × 700 px) : la première écriture relisait le contenu de toutes les fiches à chaque ligne écrite. Avant :
  20 fiches (28 Mo) en 523 ms, 60 fiches (84 Mo) en 2 576 ms, soit 4,9 fois plus pour 3 fois plus de fiches.
  Après (lignes écrites par leur position, base réindexée une fois) : 384 ms et 1 243 ms, soit 3,2 fois plus.
- **Place sur le disque** (même caisse d'essai) : une page de 56 Mo tenue en Yjs, base de 112,5 Mo avant ; après
  l'allègement, 154,6 Mo, plus 42 Mo de pièces jointes : la version « avant une conversion » pèse 42 Mo, et la
  place libérée par le contenu et par l'état Yjs reste dans le fichier. SQLite ne la rend au disque que par un
  `VACUUM`, que l'application ne lance jamais seule.
- **Budget des versions**, à échelle réduite (budget de 20 Mo au lieu de 1 Go) : 40 pages ordinaires avec 6
  versions chacune (240 versions, 1,2 Mo), puis 8 pages lourdes allégées (8 versions « avant une conversion »,
  28 Mo). Avant la décision du 30 novembre 2026 (ADR 0018), le budget retirait les versions les plus anciennes
  d'abord : les 240 versions des pages ordinaires, puis 3 des 8 versions d'avant. Avec la règle retenue (les
  versions d'avant partent les premières) : les 240 versions des pages ordinaires restent, 3 des 8 versions
  d'avant partent pendant l'action (245 versions, 18,8 Mo), et l'entretien suivant n'a rien à retirer. Dans les
  deux cas le fichier de la base reste à 44 Mo ; un `VACUUM` le ramène à 18 à 20 Mo.
- Non mesuré : le passage de synchronisation qui publie la page allégée, et l'ouverture de la page dans l'éditeur
  (rendu compris) avant et après.

### Synchronisation

| Synchronisation               | Durée (ms) | Remarque            |
| ----------------------------- | ---------: | ------------------- |
| Premier passage (coffre neuf) |     8538.8 | 5000 pages envoyées |
| Passage sans changement       |       49.2 | 0 pages envoyées    |

Cible du passage sans changement : 300 ms → ✅

Migration d'un coffre au format 1 (#102), une fois par appareil, en tâche de fond (deux exécutions) :

| Synchronisation                           |    Durée (ms) | Remarque                                        |
| ----------------------------------------- | ------------: | ----------------------------------------------- |
| Amorce des 3 500 documents                | 1 513 à 1 800 | un document à la fois, la base reste disponible |
| Passage qui publie les documents amorcés  | 4 211 à 5 223 | 3 500 versions `yjs` et 3 500 journaux          |
| Passage sans changement, documents en Yjs |       50 à 62 | cible 300 ms                                    |

### Journal Yjs du coffre v2 (#100)

Document de 2 000 paragraphes (forme de `y-prosemirror`) publié d'un bloc, puis 10 000 modifications d'un caractère,
chacune ajoutée au journal avec le compactage par défaut (64 mises à jour ou 256 Kio). Deux exécutions.

| Journal                                 |  Durée (ms) | Cible | Écart | Remarque                                       |
| --------------------------------------- | ----------: | ----: | ----- | ---------------------------------------------- |
| Publication du document initial         |   2,6 à 2,7 |     — |       | une mise à jour                                |
| Ajout d'une mise à jour (p99)           | 0,14 à 0,16 |    16 | ✅    | médiane 0,06                                   |
| Compactage (médiane / max)              |  6 à 7 / 18 |     — |       | 156 compactages, au fil des ajouts             |
| Lecture complète par un nouvel appareil |   5,3 à 5,6 | 1 000 | ✅    | 18 fichiers, 47 Ko dans le coffre              |
| Application au document Yjs             |   3,3 à 3,7 |     — |       |                                                |
| Lecture d'une modification              |        0,07 |     — |       | 1 fichier déchiffré                            |
| Lecture sans changement                 |        0,02 |     — |       | aucun fichier déchiffré (numéros des fichiers) |

### Lignes de base et blocs de recherche déplacés (audit, lot 4)

Même base de référence, exemple `perf`, plusieurs passages en alternance avec `main` (machine partagée, bruit de
±20 ms). Les deux premières lignes mesurent une insertion puis une suppression, et non froid puis chaud.

| Opération                                                 | Avant (ms) | Après (ms) | Cible (ms) | Remarque                                          |
| --------------------------------------------------------- | ---------- | ---------- | ---------: | ------------------------------------------------- |
| Ligne insérée puis retirée au milieu de la base (20 000)  | 730 à 955  | 307 à 420  |        100 | lignes appariées par identifiant, décalage groupé |
| Paragraphe ajouté puis retiré en tête du document (2 000) | 104 à 130  | 32 à 48    |        100 | blocs de recherche appariés par texte             |
| Enregistrement d'une cellule, chaud                       | 83 à 111   | 81 à 89    |        100 | inchangé (rangement par position gardé)           |

- `db_rows` reste rangé par position (aucune migration). Quand le nombre de lignes change, les lignes sont appariées par
  leur identifiant : les suivantes changent seulement de position, par plages, en deux `UPDATE` (positions négatives
  intermédiaires, pour ne jamais heurter la clé). Elles ne sont plus réécrites ni réindexées. Le reste de l'insertion
  (≈ 230 ms) est ce décalage de 10 000 clés dans une table `WITHOUT ROWID`.
- Recherche (#5) : un bloc dont seul le rang change garde sa ligne de `search_text`, renommée ; le déclencheur de
  l'index plein texte ne suit que le texte (`AFTER UPDATE OF text`), rien n'est réindexé.

Interface, base de 20 000 lignes en vue tableau, build de production (moteur de démonstration, Chromium sans écran) :

| Opération                           | Avant                            | Après                      |
| ----------------------------------- | -------------------------------- | -------------------------- |
| Ouverture de la vue                 | 12,4 s                           | 0,9 s                      |
| Frappe dans la recherche de la base | tâches de 2,3 à 4,7 s par touche | une tâche de 78 ms en tout |
| Défilement (crans de 300 px)        | tâches de 1,0 à 1,8 s par cran   | aucune tâche longue        |

Tableau virtualisé dans le défilement de la page (virtualiseur commun avec les vues en cartes), lignes, en-têtes et
pieds en `memo`, recherche différée (`useDeferredValue`). Kanban et arbre des pages : voir le lot 5 ci-dessous.

Tableau regroupé (29 novembre 2026) : même méthode (build de production, moteur de démonstration, Chromium sans écran,
1 400 × 900, trois passages, deux séries après le changement), base de 20 000 lignes et 15 propriétés dont 2 formules,
regroupée par une sélection (8 options, 400 lignes sans valeur) puis par des étiquettes (5 options, une ligne sur trois
dans deux groupes : 26 500 lignes affichées). Les en-têtes de groupe sont des éléments du même virtualiseur.

| Opération                                         | Avant (non regroupé) | Après, non regroupé  | Après, regroupé          |
| ------------------------------------------------- | -------------------- | -------------------- | ------------------------ |
| Ouverture de la page (clic au tableau dessiné)    | 397, 109, 116 ms     | 397, 123, 117 ms     | —                        |
| Passage à la vue (onglet au tableau dessiné)      | 62 à 134 ms          | —                    | 76 à 135 ms              |
| Défilement, 120 images d'un cran de 300 px        | 16,7 ms, aucune > 20 | 16,7 ms, aucune > 20 | 16,7 ms, aucune > 20     |
| Saut en bas de la base                            | 31 à 45 ms           | 41 à 44 ms           | 34 à 43 ms               |
| Éléments montés                                   | 17 lignes            | 17 lignes            | 17 à 19, dont un en-tête |
| Replier ou déplier un groupe                      | —                    | —                    | 35 à 49 ms               |
| « Nouvelle ligne » d'un groupe, au champ du titre | —                    | —                    | 37 à 38 ms               |

Chaque changement de la base (vue, groupe replié, ligne créée) est suivi, avant comme après, d'une tâche de 53 à
127 ms qui commence 500 ms plus tard : l'enregistrement différé de la base (`usePageSaver`) par le moteur de
démonstration, hors du rendu.

Lignes ouvertes comme des pages (ADR 0021, lot R1.1, 29 novembre 2026) : même méthode et même base de 20 000 lignes,
trois passages alternés avant et après sur la même machine, puis la même base avec une icône sur chacune des 20 000
lignes. Une ligne sans icône ne rend rien de plus ; une icône est un élément en ligne dans la cellule du titre, et
la ligne garde sa hauteur.

| Opération                                      | Avant                       | Après, sans icône           | Après, une icône par ligne  |
| ---------------------------------------------- | --------------------------- | --------------------------- | --------------------------- |
| Ouverture de la page (clic au tableau dessiné) | 378 à 410, puis 87 à 134 ms | 383 à 403, puis 84 à 118 ms | 394 à 404, puis 93 à 123 ms |
| Lignes montées                                 | 17                          | 17                          | 17                          |
| Défilement, 120 images d'un cran de 300 px     | 16,7 ms, aucune > 20        | 16,7 ms, aucune > 20        | 16,7 ms, aucune > 20        |
| Saut en bas de la base                         | 25 à 32 ms                  | 29 à 36 ms                  | 27 à 35 ms                  |
| Passage à la vue regroupée par une sélection   | 63 à 127 ms                 | 64 à 125 ms                 | 78 à 123 ms                 |
| Passage à la vue regroupée par des étiquettes  | 77 à 96 ms                  | 79 à 81 ms                  | 79 à 92 ms                  |

Les fourchettes se recouvrent : pas de régression mesurable, et aucune tâche longue pendant le défilement.

Cœur, `cargo run --release -p inkoi-core --example perf`, quatre passages alternés avec `main` : un résultat de
recherche trouvé dans une ligne porte désormais le titre et l'icône de cette ligne (`search_row`), lus dans `db_rows`
pour les seuls résultats gardés, un par base au plus. La lecture parcourt les lignes de la base trouvée (`instr` sur
l'identifiant, puis `json_extract` sur les rares lignes qui le citent) : environ 4 ms pour la base de 20 000 lignes.

| Opération (froid / chaud, ms)                                | Avant (`main`)            | Après                     | Cible |
| ------------------------------------------------------------ | ------------------------- | ------------------------- | ----: |
| Recherche dans le contenu (FTS5, 50 résultats)               | 16,8 à 17,5 / 7,7 à 8,1   | 19,8 à 21,0 / 11,5 à 12,1 |    50 |
| Recherche dans un espace                                     | 10,5 à 10,9 / 8,4 à 9,3   | 13,8 à 15,5 / 12,0 à 14,1 |    50 |
| Recherche pendant la frappe (préfixe)                        | 8,0 à 8,4 / 7,9 à 8,2     | 11,7 à 12,3 / 11,7 à 12,4 |    50 |
| Recherche d'une ligne de la base de 20 000 lignes (nouvelle) | —                         | 9,9 à 11,0 / 7,2 à 7,8    |    50 |
| Ouverture de la base de 20 000 lignes (lecture)              | 29,3 à 30,4 / 23,6 à 25,1 | 29,8 à 34,1 / 24,5 à 34,8 |     — |
| Enregistrement d'une cellule de la base de 20 000 lignes     | 39,9 à 41,6 / 32,1 à 33,5 | 39,9 à 43,9 / 32,0 à 36,1 |   100 |

La recherche coûte donc 3 à 4 ms de plus quand la base de 20 000 lignes est parmi les résultats, et reste quatre fois
sous la cible. Une table d'index des lignes par identifiant l'éviterait, au prix d'une migration : non retenu pour ce
lot, qui ne change pas le stockage. Lecture et écriture de la base : inchangées (le cœur ne lit pas ces champs).

Ligne en pleine page et en onglet (ADR 0021 §4, lot R1.2, 30 novembre 2026) : même base de 20 000 lignes dans le
moteur de démonstration, build de production servi par `vite preview`, Chromium sans écran, trois passages alternés
avant (`main`) et après. Chaque durée va du geste au dessin (deux images après que l'élément attendu est là) ; les
lectures du moteur sont comptées pendant l'opération. Aucun changement dans le cœur : ses mesures ne bougent pas.

| Opération (ms)                                                 | Avant                    | Après                    | Lectures du moteur (après)       |
| -------------------------------------------------------------- | ------------------------ | ------------------------ | -------------------------------- |
| Ouverture de la base (palette, Entrée → tableau dessiné)       | 385 à 395, puis 96 à 126 | 376 à 402, puis 95 à 122 | la base, une fois                |
| Onglet de la base, depuis une autre page                       | 113 à 126                | 94 à 128                 | la base, une fois                |
| Ligne ouverte en volet                                         | 57 à 72                  | 61 à 96                  | le contenu de la ligne           |
| Fiche agrandie (le calque, retiré)                             | 28 à 31                  | —                        | —                                |
| Du volet à la pleine page                                      | —                        | 75 à 86                  | le contenu de la ligne           |
| Ligne suivante, en pleine page                                 | —                        | 71 à 89                  | le contenu de la ligne           |
| Retour à la base par le fil d'Ariane                           | —                        | 37 à 60                  | aucune                           |
| Onglet d'une ligne, depuis une autre page (comme au lancement) | —                        | 141 à 158                | la base, une fois, et le contenu |

- **Une ligne en onglet lit la base une fois**, comme l'onglet de la base, puis le contenu de cette ligne seule
  (jamais `getRowContents`, qui lit tous les contenus). Elle coûte 30 à 40 ms de plus que l'onglet de la base : son
  éditeur se crée dans la même tâche que la lecture de la base (tâche de 80 à 98 ms, contre 52 à 69 ms pour la base).
  L'onglet lui-même s'affiche sans rien lire : il garde le titre et l'icône de sa ligne.
- **De la base à l'une de ses lignes, et retour, rien n'est relu** : la base reste montée, seul le contenu de la
  ligne est demandé à l'ouverture.
- **Volet** : quelques millisecondes de plus quand le panneau de droite est ouvert, parce qu'il se remplit dès que
  l'éditeur de la ligne devient l'éditeur actif (la liste d'Insérer n'était pas montée devant une base).
- **Onglets des lignes tenus à jour** (`useRowTabs`) : sans onglet de ligne sur la base, rien n'est parcouru ; avec,
  une recherche par onglet dans les lignes à chaque changement de la base, hors du rendu.

Corrections de la relecture (30 novembre 2026), même méthode, deux passages : une lecture attend désormais les
écritures en cours de la même page (`backend/readAfterWrite.ts`), et changer de page écrit d'abord ce qui attendait.
Sans écriture en cours, la lecture part tout de suite : ouverture de la base 380 à 396 ms, puis 88 à 115 ms ; onglet
de la base 112 à 138 ms ; onglet d'une ligne 131 à 159 ms ; mêmes lectures comptées. Avec une écriture en cours de
la page que l'on ouvre, la lecture attend sa fin (32 à 36 ms pour une cellule de la base de 20 000 lignes, dans le
cœur) : c'est le prix d'un contenu à jour. Quitter l'onglet d'une ligne pour une autre page ne monte plus la vue de
sa base le temps du chargement ; ce gain n'a pas été mesuré.

Seconde série de corrections (30 novembre 2026), même méthode, deux passages alternés avec le build précédent : les
écritures d'une même page partent désormais dans l'ordre (une écriture attend celles de sa page émises avant elle),
et la saisie d'un champ démonté part pendant le démontage, dans l'écriture de la base. Sans écriture en cours, rien
n'attend, et les temps ne bougent pas : ouverture de la base 380 à 401 ms, puis 68 à 127 ms (avant : 387 à 396, puis
93 à 122) ; volet 43 à 85 ms (47 à 81) ; pleine page 54 à 75 ms (62 à 87) ; retour à la base 30 à 56 ms (29 à 57) ;
ligne suivante 54 à 73 ms (61 à 73) ; onglet de la base 95 à 122 ms (92 à 132) ; onglet d'une ligne 131 à 155 ms
(105 à 157) ; mêmes lectures comptées. Deux écritures de la même page émises coup sur coup ne se chevauchent plus :
la seconde part quand la première a répondu.

### Kanban et arbre des pages virtualisés (audit, lot 5)

Moteur de démonstration, Chromium sans écran (Playwright, fenêtre de 1 400 × 900), même machine, 21 novembre 2026.
Données créées dans la page par le moteur (`backend`, importé de `/src/lib/backend/index.ts` en développement, du
morceau `demo-*.js` trouvé par `performance.getEntriesByType('resource')` en production) : une base de 20 000 lignes
en kanban (4 colonnes de 5 000 cartes, 3 propriétés), puis 50 dossiers de 99 pages (5 016 pages, toutes dépliées).
Tâches longues comptées par un `PerformanceObserver` (`longtask`) jusqu'à 1,5 s de calme.

Build de production (`vite build`, `vite preview`) :

| Opération                                                    | Avant                                         | Après                                             |
| ------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------- |
| Ouverture du kanban de 20 000 cartes                         | 17,0 s ; 4 tâches longues, dont une de 13,3 s | 0,49 s ; une tâche de 71 ms                       |
| Cartes montées                                               | 20 000                                        | 60                                                |
| Arbre de 5 016 pages dépliées : chargement                   | 2 tâches longues (1,1 s au plus)              | une tâche de 67 ms                                |
| Renommer depuis l'arbre, jusqu'à l'image suivante (3 essais) | 575 à 662 ms ; une tâche de 544 à 755 ms      | 47 à 55 ms ; aucune tâche longue (une fois 52 ms) |
| `updatePage` puis relecture de toute la liste (3 essais)     | tâches de 483 à 585 ms                        | aucune tâche longue (une fois 56 ms)              |
| Défilement de l'arbre (10 crans de 900 px)                   | 13 tâches longues (120 ms au plus)            | aucune tâche longue                               |
| Lignes de l'arbre montées                                    | 5 016                                         | 33                                                |

Mode développement (`npm run dev`, React non optimisé) :

| Opération                            | Avant                              | Après                              |
| ------------------------------------ | ---------------------------------- | ---------------------------------- |
| Ouverture du kanban de 20 000 cartes | 88,6 s ; une tâche longue de 78 s  | 0,98 s ; 3 tâches (114 ms au plus) |
| Renommer depuis l'arbre              | 2,5 s ; une tâche de 2,4 s         | 156 ms ; une tâche de 123 ms       |
| Défilement de l'arbre                | 11 tâches longues (757 ms en tout) | 6 tâches longues (472 ms en tout)  |

- **Kanban** (`BoardView.tsx`, `CardList`) : chaque colonne, et chaque case du kanban groupé, défile et ne monte que
  ses cartes visibles (`useVirtualizer`, hauteur estimée d'après les propriétés renseignées et l'image, puis
  mesurée). Le `SortableContext` connaît toutes les cartes ; seules les cartes montées sont des cibles, la colonne
  entière reste une cible de dépôt. La carte saisie reste montée pendant le glisser (`rangeExtractor`). Au clavier,
  flèches haut et bas, Début et Fin passent d'une carte à l'autre (la colonne défile jusqu'à la carte). Pendant un
  glisser au clavier, gauche et droite visent la colonne voisine à la même hauteur (avant : saut de deux colonnes ou
  aucun, selon le défilement du tableau), et le focus suit la carte déposée. Les cases du
  kanban groupé défilent au-delà de 70 % de la hauteur de l'écran.
- **Arbre des pages** (`PagesPanel.tsx`) : lignes virtualisées dans `.tree-scroll`, posées à leur place. La ligne qui
  a le focus (tabulation itinérante) et celle que l'on renomme restent montées hors de la vue ; le focus clavier
  (flèches, Début, Fin, recherche à la frappe, Alt + flèches) fait d'abord défiler jusqu'à la ligne (`scrollToIndex`).
  Le glisser (`useTreeDrag`) lit les lignes montées sous le pointeur : rien n'a changé, le défilement automatique
  monte les suivantes. Chaque ligne garde `aria-level`, `aria-posinset` et `aria-setsize`.
- `AnimatePresence` retiré de l'arbre : en défilant, chaque ligne montée aurait joué son fondu et chaque ligne sortie
  serait restée le temps du sien. Seules les lignes vraiment nouvelles (page créée, dossier déplié) entrent en fondu
  CSS, coupé par « réduire les animations » ; replier un dossier n'a plus de fondu de sortie.

### Interface (mode démo, Chromium sans écran)

| Mesure                                                                                               |                                    Résultat |  Cible | Écart     |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------: | -----: | --------- |
| Accueil affiché après le début de la navigation (build de production, `vite preview`, 5 chargements) |                                550 à 620 ms | 800 ms | ✅        |
| Latence du trait, carnet de démonstration (240 points)                                               | médiane 2,6 ms · 95 % 13,8 ms · max 17,6 ms |  16 ms | ✅ (95 %) |

## Lecture

- **Rétroliens** : réglés par #96 (index `links`) : 2 ms au lieu de 79 ms, pour une cible de 5 ms ; l'enregistrement
  du document de 2 000 blocs reste autour de 9 à 12 ms à chaud (les liens ne sont réécrits que s'ils changent).
- **Recherche dans le contenu** : réglée par #5 (FTS5) : 16 à 19 ms au lieu de 1,7 s ; l'index coûte environ 4 ms à
  l'enregistrement du document de 2 000 blocs (13 à 16 ms à chaud, cible 30 ms). **Agenda** : réglé par #98 (`tasks`).
- **Carnet de 200 pages et 50 000 tracés** : réglé par #2 (table `notebook_pages`). L'interface l'ouvre en 2 à 7 ms
  (avant : 357 à 1 055 ms pour la même lecture, une seule page) ; les tracés de 3 pages affichées se lisent en 5 à
  14 ms en défilant. La lecture complète (synchronisation, export, corbeille), hors du chemin de l'interface, reste
  autour d'1 s à froid comme avant ; à chaud, 590 à 620 ms dans la mesure d'ensemble, 300 ms isolée (analyse des
  50 000 tracés en JSON).
- **Base de 20 000 lignes** : 93 ms à froid, lecture seule ; le filtre et le tri se font dans l'interface. La table
  `db_rows` (B2) sortira les lignes du JSON.
- Lecture et enregistrement du grand document, recherche dans les titres et passage de synchronisation sans changement
  tiennent leurs cibles.
- **Orthographe (#103)**, document de 2 000 blocs (30 000 mots, Node) : 45 à 51 ms pour découper tout le document à
  l'ouverture, puis 4 ms après une frappe (mots gardés en cache par bloc, seul le bloc modifié est redécoupé). La
  vérification elle-même tourne dans un Web Worker (Hunspell en WebAssembly) et n'envoie que les mots jamais vus :
  rien ne bloque la saisie.

## Tableau blanc : prototype W1.0 (#618, 7 décembre 2026)

Prototype de l'ADR 0023 § 2 : le canevas maison (`src/features/whiteboard/prototype/`) contre le mode `board` des
diagrammes (React Flow, `DiagramCanvas` monté tel quel), sur le même tableau de référence fabriqué par le code (graine
618 : 1 000 post-its, 400 formes, 300 textes, 100 images, 50 cadres, 150 connecteurs, 20 000 tracés, 300 régions de
2 048 unités). Conclusion et règle de choix : ADR 0023 § 2.

**Méthode** (`spikes/whiteboard/measure.mjs`, à rejouer telle quelle : `spikes/whiteboard/README.md`) :

- ouverture : du choix du moteur au premier rendu, puis à la vue entièrement peinte ;
- déplacement : quatre glisser de 900 × 450 px, un pas par image ;
- zoom : Ctrl + molette sous le pointeur, de 100 % à 10 %, à 200 %, puis vers 100 %, au même pas pour les deux
  moteurs (formule de d3-zoom) ;
- « tout afficher » : jusqu'à la vue peinte ;
- trait : quatre tracés de 60 points à 100 %, un point toutes les 8 ms. La latence suit la définition de
  `inkLatency.ts` : de l'évènement au `requestAnimationFrame` suivant. Le traitement, lui, va du début de
  l'évènement à la fin de son traitement par la page ;
- Chromium seulement : tâches longues (`PerformanceObserver`), tas JavaScript (`performance.memory`, arrondi), et
  trace du compositeur (`PipelineReporter`, `EventLatency`) pour les images réellement présentées ou perdues et le
  délai de l'entrée jusqu'à l'écran.

Deux machines, avec le même script. Build de production servi par `vite preview`, fenêtre de 1 280 × 800, page neuve
pour chaque passage, ordre des moteurs alterné. Le tableau se fabrique en 113 à 199 ms (conteneur), hors de la
mesure d'ouverture. « Sans encre » : le mode `board` moins ses 20 000 tracés, borne basse de l'option A (React Flow
avec l'encre en tuiles).

### Conteneur Linux sans GPU (session de la PR, densité 1)

Linux, Xeon 2,3 GHz, 4 cœurs, 15 Go, sans GPU ni écran. Chromium 158.0.8127.88 sans interface, en rendu logiciel
(WebGL annonce SwiftShader), et WebKit 26.6 (portage WebKitGTK) de Playwright 1.63. Trois passages par moteur, deux
pour « sans encre ».

| Mesure                                             | Canevas maison, Chromium    | Canevas maison, WebKit  | Mode `board`, Chromium                  | Mode `board`, WebKit | `board` sans encre, Chromium | `board` sans encre, WebKit | Cible    |
| -------------------------------------------------- | --------------------------- | ----------------------- | --------------------------------------- | -------------------- | ---------------------------- | -------------------------- | -------- |
| Ouverture, premier rendu (ms)                      | 50–53                       | 118–192 (1 144 à froid) | 5 280–5 432                             | 6 270–6 986          | 623–657                      | 1 245–1 299                | < 400    |
| Ouverture, vue peinte (ms)                         | 59–66                       | 173–245 (1 708 à froid) | idem                                    | idem                 | idem                         | idem                       |          |
| Tâches longues à l'ouverture (ms)                  | aucune                      | non mesuré              | 4 420–4 644 et 726–782                  | non mesuré           | 275–285 et 296–341           | non mesuré                 |          |
| Déplacement : intervalle p95 / max (ms)            | 16,7–16,8 / 16,8            | 22–27 / 35–207          | 16,8 / 83–100                           | 46–55 / 253–297      | 16,7–16,8 / 16,8             | 48 / 58–61                 | 16,7     |
| Déplacement : images > 50 ms, tâches longues       | 0, aucune                   | 0–2                     | 2–3, trois ou quatre de 55 à 99 ms      | 13–19                | 0, aucune                    | 4–7                        | 0        |
| Zoom : intervalle p95 / max (ms)                   | 16,7–16,8 / 16,8–33,3       | 93–121 / 227–945        | 16,7–16,8 / 16,8–33,3                   | 59–69 / 94–220       | 16,7 / 16,8                  | 46–47 / 54–58              | 16,7     |
| Zoom : images > 50 ms, tâches longues              | 0, aucune                   | 13–23                   | 0, aucune                               | 20–26                | 0, aucune                    | 5                          | 0        |
| « Tout afficher » (ms)                             | 85–114 (zoom 2,3 %)         | 293–412                 | 46–78, zoom bloqué à 10 %               | 163–180, idem        | 35, idem                     | 157–172, idem              | < 200    |
| Latence du trait : médiane / p95 / max (ms)        | 2,6–3,3 / 17,3–17,6 / 18–19 | 7–10 / 17–21 / 36–37    | 4,4–4,6 / 14,6–16,4 / 18–19             | 9 / 16 / 119–124     | — / 10,4–16,9 / —            | — / 16 / —                 | p95 < 16 |
| Traitement d'un point, p95 (ms)                    | 0,6                         | 1                       | 0,6–0,7                                 | 1                    | 0,7–0,8                      | 1                          |          |
| Fin d'un tracé, jusqu'à l'image peinte (ms)        | 17–30                       | 20–39                   | 6–30, tâches de 51 à 80 ms en traçant   | 36–52                |                              |                            |          |
| Nœuds du DOM                                       | 353                         | 353                     | 22 513 (23 355 après « tout afficher ») | 22 513               | 2 513                        | 2 513                      |          |
| Tas JavaScript                                     | 60 Mo                       | non mesuré              | 254 à 588 Mo                            | non mesuré           | 97 Mo                        | non mesuré                 |          |
| Tuiles d'encre en mémoire, après « tout afficher » | 90 Mo (plafond : 96 Mo)     | 90 Mo                   | —                                       | —                    | —                            | —                          |          |

Trace du compositeur de Chromium, conteneur (trois passages) :

| Geste       | Moteur         | Images perdues | Entrée jusqu'à l'écran, médiane / p95 (ms) |
| ----------- | -------------- | -------------: | -----------------------------------------: |
| Déplacement | canevas maison |      28 à 33 % |                              34–35 / 37–38 |
| Déplacement | mode `board`   |           33 % |                              23–24 / 29–31 |
| Déplacement | sans encre     |        3 à 5 % |                                          — |
| Zoom        | canevas maison |           31 % |                              66–67 / 74–75 |
| Zoom        | mode `board`   |      25 à 27 % |                              44–45 / 58–67 |
| Zoom        | sans encre     |      15 à 19 % |                                          — |
| Tracés      | canevas maison |       0 à 10 % |                                  — / 26–40 |
| Tracés      | mode `board`   |        5 à 7 % |                                  — / 35–42 |

Le nombre d'images présentées par seconde (30 à 57) suit le rythme du script, un pas par aller-retour avec la page,
et ne se lit pas comme une fréquence d'affichage.

Zoom lent du canevas maison dans WebKit, essai ponctuel (même zoom, un passage par variante, une feuille de style
ajoutée par Playwright) :

- couche des objets cachée : p95 26–29 ms, aucune image de plus de 50 ms ;
- ombres, arrondis et `will-change` retirés : 37 ms, 2 images de plus de 50 ms ;
- ombres seules retirées : 69 ms, 14 images ;
- encre cachée : inchangé.

### Mac, Chromium en rendu logiciel et WebKit (relecture locale de la PR, densité 2)

Mesures rejouées lors de la relecture de la PR, avec `measure.mjs` pointé vers un Playwright déjà installé :
`--runs 3 --dpr 2 --engines canvas,board,board-noink`. Apple M4 Pro, 14 cœurs, 48 Go, macOS 27.3. Navigateurs sans
interface : Chromium 153 (« headless shell ») et WebKit 27.2 de Playwright, le WebKit de macOS mais pas WKWebView.
Ni stylet ni écran. **Sans argument, ce Chromium rend en logiciel** (WebGL annonce SwiftShader) : ces colonnes ne
sont pas « avec GPU ». Dans WebKit, WebGL annonce « Apple GPU », un nom masqué : l'usage du GPU pour composer la page
n'y est pas vérifié.

| Mesure                                  | Canevas maison, Chromium    | Canevas maison, WebKit | Mode `board`, Chromium    | Mode `board`, WebKit | `board` sans encre, Chromium | `board` sans encre, WebKit | Cible    |
| --------------------------------------- | --------------------------- | ---------------------- | ------------------------- | -------------------- | ---------------------------- | -------------------------- | -------- |
| Ouverture, premier rendu (ms)           | 29–33                       | 33                     | 1 616–1 700               | 1 973–2 035          | 189–192                      | 397–404                    | < 400    |
| Ouverture, vue peinte (ms)              | 45–50                       | 49–51                  | idem                      | idem                 | idem                         | idem                       |          |
| Tâches longues à l'ouverture (ms)       | aucune                      | non mesuré             | 1 486 et 188              | non mesuré           | non relevé                   | non mesuré                 |          |
| Déplacement : intervalle p95 (ms)       | 16,7–16,8                   | 19 (max 19)            | 16,7–16,8                 | 19 (max 87–88)       | 16,7–16,8                    | 18                         | 16,7     |
| Déplacement : images > 50 ms            | 0, aucune tâche longue      | 0 (aucune > 20 ms)     | 0                         | 7                    | 0                            | 0                          | 0        |
| Zoom : intervalle p95 / max (ms)        | 16,8 / 33                   | 19–20 / 31–55          | 16,8                      | 18–19                | 16,7–16,8                    | 17–18                      | 16,7     |
| Zoom : images > 50 ms (> 20 ms)         | 0 (0 à 2)                   | 0 à 1 (5 à 7 sur 171)  | 0                         | 0                    | 0                            | 0                          | 0        |
| « Tout afficher » (ms)                  | 130–132 (44–49 à densité 1) | 74                     | 24–33, zoom bloqué à 10 % | 70–74, idem          | 30–31, idem                  | 54–70, idem                | < 200    |
| Latence du trait : médiane / p95 (ms)   | 4,9–5 / 6,7–7,1             | 8–9 / 16–17            | 4,9–5 / 6,5–7             | 9–10 / 17            | 5 / 6,6–7,2                  | 9–10 / 16–17               | p95 < 16 |
| Traitement d'un point, p95 (ms)         | 0,2                         | 1                      | 0,2                       | 1                    | 0,2                          | 1                          |          |
| Nœuds du DOM / tas JavaScript           | 353 / 60 Mo                 | 353 / non mesuré       | 22 513 / 842 Mo           | 22 513 / non mesuré  | 2 513 / 97 Mo                | 2 513 / non mesuré         |          |
| Tuiles d'encre, après « tout afficher » | 96 Mo (plafond atteint)     |                        | —                         | —                    | —                            | —                          |          |

Trace du compositeur de Chromium en rendu logiciel, Mac :

| Geste       | Moteur         |                              Images perdues | Entrée jusqu'à l'écran, p95 (ms) |
| ----------- | -------------- | ------------------------------------------: | -------------------------------: |
| Déplacement | canevas maison |                                     0 à 1 % |                               27 |
| Déplacement | mode `board`   |                                     0 à 1 % |                               20 |
| Déplacement | sans encre     |                                         1 % |                                — |
| Zoom        | canevas maison | 11 à 15 % à densité 2 (1 à 2 % à densité 1) |                            54–55 |
| Zoom        | mode `board`   |                                    4 à 16 % |                            50–51 |
| Zoom        | sans encre     |                                     0 à 4 % |                                — |
| Tracés      | canevas maison |                                     0 à 1 % |                            14–15 |
| Tracés      | mode `board`   |                                         2 % |                               12 |
| Tracés      | sans encre     |                                         0 % |                                — |

Dans WebKit, `performance.now()` est arrondi à la milliseconde, et le plancher mesuré est de 17 à 19 ms par image,
même pour le mode `board` sans encre : 19 ms au 95ᵉ centile y est le plancher de la mesure, et la latence de 16 à
17 ms la même dans les deux moteurs. Sur le Mac, le bundle a aussi été recompté : 7,2 Ko gzip pour le canevas,
95,9 Ko pour le mode `board`.

### Mac, Chromium avec GPU (relecture locale de la PR, densité 2)

Même machine, même script, `--runs 3 --dpr 2 --args "--use-angle=metal"` : WebGL annonce « ANGLE (Apple, ANGLE Metal
Renderer: Apple M4 Pro) ».

| Mesure                                                         | Canevas maison                                                              | Mode `board`                                   | `board` sans encre                 | Cible    |
| -------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------- | -------- |
| Ouverture, premier rendu (ms)                                  | 33 (peinte 49–50), aucune tâche longue                                      | 1 573–1 598 (tâches de 1 381–1 410 et 172–176) | 182–202 (tâches de 83–99 et 89–91) | < 400    |
| Déplacement : intervalle p95 (ms), images > 50 ms              | 16,7–16,8, 0 (1 image > 20 ms, max 33), aucune tâche longue                 | 16,7–16,8, 0 à 1 (max 83 sur un passage)       | 16,7–16,8, 0                       | 16,7 ; 0 |
| Zoom : intervalle p95 (ms), images > 50 ms                     | 16,7–16,8 ; 0 sur deux passages, 1 sur le troisième (67, sans tâche longue) | 16,7, 0                                        | 16,7–16,8, 0                       | 16,7 ; 0 |
| « Tout afficher » (ms)                                         | 38–55                                                                       | 29–33, zoom bloqué à 10 %                      | 30–31, idem                        | < 200    |
| Latence du trait : médiane / p95 (ms)                          | 3,6–3,7 / 6,4–6,7 sur deux passages, 18,5 sur le troisième                  | 3,7 / 5,8–14,5                                 | 3,6–4,1 / 6,5–11                   | p95 < 16 |
| Traitement d'un point, p95 (ms)                                | 0,6                                                                         | 0,6–0,7                                        | 0,6–0,7                            |          |
| Compositeur, images perdues : déplacement / zoom / tracés      | 1 % / 0 à 3 % / 0 %                                                         | 0 à 3 % / 0 % / 2 %                            | 1 % / 0 % / 0 %                    |          |
| Entrée jusqu'à l'écran, p95 : déplacement / zoom / tracés (ms) | 20 / 50 / 8–20                                                              | 21 / 50 / 7–16                                 | 21–22 / 51 / 8–14                  |          |
| Tas JavaScript                                                 | 54–60 Mo, plus 96 Mo de tuiles                                              | 225 Mo à 1,1 Go                                | 92–97 Mo                           |          |

### Poids et lecture

**Poids ajouté au lot** (`node spikes/whiteboard/bundle.mjs`, après `npm run build` ; ce que le morceau charge en plus
de l'entrée) : canevas maison 17,6 Ko minifiés, **7,2 Ko gzip** (l'encre perfect-freehand est déjà dans l'entrée) ;
mode `board` 291,5 Ko, **96,0 Ko gzip** (page Diagramme, React Flow et ses styles) ; fenêtre du prototype et
instruments 4,8 Ko gzip, générateur 1,3 Ko gzip, tous deux hors du produit.

**Lecture** :

- **Sur le Mac, le canevas maison tient presque toutes les cibles dans les trois jeux**, avec ces écarts :
  - Chromium avec GPU : cibles tenues sur deux passages sur trois ; le troisième a une image de 67 ms au zoom (sans
    tâche longue) et une latence au 95ᵉ centile de 18,5 ms ;
  - Chromium en rendu logiciel : cibles tenues, mais le compositeur perd 11 à 15 % des images au zoom à densité 2
    (0 à 3 % avec le GPU) ;
  - WebKit : 0 à 1 image de plus de 50 ms au zoom par passage et latence de 16 à 17 ms, au plancher de la mesure et
    comme le mode `board`.
- **Sur le conteneur, il ne les tient pas dans WebKit**, et le compositeur de Chromium perd un tiers des images dans
  les deux moteurs. Le zoom lent de WebKit y vient de la couche HTML des objets (essai ci-dessus).
- **L'écart entre les deux machines n'a pas de cause unique établie** : le Mac en rendu logiciel tient aussi les
  cibles, l'écart vient donc au moins autant du processeur (Xeon 2,3 GHz à 4 cœurs contre M4 Pro) que du GPU, et pour
  WebKit du portage (WebKitGTK contre WebKit de macOS). Aucune mesure ne les sépare. Seul effet isolé du GPU : sur le
  Mac, les images perdues au zoom passent de 11–15 % à 0–3 %.
- Le mode `board` paie à l'ouverture ses 20 000 tracés en SVG : 1,4 à 1,6 s de plus sur le Mac, 4,7 s sur le
  conteneur, et un tas de 225 Mo à 1,1 Go sur le Mac. Sans encre, il s'ouvre en 182 à 202 ms (Chromium) et 397 à
  404 ms (WebKit) sur le Mac, 0,6 et 1,3 s sur le conteneur, et tient alors le déplacement et le zoom sur le Mac. Son zoom minimum de 10 % ne montre pas le tableau
  entier.
- La latence du trait ne départage pas les moteurs sur une même machine : le traitement d'un point coûte 0,2 à 1 ms,
  le reste est l'attente de l'image suivante, et elle varie d'un passage à l'autre dans les deux moteurs (jusqu'à
  18,5 ms pour le canevas et 14,5 ms pour `board`, dans Chromium avec GPU). Elle se juge au stylet, dans une vraie WebView.
- À densité 2, « tout afficher » atteint le plafond de 96 Mo de tuiles (1 Mo par tuile) ; la vue seule peut en
  demander jusqu'à 88. Au plafond, les tuiles les moins récemment vues hors de la vue sont oubliées, puis repeintes
  au retour (coût non mesuré).
- Ce qu'aucune des deux machines ne mesure : un poste modeste avec GPU (portable Windows, WebView2) — le M4 Pro est un
  poste rapide, le conteneur un pire cas —, le stylet, un écran à 120 Hz, WKWebView, WebView2, WebKitGTK de Tauri, et
  la mémoire de la WebView entière (canevas compris, au Moniteur d'activité). Depuis ces mesures, `measure.mjs` écrit
  pour chaque passage le rendu annoncé par WebGL, pour qu'une mesure dise elle-même si elle a eu le GPU.

## Tableau blanc : vue (lot W1.2, #620, 17 décembre 2026)

La vue du tableau blanc (`src/features/whiteboard/`, ADR 0023 § 6 et 7) sur le tableau de référence (graine 618 :
1 000 post-its, 400 formes, 300 textes, 100 images, 50 cadres, 150 connecteurs, 20 000 tracés, 308 régions une fois
rangé). **Aucune cible n'est déclarée tenue pour l'application** : l'ADR demande de la juger dans WKWebView et
WebView2 (amendement du § 2, point 5), ce que cette machine ne peut pas faire. De quoi le mesurer sur un Mac :
`spikes/whiteboard/README.md`, « Dans l'application » (base de référence du cœur, `in-app.js`).

**Méthode.** Le script du prototype (`spikes/whiteboard/measure.mjs`), dont le moteur « canvas » est maintenant la
vraie vue : le tableau de référence est écrit dans une page du moteur de démonstration, lu par régions
(`getWhiteboardRegions`) et écrit par `writeWhiteboard`, comme dans l'application. Build de production servi par
`vite preview`, fenêtre de 1 280 × 800, page neuve par passage, trois passages. Mêmes gestes qu'au lot W1.0, plus
deux mesures : « tout afficher » une seconde fois, et la mémoire des tuiles au plafond avec le retour sur une zone
oubliée (la vue avance d'un écran à la fois jusqu'à ce que des tuiles soient oubliées, puis revient).

**Ce que le moteur de démonstration fausse.** Il lit et écrit sur le fil de l'interface, en mémoire, là où le cœur
travaille à part et répond par l'IPC de Tauri. Trois corrections, faites dans ce lot, pour s'en approcher :

- il ne copie plus tout le tableau à chaque appel (`storedBoard`) : la copie de 22 000 objets coûtait 300 à 440 ms
  par lecture de région, et « tout afficher » prenait 4,4 s ;
- il rend les objets d'une région relus depuis du JSON, dont le texte est préparé avant la mesure : le cœur garde
  ses régions en texte, l'interface ne paie que la lecture ;
- il répond aux lectures dans une tâche à part : lue dans l'image qui la demandait, une région la retardait (une
  tâche de 51 à 67 ms au zoom arrière).

Le temps de l'IPC n'est pas simulé. Le premier « tout afficher » lit les 308 régions, soit 15 Mo de JSON : c'est
la mesure la plus dépendante du transport, donc la moins transposable.

**Machine** : conteneur Linux de la session, Xeon 2,3 GHz, 4 cœurs, 15 Go, sans GPU ni écran ; Chromium
158.0.8127.88 sans interface, en rendu logiciel (WebGL annonce SwiftShader). Le WebKit de Playwright n'est pas
installé sur cette machine : il n'est pas mesuré. C'est le « pire cas » du lot W1.0 (serveur lent, sans GPU), pas
un poste visé.

| Mesure (cible de l'ADR 0023 § 6)                                       | Densité 1                     | Densité 2                                  |
| ---------------------------------------------------------------------- | ----------------------------- | ------------------------------------------ |
| Ouverture, premier rendu, lecture de la page comprise (< 400 ms)       | 66–70 ms                      | 88–99 ms                                   |
| Ouverture, vue lue et peinte                                           | 100–133 ms                    | 183–197 ms                                 |
| Lecture de la page légère (moteur de démonstration)                    | 8–12 ms                       | 7–11 ms                                    |
| Déplacement : intervalle p95, images > 50 ms, tâches longues           | 16,7–16,8 ms ; 0 ; aucune     | 16,7–16,8 ms ; 0 à 1 (67 ms) ; aucune      |
| Zoom : intervalle p95, images > 50 ms, tâches longues                  | 16,8 ms ; 0 ; aucune          | 33,4–50 ms ; 4 à 10 ; 6 à 16 de 50 à 77 ms |
| Compositeur, images perdues (déplacement / zoom)                       | 25–30 % / 28–29 %             | 33–34 % / 49–52 %                          |
| « Tout afficher », première fois : 308 régions lues (< 200 ms)         | 475–491 ms                    | 724–743 ms                                 |
| « Tout afficher », déjà lu                                             | 19–24 ms                      | 49–62 ms                                   |
| Latence du trait : médiane / p95 / max (< 16 ms au p95)                | 2,7–3,4 / 7,6–17,4 / 18–21 ms | 10,3–10,7 / 15,4–16,4 / 23–107 ms          |
| Traitement d'un point, p95                                             | 0,5–0,6 ms                    | 0,7–0,9 ms                                 |
| Fin d'un tracé : du relâchement à la tuile repeinte, écriture comprise | 16–28 ms                      | 23–28 ms                                   |
| Mémoire des tuiles au plafond / plafond                                | 96 / 96 Mo                    | 192 / 192 Mo                               |
| Écrans parcourus avant la première tuile oubliée                       | 20 (3 tuiles oubliées)        | 9 (12 tuiles oubliées)                     |
| Retour sur la zone oubliée, jusqu'à la vue repeinte                    | 33–34 ms, sans tâche longue   | 50–67 ms, sans tâche longue                |
| Tas JavaScript après « tout afficher »                                 | 131–139 Mo                    | 72–139 Mo                                  |
| Nœuds du DOM à l'ouverture (objets montés)                             | 1 147 (154)                   | 1 147 (154)                                |

Poids ajouté au lot (`node spikes/whiteboard/bundle.mjs`) : **71,6 Ko minifiés, 26,9 Ko gzip** (70,8 et 26,5 avant
les corrections de relecture) pour la vue, son moteur, sa session et ses styles, dans leur propre morceau chargé à
la première ouverture d'un tableau
(`scripts/check-bundle.mjs` refuse qu'il rejoigne le démarrage). Le canevas du prototype pesait 7,2 Ko gzip ; le
mode `board`, 97,1 Ko.

Ce que disent ces chiffres :

- **À densité 1, la vue tient l'ouverture, le déplacement et le zoom** sur cette machine, sans tâche longue, à 20 000
  tracés et 2 000 objets : 66 à 70 ms d'ouverture (50 à 53 ms pour le prototype, qui avait tout en mémoire), aucune
  image de plus de 50 ms.
- **La latence du trait est au bord de la cible** : 95ᵉ centile de 7,6 à 17,4 ms selon le passage, comme le
  prototype sur la même machine (17,3 à 17,6 ms). Traiter un point coûte 0,5 à 0,6 ms : le reste est l'attente de
  l'image suivante. Écrire le tracé à la fin du geste ne fait aucune tâche longue.
- **« Tout afficher » ne tient pas sa cible la première fois** : la vue doit lire les 308 régions pour peindre le
  tableau de loin. Mesuré : 475 à 491 ms avec un moteur de démonstration qui répond dans des tâches à part, 213 à
  345 ms quand il répondait dans la tâche de l'appel. Une fois les régions lues, 19 à 24 ms. Le prototype (85 à
  114 ms) n'avait rien à lire. Dans l'application, ce temps dépend du cœur et de l'IPC : à mesurer. Voir « À
  décider » dans la PR du lot (une image réduite par région, gardée d'une ouverture à l'autre, l'éviterait).
- **À densité 2 en rendu logiciel, le zoom ne tient pas** : 4 à 10 images de plus de 50 ms, la moitié des images
  perdues par le compositeur. Quatre fois plus de pixels à composer et à rastériser, sans GPU. Peindre les tuiles
  lointaines à densité 1 (l'image réduite du § 6, fait dans ce lot) n'y change presque rien : le coût est dans la
  composition du canevas et de la couche des objets, comme au lot W1.0. C'est le cas que visent les deux remèdes
  gardés comme des options (amendement du § 2, point 4) ; ils ne sont pas pris, la décision attend la mesure sur
  un Mac et sur un poste modeste avec GPU.
- **Mémoire des tuiles** : le plafond suit la densité (96 Mo × densité sur un ordinateur, la moitié au doigt ou
  sous 4 Go, jamais moins d'une fois et demie ce que la vue peut demander). Il est atteint après 20 écrans
  parcourus à densité 1, 9 à densité 2. Au plafond, les tuiles les moins récemment vues partent, jamais celles de
  la vue. Revenir sur une zone oubliée la repeint en 33 à 67 ms, sans tâche longue : ses régions sont encore en
  mémoire, seule la peinture est à refaire.

Deux essais écartés, mesurés : peindre les tuiles lointaines au fil des lectures (le tableau se remplit au lieu
d'attendre) portait « tout afficher » à 860–1 010 ms à densité 2, chaque lot reçu faisant repeindre les tuiles ;
traiter chaque lot reçu dans sa propre tâche côté vue n'enlevait pas la tâche longue du zoom, qui venait du moteur
de démonstration.

### Relecture sur un Mac (17 décembre 2026)

Mesuré par la session de relecture de la PR, pas par celle du lot : Apple M4 Pro, densité 2, trois passages, même
script (`measure.mjs`) et même moteur de démonstration, sur le premier commit de la PR (`f2e6ff6`, avant les
corrections de relecture, qui ne touchent pas la peinture).

| Mesure                                              | Chromium, GPU (Metal) | WebKit de Playwright |
| --------------------------------------------------- | --------------------- | -------------------- |
| Ouverture, premier rendu / vue lue et peinte        | 33 / 49–50 ms         | 33–34 / 51–67 ms     |
| Déplacement : intervalle p95, images > 50 ms        | 16,7–16,8 ms ; 0      | 18 ms ; 0            |
| Zoom : intervalle p95, images > 50 ms               | 16,7–16,8 ms ; 0 à 2  | 21–23 ms ; 0         |
| « Tout afficher », première fois / déjà lu          | 136–187 / 31–34 ms    | 94–103 / 33–36 ms    |
| Latence du trait, p95                               | 6,6–6,7 ms            | 16–17 ms             |
| Retour sur la zone oubliée, jusqu'à la vue repeinte | 17 ms                 | 16–17 ms             |

- **Sur ce Mac et dans un navigateur, « tout afficher » tient 200 ms la première fois**, et le zoom ne perd presque
  aucune image : rien n'y appelle les deux remèdes du rendu gardés comme des options.
- **Dans WebKit, la latence du trait est au bord des 16 ms** et l'intervalle du zoom un peu au-dessus d'une image
  (21 à 23 ms).
- Le WebKit de Playwright n'est pas WKWebView, et le moteur de démonstration n'est ni le cœur ni l'IPC : **aucune
  cible n'est déclarée tenue pour l'application.**

**Corrections de relecture** (lecture et écriture croisées, `session.ts`) : chaque lecture de régions garde en
plus un ensemble d'identifiants, vide tant qu'aucune écriture ne la croise. Remesuré dans le conteneur après elles,
même méthode, trois passages :

| Mesure                                       | Densité 1, avant → après            | Densité 2, avant → après                |
| -------------------------------------------- | ----------------------------------- | --------------------------------------- |
| Ouverture, premier rendu                     | 66–70 → 61–73 ms                    | 88–99 → 64–88 ms                        |
| Ouverture, vue lue et peinte                 | 100–133 → 91–106 ms                 | 183–197 → 119–167 ms                    |
| Déplacement : intervalle p95, images > 50 ms | 16,7–16,8 ms ; 0 → 16,7–16,8 ms ; 0 | 16,7–16,8 ms ; 0 à 1 → 16,7–16,8 ms ; 0 |
| Zoom : intervalle p95, images > 50 ms        | 16,8 ms ; 0 → 16,7–16,8 ms ; 0      | 33,4–50 ms ; 4 à 10 → 33,4 ms ; 0 à 2   |
| « Tout afficher », première fois             | 475–491 → 447–570 ms                | 724–743 → 615–716 ms                    |
| « Tout afficher », déjà lu                   | 19–24 → 25–27 ms                    | 49–62 → 35–43 ms                        |
| Latence du trait, p95                        | 7,6–17,4 → 5,2–16,9 ms              | 15,4–16,4 → 15,7–16,5 ms                |
| Retour sur la zone oubliée                   | 33–34 → 33 ms                       | 50–67 → 31–51 ms                        |

Aucun écart au-delà de la dispersion de cette machine, partagée et bruyante (les deux séries ont quelques heures
d'écart) : les valeurs meilleures à densité 2 ne viennent pas des corrections, qui ne touchent ni la peinture ni
le zoom. Le premier « tout afficher » reste au-dessus de 200 ms ici.

**Ce qui n'est pas mesuré** : WKWebView, WebView2 et WebKitGTK de Tauri ; un Mac dans l'application ; un poste
modeste avec GPU ; le stylet ; le cœur et l'IPC derrière la vue (ouverture, lecture d'une région, premier « tout
afficher », écriture d'un tracé vue de l'interface) ; la mémoire de la WebView entière.

## Tableau blanc : objets (lot W1.3, #621, 17 décembre 2026)

Le lot W1.3 pose les objets (post-its, textes, formes, cadres, images), leur sélection et la barre flottante. Le
critère : **les objets ne sont montés qu'à l'écran, et les cibles du lot #620 tiennent toujours** sur le tableau de
référence (graine 618 : 1 000 post-its, 400 formes, 300 textes, 100 images, 50 cadres, 150 connecteurs, 20 000
tracés, 308 régions). Comme au lot W1.2, **aucune cible n'est déclarée tenue pour l'application**.

**Méthode.** Le script du lot W1.2 (`spikes/whiteboard/measure.mjs --engines canvas`), sans y toucher, sur deux
builds de production servis par `vite preview` : `main` à `13944895` (avant) et la branche du lot (après), l'un
après l'autre sur la même machine, sans rien d'autre en cours. Fenêtre de 1 280 × 800, page neuve par passage.
Densité 1 : trois passages de chaque. Densité 2 : neuf passages de chaque, en alternant avant et après (la
première série avait deux passages hauts après le lot, qui ne se sont pas reproduits).

**Machine** : celle du lot W1.2, le conteneur Linux de la session (Xeon 2,3 GHz, 4 cœurs, 15 Go, **sans GPU** ni
écran), Chromium 158 sans interface en rendu logiciel (WebGL annonce SwiftShader). C'est un pire cas, pas un poste
visé.

| Mesure (cible de l'ADR 0023 § 6)                     | Densité 1, avant | Densité 1, après | Densité 2, avant | Densité 2, après                              |
| ---------------------------------------------------- | ---------------- | ---------------- | ---------------- | --------------------------------------------- |
| Ouverture, premier rendu (< 400 ms)                  | 50–68 ms         | 60–65 ms         | 61–81 ms         | 66–94 ms                                      |
| Ouverture, vue lue et peinte                         | 83–101 ms        | 100 ms           | 151–168 ms       | 127–152 ms                                    |
| Déplacement : intervalle p95, images > 50 ms         | 16,7–16,8 ms, 0  | 16,7–16,8 ms, 0  | 16,7–16,8 ms, 0  | 16,7–16,8 ms, 0                               |
| Zoom : intervalle p95, images > 50 ms                | 16,7–16,8 ms, 0  | 16,7–16,8 ms, 0  | 33,4 ms, 0 à 4   | 33,4 ms, 0 à 4                                |
| « Tout afficher », première fois (< 200 ms)          | 405–428 ms       | 413–422 ms       | 445–537 ms       | 464–684 ms (sept passages sur neuf : 464–514) |
| « Tout afficher », régions déjà lues                 | 28–30 ms         | 21–27 ms         | 35–41 ms         | 36–45 ms                                      |
| Latence du trait, p95 (< 16 ms)                      | 5,0–6,1 ms       | 5,2–5,3 ms       | 14,5–17,1 ms     | 13,6–17,2 ms                                  |
| Traitement d'un point, p95                           | 0,4 ms           | 0,5 ms           | 0,4–0,5 ms       | 0,5–0,6 ms                                    |
| Retour sur une zone dont les tuiles ont été oubliées | 33 ms            | 33–34 ms         | 30–49 ms         | 33–37 ms                                      |
| Nœuds du DOM, vue de départ                          | 1 147            | 1 167            | 1 147            | 1 167                                         |

Ce que disent ces chiffres :

- **Rien ne bouge au-delà de la variation d'un passage à l'autre.** Les objets restent montés seulement près de
  l'écran (vingt nœuds de plus : les trois outils de la palette et leurs séparateurs), et de loin (25 % et moins)
  ils sont toujours peints en aplats dans les tuiles, sans un seul élément HTML.
- **Les écarts à la cible sont ceux du lot W1.2**, sans changement : le premier « tout afficher », qui lit les 308
  régions, ne tient pas 200 ms sur cette machine (il les tenait sur le Mac de la relecture du lot W1.2), et à
  densité 2 sans GPU le zoom perd des images et la latence du trait est au bord des 16 ms.
- **Deux passages hauts** du premier « tout afficher » à densité 2 après le lot (623 et 684 ms, dans la première
  série de trois) : non reproduits dans les six passages suivants (464 à 514 ms, contre 445 à 537 ms avant). Écrits
  tels quels ; rien dans le code ne les explique, et la série d'avant n'en a pas.

**Après la relecture du lot** (un texte compte pour toute sa hauteur quand la vue cherche ce qui touche l'écran,
par une estimation gardée par objet, sans demander sa hauteur à l'écran à chaque image) : mesure de contrôle à
densité 1, trois passages. Ouverture 55 à 70 ms, déplacement et zoom sans image de plus de 50 ms, premier « tout
afficher » 351 à 469 ms (29 à 31 ms une fois lu), latence du trait 5,9 à 6,3 ms au 95ᵉ centile. La densité 2 n'a
pas été rejouée.

**Poids.** Le morceau de la vue (`WhiteboardView`, chargé à l'ouverture d'un tableau) passe de 19,0 à 29,7 Ko
gzip pour le script (54 à 87 Ko minifiés) et de 1,8 à 2,7 Ko gzip pour le style. L'onglet Insérer ne charge pas
ce morceau.

**Ce qui n'est pas mesuré.**

- **Les gestes du lot eux-mêmes** : tirer une sélection de 200 objets, redimensionner, taper dans un post-it. Le
  script ne les joue pas. Pendant un geste, rien ne passe par le cœur : seuls les objets choisis se redessinent
  (React, `memo` sur les autres), et les tracés choisis sont dessinés sur le canevas du dessus. Le coût d'une
  écriture d'objet dans le cœur est celui du commentaire de #621 (7 à 34 ms de 2 000 à 10 000 objets, 35 à 51 ms
  pour 200 objets déplacés).
- **L'application** : ni WKWebView, ni WebView2, ni WebKitGTK, ni le cœur et l'IPC derrière la vue. Conteneur
  sans GPU ; le WebKit de Playwright n'y est pas installé.
- **Un poste modeste avec GPU**, et un écran tactile.

## Tableau blanc : connecteurs (lot W1.4, #622, 17 décembre 2026)

Le lot W1.4 écrit les connecteurs et pose la bibliothèque de formes. Ce qu'il ajoute sur un chemin chaud : le cœur
dit les bouts disparus à chaque lecture de la page légère (`lost_ends`) et dans la réponse d'une écriture
(`ends`) ; un geste qui écrit ou retire un objet relié réécrit ses connecteurs dans la même écriture ; la vue ne
monte plus que les connecteurs près de l'écran. Comme aux lots W1.2 et W1.3, **aucune cible n'est déclarée tenue
pour l'application**.

**Machine** : le conteneur Linux des lots précédents (Xeon 2,3 GHz, 4 cœurs, 15 Go, sans GPU ni écran), Chromium
sans interface en rendu logiciel (SwiftShader). Un pire cas.

### Vue : le tableau de référence (150 connecteurs)

`spikes/whiteboard/measure.mjs --engines canvas`, sans y toucher, sur deux builds de production servis par `vite
preview` : `main` à `5c9e5d5` (avant) et la branche du lot (après). Densité 1, fenêtre de 1 280 × 800, six passages
de chaque, en alternant avant et après par séries de trois.

| Mesure (cible de l'ADR 0023 § 6)                     | Avant           | Après           |
| ---------------------------------------------------- | --------------- | --------------- |
| Ouverture, premier rendu (< 400 ms)                  | 58–92 ms        | 52–80 ms        |
| Ouverture, vue lue et peinte                         | 84–150 ms       | 83–117 ms       |
| Déplacement : intervalle p95, images > 50 ms         | 16,7–16,8 ms, 0 | 16,7–16,8 ms, 0 |
| Zoom : intervalle p95, images > 50 ms                | 16,7–16,8 ms, 0 | 16,7–16,8 ms, 0 |
| « Tout afficher », première fois (< 200 ms)          | 413–548 ms      | 233–344 ms      |
| « Tout afficher », régions déjà lues                 | 19–27 ms        | 29–35 ms        |
| Latence du trait, p95 (< 16 ms)                      | 5,3–16,7 ms     | 4,9–17,5 ms     |
| Traitement d'un point, p95                           | 0,5–0,6 ms      | 0,5–0,6 ms      |
| Retour sur une zone dont les tuiles ont été oubliées | 33–34 ms        | 33–34 ms        |
| Nœuds du DOM, vue de départ                          | 1 167           | 432             |

- **Les 150 connecteurs du tableau étaient tous montés**, à l'écran ou non (lots W1.2 et W1.3) : ils sont dans
  l'enveloppe, lue en entier à l'ouverture. La vue ne monte plus que ceux dont un objet est monté, ou dont les
  derniers points connus encadrent les alentours de l'écran (`connectorsNear`, `engine.ts`) : 735 nœuds de moins.
  C'est ce qui fait gagner 100 à 200 ms au premier « tout afficher » (les connecteurs démontés en passant de
  loin). Le second « tout afficher » gagne 10 ms, sans cause isolée.
- **Latence du trait** : la même plage avant et après, très dispersée sur cette machine d'un passage à l'autre
  (5 à 17 ms des deux côtés) ; le traitement d'un point ne bouge pas.
- **Ouverture** : un premier jet faisait dire les bouts disparus au moteur de démonstration par un second
  parcours des 22 000 objets (lecture de la page à 14–18 ms au lieu de 5–7) ; il relève maintenant les
  identifiants dans le parcours qu'il fait déjà pour les régions. Le cœur, lui, ne parcourt rien (plus bas).

### Vue : un post-it relié à 50 connecteurs, tiré

Banc à part (hors du dépôt, sur le build de production du lot) : un post-it et cinquante autres, reliés à lui
par cinquante courbes, collés par le presse-papiers ; zoom sur eux (27 %, au-dessus du palier où les objets
deviennent des aplats), puis le post-it est tiré à la souris pendant soixante pas (une seconde). Trois passages,
et trois sans connecteur pour comparer.

| Mesure                                        | 50 connecteurs  | Sans connecteur |
| --------------------------------------------- | --------------- | --------------- |
| Images pendant le geste : p95, > 50 ms        | 16,7–16,8 ms, 0 | 16,7–16,8 ms, 0 |
| Tâches longues pendant le geste et l'écriture | aucune          | aucune          |
| Connecteurs montés                            | 50              | 0               |

Pendant le geste, seuls se redessinent le post-it et les connecteurs dont une accroche bouge (React, `memo` sur
leurs nombres) ; rien ne passe par le cœur. À la fin, une écriture de 51 objets.

### Cœur

`cargo run --release -p inkoi-core --example perf` sur le jeu de référence, `main` puis la branche, deux fois
chacun. Deux lignes nouvelles, mesurées en dernier pour ne rien changer aux autres.

| Mesure                                                    | Avant      | Après      | Cible |
| --------------------------------------------------------- | ---------- | ---------- | ----- |
| Ouverture du tableau de référence (page légère), à chaud  | 1,4–1,6 ms | 2,9–3,6 ms | 400   |
| Post-it déplacé dans la région voisine                    | 19–23 ms   | 17–25 ms   | 50    |
| Frappe dans un post-it                                    | 17–30 ms   | 15–20 ms   | 50    |
| Post-it relié à 50 connecteurs déplacé (51 objets écrits) | —          | 22–44 ms   | 50    |
| Ouverture, 200 connecteurs (le tableau et ces 50)         | —          | 1,6–3,7 ms | 400   |

- **Bouts disparus à l'ouverture** : 1,5 à 2 ms de plus pour les 150 connecteurs du tableau de référence, soit
  300 recherches dans l'index `whiteboard_items` (leurs objets sont tous dans des régions). Aucune région lue.
- **Un objet relié à 50 connecteurs** : 22 à 44 ms pour l'écriture entière (le post-it, ses cinquante connecteurs
  dans l'état de l'enveloppe, la réponse qui dit cinquante et un bouts), sous la cible de 50 ms, de peu dans le
  second passage, plus chargé (une suite d'essais tournait en même temps). Le coût suit le nombre de connecteurs
  de l'objet, pas celui du tableau.
- Les autres lignes du tableau blanc bougent dans la variation d'un passage à l'autre, déjà forte sur cette
  machine (la sélection de 200 objets : 84 à 120 ms avant, 84 à 149 ms après ; elle ne tenait pas la cible avant
  ce lot).

**Poids.** Le morceau de la vue passe de 29,3 à 36,4 Ko gzip pour le script (87 à 108 Ko minifiés) et de 2,7 à
3,3 Ko pour le style. La bibliothèque de formes de l'onglet Insérer est un morceau à part, chargé à sa première
ouverture devant un tableau (la palette des diagrammes, 1,8 Ko gzip, plus la bibliothèque, déjà partagée).

**Ce qui n'est pas mesuré** : l'application et ses WebView, l'IPC entre la vue et le cœur, un poste avec GPU, le
doigt et le stylet, deux appareils qui déplacent et suppriment le même objet relié.

## Tableau blanc : exports (lot W1.5, #623, 18 décembre 2026)

Le lot W1.5 exporte un tableau en PNG, SVG et PDF (tableau entier, un cadre, la sélection) et l'imprime. Cible
de l'ADR 0023 § 6 : « Export PNG du tableau entier : < 5 s », et, d'après l'issue, « hors du fil de
l'interface ». **Rien n'est mesuré dans l'application** (ni WKWebView, ni WebView2, ni WebKitGTK) : la cible
n'est pas déclarée tenue pour elle.

**Machine** : le Mac de l'auteur (Apple M4 Pro), Chromium sans interface (« headless shell » de Playwright,
`--use-angle=metal`) et WebKit de Playwright, densité 1, moteur de démonstration servi par `vite` ; bancs hors du
dépôt (méthode ci-dessous). Le tableau de référence (`referenceBoard`, graine 618) : 2 000 objets, 20 000 tracés,
150 connecteurs, 50 cadres, ses 100 images sans pièce jointe (elles sont comptées manquantes).

### Le tableau de référence entier

Durée de `exportWhiteboard` (la page entière déjà lue : 46 à 95 ms pour ses 300 régions, à l'ouverture de la
fenêtre d'export) ; « pause » : le plus long intervalle entre deux minuteries de 4 ms pendant l'export, qui
compte aussi ce que l'API des tâches longues ne voit pas (WebKit n'en a pas).

| Format                                   | Chromium : durée, pause la plus longue | WebKit : durée, pause la plus longue | Fichier                            |
| ---------------------------------------- | -------------------------------------- | ------------------------------------ | ---------------------------------- |
| PNG (réduit à 9 179 × 6 972 px, budget)  | 1,34–1,53 s, 42–58 ms                  | 2,0–2,2 s, 46–51 ms                  | 7,8 Mo (Chromium), 8,9 Mo (WebKit) |
| SVG                                      | 0,93–0,98 s, 48–53 ms                  | 1,26 s, 46 ms                        | 33,3 Mo                            |
| PDF (51 pages : 50 cadres et le tableau) | 12,4–12,6 s, 29–52 ms                  | 11,4–25,5 s, 28–63 ms                | 32,6 Mo                            |

- **La cible du PNG est tenue dans les deux navigateurs**, sans tâche longue : l'image est peinte par tranches de
  12 ms (`pace.ts`), puis encodée dans un worker (`pngWorker.ts`). La seule pause au-delà de 50 ms est celle du
  premier export d'une session (chargement du module, première mesure du canevas).
- **Ce qui a été corrigé en chemin**, chaque fois mesuré :
  - **l'encodage** : `canvas.toBlob` sur la page gelait WebKit **408 ms** pour 64 Mpx (Chromium : 112 ms, en partie
    hors du fil). Dans un worker, l'image envoyée d'un bloc en `ImageBitmap` le gelait encore **140 ms** (WebKit
    copie tout le canevas, même pour une bande) ; envoyée en bandes de pixels (`getImageData`, 4 Mpx), plus rien ;
  - **le SVG** pesait **142 Mo** : `perfect-freehand` donne près de 200 points de contour pour un trait de 24, écrits
    en absolu à deux décimales (7 Ko par trait). Contour simplifié à 0,1 unité près et coordonnées relatives à une
    décimale : **33 Mo**, et le PDF, qui faisait tomber l'onglet, se fait ;
  - **le PDF** : pdfmake écrit d'un seul tenant, une tâche de **10,25 s** ; dans un worker (`pdfWorker.ts`), elle
    ne touche plus l'interface. Les 51 pages se préparaient d'affilée (150 ms) : une tranche entre deux ;
  - **la mise en page** du tableau (textes mesurés au canevas) se fait aussi par tranches.
- **Le PDF dans WebKit varie du simple au double** : 11,4 puis 20,2 puis 25,5 s pour trois exports de suite dans
  la même page, 11,6 à 16,8 s dans un navigateur neuf à chaque fois ; la relecture l'a vu à 23,7 s. Le temps est
  pris dans le worker (pdfmake), pas dans la page. Garder un seul worker pour la session n'y change rien (18, 16,
  16 s) : le lot garde un worker par export, dont la mémoire est rendue à la fin. La machine était chargée
  pendant ces mesures (charge moyenne jusqu'à 10 : d'autres sessions tournaient) ; Chromium, lui, reste à 12,4 s.
- **Le PDF du tableau entier reste long** (11 à 13 s), mais hors du fil de l'interface : le bouton tourne, la
  fenêtre se ferme et annule. Aucune cible n'est écrite pour lui (« À décider » de la PR).
- **Budget de 64 Mpx** (`canvasLimit.ts`) : le tableau de référence à 2 pixels par unité ferait 81 920 × 61 440 px
  (5 Gpx). Les moteurs en acceptent bien plus que 64 Mpx (ci-dessous), mais 268 Mpx, c'est 1 Go de pixels, et un
  encodage de plusieurs secondes.

### Taille maximale d'une image, mesurée

Un canevas trop grand ne lève pas d'erreur : il reste vide. L'essai peint puis relit le dernier pixel.

| Moteur                | Côté maximal | Surface maximale (carré) | Mesure du côté |
| --------------------- | ------------ | ------------------------ | -------------- |
| Chromium (Playwright) | 65 535 px    | 268 Mpx (16 384²)        | 1 ms           |
| WebKit (Playwright)   | 262 143 px   | 268 Mpx (16 384²)        | 108 ms         |

L'export ne cherche pas la surface maximale (l'essai coûte une allocation de 1 Go) : il essaie le canevas qu'il va
utiliser et, s'il reste vide, réduit de moitié et retient la surface refusée pour la session (`exportCanvas`).

### L'écran ne change pas

`spikes/whiteboard/measure.mjs --engines canvas --dpr 2 --args "--use-angle=metal"`, Chromium avec le GPU, deux
builds de production servis par `vite preview` : `main` à `0c980e5` (avant) et la branche (après), quatre passages
de chaque en alternant.

| Mesure                             | Avant          | Après         |
| ---------------------------------- | -------------- | ------------- |
| Ouverture, premier rendu           | 32,8–34,6 ms   | 31,7–33,5 ms  |
| Déplacement et zoom, p95 ; > 50 ms | 16,7–16,8 ; 0  | 16,7–16,8 ; 0 |
| « Tout afficher », première fois   | 131,6–142,2 ms | 126,7–144 ms  |
| Latence du trait, p95              | 6,8–14 ms      | 6,5–14,2 ms   |
| Nœuds du DOM                       | 432            | 435           |

Les trois nœuds de plus sont des `<link rel="modulepreload">` des nouveaux morceaux chargés à la demande ; rien
qui se dessine.

### Poids

Le module d'export du tableau (scène, écritures, fenêtre) : un morceau à part, **12,7 Ko gzip**, chargé au premier
export ; la fenêtre d'export grossit de 4,2 Ko gzip (choix de ce qui s'exporte). Le worker du PNG : 0,3 Ko. Le
**worker du PDF** emporte sa propre copie de pdfmake, de ses polices et de pdf-lib : **970 Ko gzip**, chargé au
premier PDF d'un tableau seulement (un worker ne partage pas les morceaux de la page) ; c'est du disque, pas du
réseau, dans l'application.

### Relecture du lot

Mesures reprises après les corrections de la relecture (le PDF mis en page en Roboto, les polices de la feuille
imprimée, le repli du PNG) : PNG 1,45–1,52 s (Chromium) et 2,07–2,16 s (WebKit), SVG 0,92 s et 1,04–1,12 s, PDF
comme plus haut. La feuille imprimée, avec les polices de l'écran jointes : chaque ligne y a la largeur de l'écran à
0,6 % près (Chromium) et 0,4 % (WebKit), au lieu de −8 % à +25 % sans elles. Le premier PDF charge Roboto dans la
page (deux fichiers de 157 Ko).

### Méthode

Bancs hors du dépôt, devant `npx vite --port <port>` : le tableau de référence est rangé dans une page du moteur de
démonstration, puis `exportWhiteboard(page.content, format, { kind: 'board' })` est lancé dans la page, une
minuterie de 4 ms relevant les intervalles. Les modules s'importent par l'adresse que la page a déjà chargée
(sinon le moteur de démonstration est une autre instance).

## Livre exporté : tableaux blancs et diagrammes (#700, 28 décembre 2026)

Livre de référence de l'ADR 0016 (24 chapitres, 85 000 mots), sans figure puis avec un tableau blanc et un diagramme
en fin de chaque chapitre, soit 48 images de 2 000 × 1 089 pixels. Conteneur Linux, `--release`, un passage :
`cargo run --release -p inkoi-book --example perf -- livre.pdf livre.epub [figure.png]`.

| Mesure                              | Sans figure | Avec 48 figures |
| ----------------------------------- | ----------: | --------------: |
| Pages                               |         392 |             400 |
| Liste des figures (`books_figures`) |        8 ms |            8 ms |
| Assemblage                          |        9 ms |           17 ms |
| Composition et PDF                  |    1 506 ms |        1 524 ms |
| Aperçu des premières pages          |       23 ms |           33 ms |
| EPUB, assemblage compris            |       22 ms |           33 ms |

La cible (300 pages en moins de 10 s) garde sa marge. L'EPUB passe de 0,2 à 6,9 Mo : le même fichier sert ici aux 48
figures, mais chacune garde le sien. Dans l'interface (Chromium sans interface, moteur de démonstration), quatre
figures d'exemple, dont un tableau absent, sont prêtes en 125 ms ; elles ne sont rendues qu'une fois par fenêtre.
**Pas mesuré** : le passage des images par l'IPC de l'application.

Avec les dessins et les citations (#709), chaque chapitre porte en plus un dessin et la citation d'un encadré à dessin,
pris dans une page de 2 000 blocs : 96 figures, liste en 14 ms, assemblage 29 ms, composition et PDF 1 497 ms
(440 pages), EPUB 47 ms. La page citée 24 fois n'est lue qu'une fois par passage.

## Tableau blanc : modèles (lot W1.8, #626, 28 décembre 2026)

Conteneur Linux sans GPU, sans l'application (ni IPC, ni les trois WebView). Pas de cible dans l'ADR : ouvrir le
catalogue et poser un modèle ne doivent pas se sentir.

| Mesure                                                                              |            ms | Notes                                          |
| ----------------------------------------------------------------------------------- | ------------: | ---------------------------------------------- |
| Construire et dessiner les quatre aperçus                                           |           0,4 | Chromium, une fois par ouverture et langue     |
| Ouvrir le catalogue sans les quatre modèles de tableau                              |          84,3 | Chromium, React en développement, médiane (21) |
| Ouvrir le catalogue avec eux                                                        | 97,8 et 118,8 | deux séries de 21, même méthode                |
| Chercher une place, tableau de référence lu en entier (20 000 tracés, 2 000 objets) |           2,0 | Node, médiane de 31, au pire 5,6               |
| Chercher une place, même tableau, régions non lues (emprises seulement)             |          0,15 | Node, médiane de 31, au pire 1,2               |

Le coût du catalogue est celui de quatre cartes de plus (15 à 35 ms en développement, dans la variation d'une série
à l'autre), pas celui des croquis.

## Tableau blanc : texte riche (lot W1.13, #703, 30 décembre 2026)

Le tableau de référence de l'ADR 0023 § 6, avant le lot, après, puis après avec **tout son texte mis en forme**
(`measure.mjs --rich` : un mot sur trois en gras, en italique ou barré, une ligne sur deux dans une liste ; personne
n'écrit ainsi partout). Trois passages de chaque, alternés, même serveur, build de production, densité 1. Conteneur Linux
**sans GPU** (Chromium, SwiftShader) ; ni les WebView de l'application, ni son IPC : aucune cible n'est déclarée tenue
pour l'application.

| Mesure (cible de l'ADR 0023 § 6)             | Avant        | Après           | Après, tout en texte riche |
| -------------------------------------------- | ------------ | --------------- | -------------------------- |
| Ouverture, premier rendu (< 400 ms)          | 56–86 ms     | 52–102 ms       | 65–102 ms                  |
| Ouverture, vue lue et peinte                 | 105–150 ms   | 90–142 ms       | 116–150 ms                 |
| Déplacement : intervalle p95, images > 50 ms | 16,8 ms, 0   | 16,7 ms, 0      | 16,7–16,8 ms, 0            |
| Zoom : intervalle p95, images > 50 ms        | 16,8 ms, 0   | 16,7–16,8 ms, 0 | 16,7–16,8 ms, 0            |
| « Tout afficher », première fois (< 200 ms)  | 300–374 ms   | 315–336 ms      | 376–404 ms                 |
| « Tout afficher », régions déjà lues         | 29–32 ms     | 26–30 ms        | 26–31 ms                   |
| Latence du trait, p95 (< 16 ms)              | 17,1–17,7 ms | 17,2–18,0 ms    | 17,4–17,6 ms               |
| Nœuds du DOM, vue de départ                  | 458          | 465             | 486                        |

- **L'écart est dans le bruit** des passages, sauf « Tout afficher » avec tout le texte mis en forme : 50 ms de plus
  environ, le recalage et la lecture de `rich` pour tous les objets. La cible de 200 ms n'était déjà pas tenue sur ce
  poste, ni celle du trait (rendu logiciel), avant comme après.
- **Un objet sans mise en forme ne paie rien** : un seul nœud de texte, comme avant.
- **Rétroliens, dans le cœur** : sur un tableau de 22 000 post-its qui portent tous un lien (essai `ignored`
  `links_of_a_large_board`, en `--release`), écrire un post-it prend 168 à 175 ms sans toucher à ses liens et 167 à
  194 ms en posant ou en retirant un lien, encore cité ailleurs ou non. Ce temps est celui de l'état de l'enveloppe, qui
  tient ici 22 000 objets (le tableau de référence en a 2 000) ; la tenue des liens est dans le bruit.
- **L'éditeur** (12 Ko, plus ProseMirror, déjà découpé pour les documents) se charge après l'ouverture du tableau.

## Tableau blanc : décorations (lot W1.11, #701, 29 décembre 2026)

Le tableau de référence de l'ADR 0023 § 6, sans puis avec **200 décorations en plus** (autocollants, washi tapes,
tampons ; `measure.mjs --decorations 200`). La moitié est serrée autour de la vue de départ, là où passent le
déplacement et le zoom du banc : environ 60 à l'écran et dans sa couronne, le pire cas. Même build de production, trois
passages de chaque, alternés. Conteneur Linux **sans GPU** (Chromium, SwiftShader) ; ni les WebView de
l'application, ni son IPC : aucune cible n'est déclarée tenue pour l'application.

| Mesure (cible de l'ADR 0023 § 6)             | Densité 1, sans | Densité 1, avec | Densité 2, sans     | Densité 2, avec |
| -------------------------------------------- | --------------- | --------------- | ------------------- | --------------- |
| Ouverture, premier rendu (< 400 ms)          | 59–63 ms        | 75–82 ms        | 68–74 ms            | 76–109 ms       |
| Ouverture, vue lue et peinte                 | 89–117 ms       | 106–120 ms      | 139–171 ms          | 167–222 ms      |
| Déplacement : intervalle p95, images > 50 ms | 16,7–16,8 ms, 0 | 16,8 ms, 0      | 16,7–16,8 ms, 0     | 16,7 ms, 0      |
| Zoom : intervalle p95, images > 50 ms        | 16,7–16,8 ms, 0 | 16,7–16,8 ms, 0 | 33,3–33,4 ms, 1 à 2 | 33,4 ms, 0 à 3  |
| « Tout afficher », première fois (< 200 ms)  | 292–305 ms      | 335–366 ms      | 474–599 ms          | 466–623 ms      |
| « Tout afficher », régions déjà lues         | 30–33 ms        | 28–34 ms        | 45–51 ms            | 44–59 ms        |
| Latence du trait, p95 (< 16 ms)              | 4,6–5,0 ms      | 4,4–16,6 ms     | 15,7–16,3 ms        | 13,0–16,9 ms    |
| Nœuds du DOM, vue de départ                  | 455             | 719             | 455                 | 719             |

- **L'ouverture prend 15 à 20 ms de plus** à densité 1 : le montage des dessins (des SVG) près de l'écran. Loin de la
  cible.
- **Le déplacement et le zoom ne bougent pas**, ombre des autocollants comprise. Au-dessous de 25 %, une décoration
  est un aplat de sa teinte dans les tuiles, sans élément HTML.
- **Zoom dans WebKit** : la relecture de la PR l'a mesuré avec le WebKit de Playwright sur un Mac (densité 1, quatre
  passages de chaque) : 95ᵉ centile de 19 ms et aucune image de plus de 50 ms sans décorations, 33 ms et 3 images de
  plus de 50 ms avec 200. Chromium ne le montrait pas. **La cause est l'ombre** des motifs (`filter: drop-shadow`,
  `decor.css`), recalculée à chaque échelle. Trouvée dans WebKitGTK 2.52 (`MiniBrowser` piloté par
  `WebKitWebDriver`, sous Xvfb, sans GPU, donc bien plus lent qu'un Mac), sur le même geste de 86 pas, 36
  décorations montées :

  | Zoom, WebKitGTK sans GPU                      | Durée du geste | Image médiane | 95ᵉ centile  |
  | --------------------------------------------- | -------------- | ------------- | ------------ |
  | Sans décorations (6 passages)                 | 6,2 à 7,1 s    | 49 à 52 ms    | 236 à 250 ms |
  | Avec 200, ombre gardée (2)                    | 16,4 à 17,6 s  | 123 à 149 ms  | 580 ms       |
  | Avec 200, sans aucune ombre (2)               | 8,2 s          | 62 à 63 ms    | 352 à 367 ms |
  | Avec 200, ombre suspendue pendant le zoom (3) | 9,8 à 9,9 s    | 71 à 74 ms    | 379 à 384 ms |

  L'ombre s'efface donc pendant un zoom et revient 200 ms après le dernier pas (`.zooming`, `engine.ts`) ; se
  déplacer ne la touche pas. Le reste du surcoût est le redessin des motifs eux-mêmes. Remesuré sur
  le même Mac après ce correctif (deux séries alternées de deux passages) : zoom à 18–19 ms au 95ᵉ centile sans
  décorations, 19–20 ms avec 200, aucune image de plus de 50 ms ; déplacement 18 ms dans les deux cas ; ouverture 33 à
  34 ms (un passage à 42 avec 200) ; vue peinte en 50–51 ms sans, 61–76 ms avec.

- **Un passage haut** de la latence du trait à densité 1 (16,6 ms ; 4,4 et 5,0 pour les deux autres), écrit tel quel.
  Le premier « tout afficher » et la densité 2 restent où les lots précédents les avaient laissés.

## Tableau blanc : toute la surface de la page (lot W1.14, #704, 30 décembre 2026)

Le tableau blanc occupe toute la surface de la page, son en-tête posé sur le canevas (ADR 0023 § 7, amendement du
29 décembre 2026). Le canevas est plus grand : c'est ce que ce lot change aux mesures. Tableau de référence de
l'ADR 0023 § 6 (graine 618, 22 000 objets). Conteneur Linux **sans GPU** (Chromium sans interface, SwiftShader) ; ni
les WebView de l'application, ni son IPC : aucune cible n'est déclarée tenue pour l'application.

**Deux mesures, parce que le banc ne voit pas la page.** `spikes/whiteboard/measure.mjs` ouvre la fenêtre du
prototype (`#whiteboard-prototype`), qui monte la vue sans en-tête, à la taille de la fenêtre : ce lot n'y change
rien, et le banc sert de témoin du chemin commun. La page réelle (`PageView`, coque et panneaux ouverts) est mesurée
par les mêmes gestes, dans la démo servie par `vite` (serveur de développement, modules non minifiés : les durées
d'ouverture y sont plus longues que dans un build), fenêtre de 1 280 × 800, tableau de référence écrit dans une page
et ses régions lues une fois. Avant : `origin/main` (`69c5d22`), trois passages. Après : cinq passages.

| Dans la page réelle (cible de l'ADR 0023 § 6)        | Avant                               | Après                               |
| ---------------------------------------------------- | ----------------------------------- | ----------------------------------- |
| Canevas à 1 280 × 800                                | 634 × 543                           | 698 × 745 (+ 51 %)                  |
| Ouverture, premier rendu (< 400 ms)                  | 249–290 ms                          | 209–233 ms                          |
| Ouverture, vue lue et peinte                         | 329–365 ms                          | 280–322 ms                          |
| Déplacement : intervalle médian, p95, images > 50 ms | 16,7 ms, 16,7–16,8 ms, 0            | 16,7 ms, 16,7 ms, 0                 |
| Zoom : intervalle médian, p95, images > 50 ms        | 16,7 ms, 16,7–16,8 ms, 0            | 16,7 ms, 16,7–16,8 ms, 0            |
| Tâches longues au déplacement et au zoom             | aucune                              | aucune                              |
| « Tout afficher », première fois                     | 282–376 ms                          | 282–301 ms                          |
| « Tout afficher », déjà lu                           | 30–33 ms                            | 23–36 ms                            |
| Trait : latence médiane, p95 (traitement p95)        | 4,5–4,9 ms, 5,6–6,2 ms (0,4–0,5 ms) | 4,5–4,8 ms, 5,7–8,2 ms (0,4–0,5 ms) |
| Tuiles à 100 % (mémoire)                             | 41 (10,2 Mo)                        | 46 (11,5 Mo)                        |
| Tuiles au zoom minimum (mémoire, plafond de 96 Mo)   | 202 (50,5 Mo)                       | 258 (64,5 Mo), aucun oubli          |

Au zoom, deux images sur 1 800 ont pris deux intervalles après (33,4 ms), aucune avant sur 1 080 : le même écart
se lit d'un passage à l'autre du banc officiel sur `main`. Un premier passage « après », juste après le démarrage
du serveur de développement, a ouvert en 425 ms (tâches de 170 et 121 ms) ; les sept suivants sont entre 209 et
250 ms : il n'est pas dans le tableau, et il est dit ici.

À 390 × 844 (après seulement ; l'avant n'y a pas été mesuré) : canevas de 372 × 751, ouverture en 142–167 ms,
déplacement et zoom à 16,7–16,8 ms au 95ᵉ centile sans image de plus de 50 ms, « tout afficher » en 196–215 ms,
26 tuiles à 100 % et 174 au zoom minimum (43,5 Mo), trait à 5,9–6,3 ms au 95ᵉ centile.

**Banc officiel, témoin** (`measure.mjs --engines canvas --runs 3`, builds de production d'avant et d'après servis
par `vite preview`, deux séries de chaque, alternées) :

| Mesure                                         | Avant (`69c5d22`)    | Après                |
| ---------------------------------------------- | -------------------- | -------------------- |
| Ouverture, premier rendu                       | 46–61 ms             | 49–59 ms             |
| Déplacement et zoom, intervalle p95            | 16,7–16,8 ms         | 16,7–16,8 ms         |
| « Tout afficher », première fois, puis déjà lu | 270–306 ms, 24–34 ms | 264–317 ms, 19–32 ms |
| Trait : latence médiane                        | 2,4–3,5 ms           | 2,5–3,9 ms           |
| Trait : latence p95                            | 4,2–16,8 ms          | 4,8–16,7 ms          |
| Trait : traitement d'un point, p95             | 0,4–0,5 ms           | 0,4–0,5 ms           |
| Tuiles à l'ouverture, puis au zoom minimum     | 24, 320              | 24, 320              |

La latence du trait au 95ᵉ centile va de 4 à 17 ms d'un passage à l'autre **dans les deux builds** : un point qui
tombe juste après une image attend la suivante, et il suffit que 5 % des points y tombent. Sur cette machine, ce
centile ne départage rien ; la médiane et le traitement, si. Une première série « après », prise pendant qu'un
serveur de développement tournait à côté, donnait 11 à 17 ms : c'est elle qui a fait rejouer le banc en alternance.

**Ce que l'en-tête ajoute au tracé : rien.** Il s'efface par un attribut posé sur l'élément de la vue, hors de
React ; l'écouteur qui reconnaît le geste est retiré dès 4 px de mouvement. Un essai compte les rendus d'un témoin
placé dans l'en-tête pendant soixante points : zéro (`WhiteboardHead.test.tsx`).

## Tableau blanc : bloc d'un document (lot W1.7, #625, 28 décembre 2026)

Un document de 2 000 blocs dont dix blocs « Tableau blanc », qui citent dix cadres du **tableau de référence**
(graine 618 : 22 000 objets, 50 cadres), comparé au même document où dix paragraphes les remplacent. Conteneur Linux
sans GPU, Chromium sans interface, `vite` en développement, moteur de démonstration. **Rien n'est mesuré dans
l'application** (ni le cœur, ni l'IPC, ni les trois WebView) ; seul l'écart entre les deux colonnes est à lire.

| Mesure                                 | Sans bloc tableau | Avec dix blocs | Notes                                                    |
| -------------------------------------- | ----------------: | -------------: | -------------------------------------------------------- |
| Ouverture (ms)                         |         688 à 784 |      723 à 845 | aucune lecture de tableau, aucun aperçu à l'ouverture    |
| Frappe, médiane (ms)                   |         10 à 11,6 |    11,2 à 11,9 |                                                          |
| Frappe, 95ᵉ centile (ms)               |       14,3 à 19,6 |      14 à 17,2 | une tâche longue de 59 à 111 ms dans les deux cas        |
| Défilement, 95ᵉ centile par image (ms) |         16,9 à 17 |    21,7 à 24,7 |                                                          |
| Défilement, pire image (ms)            |       17,6 à 21,7 |        44 à 93 | première lecture du moteur de démonstration (72 à 85 ms) |

La cible d'ouverture de l'ADR 0007 (300 ms) n'est tenue dans ce conteneur ni avec ni sans les blocs. La pire image
du défilement vient du moteur de démonstration, qui range le tableau sur le fil de l'interface à sa première
lecture ; moteur déjà chaud, cette tâche longue disparaît. Pendant le défilement complet : un seul canevas peint à la
fois, aucun à la fin, dix lectures de la page légère, neuf ou dix lectures de régions.

**Un cadre du tableau de référence** (les 50, minimum / médiane / maximum) :

| Étape                                         |              Valeur |
| --------------------------------------------- | ------------------: |
| Objets lus (sur 22 000)                       | 539 / 1 085 / 1 459 |
| Régions lues (sur 320)                        |         8 / 16 / 20 |
| Page légère (ms)                              |     4,6 / 6,8 / 9,7 |
| Lecture des régions, mise en page, scène (ms) |    12,3 / 18 / 23,7 |
| Peinture à 640 px (ms)                        |     8 / 13,7 / 20,5 |

Aucune tâche longue. Le cœur sait déjà rendre les seules régions demandées (`whiteboards_regions`) : rien à ajouter.

**Selon le nombre d'objets** (préparation + peinture à 1 280 px), ce qui fixe `PREVIEW_BUDGET` à 6 000 objets :

| Objets | Préparation (ms) | Peinture (ms) | Tâches longues |
| -----: | ---------------: | ------------: | -------------- |
|  1 192 |               17 |            26 | aucune         |
|  2 639 |               41 |           145 | aucune         |
|  4 720 |               88 |           333 | aucune         |
|  7 359 |              104 |           497 | aucune         |
| 14 195 |              284 |         1 292 | 67 ms          |
| 21 800 |              374 |         2 430 | 52 à 69 ms     |

Au-delà du budget, le bloc demande de choisir un cadre ou d'ouvrir le tableau. L'export du document n'a pas de
limite : il lit et peint tout, par tranches.

## Tableau blanc : conversion (lot W1.6, #624, 18 décembre 2026)

Le lot W1.6 convertit un diagramme en mode `board` en page Tableau blanc. Ni l'ADR ni l'issue ne donnent de
cible ; la règle est celle des chemins longs : ne pas geler l'interface. **Rien n'est mesuré dans l'application**
(ni l'IPC, ni les trois WebView).

**Diagramme de mesure**, fabriqué : 2 000 formes (500 notes, 500 formes, 500 textes, 500 conteneurs), 1 500 liens
et 6 000 tracés de 40 points, soit 9 500 éléments et 8,3 Mo de JSON. Un tel diagramme dépasse de loin ce que le
mode `board` affichait confortablement (fluide jusqu'à quelques centaines de formes).

**Sur le fil de l'interface** (conteneur Linux sans GPU, Chromium sans interface, moteur de démonstration,
`vite` en développement, un passage) :

| Étape                                                          |      ms | Notes                                                 |
| -------------------------------------------------------------- | ------: | ----------------------------------------------------- |
| Lecture du diagramme (`readDiagram`)                           |     1,4 |                                                       |
| Conversion (`boardToWhiteboard`), cinq fois de suite           | 16 à 46 | sous les 50 ms d'une tâche longue ; points non copiés |
| Mise en texte du tableau pour le moteur (`JSON.stringify`)     |      57 | ce que fait l'IPC de l'application, 8,7 Mo            |
| Lecture du texte d'un diagramme de cette taille (`JSON.parse`) |      38 | ce que fait l'IPC à la lecture de la page             |

La main est rendue au navigateur entre la conversion et l'appel au moteur (`pace().pause()`), pour que les deux
ne fassent pas une seule tâche. De bout en bout devant le moteur de démonstration : 390 ms, avec deux tâches
longues (250 et 130 ms) qui sont le moteur de démonstration lui-même (il copie la page lue et range le tableau
sur le fil de l'interface, ce que le cœur fait hors de ce fil).

**Dans le cœur** (`cargo test --release -p inkoi-core large_converted_board -- --ignored --nocapture`, base sur
disque, même conteneur) : le tableau de 9 500 objets (9,2 Mo, 24 régions) est créé en **1,3 s**, en une
transaction, hors du fil de l'interface (`db::write`). Avant correction : **6,0 s**. Le chemin d'écriture
cherchait, pour chaque objet, qui portait déjà son identifiant parmi tous les objets déjà rangés (`holders`) :
un coût quadratique, invisible pour les écritures de la vue (quelques objets), sensible ici. Un tableau sans
aucun objet que l'on remplit d'un coup ne cherche plus rien (`Drafts::blank`) ; les écritures de la vue ne
changent pas. La copie modifiable d'un tableau qui attend (`whiteboard_take`, #653) en profite aussi.

Pendant ce temps, la fenêtre dit « Conversion en cours… ». Pour le tableau d'exemple (`retroBoard`, 12
éléments), tout est instantané.

## Formes reconnues : triangle, losange et « Redresser » (lot W1.12, #702, 28 décembre 2026)

Le cœur Rust n'est pas touché (un essai de synchronisation en plus) : `cargo … --example perf` n'a pas été
relancé. Ce qui change est une fonction pure de l'interface, `recognizeShape` (`features/ink/shapes.ts`), et elle
n'est sur aucun chemin du trait en cours : elle tourne une fois quand un tracé a été tenu immobile 550 ms, et à la
demande (« Redresser »). La latence du trait de l'ADR 0023 § 6 n'est donc pas concernée ; un essai compte les
appels pendant un tracé de plus de 400 points (`engine.test.ts`) : zéro avant la fin de la tenue, un seul ensuite.

**Méthode.** Bancs hors du dépôt, dans Node 22 (conteneur Linux de la session) : le fichier d'avant et celui
d'après, importés côte à côte, sur les mêmes tracés fabriqués (`test-fixtures/shapes.ts` : bruit de main de
1,5 px, pas des points réglé pour le compte voulu). Médiane de neuf passes de 40 ms, après échauffement.

| Tracé       | Points | Avant (ms) | Après (ms) | Reconnu avant → après |
| ----------- | -----: | ---------: | ---------: | --------------------- |
| Trait       |     52 |      0,005 |      0,004 | trait → trait         |
| Trait       |    502 |      0,023 |      0,024 | trait → trait         |
| Flèche      |     57 |      0,010 |      0,009 | flèche → flèche       |
| Flèche      |    561 |      0,064 |      0,063 | flèche → flèche       |
| Flèche      |  5 596 |       0,72 |       0,69 | flèche → flèche       |
| Rectangle   |     52 |      0,008 |      0,026 | rectangle → rectangle |
| Rectangle   |    502 |      0,044 |       0,17 | rectangle → rectangle |
| Rectangle   |  5 001 |       0,40 |       1,66 | rectangle → rectangle |
| Ellipse     |     52 |      0,040 |      0,049 | ellipse → ellipse     |
| Ellipse     |    501 |      0,074 |       0,16 | ellipse → ellipse     |
| Ellipse     |  5 002 |       0,45 |       1,26 | ellipse → ellipse     |
| Triangle    |     51 |      0,004 |      0,019 | rien → triangle       |
| Triangle    |    501 |      0,038 |       0,15 | rien → triangle       |
| Triangle    |  5 001 |       0,43 |       1,51 | rien → triangle       |
| Losange     |     51 |      0,004 |      0,021 | rien → losange        |
| Losange     |    502 |      0,039 |       0,17 | rien → losange        |
| Losange     |  5 002 |       0,40 |       1,65 | rien → losange        |
| Gribouillis |     38 |      0,008 |      0,006 | rien → rien           |
| Gribouillis |    367 |      0,069 |      0,069 | rien → rien           |
| Gribouillis |  3 660 |       0,69 |       0,69 | rien → rien           |

Un tracé ouvert (trait, flèche, écriture) ne coûte rien de plus : le polygone n'est cherché que pour un tracé
fermé. Un tracé fermé coûte trois à quatre fois plus qu'avant (sommets, droite de chaque côté, écarts), soit
0,15 ms pour 500 points et 1,7 ms pour 5 000 : une fois par tenue immobile, loin d'une image (16,7 ms).

**« Redresser » 200 tracés d'un coup.** `straightenStrokes` sur 200 tracés (34 050 points, trois formes sur
quatre) : 16 à 21 ms, 150 tracés redressés. Dans le tableau blanc, `CanvasEngine.straighten` sur 200 tracés de
l'écran (15 500 points), écriture comprise, devant un cœur simulé : 34 à 45 ms à froid sous jsdom, **une seule
écriture** (`writeWhiteboard`, 150 tracés) et une seule entrée d'historique. Dans un carnet et dans le bloc
Dessin, une seule écriture aussi (`onCommit` / `commit`, la page ou le bloc entier, comme pour un déplacement au
lasso). Non mesuré : la même commande dans l'application, à travers l'IPC et le cœur.

**Une forme déjà nette n'est réécrite à aucun zoom** (relecture de la PR). Mesuré sur les 1 542 tracés
fabriqués, redressés à une échelle puis relancés à une autre (0,25, 0,5, 1, 2, 4 et 8, les 36 couples) : avant
la correction, une forme posée à une échelle était réécrite dès qu'on la relançait à un zoom quatre fois plus
fort (triangles : 36 sur 720 de 100 % à 400 %, 574 de 100 % à 800 %), et une flèche à tout autre zoom (12 à 24
sur 36, cadre déplacé de 85 pixels de 100 % à 400 %) ; après, aucune, sur les 36 couples. Sur 6 000 formes tirées au hasard par
famille et relancées aux six échelles (210 000 relances) : aucune non plus. Relancer « Redresser » sur les 1 542
formes déjà nettes prend 190 ms (0,12 ms par tracé), 260 ms à 400 % ; un cercle net de 2 357 points, 1,7 ms.

À l'inverse, **un tracé à main levée n'est jugé net à aucun zoom** : vu de loin, son tremblement tient dans un
demi-pixel d'écran, et « déjà net » se juge donc à une demi-unité du tracé sous 100 %. Tracés fabriqués dessinés
à 100 % puis redressés de loin (redressés / reconnus à cette échelle), avec le seul demi-pixel → avec la
demi-unité : à 19 %, triangles 362/439 → 439/439, traits 13/32 → 32/32, ellipses 26/30 → 30/30 ; à 10 %,
triangles 140/240 → 240/240, losanges 94/108 → 108/108, traits 0/32 → 32/32, ellipses 9/18 → 18/18. De 10 % à
400 %, tout tracé reconnu est redressé.

**Reconnaissance, avant et après** (tracés fabriqués, bruités, trois tailles, plusieurs orientations ; les
chiffres « avant » sont ceux du code d'avant sur le même jeu) :

| Jeu                                              | Tracés | Avant                  | Après                    |
| ------------------------------------------------ | -----: | ---------------------- | ------------------------ |
| Triangles (quatre gabarits, coins nets ou ronds) |    720 | 674 rien, 46 rectangle | 720 triangle             |
| Losanges (carré sur la pointe, large, haut)      |    324 | 324 rien               | 324 losange              |
| Rectangles droits                                |    324 | 324 rectangle          | 324 rectangle            |
| Cercles, ellipses                                |     90 | 36 cercle, 54 ellipse  | les mêmes                |
| Traits, flèches                                  |     84 | 48 trait, 36 flèche    | les mêmes                |
| Tracés libres (lettres, boucles, hachures…)      |    174 | 174 rien               | 174 rien                 |
| Carré penché de 10° / 15° / 20° (36 chacun)      |    108 | cercle 36 / 33 / 18    | rien (8 rectangle à 10°) |

Sur 66 000 tracés tirés au hasard (graine 20261228), aucun changement pour les rectangles à ±4°, les cercles,
les ellipses droites ou penchées, les traits, les flèches et les polygones de 5 à 8 côtés ; une marche au hasard
sur 6 000 devient un triangle ; des quadrilatères quelconques qui n'étaient rien deviennent losange (193) ou
triangle (92, un coin plat ou coupé court), et 71 qui étaient pris pour un cercle ou une ellipse ne sont plus
rien ou sont un rectangle.

## Tableau blanc : cœur (lot W1.1, 8 décembre 2026)

Le cœur du type de page « Tableau blanc » (ADR 0023, lot W1.1), sans rien à l'écran. Conteneur Linux d'une session
cloud (4 cœurs, machine partagée, donc bruyante : ce ne sont pas les valeurs du Mac de l'auteur), build `--release`.
`main` est le commit `682fa1b`. Chaque tableau donne la fourchette de **trois passages alternés** (`main`, la
branche sur la même base, la branche sur sa propre base).

Le générateur ajoute le **tableau de référence** de l'ADR 0023 comme une 5 001ᵉ page, avec une graine à part :
20 000 tracés et 2 000 objets (post-its, formes, textes, cadres, connecteurs) sur 320 régions, 19,2 Mo de JSON. Les
5 000 autres pages sont les mêmes qu'avant (comparées une à une ; seule diffère la date de modification de 30
dossiers, que le générateur pose à l'heure de la génération, sur `main` aussi). La base passe de 120 à 142 Mo.

### Ce que l'ADR demandait de mesurer

Branche, base avec le tableau. Les lignes d'un objet (frappe dans un post-it, post-it déplacé), le poids de l'état de
l'enveloppe et l'amorce ont changé au second tour, quand les objets ont rejoint l'état de l'enveloppe : leurs valeurs
d'aujourd'hui sont dans « Second tour », plus bas. Ce tableau reste celui de la première pointe :

| Opération                                                               |  Froid (ms) | Chaud (ms) | Cible | Remarque                                               |
| ----------------------------------------------------------------------- | ----------: | ---------: | ----: | ------------------------------------------------------ |
| Ouverture du tableau (page légère)                                      |   3,4 à 3,9 |  0,9 à 1,3 |   400 | enveloppe et bornes de 320 régions, aucun objet lu     |
| Objets de 9 régions (l'écran et sa couronne)                            |   8,6 à 9,5 |  4,6 à 5,4 |     — | 677 objets                                             |
| Lecture complète (forme d'échange)                                      |   337 à 378 |  161 à 204 |     — | synchronisation, archive, corbeille                    |
| Tracé enregistré, sans états Yjs                                        |   5,1 à 7,2 |  4,2 à 4,8 |    50 | 1 région relue et réécrite                             |
| Tracé enregistré quand une version automatique est due, puis le suivant |   118 à 130 |  4,2 à 4,5 |     — | une fois toutes les dix minutes : tout le tableau relu |
| Amorce des états Yjs (une fois, à la synchronisation)                   | 935 à 1 078 |          — |     — | 321 états, lecture du tableau comprise                 |
| Tracé enregistré, avec états Yjs                                        |   5,7 à 6,8 |  5,3 à 6,0 |    50 | 1 région relue, 1 état complété                        |
| Frappe dans un post-it, avec états Yjs                                  |   6,0 à 6,7 |  4,1 à 5,2 |    50 | 1 région relue ; le texte cherché suit                 |
| Post-it déplacé dans la région voisine, avec états Yjs                  |   6,2 à 8,1 |  6,4 à 9,0 |    50 | 2 régions, même transaction                            |
| Version nommée, après la version automatique                            | 14,9 à 19,2 |          — |     — | seuls les morceaux des régions changées sont écrits    |

- **Un tracé, une région** : le cœur compte les régions qu'une écriture relit (`whiteboard_write_counted`) ; l'essai
  `saving_a_stroke_rereads_a_single_region` tient le compte à 1, et à 2 pour un objet qui change de région. Toute
  commande passe par `db::write`, hors du fil de l'interface.
- **Version automatique** (ADR 0018) : `whiteboards_write` en prend une comme `update_page`, quand la page n'en a
  pas depuis dix minutes. Cette écriture-là relit tout le tableau (118 à 130 ms ici), la suivante retrouve ses 4 ms.
  Les mesures du cœur se font sans versions automatiques, comme pour les autres types ; cette ligne les active pour
  le dire.
- **Poids des états Yjs** : 20,5 Mo pour 19,2 Mo de JSON, en 321 états (enveloppe 80 ko, région médiane 66 ko, la
  plus lourde 95 ko). Le même tableau avec chaque objet en une seule valeur, comme un tracé (variante de mesure,
  non livrée) : 20,3 Mo, enveloppe 70 ko. Les cartes de champs et les `Y.Text` des 2 000 objets coûtent donc 0,2 Mo,
  1 % du total ; les tracés, 91 % des objets, sont une seule valeur dans les deux cas. Deux passages alternés des
  deux variantes : amorce 1 011 à 1 157 ms contre 816 à 1 033 ms, tracé avec états 5,6 à 7,4 ms contre 9,6 à
  10,6 ms, frappe dans un post-it 5,1 à 6,1 ms contre 7,2 à 8,2 ms (la carte de champs ne réécrit que le champ
  changé, et le `Y.Text` que les caractères changés).
- **Ouverture** : la page légère lit l'enveloppe et une ligne de résumé par région (`items` est la dernière colonne
  de `whiteboard_regions` : lire les bornes ne parcourt pas les objets).

### Ce qui ne devait pas bouger : cœur

| Opération (froid / chaud, ms)                                           | Avant (`main`)                | Après, même base              | Après, base avec le tableau   |
| ----------------------------------------------------------------------- | ----------------------------- | ----------------------------- | ----------------------------- |
| Ouverture de la base, arborescence et métadonnées                       | 18,3 à 26,6 / 13,1 à 17,8     | 263 à 433 / 15,3 à 19,2       | 18,3 à 27,4 / 13,7 à 16,7     |
| Ouverture du document de 2 000 blocs (lecture)                          | 5,3 à 7,0 / 2,1 à 2,9         | 4,8 à 6,3 / 2,1 à 2,5         | 5,3 à 9,8 / 1,9 à 2,2         |
| Enregistrement de ce document                                           | 24,4 à 37,2 / 14,9 à 36,6     | 24,7 à 31,3 / 14,4 à 16,2     | 24,1 à 34,3 / 16,6 à 19,7     |
| Saisie depuis l'éditeur (mise à jour Yjs et JSON)                       | 26,8 à 27,8 / 56,0 à 64,4     | 24,3 à 30,4 / 17,7 à 22,9     | 21,3 à 27,7 / 51,6 à 70,3     |
| Fusion d'une frappe venue d'un autre appareil (document de 2 000 blocs) | 62,3 à 69,2 / 44,7 à 60,2     | 50,8 à 69,9 / 55,5 à 70,2     | 65,3 à 70,0 / 49,5 à 58,1     |
| Recherche dans le contenu (FTS5, 50 résultats avec extrait)             | 14,7 à 19,2 / 14,5 à 18,5     | 18,0 à 19,3 / 17,4 à 18,5     | 15,7 à 41,0 / 15,1 à 18,5     |
| Ouverture du carnet de 200 pages (page légère)                          | 2,5 à 2,9 / 1,7 à 2,3         | 2,9 à 3,2 / 2,2 à 2,3         | 2,6 à 4,2 / 1,7 à 3,2         |
| Lecture complète du carnet (50 000 tracés)                              | 848 à 911 / 565 à 607         | 915 à 996 / 488 à 667         | 884 à 979 / 565 à 645         |
| Tracé enregistré dans le carnet, sans états Yjs                         | 28,4 à 35,9 / 22,7 à 28,0     | 23,7 à 34,6 / 20,0 à 27,6     | 23,9 à 30,5 / 19,9 à 24,4     |
| Amorce des états Yjs du carnet (une fois, à la synchronisation)         | 1 968 à 2 213                 | 1 973 à 2 224                 | 2 169 à 2 247                 |
| Tracé enregistré dans le carnet, avec états Yjs                         | 28,9 à 37,8 / 24,0 à 36,7     | 24,1 à 27,2 / 22,5 à 24,3     | 30,8 à 39,1 / 27,4 à 36,0     |
| Ouverture de la base de 20 000 lignes (lecture)                         | 80,5 à 126 / 39,5 à 49,5      | 74,6 à 82,3 / 37,6 à 42,2     | 93,2 à 134 / 45,8 à 64,3      |
| Enregistrement d'une cellule de la base de 20 000 lignes                | 117 à 156 / 73,7 à 101        | 121 à 129 / 83,0 à 86,8       | 111 à 115 / 83,4 à 94,7       |
| Version d'un document de 2 000 blocs (cœur), puis la suivante           | 44,8 à 45,1 / 7,7 à 8,4       | 31,5 à 51,1 / 6,8 à 8,6       | 26,2 à 71,3 / 8,0 à 10,5      |
| Version de la base de 20 000 lignes (cœur), puis la suivante            | 181 à 224 / 23,5 à 30,6       | 176 à 229 / 24,6 à 27,5       | 207 à 216 / 28,5 à 28,8       |
| Agenda (méthode actuelle : lire bases et documents)                     | 201 à 284 / 196 à 242         | 211 à 274 / 238 à 281         | 207 à 250 / 206 à 272         |
| Recherche en relisant toutes les pages (avant #5)                       | 1 550 à 1 885 / 1 500 à 1 761 | 1 781 à 1 990 / 1 708 à 1 861 | 2 311 à 2 323 / 1 886 à 2 336 |
| Pièces jointes et leurs citations : 2 050 fichiers, toute la base lue   | 464 à 670 / 454 à 563         | 465 à 595 / 527 à 567         | 551 à 890 / 558 à 843         |
| Compactage de la base de travail, puis aussitôt de nouveau              | 2 126 à 2 446 / 2 030 à 2 220 | 2 097 à 2 318 / 1 938 à 2 065 | 2 286 à 2 547 / 2 117 à 2 880 |

Les fourchettes se recouvrent, à deux lignes près, qui ne tiennent pas au code du lot :

- **Ouverture de la base, sur la base de `main`** : la première ouverture par la branche fait la migration n° 32
  (deux tables vides) et, avant elle, la sauvegarde automatique de la base de 120 Mo (263 à 433 ms, une fois). Sur
  une copie déjà migrée de la même base, trois passages alternés donnent 21,5 à 25,2 / 20,6 à 26,8 ms pour la
  branche contre 20,2 à 28,2 / 16,2 à 23,1 ms pour `main`. Les tableaux gardés entiers par une version d'avant sont
  cherchés dans le parcours qui trouvait déjà les carnets à ranger (`notebooks_to_settle`), sans requête de plus.
- **Saisie depuis l'éditeur, à chaud** : 18 à 23 ms sur la copie que la branche vient de migrer, 52 à 70 ms sur sa
  propre base, 56 à 64 ms pour `main`. L'écart suit la copie migrée (base tout juste sauvegardée), pas le binaire.

Sur la base avec le tableau, les lignes qui lisent **toute la base** grossissent de sa page (19 Mo de plus) :
recherche par l'ancienne méthode, inventaire des pièces jointes, compactage. Aucune n'est un chemin courant.

### Ce qui ne devait pas bouger : synchronisation

| Passage (ms)                                                   | Avant (`main`)  | Après, même base | Après, base avec le tableau | Cible |
| -------------------------------------------------------------- | --------------- | ---------------- | --------------------------- | ----: |
| Premier passage, coffre neuf                                   | 17 076 à 19 108 | 17 013 à 19 610  | 23 686 à 25 632             |     — |
| Passage sans changement                                        | 32,9 à 39,4     | 38,3 à 45,9      | 36,2 à 45,5                 |   300 |
| Migration : amorce des 3 500 documents                         | 1 088 à 1 139   | 1 067 à 1 427    | 942 à 1 129                 |     — |
| Passage qui publie les 3 500 documents amorcés                 | 2 423 à 4 468   | 2 710 à 4 985    | 3 081 à 4 508               |     — |
| Passage sans changement, documents en Yjs                      | 36,2 à 54,1     | 39,7 à 42,9      | 48,1 à 54,4                 |   300 |
| Passage qui publie une modification                            | 37,5 à 48,8     | 40,1 à 45,2      | 47,7 à 53,9                 |     — |
| Passage qui publie une modification du document de 2 000 blocs | 61,0 à 66,8     | 63,3 à 85,2      | 56,4 à 71,3                 |     — |
| Revue des journaux de l'appareil, après la migration           | 376 à 502       | 403 à 493        | 580 à 601                   |     — |
| Revue des journaux de l'appareil, rien de changé               | 69,8 à 87,1     | 87,5 à 99,9      | 93,5 à 104                  |     — |
| Passage qui publie un tracé du carnet de 200 pages             | —               | 832 à 882        | 660 à 882                   |     — |
| Le même, une seconde fois                                      | —               | 836 à 893        | 773 à 945                   |     — |
| Passage qui publie un tracé du tableau blanc                   | —               | —                | 345 à 370                   |     — |
| Le même, une seconde fois                                      | —               | —                | 293 à 393                   |     — |

- **Passage sans changement** : loin de la cible, avec ou sans le tableau. Les tableaux à amorcer sont cherchés dans
  le parcours de `pages` qui cherchait déjà les diagrammes (`unseeded_synced_drawings`). Un premier jet les
  cherchait par une requête à part, donc par un parcours de plus de `pages`, qui n'a pas d'index par type : 3,3 à
  4,6 ms dans `sqlite3` (module Python) sur la base de référence, et un passage sans changement mesuré à 44,6 à
  47,8 ms contre 36,1 à 41,0 ms pour `main` (deux passages alternés).
- **Revue des journaux, rien de changé** : la seule ligne dont les fourchettes ne se recouvrent pas sur ces trois
  passages (de 0,4 ms). Le lot ne touche pas ce chemin (liste des états, puis liste des fichiers de chaque journal
  dans le coffre) ; sur les sept passages de `main` faits pendant le lot, elle va de 69,8 à 103 ms.
- **Premier passage, base avec le tableau** : 6 s de plus pour cette seule page. Un coffre qui ne contient qu'un
  tableau de 29 Mo (essai jetable, même machine) prend 8,3 s : la page lue et hachée (2,3 s), sa version scellée
  et écrite (1,4 s), l'amorce (1,3 s), puis le second passage, qui écrit la version `yjs` avec sa copie figée
  (1,4 s) et les 321 journaux (0,5 s). Tout y est proportionnel au contenu ; le passage suivant prend 1 ms.
- **Passage qui publie un tracé** : 293 à 393 ms pour le tableau, 660 à 945 ms pour le carnet de 200 pages (même
  binaire, lignes ajoutées par ce lot). Ce n'est pas le journal : le moteur relit en entier toute page dont la date
  a changé, pour comparer son empreinte (`snapshot`, `get_page_stored`), alors que le contenu d'une page tenue en
  Yjs n'entre pas dans l'empreinte. Coût d'avant ce lot, que le tableau hérite du carnet ; le lot ne le corrige pas.

Ce que ces mesures ne couvrent pas :

- la vue : elle arrive au lot W1.2 (« Tableau blanc : vue », plus haut) ; ici, rien n'est dessiné ;
- le rangement, une fois, d'un tableau gardé entier par une version d'avant (essai à blanc, sauvegarde de la base,
  transaction) : il a le profil du rangement des lignes d'une base mesuré au lot M1.6, et n'a pas été chronométré ;
- un tableau reçu d'un autre appareil région par région (la réception relit et réécrit la région touchée, comme
  l'écriture locale mesurée ici) ;
- macOS, Windows et l'application elle-même : seuls les exemples `perf` du cœur et de la synchronisation ont tourné.

### Après la relecture : réception, corbeille, écriture sans effet (8 décembre 2026)

La relecture du lot a corrigé la réception d'un tableau dont la page et les journaux arrivent dans le désordre
(`import_whiteboard_received`), le retour de la corbeille, et l'écriture sans effet. Même conteneur, même base (celle
du générateur, avec le tableau de référence), **trois passages alternés** de la pointe relue (`9e6ebbc`) et du code
corrigé. Les lignes de réception et de corbeille sont nouvelles : l'exemple de mesure de la synchronisation n'a
qu'un appareil, qui publie ; elles sont mesurées dans le cœur, sur une base neuve qui reçoit le tableau. Pour la
pointe relue, la même suite d'appels que son moteur faisait (`doc_content_as`, puis `import_page_stored`).

| Opération (froid / chaud, ms)                          | Pointe relue (`9e6ebbc`) | Après la relecture    |
| ------------------------------------------------------ | ------------------------ | --------------------- |
| Tracé enregistré, sans états Yjs                       | 4,7 à 5,7 / 3,4 à 4,4    | 5,0 à 7,0 / 3,5 à 5,9 |
| Tracé enregistré, avec états Yjs                       | 5,5 à 5,9 / 5,0 à 6,4    | 6,1 à 7,3 / 5,6 à 9,4 |
| Frappe dans un post-it, avec états Yjs                 | 5,1 à 5,7 / 4,2 à 4,7    | 5,8 à 7,8 / 4,8 à 5,5 |
| Post-it déplacé dans la région voisine, avec états Yjs | 6,6 à 7,9 / 6,4 à 8,9    | 7,4 à 8,4 / 7,2 à 8,3 |
| Tableau reçu : ses 321 journaux lus avant sa page      | 223 à 303                | 246 à 318             |
| Tableau reçu : sa page rangée d'après ses états        | 2 669 à 2 949            | 2 908 à 3 325         |
| Page du tableau reçue à nouveau (renommée ailleurs)    | 1 978 à 2 332            | 2 168 à 2 941         |
| Tableau mis à la corbeille                             | 172 à 223                | 178 à 266             |
| Tableau restauré de la corbeille                       | 1 294 à 1 336            | 1 966 à 2 446         |

- **Écritures** (`whiteboards_write`) : une région réécrite à l'identique n'est plus rangée ni reportée, et la
  date ne bouge pas. Le texte rangé de la région est gardé le temps de l'écriture pour la comparaison ; les
  fourchettes se recouvrent, loin de la cible de 50 ms.
- **Tableau reçu, journaux d'abord** : la page est rangée d'après ses 321 états au lieu de la copie reçue. Les
  états sont lus une fois de plus qu'avant (à l'import, puis au report) : les fourchettes se touchent (2 669 à
  2 949 ms contre 2 908 à 3 325 ms), une fois par appareil.
- **Page reçue à nouveau** : chaque version de page reçue pour un tableau tenu en Yjs ici le relit en entier et le
  compare à ses états, sans rien réécrire. Ce coût est celui d'avant la relecture (c'est le chemin « métadonnées
  seules » des documents et des carnets, qui passe par un import entier), et il se paie à chaque passage qui
  reçoit une version de page du tableau (titre, place, corbeille : un tracé n'en publie pas). Corrigé au second
  tour, plus bas. La ligne de `import_whiteboard_received` qui garde le contenu d'ici dans ce cas est un
  raccourci : sans elle, la page est recomposée d'après ses états et donne le même tableau, en 2 556, 2 582 et
  2 592 ms contre 2 168, 2 176 et 2 941 ms avec elle (mêmes trois passages).
- **Retour de la corbeille** : 0,7 à 1,1 s de plus sur le tableau de référence. Chaque partie suit maintenant son
  état (321 états lus et comparés), parce que des journaux ont pu arriver pendant que le tableau n'avait pas de
  page ; sans cela un tracé d'un autre appareil disparaissait à l'écriture suivante.

Synchronisation, un appareil qui publie (aucune réception : le chemin corrigé n'y est pas appelé) :

| Passage (ms)                                       | Pointe relue (`9e6ebbc`) | Après la relecture |
| -------------------------------------------------- | ------------------------ | ------------------ |
| Premier passage, coffre neuf                       | 22 613 à 27 079          | 23 887 à 25 194    |
| Passage sans changement                            | 45,3 à 58,5              | 38,3 à 45,8        |
| Passage sans changement, documents en Yjs          | 38,7 à 50,8              | 41,7 à 51,8        |
| Passage qui publie un tracé du carnet de 200 pages | 678 à 972                | 844 à 944          |
| Passage qui publie un tracé du tableau blanc       | 329 à 407                | 380 à 489          |
| Le même, une seconde fois                          | 354 à 456                | 340 à 393          |

Les fourchettes se recouvrent toutes.

### Second tour : les amendements du § 4 (8 décembre 2026)

Les deux amendements de l'ADR 0023 § 4 acceptés le 8 décembre 2026 : les objets qui ne sont pas des tracés vivent dans
l'état de l'enveloppe (un état de région ne porte plus que ses tracés), et une version de page reçue pour un tableau
tenu en Yjs n'apporte que ses métadonnées. Même conteneur, même base, **trois passages alternés** de la pointe d'après
la relecture (`c0578e3`) et du code du second tour, avec les mêmes lignes de mesure (celles que ce tour ajoute sont
compilées aussi contre `c0578e3`), l'ordre des deux étant inversé au deuxième passage.

**Poids des états** : 20,5 Mo en 321 états, avant comme après. L'état de l'enveloppe passe de 80 à 786 ko (les 2 000
objets du tableau, au lieu des cadres et des connecteurs) ; la région médiane de 66 à 64 ko, la plus lourde de 95 à 92
ko.

| Opération (froid / chaud, ms)                               | Après la relecture (`c0578e3`) | Second tour               | Cible |
| ----------------------------------------------------------- | ------------------------------ | ------------------------- | ----: |
| Tracé enregistré, avec états Yjs                            | 6,1 à 7,4 / 5,2 à 6,8          | 5,6 à 9,5 / 5,2 à 8,7     |    50 |
| Frappe dans un post-it                                      | 5,2 à 7,5 / 4,9 à 6,1          | 18,6 à 29,8 / 18,0 à 28,4 |    50 |
| Quatre-vingts frappes de suite : la médiane / la plus lente | 5,1 à 5,4 / 6,3 à 8,1          | 17,6 à 18,1 / 28,0 à 44,1 |    50 |
| Post-it déplacé dans la région voisine                      | 7,8 à 8,3 / 8,0 à 8,5          | 15,6 à 22,0 / 17,7 à 21,9 |    50 |
| Sélection de 200 objets déplacée                            | 87,4 à 125 / 108 à 165         | 86,4 à 104 / 70,7 à 89,9  |    50 |
| Post-it modifié ailleurs, reçu ici                          | 4,5 à 6,5 / 3,9 à 5,3          | 130 à 141 / 128 à 134     |     — |
| Sélection de 200 objets déplacée ailleurs, reçue ici        | 144 à 175 / 166 à 188          | 210 à 221 / 168 à 217     |     — |
| Page du tableau reçue à nouveau (renommée ailleurs)         | 2 086 à 2 144                  | 2,4 à 3,1                 |     — |
| Amorce des états (une fois)                                 | 851 à 1 001                    | 1 222 à 1 235             |     — |
| Version nommée                                              | 18,0 à 18,5                    | 14,3 à 17,2               |     — |
| Tableau reçu : ses journaux lus avant sa page               | 254 à 257                      | 280 à 632                 |     — |
| Tableau reçu : sa page rangée d'après ses états             | 2 556 à 2 791                  | 2 942 à 3 380             |     — |
| Corbeille / restauration                                    | 165 à 176 / 1 934 à 1 976      | 160 à 180 / 1 974 à 2 177 |     — |

- **Écriture d'un objet** (frappe dans un post-it, déplacement) : de 4,9 à 8,5 ms, elle passe à 15,6 à 29,8 ms. Elle
  relit l'état de l'enveloppe, donc les 2 000 objets du tableau, au lieu de l'état d'une région ; seuls les objets
  écrits y sont comparés, et seule la modification est ajoutée à la suite (`amend_envelope`). Sous la cible de 50 ms,
  avec une marge qui dépend du nombre d'objets : le coût suit ce nombre, pas la taille du tableau en tracés.
- **Quatre-vingts frappes de suite** : médiane 17,6 à 18,1 ms, la plus lente 28,0 à 44,1 ms (6,3 à 8,1 ms avant).
  Toutes les 64 écritures, les mises à jour en attente sont fusionnées dans l'état, réécrit en entier (`PENDING_MAX`,
  règle commune à tous les états) : 786 ko au lieu de 66. Sous la cible, de peu sur cette machine : un tableau de plus
  de 2 000 objets, ou une machine plus lente, la dépasse.
- **Tracé** : fourchettes qui se recouvrent (5,2 à 7,4 ms, puis 5,2 à 9,5 ms) ; il ne relit que l'état de sa région.
- **Sélection de 200 objets déplacée** (les 200 objets les plus proches du centre de l'écran, sur 38 régions) : 87,4 à
  165 ms, puis 70,7 à 104 ms, **au-dessus de la cible de 50 ms avant comme après**. Le temps n'est pas celui de Yjs :
  les 38 régions rangées sont relues et réécrites en entier (2,3 Mo de JSON : lecture et analyse 37 à 47 ms,
  réécriture 30 ms, relevé une fois au profileur). Avant l'amendement s'y ajoutait un état relu par région ; après, le
  seul état de l'enveloppe.
- **Amorce** : de 851 à 1 001 ms à 1 222 à 1 235 ms, une fois par tableau (l'état de l'enveloppe est plus gros à
  construire).
- **Page du tableau reçue à nouveau** : de 2 086 à 2 144 ms à 2,4 à 3,1 ms. Pour un tableau tenu en Yjs ici, la
  version de page reçue n'écrit que la ligne de la page (`import_page_metadata`) : ni région ni état n'est relu.
- **Post-it modifié ailleurs, reçu ici** : de 3,9 à 6,5 ms à 128 à 141 ms. C'est le prix de l'amendement à la
  réception : l'état de l'enveloppe (786 ko) passe par le chemin commun à tous les états (`apply_remote_doc` : fusion,
  état partagé), puis il est lu avant et après pour ne réécrire que les régions dont un objet a changé (une ici). Hors
  du fil de l'interface, pendant un passage ; une écriture locale attend ce temps-là.
- **Tableau reçu, page rangée d'après ses états** : de 2 556 à 2 791 ms à 2 942 à 3 380 ms, une fois par appareil.
- **Tableau reçu, journaux lus avant sa page** : 280, 331 et 632 ms contre 254 à 257 ms ; l'état de l'enveloppe, dix
  fois plus gros, est fusionné et rangé comme les autres. Une fois par appareil.
- **Sélection de 200 objets déplacée ailleurs, reçue ici** : 144 à 188 ms, puis 168 à 221 ms (38 régions réécrites
  dans les deux cas).
- **Version nommée, corbeille** : fourchettes qui se recouvrent ou se touchent.

Synchronisation, un appareil qui publie ; l'appareil resté sur une version d'avant est joué par les versions de page
qu'il écrirait dans le coffre :

| Passage (ms)                                                                    | Après la relecture (`c0578e3`) | Second tour   | Envoyé (avant → après)    |
| ------------------------------------------------------------------------------- | ------------------------------ | ------------- | ------------------------- |
| Passage qui publie un tracé du tableau                                          | 289 à 369                      | 333 à 378     | 0 p., 1 j. → 0 p., 1 j.   |
| Le même, une seconde fois                                                       | 299 à 359                      | 320 à 356     | 0 p., 1 j. → 0 p., 1 j.   |
| Passage qui publie un post-it modifié du tableau                                | 292 à 374                      | 363 à 408     | 0 p., 1 j. → 0 p., 1 j.   |
| Le même, une seconde fois                                                       | 326 à 382                      | 380 à 407     | 0 p., 1 j. → 0 p., 1 j.   |
| Passage qui reçoit la copie figée du tableau, republiée par un appareil d'avant | 11 109 à 13 104                | 2 132 à 2 187 | 3 p., 321 j. → 0 p., 0 j. |
| Passage qui reçoit le titre du tableau changé par un appareil d'avant           | 11 442 à 12 341                | 3 708 à 4 043 | 3 p., 321 j. → 1 p., 0 j. |
| Passage sans changement, juste après                                            | 1 505 à 1 635                  | 1 562 à 1 708 | 0 p., 0 j. → 0 p., 0 j.   |

- **Passage qui publie un tracé, un post-it** : le journal est petit dans les deux cas (la modification seule) ; le
  temps est celui de la lecture du tableau entier par le moteur, pour son empreinte (`snapshot`), comme avant.
- **Copie figée republiée par un appareil d'avant** : avant, l'appareil à jour comparait le tableau entier à ses
  états, publiait une version de page en réponse et, dans cette mesure, gardait la copie figée comme une page «
  (version en conflit) » de 19 Mo, amorcée à son tour (321 journaux). Après, il n'écrit rien dans le coffre. Ce qui
  reste du temps est la version reçue (19 Mo) déchiffrée et, là encore, la lecture du tableau entier par le moteur
  pour une page qu'une version reçue concerne.
- **Titre changé par l'appareil d'avant** : une version de page publiée en réponse, une fois.
- **Passage sans changement, juste après** : 1,5 à 1,7 s avant comme après, alors qu'il prend 34,7 à 46,3 ms ailleurs
  dans la même mesure. Le fichier de l'appareil d'avant vient d'être écrit, et le moteur relit tout fichier du coffre
  vieux de moins de 120 s, même inchangé (`RECENT`, règle générale du moteur) : la version de 19 Mo est déchiffrée à
  nouveau. Ce lot n'y touche pas.
- Les autres lignes, du cœur comme de la synchronisation : deux séries de trois passages ont été faites ce jour-là
  (celle-ci, et une première avant le retrait d'un encodage inutile de l'état de l'enveloppe). Dans chacune, quelques
  lignes sans rapport avec le tableau ont des fourchettes qui ne se recouvrent pas, de 5 à 20 %, mais aucune dans les
  deux : ici la lecture complète du carnet (776 à 910 ms, puis 921 à 941 ms) et son tracé sans états (23,7 à 25,4 ms,
  puis 27,6 à 31,9 ms), dans l'autre l'écriture hors de l'éditeur d'un document en Yjs et le passage sans changement.
  Aucun de ces chemins n'est touché par ce tour.

**Relecture sur un Mac M4 Pro** (relevé par la session de relecture, trois passages de la pointe `b83bfd5` alternés
avec `main` ; non refait ici) : tracé avec états 2,4 à 2,8 ms ; frappe dans un post-it 6,9 à 8,4 ms ; la plus lente
de quatre-vingts frappes 14,2 à 15,7 ms ; post-it déplacé 7,8 à 9,4 ms ; sélection de 200 objets 34,9 à 37,7 ms ;
post-it modifié ailleurs, reçu ici, 56 à 59 ms ; sélection de 200 objets reçue 86 à 97 ms ; page reçue à nouveau 1,3
à 1,7 ms ; amorce 455 à 459 ms ; passage qui reçoit la copie figée 853 à 876 ms. Hors du tableau, aucune ligne du
cœur ni de la synchronisation ne bouge, sauf « Recherche en relisant toutes les pages », qui lit aussi la page du
tableau (même temps que `main` sur la base sans lui). Sur cette machine, toutes les écritures tiennent la cible de
50 ms, sélection de 200 objets comprise.

Ce que ces mesures ne couvrent pas : un tableau de plus de 2 000 objets (le coût d'une écriture d'objet suit ce
nombre) ; deux appareils réels ; macOS et Windows.

### Tableau blanc tenu en Yjs dès sa création (#653, 9 décembre 2026)

Amendement du 9 décembre 2026 de l'ADR 0023 § 4 : un tableau a l'état de son enveloppe dès sa création, que la
synchronisation soit configurée ou non, et la synchronisation ne l'amorce plus. Ce que cela change aux mesures : il
n'y a plus de tableau « sans états », plus d'amorce, et les états pèsent dans la base dès le premier tracé.

Conteneur Linux d'une session cloud (4 cœurs, machine partagée, bruyante), build `--release`. **Trois passages
alternés** de `--run`, avant (`main`, commit `3a5c657`, avec la seule ligne « Création d'un tableau blanc » ajoutée à
l'outil) puis la branche, chacun sur une copie neuve de sa base. Les deux bases sont générées par leur propre binaire :
le tableau de référence y a le même contenu (22 000 objets dont 20 000 tracés, 320 régions, 19,2 Mo de JSON), posé tel
quel avant (`import_page`), créé puis rempli après (`create_page`, `update_page`) : posé tel quel, il serait
maintenant un tableau reçu sans ses états, en lecture seule.

**Poids de la base sans synchronisation** : 142 241 792 octets avant, 162 922 496 après, soit 20,7 Mo de plus pour ce
tableau (ses 321 états : 20,5 Mo, enveloppe 716 ko, région médiane 64 ko, la plus lourde 92 ko). Avant, ces 20,5 Mo
n'existaient qu'après le premier passage de synchronisation. Génération de la base : 13,4 s avant, 13,2 s après (une
mesure chacune ; l'état est construit avec le contenu, là où l'amorce le construisait au premier passage).

| Opération (froid / chaud, ms)                                | Avant (`main`)                     | Après                     | Cible |
| ------------------------------------------------------------ | ---------------------------------- | ------------------------- | ----: |
| Création d'un tableau blanc                                  | 3,5 à 3,9 / 0,5 à 3,4              | 2,7 à 4,9 / 0,7 à 0,8     |    50 |
| Ouverture du tableau de référence (page légère)              | 1,5 à 1,7 / 0,9 à 1,3              | 1,4 à 2,0 / 1,0 à 1,3     |   400 |
| Objets de 9 régions (l'écran et sa couronne)                 | 9,6 à 13,0 / 5,3 à 6,9             | 8,4 à 11,9 / 4,2 à 6,6    |     — |
| Lecture complète (forme d'échange)                           | 350 à 474 / 176 à 266              | 349 à 406 / 164 à 235     |     — |
| Tracé enregistré, sans états Yjs (sans synchronisation)      | 5,4 à 7,0 / 4,3 à 5,8              | n'existe plus             |    50 |
| Tracé enregistré, avec états Yjs                             | 7,3 à 10,3 / 7,2 à 9,4             | 8,8 à 11,0 / 6,7 à 7,8    |    50 |
| Tracé quand une version automatique est due, puis le suivant | 146 à 165 / 3,8 à 5,6 (sans états) | 153 à 168 / 6,4 à 6,8     |     — |
| Amorce des états (une fois, au premier passage)              | 986 à 1 322                        | n'existe plus             |     — |
| Frappe dans un post-it                                       | 22,9 à 29,0 / 15,2 à 19,5          | 18,9 à 22,2 / 18,0 à 21,2 |    50 |
| Quatre-vingts frappes de suite : la médiane / la plus lente  | 18,6 à 25,7 / 39,0 à 50,1          | 18,1 à 18,5 / 37,2 à 52,6 |    50 |
| Post-it déplacé dans la région voisine                       | 30,1 à 31,7 / 27,7 à 29,2          | 17,5 à 25,6 / 18,3 à 21,9 |    50 |
| Sélection de 200 objets déplacée                             | 102 à 118 / 99,4 à 131             | 95,9 à 137 / 74,4 à 118   |    50 |
| Version nommée                                               | 20,2 à 21,4                        | 14,9 à 21,5               |     — |
| Tableau reçu : ses journaux lus avant sa page                | 304 à 416                          | 323 à 400                 |     — |
| Tableau reçu : sa page rangée d'après ses états              | 3 473 à 3 956                      | 3 322 à 3 759             |     — |
| Page du tableau reçue à nouveau (renommée ailleurs)          | 3,1 à 5,0                          | 2,5 à 2,8                 |     — |
| Post-it modifié ailleurs, reçu ici                           | 145 à 197 / 152 à 165              | 145 à 231 / 149 à 175     |     — |
| Sélection de 200 objets déplacée ailleurs, reçue ici         | 207 à 247 / 186 à 271              | 243 à 338 / 191 à 265     |     — |
| Corbeille / restauration                                     | 189 à 210 / 2 076 à 2 380          | 164 à 230 / 2 065 à 2 354 |     — |

- **Création d'un tableau** : la page et une ligne d'état vide dans la même transaction. Fourchettes qui se
  recouvrent ; à chaud, 0,7 à 0,8 ms.
- **Tracé enregistré** : c'est le prix de la décision pour qui ne synchronise pas. Avant, un tracé coûtait 4,3 à
  7,0 ms sans états, et 7,2 à 10,3 ms une fois le tableau amorcé par un premier passage ; il coûte maintenant 6,7 à
  11,0 ms pour tous, dès le premier tracé (l'état de sa région est relu et complété). Loin de la cible de 50 ms. Même
  ordre que la mesure du lot W1.1 citée dans l'issue (5,2 à 9,5 ms avec états, 4,2 à 5,9 ms sans).
- **Écriture d'un objet** (frappe, déplacement, sélection) : elle passait déjà par l'état de l'enveloppe une fois le
  tableau amorcé, et les lignes d'avant sont mesurées ainsi. Rien ne change pour qui synchronisait ; pour qui ne
  synchronise pas, c'est ce coût-là dès la création (l'outil ne mesurait pas ces lignes sans états, il n'y a donc pas
  de chiffre d'avant pour ce cas). La sélection de 200 objets reste au-dessus de la cible, avant comme après : le temps
  est celui des 38 régions rangées réécrites (« Second tour », plus haut).
- **Post-it déplacé** : 27,7 à 31,7 ms avant, 17,5 à 25,6 ms après, fourchettes qui ne se recouvrent pas. Le lot ne
  touche pas à ce chemin. Seule différence connue : l'état de l'enveloppe du tableau de référence, construit par
  l'écriture de la page (716 ko) au lieu de l'amorce (786 ko). Non expliqué au-delà.
- **Le tracé suivant une version automatique** : 3,8 à 5,6 ms avant, 6,4 à 6,8 ms après. Avant, cette ligne était
  mesurée sans états ; c'est le même écart que celui du tracé.
- **Amorce** : elle disparaît. Son travail (986 à 1 322 ms pour ce tableau, une fois) n'a plus lieu : l'état se
  construit au fil des écritures.
- **Hors du tableau** : sur les 90 lignes communes aux deux binaires, six autres ont des fourchettes qui ne se
  recouvrent pas, dont « Ouverture de la base de 20 000 lignes (lecture) » (83,2 à 98,1 ms avant, 105 à 129 ms après)
  et l'enregistrement de la fiche d'une ligne (1,3 à 1,7 ms, puis 2,2 à 2,3 ms). Le lot ne touche à aucun de ces
  chemins. Deux passages croisés, le binaire d'avant sur la base d'après, donnent 116 puis 89,6 ms pour la première
  et 2,3 puis 1,8 ms pour la seconde : le bruit de la machine, d'un passage à l'autre.

Synchronisation (`-p inkoi-sync --example perf`), trois passages alternés, mêmes binaires et mêmes bases :

| Passage (ms)                                                         | Avant (`main`)  | Après           | Envoyé (avant → après)                  |
| -------------------------------------------------------------------- | --------------- | --------------- | --------------------------------------- |
| Premier passage, coffre neuf                                         | 29 821 à 31 126 | 23 702 à 25 406 | 5 502 p., 1 520 j. → 5 501 p., 1 520 j. |
| Passage sans changement                                              | 47,6 à 61,7     | 33,9 à 50,5     | rien                                    |
| Passage sans changement, documents en Yjs                            | 44,5 à 63,8     | 52,9 à 55,4     | rien                                    |
| Revue des journaux de l'appareil, rien de changé                     | 98,5 à 110      | 79,9 à 86,1     | rien                                    |
| Passage qui publie un tracé du carnet de 200 pages                   | 853 à 990       | 894 à 1 065     | 0 p., 1 j.                              |
| Passage qui publie un tracé du tableau blanc                         | 360 à 509       | 302 à 470       | 0 p., 1 j.                              |
| Passage qui publie un post-it modifié du tableau blanc               | 356 à 557       | 387 à 548       | 0 p., 1 j.                              |
| Passage qui reçoit la copie figée, republiée par un appareil d'avant | 2 241 à 2 570   | 2 350 à 2 526   | rien                                    |
| Passage qui reçoit le titre changé par un appareil d'avant           | 3 991 à 4 772   | 4 340 à 4 957   | 1 p., 0 j.                              |

- **Premier passage** : 6 s de moins. Avant, la page du tableau partait une première fois sans `yjs` (19 Mo), le
  tableau était amorcé, puis un second passage publiait sa version `yjs` et ses 321 journaux. Maintenant une seule
  version, dite `yjs`, part avec les journaux : une page de moins dans le compte.
- **Passage sans changement** : loin de la cible de 300 ms, fourchettes qui se recouvrent. Le parcours qui cherchait
  les tableaux à amorcer n'existe plus ; celui des diagrammes reste (`unseeded_synced_diagrams`).
- **Revue des journaux, rien de changé** : fourchettes qui ne se recouvrent pas (98,5 à 110 ms, puis 79,9 à 86,1 ms),
  sur un chemin que le lot ne touche pas ; cette ligne allait de 69,8 à 103 ms pour `main` au lot W1.1.
- Les autres lignes se recouvrent.

**Passes de contrôle après la correction de lecture.** Les mesures ci-dessus ont été prises avant une correction
ajoutée en fin de lot : un tableau jamais écrit ici (contenu `null`) qui a reçu une région se lit avec ses objets
(`assemble_whiteboard`, `light_whiteboard` : un test de plus à la lecture, aucune écriture touchée). Cinq passages
alternés de plus du cœur, sur la même base, trois avec la correction et deux sans, froid / chaud en ms :

| Ligne                                         | Sans la correction (2 passages) | Avec la correction (3 passages) |
| --------------------------------------------- | ------------------------------- | ------------------------------- |
| Création d'un tableau blanc                   | 3,6 à 5,0 / 0,9 à 1,0           | 3,7 à 4,8 / 0,6 à 1,1           |
| Ouverture du tableau de référence             | 1,9 à 2,5 / 1,1 à 1,8           | 1,7 à 2,0 / 1,1 à 1,2           |
| Tracé enregistré dans le tableau              | 7,5 à 9,6 / 5,7 à 7,6           | 7,2 à 8,6 / 5,6 à 7,1           |
| Frappe dans un post-it du tableau             | 21,9 / 20,6 à 21,5              | 16,9 à 23,7 / 16,2 à 23,5       |
| Post-it déplacé dans la région voisine        | 21,4 à 28,0 / 21,7 à 27,9       | 18,5 à 27,0 / 17,9 à 27,0       |
| Sélection de 200 objets déplacée (cible : 50) | 85,5 à 111 / 89,4 à 106         | 112 à 156 / 115 à 163           |

L'ouverture, seule ligne qui passe par le code corrigé, ne bouge pas. La sélection de 200 objets va de 85,5 à
163 ms d'un passage à l'autre, plus haut avec la correction dans cette série, alors que l'écriture mesurée
(`whiteboard_write`) n'appelle aucune des deux fonctions corrigées, et que les trois passages « après » du tableau
ci-dessus, sans la correction, allaient déjà de 95,9 à 137 ms : je le lis comme le bruit de cette machine, sans
l'avoir prouvé autrement. Elle reste au-dessus de sa cible dans tous les cas, comme avant le lot.

Ce que ces mesures ne couvrent pas : la vue (#620), donc aucune latence de trait ; un tableau de plus de 2 000
objets ; l'écriture d'un objet dans un tableau sans états, que l'outil ne mesurait pas avant ; macOS et Windows.

### L'archive emporte les états Yjs des tableaux blancs (#656, 17 décembre 2026)

Décision de l'auteur du 9 décembre 2026 : l'archive « toutes mes données » porte les états Yjs des tableaux blancs
(un fichier par état, `states/<n>.yjs`), et l'import les repose avant de ranger la page d'après eux. Ce que cela
coûte : le poids de l'archive, la durée de l'export et celle de l'import.

Conteneur Linux d'une session cloud (Intel Xeon à 2,10 GHz, 4 cœurs, 15 Go, machine partagée, bruyante), build
`--release`. L'outil reçoit deux lignes : l'export puis l'import de l'archive d'une base qui ne tient **que le
tableau de référence** (22 000 objets dont 20 000 tracés, 320 régions, 19,2 Mo de JSON, 321 états Yjs de 20,5 Mo en
base), celle de l'appareil qui l'a reçu par ses journaux dans la mesure d'avant. **Avant** : `main` au commit
`9011f20`, avec ces seules deux lignes ajoutées à l'outil. **Après** : la branche. Une seule base, générée une fois
(`--generate`, que le lot ne change pas), et trois passages de `--run` pour chacun, sur une copie neuve de la base
à chaque passage, ceux d'avant d'abord, ceux d'après ensuite (non alternés), sans autre travail sur la machine.

| Mesure                                                         | Avant (`main`)                        | Après                                             |
| -------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------- |
| Version de l'archive                                           | 1                                     | 2                                                 |
| Poids de l'archive                                             | 3,79 Mo                               | 7,82 Mo                                           |
| dont `pages.json`                                              | 3,79 Mo                               | 3,79 Mo                                           |
| dont les états Yjs                                             | aucun                                 | 3,99 Mo en 321 fichiers (20,46 Mo non compressés) |
| Export (froid / chaud, ms)                                     | 1 200 à 1 217 / 1 197 à 1 226         | 1 746 à 1 815 / 1 769 à 1 863                     |
| Import dans une base neuve (deux bases neuves par passage, ms) | 1 751 à 1 913                         | 3 747 à 4 235                                     |
| Le tableau importé                                             | attend ses journaux, en lecture seule | est tenu en Yjs et s'écrit                        |
| Contenu importé                                                | identique                             | identique                                         |

- **Poids** : l'archive de ce tableau double (3,79 → 7,82 Mo). Les états pèsent 20,46 Mo en base et 3,99 Mo une
  fois compressés par le ZIP, à peu près autant que `pages.json`, qui porte les mêmes objets en JSON. Une archive
  sans tableau tenu ne change pas d'un octet de structure : mêmes fichiers, version 1.
- **Export** : environ 0,6 s de plus. Chaque état est relu de la base (fusionné avec ses mises à jour en attente quand il
  en a) et compressé, l'un après l'autre : un seul état est en mémoire à la fois, 716 ko pour le plus gros
  (l'enveloppe). L'export reste dans la transaction de lecture d'un lecteur du pool : il ne retient aucun
  enregistrement.
- **Import** : 2,1 à 2,3 fois plus long (1,75 à 1,91 s → 3,75 à 4,24 s), dans la transaction de l'import. Ce n'est
  plus le même travail : avant, la page était rangée telle quelle et le tableau restait en attente ; maintenant ses
  321 états sont lus, vérifiés, reposés, et la page est rangée d'après eux par le chemin d'une page reçue après
  ses journaux. Ce chemin seul coûte 2,95 à 3,25 s dans la même mesure (« Tableau reçu : sa page rangée d'après ses
  états », inchangé par le lot) : chaque état y est décodé, puis comparé de nouveau à ce qui vient d'être rangé.
  S'y ajoutent la lecture et la vérification des fichiers d'états et une lecture complète du tableau importé (160
  à 190 ms à chaud), comparée à `pages.json` pour dire si l'état a fait foi contre lui. Un import est une
  opération rare, hors du fil de l'interface (`db::write`) ; elle tient l'écrivain pendant ce temps, comme avant.
- **Ce qui n'est pas mesuré** : l'archive de la base de référence entière (5 000 pages et le tableau), dont le
  tableau n'est qu'une page ; un tableau dessiné au stylet par une vraie vue (#620), dont les états peuvent peser
  autrement que ceux d'un tableau fabriqué ; les autres lignes de l'outil, que le lot ne touche pas (aucun chemin
  d'écriture ni de lecture d'un tableau n'est changé hors de l'archive).

## Carnets synchronisés tracé par tracé (#109)

Mesuré le 22 novembre 2026 (même machine, `--release`, deux passages) sur le carnet de 200 pages et 50 000 tracés.
Cibles : l'ADR 0007 fixe 16 ms pour la latence du trait à l'écran, pas pour l'enregistrement, qui se fait en
différé hors du fil de l'interface.

| Opération                                                     |    Froid (ms) | Chaud (ms) | Remarque                                                          |
| ------------------------------------------------------------- | ------------: | ---------: | ----------------------------------------------------------------- |
| Tracé enregistré, sans états Yjs (avant la première synchro)  |       39 à 80 |    23 à 26 | seule sa page est réécrite (#2)                                   |
| Amorce des états Yjs du carnet (une fois, au premier passage) | 3 740 à 4 330 |          — | 200 états de pages, 1 état du carnet ; lecture du carnet comprise |
| Tracé enregistré, avec états Yjs                              |       30 à 41 |    28 à 41 | seul l'état de sa page est relu et complété                       |

- Un enregistrement ne relit que l'état Yjs des pages touchées (nouvelles, tracés fournis ou champs changés). Le
  premier jet relisait les 200 états : 63 à 82 ms à froid.
- L'amorce n'a lieu qu'une fois par carnet, au premier passage de synchronisation après la mise à jour. Elle prenait
  6 à 13 s avant que les tracés ne soient insérés par blocs et que le carnet entier ne soit plus copié ni haché. Le
  reste se partage entre la lecture complète du carnet (environ 1,5 s), l'écriture des 200 états et leur validation.

### Retour de la corbeille d'un carnet tenu en Yjs (#644, 8 décembre 2026)

Un carnet qui revient de la corbeille rejoint ses états Yjs, qui ont pu avancer pendant qu'il y était (#644). Pour
savoir s'il est en retard, il faut le comparer à eux : c'est ce que le correctif ajoute à la restauration.

Conteneur Linux d'une session cloud (4 cœurs, machine partagée, bruyante), build `--release`, jeu de référence généré
une fois ; trois passages alternés de `--run`, `main` (commit `682fa1b`, avec les mêmes lignes de mesure) puis la
branche, chacun sur une copie neuve de la base. Les deux colonnes de chaque côté sont la première restauration puis
la deuxième. Seule la restauration est chronométrée, pas la mise à la corbeille.

| Restauration du carnet de 200 pages et 50 000 tracés (ms) | Avant, 1re    | Avant, 2e     | Après, 1re    | Après, 2e     |
| --------------------------------------------------------- | ------------- | ------------- | ------------- | ------------- |
| Sans états Yjs (carnet jamais synchronisé)                | 4 070 à 5 807 | 3 677 à 4 417 | 4 479 à 4 727 | 3 460 à 5 351 |
| Avec états Yjs, rien reçu entre-temps                     | 3 843 à 4 121 | 4 024 à 4 303 | 4 923 à 6 749 | 4 765 à 7 750 |
| Avec états Yjs, un tracé reçu d'un autre appareil         | 3 582 à 4 328 | 4 184 à 4 403 | 5 744 à 6 263 | 5 671 à 7 071 |

- **Sans états** : rien ne change, le rattrapage s'arrête à l'absence d'état (une requête).
- **Rien reçu** : environ une seconde de plus sur quatre. Chronométré à part : une lecture complète du carnet
  (300 à 360 ms), le décodage de ses 201 états (335 à 780 ms) et leur comparaison (environ 235 ms). Rien n'est
  réécrit. Sans repère de ce qui a été reçu pendant la corbeille, cette comparaison est le prix de la règle.
- **Un tracé reçu** : sur `main`, la restauration ne le rangeait pas (c'est le défaut) ; ici elle le range par le
  chemin d'une mise à jour reçue (`refresh_notebook`), qui réécrit le carnet depuis ses états : 0,8 à 1 s de plus.
  C'est le prix que paie déjà chaque journal reçu pour ce carnet quand il est ouvert.
- **Ce qui a été retiré** : `notebook_content_from_states` relisait toutes les pages rangées pour le seul cas où
  un état manque. Elles ne sont plus lues que dans ce cas : une lecture complète du carnet en moins au retour de la
  corbeille, et à chaque journal reçu pour un carnet.
- **Ce qui reste, déjà sur `main`** : après la restauration, `reindex_tasks` et `reindex_search` relisent chacun le
  carnet en entier, alors qu'un carnet n'a ni tâche ni texte indexé. Non touché ici.
- **Pour revenir au temps de `main` quand rien n'a été reçu**, il faudrait un repère : par exemple une empreinte
  des états gardée dans la corbeille au moment d'y mettre la page. C'est un champ de plus dans une donnée gardée
  en base ; ce lot ne change aucun format, la décision revient à l'auteur.

Les autres lignes du carnet ne bougent pas (mêmes trois passages) : lecture complète 785 à 911 / 522 à 562 ms avant,
757 à 984 / 472 à 565 ms après ; tracé enregistré avec états Yjs 27,6 à 34,3 / 24,8 à 29,5 ms avant, 24,2 à 37,3 /
20,8 à 31,1 ms après.

### Pages de carnet à taille propre : garde-fou (ADR 0022, lot 1, 8 décembre 2026)

Conteneur Linux d'une session cloud (4 cœurs Xeon à 2,3 GHz, machine partagée, donc bruyante : ce ne sont pas les
valeurs du Mac de l'auteur), build `--release`, jeu de référence généré une fois par `--generate` ; passages alternés
de `--run`, `main` (commit `84ef55a`) puis la branche du lot, sur la même base. Le jeu de référence n'a aucune page
à taille propre : c'est le cas courant, celui d'un carnet resté au schéma 2, pour lequel le lot ne doit rien coûter.

| Opération (froid / chaud, ms), quatre passages    | Avant                     | Après                     | Cible |
| ------------------------------------------------- | ------------------------- | ------------------------- | ----: |
| Ouverture de la base, arborescence et métadonnées | 15,9 à 19,9 / 12,4 à 14,9 | 15,8 à 19,4 / 12,0 à 17,2 |     — |
| Ouverture du carnet de 200 pages (page légère)    | 2,5 à 3,4 / 1,8 à 2,8     | 2,6 à 2,8 / 1,9 à 2,0     |   400 |
| Tracés de 3 pages affichées du carnet             | 6,4 à 9,3 / 4,0 à 5,3     | 6,8 à 8,2 / 4,2 à 4,9     |     — |
| Lecture complète du carnet (50 000 tracés)        | 777 à 978 / 507 à 523     | 833 à 857 / 463 à 529     |     — |
| Tracé enregistré dans le carnet, sans états Yjs   | 25,9 à 28,5 / 22,3 à 25,0 | 23,1 à 28,1 / 18,9 à 24,0 |     — |
| Amorce des états Yjs du carnet (une fois)         | 1 809 à 2 112             | 1 642 à 1 930             |     — |
| Tracé enregistré dans le carnet, avec états Yjs   | 26,4 à 29,2 / 22,6 à 26,6 | 23,4 à 36,9 / 22,1 à 33,3 |     — |

Synchronisation (`cargo run --release -p inkoi-sync --example perf`, même base, trois passages alternés) :

| Passage (ms)                                        | Avant           | Après           | Cible |
| --------------------------------------------------- | --------------- | --------------- | ----: |
| Premier passage, coffre neuf (5 500 pages envoyées) | 16 351 à 18 386 | 16 996 à 18 658 |     — |
| Passage sans changement                             | 36,6 à 38,2     | 32,3 à 38,5     |   300 |
| Passage sans changement, documents en Yjs           | 30,7 à 45,0     | 33,7 à 42,7     |   300 |
| Migration : amorce des 3 500 documents              | 1 214 à 1 585   | 1 207 à 1 467   |     — |
| Passage qui publie les 3 500 documents amorcés      | 2 765 à 5 088   | 3 122 à 4 768   |     — |

Les fourchettes se recouvrent partout. Ce que le lot ajoute sur ces chemins :

- **Tracé enregistré** : la recherche d'une page qui porte `size` dans le contenu écrit, tant que le carnet est au
  schéma 2 (une clé cherchée dans chaque page écrite, sans copie ; plus rien une fois au schéma 3, qui ne redescend
  pas), et un regard sur le contenu en base pour savoir si ses pages y sont restées (`settle_inline_notebook`). La
  validation de `size` ne lit la base que pour une taille refusée.
- **Synchronisation** : le format du journal se lit dans le type et le schéma de la page, déjà lus pour chaque
  différence à publier (ADR 0020 §7) ; un passage sans changement ne lit rien de plus.
- **Ouverture de la base** : les carnets gardés entiers par une version d'avant sont cherchés à chaque lancement
  (`notebooks_to_settle`). Une première version le faisait par une requête à part, donc par un second parcours de
  `pages`, qui n'a pas d'index par type : la ligne « Ouverture de la base » passait de 16,2 à 20,3 / 13,0 à 16,5 ms
  à 21,5 à 28,1 / 17,9 à 23,5 ms (quatre passages alternés), et la requête seule prenait 3,9 à 6,2 ms dans `sqlite3`
  (module Python), dont 2,9 à 3,7 ms pour le seul parcours. La recherche se fait maintenant dans le parcours qui
  trouvait déjà les carnets du schéma 1. `SqliteStore::open` chronométré seul sur une copie de la base de référence
  (41 ouvertures par passage, quatre passages alternés) :

  | Ouverture seule (ms)  | Avant       | Après       |
  | --------------------- | ----------- | ----------- |
  | La plus courte des 41 | 5,50 à 5,79 | 5,58 à 5,89 |
  | Médiane des 41        | 5,60 à 7,12 | 5,75 à 7,11 |

Ce que ces mesures ne couvrent pas :

- un carnet au schéma 3 : le jeu de référence n'en a pas (rien n'écrit encore `size`, lot 3) ;
- le rangement, une fois, d'un carnet gardé entier par une version d'avant (essai à blanc, sauvegarde de la base
  par `VACUUM INTO`, transaction) : il a le profil du rangement des lignes d'une base mesuré au lot M1.6, plus
  haut, et n'a pas été chronométré ;
- le Mac de l'auteur.

### Écriture pendant qu'un journal manque (#646, 9 décembre 2026)

Le report d'une écriture dans les états du carnet garde maintenant les pages qui attendent leur journal. Seules les
pages touchées sont lues : la page sans état demande une ligne de `doc_states` (une requête par page absente de
l'écriture, au plus), et l'ordre du carnet n'est décodé que si une page touchée n'a pas d'état. Le tracé enregistré
sur une page qui a le sien ne lit rien de plus.

Conteneur Linux d'une session cloud (4 cœurs, machine partagée, bruyante), build `--release`, jeu de référence généré
une fois ; trois passages alternés de `--run`, avant (`main`, commit `a969579`, #645) puis la branche, chacun sur une copie
neuve de la base.

| Carnet de 200 pages et 50 000 tracés (ms) | Avant, froid | Avant, chaud | Après, froid | Après, chaud |
| ----------------------------------------- | -----------: | -----------: | -----------: | -----------: |
| Tracé enregistré, avec états Yjs          |  23,5 à 33,4 |  20,0 à 30,0 |  27,5 à 30,4 |  24,9 à 27,8 |
| Tracé enregistré, sans états Yjs          |  23,5 à 30,9 |  18,2 à 26,7 |  22,4 à 25,1 |  17,6 à 19,4 |
| Ouverture du carnet (page légère)         |    2,5 à 2,9 |    1,7 à 2,1 |    2,3 à 2,6 |    1,6 à 1,7 |

Aucun écart au-delà du bruit de la machine. `pages_awaiting`, lu par l'éditeur de carnet à l'ouverture et à chaque
révision, lit l'état du carnet et une ligne par page de son ordre, jamais les tracés.

## PDF à annoter (#108)

Mesuré le 21 novembre 2026 sur le build de production (`vite preview`, Chromium sans écran), avec un PDF de 101 pages
(100 diapositives 960 × 540 et une page A4) :

- import : 0,8 s, **aucune tâche longue** sur le fil de l'interface (analyse et décodage dans le worker de pdf.js) ;
- défilement rapide de tout le carnet : deux tâches de 57 et 79 ms (seules les pages à l'écran sont dessinées, les
  autres libèrent leur image) ;
- export PDF annoté des 101 pages : 262 Ko, pages d'origine vectorielles.

### Liens d'un PDF (#562, 7 décembre 2026)

Carnet de démonstration dans lequel est importé un planificateur **fabriqué** (`plannerPdf(500, 200)` de
`src/features/ink/test-fixtures/pdfMaker.ts` : 500 pages A4, 200 liens internes par page, **100 000 liens**, aucun
fichier réel). Build de production (`vite preview`), Chromium sans écran à 1 280 × 800, 4 cœurs, sans
accélération graphique. Le conteneur `.page-scroll` défile par programme à chaque image (`requestAnimationFrame`),
600 images par passe ; on relève l'intervalle entre deux images et les tâches longues (`PerformanceObserver`,
`longtask`). Deux allures : **lecture** (40 px par image, les pages passent une à une) et **survol** (1 200 px par
image, presque une page par image, tout le carnet). Trois tours de trois passes par version, dans des ordres
différents (le dernier dans l'ordre inverse : la machine ralentit au fil des tours, quelle que soit la version).
Le script de mesure n'est pas dans le dépôt (Playwright n'en est pas une dépendance), comme pour les mesures
précédentes de l'interface.

| Allure  | Version            | Intervalle médian |  95 % | Images > 50 ms | Tâches longues / passe | Plus longue |
| ------- | ------------------ | ----------------: | ----: | -------------: | ---------------------: | ----------: |
| lecture | avant (`main`)     |           16,7 ms | 33 ms |          0,3 % |                    0,3 |       62 ms |
| lecture | après, stylo       |           16,7 ms | 33 ms |          0,2 % |                      0 |           — |
| lecture | après, outil Liens |           16,7 ms | 33 ms |          0,2 % |                    0,1 |       50 ms |
| survol  | avant (`main`)     |           49,9 ms | 67 ms |         24,4 % |                   13,7 |      208 ms |
| survol  | après, stylo       |           49,9 ms | 67 ms |         25,2 % |                   17,8 |      149 ms |
| survol  | après, outil Liens |           49,9 ms | 67 ms |         26,8 % |                   14,8 |      120 ms |

- **Aucun ralentissement mesurable** : les écarts entre versions restent dans ceux d'une passe à l'autre (images
  de plus de 50 ms en survol : 111 à 166 par passe avant, 116 à 188 après au stylo, 121 à 209 avec l'outil Liens).
  Le survol est lent avant comme après : c'est le dessin des fonds PDF par pdf.js, déjà mesuré plus haut (#108).
- Au stylo, aucun lien n'est lu : la couche des liens n'est pas montée.
- Avec l'outil Liens, les pages qui ne font que passer ne sont pas lues (lecture 120 ms après l'arrivée à l'écran) ;
  à l'arrêt, les 200 liens de chaque page visible sont là (400 à 600 boutons) sans tâche longue.
- Import du PDF de 100 000 liens : 4,7 à 6,2 s selon l'ordre de passage, avant comme après (code d'import inchangé).

### Largeur ajustée d'un carnet (#628, 7 décembre 2026)

La page d'un carnet suit maintenant la largeur de sa zone (`pageFit.ts`, `NotebookEditor.tsx`) : l'échelle change
donc à chaque largeur que prend la zone pendant qu'on redimensionne la fenêtre ou qu'un panneau s'ouvre. Pour que
l'encre n'en paie pas le prix, l'échelle d'affichage (`scale`) et celle des canevas (`resolution`) sont séparées :
la page suit la zone à chaque image, ses canevas sont étirés par leur style, puis redessinés une seule fois, 150 ms
après la dernière largeur. Au repos, les deux échelles sont égales : le chemin du tracé est le même qu'avant.

Moteur de démonstration (`npm run dev`), carnet « Croquis », Chromium sans écran à 1 280 × 800, sans accélération
graphique, les deux panneaux ouverts (zone de 623 px). Le script de mesure n'est pas dans le dépôt.

| Mesure                                                      | Avant (`main`)      | Après                |
| ----------------------------------------------------------- | ------------------- | -------------------- |
| Trait : temps du gestionnaire par point (4 800 points)      | médiane < 0,1 ms    | médiane < 0,1 ms     |
| … 95 % / maximum                                            | 0,1 ms / 2,8 à 3,3  | 0,1 ms / 1,8 à 2,3   |
| Canevas d'une page à 100 %                                  | 1 000 × 1 414 px    | 623 × 881 px         |
| Zone redimensionnée à chaque image (91 images, 43 largeurs) | la page ne suit pas | la page suit         |
| … intervalle entre deux images, médiane / 95 %              | 16,6 ms / 17 ms     | 16,7 ms / 26 à 36 ms |
| … canevas remis à zéro pendant le redimensionnement         | 0                   | 0                    |
| Fenêtre de 1 280 à 880 px en 41 pas, trois pages à l'écran  | la page ne suit pas | 0 pendant, 6 après   |

- **Le trait ne change pas** : même temps par point, sur un canevas plus petit (la page ne déborde plus de sa
  zone). La mesure porte sur le gestionnaire (événements de pointeur fabriqués), pas sur l'affichage à l'écran,
  que seul un appareil à stylet donne (`Mode développeur → Latence du trait`).
- **Un redimensionnement coûte un rendu React par largeur**, sans redessin : quelques images prennent deux
  intervalles (95 % à 26–36 ms) là où, avant, rien ne bougeait puisque la page gardait ses 1 000 px. Les six
  remises à zéro d'après sont le redessin unique des trois pages à l'écran (deux canevas par page).
- **Aucune boucle** : la barre verticale du défilement, qui prend sa place dans la zone, ne fait pas osciller la
  largeur (`nextZone` : une largeur regagnée est essayée une fois). 33 hauteurs de fenêtre autour du seuil où le
  carnet commence à dépasser, 30 images chacune : aucune largeur instable, aucune erreur de `ResizeObserver`.
  Le refus d'une largeur tombe dès que la hauteur visible, le nombre de pages ou le zoom change.
- **Ce que l'on regarde ne glisse pas** : le point au milieu de l'écran est retenu en unités de page, un axe
  après l'autre, et seul un vrai défilement le change. Le relire à chaque largeur perdait une fraction de pixel
  par pas, toujours dans le même sens : le défilement est tronqué au pixel, et Chromium le corrige encore quand
  la barre du carnet change de hauteur. Point au milieu de l'écran, page 7 d'un carnet de 12 pages, fenêtre de
  1 260 à 390 px puis retour :

  | Redimensionnement                  | Avant                  | Après                  |
  | ---------------------------------- | ---------------------- | ---------------------- |
  | pas de 20 px, 60 ms entre deux pas | 707 → 691 → 675 unités | 707 → 707 → 707 unités |
  | pas de 20 px sans attente          | 707 → 715 → 712 unités | 707 → 707 → 707 unités |
  | saut de 1 260 à 390 px et retour   | non mesuré             | 707 → 707 → 707 unités |

  Pendant le redimensionnement, le milieu reste entre 705,5 et 707,5 unités (un pixel à l'échelle de la page),
  sans s'accumuler. Le zoom à la molette reprend le même point d'un cran à l'autre tant que le pointeur et le
  défilement ne bougent pas : il perdait 1,7 unité en quatre crans dans la géométrie simulée des essais
  (`NotebookFit.test.tsx`).

### Pages de carnet dessinées à leur taille (ADR 0022, lot 2, 9 décembre 2026)

Chaque page d'un carnet est dessinée à sa taille (`pageSize.ts`), et sa place dans la colonne ne se trouve plus
par une multiplication : elle se lit dans une table des positions (`pageTable.ts`), construite en un passage et
interrogée par recherche dichotomique. Ce qui pouvait bouger : le défilement (pages à monter, page en cours), le
tracé (page sous le stylet) et la taille des canevas, qui suit maintenant la hauteur de la page.

Méthode : moteur de démonstration (`npm run dev`), Chromium 158 sans écran, rendu logiciel, fenêtre de
1 280 × 800, densité 1 sauf mention ; `main` (`3a5c657`) et la branche servis côte à côte dans le même conteneur,
passes alternées. Carnets fabriqués par le script de mesure (hors du dépôt) : 200 pages de 250 tracés (50 000
tracés), le même avec une page sur trois en paysage, 2 000 pages sans tracé. Un défilement est fait par
programme, 600 images par passe : « lecture » avance de 120 px par image, « survol » de 1 200 px. Une tâche
longue dépasse 50 ms.

**Table des positions, 2 000 pages dont un tiers en paysage** (branche seule : `main` n'a pas de table) :

| Mesure                                                            | Résultat                           |
| ----------------------------------------------------------------- | ---------------------------------- |
| Première construction                                             | 0,4 à 0,5 ms                       |
| Reconstruction (médiane / 95 % / maximum de 200)                  | 0,029 ms / 0,116 ms / 0,151 ms     |
| `nextPageTable`, pages inchangées                                 | 0,028 ms, la même table est rendue |
| `nextPageTable` après un tracé (un objet de page remplacé)        | 0,016 ms, la même table est rendue |
| 1 000 recherches de la page d'un point (`pageAt`), médiane / 95 % | 0,025 ms / 0,055 ms pour les 1 000 |
| 1 000 lectures du haut d'une page (`pageTop`)                     | 0,010 ms pour les 1 000            |

La table ne garde que des unités de page : ni le zoom ni la largeur de la zone ne la reconstruisent, et un tracé
posé rend le même objet (ce qui en dépend, l'écoute du défilement comprise, n'est pas refait :
`NotebookSizes.test.tsx`).

**Défilement, 200 pages de 250 tracés** (colonne de 184 571 px, 4 feuilles montées ; trois séries de trois
passes avant, autant après). La première passe de chaque série lit les tracés des pages pour la première fois
dans le moteur de démonstration (tâches de 400 à 800 ms, les mêmes avant et après) : elle est donnée à part.

| Mesure                                                  | Avant (`main`)           | Après                          |
| ------------------------------------------------------- | ------------------------ | ------------------------------ |
| Lecture, intervalle médian entre deux images            | 16,6 à 16,7 ms           | 16,6 à 16,7 ms                 |
| Lecture, passes 2 et 3 : tâches longues par passe       | 1, 0, 0, 0               | 1, 0, 0, 0, 0, 0               |
| Lecture, passes 2 et 3 : intervalle à 95 %              | 20,4 à 29,2 ms           | 20,9 à 27,1 ms                 |
| Lecture, passe 1 : tâches longues (la plus longue)      | 27, 26, 26 (609 à 749)   | 26, 28, 26 (713 à 819)         |
| Survol, passes 2 et 3 : intervalle médian               | 41,5 à 48,1 ms           | 42,6 à 48,6 ms                 |
| Survol, passes 2 et 3 : intervalle à 95 %               | 112,5 à 116,2 ms         | 111,9 à 118,5 ms               |
| Survol, passes 2 et 3 : images de plus de 50 ms         | 290 à 299                | 293 à 298                      |
| Survol, passes 2 et 3 : tâches longues (la plus longue) | 220 à 238 (201 à 373 ms) | 206 à 242 (299 à 401 ms)       |
| Survol, passe 1 : tâches longues (la plus longue)       | 249, 252 (840 à 921 ms)  | 250, 242, 253 (854 à 1 011 ms) |

Les plages se recouvrent : aucun ralentissement mesurable. Le survol à 1 200 px par image monte et démonte des
pages de 250 tracés à chaque image ; ses tâches longues sont le dessin de ces pages, avant comme après.

**Même carnet avec une page sur trois en paysage** (branche seule, colonne de 154 543 px) : en lecture, 31
tâches longues à la première passe (la plus longue 625 ms) et aucune aux deux suivantes (95 % à 29,6–33,5 ms) ;
en survol, 295 à 298 tâches longues par passe (médiane 42,9 à 60,4 ms, 95 % à 118 ms). Il y en a plus que sur le
carnet tout en A4 parce que plus de pages traversent l'écran pour 1 200 px quand un tiers d'entre elles sont
moitié moins hautes.

**2 000 pages sans tracé** (un tiers en paysage sur la branche) :

| Mesure                                   | Avant (`main`)           | Après                  |
| ---------------------------------------- | ------------------------ | ---------------------- |
| Ouverture jusqu'à la première feuille    | 501,9 ms                 | 509,9 ms               |
| Lecture : tâches longues                 | 0                        | 0                      |
| Lecture : intervalle à 95 %              | 19,9 à 25,3 ms           | 20,2 à 25,8 ms         |
| Survol : intervalle médian / 95 %        | 21,1–25,9 / 37,1–48,8 ms | 19,1–25 / 38,1–49,2 ms |
| Survol : tâches longues (la plus longue) | 3 à 9 (61 à 74 ms)       | 4 à 12 (60 à 72 ms)    |

**Tracé**, sur le carnet de 50 000 tracés. Deux séries : pendant la première (celle des défilements ci-dessus),
`main` était servi depuis un arbre de travail à part dont Vite ne servait pas les polices (texte en police de
repli) ; la seconde a été refaite avec les polices des deux côtés, en alternant `main` et la branche.

| Mesure                                                              | Avant (`main`)   | Après            |
| ------------------------------------------------------------------- | ---------------- | ---------------- |
| Outil du mode développeur, 240 points : médiane, série 1 (3 tracés) | 11,2 à 11,6 ms   | 11,2 à 11,5 ms   |
| … 95 %, série 1                                                     | 14,3 à 17,4 ms   | 13,9 à 15,1 ms   |
| … médiane, série 2 (18 tracés avant, 15 après)                      | 11,8 à 13,2 ms   | 12,4 à 13,4 ms   |
| … 95 %, série 2                                                     | 13,4 à 17,9 ms   | 14,4 à 20,6 ms   |
| … maximum, les deux séries                                          | 962 à 1 567 ms   | 981 à 1 461 ms   |
| Gestionnaire par point (4 800 points, moyenne par tracé) : médiane  | 0,040 à 0,070 ms | 0,042 à 0,067 ms |
| … 95 %                                                              | 0,065 à 0,092 ms | 0,061 à 0,138 ms |

Les plages se recouvrent ; l'écart entre deux séries du même code (1 ms) dépasse celui entre avant et après
(médiane des médianes de la série 2 : 12,35 ms avant, 12,6 ms après). Dans la série 2, le 95 % dépasse 16 ms
pour 10 tracés sur 15 après et 7 sur 18 avant ; dans la série 1, c'était l'inverse (aucun après, un avant) : ces
mesures ne départagent pas les deux codes. Le chemin du tracé ne change que par la hauteur effacée sur le
canevas en cours. Le maximum de l'outil (une seconde et plus) est l'enregistrement de
fin de tracé dans le moteur de démonstration, qui réécrit un carnet de 50 000 tracés : il est le même avant et
après et ne dit rien de l'application. L'outil mesure ici des tracés à la souris dans un navigateur sans écran,
pas un stylet : comme pour #628, la latence à l'écran ne se lit que sur un appareil à stylet. Un défilement de
contrôle refait sur `main` avec ses polices donne les mêmes plages que plus haut (passes 2 et 3 : 0 et 2 tâches
longues en lecture, 228 et 241 en survol).

**Plus grand canevas.** La borne haute de 2 828 unités (ADR 0022 § 1) double la hauteur du plus grand canevas.
Sa taille en pixels vaut `largeur de la zone × zoom × densité` sur `× hauteur / 1000` de plus. Dans la
disposition ordinaire, la zone du carnet est plafonnée à 1 000 px (échelle 1) : le plus grand canevas est celui
du zoom à 300 %. En pleine largeur, l'échelle monte à 1,4 (`MAX_FIT`), soit 4,2 avec le zoom.

| Zoom 300 %                     | Densité 1                 | Densité 2                  | Densité 3                   |
| ------------------------------ | ------------------------- | -------------------------- | --------------------------- |
| A4, zone de 1 000 px (calcul)  | 3 000 × 4 242 (12,7 Mpx)  | 6 000 × 8 484 (50,9 Mpx)   | 9 000 × 12 726 (114,5 Mpx)  |
| 2 828 unités, zone de 1 000 px | 3 000 × 8 484 (25,5 Mpx)  | 6 000 × 16 968 (101,8 Mpx) | 9 000 × 25 452 (229,1 Mpx)  |
| A4, échelle 1,4 (calcul)       | 4 200 × 5 939 (24,9 Mpx)  | 8 400 × 11 878 (99,8 Mpx)  | 12 600 × 17 816 (224,5 Mpx) |
| 2 828 unités, échelle 1,4      | 4 200 × 11 878 (49,9 Mpx) | 8 400 × 23 755 (199,5 Mpx) | 12 600 × 35 633 (449 Mpx)   |

Ce qui a été mesuré dans Chromium 158 (conteneur Linux, rendu logiciel) :

- **Limites du moteur** : un canevas de 16 384 × 16 384 se dessine, 16 385 × 16 385 non (surface limitée à
  268 435 456 px) ; 4 096 × 65 535 oui, 4 096 × 65 536 non (côté limité à 65 535 px). 8 400 × 23 755 et
  12 600 × 17 816 se dessinent ; **12 600 × 35 633 ne se dessine pas** (449 Mpx, au-dessus de la surface
  permise) : une page de 2 828 unités, en pleine largeur à l'échelle 1,4, au zoom de 300 % et à la densité 3,
  dépasse ce que Chromium alloue.
- **Disposition ordinaire, zoom à 300 %** (zone de 1 000 px, deux feuilles montées, deux canevas d'encre par
  feuille). A4 sur `main` : 3 000 × 4 242, 6 000 × 8 484 et 9 000 × 12 726 aux densités 1, 2 et 3. Page de
  2 828 unités sur la branche : 3 000 × 8 484 (97 Mo par canevas), 6 000 × 16 968 (388 Mo) et 9 000 × 25 452
  (874 Mo), dessinés jusqu'en bas, sans erreur.
- **Pleine largeur** (fenêtre de 1 920 px, zone de 1 274 px, échelle 1,274), zoom à 300 %. Page de 2 828
  unités : 3 822 × 10 809 (158 Mo) à la densité 1, 7 644 × 21 617 (630 Mo) à la densité 2, **onglet fermé faute
  de mémoire à la densité 3**. A4 sur la branche : 3 822 × 5 404 et 7 644 × 10 809, **même fermeture à la
  densité 3** ; **A4 sur `main` : même fermeture à la densité 3**. La limite atteinte là est celle de la mémoire
  du conteneur, et elle l'était déjà avant le lot pour un A4.

Ce que ces mesures ne disent pas : la limite d'un canevas dans WebKit (iPad, macOS) et WebKitGTK, plus basse
que celle de Chromium sur les appareils à peu de mémoire, n'a pas été mesurée (aucun de ces moteurs dans le
conteneur) ; la mémoire d'un vrai appareil à la densité 3 non plus. La résolution des canevas n'est pas
plafonnée par ce lot (ADR 0022, « Ce qui n'a pas été vérifié »).

### Exports d'un carnet à la taille de chaque page (ADR 0022, lot 3, 10 décembre 2026)

Chaque page d'un carnet sort à sa taille dans les exports. Pour le PDF, pdfmake ne donne qu'une taille de feuille
à tout le document : il dessine chaque page en haut à gauche d'une feuille qui les contient toutes, puis pdf-lib
ramène chaque feuille à sa page (`export/pdfSheets.ts` : translation du dessin à l'origine, boîte
`[0 0 largeur hauteur]`). C'est l'assemblage que l'ADR 0022 demandait
de mesurer (« Ce qui n'a pas été vérifié »). Un carnet sans page à taille propre n'y passe pas.

Méthode : moteur de démonstration (`npm run dev`), Chromium 153 sans écran (`chrome-headless-shell`, Playwright),
Mac à puce Apple M4 Pro (14 cœurs, 48 Go), macOS 27.3. Export par `exportPage(page, 'pdf')`, le chemin du menu.
Carnet de référence de l'ADR 0007 fabriqué dans la page comme `perf --generate` le fait : 200 pages de 250 tracés
de 20 points (50 000 tracés). Quatre cas : pages A4 sans taille ; pages en paysage (`size` d'un A4 en paysage) ;
les deux avec un fond PDF par page (un PDF de 200 pages fabriqué par pdf-lib, en pièce jointe). `main` (`00baba3`)
puis la branche, trois passes chacun. Mémoire : somme de la mémoire résidente des processus du navigateur,
relevée toutes les 50 ms ; elle ne redescend pas d'une passe à l'autre, seul le maximum est comparable.

| Cas (200 pages)               | Durée avant (`main`) | Durée après   | Poids avant  | Poids après  | Mémoire max. avant / après |
| ----------------------------- | -------------------- | ------------- | ------------ | ------------ | -------------------------- |
| A4 sans taille, sans fond PDF | 17,3 à 17,8 s        | 17,2 à 17,5 s | 70 610 234 o | 70 610 234 o | 2,2 à 2,7 / 2,1 à 2,7 Go   |
| Paysage, sans fond PDF        | 17,2 à 17,3 s        | 17,4 à 18,1 s | 70 111 048 o | 70 112 071 o | 2,2 à 2,6 / 2,5 à 2,8 Go   |
| A4 sans taille, fond PDF      | 33,1 à 33,8 s        | 33,1 à 33,9 s | 138,1 Mo     | 138,1 Mo     | 2,5 à 2,7 / 2,6 à 2,7 Go   |
| Paysage, fond PDF             | 33,1 à 33,8 s        | 33,0 à 33,6 s | 137,3 Mo     | 137,3 Mo     | 2,7 à 2,8 / 2,6 à 2,8 Go   |

- **Avant**, les pages en paysage sortaient sur des feuilles A4 en portrait (595,28 × 841,89 points), la page en
  haut, du blanc dessous ; **après**, sur des feuilles de 841,89 × 595,28 points. Le poids est celui du dessin,
  1 ko de plus que le PDF de pdfmake (une translation autour du flux de chaque page).
- **L'étape pdf-lib seule**, mesurée à part sur le PDF de pdfmake du carnet en paysage (70,1 Mo), sept fois :
  296, 251, 260, 252, 255, 257 et 236 ms, soit 1,5 % environ de l'export, que pdfmake occupe (16,6 à 18,1 s).
  Elle ne redessine rien : une translation posée autour du flux de chaque feuille descend le dessin à l'origine,
  la boîte devient `[0 0 largeur hauteur]`, et pdf-lib réécrit le fichier. Une première version, qui laissait la
  boîte en place (`[0 246.61 841.89 841.89]`) sans translation, faisait 125 à 173 ms ; PDFKit, pdf.js et pdf-lib
  la lisaient juste, mais `sips`, l'outil de conversion de macOS, rendait la page blanche.
- **Carnet sans page à taille propre** : même PDF qu'avant, au même nombre d'octets ; pdf-lib n'est pas chargé.
- **Carnet annoté** : pdf-lib l'assemblait déjà ; chaque page y est créée à sa taille au lieu d'un A4, pour le même
  coût.
- Les écarts entre passes du même code (0,5 s) dépassent les écarts entre avant et après : ces mesures ne
  départagent pas les deux codes, hors l'étape pdf-lib mesurée seule.

Ligne « Paysage, sans fond PDF » après : mesurée avec la boîte à l'origine (trois passes) ; les autres lignes
« après » sont celles de la première version, que la translation ne touche pas (carnet sans taille propre, carnet
annoté).

**Impression de feuilles d'orientations différentes** (« Ce qui n'a pas été vérifié » de l'ADR). Un carnet de
quatre pages (A4, A4 en paysage, page de 2 000 unités, diapositive 16:9) imprimé par :

| Moteur                                                        | Feuilles imprimées                                      | Page en paysage                                   |
| ------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------- |
| Chromium 153 (`page.pdf`, format de feuille pris dans le CSS) | portrait, paysage, portrait, paysage                    | pleine feuille en paysage                         |
| WebKit de macOS 27.3 (`WKWebView.printOperation` vers un PDF) | toutes en portrait, et une blanche après chaque page A4 | ajustée dans la largeur de la feuille en portrait |
| WebKit de Playwright (Safari 27.2), mise en page d'impression | non imprimable sans écran : `CSS.supports` seulement    | `page` compris par `CSS.supports`, pas appliqué   |

- WebKit répond oui à `CSS.supports('page', 'landscape')` sans appliquer l'orientation. Avec la seule règle
  `@supports`, la page en paysage (297 mm) débordait d'une feuille de 210 mm, et WebKit réduisait **tout** le
  document à 70,7 %, pages A4 comprises. D'où `max-width: 100%` : la page reste dans la largeur de la feuille et
  s'y ajuste (la solution de repli de l'ADR), les pages A4 la remplissent.
- La feuille blanche après chaque page A4 dans le WebKit de macOS se voit aussi sur `main` (6 feuilles pour les
  3 pages du carnet d'exemple) : elle n'est pas du lot ; à regarder dans l'application, l'essai passant par
  une impression programmée plutôt que par `window.print()`.
  **Corrigé par #675** : « Une feuille par page sur macOS », plus bas.
- Non essayés : WebKitGTK, WebView2, une vraie imprimante.

### Dupliquer une page de carnet (#666, 16 décembre 2026)

La copie est faite par l'interface et écrite par l'enregistrement ordinaire (docs/ARCHITECTURE.md, « Dupliquer une
page ») : pour le cœur, c'est un enregistrement du carnet avec une page de plus, envoyée avec ses tracés.

**Cœur** (`perf --run`, conteneur Linux à 4 cœurs, Intel Xeon 2,1 GHz, `--release`, base de référence régénérée
avant chaque passage, trois passages). La copie est faite comme l'interface l'envoie : pages sans leurs tracés,
sauf la copie ; elle est retirée après chaque mesure, hors mesure, pour laisser le carnet à 200 pages.

| Carnet de 200 pages et 50 000 tracés (ms)                     | Froid                     | Chaud                     |
| ------------------------------------------------------------- | ------------------------- | ------------------------- |
| Tracés d'une page jamais affichée, lus avant sa copie (250)   | 2,9                       | 1,5 à 1,6                 |
| Page vide dupliquée (« Dupliquer vierge »), sans états Yjs    | 17,8 à 18,3               | 17,6 à 18,6               |
| Page de 250 tracés dupliquée, sans états Yjs                  | 23,2 à 23,7               | 22,2 à 25,2               |
| Page vide dupliquée, avec états Yjs (carnet synchronisé)      | 21,0 à 25,9               | 18,5 à 27,8               |
| Page de 250 tracés dupliquée, avec états Yjs                  | 29,1 à 32,3               | 26,7 à 29,5               |
| Pour comparaison : un tracé enregistré, sans / avec états Yjs | 28,5 à 32,0 / 31,5 à 37,4 | 23,5 à 24,1 / 27,8 à 43,3 |

Dupliquer coûte au cœur ce que coûte un tracé posé : une ligne de plus dans `notebook_pages`, les rangs des pages
suivantes réécrits, et, pour un carnet synchronisé, l'ordre du carnet et l'état neuf de la copie. Les 200 autres
pages ne sont ni relues ni réécrites.

**Interface** (moteur de démonstration, Chromium 158 sans écran, fenêtre de 1 280 × 800, densité 1, sept fois
chaque geste). Carnet fabriqué dans la page : 200 pages de 250 tracés, la page 11 vide, la page 31 de 5 000
tracés (vingt fois la moyenne de l'ADR 0007). Durée : du clic sur l'entrée du menu à l'image qui suit l'arrivée du
focus sur la copie affichée, miniature comprise. Les pages voisines sont lues avant la mesure : la lecture des
tracés du moteur de démonstration recopie le carnet entier sur le fil de l'interface (860 à 920 ms pour 250 tracés,
contre 1,5 ms au cœur), et masquerait le reste. « Insérer une page après » sert de référence : même ajout d'une
page, sans copie. « Avant `ThumbInk` » : la branche sans la mémoïsation de l'encre des miniatures, dont la bande
est celle de `main`.

| Geste (ms), bande des miniatures ouverte      | Avant `ThumbInk` | Après                | Annuler (après) |
| --------------------------------------------- | ---------------- | -------------------- | --------------- |
| Insérer une page après une page vide          | 854 à 1 069      | 197 à 229            | —               |
| Insérer une page après une page de 250 tracés | 1 427 à 1 656    | 191 à 219            | —               |
| Dupliquer la page, page vide                  | 1 313 à 1 392    | 274 à 296            | 162 à 169       |
| Dupliquer la page, 250 tracés                 | 4 147 à 4 657    | 318 à 379            | 157 à 170       |
| Dupliquer vierge, page de 250 tracés          | 1 988 à 2 268    | 259 à 301            | 156 à 175       |
| Dupliquer la page, 5 000 tracés               | 5 878 à 6 033    | 897 à 3 187          | 216 à 253       |
| `duplicatePage` seule, 250 / 5 000 tracés     | —                | 0,3 / 7,6 (médianes) | —               |

- **Ce qui coûtait** : chaque miniature est rendue de nouveau quand une page arrive (son rang, le total qu'elle
  annonce), et avec elle le contour de ses 600 premiers tracés. Les 28 miniatures déjà lues étaient retracées à
  chaque geste, insérer et supprimer compris. Leur encre est maintenant un composant à part, mémoïsé sur ses
  tracés et sa taille (`ThumbInk`, `PageStrip.tsx`) : seule la copie est tracée (`PageStrip.test.tsx` compte les
  contours calculés). Le gain vaut pour tout geste qui ajoute, retire ou déplace une page.
- **Page de 5 000 tracés** : la première copie prend 0,9 s (dessin de la copie et de sa miniature) ; les suivantes
  jusqu'à 3,2 s, quand l'enregistrement différé du moteur de démonstration (800 ms, une tâche de 1,8 à 2,2 s qui
  recopie le carnet entier) tombe avant l'arrivée du focus. Le cœur, lui, enregistre la même copie en 23 à 30 ms,
  hors du fil de l'interface. Non mesuré dans l'application : le temps de la WebView pour dessiner la copie.
- **Tâches longues** pendant un geste, après : 113 à 202 ms pour le rendu de la bande et de la page, puis deux de
  50 à 90 ms. Avant : jusqu'à 2,9 s.
- Non mesuré : la bande des miniatures fermée (rien n'y est retracé), un vrai stylet, une vraie WebView.

### Fond PDF à l'impression (#669, 16 décembre 2026)

Un carnet à fond PDF s'imprimait sur une feuille blanche : `printableHtml` ne lisait que les images posées sur les
pages. Il imprime maintenant chaque page PDF sous l'encre, rendue en image pour la feuille
(`export/printPdfPages.ts`).

**Deux voies, une retenue.** Imprimer le PDF annoté lui-même (celui de l'export, fond vectoriel) demanderait de le
charger dans un iframe puis d'appeler `print()` sur ce cadre : WKWebView (macOS) l'affiche par PDFKit, hors de
portée de `contentWindow.print()` ; WebView2 l'ouvre dans la visionneuse d'Edge, dont l'impression depuis un cadre
n'est pas documentée ; WebKitGTK n'a pas de visionneuse intégrée sûre selon les versions ; et Chromium sans écran, le
seul moteur essayable ici, n'affiche pas de PDF du tout. Rien de cela n'était vérifiable dans les trois WebView.
Les images passent partout où le HTML s'imprime déjà (décorations, encre, papier, #664), et le reste du carnet ne
change pas de chemin. Voie retenue : **les images**, à une définition choisie pour la feuille.

**Méthode.** `scripts/impression-carnet.mjs` (PDF fabriqués par pdf-lib, aucun fichier du commerce) contre
`npm run dev` (moteur de démonstration), Chromium 158 sans écran (Playwright), conteneur Linux à 4 cœurs (Intel Xeon
2,3 GHz). L'impression est le HTML de `printableHtml`, imprimé par `page.pdf` de Chromium (format de feuille pris
dans le CSS) ; l'export est `exportPage(page, 'pdf')`.

**Lisibilité du petit texte.** Une page A4 de lignes de 4 à 8 points (mots et heures tirés au hasard), rendue comme
pour l'impression, agrandie à 600 ppp (comme le pilote d'une imprimante), lue par `tesseract` 5.3 ; référence : le
PDF vectoriel rendu à 600 ppp. « Écart » : différence moyenne de gris avec la référence sur les pixels d'encre (0 à
255).

| Rendu de la page A4   | JPEG   | Écart | 4 pt   | 5 pt   | 6 pt  | 7 pt  | 8 pt  |
| --------------------- | ------ | ----- | ------ | ------ | ----- | ----- | ----- |
| Vectoriel (référence) | —      | 0     | 100 %  | 100 %  | 100 % | 100 % | 100 % |
| 150 ppp, JPEG 0,85    | 159 Ko | 72,8  | 98,6 % | 99,8 % | 100 % | 100 % | 100 % |
| 150 ppp, JPEG 0,9     | 181 Ko | 72,9  | 99,5 % | 99,6 % | 100 % | 100 % | 100 % |
| 200 ppp, JPEG 0,9     | 281 Ko | 58,3  | 99,8 % | 100 %  | 100 % | 100 % | 100 % |
| 300 ppp, JPEG 0,85    | 447 Ko | 50,3  | 100 %  | 100 %  | 100 % | 100 % | 100 % |
| **300 ppp, JPEG 0,9** | 505 Ko | 50,2  | 100 %  | 100 %  | 100 % | 100 % | 100 % |

- Le texte de 6 à 8 points se lit sans faute dès 150 ppp (1 240 pixels de large, la définition de l'export SVG) ;
  les fautes commencent à 4 et 5 points. Mais à l'œil, le 6 points à 150 ppp est flou et entouré des halos du JPEG ;
  à 300 ppp, il est proche du vectoriel. **Retenu : 300 ppp, JPEG 0,9** (`PRINT_DPI`, `PRINT_JPEG_QUALITY`), pour
  l'impression seulement : l'export SVG garde ses 1 240 pixels.
- La définition est celle de la **place de la page sur sa feuille** : 2 480 pixels pour une page A4, 3 508 pour une
  page en paysage (feuille en paysage), 1 754 pour une page de 2 000 unités (ajustée en hauteur). Surface bornée à
  16,7 millions de pixels (`MAX_PRINT_PIXELS`, la limite des canevas de WebKit sur iPad).

**Superposition de l'impression et de l'export.** Carnet de sept pages : A4, A4 en paysage, A5, page de PDF tournée
(`Rotate 90`), page rognée (`CropBox` de 420 × 560 points, avec des repères hors de la zone affichée), PDF en paysage
sur une page A4, page sans PDF ; encre orange, image cyan et autocollant sur la première. Les deux PDF sont rendus
par pdf.js à deux pixels par unité de page ; les repères de couleur des quatre coins, l'encre et l'image sont
retrouvés dans les deux, et leur écart mesuré en millimètres de la page.

| Page                       | Écart max. des repères | Écart de gris moyen (0 à 255) |
| -------------------------- | ---------------------- | ----------------------------- |
| A4 (encre, image, sticker) | 0,07 mm                | 0,27                          |
| A4 en paysage              | 0,15 mm                | 0,45                          |
| A5                         | 0,04 mm                | 0,41                          |
| Page tournée (`Rotate`)    | 0,15 mm                | 0,36                          |
| Page rognée (`CropBox`)    | 0,11 mm                | 0,45                          |
| PDF en paysage sur un A4   | 0,10 mm                | 0,22                          |
| Page sans PDF              | 0 mm                   | 0                             |

- Les repères hors de la zone rognée ne paraissent ni dans l'un ni dans l'autre ; la page tournée sort dans le sens
  de l'écran. Feuilles imprimées : A4 en portrait, en paysage pour les pages plus larges que hautes, la page A5
  ajustée à son A4.
- L'écart (0,15 mm au plus, un demi-pixel du JPEG à 300 ppp) vient de l'arrondi du cadre (`pdfFrame`, au dixième
  d'unité) et de l'échantillonnage de l'image ; l'export pose la page vectorielle.
- PDF absent : les autres pages s'impriment, les deux pages qui le portaient sortent blanches à leur place, et
  `missingPdfPages` vaut 2 (dit à l'utilisateur, `reportMissing`).

**Durée et mémoire** (`printPage`, fenêtre d'impression remplacée par un relevé ; planificateur fabriqué de 100 ou
200 pages A4, une page par page du carnet, 20 tracés de 20 points par page). « Rendu » : pages PDF rendues ;
« fenêtre » : moment où `print()` serait appelé, images décodées. Mémoire : somme de la mémoire résidente des
processus du navigateur, relevée toutes les 50 ms ; elle ne redescend pas d'une passe à l'autre (les images d'une
passe sont gardées 60 s, jusqu'au retrait de l'iframe), seul l'écart au départ de chaque passe se compare.

| Carnet                        | Rendu des pages | Chargement de l'iframe | Fenêtre d'impression | Mémoire (max. − départ) |
| ----------------------------- | --------------- | ---------------------- | -------------------- | ----------------------- |
| 100 pages, sans fond (témoin) | —               | 0,2 s                  | 0,2 s                | +38 Mo                  |
| 100 pages à fond PDF          | 7,2 à 8,7 s     | 7,5 à 9,0 s            | 10,2 à 11,6 s        | +100 à +340 Mo          |
| 200 pages, sans fond (témoin) | —               | 0,5 s                  | 0,5 s                | +86 Mo                  |
| 200 pages à fond PDF          | 15,1 à 17,9 s   | 15,7 à 18,6 s          | 20,8 à 24,0 s        | +205 à +266 Mo          |

- **Une page à la fois** : rendue par pdf.js dans un canevas, encodée en JPEG dans un `Blob` (`toBlob`, jamais en
  base64), le canevas vidé et la page libérée (`page.cleanup()`) avant la suivante. La mémoire ne suit pas le
  nombre de pages : 200 pages coûtent moins que deux fois 100.
- **Poids** : 30,4 Mo d'images pour 100 pages de planificateur, 60,8 Mo pour 200 (300 Ko par page). Le HTML imprimé
  ne porte que leurs adresses `blob:` (+35 Ko pour 100 pages) ; en base64, il aurait pris 81 Mo de texte de plus pour
  200 pages. Les adresses sont révoquées au retrait de l'iframe, 60 s après `print()`.
- **Décodage avant la fenêtre** : 2,6 s pour 100 pages, 5 à 5,5 s pour 200, quatre images à la fois (une page
  décodée occupe 35 Mo). Décodées une à une, 200 pages prenaient 7 s.
- **L'attente se voit** : le bouton « Imprimer… » de la fenêtre d'export devient « Préparation de l'impression…
  12/200 » avec l'icône d'attente (immobile si « réduire les animations » est actif), le focus restant sur le
  bouton, qui garde ce texte pour nom. Une zone `role="status"` hors du bouton, masquée à l'œil, l'annonce aux
  lecteurs d'écran : au début, puis à chaque quart, jamais à chaque page. Depuis le menu de la page, un message le
  dit. Un carnet sans fond PDF ne rend rien : même HTML qu'avant, au caractère près (`printPdf.test.ts`, relevé de
  `main`).
- **Fermer la fenêtre annule** (Échap, croix ou clic à côté) : le rendu s'arrête après la page en cours, les images
  déjà rendues sont libérées aussitôt, l'iframe n'est pas posée (ou retirée sans attendre), rien ne s'imprime et
  rien n'est annoncé. Le signal est vérifié entre deux pages, avant l'iframe, pendant le décodage (aucun nouveau
  décodage ne commence) et juste avant `print()`.
- **Rendu « pour l'impression »** (`intent: 'print'` de pdf.js). Comparé au rendu d'écran sur une page fabriquée
  (texte de 6 à 10 points, champ de texte rempli, case à cocher, liste, lien, trois tampons) : texte, champs et lien
  identiques au pixel près ; seuls changent les tampons qui le demandent, celui marqué « écran seulement » ne sort
  plus et celui marqué « papier seulement » sort, comme depuis une visionneuse de PDF. Retenu : l'image est la même
  ou plus fidèle au papier, et pdf.js n'y cadence plus le rendu par `requestAnimationFrame` (pdf.js 6.5 ne s'en
  sert que pour l'écran), suspendu dans une fenêtre cachée : changer de fenêtre pendant la préparation ne devrait
  plus la mettre en pause (non vérifié dans une fenêtre cachée). Banc repassé avec ce rendu : superposition et lisibilité identiques au centième près, même poids
  d'images, et 100 pages un peu plus rapides (rendu 6,6 à 6,8 s, fenêtre d'impression 9,1 à 9,3 s, deux passes).
- **Non mesurés** : l'application de bureau elle-même, WebView2, WebKitGTK, une vraie imprimante, et le temps que
  met le moteur d'impression à mettre les feuilles en page après `print()`. La reprise d'une préparation dans une
  fenêtre WKWebView cachée, avec le rendu « pour l'impression », n'a pas été refaite sur macOS.

**Relecture sur macOS** (un planificateur réel de 100 pages A4, importé par le champ d'import de l'application et
annoté d'un trait ; le fichier reste sur le poste de l'auteur ; relevé sur `6419663`, avant le rendu « pour
l'impression ») :

| Moteur                | `printableHtml` | Images `blob:` | Poids des images | Fond manquant |
| --------------------- | --------------- | -------------- | ---------------- | ------------- |
| Chromium (Playwright) | 3,7 à 4,4 s     | 100            | 27,2 Mo          | aucun         |
| WebKit (Playwright)   | 5,5 s           | 100            | 45,3 Mo          | aucun         |
| WKWebView (macOS)     | 4,1 à 4,5 s     | 100            | 45,3 Mo          | aucun         |

- HTML imprimé de 62 Ko. La CSP de l'application (`img-src … blob:`) laisse passer les images.
- Imprimé vers un PDF par `WKWebView.printOperation` (4,9 s) : les 100 fonds sont là, l'encre par-dessus. Sur la page
  comparée au PDF d'origine, décalage de 0 à 0,18 mm, écart de gris moyen de 1,7 sur 255 (1,6 par Chromium).
- Dans une fenêtre WKWebView jamais affichée, la préparation n'avait pas abouti en cinq minutes ; tenue pour visible,
  la même fenêtre finissait en 4 s : d'où le rendu « pour l'impression », sans `requestAnimationFrame`.

### Une feuille par page sur macOS (#675, 16 décembre 2026)

Le WebKit de macOS sortait une feuille blanche après chaque page en portrait d'un carnet : à 297 mm, la page dépasse
la feuille d'un arrondi, et le saut de page laisse blanche celle qui suit. Feuilles imprimées (blanches entre
parenthèses), `WKWebView.printOperation` vers un PDF sous macOS 27.4, pages fabriquées ; « mêlé » : deux pages A4, deux
en paysage, une page haute. Chromium : `page.pdf`, format de feuille pris dans le CSS.

| Hauteur imprimée d'une page en portrait     | Mac, 3 pages | Mac, 100 pages | Mac, mêlé (5) | Chromium, mêlé (5) |
| ------------------------------------------- | ------------ | -------------- | ------------- | ------------------ |
| `297mm` (avant)                             | 6 (3)        | 200 (100)      | 8 (3)         | 5                  |
| `297mm` et une marge basse de −0,5 ou −1 mm | 6 (3)        | 200 (100)      | 8 (3)         | 5                  |
| `100vh`, page en paysage comprise           | 3            | 100            | 5             | **7**              |
| **`296.5mm`, page en paysage inchangée**    | 3            | 100            | 5             | 5                  |

`296.9mm` ne suffit pas (6 feuilles pour 3 pages). La page en paysage n'a pas le défaut : sur macOS, elle s'ajuste à la
largeur d'une feuille en portrait, et reste loin du bas.

Avec le code corrigé (`printableHtml`) : un planificateur réel de 100 pages à fond PDF donne 100 feuilles et aucune
blanche, sur macOS comme dans Chromium, et un carnet de huit pages (A4, paysage, A5, haute, carrée) huit feuilles.
La page perd 0,2 % de sa taille : comparée au PDF d'origine, elle est décalée de 0,5 mm au plus, en bas de feuille.

Non vérifié : l'application elle-même (`window.print()` et l'aperçu du système), une vraie imprimante, WebKitGTK et
WebView2.

### Écriture de la taille des pages (ADR 0022, lot 4, 17 décembre 2026)

L'import d'un PDF pose la taille de chaque page, et une page vierge prend celle de la page qu'elle suit. Le
calcul est fait une fois par page à l'import (`sizeForPdf` : quelques opérations sur deux nombres) et une fois
par page ajoutée (`sizeToCopy`) ; rien n'est ajouté à l'ouverture, au défilement ni au tracé. Ce qui change à
l'écran est la conséquence du lot, pas son coût : un planificateur en paysage a des pages moitié moins hautes,
donc une colonne moitié moins haute et plus de pages à l'écran.

Méthode : moteur de démonstration (`npm run dev`), Chromium 158 sans écran (Playwright), rendu logiciel, fenêtre
de 1 280 × 800, densité 1 ; conteneur Linux à 4 cœurs (Intel Xeon 2,3 GHz, 15 Go). `main` (`9011f20`,
0.2.0-beta.15) et la branche servis côte à côte, `main` depuis un arbre de travail à part avec sa propre copie
des dépendances (polices servies des deux côtés) ; trois séries alternées. PDF fabriqué par le script de mesure
(hors du dépôt) : 200 pages en A4 paysage (841,89 × 595,28 points), un dessin vectoriel de planificateur par
page (titre, grille de la semaine, onglets), 331 Ko. Le carnet est créé comme par « Nouveau › Carnet », le PDF
choisi par le bouton PDF de la barre. Défilement par programme, 600 images par passe, trois passes : « lecture »
à 120 px par image, « survol » à 1 200 px par image (demi-tour en bout de colonne). Une tâche longue dépasse
50 ms.

| Mesure                                                        | Avant (`main`)            | Après                     |
| ------------------------------------------------------------- | ------------------------- | ------------------------- |
| Import, du fichier choisi au message « 200 pages importées »  | 1 651, 2 497 et 1 932 ms  | 1 938, 1 597 et 1 595 ms  |
| Pages portant une taille, schéma du carnet                    | 0 sur 200, schéma 2       | 200 sur 200, schéma 3     |
| Feuille à l'écran (zone de 634 px)                            | 634 × 896,5 px, 2 montées | 634 × 448,3 px, 3 montées |
| Hauteur de la colonne des pages                               | 184 163 px                | 94 528 px                 |
| Ouverture, jusqu'à la première feuille : première de la série | 168 à 282 ms              | 149 à 184 ms              |
| Ouverture, jusqu'à la première feuille : les quatre suivantes | 113 à 166 ms              | 105 à 190 ms              |
| Ouverture, jusqu'au premier fond PDF peint                    | 210 à 386 ms              | 202 à 312 ms              |
| Lecture : intervalle médian entre deux images                 | 16,7 ms                   | 16,7 ms                   |
| Lecture : intervalle à 95 %                                   | 16,7 à 33,3 ms            | 16,8 à 33,3 ms            |
| Lecture : images de plus de 50 ms par passe                   | 1 à 4                     | 1 à 6                     |
| Lecture : tâches longues par passe (la plus longue)           | 0 à 2 (74 ms)             | 1 à 3 (119 ms)            |
| Survol : intervalle médian / à 95 %                           | 16,7 à 16,8 / 33,4 ms     | 16,7 / 33,3 à 33,4 ms     |
| Survol : images de plus de 50 ms par passe                    | 9 à 16                    | 6 à 13                    |
| Survol : tâches longues par passe (la plus longue)            | 6 à 16 (139 ms)           | 9 à 14 (110 ms)           |

Les plages se recouvrent : import, ouverture et défilement ne se distinguent pas d'avant le lot. En lecture, la
branche compte une à deux images lentes de plus par passe : à 120 px par image, deux fois plus de pages
traversent l'écran quand elles sont moitié moins hautes, et chacune fait peindre sa page de PDF par pdf.js.
L'ouverture ne lit toujours que les `meta` des pages ; la table des positions (lot 2) se construit depuis les
200 tailles en mémoire.

Ce que ces mesures ne disent pas : l'écriture des 200 pages par le cœur (le moteur de démonstration garde tout
en mémoire). Le cœur n'est pas modifié par ce lot ; ce que lui coûte un carnet dont les pages portent `size` a
été mesuré au lot 1 (« Pages de carnet à taille propre : garde-fou », plus haut). Rien n'a été mesuré dans
WebKit ni sur un iPad.

**Aller à une page** (relecture du lot, 17 décembre 2026). `goTo` (miniature, page ajoutée, PDF importé)
visait le haut de la page sans compter la barre collée du carnet : le défaut est sur `main`, mais une page en
paysage, moitié moins haute, y perdait son titre à 1 280 px et presque tout à 390 px. La cible compte maintenant
le bas de la barre une fois collée (`pageArrival.ts`), et la page d'arrivée est celle que la barre annonce.

Méthode : comme plus haut, planificateur fabriqué de 6 pages en paysage importé par le bouton PDF, fenêtres de
1 280 × 800 et de 390 × 844 ; positions lues par `getBoundingClientRect` une fois le défilement arrêté (25
images sans mouvement). « Écart » : du bas de la barre au haut de la page d'arrivée ; négatif, la page est
dessous.

| Geste                             | Largeur | Avant : écart, page annoncée | Après : écart, page annoncée |
| --------------------------------- | ------- | ---------------------------- | ---------------------------- |
| PDF importé (page 1)              | 1 280   | -118,5 px, page 1            | 11,5 px, page 1              |
| Miniature de la page 4            | 1 280   | -117,5 px, page 4            | 12,5 px, page 4              |
| « + » après la page 2             | 1 280   | -118,2 px, page 3 sur 7      | 11,8 px, page 3 sur 7        |
| Miniature de la dernière page (6) | 1 280   | 83,8 px, page 6              | 83,8 px, page 6              |
| PDF importé (page 1)              | 390     | -230,4 px, **page 2**        | 11,6 px, page 1              |
| Miniature de la page 4            | 390     | -203,3 px, **page 5**        | 11,7 px, page 4              |
| Miniature de la page 2            | 390     | -230,4 px, **page 3**        | 11,6 px, page 2              |
| « + » après la page 2             | 390     | inséré après la **page 3**   | inséré après la page 2       |
| Miniature de la dernière page (6) | 390     | 172,8 px, **page 5**         | 172,8 px, page 6             |

À 1 280 px la barre est collée de 54 à 176 px (une page de 448 px de haut : 118 px cachés, dont son titre) ; à
390 px, de 88 à 326 px (une page de 164 à 240 px de haut, presque entièrement dessous). Un seul mouvement avant
comme après : le défilement ne change jamais de sens (0 demi-tour relevé image par image). Avec « réduire les
animations », les mêmes positions sont atteintes sans image intermédiaire. En bas du carnet, la dernière page ne
peut pas monter jusqu'à la barre : elle reste où le navigateur borne le défilement, entière, et elle est
annoncée. Sur une fenêtre haute (1 280 × 1 300, 390 × 932), la page où l'on vient d'aller est annoncée alors que
le milieu de l'écran est dans la suivante ; 30 px de molette rendent la règle du milieu. Non mesuré : WebKit.

**Plus grand canevas : ce que ce lot change** (calcul, d'après les mesures du lot 2 ; rien n'est plafonné ici
non plus). Jusqu'ici, seule une page fabriquée ou reçue pouvait être plus haute qu'un A4. Depuis ce lot,
importer un PDF plus haut qu'un A4 en proportion (Legal : 1 647 unités ; un ticket ou une page de défilement :
jusqu'à la borne, 2 828) crée une page de cette hauteur, et ses deux canevas d'encre la suivent : jusqu'au
double de ceux d'un A4. À l'inverse, une page en paysage demande des canevas moitié moins grands qu'avant, où
le PDF était posé en haut d'un A4. Sur un écran de densité 2 et une zone de 1 000 px, un canevas fait
2 000 × 2 828 px (5,7 Mpx) pour un A4 et 2 000 × 5 656 px (11,3 Mpx) pour une page à la borne ; la surface de
16,8 Mpx que `pdfDocument.ts` retient pour WebKit sur iPad (`MAX_PRINT_PIXELS`, non mesurée ici) serait alors
atteinte à un zoom de 172 % pour un A4, comme sur `main`, et de 121 % pour une page à la borne.

## Export PDF d'un livre (L1.5)

Mesuré le 23 novembre 2026, build de production, 4 cœurs :
`cargo run --release -p inkoi-book --example perf [-- livre.pdf]` (livre créé en base : 24 chapitres, environ
85 000 mots, notes de bas de page ; cible de l'ADR 0016 : 300 pages en moins de 10 s, hors du fil de l'interface).

| Étape                                                    |         Durée |
| -------------------------------------------------------- | ------------: |
| Assemblage depuis la base (plan, 27 parties, conversion) |     7 à 10 ms |
| Composition Typst + PDF, 389 pages (premier appel)       | 1,39 à 1,47 s |
| Aperçu de 4 pages juste après (cache de Typst)           |    15 à 17 ms |

- Le premier appel comprend le recensement des polices du système (fait une fois par processus). Sans elles
  (`INKOI_BOOK_NO_SYSTEM_FONTS=1`), même durée à quelques dizaines de millisecondes près.
- Un aperçu après un changement de mise en page recompose le livre : environ la durée de la composition.
- PDF de 2,2 Mo, polices intégrées en sous-ensemble ; exécutable de l'exemple : 30 Mo (Typst et ses dépendances).

## Manuscrit Word (L1.11)

Mesuré le 23 novembre 2026, build de production : `cargo run --release -p inkoi-core --example manuscript --
<manuscrit.docx>` sur un manuscrit réel de 248 600 mots (6 578 blocs, 422 articles signés) :

| Étape                                                   |        Durée |
| ------------------------------------------------------- | -----------: |
| Lecture du .docx (XML, notes, listes, tableaux)         | 196 à 250 ms |
| Repérage des titres et proposition du découpage         |   36 à 44 ms |
| Écriture du livre (1 partie, 421 articles), transaction |       552 ms |

Cible de la feuille de route : moins de 10 s pour 260 000 mots, hors du fil de l'interface.

## Espaces (E1.3, ADR 0017)

Mesuré le 23 novembre 2026, même machine, build `--release` : `cargo run --release -p inkoi-core --example perf`. La
génération répartit maintenant les branches racines des 5 000 pages entre trois espaces (« Personnel », « Travail »,
« Livre ») ; « avant » est `main` sur sa propre base (un seul arbre). Froid / chaud, en ms, deux à trois passages :

| Opération                                       |            Avant (`main`) |                     Après | Cible |
| ----------------------------------------------- | ------------------------: | ------------------------: | ----: |
| Ouverture de la base, arborescence, métadonnées | 13,8 à 19,1 / 11,1 à 16,1 | 14,9 à 18,9 / 11,6 à 16,8 |     — |
| Enregistrement du document de 2 000 blocs       | 24,7 à 64,0 / 16,0 à 29,6 | 24,1 à 32,1 / 16,2 à 23,0 |    30 |
| Rétroliens d'une page                           |     2,4 à 3,4 / 2,1 à 3,0 |     2,3 à 3,6 / 2,1 à 2,7 |     5 |
| Recherche dans le contenu (FTS5, 50 résultats)  | 20,5 à 26,4 / 19,4 à 30,0 | 21,1 à 31,7 / 20,1 à 33,2 |    50 |
| Recherche dans un espace (nouvelle)             |                         — | 21,7 à 33,1 / 21,2 à 31,6 |    50 |
| Recherche pendant la frappe                     | 19,3 à 30,3 / 19,3 à 27,7 | 19,7 à 32,5 / 19,6 à 31,2 |    50 |

- Aucune régression : les fourchettes se recouvrent (l'écart d'un passage à l'autre vient de la machine partagée).
- La liste des pages lit une colonne de plus ; la recherche joint `pages` par sa clé pour l'espace et le filtre.
- La règle « une sous-page a l'espace de son parent » ne parcourt une branche que si son espace change : un
  déplacement dans le même espace coûte une lecture indexée de plus.

## Synchronisation des espaces (E1.5)

Mesuré le 23 novembre 2026, même machine, build `--release` : `cargo run --release -p inkoi-sync --example perf`, base
de référence (5 000 pages réparties en trois espaces). En ms, trois passages chacun :

| Opération                          | Avant (`main`) |         Après | Cible |
| ---------------------------------- | -------------: | ------------: | ----: |
| Passage sans changement            |    33,6 à 34,2 |   33,6 à 33,8 |   300 |
| Passage sans changement, avec Yjs  |           40,3 |   38,7 à 63,4 |   300 |
| Premier passage sur un coffre vide |      21 à 23 s | 20,6 à 24,7 s |     — |

- Les espaces voyagent dans un seul fichier scellé (`spaces.enc`) : une lecture et une fusion par passage, sans
  compter les pages de chaque espace (une première version le faisait et ajoutait 6 à 12 ms).
- L'espace n'entre dans l'empreinte d'une page racine que hors « Personnel » : les empreintes existantes ne changent
  pas, donc rien n'est renvoyé après la mise à jour.
- Le pic à 63,4 ms est isolé (machine partagée) ; les autres passages restent au niveau de `main`.

## Puces du bullet journal dans le panneau Tâches (#116)

Mesuré le 23 novembre 2026, même machine, build `--release` : `cargo run --release -p inkoi-core --example perf`, trois
passages. L'indexation des tâches d'un document lit en plus le jour du registre dans `page_meta` (une lecture par la
clé primaire) ; les bases n'en font aucune.

| Opération                                    | Référence (E1.3)          | Après                     | Cible |
| -------------------------------------------- | ------------------------- | ------------------------- | ----: |
| Enregistrement du document de 2 000 blocs    | 24,1 à 32,1 / 16,2 à 23,0 | 24,7 à 33,2 / 16,0 à 22,0 |    30 |
| Enregistrement d'une cellule (20 000 lignes) | 122 à 148 / 85 à 116      | 120 à 134 / 78 à 90       |   100 |

Froid / chaud, en ms : aucune régression, les fourchettes se recouvrent.

### Ouverture d'une page dans l'interface (27 novembre 2026)

Build de production, moteur de démonstration, Chromium sans interface, 1 440 × 900 ; passage de « Tâches » (kanban) à
« Contacts » (table), du clic au contenu monté puis pleinement opaque. Trois passages.

| Ouverture d'une page                    | Contenu monté (ms) | Page opaque (ms) | Remarque                                    |
| --------------------------------------- | -----------------: | ---------------: | ------------------------------------------- |
| Avant : sortie animée (`mode="wait"`)   |          240 à 263 |        388 à 402 | 200 ms de sortie avant de monter la suite   |
| Après : sortie immédiate, entrée animée |            22 à 46 |        167 à 185 | même animation d'entrée (200 ms)            |
| « Réduire les animations » (inchangé)   |            25 à 32 |          35 à 36 | le rendu lui-même coûte une trentaine de ms |

Démarrage sur le même build : arborescence visible en 776 ms, 2,2 Mo de JavaScript chargés avant le premier écran, dont
634 Ko pour les trois langues (`i18n`), chargées ensemble alors qu'une seule sert.

### Images des documents en pièces jointes (ADR 0020, lot M1.1, 29 novembre 2026)

Build de production, moteur de démonstration, Chromium sans interface, 1 440 × 900 ; poste de l'auteur (macOS, Apple Silicon). Un document de
2 000 blocs (titres, paragraphes, listes) et 50 photos JPEG de 1 600 × 1 000 (26 Mo en tout), ouvert depuis « Tâches » ;
trois passages. Les mêmes images sont d'abord dans le contenu (`data:`, ce que l'éditeur et les importeurs écrivent
encore), puis en pièces jointes citées par le nœud image.

| Mesure                                                          |      50 images `data:` | 50 images en pièces jointes |
| --------------------------------------------------------------- | ---------------------: | --------------------------: |
| Contenu de la page (JSON envoyé au cœur à chaque pause)         |                35,3 Mo |                     0,79 Mo |
| Ouverture : du clic aux 2 000 blocs montés et 50 images lues    | 571, puis 198 à 206 ms |      100, puis 107 à 109 ms |
| Lire et sérialiser le contenu, à chaque enregistrement          |             21 à 22 ms |                1,2 à 1,3 ms |
| Demandes d'adresse au moteur, première ouverture puis suivantes |                  0 / 0 |   50 / 0 (démo, en mémoire) |

Dans l'application, l'adresse d'une pièce jointe passait par `attachments_path`, commande synchrone (fil principal du
moteur), une fois par fichier : 50 appels pour ce document. Le dossier n'est plus demandé qu'une fois par séance
(`attachmentPathResolver`, `lib/attachmentId.ts`) : 1 appel à la première image, puis aucun, y compris pour les
carnets, les couvertures et les lecteurs de fichiers. Ce compte est établi par test (`attachmentId.test.ts`, moteur
simulé) ; le temps d'un appel dans l'application n'a pas été mesuré.

La mesure « enregistrer un document de 2 000 blocs et 50 images » du jeu de l'ADR 0007 (côté cœur) reste à ajouter
au lot M1.5.

### Image ajoutée à la main en pièce jointe (ADR 0020 §2, lot M1.3, 29 novembre 2026)

Poste de l'auteur (macOS, Apple M4 Pro). Une photo JPEG de 4,2 Mo (4 000 × 3 000) est collée dans un document de deux
paragraphes, puis trois saisies suivent. Ce que l'éditeur envoie au moteur (`saveDoc` : mise à jour Yjs et contenu
JSON) est relevé dans le moteur de démonstration (Chromium sans interface), sur `main` (commit `155b9e5`) puis sur
la branche du lot. Ces appels sont ensuite rejoués dans le cœur (`save_doc`, build `--release`, base sur disque,
médiane de 15 bases neuves, deux séries).

| Mesure                                            | Avant (`data:` dans le contenu) | Après (pièce jointe citée) |
| ------------------------------------------------- | ------------------------------: | -------------------------: |
| Contenu JSON de la page après le collage          |              674 934 caractères |             815 caractères |
| Mise à jour Yjs du collage                        |                  674 261 octets |                 147 octets |
| `save_doc` du collage                             |                    2,3 à 2,5 ms |                    0,15 ms |
| `save_doc` de chacune des trois saisies suivantes |                    2,5 à 5,5 ms |             0,17 à 0,18 ms |
| Base SQLite après les six enregistrements         |                        1 548 Ko |                     236 Ko |
| Du collage à l'image affichée (démo, un passage)  |                          289 ms |                     282 ms |

- Avant, la photo était réduite à 1 800 px (505 Ko en JPEG) puis écrite deux fois : dans le contenu JSON, réécrit en
  entier à chaque saisie, et dans l'état Yjs du document, publié tel quel vers le coffre. Après, le contenu ne porte
  que l'identifiant de la pièce jointe : son poids ne dépend plus des images.
- Le fichier d'origine est gardé (ADR 0020, décision 2) : 4 211 345 octets écrits une fois dans le dossier des
  pièces jointes (0,4 ms pour l'écriture seule), là où la page portait 505 Ko. Le transport du fichier de l'interface
  au cœur (corps binaire brut de `attachments_save`) n'est pas mesuré : l'application n'a pas été lancée.
- Les exports, eux, lisent maintenant le fichier d'origine. Pour une page de cinq images ajoutées à la main (cette
  photo, un PNG de 774 Ko, un GIF, un SVG et un petit JPEG ; un passage par format, démo) : Markdown et HTML passent
  de 1,7 à 6,7 Mo, Word de 1,3 à 5,0 Mo (GIF et SVG y entrent, redessinés en PNG, là où ils manquaient), le PDF
  reste à 0,5 Mo (il réduit déjà ses images). Durées : 63 et 58 ms (Markdown), 39 et 69 ms (HTML), 166 et 398 ms
  (Word), 337 et 437 ms (PDF).

Préparation de la copie (relecture du lot, 30 novembre 2026). Un bloc image en pièce jointe est lu à l'avance pour
que la copie emporte l'image vers les autres applications. Mesuré dans la démo (Chromium sans interface) sur un
document de 50 images (40 photos JPEG de 4 000 × 3 000 et 2,7 Mio, 8 PNG de 1 Mio, 2 GIF), sur `main` à `729b5e5` puis
sur la branche : fichiers lus, octets lus, et temps pendant lequel l'encodage fige l'interface (`toDataURL`).

| Geste                                              | Avant                               | Après                               |
| -------------------------------------------------- | ----------------------------------- | ----------------------------------- |
| Un bloc image sélectionné                          | 1 fichier, 2,7 Mio, 20 ms figés     | 1 fichier, 2,7 Mio, rien de figé    |
| Dix blocs parcourus, 120 ms sur chacun             | 10 fichiers, 25,7 Mio, 182 ms figés | 1 fichier, 2,7 Mio, rien de figé    |
| Tout sélectionner (50 images)                      | 8 fichiers de front, 162 ms figés   | 8 fichiers à la suite, rien de figé |
| Copie de tout : images jointes, images non jointes | 8 jointes, 42 sans rien dire        | 8 jointes, 42 dites                 |

- Avant, chaque sélection d'un bloc image lisait son fichier et le réencodait sur place, même sans copie. Après, la
  sélection doit durer 250 ms, la réduction et l'encodage se font hors du fil de l'interface, et les images gardées
  prêtes sont bornées en nombre (12) et en poids (16 Mio).
- Aucune tâche longue (plus de 50 ms) dans un cas comme dans l'autre : le coût d'avant était une suite de blocages
  de 20 ms, un par image.
- Image `data:` collée en HTML (PNG de 756 Ko) : les trois enregistrements du document qui suivent portent des
  mises à jour Yjs de 90, 279 et 96 octets et un JSON de 851 caractères au plus. L'image attend en mémoire, pas
  dans le document.

### Schéma 2 d'une page qui cite une image en pièce jointe (ADR 0020 §7, lot M1.6, 29 novembre 2026)

Poste de l'auteur (macOS, Apple M4 Pro), build `--release`, jeu de référence généré par `--generate` ; quatre passages
alternés, `main` (commit `f611cd1`) puis la branche du lot. Le cœur pose le schéma à chaque écriture de contenu
(`content::schema_after`) ; le document de 2 000 blocs (463 Ko de JSON) ne cite aucune image en pièce jointe, c'est
donc le cas où le contenu est parcouru à chaque enregistrement.

| Opération (froid / chaud, ms)                            | Avant                     | Après                     | Cible |
| -------------------------------------------------------- | ------------------------- | ------------------------- | ----: |
| Enregistrement du document de 2 000 blocs                | 10,0 à 11,1 / 7,6 à 7,8   | 10,0 à 11,2 / 7,4 à 8,8   |    30 |
| Saisie dans ce document, JSON seul                       | 8,0 à 8,8 / 7,1 à 7,2     | 8,1 à 8,2 / 7,1 à 8,4     |    30 |
| Saisie depuis l'éditeur (mise à jour Yjs et JSON)        | 11,8 à 12,3 / 10,7 à 11,1 | 11,6 à 13,0 / 10,9 à 12,4 |    30 |
| Écriture hors de l'éditeur d'un document en Yjs          | 10,5 à 11,0 / 9,2 à 9,7   | 11,0 à 11,5 / 9,3 à 10,4  |    30 |
| Fiche d'une ligne : enregistrement de son contenu        | 2,9 à 3,5 / 1,8 à 2,1     | 2,9 à 3,0 / 1,8 à 2,1     |   100 |
| Enregistrement d'une cellule de la base de 20 000 lignes | 39,6 à 39,8 / 31,4 à 32,1 | 38,3 à 40,7 / 31,1 à 33,1 |   100 |

Les fourchettes se recouvrent : le coût ne se voit pas dans un enregistrement complet. Mesuré seul sur ce document
(2 000 répétitions, trois passages) :

| Calcul du schéma du document de 2 000 blocs               |         Durée |
| --------------------------------------------------------- | ------------: |
| Page au schéma 1 (contenu parcouru, aucune image trouvée) |    66 à 72 µs |
| Page au schéma 2 (rien n'est relu)                        | moins de 1 µs |
| Pour comparaison : sérialiser ce contenu pour SQLite      |  608 à 632 µs |

- Le parcours ne copie rien et s'arrête à la première image en pièce jointe ; une page passée au schéma 2 n'est plus
  parcourue, puisqu'il ne redescend pas. Il représente moins de 1 % d'un enregistrement.
- Base : une première version relisait toutes les lignes pour y chercher un contenu écrit, ce qui ajoutait environ
  1 ms à la cellule de la base de 20 000 lignes (31,6 à 32,0 ms avant, 32,3 à 33,4 ms après). Le contrôle se fait
  maintenant dans la boucle qui range déjà les lignes (`store_rows`), sur les seuls contenus écrits : aucun quand
  l'interface enregistre une cellule.
- Fiche d'une ligne : une lecture de plus par la clé primaire (type et schéma de la base), et le contenu de la fiche
  écrite est parcouru ; les autres fiches ne sont pas relues.

Synchronisation (`cargo run --release -p inkoi-sync --example perf`, même base, trois passages alternés, code
final du lot) : le format du journal se lit avec chaque différence à publier (type et schéma de la page, par sa clé
primaire), et l'amorce d'un état Yjs parcourt le contenu qu'elle publie.

| Passage (ms)                                        | Avant         | Après         | Cible |
| --------------------------------------------------- | ------------- | ------------- | ----: |
| Premier passage, coffre neuf (5 500 pages envoyées) | 7 996 à 8 120 | 8 014 à 8 091 |     — |
| Passage sans changement                             | 20,4 à 22,6   | 20,5 à 22,0   |   300 |
| Migration : amorce des 3 500 documents              | 391 à 398     | 397 à 416     |     — |
| Passage qui publie les 3 500 documents amorcés      | 1 930 à 2 005 | 1 922 à 2 019 |     — |
| Passage sans changement, documents en Yjs           | 21,2 à 22,6   | 20,7 à 21,5   |   300 |

Les fourchettes se recouvrent ; le passage courant (sans changement) ne lit aucun schéma de plus. Ce que la mesure
ne couvre pas : l'application d'une page reçue, qui lit en plus le type et le schéma de la page en base (une lecture
par la clé primaire).

Ouverture de la base : une requête cherche les bases dont les lignes sont restées dans leur JSON
(`settle_inline_rows`) ; 2,7 ms sur la base de référence (350 bases, aucune à ranger), mesurée seule dans `sqlite3`.

Ouverture de la base, suite du lot (30 novembre 2026) : `SqliteStore::open` chronométré sur une copie de la base de
référence (build `--release`, 21 ouvertures par passage, trois passages alternés entre `main` à `155b9e5` et la
branche). Le rangement des lignes est maintenant précédé d'une sauvegarde, et le schéma est filtré en SQL.

| Ouverture (ms)                                                                 | Avant       | Après     |
| ------------------------------------------------------------------------------ | ----------- | --------- |
| Base de référence (350 bases, aucune à ranger)                                 | 4,7 à 5,0   | 4,6 à 4,7 |
| La même, plus une base d'un schéma inconnu, 20 000 lignes dans son JSON (8 Mo) | 22,3 à 22,6 | 6,0 à 6,7 |
| Lancement qui range une base de 20 000 lignes (une fois, cinq essais)          | 128 à 134   | 403 à 412 |

- Rien à ranger : aucune sauvegarde, et le temps d'ouverture ne bouge pas.
- Schéma inconnu : la base garde ses lignes dans son JSON tant qu'Inkoi n'est pas à jour. Ce JSON était analysé à
  chaque lancement, le schéma n'étant regardé qu'ensuite ; il ne l'est plus. Le reste de l'écart avec la base de
  référence est la lecture de la ligne elle-même, dont le schéma est rangé après le contenu.
- Lancement qui range : il comprend l'essai à blanc, la sauvegarde (copie de 112 Mo par `VACUUM INTO`) et le
  rangement. Payé une fois ; les ouvertures suivantes reviennent à 5 ms, sans autre sauvegarde.

Synchronisation, même suite (trois passages alternés) : `doc_pushes` ne lit plus l'état publié d'un document dont la
page est absente, au prix d'une lecture par clé primaire de plus pour chaque document à publier. Passage qui publie
les 3 500 documents amorcés : 1 996 à 2 072 ms avant, 2 018 à 2 086 ms après ; passage sans changement : 21 à 23 ms
des deux côtés. Le gain pour une base qui garde des états de pages supprimées n'est pas mesuré : le jeu de référence
n'en contient pas.

### Images importées en pièces jointes (ADR 0020 §2, lot M1.4, 30 novembre 2026)

Poste de l'auteur (macOS, Apple M4 Pro), build `--release`, base sur disque, quatre passages. Un export Craft d'un
document de douze images de synthèse est importé sur `main` (commit `729b5e5`) puis sur la branche du lot : huit
photos JPEG de 1,5 Mio (2 000 × 1 500), trois captures PNG de 0,8 Mio et un panorama JPEG de 15,2 Mio
(4 000 × 3 000), 29,8 Mio en tout. La page est ensuite enregistrée dix fois après une retouche de texte
(`update_page`, JSON seul).

| Mesure                                       | Avant (images dans le contenu) | Après (pièces jointes citées) |
| -------------------------------------------- | -----------------------------: | ----------------------------: |
| Contenu de la page                           |          22 483 772 caractères |              3 460 caractères |
| Images incorporées / en pièce jointe         |                         12 / 0 |                        0 / 12 |
| Enregistrement de la page après une retouche |   98 à 107 ms (médiane de 100) |                        0,2 ms |
| Lecture de la page                           |                         5,3 ms |                       0,02 ms |
| Base SQLite (avec son journal)               |                       21,7 Mio |                       0,2 Mio |
| Dossier des pièces jointes                   |                              — |         12 fichiers, 15,7 Mio |
| Base et pièces jointes                       |                       21,7 Mio |                      15,9 Mio |
| Conversion de l'export / écriture            |                273 ms / 113 ms |                285 ms / 91 ms |

- C'est le constat de l'ADR (une page de 22 Mo) : chaque image de 2 Mio ou moins entrait telle quelle dans le
  contenu, alourdie d'un tiers par le base64, et le panorama, réduit, y entrait aussi. Enregistrer une retouche de
  texte réécrivait le tout : 100 ms, au-delà de la cible de 30 ms. La page ne pèse plus que son texte.
- Le total sur disque baisse (21,7 → 15,9 Mio) alors que les fichiers d'origine sont gardés : le base64 a disparu,
  et le panorama est réduit à 1 800 px (15,2 → 1,1 Mio).
- La conversion lit toujours chaque image une fois, pour ses proportions et pour l'identifiant tiré de son contenu
  (BLAKE3) : son temps ne change pas. L'état Yjs d'une telle page, amorcé à sa première ouverture, portait lui aussi
  les images ; il n'est pas mesuré ici.
- Retirer les métadonnées des images (chaque image gardée telle quelle est relue et nettoyée au moment d'être
  recopiée) ajoute environ 6 ms à l'écriture de ces 30 Mio : 91 ms, contre 85 ms sans ce passage. Ces images de
  synthèse n'en portent pas : leur poids ne change pas.
- Les pages déjà importées gardent leurs images incorporées : leur conversion est le lot M1.5.

### Liens à la précision de la ligne (ADR 0021 §5, lot R1.3, 30 novembre 2026)

Base de référence générée par le cœur d'avant le lot (schéma 22), puis mesurée par les deux cœurs, `--release`,
Apple M4 Pro, deux passages alternés. `--run` écrit d'abord, dans 200 fiches de la base de 20 000 lignes, un
contenu qui cite la page la plus citée : c'est l'état d'une base dont on se sert comme d'un carnet.

| Opération                                                            | Avant, froid (ms) | Avant, chaud (ms) | Après, froid (ms) | Après, chaud (ms) |
| -------------------------------------------------------------------- | ----------------: | ----------------: | ----------------: | ----------------: |
| Ouverture de la base, arborescence et métadonnées                    |      82,9 à 133,9 |        9,4 à 10,3 |         381 à 416 |       10,4 à 10,8 |
| Saisie depuis l'éditeur (document de 2 000 blocs, 300 mentions)      |       12,3 à 14,4 |       12,1 à 12,6 |       13,0 à 13,7 |       10,6 à 10,9 |
| Enregistrement d'une cellule de la base de 20 000 lignes             |       39,6 à 41,6 |       32,3 à 33,8 |       42,0 à 42,7 |       32,9 à 33,3 |
| Fiche d'une ligne : enregistrement de son contenu                    |         2,6 à 2,7 |               1,8 |         0,3 à 0,5 |               0,2 |
| Fiche d'une ligne : contenu qui cite une page (200 fiches en citent) |         2,4 à 2,5 |         2,4 à 2,8 |         0,3 à 0,4 |         0,2 à 0,3 |
| Rétroliens d'une page (index `links`)                                |               1,5 |         1,1 à 1,2 |               1,4 |         1,1 à 1,2 |
| Rétroliens d'une page, lignes nommées (`links` et `row_links`)       |                 — |                 — |         1,7 à 1,9 |         1,3 à 1,4 |
| Rétroliens d'une ligne (`row_links`)                                 |                 — |                 — |             < 0,1 |             < 0,1 |
| Libellé d'une ligne citée, dans la base de 20 000 lignes             |                 — |                 — |               8,6 |               8,7 |
| Libellés de 50 lignes citées de cette base, en un appel              |                 — |                 — |       11,7 à 12,1 |              12,1 |
| « [[ » : 40 lignes proposées par l'index de recherche, avec libellé  |                 — |                 — |       20,5 à 21,7 |       20,9 à 21,5 |

- **Première ouverture après la mise à jour** : 381 à 416 ms au lieu d'une centaine, une seule fois. C'est la
  migration n° 23, et surtout la sauvegarde qui la précède (`VACUUM INTO` d'une base de 110 Mo). La base de
  référence n'a aucune ligne qui cite une page : le rattrapage des bases existantes n'y a rien à faire. Il relit
  seulement les bases qui ont dans `links` un lien venu d'une ligne, une fois.
- **Enregistrer le contenu d'une fiche coûte moins** : `set_row_content` relisait le contenu de toutes les fiches
  de la base pour en refaire les liens ; il n'indexe plus que la ligne écrite.
- **Saisie et enregistrement d'une cellule** : une lecture de plus par écriture (les liens par ligne de la page),
  sans effet mesurable.
- **Libellés** : une ligne se trouve par `instr` sur les lignes de sa base (8,6 ms sur 20 000 lignes) ; à partir
  de deux lignes d'une même base, un seul passage qui n'analyse que l'identifiant (12 ms pour cinquante). Un
  document qui cite vingt lignes fait un appel, pas vingt.
- Non mesuré : l'interface (le menu de « [[ » attend la réponse du cœur à chaque frappe, sans délai ajouté), et
  l'application Tauri.

#### Relecture du lot R1.3 : index des identifiants des lignes (migrations n° 24 et 25)

Base de référence générée par le cœur de `main` (`f20dc37`, schéma 23), puis mesurée par les deux cœurs,
`--release`, Apple M4 Pro, deux passages alternés. « [[ » demande maintenant cinq lignes, celles dont le **titre**
porte ce qui est tapé (le cœur filtre) ; la mesure d'avant fait la même demande au cœur d'avant, qui ne filtrait pas.

| Opération                                                            | Avant, froid (ms) | Avant, chaud (ms) | Après, froid (ms) | Après, chaud (ms) |
| -------------------------------------------------------------------- | ----------------: | ----------------: | ----------------: | ----------------: |
| Ouverture de la base, arborescence et métadonnées                    |       86,6 à 89,6 |       10,6 à 11,6 |     444,1 à 460,4 |       10,0 à 11,2 |
| Enregistrement d'une cellule de la base de 20 000 lignes             |       41,1 à 42,0 |       32,7 à 33,4 |       42,1 à 42,7 |       32,5 à 34,4 |
| Fiche d'une ligne : enregistrement de son contenu                    |               0,7 |               0,2 |               0,4 |         0,1 à 0,2 |
| Fiche d'une ligne : contenu qui cite une page (200 fiches en citent) |               0,5 |         0,2 à 0,3 |               0,2 |               0,1 |
| Libellé d'une ligne citée, dans la base de 20 000 lignes             |         9,3 à 9,4 |         8,5 à 9,2 |               0,1 |             < 0,1 |
| Libellés de 50 lignes citées de cette base, en un appel              |       12,0 à 12,3 |       11,9 à 12,0 |               0,4 |               0,2 |
| « [[ » : cinq lignes proposées, un mot entier                        |       19,0 à 19,1 |       18,0 à 18,5 |       10,9 à 11,3 |       10,5 à 11,2 |
| « [[ » : cinq lignes proposées, deux lettres                         |       18,0 à 18,2 |       17,7 à 17,9 |       10,3 à 11,5 |       10,1 à 10,5 |

- **Index `db_rows_id`** sur `(page_id, identifiant)` : une ligne se trouve sans parcourir sa base. Avant lui,
  trouver une ligne lisait les lignes de la base jusqu'à elle : la mesure écrit la 11ᵉ, une ligne en bas d'une
  base de 20 000 coûtait une dizaine de millisecondes. Une première correction de la relecture, qui cherchait les
  identifiants en double en lisant toute la base, portait l'écriture d'une fiche à 9,3 ms : l'index la ramène à
  0,1 ms, quelle que soit la ligne.
- **« [[ »** lit toutes les candidates de l'index de recherche, dans l'ordre de pertinence, et le titre de chacune
  décide. Les 200 premières sont lues d'abord, par l'index des identifiants, et suffisent le plus souvent ; les
  autres ne sont lues que s'il en manque (un passage sur la base au-delà de 250 lignes).
- **Première ouverture après la mise à jour** : 444 à 460 ms, une seule fois. C'est la sauvegarde qui précède la
  migration (110 Mo), la création de l'index (une lecture de chaque ligne), et la réparation des liens : les
  documents dont le contenu cite une ligne, trouvés par un passage sur les documents, et les relations des bases
  qui en ont.
- Saisie depuis l'éditeur : 12,3 à 13,1 ms avant, 8,5 à 9,0 après, à chaud. Ce chemin ne lit pas `db_rows` et
  n'a pas changé ici ; l'écart n'est pas expliqué (un écart de même sens, plus petit, se voyait déjà aux mesures
  du lot R1.3).

#### Seconde relecture : index des titres des lignes (migration n° 27)

Le pire cas de « [[ » n'était pas mesuré : un mot que portent toutes les lignes ailleurs que dans leur titre (une
option partagée), et qu'un seul titre porte. La mesure ajoute une base de 20 000 lignes dont chacune a l'option
« Lecture », et une seule le titre « Lectures d'été ». Base de référence générée par le cœur de `main` (`4511603`,
schéma 26), puis mesurée par les deux cœurs, `--release`, Apple M4 Pro, deux passages alternés.

| Opération                                                   | Avant, froid (ms) | Avant, chaud (ms) | Après, froid (ms) | Après, chaud (ms) |
| ----------------------------------------------------------- | ----------------: | ----------------: | ----------------: | ----------------: |
| Ouverture de la base, arborescence et métadonnées           |       84,0 à 87,5 |         9,2 à 9,7 |     742,3 à 768,8 |        9,5 à 10,0 |
| « [[ » : cinq lignes proposées, un mot entier               |       17,1 à 17,4 |              10,2 |         1,4 à 1,5 |               1,1 |
| « [[ » : cinq lignes proposées, deux lettres                |       10,2 à 10,5 |        9,8 à 10,3 |               1,1 |               1,1 |
| « [[ » : « le », porté par 20 000 lignes, un seul titre     |       18,9 à 19,6 |       17,2 à 17,5 |               1,7 |         1,2 à 1,3 |
| « [[ » : « lec », porté par 20 000 lignes, un seul titre    |              16,8 |              17,1 |         1,1 à 1,2 |         1,1 à 1,2 |
| Recherche d'une ligne de la base de 20 000 lignes (palette) |        9,4 à 11,1 |         5,6 à 6,1 |         6,1 à 6,2 |         5,7 à 5,9 |
| Enregistrement d'une cellule de la base de 20 000 lignes    |       42,3 à 45,8 |       34,7 à 35,9 |       43,5 à 44,4 |       35,2 à 38,5 |
| Insertion puis suppression d'une ligne au milieu de la base |     210,5 à 221,1 |     215,1 à 220,7 |     220,6 à 230,1 |     216,2 à 231,7 |

- **Borne choisie** : « [[ » ne cherche plus dans le texte des lignes (titre, cellules, options) mais dans un index
  des seuls titres (`row_titles` et son index plein texte, tenus à chaque écriture de ligne). Son coût suit le
  nombre de titres qui portent ce qui est tapé, plus celui des lignes qui le portent ailleurs : « le » passe de
  17 à 1,2 ms, quel que soit le nombre de lignes qui ont « Lecture » en option. Les 40 premières candidates
  (cinq demandées × 8) sont lues dans l'ordre de pertinence ; s'il en manque après le filtre du titre (la règle
  des mots, plus stricte que l'index sur les signes), un second passage lit les autres. Rien n'est manqué.
- **Ce qu'elle laisse** : un mot que des milliers de titres portent (« Note » dans 20 000 titres « Note n° … »)
  se lit encore titre par titre au second passage, si les premières candidates ne passent pas le filtre ; la
  pertinence (bm25) les range d'abord, et le premier passage suffit dans les mesures.
- **Première ouverture après la mise à jour** : 742 à 769 ms, une seule fois, sous la cible du démarrage
  (800 ms). La sauvegarde qui précède la migration en prend 267 (`VACUUM INTO` de 113 Mo, comme à chaque
  migration), les titres des 30 470 lignes des 350 bases le reste. Ce rattrapage ne bloque plus l'ouverture
  s'il échoue : la base s'ouvre, le rattrapage est retenté au lancement suivant.
- Place : l'index des titres ajoute une dizaine de mégaoctets à la base de travail (245 → 255 Mo avant
  compactage, 165,5 → 174,8 Mo après).
- Écriture d'une cellule, insertion d'une ligne : dans le bruit des deux passages ; l'index des titres n'est
  réécrit que pour les lignes dont le titre change.
- **Relecture de la PR 517** (identifiants de ligne en double : la première ligne partout). Le titre d'une ligne
  touchée est celui de la première ligne qui porte son identifiant, trouvée par l'index `db_rows_id`. Un premier
  essai qui parcourait les lignes en mémoire coûtait 2 ms de plus à l'écriture d'une cellule de la base de
  20 000 lignes (34,5 à 36,6 ms avant, 37,0 à 39,0 après, à chaud) ; par l'index, 34,0 ms avant et 34,5 à 36,2
  après, dans le bruit. Base générée par `2b31dda`, quatre passages alternés.

### Tâches du contenu d'une ligne (ADR 0021 §5, lot R1.4, 30 novembre 2026)

Base de référence générée par le cœur d'avant le lot (branche de la PR 510, schéma 25), puis mesurée par les deux
cœurs, `--release`, Apple M4 Pro, deux passages alternés. Un passage « avant » a été perturbé par la machine (la
mesure « Agenda, méthode d'avant #98 » y monte à 752 ms) : les écarts de une à deux millisecondes ne disent rien.

| Opération                                                                 | Avant, froid (ms) | Avant, chaud (ms) | Après, froid (ms) | Après, chaud (ms) |
| ------------------------------------------------------------------------- | ----------------: | ----------------: | ----------------: | ----------------: |
| Ouverture de la base, arborescence et métadonnées                         |      88,1 à 120,6 |       10,9 à 14,1 |     501,6 à 699,0 |       10,8 à 13,3 |
| Fiche d'une ligne : enregistrement de son contenu                         |         0,9 à 1,4 |               0,2 |         0,5 à 0,7 |         0,2 à 0,4 |
| Fiche d'une ligne : enregistrement d'un contenu qui porte une tâche datée |         0,1 à 0,2 |         0,1 à 0,2 |         0,3 à 0,5 |               0,2 |
| Vue Tâches : toutes les tâches, lues dans l'index                         |         2,3 à 3,8 |         1,0 à 1,1 |         1,3 à 1,5 |         1,0 à 1,2 |
| Enregistrement d'une cellule de la base de 20 000 lignes                  |       44,3 à 45,9 |       35,4 à 36,7 |       44,8 à 49,1 |       36,6 à 38,9 |

- **Écrire le contenu d'une fiche** ne réécrit que les tâches de sa ligne, par l'index partiel `tasks_source_row` :
  le contenu des autres lignes n'est pas relu (critère du ticket), et l'écriture reste sous la milliseconde.
- **Enregistrer une cellule** recalcule les tâches de toute la base, contenu des lignes compris : ce contenu est déjà
  lu à cette écriture (`store_rows` le garde pour les lignes envoyées sans lui), seule son extraction s'ajoute, sur
  les 200 fiches qui en ont un dans la base de référence.
- **Première ouverture après la mise à jour** : 500 à 700 ms, une seule fois : la sauvegarde de 113 Mo qui précède la
  migration n° 26, et le calcul des tâches des seules bases dont une ligne a un contenu.

### Place sur le disque et compactage de la base (lot M2.1, 30 novembre 2026)

`--run` mesure en fin de passage la lecture des tailles et le compactage (`Database::compact`,
`crates/inkoi-core/src/storage.rs`) sur la base de travail, qui a reçu toutes les écritures des mesures, dont le
document de 2 000 blocs et 50 images allégé (sa version « avant une conversion » garde les images). Apple M4 Pro,
macOS, build `--release`, deux passages :

| Opération                                                             | Passage 1 (ms) | Passage 2 (ms) | Remarque                                                   |
| --------------------------------------------------------------------- | -------------: | -------------: | ---------------------------------------------------------- |
| Place sur le disque (base, versions, 50 pièces jointes)               |      3,8 à 4,1 |      3,6 à 4,1 | tailles des fichiers et du dossier, somme des versions     |
| Compactage de la base de travail : 235,1 → 175,0 Mo                   |          1 047 |          1 077 | dont journal d'écriture vidé : la base n'en garde rien     |
| Même base, aussitôt recompactée : 175,0 → 175,0 Mo                    |            937 |            985 | le coût d'un passage sans rien à rendre                    |
| Après le retrait de la version d'avant (50 images) : 175,7 → 156,6 Mo |            895 |            967 | la place des images de la version d'avant rendue au disque |

- Décomposition d'un compactage de 175 Mo : contrôle d'intégrité de la base, place libre et journal vidé, 122 à
  169 ms ; copie reconstruite (`VACUUM INTO`), 239 à 271 ms ; contrôle de la copie, recopie dans la base (API de
  sauvegarde, une transaction), point de contrôle et contrôle rapide, 534 à 637 ms. Les deux contrôles d'intégrité
  coûtent donc à peu près autant que la reconstruction elle-même : c'est le prix de « un échec laisse la base comme
  elle était ».
- Pendant ce temps l'écrivain est tenu : les lectures passent (lecteurs du pool, WAL), un enregistrement attend la
  fin, une seconde environ ici.
- Place nécessaire pendant le compactage : deux fois les données de la base (la copie, puis sa recopie dans le
  journal), vérifiée avant de commencer. Aucune autre copie n'est faite.
- **Base réelle de l'auteur** (copie hors de l'application, application fermée) : 142,7 Mo et un journal d'écriture
  de 46,0 Mo, soit 188,7 Mo ; après le compactage, 142,5 Mo et un journal vide, en 741 ms ; les 166 pages se
  relisent. Le fichier lui-même n'avait presque pas de place libre : l'essentiel du gain est le journal, que
  SQLite garde à la plus grande taille qu'il a atteinte (aucune limite `journal_size_limit` n'est posée) et que
  seul un point de contrôle `TRUNCATE` ramène à zéro.

### Nettoyage des pièces jointes (lot M2.3, 1er décembre 2026)

Même base et mêmes 2 050 fichiers que le lot M2.2 ci-dessous. `--run` met de côté les 200 orphelines, lance
l'entretien avant l'échéance, puis le retrait à l'échéance (`crates/inkoi-core/src/citations/cleanup.rs`), sur
l'écrivain comme la commande et l'entretien de fond. Apple M4 Pro, macOS, build `--release`, trois passages, une mesure
de chaque par passage (le retrait efface les fichiers) :

| Opération                                                            |  Durée (ms) | Remarque                                                  |
| -------------------------------------------------------------------- | ----------: | --------------------------------------------------------- |
| Mise de côté de 200 orphelines (inventaire refait sur l'écrivain)    |   323 à 337 | à la confirmation dans la vue                             |
| Entretien des pièces jointes sans échéance passée                    | 0,05 à 0,06 | au lancement puis toutes les 6 heures : aucun parcours    |
| Retrait de 200 pièces jointes échues (inventaire refait, effacement) |   329 à 334 | entretien de fond ; une fois par échéance                 |
| Inventaire de la vue, pour comparaison                               |   320 à 341 | inchangé : la note des mises de côté se lit avec le reste |

- La mise de côté et le retrait tiennent l'écrivain le temps d'un inventaire, un tiers de seconde : c'est voulu, aucune
  écriture ne passe entre le calcul et la note. Ils ne se lancent qu'à la confirmation de l'utilisateur et à une
  échéance passée, jamais à l'ouverture d'une page.
- La synchronisation ne refait l'inventaire (sur un lecteur) que si un retrait listé concerne l'appareil, et que la
  liste en attente ou les clés du journal ont changé, que le passage a envoyé ou reçu quelque chose, que le dernier
  calcul a échoué, ou qu'il date de plus d'une heure (relecture de la PR 543) ; sinon, un passage coûte la lecture des
  listes des appareils, quelques fichiers. Le cas qui dure (copie remise au coffre par une ancienne version, que rien
  ne cite ici) coûte donc un inventaire par passage où l'on écrit, un tiers de seconde sur 5 000 pages.

### Réparation du journal de l'appareil à chaque passage (2 décembre 2026)

Un passage ordinaire répare le journal de l'appareil pour un document quand il ne se lit plus d'un bout à l'autre
(`engine::heal_journals`, docs/ARCHITECTURE.md « Synchronisation »). Base de référence (`--generate`), puis
`cargo run --release -p inkoi-sync --example perf -- <dossier>` : 4 700 journaux de l'appareil après la migration en
Yjs. Conteneur Linux (session cloud, pas la machine des autres mesures), build `--release`, `main` et la branche
alternés, trois passages (l'exemple est le même des deux côtés) :

| Opération                                                  |   `main` (ms) |  Branche (ms) | Remarque                                                       |
| ---------------------------------------------------------- | ------------: | ------------: | -------------------------------------------------------------- |
| Passage sans changement, documents en Yjs                  |       37 à 59 |       40 à 62 | cible 300 ms ✅ ; aucun journal parcouru                       |
| Passage qui publie une modification d'un document          |       38 à 58 |       43 à 50 | relit le seul journal où il vient d'écrire                     |
| Passage qui publie le document de 2 000 blocs              |       54 à 92 |      63 à 114 | médianes 56 et 74 ms (neuf mesures) ; relit ce journal         |
| Passage qui publie les 3 500 documents amorcés (migration) | 2 798 à 4 590 | 3 398 à 4 658 | relit chacun des 3 500 journaux écrits ; une fois              |
| Revue des journaux, après la migration                     |       36 à 53 |     403 à 497 | relit les journaux écrits depuis la revue d'avant ; une fois   |
| Revue des journaux, rien de changé                         |       37 à 53 |      82 à 110 | liste et empreinte des 4 700 journaux ; au plus une fois/heure |

- Côté `main`, les deux lignes « revue » sont un passage ordinaire : `main` ne répare rien à un passage. Les revues ont
  été mesurées six fois (trois passages, puis trois après avoir retiré un calcul d'empreinte en double), sur un conteneur
  dont la charge varie : les écarts viennent de là.
- **Ce qui est relu.** À chaque passage, seulement les journaux où l'appareil vient d'écrire et ceux dont la réparation
  a échoué au passage d'avant. Tous les autres, à la revue : au premier passage dans un dossier (après cette version ou
  un changement de dossier), puis au plus une fois par heure, et seulement ceux dont la liste des fichiers (noms,
  tailles, dates) a changé depuis la revue d'avant. Un fichier abîmé ou perdu dans un journal où l'appareil n'écrit pas
  est donc réparé à la revue suivante, au plus une heure après.
- **Ce qui est écrit.** Le réglage des empreintes (`sync.journalChecks`, 290 ko de JSON pour 4 700 journaux) n'est
  écrit qu'à la revue ; la liste des réparations en échec (`sync.journalPending`, quelques identifiants) seulement
  quand elle change. Un passage qui publie n'écrit plus le réglage.
- **Écarté.** Relire tous les journaux à chaque passage (`reads_through` de chacun) : 470 à 610 ms. Lister les
  4 700 journaux à chaque passage (première version de ce changement) : 95 à 116 ms pour le passage sans changement.
  La date des 4 700 dossiers seulement (13 à 17 ms) ne bouge pas de façon fiable sous FAT.
- La revue d'après une grosse publication relit tous les journaux écrits depuis la précédente : le passage qui publie
  ne retient pas leur empreinte (ce serait réécrire le réglage à chaque modification).
- **Document de 2 000 blocs.** Le passage qui le publie relit son journal (`Journal::reads_through` : l'instantané et
  les mises à jour qui le suivent, déchiffrés) : une quinzaine de millisecondes de plus en médiane, dans le bruit du
  conteneur pour les extrêmes. Un fichier abîmé gardé sous un instantané coûte en plus un déchiffrement, et une fusion
  et une application Yjs pour vérifier qu'il n'apporte rien ; aucun n'est présent dans ces mesures.
- **Après une réparation** (quatrième relecture). Le journal du document de 2 000 blocs est porté à 40 fichiers, son
  deuxième fichier abîmé ; un passage le répare, puis les suivants lisent les 39 fichiers laissés sous l'instantané et
  vérifient qu'ils n'apportent rien, jusqu'au compactage suivant (64 écritures). Trois versions alternées, trois
  passages (trois mesures pour la réparation, neuf ensuite) :

  | Passage qui publie le document de 2 000 blocs |              `main` | 77d3812 (une application par fichier) | Branche (deux chargements) |
  | --------------------------------------------- | ------------------: | ------------------------------------: | -------------------------: |
  | et répare son journal (40 fichiers)           |             51 à 63 |                             121 à 160 |                  119 à 202 |
  | journal réparé, 39 fichiers sous l'instantané | 49 à 67, médiane 54 |                211 à 301, médiane 218 |       73 à 115, médiane 85 |

  `main` ne vérifie rien (ni réparation ni lecture des fichiers laissés). Les 31 ms de plus de la branche (médianes) : le
  déchiffrement des 39 fichiers et deux chargements du document. La version précédente le chargeait une fois par
  fichier (164 ms de plus).

### Recherche sans caractères spéciaux (#520, migration n° 29, 5 décembre 2026)

Les deux index plein texte passent leur texte par la table des lettres qui ne se décomposent pas (« œ » → « oe »,
115 lettres, 106 lors des premières mesures), dans leurs déclencheurs, en SQL pur ; les filtres des bases passent par le repli commun (`fold`).
Base de référence générée par `main` (`9953495`, schéma 28), mesurée par les deux cœurs, `--release`, machine Linux
de la session (Intel Xeon 2,3 GHz, 4 cœurs virtuels), trois passages alternés. Les temps absolus ne se comparent pas
à ceux des sections mesurées sur l'Apple M4 Pro.

| Opération                                                   | Avant, froid (ms) | Avant, chaud (ms) | Après, froid (ms) | Après, chaud (ms) |
| ----------------------------------------------------------- | ----------------: | ----------------: | ----------------: | ----------------: |
| Recherche dans les titres (palette)                         |         5,7 à 6,7 |         5,7 à 6,6 |         6,4 à 7,3 |         6,4 à 7,6 |
| Recherche dans le contenu (FTS5, 50 résultats avec extrait) |       14,5 à 15,6 |       14,2 à 14,4 |       14,4 à 15,7 |       14,1 à 15,2 |
| Recherche dans un espace                                    |       15,0 à 15,6 |       14,9 à 16,2 |       14,9 à 16,4 |       15,0 à 16,2 |
| Recherche pendant la frappe (préfixe « lisb »)              |       14,0 à 15,2 |       14,1 à 14,9 |       14,1 à 15,4 |       14,0 à 15,4 |
| Recherche d'une ligne de la base de 20 000 lignes (palette) |        9,4 à 10,4 |         9,3 à 9,6 |        9,9 à 10,2 |        9,4 à 10,8 |
| « [[ » : cinq lignes proposées, un mot entier               |         2,2 à 2,3 |         1,9 à 2,1 |         2,2 à 2,5 |         2,0 à 2,1 |
| « [[ » : cinq lignes proposées, deux lettres                |         1,9 à 2,0 |         1,8 à 1,9 |         1,9 à 2,1 |         1,9 à 2,1 |
| « [[ » : « le », porté par 20 000 lignes, un seul titre     |         2,4 à 2,8 |         2,1 à 2,3 |         2,5 à 2,7 |         2,1 à 2,5 |
| Paragraphe ajouté puis retiré en tête du document           |       20,8 à 24,0 |       19,3 à 23,3 |       23,4 à 26,0 |       22,4 à 23,5 |
| Enregistrement d'une cellule de la base de 20 000 lignes    |       81,9 à 90,1 |       56,0 à 61,5 |       86,3 à 88,0 |       61,1 à 62,6 |
| Renommer la base de 20 000 lignes (champs seuls)            |         0,8 à 1,4 |         0,3 à 0,9 |         1,2 à 1,6 |         0,3 à 0,9 |
| Déplacer la base de 20 000 lignes                           |         0,4 à 1,1 |         0,3 à 0,9 |         0,4 à 1,0 |         0,3 à 1,0 |

Deux mesures à part, plus fines que le passage complet (médiane de 40 essais, trois séries alternées) :

| Opération                                               |  Avant (ms) |  Après (ms) |
| ------------------------------------------------------- | ----------: | ----------: |
| Ouverture de la base, arborescence et métadonnées       | 11,4 à 11,7 |  9,9 à 12,0 |
| Base de 20 000 lignes : filtre « contient »             | 28,8 à 29,1 | 26,8 à 27,1 |
| Base de 20 000 lignes : filtre « n'est pas », deux tris | 48,8 à 49,7 | 49,1 à 49,7 |

- **Recherches et « [[ »** : dans le bruit des trois passages. La saisie passe par la table des lettres
  (`index_fold`, une passe, sans copie quand elle n'en porte aucune) ; l'index n'a pas changé de forme.
- **Filtres** : `fold` lit le texte par morceaux, sans copie intermédiaire (une suite en ASCII octet par octet, le
  reste par la décomposition). Le filtre « contient » sur 20 000 titres passe de 28,9 à 27,0 ms ; le tri garde
  `normalize`, son ordre et son coût.
- **Première ouverture après la mise à jour** (schéma 28 → 29, deux essais chacun), sauvegarde comprise
  (`VACUUM INTO` de 120 Mo : 210 à 300 ms sur cette machine) :

  | Base                                                              | Première ouverture (ms) | Ouvertures suivantes (ms) |
  | ----------------------------------------------------------------- | ----------------------: | ------------------------: |
  | Jeu de référence (aucun de ses 82 902 textes ne porte la table)   |               468 à 478 |                        13 |
  | 40 % des textes portent une lettre de la table (« Đorđe » ajouté) |               657 à 699 |                   11 à 13 |
  | Tous les textes en portent une (pire cas)                         |               964 à 978 |                        12 |

  Sous la cible du démarrage (800 ms) pour le jeu de référence et pour une base dont 40 % des blocs et des titres
  sont à reprendre ; au-dessus, une seule fois, dans le pire cas. Le jeu de référence n'a aucune lettre de la
  table : la migration n'y refait que les déclencheurs, d'où les deux variantes. Seuls les textes que la table
  change sont repris (retrait des anciens mots, puis mots repliés).

- **Borne essayée puis écartée** : reprendre l'index avec l'expression SQL des déclencheurs. Dans le pire cas, la
  première ouverture prenait 2 567 à 2 676 ms : 106 `replace` emboîtés, c'est 106 passes sur chaque texte (1,1 s
  pour 8 Mo de texte, contre 0,2 s d'indexation). La reprise passe donc par une fonction enregistrée pour la
  migration (`inkoi_index_fold`, une passe), qui donne le même texte (essai
  `the_sql_expression_folds_like_index_fold`).
- **Ce que les déclencheurs coûtent** :
  - à l'écriture d'un bloc : un texte en Latin-1 et ponctuation générale passe par un `GLOB`, la recherche d'un
    caractère NUL et 9 `replace` ; tout autre texte (serbe latin avec « č », emoji, « € ») par toute la table, soit
    environ 0,13 µs par octet de texte (40 µs pour un bloc de 300 octets) ;
  - à la préparation : une requête qui les entraîne se compile en 135 à 260 µs au lieu de 4 à 9. Sans précaution,
    renommer ou déplacer une page passait de 0,3 à 1,4 ms, et générer la base de référence de 7,2 à 10,5 s. Ces
    requêtes passent par `prepare_cached`, et la connexion d'écriture garde 128 requêtes prêtes au lieu de 16 :
    renommer et déplacer reviennent à 0,3 ms, la génération à 7,2 à 7,4 s (avant : 7,2 à 7,4 s). L'essai
    `writes_that_index_are_prepared_once` refuse une écriture indexée préparée à chaque appel ;
  - à l'ouverture d'une connexion : lecture du schéma en 0,67 ms au lieu de 0,21 (20 ko de déclencheurs au lieu
    de 1). C'est l'écart de « Lecture d'une page pendant un enregistrement long », qui ouvre son lecteur : 2,2 à
    2,9 ms avant, 3,2 à 3,4 après.
- Une version antérieure de l'application qui écrit dans la base migrée garde l'index juste (les déclencheurs
  sont dans la base), mais prépare ses requêtes à chaque appel : elle paie les 0,1 à 0,3 ms par écriture.

**Après la relecture de la PR** (même jour, même machine) : la table passe à 115 lettres (« ǿ », « ǽ », « ǣ »,
« ǡ », « Ǯ », que l'index ne repliait pas comme `fold`), l'expression des déclencheurs cherche un caractère NUL
(`instr` sur les octets : `GLOB` s'arrête à lui), et un filtre dont la valeur n'est faite que de séparateurs se
compare tel quel. Remesuré, six passages alternés ; la machine était plus bruyante, les valeurs « avant »
elles-mêmes ont bougé :

| Opération                                                   | Avant, chaud (ms) | Après, chaud (ms) |
| ----------------------------------------------------------- | ----------------: | ----------------: |
| Recherche dans les titres (palette)                         |         6,0 à 9,4 |         6,1 à 9,5 |
| Recherche dans le contenu (FTS5, 50 résultats avec extrait) |       14,9 à 15,6 |       14,8 à 16,5 |
| Recherche pendant la frappe (préfixe « lisb »)              |       14,8 à 15,4 |       14,6 à 15,8 |
| Recherche d'une ligne de la base de 20 000 lignes (palette) |        9,8 à 10,7 |        9,7 à 11,7 |
| « [[ » : cinq lignes proposées, un mot entier               |         2,0 à 2,7 |         2,0 à 2,3 |
| « [[ » : « le », porté par 20 000 lignes, un seul titre     |         2,2 à 3,3 |         2,3 à 3,6 |
| Paragraphe ajouté puis retiré en tête du document           |       19,8 à 26,5 |       20,1 à 28,2 |
| Renommer la base de 20 000 lignes (champs seuls)            |         0,3 à 1,0 |         0,3 à 0,5 |
| Déplacer la base de 20 000 lignes                           |         0,3 à 0,8 |         0,3 à 0,5 |
| Lecture d'une page pendant un enregistrement long           |         2,4 à 3,1 |         3,4 à 4,3 |

- **Filtres**, mesure à part (médiane de 40, trois séries alternées) : « contient » 30,3 à 32,1 ms avant, 28,1 à
  30,4 après ; « n'est pas » et deux tris 50,8 à 55,8 avant, 50,7 à 57,8 après. La valeur n'est repliée qu'une
  fois par ligne, comme avant ; une valeur qui commence par une lettre ou un chiffre ASCII ne passe pas par le
  test des séparateurs.
- **Première ouverture après la mise à jour** (deux essais) : 498 à 511 ms pour le jeu de référence, 679 à 721
  pour 40 % des textes à reprendre, 995 à 1 123 dans le pire cas. Génération de la base de référence : 7,3 à 7,8 s.
- **Expression des déclencheurs**, appelée seule (requête préparée une fois) : pour un bloc de 300 octets, 9,7 µs
  avant la relecture et 9,5 après en Latin-1, 33 puis 38 µs en serbe latin (neuf passes de plus) ; pour 9 Mo d'un
  coup, 216 puis 231 ms en Latin-1 (la copie que lit `instr`), 1,03 puis 1,23 s en serbe latin.
- Lecture du schéma à l'ouverture d'une connexion : les six déclencheurs pèsent 21,7 ko au lieu de 19,9 (1,1 ko
  avant la migration), d'où la dernière ligne du tableau.

### Pages touchées par #635, réparées une fois (#638, 8 décembre 2026)

Un repérage, fait une fois au premier passage de synchronisation après la mise à jour, puis la réparation des pages
touchées (`crates/inkoi-core/src/ygaps.rs`). `--run` gagne une section « Pages touchées par #635 » : sur une copie de
la base où **chaque** document est tenu en Yjs (les 3 500 amorcés : le pire cas), le document de 2 000 blocs touché
(horloge 0 d'un client perdue, une lettre gardée). Mac M4 Pro, build `--release`, base de référence générée une fois,
`main` et la branche l'une après l'autre sur la même base, deux passages chacun :

| Opération                                                                   | Branche (ms) |
| --------------------------------------------------------------------------- | -----------: |
| Repérage, une fois, sur les 3 500 documents tenus en Yjs                    |  28,3 à 30,1 |
| Passage ordinaire ensuite (rien à juger : une requête sur `doc_gaps`)       |  0,00 à 0,01 |
| Réparation du document de 2 000 blocs (essai à blanc et sauvegarde compris) |    432 à 450 |
| Réparation relancée (rien à faire)                                          |         0,04 |

Démarrage et ouverture d'un document, inchangés (la migration n° 31 ne crée qu'une table vide et un drapeau) :

| Opération                                         |     `main`, froid / chaud |    Branche, froid / chaud |
| ------------------------------------------------- | ------------------------: | ------------------------: |
| Ouverture de la base, arborescence et métadonnées |   94,9 / 8,9 ; 82,9 / 8,9 |  136,0 / 8,9 ; 82,8 / 8,6 |
| Ouverture du document de 2 000 blocs (lecture)    |     1,7 / 0,9 ; 1,7 / 0,9 |     1,6 / 0,9 ; 1,7 / 0,9 |
| État Yjs de ce document : amorce, puis lecture    |   20,9 / 0,0 ; 22,1 / 0,0 |   20,1 / 0,0 ; 20,0 / 0,0 |
| Saisie depuis l'éditeur (mise à jour Yjs et JSON) | 12,7 / 12,9 ; 12,9 / 15,0 | 12,4 / 16,1 ; 12,5 / 13,0 |

- **Le 136 ms** de la branche est son premier passage, juste après la génération de la base (cache disque froid) ; le
  second revient à la valeur de `main`.
- **Après la réparation, plus aucun parcours** : le marqueur `core.docGapsScanned` est écrit au repérage, et un passage ne lit
  plus que les pages restées à juger dans `doc_gaps` (aucune, d'ordinaire).
- **La réparation** tient l'écrivain une fois, le temps d'un essai à blanc, d'une sauvegarde de la base (`VACUUM INTO`,
  l'essentiel du temps sur 120 Mo) et de la transaction. Elle n'a lieu qu'une fois par appareil.
- **Synchronisation** (`-p inkoi-sync --example perf`, trois passages chacun) : passage sans changement, 17,7 à 19,7 ms
  sur `main`, 18,5 à 20,4 ms sur la branche ; premier passage vers un coffre neuf (repérage compris sur la branche,
  1 199 documents tenus en Yjs), 7 914 à 7 924 ms sur `main`, 7 978 à 8 134 ms sur la branche.

### Pièces jointes et leurs citations (lot M2.2, 30 novembre 2026)

`--run` ajoute à la base de travail 2 000 fichiers : 1 200 cités par des documents, 400 par des cellules de la base de
20 000 lignes, 200 par une version seulement (l'image retirée de la page ensuite), 200 que rien ne cite ; s'y ajoutent
les 50 images du document allégé. Puis il mesure `attachment_inventory` (`crates/inkoi-core/src/citations.rs`) sur un
lecteur du pool, comme la commande. Apple M4 Pro, macOS, build `--release`, trois passages :

| Opération                                                                    | Froid (ms) | Chaud (ms) | Remarque                                                        |
| ---------------------------------------------------------------------------- | ---------: | ---------: | --------------------------------------------------------------- |
| Pièces jointes et leurs citations : 2 050 fichiers, toute la base lue        |  337 à 356 |  335 à 553 | versions décompressées, corbeille et états Yjs compris ; 631 ko |
| Repérage des pièces jointes dans le document de 2 000 blocs (0,5 Mo de JSON) |  1,3 à 2,1 |  1,2 à 1,3 | ce qu'un index tenu à l'écriture ajouterait à l'enregistrement  |

- Mesures refaites après la relecture (tous les états Yjs lus, sources abîmées comptées, noms `uuid.ext` seuls) :
  trois passages ; un relevé isolé à 553 ms (mesure à chaud du premier passage), les cinq autres entre 335 et
  356 ms. L'inventaire est daté après le délai (`attachment_inventory_at`) : les 2 000 fichiers venant d'être
  écrits seraient sinon tous « récents ».
- Le compte est exact : 1 650 citées, 200 gardées par une version seulement, 200 orphelines (l'exemple le vérifie).
- **Calcul lancé par la vue, pas d'index.** Un index ne coûterait presque rien à l'enregistrement (le repérage
  ci-dessus, plus l'écriture de ses lignes) : la vitesse ne départage pas les deux options. Ce qui les départage est la
  sûreté. Un index devrait être tenu sur chaque chemin d'écriture (éditeur en JSON et en Yjs, importeurs,
  synchronisation, version restaurée, corbeille, allègement, archive), et un seul oubli ferait sortir « orpheline »
  une pièce jointe citée, que le nettoyage (M2.3) supprimerait. Une entrée scellée du journal n'est jamais indexée
  (ADR 0012) : ses citations ne pourraient pas l'être. Le calcul à la demande lit ce qui est enregistré, sans rien à
  tenir à jour, en un tiers de seconde, sur un lecteur du pool (les enregistrements n'attendent pas), et seulement
  quand l'utilisateur ouvre la vue : rien à l'ouverture d'une page ni au lancement.
- **Interface** (moteur de démonstration, Chromium sans interface, 1 280 px) avec 2 000 pièces jointes, dont
  1 500 images citées par 300 pages : 17 lignes dessinées ; un défilement de toute la liste (40 px par image,
  2 797 images) tient la cadence de l'écran (médiane 16,7 ms, comme au repos) une fois coupé le flou peint derrière
  les fenêtres ; avec lui, 26 ms de médiane et 28 ms au 95ᵉ centile, sans les aperçus comme avec eux : c'est le
  flou des deux fenêtres superposées (Réglages, puis Pièces jointes), peint en rendu logiciel, pas la liste. Une
  recherche redessine la liste en 28 à 57 ms ; une seconde ouverture de la vue montre la liste en 508 ms, dont
  360 de calcul dans le moteur de démonstration (250 d'attente simulée). Script : `fluidite.mjs` du lot, dans le
  dossier de notes de la session.

### Blocs déplacés pendant une frappe (#592, 5 décembre 2026)

Un registre des déplacements rejoint le document Yjs (ADR 0005, complément du 5 décembre 2026), et la fusion d'une
mise à jour distante reporte dans le bloc déplacé ce qui a été tapé ici dans l'ancien. `--run` gagne deux lignes : la
fusion d'une frappe venue d'un autre appareil, et celle d'un bloc déplacé là-bas (échangé avec son voisin par une
écriture hors de l'éditeur) pendant qu'une lettre est tapée ici dedans. Session cloud Linux (Xeon 2,1 GHz, 4 cœurs), build
`--release`, `main` puis la branche l'une après l'autre, sans autre charge ; six passages avant et huit après pour
les lignes d'avant, trois et trois pour les deux nouvelles :

| Opération (document de 2 000 blocs)                        | Froid, `main` | Froid, branche | Chaud, `main` | Chaud, branche |
| ---------------------------------------------------------- | ------------: | -------------: | ------------: | -------------: |
| Ouverture du document (lecture)                            |     5,2 à 6,6 |      5,3 à 9,9 |     1,9 à 2,3 |      1,9 à 2,6 |
| Enregistrement de ce document                              |   23,9 à 50,3 |    24,3 à 37,1 |   15,8 à 18,5 |    15,2 à 20,0 |
| État Yjs : amorce, puis lecture                            |   27,6 à 32,1 |    27,1 à 35,5 |           0,2 |            0,2 |
| Saisie depuis l'éditeur (`save_doc`)                       |   23,2 à 26,3 |    22,5 à 35,3 |     126 à 137 |    21,8 à 27,1 |
| Écriture hors de l'éditeur d'un document en Yjs            |   28,9 à 35,6 |    25,1 à 36,2 |   19,9 à 25,6 |    20,8 à 25,0 |
| Paragraphe ajouté puis retiré en tête                      |   27,0 à 33,7 |    27,6 à 37,0 |   26,0 à 37,2 |    23,9 à 40,6 |
| Version du document, puis la suivante                      |   35,6 à 49,3 |    30,7 à 51,2 |    7,3 à 12,4 |     7,6 à 14,0 |
| Fusion d'une frappe venue d'un autre appareil              |   58,9 à 66,8 |    57,6 à 83,2 |   46,9 à 49,0 |    47,4 à 58,1 |
| Fusion d'un bloc déplacé ailleurs pendant qu'on y tape ici |   56,1 à 65,7 |    69,4 à 74,2 |   52,9 à 81,9 |    55,6 à 66,6 |

- **Sans bloc déplacé, rien de plus n'est lu** : la fusion charge le document une fois, comme avant, et ne lit le
  registre que s'il a des entrées. Les écarts sont ceux d'un passage à l'autre.
- **Avec un bloc déplacé et une frappe à reporter**, l'état d'avant la fusion est chargé une seconde fois pour y
  retrouver la frappe : une dizaine de millisecondes à froid. Sur `main`, la même fusion perd la lettre tapée.
- **La saisie à chaud à 126–137 ms sur `main` ne mesure pas le code** : la branche donne la même valeur (133,5 ms)
  sur une base déjà migrée. La migration faite à l'ouverture déplace ce relevé, sans doute un point de contrôle du
  journal SQLite qui tombe ailleurs ; ce n'est pas un gain de la branche. Sur la machine de référence, cette ligne
  est à 19–20 ms (plus haut).
- **Migration** : la table `doc_clients` est créée à la première ouverture, après la sauvegarde automatique. Sur la
  base de référence (5 000 pages, 120 Mo), l'ouverture passe une fois de 17–21 ms à 416–546 ms, puis revient à sa
  valeur.
- **Synchronisation** (`-p inkoi-sync --example perf`, un passage sur `main`, trois sur la branche) : passage qui
  publie une modification du document de 2 000 blocs, 67 à 79 ms avant, 59 à 79 après ; passage sans changement,
  documents en Yjs, 38 à 41 ms avant, 36 à 48 après ; passage avec journal réparé, 76 à 89 ms avant, 82 à 98 après
  (84 à 91 sur un premier relevé de `main`).
- **Éditeur** (Vitest, jsdom, document de 2 000 blocs : paragraphes, titres, listes, encadrés), avec l'extension
  `blockMoves` et sans elle, quatre passages : mise en place du contenu, 57 à 90 ms avec, 65 à 101 sans ; frappe,
  3,0 à 3,3 ms par caractère dans les deux cas (une transaction qui ne supprime rien ne lit rien) ; bloc monté d'un
  cran, 6,4 à 8,6 ms avec, 6,1 à 6,8 sans. Quarante déplacements laissent 91 entrées au registre et 8,5 ko de plus
  dans un état de 285 ko, soit un peu plus de 200 octets par déplacement.

#### Registre et écritures hors de l'éditeur (relecture de #592, 5 décembre 2026)

Deux corrections touchent un chemin chaud. Une écriture hors de l'éditeur (`replace_update`) ne supprime et ne
réécrit plus un bloc resté identique à sa place relative : seuls les blocs qui changent vraiment de place sont
recréés et notés au registre. Et la fusion d'une mise à jour distante ne lit plus le registre que si elle lui
apporte une entrée. `--run` gagne une section « Registre des déplacements » : sur des copies de la base, des
écritures hors de l'éditeur dans le document de 2 000 blocs, puis la fusion d'une lettre tapée sur un autre
appareil (`apply_remote_doc`, état publié). Même machine que plus haut, build `--release`, trois passages sur la
première livraison de la branche (« avant », avec le même exemple de mesure) puis trois sur celle-ci (« après »),
l'un après l'autre et sans autre charge. La machine était plus lente ce jour-là que pour le tableau du dessus : les
deux colonnes se comparent entre elles, pas à lui.

| Écritures hors de l'éditeur (dans l'ordre)        | Entrées, avant | Entrées, après | État (ko), avant | État (ko), après | Écriture (ms), avant | Écriture (ms), après | Fusion d'une frappe (ms), avant | Fusion d'une frappe (ms), après |
| ------------------------------------------------- | -------------: | -------------: | ---------------: | ---------------: | -------------------: | -------------------: | ------------------------------: | ------------------------------: |
| aucune                                            |              0 |              0 |              437 |              437 |                    — |                    — |                         66 à 99 |                        76 à 162 |
| premier et dernier blocs changés, 1 fois          |          6 643 |              0 |        930 à 957 |              437 |             82 à 113 |              30 à 41 |                       143 à 236 |                       219 à 240 |
| premier et dernier blocs changés, 2 fois          |         13 286 |              0 |    1 406 à 1 459 |              437 |            111 à 126 |              42 à 55 |                       236 à 359 |                        82 à 108 |
| premier et dernier blocs changés, 4 fois          |         26 572 |              0 |    2 391 à 2 431 |              437 |            177 à 216 |              31 à 45 |                       481 à 806 |                        70 à 102 |
| puis document retourné, 1 fois                    |         33 219 |          6 645 |    2 867 à 2 914 |    1 104 à 1 146 |            185 à 284 |            121 à 142 |                       601 à 788 |                       150 à 223 |
| puis document retourné, 2 fois                    |         39 866 |         13 290 |    3 364 à 3 399 |    1 747 à 1 805 |            233 à 404 |            134 à 191 |                     808 à 1 137 |                       251 à 345 |
| puis document retourné, 4 fois                    |         53 160 |         26 580 |    4 339 à 4 405 |    3 027 à 3 105 |            258 à 319 |            240 à 270 |                     890 à 1 224 |                       450 à 634 |
| aucune, 16 000 entrées reçues d'un autre appareil |         16 001 |         16 001 |            1 463 |            1 463 |                    — |                    — |                       257 à 382 |                       234 à 352 |

- **Une écriture qui ne déplace rien n'ajoute plus rien** : premier et dernier blocs changés, l'état ne bouge pas
  (437 ko) et le registre reste vide, là où chaque écriture laissait 6 643 entrées et 500 ko. La fusion d'une frappe
  revient à son prix sans registre dès la deuxième écriture (le premier relevé d'une copie de la base est à froid,
  avant comme après).
- **Retourner le document** (tous les blocs changent de place) note 6 645 entrées par écriture : les blocs, leurs
  descendants et leurs textes, avec la provenance de leurs caractères. C'est le pire cas, et il reste linéaire.
- **Le registre n'est plus lu, mais il pèse** : 16 000 entrées font 1 Mo de plus dans l'état, soit 64 octets par
  entrée. La fusion d'une frappe ne parcourt pas ces entrées (un compteur le vérifie dans les essais), mais elle
  charge l'état, et `apply_remote_doc` le charge plusieurs fois (fusion, état partagé, nature de l'état, JSON pour
  la version d'avant, JSON de la page) : elle passe de 76–162 ms à 234–352 ms, autant qu'avant la correction (la
  lecture du registre comptait peu devant ces chargements, et la première livraison, dont les clés avaient une autre
  forme, écartait ces entrées sans les lire plus loin). Un chargement des 16 000 entrées seules, mesuré à part :
  18 ms (8 ms de décodage, 10 ms d'intégration), puis 4 ms pour réencoder. Ce coût est celui de tout contenu de
  même poids, et il ne vient plus que de blocs réellement déplacés : 8 000 déplacements de paragraphes dans un même
  document. Charger l'état une seule fois par fusion le diviserait ; ce n'est pas fait ici (chemin d'avant #592).
- **Les lignes d'avant ne bougent pas** (froid, puis chaud, trois passages avant et trois après) :

| Opération (document de 2 000 blocs), ms                                | Froid, avant | Froid, après | Chaud, avant | Chaud, après |
| ---------------------------------------------------------------------- | -----------: | -----------: | -----------: | -----------: |
| Ouverture du document (lecture)                                        |    7,5 à 8,7 |    5,5 à 7,8 |    3,2 à 4,0 |    2,3 à 3,6 |
| Enregistrement de ce document                                          |  35,9 à 37,5 |  27,2 à 39,9 |  20,0 à 25,4 |  19,1 à 28,0 |
| Saisie depuis l'éditeur (`save_doc`)                                   |  34,0 à 39,1 |  24,0 à 36,2 |  26,8 à 41,5 |  24,3 à 33,9 |
| Écriture hors de l'éditeur d'un document en Yjs (tâche cochée, agenda) |  29,2 à 44,2 |  29,6 à 39,5 |  22,3 à 38,1 |  28,0 à 34,0 |
| Paragraphe ajouté puis retiré en tête                                  |  37,3 à 42,4 |  34,6 à 47,0 |  42,5 à 63,1 |  46,9 à 60,1 |
| Fusion d'une frappe venue d'un autre appareil                          |     86 à 160 |      69 à 98 |  60,5 à 90,1 |  67,6 à 85,1 |
| Fusion d'un bloc déplacé ailleurs pendant qu'on y tape ici             |  64,5 à 81,2 |  71,3 à 99,6 |  69,0 à 91,5 |   69,6 à 138 |

Une première écriture de cette correction lisait les identifiants des caractères par un instantané du document :
retourner les 2 000 blocs prenait alors 4 à 10 s. Ils sont lus un par un à leur rang (`StickyIndex`), d'où les 121 à
270 ms du tableau.

### Fichiers du coffre pas encore téléchargés (#659, 12 décembre 2026)

Un fichier du coffre que le client de synchronisation n'a pas téléchargé (rien que des zéros à sa taille, ou sans
données selon le système) est compté à part des fichiers illisibles. Rien n'est lu de plus pour un coffre sain : la
reconnaissance n'a lieu qu'une fois un fichier refusé, sur les octets déjà lus (un fichier sain commence par
`NTY1`), et les attributs du fichier ne sont demandés au système que si sa lecture a échoué.

Synchronisation (`-p inkoi-sync --example perf`), conteneur Linux à 4 cœurs, build `--release`, base de référence
générée une fois par l'exemple `perf` du cœur, binaires de `main` (`8ad931d`) et de la branche construits à part,
trois passages alternés (`main`, branche, `main`…) sur la même base. Le conteneur est environ deux fois plus lent que
la machine des tableaux du dessus : les deux colonnes se comparent entre elles.

| Passage (ms)                                                                | `main`          | Branche         |
| --------------------------------------------------------------------------- | --------------- | --------------- |
| Premier passage, coffre neuf (5 501 pages envoyées)                         | 16 483 à 17 494 | 16 579 à 17 180 |
| Passage sans changement                                                     | 32,7 à 32,8     | 29,8 à 35,8     |
| Migration : amorce des 3 500 documents                                      | 730 à 856       | 702 à 1 010     |
| Passage qui publie les documents amorcés                                    | 1 809 à 2 108   | 1 696 à 2 861   |
| Passage sans changement, documents en Yjs                                   | 34,1 à 42,8     | 32,3 à 46,9     |
| Revue des journaux de l'appareil, rien de changé                            | 68,4 à 85,9     | 66,1 à 100      |
| Passage qui publie le document de 2 000 blocs et répare son journal         | 115 à 148       | 109 à 142       |
| Passage qui publie un tracé du carnet de 200 pages                          | 730 à 916       | 728 à 907       |
| Passage qui reçoit le titre du tableau blanc changé par un appareil d'avant | 3 573 à 4 249   | 3 583 à 4 020   |

Les fourchettes se recouvrent sur toutes les lignes de l'exemple (les autres ne sont pas recopiées ici). La dernière
ligne de l'exemple, « passage sans changement » après la réception du tableau blanc d'un appareil d'avant, dépasse
la cible de 300 ms des deux côtés (1 436 à 1 683 ms sur `main`, 1 575 à 1 686 ms sur la branche) : ce n'est pas ce lot.
Ce que la mesure ne couvre pas : un coffre qui a des fichiers non téléchargés (chaque fichier refusé est examiné sur
les octets déjà lus, sans lecture de plus), et les attributs demandés à macOS ou à Windows après une lecture en échec.

### Déplacement du coffre et fichiers non téléchargés (#662, 16 décembre 2026)

Le déplacement du coffre (M2.5) ne tient plus un fichier non téléchargé pour lu : la copie le refuse, la complétion
ne le recopie pas et n'écrit pas par-dessus, l'ancien dossier n'est pas retiré sur la foi d'un double fait de zéros.
Les zéros se reconnaissent sur les octets déjà lus (copie, comparaison en flux, déchiffrement) ; les seules lectures
de plus sont des **sondes** (`placeholder::probe` : une ouverture et une lecture, arrêtée au premier octet non nul).

Mesure : exemple `relocate` du crate `inkoi-sync` (ajouté par ce lot), même conteneur et même méthode que la section
du dessus, binaires de `main` (`dce7acc`) et de la branche construits à part.

```bash
cargo run --release -p inkoi-core --example perf -- --generate <dossier>
```

```bash
cargo run --release -p inkoi-sync --example relocate -- --prepare <dossier> <travail>
```

```bash
cp -a <travail> <essai>
```

```bash
cargo run --release -p inkoi-sync --example relocate -- --run <essai>
```

`--prepare` publie la base de référence dans un coffre (10 044 fichiers, 43 Mo : 5 001 versions de pages, 5 020
journaux d'un fichier, 20 pièces jointes de 64 Kio, l'en-tête et deux fichiers de l'appareil), en garde une copie,
puis modifie 50 pages : la copie gardée est en retard de 50 versions de pages et d'une fiche d'appareil.

**Lectures**, comptées par `strace -f -c -e trace=openat,read,pread64,statx,fstat` sur des copies (`cp -a`) du même
dossier de travail :

| Parcours                                                               | Appel    | `main`  | Branche | Écart |
| ---------------------------------------------------------------------- | -------- | ------- | ------- | ----- |
| Déplacer un coffre sain : copie contrôlée, contrôle d'avant retrait,   | `openat` | 220 856 | 220 856 | 0     |
| complétion (rien à reprendre), un passage dans le nouveau dossier,     | `read`   | 230 734 | 230 734 | 0     |
| retrait de l'ancien dossier (`--run <essai> deplacement`)              | `statx`  | 260 967 | 260 967 | 0     |
|                                                                        | `fstat`  | 95 490  | 95 491  | +1    |
| Copie en retard de 51 fichiers : contrôle d'avant retrait (51 fichiers | `openat` | 60 470  | 60 623  | +153  |
| à garder), puis complétion (51 fichiers remplacés)                     | `read`   | 70 599  | 70 752  | +153  |
| (`--run <essai> retard`)                                               | `statx`  | 80 540  | 80 540  | 0     |

- **Coffre sain déplacé : aucune lecture de plus dans le coffre.** L'unique `fstat` de plus porte sur la base
  (`notylus.db`, vu avec `strace -y`) : c'est la lecture du réglage des pages en attente, en tête du passage
  (`adopt::settle_pending`).
- **Copie en retard : 153 sondes pour 51 fichiers.** Deux par fichier qui arrête le retrait (son exemplaire de
  l'ancien dossier et celui du nouveau), pour dire s'il n'est pas téléchargé ou si le nouveau dossier ne l'a pas ;
  une par fichier que la complétion remplace, juste avant le renommage, pour ne pas écrire par-dessus un fichier non
  téléchargé. Aucune pour un fichier absent du nouveau dossier, aucune au parcours.
- Une sonde de plus n'apparaît pas dans ce jeu : au premier contrôle d'un retrait, l'exemplaire du nouveau dossier
  qui couvrirait par sa seule date (fiche, espaces, clés, listes de retraits, en-tête : une poignée de petits
  fichiers par appareil) est sondé, une lecture par fichier réécrit dans le nouveau dossier depuis la copie. Ici la
  fiche n'a pas été réécrite par le passage sans changement : zéro.

**Durées** (ms), six tours alternés, sans `strace` :

| Étape                                                    | `main`          | Branche         |
| -------------------------------------------------------- | --------------- | --------------- |
| Copie contrôlée vers un dossier libre (10 044 fichiers)  | 2 697 à 4 092   | 2 222 à 4 450   |
| Contrôle d'avant retrait, copie à jour                   | 4 371 à 5 200   | 4 393 à 4 866   |
| Complétion d'une copie à jour (rien à reprendre)         | 3 625 à 4 315   | 3 449 à 3 894   |
| Passage sans changement dans le nouveau dossier          | 460 à 521       | 465 à 475       |
| Retrait de l'ancien dossier                              | 13 115 à 15 299 | 13 195 à 15 645 |
| Contrôle d'avant retrait, copie en retard (51 fichiers)  | 4 221 à 4 900   | 4 422 à 5 168   |
| Complétion d'une copie en retard (51 fichiers remplacés) | 3 298 à 3 939   | 3 576 à 3 990   |

Les fourchettes se recouvrent sur toutes les lignes.

**Passage de synchronisation** (`-p inkoi-sync --example perf`, cinq tours alternés) : le compte des espaces, des
clés du journal intime et des listes de retraits illisibles se fait sur la lecture déjà faite. `openat` (75 596),
`read` (21 936), `statx` (64 078) et `fstat` (45 563) sont identiques sur `main` et sur la branche pour tout
l'exemple.

| Passage (ms)                                                                | `main`          | Branche         |
| --------------------------------------------------------------------------- | --------------- | --------------- |
| Premier passage, coffre neuf (5 501 pages envoyées)                         | 16 852 à 20 205 | 15 760 à 17 929 |
| Passage sans changement                                                     | 32,6 à 54,8     | 31,8 à 38,9     |
| Migration : amorce des 3 500 documents                                      | 715 à 1 423     | 695 à 950       |
| Passage qui publie les documents amorcés                                    | 1 864 à 2 531   | 1 715 à 1 994   |
| Passage sans changement, documents en Yjs                                   | 32,4 à 44,9     | 31,7 à 49,7     |
| Revue des journaux de l'appareil, rien de changé                            | 64,0 à 114      | 66,0 à 82,5     |
| Passage qui publie le document de 2 000 blocs et répare son journal         | 108 à 160       | 110 à 151       |
| Passage qui publie un tracé du carnet de 200 pages                          | 732 à 892       | 715 à 1 188     |
| Passage qui reçoit le titre du tableau blanc changé par un appareil d'avant | 3 411 à 4 195   | 3 641 à 3 914   |

Les fourchettes se recouvrent sur toutes les lignes de l'exemple (les autres ne sont pas recopiées ici) ; la dernière
ligne de l'exemple dépasse toujours la cible de 300 ms des deux côtés (1 379 à 1 869 ms sur `main`, 1 364 à 1 588 ms
sur la branche), comme dans la section du dessus.

Ce que la mesure ne couvre pas : un coffre qui a des fichiers non téléchargés (la copie refusée sonde alors chaque
fichier du coffre, une fois, pour les compter), un dossier sur un partage réseau (chaque sonde y coûte un aller et
retour), et les attributs demandés à macOS ou à Windows après une lecture en échec.

### Collections de stickers dans « Mes images » (#663, 16 décembre 2026)

La bibliothèque des décors passe de 200 à 5 000 images, importées par zips entiers. Elle reste **un seul réglage**,
`decor.library`, réécrit en entier à chaque changement : la question était de savoir s'il tient, ou s'il faut une table.
Mesuré à 200 images (le plafond d'avant), à 5 000 (le nouveau) et à 20 000 (au-delà, pour dire ce qui limite). Session
cloud Linux (Xeon 2,3 GHz, 4 cœurs), images fabriquées par un script (formes dessinées, aucune image du commerce).

**Cœur** (`--run`, build `--release`, deux passages). Chaque image de la bibliothèque porte un nom, sa collection,
trois étiquettes, une empreinte et son origine ; un fichier par image est posé dans le dossier des pièces jointes.

| Mesure (ms, froid / chaud)                                             | 200 images | 5 000 images  | 20 000 images     |
| ---------------------------------------------------------------------- | ---------- | ------------- | ----------------- |
| Taille du réglage (JSON)                                               | 40 ko      | 1 015 ko      | 4 073 ko          |
| Écriture du réglage (`set_setting`, sur l'écrivain)                    | 0,5 / 0,2  | 4,8 à 7,3 / 3 | 28 à 32 / 14 à 15 |
| Lecture du réglage (`get_setting`)                                     | 0,3 / 0,8  | 6,6 / 5       | 32 à 33 / 18 à 19 |
| Pièces jointes et leurs citations, bibliothèque comprise (`inventory`) | 631 à 787  | 774 à 799     | 1 162 à 1 263     |
| Fichiers du dossier pendant cette mesure                               | 2 050      | 6 850         | 21 850            |
| Images de la bibliothèque dites orphelines                             | 0          | 0             | 0                 |

- Sans bibliothèque, l'inventaire des 2 050 fichiers de la base de référence prend 634 à 783 ms dans cette session
  (337 à 356 ms sur la machine des tableaux du dessus) : 4 800 images de plus lui coûtent de l'ordre de 100 ms, 19 800
  de l'ordre de 500 ms. C'est la liste du dossier et le repérage de plus d'identifiants, pas la lecture du réglage.
- Toutes les images de la bibliothèque sortent citées par le réglage (`CitationPlace::Settings`), avec leur nom :
  l'exemple le vérifie aux trois tailles, et un essai du cœur vérifie qu'un sticker posé sur une page reste cité
  quand sa collection est retirée de la bibliothèque.
- **Pas de table, donc pas de migration.** À 5 000 images, écrire le réglage coûte 3 à 7 ms, à chaque changement
  de la bibliothèque seulement (un import l'écrit une fois par seconde au plus) ; le lire, 5 à 7 ms, une fois, à la
  première ouverture du sélecteur. Une table par image éviterait de réécrire 1 Mo pour retirer une image, mais
  demanderait une migration, une sauvegarde, de nouvelles commandes et une source de plus pour le calcul des
  citations, pour un gain que ces mesures ne montrent pas.

**Interface** (moteur de démonstration, Chromium sans écran, 1 280 × 800 ; bibliothèque écrite d'avance, deux
collections, quinze étiquettes ; vignettes de 800 px). Chromium peint ici en rendu logiciel : le flou derrière la
fenêtre du sélecteur double le temps d'une image. Les lignes « sans le flou » le coupent, comme pour la liste des
pièces jointes plus haut.

| Mesure (ms)                                                         | 200 images  | 5 000 images | 20 000 images |
| ------------------------------------------------------------------- | ----------- | ------------ | ------------- |
| Ouverture de « Mes images », jusqu'aux vignettes chargées           | 117 à 129   | 121          | 212           |
| Vignettes montées à l'ouverture, puis au plus pendant le défilement | 36, puis 38 | 36, puis 60  | 36, puis 60   |
| Filtre par étiquette, du clic au résultat dessiné (médiane, 95ᵉ)    | 53 / 83     | 59 / 81      | 61 / 124      |
| Le même, sans le flou                                               | 34 / 48     | 41 / 54      | 53 / 67       |
| Recherche : de la dernière lettre au résultat dessiné               | 54 à 57     | 72           | 63            |
| Images dessinées pendant la frappe (médiane, 95ᵉ)                   | 33 / 67     | 33 / 50      | 33 / 100      |
| Défilement de la grille, 60 px par image (médiane, 95ᵉ)             | 33 / 50     | 33 / 50      | 33 / 50       |
| Le même, sans le flou                                               | 16,7 / 16,8 | 16,7 / 16,8  | 16,7 / 16,8   |
| Tas JavaScript                                                      | 116 Mo      | 123 Mo       | 148 Mo        |

- La grille est virtualisée par rangées : 36 à 60 vignettes montées, quelle que soit la taille de la bibliothèque.
  Le défilement tient la cadence de l'écran (16,7 ms) aux trois tailles une fois le flou coupé.
- Le filtre et la recherche parcourent un index calculé une fois par changement de la bibliothèque (texte replié et
  clés des étiquettes) : 5 000 images se filtrent en moins de temps qu'une image à l'écran. La frappe passe devant
  le filtre (`useDeferredValue`).
- La mesure à 20 000 est faite avec le plafond relevé le temps de l'essai (`MAX_LIBRARY_IMAGES`). Ni le réglage ni
  le sélecteur ne limitent à cette taille. Ce qui limite est ailleurs : le poids des pièces jointes, donc du coffre
  de synchronisation (11 ko par image ici, davantage pour des images détaillées), la durée de l'import, et
  l'inventaire des pièces jointes qui passe la seconde. Le plafond reste à 5 000, la cible de l'issue.

**Import** (mêmes conditions). Cinq zips de 13 à 15 Mo, de la forme du cas réel : dix couleurs de 168 images
(formes et numéros de 700 × 700 px en palette, icônes de 700 × 700 px en RVBA, post-it de 2000 × 2000 px), 42 titres
de 1500 × 450 px, 31 planches de 3336 × 4190 px à la racine des dossiers de couleur, des entrées `__MACOSX/` et
`.DS_Store`, des noms accentués en NFD dont la moitié sans le drapeau UTF-8, des dossiers `Icone` / `Icones` et
`Forme` / `Formes`. Depuis ces mesures, le script de fabrication ajoute des noms de deux mots, un type écrit avec une
espace ou un trait d'union et un ordre d'archive mélangé (relecture de la PR) : mêmes nombres d'images, mêmes
tailles, mêmes poids. Les cinq zips réels de l'auteur, importés dans la démo sur son poste (macOS) : aperçu en
0,1 s, 92 dossiers, les 31 planches décochées et elles seules, 1 722 images en 7,8 s (Chromium) et 18 s (WebKit),
aucune illisible, réimport en moins d'une seconde.

| Mesure                                                            | Résultat                                      |
| ----------------------------------------------------------------- | --------------------------------------------- |
| Liste des cinq zips (1 753 images, 51 dossiers)                   | 49 à 94 ms                                    |
| Estimation de la place (douze images préparées)                   | 0,5 à 0,6 s ; 19,1 Mo estimés, 19,2 Mo écrits |
| Planches reconnues et décochées d'office                          | les 31, dans 10 dossiers                      |
| Import des 1 722 images                                           | 15,6 s, soit 110 images par seconde           |
| Images dessinées pendant l'import (médiane, 95ᵉ, au plus)         | 16,7 / 50 / 67 ms                             |
| Tas JavaScript au plus pendant l'import                           | 92 Mo                                         |
| Réimport des mêmes zips                                           | 0,9 s, 1 722 doublons, aucun fichier écrit    |
| Arrêt demandé à 300 images                                        | 320 fichiers écrits, 320 dans la bibliothèque |
| Les mêmes images toujours redessinées (règle du petit PNG coupée) | 48 Mo écrits au lieu de 19,2                  |

- L'interface reste utilisable pendant l'import : l'image la plus lente prend 67 ms, la médiane est celle de
  l'écran. La décompression et l'empreinte se font par lots de 16 images, la main rendue entre deux ; le décodage
  et l'encodage PNG sont faits par le navigateur hors du fil de l'interface.
- **Petit PNG gardé tel quel.** Une image de 800 px de large au plus n'est pas redessinée quand son fichier, sans
  ses métadonnées, pèse moins que sa copie : sur ce jeu (1 380 images de 700 px, en palette ou en RVBA), toujours
  redessiner écrit 48 Mo au lieu de 19,2. Une image plus large est toujours réduite.
- **Zip de 1,27 Go** (60 fichiers de 20 Mo et 300 dossiers de quatre images) : liste en 163 ms, tas JavaScript
  inchangé (97 Mo avant, après, et au plus pendant l'import) ; 1 200 images importées en 9,2 s. Le zip n'est jamais
  chargé : son répertoire est lu en fin de fichier, puis chaque image par tranche.

**Fenêtre « Pièces jointes »** avec 2 000 images de bibliothèque en plus (moteur de démonstration) : 17 lignes
montées, défilement à 16,7 ms de médiane et de 95ᵉ centile sans le flou, changement de filtre redessiné en 27 à
35 ms ; le filtre « Décors » isole les 2 000 images. La seconde ouverture montre la liste en 1,75 s, contre 0,49 s
sans ces images : c'est le calcul des citations du moteur de démonstration, écrit en JavaScript, qui cherche chaque
identifiant dans chaque source. Le cœur, lui, fait ce calcul en 0,8 s pour 6 850 fichiers (tableau du dessus).

Ce que ces mesures ne couvrent pas : l'application elle-même (WebView2, WKWebView, WebKitGTK), où l'enregistrement
d'une pièce jointe passe par une commande du cœur et écrit un fichier, et où le décodage des images est celui de
chaque WebView ; un zip de plus de 4 Go (Zip64 n'est couvert que par les essais, sur des archives fabriquées) ; des
images de 4000 × 4000 px en nombre. Le jeu d'images se refabrique par `node scripts/stickers-fabriques.mjs <dossier>` ;
les scripts de mesure (`mesure-ui.cjs`, `mesure-import.cjs`, `mesure-gros.cjs`, `mesure-pj.cjs`) sont dans le dossier de
notes de la session.

### Bibliothèque des décors entre appareils (#665, 16 décembre 2026)

Chaque appareil publie sa bibliothèque des décors dans `devices/<appareil>/decor-library.enc` et réunit celles des
autres (`docs/SYNC-FORMAT.md` § 12). La question : ce qu'ajoute un passage, et surtout qu'**un passage sans
changement ne réécrive aucun fichier** avec 5 000 images.

Synchronisation (`-p inkoi-sync --example perf`), session cloud Linux à 4 cœurs, build `--release`, même base de
référence générée une fois. `main` (`a5e51ac`, 0.2.0-beta.14) dans un arbre de travail à part et la branche, trois
exécutions chacun ; l'exemple, complété par ce lot, est le même des deux côtés (sur `main`, la bibliothèque est
écrite mais pas synchronisée). Après le tableau blanc d'un appareil d'avant, l'exemple **vieillit les fichiers des
autres appareils** : récents, ils sont relus à chaque passage pendant deux minutes (1,4 à 2,3 s par passage des deux
côtés, ligne « fichiers des autres appareils anciens », celle qui les relit une dernière fois), ce qui noyait la
mesure. La bibliothèque est écrite d'un bloc dans le réglage (5 000 images, collections, étiquettes, empreintes) ;
le « second appareil » est une copie du fichier publié sous un autre identifiant.

| Passage (ms)                                                        | `main`      | Première version | Après relecture |
| ------------------------------------------------------------------- | ----------- | ---------------- | --------------- |
| Passage sans changement (début de l'exemple)                        | 35,3 à 54,2 | 34,3 à 53,4      | 36,5 à 40,2     |
| Passage qui suit l'écriture de la bibliothèque (5 000 images)       | 35,1 à 49,6 | 39,4 à 57,3      | 43,2 à 47,3     |
| Passage sans changement, bibliothèque de 5 000 images               | 34,5 à 53,8 | 37,8 à 60,7      | 40,8 à 50,8     |
| ↳ fichiers de l'appareil réécrits                                   | 0           | 0                | 0               |
| Passage qui lit la bibliothèque d'un second appareil (5 000 images) | —           | 78,2 à 126       | 85,7 à 102      |
| Passage qui la relit une fois (date changée)                        | —           | 74,0 à 118       | 92,7 à 109      |
| Passage sans changement, deux bibliothèques de 5 000 images         | —           | 38,7 à 61,6      | 40,2 à 48,5     |
| ↳ fichiers de l'appareil réécrits                                   | —           | 0                | 0               |

« Après relecture » : le fichier d'ici est relu quand son dossier, sa date ou sa taille n'est plus ce qui a été noté à son
écriture (base restaurée), et les copies écartées en attente sont tenues (`decor.libraryStandins`). Un passage sans
changement y ajoute la date du fichier d'ici et la lecture d'une ligne de réglage absente : les fourchettes se
recouvrent avec celles de la première version et de `main`.

Cœur seul, bibliothèque de 5 000 images, après relecture (même exemple, fin de l'exécution, 11 fois par
exécution ; médiane de l'exécution médiane, fourchette sur les trois ; première version : 1,8, 26,4 et 30,3 ms) :

| Mesure (ms)                                                              | Médiane | Fourchette  |
| ------------------------------------------------------------------------ | ------- | ----------- |
| Vérification d'un passage sans changement (vue relue, comparée, repères) | 1,8     | 1,7 à 2,3   |
| Opération qui retire une image (registre relu et réécrit, vue réécrite)  | 28,7    | 23,8 à 35,4 |
| Opération qui ajoute une image                                           | 29,5    | 23,5 à 34,2 |

- **Aucun fichier réécrit** par un passage sans changement, avec une ou deux bibliothèques de 5 000 images : le
  registre n'est republié que si son empreinte diffère de celle du fichier d'ici, et le fichier
  d'un autre appareil n'est relu que si sa date ou sa taille change (ou s'il a moins de deux minutes).
- **Lectures d'un passage sans changement** : les repères (`decor.libraryMark`, quelques centaines d'octets), la vue
  (`decor.library`, 0,9 Mo à 5 000 images : relue pour voir si quelqu'un d'autre l'a écrite, une archive reprise ou
  une version d'avant) et la date de chaque `decor-library.enc`. Le registre (1,2 Mo de JSON) n'est pas lu. C'est
  la ligne « vérification » du second tableau, de l'ordre de 2 % d'un passage ; les fourchettes des passages sans
  changement se recouvrent d'un côté à l'autre.
- **Premier passage** après l'écriture : le registre est amorcé depuis la liste (dates à 0), puis publié une fois
  (+ 5 ms environ). Lire la bibliothèque d'un autre appareil coûte 40 à 70 ms, une fois par changement de son
  fichier.
- **Opération de l'interface** : chaque ajout, retrait ou renommage relit et réécrit le registre et la vue. Un import
  écrit au plus une fois par seconde : de l'ordre de 30 ms par seconde d'import à 5 000 images, sur l'écrivain de la base.

Ce que ces mesures ne couvrent pas : le partage réseau réel (dates à la seconde, client de synchronisation qui
recopie), l'application elle-même (la relecture de la liste après un passage passe par `settings_get`, 5 à 7 ms à
5 000 images selon la section #663), et une bibliothèque réunie bien au-delà du plafond (le registre grandit avec le
nombre d'images différentes jamais rangées, retraits compris).

### Import d'une sauvegarde Goodnotes (#559, 1er janvier 2027)

Sauvegarde **fabriquée** aux dimensions de celle de l'auteur (aucun carnet réel n'est lu) : 16 carnets, 4 dossiers,
3 129 pages, toutes sur un fond PDF, dont un carnet de 1 871 pages sur un PDF de 120 Mo (carnet de 126 Mo) ;
15 PDF distincts, dont un partagé par deux carnets ; 2 087 tracés (lus et comptés, pas repris). Les faux PDF sont
incompressibles, comme un vrai PDF déjà compressé ; les fichiers sont dans le cache du système (deuxième lecture).
Mac de l'auteur (Apple Silicon), build `--release`.

```bash
cargo run --release -p inkoi-core --example goodnotes_perf -- --generate <dossier>
/usr/bin/time -l target/release/examples/goodnotes_perf --run <dossier>
cargo run --release -p inkoi-sync --example goodnotes_vault -- <dossier>
```

| Mesure                                                                           | Valeur                                                       |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Import (16 carnets, 3 129 pages, 173 Mo de fonds)                                | 0,6 s                                                        |
| Pic de mémoire du processus (`maximum resident set size`)                        | 32 à 36 Mo                                                   |
| Écriture seule du carnet de 1 871 pages (une transaction)                        | 5,4 ms                                                       |
| Plus longue attente de l'écrivain pendant l'import                               | 9 à 11 ms                                                    |
| Écriture puis lecture d'une page pendant l'import (27 de chaque) : la plus lente | 3 à 9 ms, 0,2 à 0,4 ms                                       |
| Second import de la même sauvegarde (16 carnets laissés, rien d'écrit)           | 0,04 s                                                       |
| Base après l'import (sans le WAL) ; pièces jointes                               | 1,9 Mo ; 173 Mo (15 fichiers)                                |
| Archive « toutes mes données » : durée, poids                                    | 0,1 s ; 173 Mo                                               |
| Coffre, premier appareil, premier passage                                        | 1,5 s ; coffre de 174 Mo, 3 185 fichiers                     |
| Coffre, second appareil, premier passage                                         | 0,5 s ; 22 pages dont 16 carnets, 15 pièces jointes (173 Mo) |
| Coffre, passage sans changement (premier, second appareil)                       | < 0,01 s ; 0,06 s                                            |
| Pic de mémoire du passage du coffre (`goodnotes_vault`)                          | 569 Mo                                                       |

- **La sauvegarde n'est jamais lue en entier** : un carnet à la fois, copié dans un fichier temporaire du profil,
  effacé après lui ; les fonds passent par morceaux de 1 Mio (empreinte calculée en chemin). Le pic de mémoire ne
  dépend pas de la taille des carnets : 32 Mo avec un carnet de 126 Mo.
- **L'écrivain n'est tenu que pour écrire un carnet** (quelques millisecondes, même pour 1 871 pages) : lecture du
  carnet, des pages et copie des fonds se font sans lui ; l'interface écrit et lit pendant tout l'import.
- **Chemins chauds** : aucun changé. `--example perf` avant (`origin/main`) et après ce lot donne les mêmes temps,
  à la variation de mesure près (ouverture de la base 96,9 / 88,6 ms, enregistrement d'un document 10,8 / 10,9 ms,
  tracé enregistré dans un carnet 12,5 / 12,3 ms…).
- **Coffre** : les fonds partent en pièces jointes, un fichier chiffré chacun, et les carnets par leur journal (une
  entrée par page). Le pic de mémoire du passage vient du chiffrement d'une pièce jointe entière en mémoire
  (`engine.rs`, `seal_attachment` et `open_attachment` sur le fichier lu d'un bloc) : un fond de 120 Mo en demande
  plusieurs fois sa taille. Comportement d'avant ce lot, qui ne change pas le format du coffre.
