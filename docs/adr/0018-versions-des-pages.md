# 0018. Historique des versions des pages

- Statut : **accepté** (25 novembre 2026 ; proposé le même jour).
- Épique : V1 « Historique des versions » (`scripts/github/backlog.mjs`, [ROADMAP](../ROADMAP.md)).

## Constat

L'auteur demande de pouvoir **revenir à une version antérieure** d'une page ou d'un document : retrouver
le texte d'hier, annuler une mise en forme par l'IA acceptée trop vite, voir ce qu'une
synchronisation a changé. Aujourd'hui, Inkoi garde plusieurs choses proches, mais aucune ne le permet.

| Ce qui existe                                 | Ce que cela garde                                   | Pourquoi cela ne suffit pas                                                     |
| --------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| Annuler / rétablir de l'éditeur               | Les gestes de la séance en cours                    | Perdu à la fermeture de la page                                                 |
| État Yjs (`doc_states`, ADR 0005)             | L'état courant des documents, carnets et diagrammes | Le ramasse-miettes de Yjs efface le contenu supprimé : pas d'état passé         |
| Journal du coffre (`docs/SYNC-FORMAT.md` § 5) | Les mises à jour d'un appareil, puis un instantané  | Compacté au-delà de 64 mises à jour ; propre à chaque appareil ; pas de lecture |
| Corbeille (#81)                               | Le dernier état d'une page supprimée                | Seulement après suppression                                                     |
| Copie d'une saisie dépassée (`staleEdit`)     | Une saisie faite sur une version remplacée          | Cas particulier, crée une page                                                  |
| Sauvegarde d'avant migration (`backups/`)     | Toute la base, avant un changement de schéma        | Rare, globale, rien à restaurer page par page                                   |

Contraintes qui s'appliquent (CLAUDE.md, ADR 0003, 0005, 0007, 0012) :

- **aucune perte** : restaurer une version ne fait jamais disparaître l'état courant ;
- **tous les types de page** : documents, carnets, diagrammes (Yjs), bases (lignes dans `db_rows`), tableurs,
  projets, tableaux de bord, livres, portfolios, dossiers (titre et icône) ;
- **journal verrouillé** : une version d'une entrée scellée reste scellée, jamais lisible verrouillée, jamais
  envoyée à l'IA ni exposée par le serveur MCP ;
- **performances** (ADR 0007) : rien de visible à la frappe, un document de 2 000 blocs et une base de 20 000
  lignes compris ; aucun parcours de toutes les pages ;
- **synchronisation** (ADR 0005) : restaurer est une modification comme une autre, qui se fusionne sur les
  autres appareils ; on ne réécrit jamais l'histoire d'un document partagé.

## Options

|                        | A. Historique Yjs (ramasse-miettes coupé)             | B. Instantanés complets, dédupliqués par morceaux   | C. Chaîne de différences (deltas)                   |
| ---------------------- | ----------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------- |
| Types de page couverts | Documents, carnets, diagrammes seulement              | Tous                                                | Tous, avec un format de différence par type         |
| Restaurer              | Exact (`Snapshot` Yjs)                                | Exact : chaque version est complète                 | Rejouer la chaîne ; un maillon abîmé casse la suite |
| Place prise            | Croît sans fin : rien de supprimé n'est jamais libéré | Proportionnelle aux changements (morceaux partagés) | La plus faible                                      |
| Purger les anciennes   | Impossible sans réécrire le document                  | Supprimer la version, puis les morceaux orphelins   | Recalculer la chaîne                                |
| Effet sur le coffre    | Tous les appareils doivent couper le ramasse-miettes  | Aucun (local), coffre en option                     | Aucun (local)                                       |
| Complexité             | Faible pour Yjs, nulle pour le reste                  | Moyenne                                             | Élevée                                              |

## Décision : option B

Chaque version est un **instantané complet** de la page, découpé en **morceaux** rangés par leur empreinte.
Deux versions qui partagent un bloc, une ligne de base ou une page de carnet ne le stockent qu'une fois.
C'est le modèle de Git (objets adressés par leur contenu), sans chaîne de différences : chaque version se
relit seule, et une version abîmée n'entraîne pas les autres.

### 1. Modèle (cœur, migration en transaction après sauvegarde)

- `page_versions (id, page_id, created_at, origin, label, pinned, kind, schema, title, icon, meta, manifest,
bytes, hash)`, index `(page_id, created_at)` :
  - `origin` : `auto`, `manual`, `before-restore`, `before-ai`, `before-import`, `before-sync`, `before-convert` ; ajoutés depuis :
    `before-repair` (#638) et `from-archive` (#647 : contenu d'une archive dont la page importée a rejoint un état Yjs
    resté ici) ;
  - `label` : nom donné par l'utilisateur, avec `pinned` (une version nommée n'est jamais purgée seule) ;
  - `meta` : couverture, apparence, étiquettes, espace (`page_meta`), pour restaurer la page telle qu'elle était ;
  - `manifest` : liste ordonnée des empreintes des morceaux, compressée ;
  - `hash` : empreinte du manifeste, pour ne pas créer deux versions identiques à la suite.
- `version_chunks (hash, data, refs)` : morceaux compressés (deflate, `flate2`, déjà dans `inkoi-sync`) et
  comptés ; un morceau sans référence est supprimé avec la dernière version qui l'utilisait.
- Découpage par type :

  | Type de page                                                  | Morceau                                           |
  | ------------------------------------------------------------- | ------------------------------------------------- |
  | Document                                                      | Un bloc de premier niveau (JSON ProseMirror)      |
  | Base                                                          | Une ligne (`db_rows`) ; propriétés et vues à part |
  | Carnet                                                        | Une page du carnet (`notebook_pages`)             |
  | Diagramme, tableur, projet, tableau de bord, livre, portfolio | Le contenu entier                                 |

- Ni la recherche (FTS5), ni les tâches, ni les liens n'indexent les versions : seule la page courante compte.
- Pièces jointes : elles sont écrites une fois et jamais modifiées ; une version les cite par leur identifiant.
  Tout nettoyage futur des pièces jointes devra compter ces références.
- **Journal verrouillé** : les morceaux d'une entrée scellée sont scellés avec la clé du journal, comme la page
  (#111). Verrouillé, son historique se liste (dates) mais ne s'ouvre pas.

### 2. Quand une version est créée

- **Au fil de l'édition**, dans le chemin d'écriture du cœur (`update_page`, `save_doc`, écritures des lignes) :
  - à la première écriture d'une séance (rien depuis 10 minutes), la version d'**avant** la modification ;
  - puis au plus une toutes les 10 minutes tant que l'on écrit ;
  - jamais deux versions identiques de suite (`hash`).
- **Avant une opération risquée** : restauration, « Mettre en forme » ou « Traduire la page » par l'IA,
  acceptation de toutes les propositions d'une relecture, import par-dessus une page, conversion de type,
  migration de schéma du contenu, mise à jour reçue par la synchronisation qui retire beaucoup de contenu, ou
  une image tenue dans le contenu (page allégée sur un autre appareil, ADR 0020 § 4).
- **À la demande** : « Enregistrer une version… » (menu de la page, raccourci nommé), avec un nom ; elle est
  épinglée.

### 3. Conservation

Réglage par appareil (Réglages › Données), dans l'esprit de Time Machine :

- toutes les versions des dernières 24 heures ;
- une par heure sur 7 jours, une par jour sur 30 jours, une par semaine ensuite ;
- au-delà d'une durée choisie (3 mois, 1 an — par défaut —, toujours) : plus rien d'automatique ;
- les versions nommées ne sont jamais purgées seules ;
- un budget de place (par défaut 1 Go) : au-delà, les versions « avant une conversion » partent d'abord, puis
  les versions automatiques les plus anciennes, et Réglages › Données le signale (ordre décidé le 30 novembre
  2026, plus bas).

L'éclaircissement tourne au démarrage et en tâche de fond (comme le vidage de la corbeille), hors du fil de
l'interface. Une page mise à la corbeille garde ses versions ; supprimée définitivement, elle les emporte.

### 4. Restaurer sans perte

- Restaurer crée d'abord une version `before-restore` de l'état courant, puis **écrit la version choisie comme
  une modification ordinaire** :
  - documents, carnets, diagrammes : une transaction Yjs qui remplace le contenu courant par celui de la
    version. Les autres appareils la reçoivent et la fusionnent comme n'importe quelle saisie ;
  - bases : différence ligne à ligne (ajouts, retraits, cellules) : les identifiants de lignes, les relations, les
    tâches et les rétroliens restent cohérents ;
  - autres types : `update_page` avec le contenu de la version.
- Index (recherche, tâches, liens) mis à jour par le chemin d'écriture habituel.
- « **Restaurer comme copie** » crée une nouvelle page à côté, sans toucher l'originale.
- Plus tard : restaurer un seul bloc d'un document ou une seule ligne d'une base.

### 5. Interface

- Panneau ancrable **Versions** (à côté de Rétroliens) et entrée « Historique des versions » du menu de la page :
  - liste groupée par jour, virtualisée ;
  - chaque version avec son heure, son origine (icône et texte), son nom, l'appareil, et un résumé de taille
    (mots, lignes, pages).
- **Aperçu** en lecture seule dans la zone de la page, avec une barre : « Restaurer », « Restaurer comme copie »,
  « Comparer avec la version actuelle », « Nommer », « Fermer ».
- **Comparer** :
  - documents : blocs ajoutés, retirés ou modifiés, mots changés surlignés (jetons de thème `--ok`, `--error`) ;
  - bases : lignes ajoutées, retirées ou modifiées, colonnes changées ;
  - carnets : miniatures côte à côte ;
  - diagrammes : formes ajoutées ou retirées ;
  - autres types : résumé des champs changés.
- Tout au clavier, textes dans les trois langues, « réduire les animations » respecté, moteur de démonstration à
  jour.

### 6. Synchronisation

- **Étape 1 : historique local.** Chaque appareil garde ses versions ; le coffre ne change pas. Une mise à jour
  reçue d'un autre appareil peut créer une version `before-sync` : on peut annuler ce qu'un autre appareil a fait.
- **Étape 2 : versions nommées dans le coffre** (après la première livraison, V1.6). Les épingler sur un appareil les rendrait
  disponibles partout. Fichiers scellés `devices/<appareil>/versions/<nom>/<id>.enc`, écrits une fois. Format du
  coffre à décider : 2 si les anciens appareils ignorent ce dossier (§ 10 « Fichiers étrangers »), 3 sinon.

### 7. Performances (cibles ajoutées à l'ADR 0007)

| Opération                                                         | Cible                                 |
| ----------------------------------------------------------------- | ------------------------------------- |
| Version d'un document de 2 000 blocs (cœur, hors fil d'interface) | < 50 ms ; rien de visible à la frappe |
| Première version de la base de 20 000 lignes                      | < 300 ms                              |
| Version suivante après une cellule modifiée                       | < 30 ms (un seul morceau nouveau)     |
| Liste des versions d'une page                                     | < 16 ms                               |
| Aperçu d'une version d'un document de 2 000 blocs                 | < 200 ms                              |
| Place prise après une semaine d'édition type (jeu de référence)   | < 30 % de la base                     |

Mesures ajoutées à `examples/perf` et à `docs/PERFORMANCE.md`.

## Conséquences

- Une migration du cœur (deux tables), testée sur une base v0.1 réelle, précédée de la sauvegarde automatique.
- L'archive complète gagne une option « inclure l'historique des versions » (désactivée par défaut).
- Le journal verrouillé, l'IA et le serveur MCP ignorent les versions : seule la page courante est vue.
- Ce n'est pas un système de branches : pas de fusion entre deux versions, ni de comparaison entre deux appareils.

## Décisions prises à l'acceptation

1. **Conservation** : les durées proposées sont retenues par défaut (tout sur 24 h, une par heure sur 7 jours,
   une par jour sur 30 jours, une par semaine jusqu'à 1 an) avec un budget de 1 Go ; les deux restent réglables
   par appareil.
2. **Coffre** : les versions nommées voyageront dans le coffre, mais pas dans la première livraison. L'étape 1
   (historique local, V1.1 à V1.5) sort d'abord ; l'étape 2 suit en V1.6.
3. **Phase** : phase 7, juste après les widgets des tableaux de bord (C6.2), déjà engagés ; la suite des tableaux
   de bord passe après V1.1 à V1.4.

## Décision prise après le lot M1.5 de l'ADR 0020

« Alléger les pages » (ADR 0020 § 4) garde une version « avant une conversion » de chaque page allégée, et cette
version porte le contenu lourd de la page, images comprises. Mesuré à échelle réduite (budget de 20 Mo, 40 pages
ordinaires avec 6 versions chacune, puis 8 pages lourdes allégées) : le budget, qui retirait les versions les
plus anciennes d'abord, retirait les 240 versions des pages ordinaires avant de toucher aux 8 versions d'avant.
Alléger des pages lourdes coûtait donc leur historique aux autres pages.

Deux options ont été portées à l'auteur : sortir ces versions du budget, avec une durée propre, ou les y laisser
en les faisant partir les premières. L'auteur a retenu le 30 novembre 2026 la seconde, « dans le budget » :

- **Règle.** Au-delà du budget, les versions « avant une conversion » partent avant toute version d'une autre
  origine, les plus anciennes en premier ; l'historique des autres pages n'est touché qu'ensuite, comme avant.
  Une version nommée ne part jamais seule, quelle que soit son origine.
- **Avertissement.** Avant de commencer, l'action compare le poids du contenu des pages à faire, ce que pèseront
  au plus leurs versions d'avant, à ce qui reste du budget. Si la place manque, elle le dit et demande
  confirmation, pour une page seule comme pour toutes.
- **Compte rendu.** Après chaque page, les versions d'avant qui font dépasser le budget partent aussitôt, et le
  compte rendu de l'action dit combien ont dû partir. Les autres versions restent à l'entretien.
- **Coût accepté.** Au-delà du budget, les premières pages allégées n'ont plus de version d'avant : elles ne se
  rattrapent plus par l'historique. Leurs images, devenues des pièces jointes, ne sont pas en cause.

Même mesure avec cette règle : les 240 versions des pages ordinaires restent, 3 des 8 versions d'avant partent
pendant l'action, et l'entretien suivant n'a rien à retirer (`docs/PERFORMANCE.md`).

Reste hors de cette décision : rendre au disque la place libérée dans le fichier de la base, qui demande un
compactage que l'application ne lance jamais seule. Ce serait un lot à part.

## Mise en œuvre

### V1.1 : versions dans le cœur (25 novembre 2026)

`crates/inkoi-core/src/versions.rs`, migration après sauvegarde, testée sur la base v0.1 réelle. Écarts assumés
par rapport au §1, sans effet sur ce que l'on voit :

- **Morceaux rangés par page** (`version_chunks (page_id, hash, data)`) plutôt que comptés (`refs`) : créer une version
  n'écrit que ses morceaux nouveaux, sans toucher aux autres ; supprimer une version retire ceux qu'aucune autre version
  de la page n'utilise. Deux pages ne partagent donc pas un morceau identique ; la place gagnée serait faible.
- **Empreinte BLAKE3** (16 octets) plutôt que SHA-256 : aussi sûre pour cet usage, et plus rapide sur un
  processeur sans instructions SHA (version suivante de la base de 20 000 lignes sous 30 ms).
- **Manifeste binaire** (format, découpage, empreintes) sans compression ; **petits morceaux** (moins de 512 octets)
  rangés tels quels, les autres en deflate.
- **Forme stockée** : la version garde la page telle qu'elle est en base. Une entrée du journal est donc versionnée
  scellée. Quand une entrée est scellée, ses versions d'avant le sont à leur tour ; quand elle revient en clair (ou que
  le verrouillage est retiré), ses versions sont rouvertes, métadonnées comprises : aucun texte lisible ne reste dans la
  base, et rien n'est perdu avec la clé.
- Une page supprimée pour de bon emporte ses versions : après une suppression définitive de la corbeille, une
  suppression directe, ou une suppression reçue d'un autre appareil.

### V1.2 : versions automatiques et conservation (25 novembre 2026)

`crates/inkoi-core/src/versions/retention.rs`, `src-tauri/src/versions.rs`.

- **Versions automatiques** : l'écrivain de l'application (jamais les lecteurs, ni les tests ou la mesure) garde une
  version au plus toutes les 10 minutes de modification (contenu, titre, icône, ligne de base), en gardant l'état
  d'avant. Une page qui n'a jamais été modifiée n'en reçoit pas.
- **Avant les opérations risquées** : avant une mise à jour par import, avant une proposition de l'IA sur la page et
  avant « Tout accepter » ; avant une synchronisation qui réduit la page de plus de 40 % (à partir de 2 Ko).
- **Conservation** : une tâche de fond (30 s après le démarrage, puis toutes les 6 heures, page par page sur
  l'écrivain) éclaircit l'historique : tout sur 24 heures, une par heure sur 7 jours, une par jour sur 30 jours, une
  par semaine au-delà, rien après l'horizon (un an par défaut, ou « toujours »). Les versions nommées ne sont jamais
  retirées. Au-delà du budget (1 Go par défaut), les plus anciennes partent ; si les versions nommées suffisent à
  le dépasser, Réglages › Données le signale. Réglage `versions.retention` ; commande `versions_usage`.

### V1.3 : panneau Versions, aperçu et versions nommées (25 novembre 2026)

`src/features/versions/`, `src/store/versions.ts`.

- **Panneau Versions** (dock, à côté des Rétroliens ; menu de la page « Historique des versions », palette) : liste
  virtualisée groupée par jour, avec l'heure, l'origine (icône et texte), le nom et un résumé de taille (blocs, lignes
  ou pages : nombre de morceaux du manifeste, champ `parts` de `VersionSummary`, lu sans décoder les morceaux). ↑ ↓,
  Début et Fin passent d'une version à l'autre. Journal verrouillé : l'heure seulement, la version ne s'ouvre pas.
- **Aperçu** à la place de la page : rendu par l'export HTML dans un cadre isolé (`sandbox` vide, ni script ni
  éditeur), donc rien ne peut réécrire la page ; une base n'y montre que ses 500 premières lignes. Les pages sans
  export (dossier, portfolio, livre, tableau de bord, projet) montrent un message. Barre : version plus ancienne ou
  plus récente, « Nommer », « Supprimer » (confirmé), « Fermer » (ou Échap). « Restaurer » et « Restaurer comme
  copie » arrivent avec V1.4, « Comparer » avec V1.5.
- **« Enregistrer une version… »** (menu de la page, palette, raccourci `saveVersion`, Ctrl+Alt+S) : les sauvegardes
  en attente partent d'abord, puis la version est créée, avec un nom facultatif (nommée, elle est épinglée).
- Une seule machine pour l'instant (étape 1) : l'appareil n'est pas affiché.

### V1.4 : restaurer sans perte (25 novembre 2026)

`crates/inkoi-core/src/versions/restore.rs`, commandes `versions_restore` et `versions_restore_copy`.

- **Restaurer** : version `before-restore` de l'état courant, puis la version est écrite par `update_page` (titre,
  icône, couverture, contenu), le chemin d'écriture habituel : état Yjs aligné bloc par bloc pour un document, un
  carnet ou un diagramme (les autres appareils reçoivent une mise à jour Yjs et la fusionnent, sans copie en
  conflit), lignes d'une base écrites par leur identifiant (contenus riches et relations gardés), index (recherche,
  tâches, liens) mis à jour, entrée du journal rescellée. Étiquettes, apparence et description de la version
  reviennent aussi ; l'épinglage reste celui d'aujourd'hui. Une page qui a changé de type depuis refuse
  (`versionKindChanged`) : elle se restaure comme copie.
- **Restaurer comme copie** : nouvelle page juste après l'originale (même parent, même espace ; à la racine de son
  espace si l'originale est à la corbeille), titre donné par l'interface (« {titre} (version du {date}) »). Une
  entrée du journal ne se copie pas (`versionSealed`) : la copie sortirait du journal, en clair.
- **Interface** : boutons « Restaurer » et « Restaurer comme copie » de l'aperçu, sans confirmation (rien n'est
  perdu) ; la notification propose « Annuler », qui restaure la version gardée juste avant.

### V1.5 : comparer deux versions (25 novembre 2026)

`src/features/versions/compare.ts` (modèle pur, testé) et `CompareView.tsx`, bouton « Comparer avec la page » de
l'aperçu. La version est comparée à la page actuelle (complète : lignes et tracés compris), dans l'interface :
aucune nouvelle commande.

- **Documents** : blocs de premier niveau comparés par diff de séquence (préfixe et suffixe communs, puis plus longue
  sous-suite commune ; au-delà de 4 millions de cases, le milieu est montré retiré puis ajouté). Un bloc ajouté est
  rapproché du bloc retiré le plus semblable (même type, au moins 40 % de mots communs, sans croiser l'ordre) : c'est
  alors un bloc modifié, mots changés en `ins` / `del`. Les blocs inchangés sont regroupés (« 12 blocs inchangés »).
- **Bases** : lignes par identifiant (ajoutées, retirées, modifiées avec les colonnes changées, valeurs avant et
  après, contenu de fiche modifié), colonnes ajoutées, retirées ou renommées.
- **Carnets** : pages par identifiant, nombre de tracés, miniatures SVG côte à côte (en image, sans script).
- **Diagrammes** : formes et liaisons ajoutées, retirées ou modifiées. **Autres types** : parties du contenu changées.
- **Accessibilité** : chaque changement porte son libellé écrit (« Ajouté », « Retiré », « Modifié »), le résumé est
  annoncé (`role="status"`), le texte ajouté ou retiré est encadré pour le lecteur d'écran ; en contraste élevé les
  fonds teintés s'effacent, en couleurs forcées le trait suit `CanvasText`. Couleurs : jetons `--ok` et `--error`.
- Restaurer un seul bloc ou une seule ligne reste pour plus tard.

### V1.6 : versions nommées dans le coffre (26 novembre 2026)

`crates/inkoi-core/src/versions/transfer.rs`, `crates/inkoi-sync/src/versions.rs`, `docs/SYNC-FORMAT.md` § 11.

- **Format du coffre : 2, inchangé.** Un appareil plus ancien ignore le nouveau dossier
  `devices/<appareil>/versions/` : il n'en lit rien et n'y écrit rien, et le signale seulement dans ses « fichiers
  étrangers » (lecture seule) jusqu'à sa mise à jour. Le format 3 l'aurait obligé à refuser tout le coffre.
- **Ce qui part** : les versions nommées (épinglées) de l'appareil, sauf celles d'une entrée scellée du journal, telles
  qu'elles sont rangées (ligne et morceaux déjà compressés, vérifiés à l'arrivée) : aucune version n'est réassemblée,
  deux appareils gardent le même identifiant et la même date. Fichier écrit une fois, réécrit si le nom change,
  retiré si le nom est retiré ou la version supprimée ; reçue, une version reste sur l'appareil.
- **Pas de migration** : le suivi (versions publiées, reçues) est un réglage local, `sync.versions`.
