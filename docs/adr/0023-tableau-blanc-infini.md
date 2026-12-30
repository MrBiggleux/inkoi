# 0023. Tableau blanc infini : une vue à part

- Statut : **accepté** (7 décembre 2026 ; proposé le même jour), avec les onze réponses proposées : voir
  « Décisions prises à l'acceptation », en fin de fichier. **Amendement du § 2 accepté** en décembre 2026, après le
  prototype W1.0 : canevas maison gardé, zoom minimum à 2 %, mémoire des tuiles bornée, remèdes du rendu sur un
  poste lent gardés comme des options. **Deux amendements du § 4 acceptés** le 8 décembre 2026, après les constats du
  lot W1.1 : les objets qui ne sont pas des tracés vivent dans l'état de l'enveloppe, et la copie figée qu'un appareil
  resté en arrière republie n'apporte que ses métadonnées. **Troisième amendement du § 4 accepté** le 9 décembre 2026
  (#653) : un tableau est tenu en Yjs dès sa création, et la synchronisation ne l'amorce plus jamais. **Constat du
  17 décembre 2026** (#656, décision de l'auteur du 9 décembre 2026) : l'archive « toutes mes données » emporte les
  états Yjs des tableaux, et l'import les repose ; aucune décision de cette ADR n'en est changée. **Amendement de la
  décision 10 accepté** le 17 décembre 2026 (« Oui, tableau d'abord ») : le tableau blanc passe avant la suite de
  la reprise GoodNotes. **Constats du lot W1.2** (#620, 17 décembre 2026) : la vue, ses choix et ses mesures, en fin
  de fichier. **Constats du lot W1.3** (#621, 17 décembre 2026) : les objets, la règle « l'encre au-dessus des
  objets » et ce qu'elle change au § 3, à confirmer par l'auteur. **Constats du lot W1.4** (#622, 17 décembre 2026) : les connecteurs, le bout disparu dit par le cœur sans rien enregistrer, le dernier point connu réécrit
  avec ses objets, la bibliothèque de formes. **Constats du lot W1.7** (#625, 28 décembre 2026) : le bloc d'un
  document, une référence et rien d'autre, et ses six points, tranchés par l'auteur le même jour. **Amendement du § 7
  accepté** le 29 décembre 2026 (#704, « Accepter variante A ») : canevas sur toute la surface de la page, en-tête
  posé dessus, pas de couverture ; en fin de fichier, avec les **constats du lot W1.14**.
- Épique : aucune encore. Les lots du § 9 entreront à part dans `scripts/github/backlog.mjs` et la
  [ROADMAP](../ROADMAP.md), avec l'accord de l'auteur, sous un code libre (`W1` est proposé).
- Révise : l'ADR [0008](0008-bibliotheques-de-diagrammes.md) pour son tableau blanc (« React Flow pour tout, encre et
  formes maison pour le tableau blanc »). Le reste de 0008 (cartes mentales, flux, organigrammes, bloc diagramme)
  ne change pas. L'ADR 0008 porte la mention « révisée par 0023 » pour son tableau blanc et son plan B.
- Touche : un nouveau type de page, une table du cœur et sa migration, la corbeille, la synchronisation (états Yjs,
  journal), les versions, la recherche, les exports, le moteur de démonstration, le menu « Nouveau » et la page
  Diagramme (création du mode `board`). Lié aux ADR [0005](0005-synchronisation-crdt.md),
  [0006](0006-repartition-rust-typescript.md), [0007](0007-cibles-de-performance.md),
  [0018](0018-versions-des-pages.md), [0019](0019-coque-immersive.md), [0020](0020-images-en-pieces-jointes.md) et
  [0022](0022-taille-des-pages-de-carnet.md) (taille des pages de carnet, acceptée le 7 décembre 2026), qui prend
  le schéma 3 des carnets et le format 3 du journal.

## Constat

Le 7 décembre 2026, l'auteur a demandé « une vue Tableau blanc infini, sur lequel on pourrait venir dessiner,
ajouter des formes, coller des post-its… un peu comme ce que Microsoft Whiteboard pourrait proposer ». Interrogé, il
a choisi **une vue à part** plutôt que de compléter le tableau blanc qui existe déjà dans la page Diagramme.

Ce que fait le code aujourd'hui (relu le 7 décembre 2026, `main` à `0679862`) :

| Sujet                          | Aujourd'hui                                                                                                                                                                              | Où                                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Tableau blanc existant         | Un **mode** de la page Diagramme : `DiagramContent.mode = "board"`, formes libres (`note`, `container`, `text`, toute la bibliothèque) et calque `ink`                                   | `src/features/diagram/model.ts`, `board.ts`, `docs/formats/diagram.md`               |
| Moteur                         | React Flow (`@xyflow/react` 12.12.0, MIT) pour les formes ; zoom de 0,1 à 4 ; seules les formes à l'écran sont montées au-delà de 150                                                    | `DiagramEditor.tsx:1150-1186`                                                        |
| Encre du mode `board`          | Tracé en cours sur un canevas 2D (comme les carnets) ; **chaque tracé terminé est un `<path>` d'un seul SVG**, tous montés, à l'écran ou non ; encres `DRAWING_INKS`, celles des dessins | `BoardInk.tsx`, `StrokeLayer` ; `BoardBar.tsx`                                       |
| Outils du mode `board`         | Sélection, stylo, surligneur, gomme (tracé ou zone), lasso, formes reconnues ; ajout d'une note, d'un cadre, d'un texte                                                                  | `BoardBar.tsx`, `BoardInk.tsx`                                                       |
| Place des outils               | Deux rangées `.dg-toolbar` au-dessus du canevas (outils, puis style) ; commandes et mini-carte de React Flow sur le canevas                                                              | `DiagramEditor.tsx:1068-1135`, `:1186-1187`                                          |
| Création d'un tableau blanc    | Bouton « Commencer un tableau blanc » d'un diagramme vide, page ou bloc diagramme d'un document (même composant) ; le dossier de démonstration en crée un, la rétrospective `retroBoard` | `DiagramEditor.tsx:1248-1257`, `templates/seed.ts:288-292`, `diagram/samples.ts:179` |
| Enregistrement d'un diagramme  | Tout le contenu, à chaque changement (`usePageSaver`, 400 ms), encre comprise                                                                                                            | `DiagramEditor.tsx:1345`                                                             |
| Synchronisation d'un diagramme | Un seul état Yjs par page : `dgMeta`, `dgNodes`, `dgEdges` (une forme ou un connecteur = une valeur JSON), leurs ordres, `dgInk` (un élément par tracé)                                  | `crates/inkoi-core/src/ydiagram.rs:1-18`, `SYNC-FORMAT.md` § 5                       |
| Encre des carnets              | perfect-freehand, gomme par zone, lasso, formes reconnues, mesure de la latence ; fonctions pures, testées ; encres `INKS`                                                               | `src/features/ink/strokes.ts`, `eraser.ts`, `lasso.ts`, `shapes.ts`, `inkLatency.ts` |
| Objets des carnets             | Images (pièce jointe, placée par son centre) et zones de texte (coin haut gauche), 200 de chaque au plus par page ; la lecture borne aussi `x`, `y` et la largeur à la page              | `src/features/ink/pageObjects.ts` (`readImages`, `readTexts`)                        |
| Rangement des carnets          | Une ligne par page (`notebook_pages`), un état Yjs par page (`<carnet>#<page>`) : un tracé enregistré ne relit que sa page                                                               | `notebook_pages.rs:1-50`, `ynotebook.rs:1-48`                                        |
| Fusion d'un carnet             | Champs de la page au dernier écrivain, un par un : `images` et `texts` sont **chacun un seul champ** (toute la liste) ; un tracé modifié est retiré puis réinséré en entier              | `ynotebook.rs`                                                                       |
| Corbeille                      | Lit la ligne brute de `pages` et garde à part les lignes de base et les pages de carnet, que la cascade efface avec la page                                                              | `crates/inkoi-core/src/trash.rs:35-40`, `:104-105`, `:257-258`                       |
| Types de page                  | `PageKind` : dix types connus et `Unknown`, gardé tel quel en lecture seule ; l'interface n'en montre qu'un avertissement, sans aperçu                                                   | `crates/inkoi-core/src/model.rs:12-48`, `content.rs:318-362`, `app/ReadOnlyPage.tsx` |
| Recherche                      | Documents, bases et projets ; une **page** Diagramme n'est pas indexée (un **bloc** diagramme l'est, par son texte)                                                                      | `search.rs:91-97` et `:152`                                                          |
| Versions (ADR 0018)            | Morceaux : bloc d'un document, ligne d'une base, page d'un carnet ; le reste en un seul morceau                                                                                          | `versions.rs:733-760`                                                                |

Mesures de cette session (machine de la session, pas la machine de référence de l'ADR 0007) et chiffres repris de
[PERFORMANCE.md](../PERFORMANCE.md) :

| Mesure                                                                | Résultat                                                                        | Source                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------- |
| React Flow (canevas, fond, commandes, mini-carte), React à part       | 174 Ko minifiés, **56 Ko gzip** ; déjà chargé par la page Diagramme             | mesuré (rolldown, cette session)             |
| Excalidraw 0.18.1 (MIT), chargé à l'ouverture                         | 1 062 Ko minifiés, **338 Ko gzip** (6 morceaux)                                 | mesuré (rolldown, cette session)             |
| Excalidraw, tous les morceaux (Mermaid, KaTeX… chargés à la demande)  | 7,4 Mo minifiés, 2,4 Mo gzip, 161 morceaux                                      | mesuré                                       |
| Excalidraw, polices                                                   | 468 fichiers `woff2`, 13 Mo ; servies par `esm.sh` sauf `EXCALIDRAW_ASSET_PATH` | lu dans `dist/prod` du paquet                |
| Encre des carnets (perfect-freehand et `strokes.ts`)                  | 5,5 Ko minifiés, 2,4 Ko gzip                                                    | mesuré                                       |
| Latence du trait, carnet de démonstration                             | médiane 2,6 ms, 95 % 13,8 ms, max 17,6 ms                                       | PERFORMANCE.md, « Interface »                |
| Latence du trait, mode `board`                                        | outil branché (`DiagramEditor.tsx`, `latency.record`), aucun chiffre publié     | —                                            |
| Tracé enregistré dans un carnet synchronisé                           | 30 à 41 ms à froid, 28 à 41 ms à chaud : seul l'état de sa page (~250 tracés)   | PERFORMANCE.md, « Carnets… tracé par tracé » |
| Lecture complète d'un carnet de 50 000 tracés (SQL et JSON, sans Yjs) | 965 à 1 050 ms à froid                                                          | PERFORMANCE.md, « Cœur »                     |
| tldraw 5.7.0                                                          | toujours sous licence propriétaire (« SEE LICENSE IN LICENSE.md »)              | registre npm, cette session                  |

Deux faits tirés de ce relevé décident de la suite.

1. **Le tableau blanc d'aujourd'hui ne tient pas la taille d'un tableau infini.** Ses tracés sont tous montés dans
   un SVG, et son contenu entier part à chaque enregistrement et vit dans un seul état Yjs. Aucune mesure ne donne le
   coût d'un état Yjs de 20 000 tracés ; deux l'encadrent. Enregistrer un tracé dans un carnet relit l'état de sa
   page, environ 250 tracés, en 28 à 41 ms ; lire tout un carnet de 50 000 tracés, en SQL et en JSON, sans Yjs,
   prend 965 à 1 050 ms à froid. Un état 80 fois plus gros qu'une page coûterait, si le coût suit la taille,
   plusieurs centaines de millisecondes à chaque tracé (estimé, à mesurer au prototype). Les carnets ont résolu le
   même problème en découpant le contenu par page (#2, #109).
2. **L'encre est déjà le meilleur outil de dessin d'Inkoi**, et elle ne dépend pas de React Flow : le mode `board`
   réutilise `features/ink` et doit même reprendre la molette à React Flow quand un outil d'encre est actif
   (`BoardInk.tsx`, `onWheel`).

Contraintes qui s'appliquent (CLAUDE.md, ADR 0005 à 0007, 0018 à 0020, docs/UI.md) :

- **aucune perte** : les tableaux blancs existants restent ouverts et modifiables, rien n'est converti d'office ;
- **versions d'avant** : elles ne peuvent rien abîmer d'un tableau qu'elles ne savent pas lire ;
- **le cœur est la source de vérité** du rangement, des positions et de l'intégrité ; dessin, sélection et mise en
  page restent à l'interface (ADR 0006) ;
- **performances** : latence du trait sous 16 ms, aucune tâche longue au déplacement, enregistrement hors du fil de
  l'interface et du même ordre qu'un tracé de carnet ;
- **coque immersive** (ADR 0019) : une seule barre, pas de barre de plus au-dessus d'une page ;
- **aucune couleur en dur**, contraste élevé respecté, tout au clavier, zones de toucher de 44 px ;
- **local d'abord** : aucune ressource réseau, ni police ni script, pour ouvrir un tableau.

## Options

### Le moteur du canevas

|                                 | A. React Flow, comme le mode `board`                                         | B. Canevas maison sur l'encre des carnets                                                        | C. Excalidraw (plan B de l'ADR 0008)                                                  |
| ------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Licence                         | MIT (vérifié)                                                                | —                                                                                                | MIT (vérifié, 0.18.1)                                                                 |
| Latence du trait                | Même tracé en cours que les carnets ; outil de mesure branché, aucun chiffre | Même code que les carnets : 13,8 ms au 95ᵉ centile (mesuré, carnet de démo)                      | Son propre dessin à main levée ; non mesurée                                          |
| Tracés nombreux                 | Un `<path>` par tracé, tous dans le DOM (vérifié) ; à revoir en canevas      | Tuiles de canevas : seul ce qui est à l'écran se dessine (à écrire, estimé)                      | Rendu sur canevas, conçu pour cela (non mesuré ici)                                   |
| Objets nombreux                 | Formes hors écran démontées au-delà de 150 (vérifié)                         | Même principe, à écrire                                                                          | Pris en charge                                                                        |
| Thèmes, jetons, contraste élevé | Total : nœuds React et variables CSS (vérifié)                               | Total                                                                                            | Clair ou sombre, palette et style « croquis » à lui (ADR 0008, non revérifié)         |
| Clavier et accessibilité        | Clavier repris par Inkoi (`disableKeyboardA11y`, `onKeyDown`)                | Tout à écrire, sur le modèle du diagramme                                                        | Raccourcis et annonces à lui, hors des conventions d'Inkoi                            |
| Poids du lot                    | 56 Ko gzip, déjà chargé par les diagrammes (mesuré)                          | Encre : 2,4 Ko gzip (mesuré) ; canevas neuf : 30 à 60 Ko gzip (estimé ; prototype : 7,2 Ko, § 2) | 338 Ko gzip à l'ouverture, 2,4 Mo en tout, 13 Mo de polices (mesuré)                  |
| Hors ligne                      | Oui                                                                          | Oui                                                                                              | Polices sur un CDN par défaut ; à embarquer (`EXCALIDRAW_ASSET_PATH`)                 |
| Format et synchronisation       | Le nôtre                                                                     | Le nôtre                                                                                         | Le sien, à traduire dans les deux sens ; une seconde encre, différente de `InkStroke` |
| Ce qu'il apporte                | Poignées, connecteurs, mini-carte                                            | Une seule chaîne de rendu pour l'écran et les exports                                            | Tout un tableau blanc, prêt                                                           |
| Effort                          | Moyen à élevé : l'encre et le rangement sont à refaire de toute façon        | Élevé                                                                                            | Moyen pour l'afficher ; élevé pour les thèmes, la synchronisation et la conversion    |

**Excalidraw est écarté.** Son poids (six fois React Flow à l'ouverture, plus 13 Mo de polices à embarquer), sa
palette et son style à lui (contraires à la règle des couleurs) et sa seconde encre, à convertir dans les deux sens,
coûtent plus que ce qu'il apporte à un tableau pensé d'abord pour le stylet. **tldraw** reste écarté pour sa
licence.

Entre A et B, **aucune mesure ne départage encore** : ni la latence du trait ni la fluidité du mode `board` n'ont de
chiffre sur un grand tableau. Le choix se fait donc sur un prototype mesuré (§ 2), pas au jugé.

### Le rangement d'un tableau

|                              | Un seul contenu, un seul état Yjs (comme un diagramme)   | Une ligne et un état par objet | **Des régions du plan** (comme les pages d'un carnet)       |
| ---------------------------- | -------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------- |
| Enregistrer un tracé         | Tout le tableau relu (plusieurs centaines de ms, estimé) | Un objet                       | Une région                                                  |
| Ouvrir                       | Tout lire                                                | Toutes les lignes              | Les régions à l'écran, plus les bornes des autres           |
| États Yjs pour 22 000 objets | 1                                                        | 22 000                         | quelques centaines                                          |
| Objet qui change de région   | —                                                        | —                              | Retiré d'un état, ajouté à un autre (doublon possible, § 4) |
| Code existant à reprendre    | `ydiagram.rs`                                            | aucun                          | `notebook_pages.rs`, `ynotebook.rs`                         |

## Décision : un type de page « Tableau blanc », rangé par régions, sur un canevas maison à confirmer

### 1. Le type de page

- **`PageKind::Whiteboard`**, sérialisé `whiteboard`, ajouté à `PageKind::KNOWN` après `Diagram`. Nom « Tableau
  blanc » (EN « Whiteboard », SR « Tabla »), icône `Presentation` de lucide (présente dans la version 1.63.0
  installée), entrée dans « Nouveau » juste après Diagramme.
- **Une version d'avant** le lit comme un type inconnu : `PageKind::Unknown`, page gardée telle quelle, jamais
  réécrite (#94 ; `model.rs`, `content.rs:318-362`, `src/lib/pageKinds.ts`). Ce que voit l'utilisateur sur cet
  appareil est au § 4.

Ce que coûte un type de plus, couche par couche (relevé sur le commit qui a ajouté `dashboard`, le dernier type
ajouté) :

| Couche            | À faire                                                                                                                                                                                     | Fichiers                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modèle            | Variante, `as_str`, `parse`, `KNOWN`                                                                                                                                                        | `crates/inkoi-core/src/model.rs`                                                                                                                                                                     |
| Contenu           | Schéma courant et schéma vide (1), validation de la forme, lecture typée                                                                                                                    | `crates/inkoi-core/src/content.rs` (`current_schema`, `empty_schema`, `validate`, `PageContent::read`)                                                                                               |
| Rangement         | Table `whiteboard_regions` et sa migration (§ 3), page légère                                                                                                                               | nouveau module du cœur, sur le modèle de `notebook_pages.rs`                                                                                                                                         |
| Assemblage        | `get_page` rend le contenu entier (synchronisation, archive, exports), à côté de l'assemblage d'un carnet                                                                                   | `store.rs`, `notebook_pages.rs:123` (`assemble_notebook`)                                                                                                                                            |
| Corbeille         | Garder les régions à part, comme les lignes d'une base et les pages d'un carnet, que la cascade efface avec la page ; les restaurer. Essai : corbeille puis restauration, contenu identique | `crates/inkoi-core/src/trash.rs` (`stored_notebook_pages`, `restore_notebook_pages`)                                                                                                                 |
| Commandes         | Lecture des régions et écriture par objets (§ 3), nommées par domaine (`whiteboards_*`)                                                                                                     | `src-tauri/src/commands.rs`, `build.rs` (`COMMANDS`), `permissions/*.toml`                                                                                                                           |
| Contrat           | Deux méthodes de plus ; types générés                                                                                                                                                       | `src/lib/backend/index.ts`, `tauri.ts`, `ts_export.rs` → `src/lib/generated/core.ts`, `src/lib/types.ts`                                                                                             |
| Démonstration     | Mêmes règles, un tableau d'exemple pour les captures                                                                                                                                        | `src/lib/backend/demo.ts`                                                                                                                                                                            |
| Interface         | Icône, nom, « Nouveau », palette de commandes, dossiers, bibliothèque, vue chargée par `React.lazy`, page large                                                                             | `src/components/kinds.ts`, `src/app/NewPageMenu.tsx`, `CommandPalette.tsx`, `PageView.tsx` (`wide`), `src/features/folders/model.ts`, `src/features/library/model.ts`, `src/i18n/locales/*/pages.ts` |
| Aide et README    | Une entrée dans l'aide (trois langues) ; le type dans la liste des fonctions du README                                                                                                      | `src/help/{fr,en,sr}.ts`, `README.md`                                                                                                                                                                |
| Synchronisation   | États Yjs par région et leur aiguillage (§ 4), format du journal, attente de l'état à l'import                                                                                              | `ydoc.rs` (`reconcile_doc`, `apply_remote_doc`, `update_format`), nouveau `ywhiteboard.rs`, `crates/inkoi-sync/src/engine.rs:1086`                                                                   |
| Versions          | Un morceau par région, comme une page de carnet                                                                                                                                             | `crates/inkoi-core/src/versions.rs:733-760`, `versions/restore.rs`                                                                                                                                   |
| Recherche         | Texte des post-its, textes, formes, titres des cadres et étiquettes des connecteurs ; pas l'encre                                                                                           | `crates/inkoi-core/src/search.rs` (`extract`), `src/lib/searchText.ts` (démo)                                                                                                                        |
| Pièces jointes    | Images citées par leur identifiant ; la nouvelle table entre dans la liste des sources                                                                                                      | `crates/inkoi-core/src/citations.rs` (`SCANNED`, tenue par un essai)                                                                                                                                 |
| Exports           | PNG, SVG, PDF (§ 8)                                                                                                                                                                         | `src/features/export/index.ts` (`FORMATS`)                                                                                                                                                           |
| Archive           | `get_page` assemble, l'import range ; un type inconnu y est déjà gardé                                                                                                                      | `crates/inkoi-core/src/archive.rs`                                                                                                                                                                   |
| Essais et mesures | Type connu dans les essais des types ; un tableau de référence dans le générateur (§ 6)                                                                                                     | `src/lib/pageKinds.test.ts`, `crates/inkoi-core/examples/perf/`                                                                                                                                      |

### 2. Le moteur : un prototype mesuré d'abord

- **Retenu : B, le canevas maison** (décision 1), confirmé ou infirmé par le prototype W1.0 selon la règle
  ci-dessous. Le tableau est d'abord un support d'encre : il reprend tel quel le tracé, la
  gomme, le lasso, les formes reconnues et la mesure de latence des carnets. Une seule chaîne de rendu (tuiles de
  canevas pour l'encre, éléments HTML pour les objets à l'écran) sert l'écran et les exports. Ce que React Flow
  apporte (poignées, routage des connecteurs, mise en page) sert les diagrammes, pas un tableau blanc.
- **Mais le premier lot est un prototype**, dans le moteur de démonstration seulement, sans rien enregistrer : un
  canevas maison minimal (déplacement, zoom, encre en tuiles, post-its montés seulement à l'écran), et le mode
  `board` actuel chargé avec le même tableau de référence (§ 6).
- **Mesures** : latence du trait (outil existant, `inkLatency.ts`, déjà branché sur les deux), images par seconde et
  tâches longues pendant le déplacement et le zoom, temps d'ouverture, mémoire de la WebView, poids du lot. Les
  chiffres du mode `board` entrent dans PERFORMANCE.md, qui n'en a pas.
- **Règle de choix** : B si le prototype tient les cibles du § 6. Sinon, A avec l'encre passée en tuiles de canevas
  si le mode `board` les tient une fois ce changement fait. Si aucun ne les tient, l'ADR est amendée avant d'aller
  plus loin. Excalidraw n'est pas réexaminé, sauf changement de poids ou de licence.
- Le résultat amende ce paragraphe, chiffres à l'appui, avant le lot suivant.

#### Résultat du prototype W1.0 (#618, 7 décembre 2026)

Mesures prises avec le même script (`spikes/whiteboard/measure.mjs`) dans le moteur de démonstration (build de
production, `vite preview`, fenêtre de 1 280 × 800), trois passages par moteur, sur deux machines :

- **Conteneur Linux** (session de la PR) : Xeon 2,3 GHz, 4 cœurs, 15 Go, sans GPU ni écran, densité 1. Chromium 158
  sans interface, en rendu logiciel (WebGL annonce SwiftShader), et WebKit 26.6 de Playwright (portage WebKitGTK).
- **Mac** (relecture locale de la PR) : Apple M4 Pro, 14 cœurs, 48 Go, macOS 27.3, densité 2. Trois jeux :
  - Chromium 153 (« headless shell ») **avec le GPU**, lancé avec `--use-angle=metal` (WebGL annonce « ANGLE Metal
    Renderer: Apple M4 Pro ») ;
  - le même Chromium **en rendu logiciel**, son réglage par défaut sans interface sur un Mac (WebGL annonce
    SwiftShader) ;
  - WebKit 27.2 de Playwright, le WebKit de macOS mais pas WKWebView. WebGL y annonce « Apple GPU », un nom que
    WebKit masque : l'usage du GPU pour composer la page n'est pas vérifié.

Aucune n'a de stylet ni d'écran, et aucune n'est la WebView de Tauri. « Sans encre » : le mode `board` avec le même
tableau, moins ses 20 000 tracés, soit ce qui resterait de React Flow une fois l'encre passée en tuiles. C'est une
borne basse de l'option A, puisque les tuiles n'y sont pas. Méthode, détail et trace du compositeur :
[PERFORMANCE.md](../PERFORMANCE.md), « Tableau blanc : prototype W1.0 » ; prototype et script :
`src/features/whiteboard/prototype/`, `spikes/whiteboard/`.

**Canevas maison**

| Mesure (cible du § 6)                        | Mac, Chromium avec GPU                                            | Mac, Chromium logiciel | Mac, WebKit                     | Conteneur, Chromium logiciel | Conteneur, WebKit          |
| -------------------------------------------- | ----------------------------------------------------------------- | ---------------------- | ------------------------------- | ---------------------------- | -------------------------- |
| Ouverture, premier rendu (< 400 ms)          | 33 ms (vue peinte 49–50)                                          | 29–33 ms (45–50)       | 33 ms (49–51)                   | 50–53 ms (59–66)             | 118–192 ms (1 144 à froid) |
| Déplacement : intervalle p95, images > 50 ms | 16,7–16,8 ms, 0                                                   | 16,7–16,8 ms, 0        | 19 ms, 0                        | 16,7–16,8 ms, 0              | 22–27 ms, 0–2              |
| Zoom : intervalle p95, images > 50 ms        | 16,7–16,8 ms ; 0, 0 et **1** (67 ms, sans tâche longue)           | 16,8 ms, 0             | 19–20 ms, **0 à 1** (max 31–55) | 16,7–16,8 ms, 0              | 93–121 ms, 13–23           |
| « Tout afficher » (< 200 ms)                 | 38–55 ms                                                          | 130–132 ms             | 74 ms                           | 85–114 ms                    | 293–412 ms                 |
| Latence du trait, médiane / p95 (< 16 ms)    | 3,6–3,7 / 6,4–6,7 ms sur deux passages, **18,5** sur le troisième | 4,9–5 / 6,7–7,1 ms     | 8–9 / **16–17 ms**              | 2,6–3,3 / 17,3–17,6 ms       | 7–10 / 17–21 ms            |
| Traitement d'un point, p95                   | 0,6 ms                                                            | 0,2 ms                 | 1 ms                            | 0,6 ms                       | 1 ms                       |
| Compositeur, images perdues au zoom          | 0 à 3 %                                                           | 11 à 15 %              | non mesuré                      | 31 %                         | non mesuré                 |
| Tas JavaScript, tuiles                       | 54–60 Mo, plus 96 Mo                                              | 60 Mo, plus 96 Mo      | non mesuré                      | 60 Mo, plus 90 Mo            | non mesuré, 90 Mo          |

**Mode `board` (React Flow)**, avec son encre en SVG puis sans encre

| Mesure (cible du § 6)                        | Mac, Chromium avec GPU                                 | Mac, Chromium logiciel              | Mac, WebKit                      | Conteneur, Chromium logiciel             | Conteneur, WebKit                       |
| -------------------------------------------- | ------------------------------------------------------ | ----------------------------------- | -------------------------------- | ---------------------------------------- | --------------------------------------- |
| Ouverture, premier rendu (< 400 ms)          | 1 573–1 598 ms ; sans encre 182–202 ms                 | 1 616–1 700 ms ; sans encre 189–192 | 1 973–2 035 ; sans encre 397–404 | 5 280–5 432 ; sans encre 623–657         | 6 270–6 986 ; sans encre 1 245–1 299    |
| Déplacement : intervalle p95, images > 50 ms | 16,7–16,8 ms, 0 à 1 ; sans encre 0                     | 16,7–16,8 ms, 0 ; sans encre 0      | 19 ms, 7 ; sans encre 18 ms, 0   | 16,8 ms, 2–3 ; sans encre 0              | 46–55 ms, 13–19 ; sans encre 48 ms, 4–7 |
| Zoom : intervalle p95, images > 50 ms        | 16,7 ms, 0 ; sans encre 0                              | 16,8 ms, 0 ; sans encre 0           | 18–19 ms, 0 ; sans encre 0       | 16,7–16,8 ms, 0 ; sans encre 0           | 59–69 ms, 20–26 ; sans encre 5          |
| « Tout afficher » (< 200 ms)                 | **tableau incomplet** (zoom bloqué à 10 %)             | idem                                | idem                             | idem                                     | idem                                    |
| Latence du trait, p95 (< 16 ms)              | 5,8–14,5 ms ; sans encre 6,5–11 ms                     | 6,5–7 ms ; sans encre 6,6–7,2 ms    | 17 ms ; sans encre 16–17         | 14,6–16,4 ms ; sans encre 10,4–16,9      | 16 ms ; sans encre 16 ms                |
| Nœuds du DOM / tas JavaScript                | 22 513 / 225 Mo à 1,1 Go ; sans encre 2 513 / 92–97 Mo | 22 513 / 842 Mo ; sans encre 97 Mo  | 22 513 / non mesuré              | 22 513 / 254 à 588 Mo ; sans encre 97 Mo | 22 513 / non mesuré                     |

Poids gzip ajouté au lot : 7,2 Ko pour le canevas maison, 96,0 Ko pour le mode `board` (déjà chargé par la page
Diagramme). Le canevas maison garde 353 nœuds dans le DOM partout.

**Lire WebKit** : `performance.now()` y est arrondi à la milliseconde, et le plancher mesuré sur le Mac est de 17 à
19 ms par image, même pour le mode `board` sans encre. Un 95ᵉ centile de 19 ms y est le plancher de la mesure, pas un
retard ; la latence de 16 à 17 ms est la même dans les deux moteurs.

Ce que disent ces chiffres :

- **Sur le Mac, le canevas maison tient presque toutes les cibles dans les trois jeux**, avec ces écarts, écrits
  tels quels :
  - Chromium avec GPU : les cibles sont tenues sur deux passages sur trois ; le troisième a une image de 67 ms au zoom,
    sans tâche longue, et une latence au 95ᵉ centile de 18,5 ms ;
  - Chromium en rendu logiciel : toutes les cibles sont tenues, mais le compositeur perd 11 à 15 % des images au zoom
    (0 à 3 % avec le GPU, sur la même machine) ;
  - WebKit : deux écarts au plancher de la mesure, partagés par le mode `board` (0 à 1 image de plus de 50 ms au
    zoom, latence de 16 à 17 ms).
- **Sur le conteneur, il ne les tient pas dans WebKit** (zoom à 93–121 ms au 95ᵉ centile, « tout afficher » à 293–412
  ms), et le compositeur de Chromium perd un tiers des images, dans les deux moteurs. Le zoom lent de WebKit y vient
  de la couche HTML des objets : couche cachée, il tombe à 26–29 ms ; encre cachée, il ne change pas.
- **L'écart entre les deux machines n'a pas de cause unique établie.** Le Mac en rendu logiciel tient lui aussi les
  cibles : l'écart vient au moins autant du processeur (Xeon 2,3 GHz à 4 cœurs contre M4 Pro) que du GPU, et pour
  WebKit du portage (WebKitGTK contre WebKit de macOS). Aucune mesure ne les sépare. Seul effet isolé du GPU : sur le
  Mac, il fait passer les images perdues par le compositeur au zoom de 11–15 % à 0–3 %.
- **Le mode `board` ne tient l'ouverture sur aucune machine** avec son encre en SVG (1,6 à 2,0 s sur le Mac, 5,3 à
  7,0 s sur le conteneur), et ne peut jamais tout afficher : son zoom s'arrête à 10 %, où le tableau de référence
  n'entre pas. **Sans encre, sur le Mac, il tient le déplacement et le zoom** et s'ouvre en 182 à 202 ms dans Chromium,
  397 à 404 ms dans WebKit : à la cible avant même d'y ajouter les tuiles de l'encre.
- **Ce qui sépare encore A de B** : l'ouverture (33 ms avec les 20 000 tracés, contre 182 à 404 ms sans aucun), le
  DOM (353 nœuds contre 2 513), la mémoire (54 à 60 Mo de tas plus 96 Mo de tuiles, contre 92 à 97 Mo sans encre et
  225 Mo à 1,1 Go avec), le zoom minimum de 10 %, et le poids (7,2 Ko contre 96 Ko).
- **La latence du trait** ne départage pas les moteurs sur une même machine : le tracé coûte 0,2 à 1 ms par point, le
  reste est l'attente de l'image suivante, et les deux moteurs varient d'un passage à l'autre (jusqu'à 18,5 ms pour
  le canevas, 14,5 ms pour `board`, dans Chromium avec GPU).
- **Mémoire des tuiles** : à densité 2, une tuile pèse 1 Mo, et « tout afficher » atteint le plafond de 96 Mo. Au
  plafond, chaque image oublie les tuiles les moins récemment vues, hors de celles de la vue en cours, toujours
  gardées. Revenir sur une zone oubliée la fait repeindre, dans le budget de 8 ms par image, derrière une tuile d'un
  autre palier quand il en reste une, ou un vide sinon ; ce coût de retour n'est pas mesuré. La vue en cours compte
  de 20 à 88 tuiles à 1 280 × 800 (une tuile fait de 128 à 256 px à l'écran selon le zoom), soit jusqu'à 88 Mo à
  densité 2 : le plafond ne laisse alors presque rien en réserve, et il doit suivre la densité.
- Le tableau de référence (40 960 × 30 720 unités) ne tient pas dans 1 280 × 800 à 5 %, le plus petit zoom du § 6 :
  « tout afficher » demande 2,3 %. Le prototype descend à 2 %.

**Quelle machine ressemble aux postes visés ?** Aucune des deux. Le M4 Pro est un poste rapide, pas un poste moyen ; le
conteneur est un pire cas (serveur lent, sans GPU). Il manque une machine modeste avec GPU, par exemple un portable
Windows et sa WebView2 (voir « Ce qui n'a pas été vérifié »).

**Règle de choix appliquée mot pour mot.**

- Mac : « B si le prototype tient les cibles du § 6 ». Dans Chromium avec GPU, **B tient les cibles sur deux passages
  sur trois** ; le troisième a une image de 67 ms au zoom et une latence au 95ᵉ centile de 18,5 ms. Dans Chromium en
  rendu logiciel, B tient toutes les cibles. Dans WebKit, B les tient à deux écarts près, au plancher de la mesure et
  partagés par le mode `board`.
- Conteneur : « B si le prototype tient les cibles du § 6 » : non (WebKit ne tient ni le déplacement, ni le zoom, ni
  « tout afficher », ni la latence ; Chromium dépasse la latence de 1,3 à 1,6 ms). « Sinon, A avec l'encre passée en
  tuiles de canevas si le mode `board` les tient une fois ce changement fait » : non, même sans encre (ouverture de
  0,6 à 1,3 s, tableau incomplet). « Si aucun ne les tient, l'ADR est amendée avant d'aller plus loin » : ce serait
  le cas sur une telle machine.
- Partout, A ne tient pas « tout afficher » tant que son zoom s'arrête à 10 %, ni l'ouverture avec son encre en SVG.

**Conclusion** : B, le canevas maison, est le seul des deux qui tient ou frôle les cibles, sur un poste rapide, avec ou
sans GPU. Les chiffres ne disent pas ce qu'il en est sur un poste modeste ; ils ne tranchent pas seuls contre A sur le
Mac, où le mode `board` sans encre tient la fluidité, mais le départagent par l'ouverture, le DOM, la mémoire, le zoom
minimum et le poids.

**Amendement accepté** (proposé le 7 décembre 2026 par le lot W1.0 ; point 4 tranché par l'auteur le même jour ;
le § 6 est aligné sur les points 2 et 3) :

1. Garder B, le canevas maison.
2. Abaisser le zoom minimum du § 6 de 5 % à 2 %, pour que « tout afficher » montre le tableau de référence.
3. Borner la mémoire des tuiles selon la plateforme et la densité (96 Mo atteints à densité 2, jusqu'à 88 Mo pour la
   seule vue en cours), avec le comportement au plafond décrit plus haut, et mesurer le coût d'un retour sur une zone
   oubliée.
4. Deux remèdes au coût du rendu sur un poste lent, gardés comme des **options** (décision de l'auteur, voir plus
   bas) :
   - dessiner les objets dans les tuiles pendant un geste de zoom, les éléments HTML et leurs ombres au repos ;
   - poser les tuiles comme des calques que le compositeur déplace (un élément transformé par tuile, ou un
     `OffscreenCanvas` dans un worker), au lieu de recomposer un canevas plein écran à chaque image.

   **Décision de l'auteur** (7 décembre 2026, « Des options ») : ce sont des options, pas des préalables du lot
   W1.2. Sur un poste rapide, avec ou sans GPU, le coût n'apparaît pas ; il reste à savoir ce qu'il en est sur un
   poste modeste, et on ne les prend que si une vraie WebView ou un tel poste les demande (point 5). **Lecture
   écartée** : des préalables. Elle s'appuyait sur le conteneur, qui montre ce coût (zoom de WebKit à 93–121 ms, un
   tiers des images perdues), et sur le M4 Pro, qui perd 11 à 15 % des images au zoom à densité 2 en rendu
   logiciel ; les postes sans GPU ou modestes existent (machines virtuelles, WebKitGTK en rendu logiciel).

5. Juger la latence et les 60 images par seconde dans l'application, au stylet ou au pavé, dans WKWebView et
   WebView2, et sur un poste modeste avec GPU, avant de déclarer les cibles tenues (la latence s'affiche dans le
   prototype ; `node measure.mjs --headed --dpr 2`, et `--args "--use-angle=metal"` pour Chromium sur un Mac).

Les cibles du § 6 paraissent tenables sur un poste rapide : ouverture et « tout afficher » le sont dans tous les jeux
du Mac, déplacement et zoom à une image près, la latence à un passage près dans Chromium et à la milliseconde près
dans WebKit. Sur un poste lent sans GPU, le zoom à 60 images par seconde dans WebKit ne l'est pas. L'ADR 0007 n'est
pas amendée ici.

Ce que le prototype simplifie : les objets sont des boîtes HTML sans édition, sélection ni poignées ; les connecteurs
sont des segments droits ; les images sont des aplats gris ; l'encre se dessine au stylo seul (ni gomme, ni lasso,
ni formes reconnues) et rien n'est enregistré (pas de Yjs, pas de cœur Rust) ; les régions sont calculées dans
l'interface au chargement ; les tracés sont des « mots » de 16 à 32 points, plus réguliers qu'une vraie écriture ; de
loin, les tracés trop fins sont des lignes groupées par encre et les objets des aplats.

### 3. Le format enregistré

**`WhiteboardContent`, schéma 1**, documenté au lot W1.1 dans `docs/formats/whiteboard.md`. C'est la forme
d'échange : celle de `get_page`, de l'archive, de la corbeille, des versions et des exports.

```jsonc
{
  "schema": 1,
  "background": "dots", // none, dots, grid, lines
  "items": [
    // Tracé : un `InkStroke`, plus le type et la place dans l'empilement.
    {
      "id": "s1",
      "type": "stroke",
      "z": "a0",
      "tool": "pen",
      "color": "currentColor",
      "size": 3,
      "points": [{ "x": 120, "y": 80, "p": 0.5 }],
    },
    // Post-it : coin haut gauche, taille, teinte du thème.
    {
      "id": "n1",
      "type": "note",
      "z": "a1",
      "x": 0,
      "y": 0,
      "width": 200,
      "height": 200,
      "rotate": 0,
      "hue": "yellow",
      "text": "Idée",
      "fontSize": 20,
      "bold": false,
    },
    // Forme : un identifiant de la bibliothèque des diagrammes (`library.ts`), contour et remplissage.
    {
      "id": "f1",
      "type": "shape",
      "z": "a2",
      "shape": "rounded",
      "x": 300,
      "y": 0,
      "width": 160,
      "height": 90,
      "rotate": 0,
      "hue": "blue",
      "fill": true,
      "text": "",
      "bold": false,
    },
    // Texte libre : coin haut gauche, grandit vers le bas ; sa hauteur se mesure à l'affichage.
    {
      "id": "t1",
      "type": "text",
      "z": "a3",
      "x": 0,
      "y": 260,
      "width": 420,
      "text": "…",
      "fontSize": 24,
      "font": "inter",
      "hue": null,
      "rotate": 0,
      "bold": false,
    },
    // Image : une pièce jointe (ADR 0020), placée par son centre comme dans un carnet.
    {
      "id": "i1",
      "type": "image",
      "z": "a4",
      "ref": "<uuid>.jpg",
      "x": 640,
      "y": 120,
      "width": 400,
      "ratio": 0.75,
      "rotate": 0,
    },
    // Cadre : un rectangle titré ; il ne possède rien, son contenu se lit à la position.
    {
      "id": "c1",
      "type": "frame",
      "z": "a5",
      "x": -40,
      "y": -40,
      "width": 1600,
      "height": 900,
      "title": "Atelier",
      "hue": null,
    },
    // Connecteur : entre deux objets ; `point` est la dernière position connue de chaque bout.
    {
      "id": "k1",
      "type": "connector",
      "z": "a6",
      "from": { "item": "n1", "side": "right", "point": { "x": 200, "y": 100 } },
      "to": { "item": "f1", "point": { "x": 300, "y": 45 } },
      "path": "curve",
      "arrow": "end",
      "dashed": false,
      "hue": null,
      "label": "",
    },
  ],
}
```

- **Repère** : une unité vaut un pixel CSS au zoom 100 %, `y` vers le bas, l'origine au centre d'un tableau neuf.
  C'est le repère du canevas des diagrammes : la conversion du § 5 ne recalcule aucune coordonnée.
- **Empilement** : chaque objet porte `z`, une clé d'ordre fractionnaire (texte, comparé comme tel ; égalité
  départagée par l'identifiant). Il n'y a pas de liste d'ordre commune : deux appareils qui ajoutent un objet chacun
  ne se disputent rien. **Le cœur calcule la clé** (ADR 0006, il tient les positions) : l'interface demande une
  place (« tout devant », « tout derrière », « au-dessus de tel objet »), le cœur écrit la clé, en vérifie la forme et
  la rend. L'interface montre l'ordre attendu en attendant la réponse.
- **Couleurs** : les teintes du thème (`DiagramHue`, `--hue-*`) pour les post-its, formes, cadres et connecteurs,
  comme les diagrammes ; `DRAWING_INKS` (palette des dessins et du mode `board`), `HIGHLIGHTERS` et `currentColor`
  pour l'encre (`contentColors.ts`). Les carnets, eux, ont `INKS` : le choix de la palette du tableau entre les deux
  se fait au lot W1.2, sans couleur nouvelle. En contraste élevé, les teintes s'effacent. Les exports passent par
  `DIAGRAM_PRINT` et `PRINT_INK`.
- **Gras** : `bold`, facultatif, sur les post-its, formes et textes, comme `style.bold` des formes d'un diagramme.
- **Ce qui n'est pas dans le contenu** : la dernière vue (position et zoom). Elle est propre à chaque appareil,
  gardée localement : se déplacer n'écrit rien, ne crée pas de version et ne part pas au coffre. C'est un écart
  volontaire au diagramme, qui synchronise son `viewport` (décision 9).
- **Rien de perdu** : un objet d'un type inconnu, ou un champ inconnu, est gardé tel quel. Un objet inconnu qui a
  `x`, `y`, `width` et `height` se dessine comme une boîte en pointillés, aux jetons du thème (`--text-muted`) ;
  sinon il n'est pas dessiné. Aucun outil de cette version ne le modifie ni ne le supprime, sauf une suppression
  explicite de sa boîte.
- **Lecture** : les lecteurs du tableau sont les siens. Ceux des carnets (`readImages`, `readTexts`) bornent
  positions et largeurs à une page : seules les transformations de `pageObjects.ts` et de `lasso.ts` se reprennent.
- **Évolution** : un champ facultatif ou un type d'objet nouveau garde le schéma 1. Un changement de sens d'un champ
  passe au schéma 2, que les versions d'avant ouvrent en lecture seule.
- **Ce que demandera un schéma 2** (relevé au second tour du lot W1.1) : tant qu'une version ne sait pas écrire le
  schéma d'un tableau, ses états avancent avec les journaux reçus et sa table ne bouge pas (`whiteboard_absorbs`
  est faux). Après la mise à jour, la table est donc en retard sur des états qu'elle n'a jamais absorbés, alors que
  la réception d'un journal de l'enveloppe ne réécrit que les régions de la différence entre l'état d'avant et
  celui d'après (`refresh_whiteboard_envelope`), en supposant que la table avait absorbé l'état d'avant. Le lot qui
  ajoutera le schéma 2 devra remettre la table au niveau de **tous** ses états la première fois que la version
  sait l'écrire (à l'ouverture de la base, avant toute écriture et avant le premier journal reçu), comme au retour
  de la corbeille (`absorb_whiteboard_states`, sans état d'avant : chaque région comparée à ses états). Aucun
  chemin n'y mène dans ce lot : il n'existe qu'un schéma.

**Rangement dans la base** (migration d'ajout seul, en transaction, précédée d'une sauvegarde, essayée sur la base
v0.1) :

- `pages.content` garde l'**enveloppe** : `schema`, `background`, champs inconnus, et dans `items` les **cadres et
  les connecteurs**, peu nombreux, lus à l'ouverture (un connecteur dépend d'objets d'autres régions ; les cadres
  font le plan du tableau) ;
- **table `whiteboard_regions`** : `(board_id, rx, ry)` en clé, le nombre d'objets, les bornes de ce qu'elle
  contient (quatre nombres) et ses objets (JSON). Une région est un carré de 2 048 unités ;
- **où se range un objet**, par une règle que le cœur calcule sur les champs enregistrés, sans mesurer de texte :

  | Objet             | Région de…                                                 | Bornes de la région                                       |
  | ----------------- | ---------------------------------------------------------- | --------------------------------------------------------- |
  | Tracé             | centre de la boîte de ses points, épaisseur comprise       | exactes                                                   |
  | Post-it, forme    | centre de sa boîte (`x`, `y`, `width`, `height`)           | exactes, rotation comprise                                |
  | Image             | son centre (`x`, `y`), hauteur `width × ratio`             | exactes, rotation comprise                                |
  | Texte             | son coin haut gauche                                       | approchées : une ligne de haut (`fontSize × 1,3`)         |
  | Cadre, connecteur | aucune : dans l'enveloppe                                  | celles du cadre ; un connecteur n'entre dans aucune borne |
  | Objet inconnu     | centre de sa boîte s'il en a une, sinon la région `(0, 0)` | sa boîte s'il en a une                                    |

  Un texte plus haut qu'une ligne dépasse les bornes de sa région : la vue lit toujours une couronne de régions
  autour de l'écran, ce qui couvre un texte de moins de 2 048 unités de haut ; au-delà, il apparaît quand sa région
  entre dans la couronne ;

- **ouvrir** lit l'enveloppe et les bornes de toutes les régions, pas leurs objets (page légère, comme un carnet) ;
  les régions à l'écran et leur couronne se lisent ensuite (`whiteboards_regions`) ;
- **écrire** envoie les objets ajoutés ou changés, les identifiants retirés et les places demandées
  (`whiteboards_write`) ; le cœur range, calcule les clés `z`, ne réécrit que les régions touchées et tient leurs
  bornes. Un objet qui change de région en change dans la même transaction ;
- **connecteur dont un bout disparaît** (supprimé ici ou sur un autre appareil) : il est gardé et dessiné jusqu'au
  dernier point connu de ce bout (`point`, réécrit à chaque écriture du connecteur), en pointillés, sélectionnable et
  supprimable. Rien ne le supprime d'office. Les deux bouts disparus, il reste entre ses deux points ;
- **bornes du plan** : ±1 000 000 unités sur chaque axe, près de 1 000 régions par axe, sans nombre qui perde sa
  précision. Une **écriture de l'interface** au-delà est refusée par le cœur (une erreur structurée de plus, traduite
  dans les trois langues) ; l'interface arrête le déplacement au bord avant d'écrire. Un objet **reçu** au-delà
  (synchronisation, archive, version restaurée, corbeille) est gardé tel quel, jamais réécrit : il se range dans la
  région du bord (seule la clé de rangement est bornée, pas la donnée), il se dessine où il est et « tout afficher »
  le montre ;
- **le cœur ne fait aucune géométrie d'affichage** (ADR 0006) : la règle de rangement ci-dessus est une règle de
  stockage, sur des nombres enregistrés.

### 4. Synchronisation, fusion et versions

- **Un état Yjs du tableau pour l'enveloppe, et un état par région pour ses seuls tracés.** L'état de l'enveloppe
  porte les champs du tableau et **tous les objets qui ne sont pas des tracés** (cadres, connecteurs, post-its,
  formes, textes, images, objets inconnus) ; une région sans tracé n'a pas d'état. _Amendement du 8 décembre 2026,
  accepté par l'auteur ce jour-là_ : le texte d'origine disait « un état Yjs par région, plus un état du tableau pour
  l'enveloppe (cadres et connecteurs compris) », et tenait les post-its, formes, textes et images dans l'état de leur
  région. Le rangement en base ne change pas : une région rangée porte ses tracés et ses objets, la page légère et la
  lecture par régions restent celles du § 3.
- **Identifiant d'un état de région : `<tableau>@<rx>,<ry>`**, pas `#`. Le `#` est le séparateur des pages de carnet
  (`ynotebook.rs`, `PAGE_SEPARATOR`) : `apply_remote_doc` envoie tout identifiant qui en contient vers
  `refresh_notebook`, et `split_doc_id` sert aussi à trouver la page propriétaire d'un état et le format de son
  journal (quatre appels, tous dans `ydoc.rs`). Ces appels passent par une seule fonction, qui rend la page
  propriétaire et la nature de l'état (page de carnet, région de tableau, page entière) ; un essai vérifie qu'un état
  de région n'atteint jamais le chemin des carnets, et l'inverse. Les identifiants de page sont des UUID, sans `@`.
- **Fusion, une nouveauté** : dans l'état de l'enveloppe, une carte `wbItems`, une entrée par objet, **elle-même une
  carte de champs** (texte JSON). Ni les carnets ni les diagrammes ne font cela : dans un carnet, `images` et `texts` sont
  chacun un seul champ de la page, et un tracé modifié est retiré puis réinséré ; dans un diagramme, une forme est une
  seule valeur JSON. La carte de champs permet de déplacer un post-it sur un appareil et de changer sa teinte sur
  l'autre en gardant les deux.
  - **Coût** : une carte Yjs et ses métadonnées par objet, et un élément par champ écrit. **Les tracés n'en ont pas** :
    un tracé reste une seule valeur, comme dans un carnet, dans la carte `wbItems` de l'état de sa région, ce qui
    limite le surcoût aux quelque 2 000 objets du tableau de référence. Poids de l'état et temps d'amorce mesurés au
    lot W1.1. Depuis l'amendement, écrire un objet relit l'état de l'enveloppe, donc tous les objets du tableau : le
    coût d'une écriture suit leur nombre, pas celui de la région (« Constats du lot W1.1 », plus bas).
  - **Ce qui l'emporte** : un même champ changé des deux côtés suit le dernier écrivain. Un objet supprimé d'un côté
    et modifié de l'autre est supprimé (la carte retirée emporte ses champs).
  - **Texte d'un post-it, d'une forme ou d'un texte** : modifié sur deux appareils hors ligne, le dernier écrivain
    perdrait une des deux frappes. C'est une perte au sens de CLAUDE.md : ce champ est donc **fusionné comme le
    texte d'un document** (décision 11) (un `Y.Text` par objet qui porte du texte). L'interface envoie le texte
    entier, le cœur en déduit la différence (préfixe et suffixe communs) et l'applique au `Y.Text` : deux frappes à
    deux endroits du même post-it se gardent toutes les deux. Coût : un `Y.Text` par objet à texte (environ 1 700
    dans le tableau de référence), mesuré au lot W1.1.
  - **Essais du lot W1.1** : déplacement contre teinte, suppression contre modification, deux frappes dans le même
    post-it, changement de région contre modification, trois appareils dont un resté en arrière.
- **Objet qui change de région pendant qu'un autre appareil le modifie.** _Amendement du 8 décembre 2026, accepté
  par l'auteur ce jour-là._
  - **Objet à carte de champs** (tout sauf un tracé) : il n'a qu'une entrée, dans l'état de l'enveloppe. Changer de
    région, c'est changer ses champs de position, fusionnés champ par champ comme les autres : déplacé d'un côté et
    modifié de l'autre (teinte, texte), il garde les deux changements, en un seul exemplaire ; déplacé vers deux
    régions par deux appareils, il n'est que dans une, celle du dernier écrivain de chaque champ de position.
  - **Tracé** : il peut se retrouver dans les deux régions, avec le même identifiant. Le cœur garde les deux, et
    donne un nouvel identifiant au second à sa prochaine écriture : un doublon visible, rien de perdu (même parti que
    l'ADR 0005 pour les blocs déplacés). C'était, dans le texte d'origine, la règle de tous les objets ; l'essai du
    lot W1.1 a montré qu'elle ne tenait pas pour un objet à carte de champs (la carte retirée de l'ancienne région
    emportait le changement de l'autre appareil).
- **Journal du coffre : format 4** pour tous les états d'un tableau (région et enveloppe), décidé par
  `ydoc::update_format` selon le type de la page. L'ADR 0022 a pris le format 3 pour les carnets : le format 4 ne
  s'écrit qu'après lui. Une version lit tous les formats jusqu'au plus grand qu'elle connaît ; une version qui
  lirait le 4 sans connaître le 3 accepterait les fichiers d'un carnet au schéma 3 et ferait tomber le garde-fou de
  l'ADR 0022. Le lot W1.1 suit donc le lot 1 (« Garde-fou ») de l'ADR 0022. Une version d'avant
  arrête la lecture de ce journal (`newer`), donc ne tient aucun état d'un tableau, dès le premier jour : c'est le
  garde-fou de l'ADR 0020 § 7.
- **Ce que voit l'appareil resté en arrière.** Pour une page tenue en Yjs, le contenu n'entre pas dans l'empreinte
  de sa version (`crates/inkoi-sync/src/record.rs`, `hashed_content`) : une modification du contenu seul ne publie
  pas de version de page. L'appareil resté en arrière garde donc la **copie figée** de la dernière version publiée :
  celle de la création (un tableau vide, le plus souvent), puis celle de chaque changement de titre, d'icône, de
  place ou d'apparence. Il ne l'affiche pas : la page apparaît dans l'arbre avec l'icône et le nom d'un type inconnu
  (« Créée par une version plus récente d'Inkoi »), et s'ouvre sur cet avertissement, sans aperçu
  (`ReadOnlyPage.tsx`). Elle n'est jamais réécrite ; une archive faite sur cet appareil emporte la copie figée. Les
  réglages de synchronisation comptent les journaux arrêtés, comme pour l'ADR 0020. Tout revient à la mise à jour.
- **Ce que l'appareil à jour fait de cette copie figée.** _Amendement du 8 décembre 2026, accepté par l'auteur ce
  jour-là._ L'appareil resté en arrière ne réécrit pas sa copie, mais il la **republie**, sans `yjs`, après chaque
  version de page reçue (point 5 des constats). Pour un tableau tenu en Yjs :
  - une version de page reçue sans `yjs` **n'apporte que ses métadonnées** (titre, icône, place, apparence,
    corbeille, archive). Le contenu de l'appareil à jour ne bouge pas, et la copie figée ne devient **jamais** une
    page « (version en conflit) », même si l'appareil à jour a dessiné entre-temps ;
  - si ces métadonnées sont déjà celles de l'appareil, il **ne répond pas** par une version de page : sans cela, les
    deux appareils se renverraient le tableau à chaque passage. Un vrai changement fait sur l'appareil resté en
    arrière (titre, place) est pris, et dit une fois aux autres ;
  - « tenu en Yjs ailleurs » se lit sur **toutes** les versions de page du coffre, pas sur la seule qui l'emporte :
    la copie figée prolonge la version de l'appareil à jour, et un appareil qui rejoint attend les journaux au lieu
    d'amorcer ses propres états depuis elle. _Remplacé par l'amendement du 9 décembre 2026, ci-dessous_ : un tableau
    est tenu en Yjs partout où il a été créé, et plus aucune version n'est lue pour le savoir.

  La règle ne vaut que pour les tableaux : celle des documents, carnets et diagrammes (`docs/SYNC-FORMAT.md` § 4) ne
  change pas.

- **Un tableau est tenu en Yjs dès sa création.** _Amendement du 9 décembre 2026, accepté par l'auteur ce jour-là_
  (#653). Le texte d'origine reprenait l'amorce des carnets : « comme pour un carnet, après un passage, un tableau
  déjà à jour reçoit ses états (l'enveloppe, plus un par région qui a des tracés), au nom d'un client dérivé de son
  identifiant et de son contenu : deux appareils au même tableau créent la même amorce »
  (`docs/SYNC-FORMAT.md`, « Tableaux blancs », avant ce lot). Un tableau n'avait donc d'états qu'après son premier
  passage, et un appareil qui le recevait sans ses journaux pouvait amorcer les siens depuis une copie qui n'était
  plus celle de l'amorce d'origine : des états rivaux (« Ce que la règle ne couvre pas », plus bas). La règle :
  - **à la création**, la page et l'état de son enveloppe, vide, sont écrits dans la même transaction, synchronisation
    configurée ou non. Une région reçoit son état à son premier tracé, comme avant. Créer un tableau, c'est toute
    création faite sur cet appareil : le menu, la duplication, un modèle, la copie d'une version restaurée, la copie
    modifiable d'un tableau qui attend ;
  - **un tableau n'est plus jamais amorcé**, ni par la synchronisation, ni par une écriture, ni par le retour de la
    corbeille. L'amorce tardive disparaît pour ce type ; celle des carnets, des diagrammes et des documents ne change
    pas ;
  - **un tableau sans état d'enveloppe n'a pas été créé ici** : il est arrivé sans ses journaux (version de page du
    coffre, archive, corbeille ou base d'avant ce lot). Il **attend ses journaux**, en lecture seule, et n'amorce
    rien. La règle se lit à l'absence de la ligne d'état : aucune migration ne passe sur les bases ;
  - **toute version de page d'un tableau publiée par un appareil à jour est `yjs`**, dès la première. Une version
    sans `yjs` est donc toujours la copie figée d'un appareil d'avant, et « tenu en Yjs » devient « c'est un
    tableau » : la règle des métadonnées seules (amendement du 8 décembre) ne lit plus les autres versions du coffre ;
  - **l'appareil qui rejoint en ne lisant que la copie figée** d'un appareil d'avant range cette copie, attend les
    journaux et n'amorce rien. Quand ils arrivent, il rejoint les autres, avec le même tableau ;
  - **quand les journaux ne viennent pas** (tableau d'une archive, appareil d'origine disparu), le tableau reste
    lisible, son titre et sa place se changent, et l'on en sort par une copie : « Faire une copie modifiable »
    (#649, étendue au tableau par ce lot) ou une version restaurée comme copie. La copie est un tableau créé ici.
    _Constat du 17 décembre 2026 (#656)_ : l'archive emporte maintenant les états du tableau ; restauré d'elle, il
    est tenu comme sur l'appareil d'origine, sans attendre. Seul le tableau d'une archive **sans états** (version
    d'avant, moteur de démonstration, état écarté à l'import) attend encore ainsi. Voir « Constat du 17 décembre
    2026 », plus bas.

  Ce que l'amendement coûte : les états d'un tableau sont en base même sans synchronisation (leur poids s'ajoute à
  celui des régions rangées), et chaque tracé est reporté dans l'état de sa région dès le premier. Chiffres dans
  `docs/PERFORMANCE.md`, « Tableau blanc tenu en Yjs dès sa création (#653) ».

- **Versions de la page (ADR 0018)** : un morceau par région, plus l'enveloppe, comme les pages d'un carnet. Deux
  versions qui ne diffèrent que d'un tracé ne stockent qu'une région de plus. Restaurer écrit les régions comme une
  modification ordinaire (transaction Yjs par région).
- **Mesures du lot W1.1** : enregistrement d'un tracé (une région relue), amorce des états du tableau de référence,
  passage de synchronisation sans changement.

### 5. Le mode `board` des diagrammes

|                              | Laissé, sans rien de plus | **Laissé, création retirée, conversion à la demande en copie** | Converti d'office à la mise à jour    |
| ---------------------------- | ------------------------- | -------------------------------------------------------------- | ------------------------------------- |
| Tableaux existants           | Inchangés                 | Inchangés, modifiables comme aujourd'hui                       | Réécrits                              |
| Deux tableaux blancs à créer | Oui : confusion           | Non                                                            | Non                                   |
| Perte possible               | Aucune                    | Aucune : l'original n'est pas touché                           | Possible (formes sans équivalent)     |
| Réversible                   | —                         | Oui : supprimer la copie                                       | Par une version d'avant la conversion |

- **Retenu : la colonne du milieu** (décision 2). Une page Diagramme en mode `board`, ou un bloc diagramme en mode `board` dans un
  document, s'ouvre et se modifie exactement comme aujourd'hui (aucune régression du README).
- **Création retirée** au lot W1.6, partout où elle existe :
  - le bouton « Commencer un tableau blanc » d'un diagramme vide disparaît, dans la page Diagramme comme dans le bloc
    diagramme d'un document (même composant) ; le menu « Nouveau » propose la page Tableau blanc ;
  - le dossier de démonstration (`templates/seed.ts`) crée une page Tableau blanc, convertie de `retroBoard` par la
    fonction ci-dessous, au lieu d'un diagramme en mode `board` ; `retroBoard` reste pour les essais de la
    conversion.
- **« Convertir en tableau blanc »** (menu de la page Diagramme en mode `board`) crée une **nouvelle page** à côté,
  sans toucher l'original. Fonction pure et testée, de `DiagramContent` vers `WhiteboardContent` :
  `note` → post-it, `container` → cadre (texte → titre), `text` → texte, autre forme → `shape` avec le même
  identifiant de bibliothèque ; `style.hue`, `style.fontSize` et `style.bold` → `hue`, `fontSize`, `bold` ;
  connecteurs → connecteurs (côtés, tracé, flèche, pointillés, teinte, étiquette) ; tracés de `ink` → tracés, placés
  au-dessus des formes comme à l'écran aujourd'hui ; entrée illisible de `ink` → objet inconnu gardé. Mêmes
  coordonnées (§ 3). Le compte rendu dit ce qui a été converti.
- **ADR 0008** : sa partie « tableau blanc » et son plan B sont révisés par celle-ci ; React Flow reste le moteur des
  cartes mentales, flux et organigrammes. `docs/formats/diagram.md` dit que le mode `board` n'est plus créé et
  renvoie vers `docs/formats/whiteboard.md`.

### 6. Le canevas infini

- **Déplacement** : molette (vertical), Maj + molette (horizontal), glisser à deux doigts sur le pavé tactile ou
  l'écran, barre d'espace + glisser, outil Main. **Zoom** : Ctrl ou ⌘ + molette et pincement du pavé, sous le
  pointeur ; pincer à deux doigts à l'écran ; de 2 % à 800 % (5 % avant l'amendement du § 2 : le tableau de
  référence demande 2,3 % pour « tout afficher »).
- **Stylet et doigt** : le stylet dessine ; le doigt déplace la vue quand « stylet seulement » est actif, comme dans
  les carnets (`penOnly`, rejet de la paume). Un second contact pendant un tracé l'abandonne (`pinching`).
- **Clavier** : flèches pour déplacer la vue (sans sélection) ou l'objet choisi (Maj : grand pas), `+` et `-` pour le
  zoom, `0` pour 100 %, Maj + 1 « tout afficher », Maj + 2 « zoom sur la sélection », Tab et Maj + Tab d'un objet à
  l'autre dans l'ordre de lecture (cadres d'abord). Raccourcis déclarés dans `src/lib/shortcuts`.
- **Vue d'ensemble** : « tout afficher » se calcule sur les bornes des régions et de l'enveloppe, sans lire les
  objets. Mini-carte à la demande, fermée par défaut. Les cadres forment le plan du tableau (onglet Infos) : un clic y
  amène la vue.
- **Hors écran, rien ne se dessine.** L'encre se peint par tuiles de canevas, gardées en mémoire tant qu'elles
  servent, dans une limite qui suit la plateforme et la densité de l'écran (amendement du § 2), redessinées au
  changement de palier de zoom ; seul le tracé en cours est redessiné pendant l'écriture (règle de CLAUDE.md). Les objets ne sont montés qu'à l'écran. De loin, une région se dessine depuis une image
  réduite.
- **« Réduire les animations »** : déplacements de la vue sans transition.

**Cibles proposées, à ajouter à l'ADR 0007** (tableau de référence : 2 000 objets, dont 1 000 post-its, 400 formes,
300 textes, 100 images, 50 cadres et 150 connecteurs, et 20 000 tracés, sur environ 300 régions) :

| Opération                                   | Cible                                                               |
| ------------------------------------------- | ------------------------------------------------------------------- |
| Ouverture, jusqu'au premier rendu de la vue | < 400 ms, comme un carnet de 200 pages                              |
| Déplacement et zoom                         | 60 images par seconde, aucune tâche longue > 50 ms                  |
| Latence du trait                            | < 16 ms au 95ᵉ centile, comme les carnets                           |
| Enregistrement d'un tracé ou d'un objet     | < 50 ms, hors du fil de l'interface, une région relue (proposition) |
| « Tout afficher »                           | < 200 ms                                                            |
| Export PNG du tableau entier                | < 5 s                                                               |
| Passage de synchronisation sans changement  | < 300 ms, comme aujourd'hui                                         |

La ligne d'enregistrement est une **proposition nouvelle**. L'ADR 0007 fixe « < 30 ms, sans bloquer l'interface »
pour un enregistrement, relations et index compris, une ligne écrite pour les documents ; les carnets, qui ne
relisent que l'état de leur page, sont à 28 à 41 ms et ne la tiennent pas toujours. Une région du tableau de
référence porte en moyenne 70 tracés et 6 objets, moins qu'une page du carnet de référence (250 tracés) : la cible de
50 ms est tenable par le même modèle si le coût suit la taille de l'état relu, ce que le lot W1.1 mesure. Ces chiffres
sont tous des propositions : le prototype (§ 2) dit s'ils sont tenables, et l'ADR 0007 n'est amendée qu'avec ses
mesures.

### 7. La place dans l'interface (ADR 0019, docs/UI.md)

- **Le canevas occupe toute la surface de la page** (`.main`), d'un bord arrondi à l'autre, sans gouttière ni cadre.
  **L'en-tête de la page est posé sur le canevas**, sans fond ni trait, et ne retient le pointeur que sur ses
  commandes : on dessine sous le titre. Aucune barre de plus au-dessus. _Amendement du 29 décembre 2026, accepté par
  l'auteur ce jour-là (#704)_ ; le texte d'avant (« page large comme un diagramme […], en-tête de la page gardé
  (titre, fil d'Ariane) ») et le détail sont en fin de fichier, « Amendement du § 7 ».
- **Un tableau blanc n'a pas de couverture** (même amendement) : aucune entrée, rien d'affiché ; une couverture déjà
  enregistrée reste dans les données.
- **Outils** : une palette compacte posée sur le canevas, en bas au centre (à gauche sur un écran étroit), à
  `var(--control-h)` et 44 px au doigt : sélection, main, stylo, surligneur, gomme, lasso, post-it, forme, texte,
  connecteur. La couleur et l'épaisseur s'ouvrent depuis l'outil choisi, en popover. C'est du contenu, comme la barre
  d'encre d'un carnet, pas une barre de la coque (décision 6).
- **Sélection** : une barre flottante près de la sélection (teinte, contour, remplissage, police, gras, aligner,
  devant ou derrière, supprimer), comme la barre flottante du texte (ADR 0019 § 2). Elle ne s'affiche que pendant une
  sélection.
- **Panneau de droite**, sans onglet de plus : **Insérer** (formes de la bibliothèque, post-its, images, modèles),
  **Style** (fond du tableau et apparence de la page), **Infos** (plan des cadres, nombre d'objets, versions).
- **Zoom** : pourcentage, « tout afficher » et mini-carte, en bas à droite du canevas, en `.segmented` comme dans les
  carnets (`NotebookEditor.tsx`, `ink-zoom`).
- **État vide** : une phrase et une action (« Dessiner » et « Ajouter un post-it »), sans liste de raccourcis.
- **Coque teintée** : un fond de page (apparence) teinte la coque comme pour toute page ; les motifs du fond du
  tableau (points, quadrillage, lignes) sont dessinés avec les jetons.

### 8. Périmètre, comparé à Microsoft Whiteboard

| Fonction                                                   | Ici                   | Remarque                                                                                         |
| ---------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------ |
| Dessin : stylo, surligneur, gomme, lasso, formes reconnues | **Retenu** (lot W1.2) | Code des carnets                                                                                 |
| Post-its, texte, formes, cadres                            | **Retenu** (W1.3)     | Formes de base d'abord, bibliothèque des diagrammes ensuite                                      |
| Images                                                     | **Retenu** (W1.3)     | En pièces jointes (ADR 0020), jamais dans le contenu                                             |
| Collage depuis le presse-papiers                           | **Retenu** (W1.3)     | Image → image ; texte → post-it ou texte ; objets copiés d'un tableau → objets                   |
| Connecteurs entre objets                                   | **Retenu** (W1.4)     | Tracé droit, à angles droits ou courbe, comme `edgePath` des diagrammes                          |
| Exports PNG, SVG, PDF                                      | **Retenu** (W1.5)     | Tableau entier, cadre ou sélection ; PDF : une page par cadre                                    |
| Bloc insérable dans un document                            | **Retenu** (W1.7)     | Par référence à la page (aperçu d'un cadre), pas une copie : un tableau est trop grand           |
| Modèles (rétrospective, SWOT, carte d'empathie, semaine…)  | **Retenu** (W1.8)     | Catalogue existant (`features/templates`) ; la rétrospective du dossier de démonstration en tête |
| Recherche dans le texte du tableau                         | **Retenu** (W1.1)     | L'encre n'est pas indexée                                                                        |
| Règle et rapporteur                                        | Reporté               |                                                                                                  |
| Tableaux (grilles) dans le tableau                         | Reporté               |                                                                                                  |
| PDF ou document posé en fond                               | Reporté               | Les carnets le font déjà                                                                         |
| Reconnaissance d'écriture                                  | Reporté               | Issue #11, « Plus tard »                                                                         |
| IA : post-its générés, regroupement                        | Reporté               | Après la vue, avec la règle « confirmation avant écriture »                                      |
| Présentation cadre par cadre                               | Reporté               |                                                                                                  |
| Collaboration en direct, partage par lien, comptes         | **Exclu**             | VISION : « pas de collaboration en temps réel avec d'autres personnes »                          |
| Votes, réactions, minuteur, composants Loop                | **Exclu**             | Sans objet à une personne                                                                        |

### 9. Découpage

Une PR par lot, chacune relisible seule ; les lots peuvent se regrouper dans une branche d'intégration.

| Lot      | Contenu                                                                                                                                                                                                                  | Taille | Dépend de                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ------------------------- |
| **W1.0** | Prototype mesuré (§ 2), moteur de démonstration seul ; résultat écrit dans cette ADR et dans PERFORMANCE.md                                                                                                              | M      | —                         |
| **W1.1** | Cœur : type, schéma, table et migration, corbeille, assemblage, états Yjs par région et leur aiguillage, journal au format 4, versions, recherche, citations, archive, contrat, démo, générateur de perf. Rien à l'écran | L      | W1.0, lot 1 de l'ADR 0022 |
| **W1.2** | Vue : canevas, déplacement et zoom, encre, lasso, gomme, palette d'outils, « Nouveau », palette de commandes, aide                                                                                                       | L      | W1.1                      |
| **W1.3** | Objets : post-its, texte, formes de base, cadres, images, collage, glisser-déposer, barre de la sélection                                                                                                                | L      | W1.2                      |
| **W1.4** | Connecteurs et bibliothèque de formes dans l'onglet Insérer                                                                                                                                                              | M      | W1.3                      |
| **W1.5** | Exports PNG, SVG, PDF                                                                                                                                                                                                    | M      | W1.3                      |
| **W1.6** | « Convertir en tableau blanc », retrait de la création du mode `board` (bouton, dossier de démonstration)                                                                                                                | M      | W1.4                      |
| **W1.7** | Bloc tableau blanc dans un document                                                                                                                                                                                      | M      | W1.5                      |
| **W1.8** | Modèles                                                                                                                                                                                                                  | S      | W1.3                      |

Essais du lot W1.1, en plus de ceux du § 4 : corbeille puis restauration d'un tableau (contenu identique), archive
aller et retour, base v0.1 inchangée après la migration, version d'avant devant un tableau (essai sur le code d'avant,
comme aux lots M1.1 et M1.6 de l'ADR 0020).

Chaque lot d'écran vient avec ses captures à 1 280 px et à 390 px, en clair et en sombre, autour d'une page qui
teinte la coque, et ses textes dans les trois langues.

**Place dans la feuille de route** (décision 10) : après les quatre premiers lots de l'épique G1
« Reprise d'une sauvegarde GoodNotes » (#557), qui suffisent aux carnets de travail de l'auteur et touchent
`features/ink`, que le tableau reprend. Le prototype W1.0, qui ne modifie ni le cœur ni l'encre, peut passer avant ou
en parallèle. Les lots de G1 propres aux planificateurs (liens, taille des pages, 2 000 pages) n'ont pas de lien avec
le tableau et peuvent s'intercaler.

_Amendement du 17 décembre 2026, décision de l'auteur ce jour-là (« Oui, tableau d'abord »)_ : **tableau blanc
avant la reprise GoodNotes**. Les lots W1.2 à W1.8 (#620 à #626) passent avant les lots G1.2 à G1.4 (#559 à #561) ;
la dépendance du lot W1.2 au quatrième lot de G1 est levée dans le backlog et la feuille de route. Ce qui la
motivait reste vrai et se tient autrement : le code de l'encre sert trois écrans, ses fonctions restent pures, et
tout lot qui y touche (la suite de G1, le lot 5 de l'ADR 0022) se vérifie sur les trois (« Conséquences »).

## Conséquences

- Inkoi a deux façons de dessiner librement pendant une période : la page Tableau blanc, et les tableaux en mode
  `board` déjà créés, qui restent modifiables. La seconde ne se crée plus à partir du lot W1.6.
- Une table et une migration de plus, un cas de plus dans la corbeille, un format de journal de plus (le 4). Un
  appareil resté en arrière garde une copie figée du tableau, qu'il n'affiche pas et ne peut pas abîmer.
- Une règle de fusion nouvelle (carte de champs par objet, texte des objets fusionné), à
  documenter dans `docs/SYNC-FORMAT.md`.
- Le code de l'encre sert trois écrans (carnets, mode `board`, tableau) : ses fonctions restent pures et sans
  dépendance vers un écran, et toute évolution (ADR 0022 comprise) se vérifie sur les trois.
- La page Diagramme n'est pas indexée par la recherche, la page Tableau blanc le sera : l'écart est noté pour une
  issue à part, hors de cette ADR.
- `docs/ARCHITECTURE.md`, `docs/SYNC-FORMAT.md` (§ 5 : états du tableau, aiguillage, format 4),
  `docs/formats/diagram.md`, l'aide et le README se mettent à jour dans les lots qui changent le code.

## Décisions prises à l'acceptation

L'auteur a accepté l'ADR le 7 décembre 2026 avec les onze réponses proposées (« Oui, les onze »).

1. **Moteur** (canevas maison, React Flow comme le mode `board`, ou Excalidraw) : **canevas maison, confirmé ou
   infirmé par le prototype mesuré W1.0**, selon la règle du § 2.
2. **Tableaux blancs existants** (diagrammes en mode `board`) : **laissés tels quels, avec une conversion à la demande
   en copie**.
3. **Création du mode `board`** (bouton « Commencer un tableau blanc », dossier de démonstration) : **retirée au lot
   W1.6**, quand la nouvelle vue sait tout faire.
4. **Nom, identifiant et icône** : **« Tableau blanc »** (« Whiteboard », « Tabla »), **`whiteboard`**, icône
   **`Presentation`**, après Diagramme dans « Nouveau ».
5. **Exclus** : **collaboration en direct, partage par lien, votes, réactions, minuteur, composants Loop**.
6. **Outils** : **palette posée sur le canevas**, pas dans l'en-tête de la page.
7. **Reportés** : **règle et rapporteur, grilles, PDF en fond, reconnaissance d'écriture, IA, présentation par
   cadres**.
8. **Bloc dans un document** : **par référence à la page** (aperçu d'un cadre), pas par copie du contenu.
9. **Dernière vue** : **propre à chaque appareil**, pas synchronisée.
10. **Priorité face à #557** : **après les quatre premiers lots de G1**, le prototype W1.0 pouvant passer avant.
    _Amendée le 17 décembre 2026 par l'auteur (« Oui, tableau d'abord »)_ : **le tableau blanc d'abord**, #620 à
    #626 avant #559 à #561 (§ 9, « Place dans la feuille de route »).
11. **Texte d'un post-it modifié sur deux appareils hors ligne** : **texte fusionné** comme celui d'un document (un
    `Y.Text` par objet à texte, la différence calculée par le cœur), pas le dernier écrivain.

### Amendement du § 2, après le prototype W1.0

Le lot W1.0 (#618) a proposé l'amendement le 7 décembre 2026, avec ses mesures. L'auteur a tranché son point 4 le
même jour (« Des options ») : les deux remèdes au coût du rendu sur un poste lent (objets dessinés dans les tuiles
pendant un geste de zoom, tuiles posées comme des calques du compositeur) ne sont pas des préalables du lot W1.2 ;
ils ne se prennent que si les mesures du point 5, dans une vraie WebView ou sur un poste modeste, les demandent. Les
points 1, 2, 3 et 5 sont acceptés tels que proposés : canevas maison gardé, zoom minimum à 2 %, mémoire des tuiles
bornée selon la plateforme et la densité, latence et fluidité jugées dans l'application avant de déclarer les cibles
tenues.

## Constats du lot W1.1 (8 décembre 2026)

Le lot W1.1 (#619) a posé le cœur du tableau. Ce qu'il a essayé et mesuré, et ce que cela change à ce texte.

### L'essai sur le code d'avant

Sonde exécutée sur le commit `682fa1b` (version 0.2.0-beta.11, avant tout code du tableau), gardée dans
`crates/inkoi-sync/tests/fixtures/sonde_tableau_avant.rs`. Un appareil à jour y est joué par ce qu'il écrit dans le
coffre : une version de page de type `whiteboard`, des journaux au format 4, une version nommée.

1. **La page reçue est gardée telle quelle** : type `Unknown("whiteboard")`, schéma 1, contenu entier dans
   `pages.content`. Écrire son contenu est refusé (`ReadOnlyContent`), en créer une aussi (`UnknownKind`). La
   recherche la trouve par son titre, pas par le texte d'un post-it. Corbeille puis retour, version nommée, archive :
   type et contenu gardés. Renommer et déplacer la page sont permis, et publient la copie figée.
2. **Le format 4 arrête le journal** : trois journaux comptés « d'une version plus récente » à chaque passage, aucun
   illisible, **aucun état en base**. Le garde-fou du § 4 tient.
3. **Au format 1, il n'aurait pas tenu** : la même sonde avec des journaux au format 1 laisse deux états en base
   (l'enveloppe et `<tableau>@0,0`) que le code d'avant ne relit jamais, sans toucher à la page. La question laissée
   ouverte plus bas (« ce qu'une version d'avant fait d'un état Yjs reçu pour une page de type inconnu ») a donc sa
   réponse : elle le range sans le comprendre ; le format 4 l'évite.
4. **Une version nommée au rangement inconnu** est comptée illisible à chaque passage si son enregistrement est au
   format 1, « plus récente » s'il est au format 2. Le lot écrit donc au format 2 les versions nommées d'un tableau
   découpé par régions, et au format 1 toutes les autres.
5. **Ce que le § 4 ne disait pas : l'appareil d'avant republie sa copie figée.** Après chaque version de page reçue
   pour le tableau, il publie la sienne, sans `yjs` (pour lui la page n'a pas d'état, et son contenu entre dans
   l'empreinte). L'appareil à jour applique la règle des documents (`docs/SYNC-FORMAT.md` § 4) : il ne prend que les
   métadonnées, garde son contenu, publie une version qui la prolonge, et range la copie figée dans une page
   « (version en conflit) » quand elle diffère de son contenu. D'où un aller-retour d'une version de page à chaque
   passage tant que l'appareil d'avant n'est pas à jour, et une copie par copie figée différente. Rien n'est perdu ni
   écrasé. **Décision du 8 décembre 2026** (premier amendement, plus bas) : pour un tableau, ni copie ni réponse.

### Les fusions et le poids des états

- **Déplacement contre teinte, suppression contre modification, deux frappes dans le même post-it, trois appareils
  dont un resté en arrière** : essayés, conformes au § 4 (`ywhiteboard/tests.rs`, `tests/whiteboard_sync.rs`).
- **Changement de région contre modification : le § 4 d'origine ne tenait qu'en partie.** Un tracé retouché sur
  place pendant qu'un autre appareil le déplace se retrouve bien dans les deux régions, et le second reçoit un
  identifiant à sa prochaine écriture. Un objet à carte de champs déplacé vers deux régions différentes aussi. Mais
  un objet à carte de champs **déplacé d'un côté et modifié sur place de l'autre** (teinte, texte) n'était qu'à sa
  nouvelle place : la carte retirée de l'ancienne région emportait le champ changé, comme pour une suppression. Pas
  de doublon, et le changement de l'autre appareil perdu : la conséquence de deux choix du même § 4 (un état par
  région, une carte par objet). **Décision du 8 décembre 2026** (second amendement, plus bas) : ces objets quittent
  l'état de leur région pour celui de l'enveloppe.
- **Page et journaux dans le désordre : ce que le § 4 ne disait pas.** Un tableau a un journal par état, et rien ne
  garantit l'ordre dans lequel la page et ses journaux arrivent. La relecture du lot a montré qu'un tracé d'un autre
  appareil était effacé quand le journal de l'enveloppe arrivait après ceux des régions : la page s'écrivait d'après
  sa copie figée, en retard sur les états déjà reçus, et l'écriture suivante alignait l'état de la région sur cette
  table. La règle retenue : **l'état d'une région ne s'aligne jamais sur une table qui ne l'a pas absorbé**. Elle se
  tient à l'écriture de la page reçue : une partie dont l'état est ici est rangée d'après lui, une partie dont l'état
  n'est pas arrivé attend son journal et ne s'écrit pas. Le retour de la corbeille fait suivre de même à chaque partie
  l'état reçu entre-temps. Détail dans `docs/SYNC-FORMAT.md` (« Page et journaux dans le désordre ») ; essais avec de
  vrais passages dans `tests/whiteboard_sync.rs`.
- **Poids et temps** sur le tableau de référence (20 000 tracés, 2 000 objets, 320 régions) : voir
  `docs/PERFORMANCE.md`, « Tableau blanc : cœur (lot W1.1) ».

### Amendements du § 4, acceptés le 8 décembre 2026

Les deux écarts (point 5 de l'essai, changement de région) ont été soumis à l'auteur avec la PR du lot. Il a accepté
les deux amendements le 8 décembre 2026 ; ils sont écrits dans le § 4 et implémentés dans ce lot.

**1. La copie figée qu'un appareil d'avant republie n'apporte que ses métadonnées.** Pour un tableau tenu en Yjs,
une version de page sans `yjs` ne donne que titre, icône, place, apparence, corbeille et archive ; elle ne crée
jamais de page « (version en conflit) » ; l'appareil à jour n'y répond pas quand ces métadonnées sont déjà les
siennes. Ce que les essais avec de vrais passages tiennent (`tests/whiteboard_sync.rs`) :

- la copie figée revient, l'appareil à jour n'écrit rien dans le coffre, et l'appareil d'avant n'a plus rien à
  republier : l'aller-retour s'arrête ;
- l'appareil à jour dessine entre deux passages : aucune copie, aucun conflit signalé ;
- l'appareil d'avant renomme vraiment : le titre arrive sur les appareils à jour, qui gardent leurs dessins ; un seul
  d'entre eux le redit, une fois ;
- un appareil rejoint alors que la copie figée l'emporte et que les journaux ne sont pas encore copiés : il attend,
  en lecture seule, et n'amorce rien.

Ce que la règle ne couvre pas :

- **renommage des deux côtés à la fois** : la règle générale décide (`Candidate::key` : la version tenue en Yjs
  l'emporte), le titre de l'appareil d'avant est perdu et le conflit est signalé, sans copie. L'amendement du
  9 décembre 2026 n'y change rien ;
- **l'appareil d'avant republie toujours sa copie figée** après chaque version de page reçue : la règle des
  métadonnées seules reste donc nécessaire après l'amendement du 9 décembre 2026, qui ne la remplace pas ;
- **copie figée lue seule** : _levé par l'amendement du 9 décembre 2026_ (#653, plus bas). Le texte du 8 décembre
  disait : « un appareil à jour qui rejoint et ne trouve dans le coffre que la version de l'appareil d'avant (ni celle
  de l'appareil à jour, ni aucun journal du tableau : le client de synchronisation des fichiers n'a copié que ce
  dossier) la prend pour un tableau ordinaire et amorce ses états depuis elle. L'amorce ne dépend que du contenu : si
  la copie figée est celle de l'amorce d'origine, les états sont les mêmes ; sinon (tableau renommé après avoir été
  dessiné), ils sont rivaux. Le lever demande de toucher à la règle générale des versions de page (une version
  dominée, lue plus tard, n'est plus examinée) : laissé à un lot à part, avant W1.2. » La règle générale n'a pas été
  touchée : c'est l'amorce qui a disparu.

**2. Les objets à carte de champs vivent dans l'état de l'enveloppe.** L'état d'une région ne porte plus que ses
tracés. Un changement de région devient un changement de champs de position, fusionné champ par champ :
`a_region_change_against_a_change` tient que la teinte, le texte, ou les deux, sont gardés avec le déplacement, et
`two_moves_to_two_regions_leave_a_single_item` qu'un objet déplacé vers deux régions par deux appareils n'a qu'un
exemplaire. Ce qui en découle :

- **forme des états** : changée sans format 5 du journal (aucun tableau n'existe avant le lot W1.2, et le format 4
  n'a été écrit par aucune version publiée) ;
- **règle des états et des tables** : « un état ne s'aligne jamais sur une table qui ne l'a pas absorbé » vaut pour
  les tracés d'une région et, maintenant, pour l'enveloppe. Une écriture d'objet ne touche dans l'état de l'enveloppe
  que les objets écrits ou retirés ; à la réception d'un journal de l'enveloppe, seules les régions dont les objets
  ont changé sont réécrites (différence avant et après) ;
- **identifiants** : un objet a un identifiant unique sur tout le tableau, un tracé un identifiant unique dans sa
  région ; le doublon reçoit un nouvel identifiant à sa prochaine écriture, comme avant ;
- **coût** : écrire un objet relit l'état de l'enveloppe, donc les quelque 2 000 objets du tableau de référence, au
  lieu de ceux d'une région. Sur le tableau de référence, dans le conteneur de mesure : 16 à 30 ms pour une frappe
  dans un post-it ou un déplacement (5 à 9 ms avant), et 28 à 44 ms pour la plus lente de quatre-vingts frappes de
  suite, quand l'état est réécrit en entier. La cible de 50 ms par écriture tient donc pour un objet, de peu pour
  cette frappe-là, avec une marge qui se réduit quand le nombre d'objets grandit. Elle n'est pas tenue pour une
  sélection de 200 objets répartis sur 38 régions, ni avant ni après l'amendement (87 à 165 ms, puis 71 à 104 ms : le
  temps est celui de la réécriture des régions rangées, que l'amendement ne change pas). Recevoir une modification
  d'objet faite ailleurs coûte plus qu'avant (4 à 7 ms, puis 128 à 141 ms : l'état de l'enveloppe passe par le chemin
  commun à tous les états, puis est lu deux fois pour la différence), hors du fil de l'interface. Le lot W1.1
  garde l'amendement avec ces deux lignes connues, qu'il ne corrige pas. Chiffres dans `docs/PERFORMANCE.md`,
  « Tableau blanc : cœur (lot W1.1) », « Second tour ».

### Amendement du § 4, accepté le 9 décembre 2026 (#653)

Le cas laissé ouvert le 8 décembre (« copie figée lue seule ») a été tranché par l'auteur le 9 décembre 2026 : **un
tableau blanc est tenu en Yjs dès sa création**, avant toute écriture et toute publication, que la synchronisation
soit configurée ou non. La règle est écrite dans le § 4 ; ce lot l'implémente sans toucher à la règle générale des
versions de page ni à l'amorce des carnets, des diagrammes et des documents.

Ce que les états rivaux auraient fait : `wbItems` est une carte par identifiant, deux amorces ne doublent donc pas
les objets. Mais l'amorce de l'appareil qui rejoint aurait réécrit chaque objet de la copie figée, en retard sur le
tableau : un objet effacé depuis serait revenu chez tous, et un champ changé depuis aurait pu reprendre sa valeur
d'avant. Rien de cela n'arrive si l'appareil attend les journaux.

Ce que les essais tiennent (`ywhiteboard/tests.rs`, `awaiting_copy.rs`, `tests/whiteboard_sync.rs`,
`tests/awaiting_journal.rs`) :

- chaque chemin qui crée un tableau le laisse tenu en Yjs, et aucun chemin qui en reçoit un ne l'amorce : création,
  duplication et modèle (création puis écriture de la page), version restaurée sur place ou comme copie, retour de
  la corbeille (les états reviennent avec le tableau ; un tableau mis à la corbeille sans état revient en attente),
  archive importée (il attend), page reçue du coffre (il attend ce qui n'est pas arrivé), copie modifiable ;
- trois appareils dont un d'avant : le tableau est dessiné puis renommé, un appareil rejoint en ne lisant que le
  dossier de l'appareil d'avant, n'amorce rien et attend en lecture seule ; les journaux arrivent, les trois ont le
  même tableau, et ce que l'un a effacé ne revient pas ;
- un tableau créé puis publié dans le même passage est `yjs` dès sa première version ; un tableau sans état n'est
  amorcé par aucun passage ;
- les essais de l'amendement du 8 décembre passent sans modification.

Ce qui change autour :

- **le journal vide d'un tableau neuf est publié** : il lève l'attente de l'appareil qui a reçu la page d'un tableau
  où rien n'a encore été écrit ;
- **lecture d'un tableau jamais écrit ici** : son contenu en base est `null`, et il peut maintenant recevoir une
  région par un journal avant son enveloppe. Ses objets se lisent sous l'enveloppe que sa première écriture
  poserait, sans qu'elle soit écrite en base (`docs/formats/whiteboard.md`) ;
- **copie modifiable** (#649) : elle accepte un tableau qui attend (enveloppe ou région). La copie est un tableau
  créé ici, qui reprend tout ce qui est présent par le rangement en régions (le chemin de `whiteboards_write`), pas
  par l'écriture de page, qui refuserait ce qu'un tableau reçu peut porter (un objet sans identifiant). L'original
  continue d'attendre. `missing_pages` vaut
  toujours 0 pour un tableau : rien ne compte ses régions, une région dont le journal n'est pas arrivé est copiée
  telle qu'elle est rangée ici ;
- **pièces jointes** : l'état Yjs cite une image tant que ses mises à jour ne sont pas refondues. Un tableau étant
  toujours tenu, une image qu'on en retire reste citée jusqu'à cette fusion, comme dans un document ;
- **tableau d'une archive** : l'archive ne porte pas les états (`archive.rs`). Un tableau importé attend donc, même
  sur un appareil sans synchronisation, et l'on en sort par une copie. L'amorcer à l'import referait le défaut :
  l'archive ne dit pas si un autre appareil tient ce tableau. À revoir avec la vue (#620), question laissée à
  l'auteur dans la PR du lot. _Tranchée par l'auteur le 9 décembre 2026 et livrée par #656_ : l'archive emporte
  les états (« Constat du 17 décembre 2026 », plus bas) ;
- **version 0.2.0-beta.13** (cœur du tableau sans vue, amorce tardive) : aucun tableau n'y est créé par
  l'interface. Devant un tableau d'un appareil à jour, toujours `yjs`, elle attend les journaux ; elle garde le
  défaut si elle ne lit que la copie figée d'un appareil d'avant, jusqu'à sa mise à jour.

### Constat du 17 décembre 2026 : l'archive emporte les états (#656)

Ce constat ne change aucune décision de cette ADR : il dit ce que la décision de l'auteur du 9 décembre 2026 (PR du
lot #653, « À décider » n° 1, réponse **a**) est devenue dans le code. Écartées ce jour-là : faire de chaque tableau
importé un tableau créé ici (états rivaux dès que l'archive vient d'un appareil qui synchronise) ; garder « il
attend » pour toute restauration (une sauvegarde restaurée rendrait tous ses tableaux en lecture seule).

La règle du § 4 reste entière : un tableau n'est jamais amorcé, et un tableau sans état d'enveloppe attend. Ce qui
change, c'est qu'une archive n'est plus un tableau arrivé sans ses états :

- **l'archive porte les états tenus** de chaque tableau (enveloppe et régions, mises à jour en attente fusionnées),
  un fichier par état, lus et écrits un par un ; rien pour les autres types de page, dont l'amorce tardive reste ;
- **l'import les repose avec la page**, dans la même transaction, puis range la page d'après eux, par le chemin
  d'une page reçue après ses journaux. Ce n'est pas une amorce : ce sont les états de l'appareil qui a exporté, le
  même document Yjs. Un appareil restauré rejoint donc le coffre par une fusion, même si l'archive est plus
  ancienne que le coffre : ce qui a été effacé depuis ne revient pas ;
- **l'état fait foi** quand `pages.json` et lui diffèrent, comme partout dans le § 4 (« un état ne s'aligne jamais
  sur une table qui ne l'a pas absorbé ») ; ce qu'aucun état reposé ne tient vient de `pages.json` et attend ;
- **format** : l'archive passe à la version 2 quand elle porte un état, et reste à la version 1 sinon. Une version
  publiée refuse la version 2 en entier, et lit toujours une archive sans tableau tenu. Constaté sur le code de la
  0.2.0-beta.15 (commit `9011f20`, `crates/inkoi-core/tests/fixtures/sonde_archive_avant_656.rs`) : la version 2
  est refusée sans rien écrire ; la même archive ramenée à la version 1 aurait été importée, états ignorés, et son
  tableau laissé en attente ;
- **rien en silence** : un état illisible, tronqué ou d'une autre forme est écarté, nommé dans le bilan de
  l'import, et n'annule l'import d'aucune page ; le tableau garde ce qui a pu être reposé.

Détail du format et des cas : `docs/formats/whiteboard.md`, « Archive » ; essais : `archive/states_tests.rs` et,
à vrais passages, `crates/inkoi-sync/tests/whiteboard_archive.rs` ; mesures : `docs/PERFORMANCE.md`, « L'archive
emporte les états Yjs des tableaux blancs (#656) ».

Une archive **sans états** importée par-dessus des états restés en base (page supprimée après un passage) alignait
encore ces états sur le contenu de l'archive. Corrigé par #647, pour un tableau comme pour un document, un carnet ou
un diagramme : la page rejoint son état, et le contenu de l'archive, s'il en diffère, est gardé en version de la page.

## Constats du lot W1.2 (17 décembre 2026)

Le lot W1.2 (#620) a écrit la vue : canevas infini, déplacement et zoom, encre, gomme, lasso, palette d'outils,
« Nouveau », palette de commandes, aide. Ce constat ne change aucune décision ; il dit ce que les § 2, 3, 6 et 7 sont
devenus dans le code, les choix que ces paragraphes laissaient ouverts, et ce qui reste à trancher (repris dans la
PR du lot, « À décider »).

**Ce qui est fait comme écrit.** Type proposé dans « Nouveau » après Diagramme et dans la palette de commandes ;
vue chargée par `React.lazy`, page large, en-tête gardé, aucune barre au-dessus ; déplacement (molette, Maj +
molette, deux doigts, barre d'espace, outil Main) et zoom de 2 % à 800 % sous le pointeur ; stylet, doigt et
« stylet seulement », second contact qui abandonne le tracé ; flèches, `+`, `-`, `0`, Maj + 1, Maj + 2, Tab ;
« tout afficher » et mini-carte calculés sur les bornes des régions et des cadres ; encre par tuiles dans une
mémoire bornée, seul le tracé en cours redessiné ; objets montés seulement près de l'écran ; fond du tableau dans
l'onglet Style, plan des cadres et nombre d'objets dans l'onglet Infos ; état vide d'une phrase et d'une action ;
dernière vue gardée sur l'appareil ; objet inconnu en boîte pointillée, jamais écrit ; déplacement arrêté au bord
du plan avant d'écrire ; déplacements de la vue sans transition quand les animations sont coupées.

**Choix laissés au lot.**

- **Palette d'encre** (§ 3) : `currentColor` et `DRAWING_INKS`, surligneurs `HIGHLIGHTERS`, sans couleur nouvelle.
  `INKS`, la palette des carnets, part d'une encre bleu nuit pensée pour un papier clair : sur un tableau, dont le
  fond est celui du thème, elle serait illisible en sombre. `currentColor` suit le texte du thème, et
  `DRAWING_INKS` est déjà la palette du mode `board` : la conversion du § 5 ne change aucune couleur.
- **Mémoire des tuiles** (§ 2, point 3) : 96 Mo × densité sur un ordinateur (96 Mo à densité 1, 192 Mo à densité
  2), la moitié avec un pointeur grossier ou 4 Go de mémoire au plus, et jamais moins d'une fois et demie ce que la
  vue en cours peut demander. La densité des tuiles est plafonnée à 2 ; à 25 % de zoom et moins, une tuile est
  peinte à densité 1 : c'est l'image réduite du § 6. Coût du retour sur une zone oubliée : 33 à 67 ms sur la
  machine de mesure, sans tâche longue (`docs/PERFORMANCE.md`, « Tableau blanc : vue »).
- **Régions lues** (§ 3) : la couronne d'une région autour de ce que couvrent les tuiles de l'écran, plus toute
  région dont les bornes exactes touchent l'écran (un long trait rangé plus loin). Lues par lots de 48, quatre de
  front ; oubliées au-delà de 120 000 objets en mémoire, les moins récemment demandées d'abord.
- **Lettre de l'outil Main** : `M`. `H` est déjà le surligneur, lettre partagée avec le mode `board`.
- **Vue d'un tableau jamais ouvert sur l'appareil** : son premier cadre ; sans cadre, tout le tableau s'il reste
  lisible (25 % au moins), sinon sa région la plus fournie ; jamais au-delà de 100 %.

**Ce que le lot ne fait pas, et pourquoi.**

- **L'encre se dessine au-dessus des objets, quelle que soit sa clé `z`.** C'est la chaîne de rendu retenue au § 2
  (tuiles de canevas pour l'encre, éléments HTML pour les objets) : un post-it ne peut pas passer au-dessus d'un
  trait. Entre tracés, et entre objets, l'empilement est celui des clés. Le § 3 décrit un seul empilement pour
  tous les objets : l'écart est à trancher avant le lot W1.3, qui pose les objets.
- **Les objets s'affichent et ne se modifient pas** : ni la gomme, ni le lasso, ni la sélection ne les prennent, et
  aucune écriture de ce lot ne nomme autre chose qu'un tracé ou le fond. Tab les parcourt, cadres d'abord, pour les
  lire au clavier ; les flèches ne déplacent que la vue ou une sélection de tracés. « Flèches pour déplacer l'objet
  choisi » (§ 6) et la suppression explicite de la boîte d'un objet inconnu (§ 3) viennent avec le lot W1.3.
- **Un connecteur dont un bout n'est pas lu ici va jusqu'au dernier point connu de ce bout**, en trait plein. Le
  § 3 demande des pointillés quand le bout a **disparu** : la vue ne sait pas le distinguer d'un bout dont la région
  n'est pas encore lue. À régler au lot W1.4.
- **Les deux remèdes du rendu sur un poste lent** ne sont pas pris : aucune mesure dans une vraie WebView ne les
  demande encore.
- **Un résultat de recherche ouvre le tableau sans aller à l'objet trouvé** (`w:<objet>`) : la vue ne connaît pas
  la région d'un objet qu'elle n'a pas lu.

**Ce que les mesures disent** (conteneur Linux sans GPU, Chromium en rendu logiciel, moteur de démonstration ;
détail et méthode dans `docs/PERFORMANCE.md`). À densité 1 : ouverture en 66 à 70 ms, déplacement et zoom sans image
de plus de 50 ms ni tâche longue, latence du trait au 95ᵉ centile de 7,6 à 17,4 ms. **« Tout afficher » ne tient pas
200 ms la première fois** : il faut lire les quelque 300 régions pour peindre le tableau de loin (475 à 491 ms ici,
19 à 24 ms une fois lues). À densité 2, toujours sans GPU, le zoom perd des images (4 à 10 de plus de 50 ms). Rien
de cela ne vaut pour l'application : les cibles restent à juger dans WKWebView et WebView2 (amendement du § 2,
point 5).

**Relecture sur un Mac** (Apple M4 Pro, densité 2, Chromium avec le GPU et WebKit de Playwright, même script et
même moteur de démonstration ; tableau dans `docs/PERFORMANCE.md`). Le premier « tout afficher » y tient 200 ms
(136 à 187 ms dans Chromium, 94 à 103 ms dans WebKit) et le zoom n'y perd presque aucune image : sur ce Mac et
dans un navigateur, rien n'appelle les deux remèdes du rendu. Dans WebKit, la latence du trait est au bord des
16 ms (16 à 17 ms au 95ᵉ centile) et le zoom un peu au-dessus d'une image (21 à 23 ms). Ni le cœur, ni l'IPC, ni
l'application ne sont mesurés : aucune cible n'est déclarée tenue pour l'application.

**Tableau qui attend ses journaux** (§ 4) : la vue le montre en lecture seule, avec l'avis commun et « Faire une
copie modifiable ». Le cœur ne dit que « ce tableau attend » (`pages_awaits_journal`), pas quelle région : la vue
se met donc en lecture seule en entier dès qu'une région attend, comme un carnet dont une page attend. Si une
écriture est refusée avant que la vue ne le sache (`awaitingJournal`), elle est défaite à l'écran et dite ; un
tracé neuf reste affiché, gardé, et repart quand l'attente est levée. Quitter la page avant le dit.

**« Annuler » ou « Rétablir » refusé par le cœur** (relecture du lot) : l'écran revient à ce qu'il était avant
lui, et rien n'est gardé pour plus tard, même si la région attend son journal (seul un tracé neuf l'est). Le geste
garde sa place dans l'historique : un « Annuler » refusé le laisse fait, il peut encore s'annuler ; un
« Rétablir » refusé le laisse annulé, il peut encore se rétablir, sauf si un geste fait entre-temps a vidé ce qui
pouvait se rétablir. Un geste neuf refusé, lui, sort de l'historique : le cœur ne l'a pas.

**Journal reçu pendant que le tableau est ouvert** : `PageView` garde la vue montée (sa clé ne porte pas la
révision, pour ce type seulement) ; l'enveloppe et les résumés sont repris, les régions lues sont relues, la
position et le geste en cours ne bougent pas. Un tracé écrit ici dont la réponse n'est pas encore venue l'emporte
sur la région relue.

**Lecture et écriture croisées** (relecture du lot). Une lecture de région peut partir avant une écriture et
revenir après sa réponse, ou partir pendant qu'elle est en route : le cœur a pu la servir avant ou après. La vue
ne s'en remet pas à l'ordre des réponses : pour les tracés d'une écriture partie ou revenue pendant qu'une lecture
était en route, ce qui est à l'écran fait foi (un tracé dessiné reste, un tracé gommé ne revient pas, un tracé
déplacé garde sa place, dans la région qu'il quitte comme dans celle où il arrive), puis la région est relue. Une
région marquée à relire pendant qu'une lecture d'elle est en route (journal reçu, écriture refusée) est relue une
fois de plus.

**Le prototype W1.0** : son canevas (`CanvasBoard`, `canvasEngine`, `spatial`) est retiré, repris dans la vue. Le
banc de mesure reste (`prototype/PrototypeWindow.tsx`, `spikes/whiteboard/measure.mjs`) : il ouvre maintenant le
tableau de référence dans la vraie vue, à côté du mode `board`.

## Constats du lot W1.3 (17 décembre 2026)

Le lot W1.3 (#621) pose les objets : post-its, textes, formes de base, cadres et images, leur sélection et ses
gestes, la barre flottante, le collage et le dépôt, l'onglet Insérer. Il ne touche ni au cœur ni au format : tout
ce qu'il écrit passe par `whiteboards_write`, objet entier. Ce constat dit ce que les § 3, 4, 6, 7 et 8 sont devenus
dans le code, les règles que ces paragraphes ne donnaient pas, et ce qui reste à trancher (repris dans la PR du
lot, « À décider »).

**Ce qui est fait comme écrit.** Outils post-it, forme et texte dans la palette (§ 7 ; le connecteur est au lot
W1.4) ; objets créés, déplacés, redimensionnés, tournés, replacés dans l'empilement, teintés (`DiagramHue`,
`--hue-*`, effacées en contraste élevé), mis en gras, à la taille de texte voulue ; images en pièces jointes
(ADR 0020), jamais dans le contenu ; collage (§ 8) et dépôt de fichiers venus d'ailleurs ; barre flottante près
de la sélection, seulement pendant une sélection ; onglets Insérer et Infos sans onglet de plus ; Tab d'un objet à
l'autre, cadres d'abord, flèches pour déplacer l'objet choisi ; état vide à deux actions ; suppression explicite
de la boîte d'un objet inconnu, que rien d'autre ne modifie ; **écriture à la fin du geste seulement** (décision
de l'auteur, #621) ; **clé `z` calculée par le cœur** : l'interface n'envoie qu'une place (`front`, `back`) et
montre l'ordre attendu sous une clé provisoire, que la réponse remplace ; déplacement arrêté au bord du plan
avant d'écrire.

### L'encre au-dessus des objets : la règle de la version 1, à confirmer

Le lot W1.2 avait laissé la question ouverte (« l'écart est à trancher avant le lot W1.3 »). Elle a été annoncée
à l'auteur comme la règle de la version 1, sans objection ; **ce lot la garde et l'écrit, et la laisse à
confirmer**.

- **La règle.** L'encre se dessine toujours au-dessus des objets, quelle que soit sa clé `z` : c'est la chaîne de
  rendu du § 2 (tuiles de canevas pour l'encre, éléments HTML pour les objets, sous le canevas). Entre objets,
  l'empilement est celui des clés ; entre tracés aussi.
- **Ce qu'elle change au § 3.** Le § 3 décrit un seul empilement pour tous les objets (« chaque objet porte `z` »).
  Le format ne change pas : chaque objet garde sa clé, le cœur la calcule toujours sur tout le tableau. C'est la
  **lecture** qui change : à l'écran, il y a deux plans, et une clé ne se compare qu'à celles de son plan. « Tout
  devant » donné à un post-it le met devant les autres objets, pas devant un trait.
- **Ce que l'interface en dit.** « Devant » et « Derrière » ne sont proposés que pour des objets, et leurs noms
  le disent (« Devant les autres objets (l'encre reste au-dessus) ») ; une sélection de tracés seuls n'a ni l'un
  ni l'autre. L'outil Sélection prend le tracé avant l'objet qu'il recouvre, puisque c'est lui que l'on voit.
- **Ce que coûterait l'autre voie** (un seul empilement) : peindre les objets dans les tuiles, ou découper
  l'encre en couches autour de chaque objet. C'est le premier remède gardé en option à l'amendement du § 2, avec
  un coût de rendu que rien ne demande encore.

### Défauts du lot W1.2 corrigés dans le tableau ouvert (`session.ts`)

Relevés par la relecture du lot W1.2 avec des gestes tirés au hasard ; l'essai est gardé
(`session.fuzz.test.ts`, graine fixe) et étendu aux objets.

- **Deux écritures du même tracé refusées coup sur coup** laissaient à l'écran un tracé que le cœur n'avait pas
  (84 suites sur 600 dans cet essai, toujours un tracé de trop). La première, refusée, laissait la seconde
  décider ; la seconde, refusée à son tour, rendait pour « avant » ce que la première avait montré, que le cœur
  n'avait jamais eu. La règle : pour chaque objet dont une écriture est en route, le tableau garde **ce que le
  cœur en a** au dernier retour (`Flight.core`) ; une écriture refusée y ramène l'écran, quand plus aucune autre
  écriture en route ne nomme l'objet.
- **« Annuler » puis « Rétablir » enchaînés, refusés tous les deux** : même cause, même remède. La place d'un
  geste dans l'historique se décide quand toutes ses écritures sont revenues, d'après ce que le cœur a : à annuler
  s'il a son « après », à rétablir s'il l'a eu et qu'aucun geste neuf n'a vidé ce qui pouvait l'être, hors de
  l'historique s'il ne l'a jamais eu. Un geste que le cœur n'a jamais eu n'a pas eu lieu pour les gestes faits
  depuis : leur « avant » est celui d'avant lui. Les règles du lot W1.2 (un « Annuler » refusé reste à annuler, un
  « Rétablir » refusé reste à rétablir) en sont des cas.
- **`count()` faux, et un tracé effacé de l'écran, sans aucun refus** : la page relue par la vue après un
  journal pouvait avoir été lue **avant** une écriture dont la réponse était déjà venue. Ses résumés ne comptaient
  pas le tracé ; repris tels quels, ils l'effaçaient de l'écran et du compte. La règle : **l'enveloppe et les
  résumés ne sont repris que d'une lecture qui n'a croisé aucune écriture, et c'est le tableau qui la fait**
  (`refresh` ne reçoit plus la page ; il la relit une fois les écritures revenues, et recommence si une autre est
  partie avant le retour). Une lecture de plus par journal reçu (page légère : 0,4 à 1,1 ms dans le cœur, #621).
  C'est la règle des régions (« lecture et écriture croisées », lot W1.2) étendue à l'enveloppe.

**Les objets passent par les mêmes règles que les tracés** : lecture croisée avec une écriture, refus, « Annuler »
refusé, journal reçu pendant un geste ou une frappe, objet neuf gardé quand le tableau attend son journal. Un seul
chemin les porte (`commit`, `send`, `refused`). Une différence, voulue : un objet n'a qu'une place sur le tableau
(§ 4, amendement du 8 décembre), alors qu'un tracé peut être dans deux régions ; un objet relu dans une région
quitte donc celle où il était ici.

### Règles que ni l'ADR ni l'issue n'écrivent

Le plus simple a été choisi à chaque fois ; chacune est dans « À décider » de la PR.

- **Texte écrit en différé** (suggestion de la relecture, #621) : 400 ms après la dernière frappe, comme dans
  les documents, et une frappe écrite en plusieurs fois ne fait qu'un geste à annuler. Rien ne se perd pendant
  l'attente : la frappe part quand le champ est quitté, avant de changer de page ou d'onglet et avant de fermer
  l'application (`usePendingEdit`), et au démontage. Coût : une écriture par rafale au lieu d'une par touche (16 à
  34 ms chacune de 5 000 à 10 000 objets, #621).
- **Texte reçu pendant la frappe** (§ 4) : le cœur fusionne les deux frappes dans son `Y.Text` ; l'écran aussi.
  Le champ fusionne à trois (dernier texte connu du cœur, texte tapé, texte reçu), chaque côté lu comme un seul
  remplacement : à deux endroits, les deux sont gardés ; au même endroit, les deux ajouts sont gardés, celui d'ici
  d'abord. Le curseur reste devant le même caractère. Ce n'est pas une règle d'intégrité réécrite ici (ADR 0006) :
  le cœur refait sa propre différence sur le texte entier que le champ lui envoie ensuite.
- **Un cadre** ne tourne pas (le § 3 ne lui donne pas de `rotate`), se prend par son bord ou son titre (son
  intérieur reste libre pour encadrer ce qu'il contient), n'est pris par le lasso qu'en entier, et **se déplace
  seul** : il « ne possède rien » (§ 3), son contenu ne le suit pas.
- **Sélection** : un objet est pris quand son centre est dans la boucle (lasso ou rectangle), comme dans un
  carnet. Un objet inconnu n'est jamais pris avec d'autres ; touché, il est choisi seul, pour supprimer sa boîte.
  De loin (25 % et moins), les objets ne sont que des aplats dans les tuiles : seuls les tracés se prennent.
- **Redimensionner** : libre pour un objet seul (huit poignées, Maj garde les proportions) ; une image garde
  toujours les siennes (le format ne porte que sa largeur) ; les côtés d'un texte changent sa largeur, ses coins
  son échelle. Plusieurs choses à la fois : l'échelle unique du lasso des carnets, taille du texte comprise.
- **Collage d'un texte** (§ 8 : « post-it ou texte ») : un post-it ; au-delà de 280 caractères ou de 8 lignes, un
  texte libre.
- **Objets copiés** : dans le presse-papiers du système sous un type à nous, avec le texte des objets en clair
  pour les autres applications. Un moteur qui ne rend pas ce type : ce qui a été copié ici n'est retrouvé que si
  le presse-papiers le désigne vraiment, par ce texte s'il n'est pas vide, sinon (tracés, image, forme sans
  texte) parce qu'il ne porte rien d'autre. Une image du presse-papiers passe avant ce repli.
- **Formes de base** (§ 8) : rectangle, rectangle arrondi, ellipse, losange, triangle, hexagone, étoile, nuage,
  des identifiants de la bibliothèque des diagrammes. Le cadre se pose depuis l'outil Forme (touche `F`) et
  l'onglet Insérer.
- **Barre de la sélection** (§ 7) : « contour, remplissage » règle le champ `fill` d'une forme ; « police », le
  champ `font` d'un texte ; « aligner » aligne entre elles au moins deux choses choisies (le format n'a pas
  d'alignement du texte). Chaque commande n'apparaît que si un objet choisi a le champ qu'elle règle.
- **Clavier** : Tab **choisit** l'objet atteint (son cadre prend le focus), les flèches le déplacent de 5 unités,
  20 avec Maj (les pas du lasso des carnets) ; Entrée ouvre son texte ; Alt + F10 va à la barre de la sélection,
  où les flèches passent d'une commande à l'autre. Lettres des outils : `N`, `R`, `F`, `T`.
- **Un texte laissé vide** part avec son champ. Poser un objet et écrire dedans ne font qu'un geste à annuler ;
  un texte posé puis abandonné vide ne laisse donc rien dans l'historique, et un texte vidé revient avec son
  texte, jamais vide.
- **Ce qu'un texte occupe à l'écran.** Le cœur ne range qu'une ligne pour un texte (§ 3), et c'est cette ligne
  qui juge du bord du plan. Pour savoir si un texte touche l'écran (montage, toucher, sélection), la vue lui
  donne une hauteur crédible : celle que l'écran a mesurée quand il est monté, et jamais moins qu'une estimation
  d'après son texte, sa largeur et sa taille (une lettre comptée à 0,6 de sa hauteur). Sa région, elle, est
  lue par la couronne du § 3 : un texte de plus de 2 048 unités de haut n'apparaît que lorsqu'elle y entre.
- **La barre de la sélection** se pose au-dessus de la sélection, sinon dessous, sinon en haut du canevas, et
  jamais sur la palette ni sur annuler et le zoom. Trop large, elle défile sur une ligne, comme la palette
  (docs/UI.md § 8).
- **Un fichier déposé qui n'est pas une image** n'est pas importé, et c'est dit ; le dépôt est pris dans tous
  les cas, pour que le moteur n'ouvre pas le fichier.

### Relecture du lot (17 décembre 2026)

La relecture sur un Mac (Chromium et WebKit) a relevé neuf défauts, tous corrigés dans le lot, chacun avec son
essai :

- un tracé copié ici était recollé à la place d'une image copiée ensuite ailleurs (les deux sans texte) ;
- la zone de toucher de la poignée du haut recouvrait la moitié de la poignée de rotation, centre compris ;
- ⌘/Ctrl + D ne dupliquait pas un objet seul ;
- un texte plus haut que l'écran disparaissait quand on descendait dedans, et n'était pas pris par un rectangle
  de sélection qui contenait son centre (même cause : une seule ligne pour savoir s'il touche l'écran) ;
- le cadre de sélection d'un cadre couvrait son intérieur : ses objets ne se prenaient plus. Il laisse
  maintenant passer le pointeur, sauf sur ses bords, son titre et ses poignées ;
- la barre de la sélection recouvrait la palette devant une grande sélection ;
- un texte posé puis abandonné vide laissait deux gestes à annuler, dont un texte vide et invisible ;
- un fichier qui n'est pas une image, déposé sur le tableau, n'était pas arrêté.

### Ce que le lot ne fait pas, et pourquoi

- **Le dernier point connu des bouts d'un connecteur n'est pas réécrit** quand son objet bouge : ce lot n'écrit
  aucun connecteur. Tant que l'objet est lu, le connecteur le suit à l'écran ; son `point` enregistré, lui, date
  d'avant le déplacement. À régler au lot W1.4, qui écrit les connecteurs.
- **Ni guides d'alignement ni aimantation**, ni groupes, ni verrouillage : hors de l'issue.
- **L'onglet Insérer ne se glisse pas** sur le tableau : un clic pose au milieu de la vue.
- **Un objet entier part à chaque écriture** (c'est le contrat du § 3) : un champ changé ailleurs entre la
  lecture et l'écriture d'ici est réécrit avec sa valeur d'ici. Le cœur fusionne champ par champ ce qui arrive de
  deux appareils (§ 4) ; il ne peut pas savoir qu'un champ renvoyé tel quel n'était pas voulu. Sans effet à un
  seul appareil à la fois ; à revoir si la synchronisation en direct le montre.
- **Les deux remèdes du rendu sur un poste lent** : toujours pas pris.

**Ce que les mesures disent** (conteneur Linux sans GPU, Chromium en rendu logiciel, moteur de démonstration ;
détail dans `docs/PERFORMANCE.md`, « Tableau blanc : objets (lot W1.3) »). Les objets restent montés seulement près
de l'écran : sur le tableau de référence, les mesures du lot W1.2 sont les mêmes avant et après ce lot, à la
variation près d'un passage à l'autre. Rien de cela ne vaut pour l'application.

## Constats du lot W1.4 (17 décembre 2026)

Le lot W1.4 (#622) écrit les connecteurs et pose la bibliothèque de formes des diagrammes dans l'onglet Insérer.
Ce constat ne change aucune décision ; il dit ce que les § 3, 7 et 8 sont devenus dans le code, règle les deux
points que les lots W1.2 et W1.3 lui avaient laissés, et ce qui reste à trancher (repris dans la PR du lot, « À
décider »).

**Ce qui est fait comme écrit.** Outil connecteur dans la palette (§ 7), lettre `C` ; connecteurs entre objets,
tracé droit, à angles droits ou courbe **comme `edgePath` des diagrammes** (§ 8 : c'est le même code, voir plus
bas), flèche (aucune, au départ, à l'arrivée, les deux), pointillés, teinte du thème, étiquette ; réglages dans
la barre flottante, chaque commande seulement quand elle a un sens ; connecteur dont un bout disparaît **gardé,
dessiné en pointillés jusqu'au dernier point connu, sélectionnable et supprimable, rien ne le supprime d'office,
les deux bouts disparus entre ses deux points** (§ 3) ; bibliothèque de formes des diagrammes dans l'onglet
Insérer, sans onglet de plus (§ 7), posée par clic ou par glisser ; écriture à la fin du geste seulement ; clé `z`
calculée par le cœur.

### Bout disparu : le cœur le dit, rien n'est enregistré

Le lot W1.2 avait laissé la question (« la vue ne sait pas distinguer un bout disparu d'un bout dont la région
n'est pas encore lue »). La vue ne lit que les régions de l'écran et de sa couronne : un objet qu'elle n'a pas
lu peut aussi bien avoir été supprimé que se trouver plus loin. C'est donc au cœur de le dire (ADR 0006).

- **La règle** : le cœur rend, dans la page légère, `lostEnds`, les identifiants que vise un bout de connecteur
  et que le tableau n'a plus ; et dans la réponse d'une écriture, `ends`, l'état (`present`) des bouts que cette
  écriture a pu changer : les objets qu'elle écrit ou retire et qu'un connecteur vise, et les deux bouts des
  connecteurs qu'elle écrit. Le journal reçu passe par la page légère, que la vue relit.
- **Calculé, jamais enregistré.** Rien ne change dans le format : ni champ, ni schéma, ni migration ; une version
  d'avant ne voit rien de nouveau, et il n'y a pas d'état périmé à réparer quand l'objet revient d'un autre
  appareil. Une page légère renvoyée telle quelle par la vue ne l'écrit pas ; dans un contenu entier, `lostEnds`
  reste un champ inconnu comme un autre, gardé.
- **Coût** : une recherche dans l'index `whiteboard_items` (clé primaire `(board_id, item_id, …)`) par bout dont
  l'objet n'est pas dans l'enveloppe, à l'ouverture ; à l'écriture, seulement pour les objets que l'écriture
  nomme et qu'un connecteur vise. Aucune région n'est lue, et une écriture sans connecteur concerné (un tracé,
  un objet que rien ne relie) ne fait aucune recherche. Mesures : `docs/PERFORMANCE.md`, « Tableau blanc :
  connecteurs (lot W1.4) ».
- **Écartées** : un champ `lost` écrit dans le connecteur (il partirait au coffre et deviendrait faux sur
  l'appareil où l'objet revient) ; une commande à part (un aller-retour de plus à chaque ouverture et à chaque
  journal) ; lire toutes les régions (contraire au § 6).
- **Ce que la vue en fait** : un objet retiré ici rend tout de suite son bout disparu, sans attendre la réponse ;
  un objet présent ici n'est jamais dit disparu, quoi que dise la dernière liste reçue. « Annuler », un journal
  qui rend l'objet ou une écriture qui le recrée font redevenir le connecteur plein.

### Dernier point connu : réécrit avec ses objets

Le lot W1.3 avait laissé la question (« le dernier point connu des bouts d'un connecteur n'est pas réécrit quand
son objet bouge »). Un point périmé se voit dès que l'objet n'est pas lu ici : de loin, où les connecteurs sont
des traits entre leurs points (`FAR_LEVEL`), quand un bout est hors de l'écran, et quand l'objet est supprimé
ailleurs.

- **La règle** : chaque geste qui écrit ou retire un objet relié réécrit aussi ses connecteurs, **dans la même
  écriture**, donc dans le même geste à annuler. Objet déplacé, redimensionné ou tourné : le point suit sa
  nouvelle accroche. Objet supprimé : le point est posé là où était son accroche, pour que le connecteur ne
  bouge pas. Un connecteur écrit pour lui-même (créé, réglé, rattaché) pose ses deux points. Un bout dont l'objet
  n'est pas lu ici garde son point. Un connecteur dont aucun point ne change n'est pas écrit.
- **Coût** : un objet relié à cinquante connecteurs écrit cinquante et un objets à la fin du geste, en une
  transaction, l'état de l'enveloppe amendé une fois. Mesuré dans le cœur et dans la vue (`PERFORMANCE.md`).
  L'autre voie, ne réécrire le point qu'à la suppression, laissait un point faux de loin et hors de l'écran.
- **Ce que le cœur ne fait pas** : recalculer un point. Ce serait de la géométrie d'affichage (accroche d'un
  objet tourné, hauteur affichée d'un texte), que l'ADR 0006 laisse à la vue.
- **Deux appareils, et le champ du point.** Dans l'état Yjs, un objet est une carte de champs (§ 4), et `from`
  comme `to` étaient chacun **un seul champ**, objet visé, côté et point ensemble. La relecture du lot l'a montré :
  un appareil rattache le départ d'un connecteur à un autre objet ; l'autre, au même moment, déplace l'ancien
  objet, ce qui réécrit `from` en entier avec l'ancien objet visé. Le dernier écrivain l'emportait, et le
  rattachement, un geste voulu, était perdu une fois sur trois environ par une réécriture automatique (essai entre
  deux bases, 8 fois sur 22). La règle retenue : **dans l'état Yjs seulement, le point de chaque bout a son champ
  à lui** (`from.point`, `to.point`) ; `from` et `to` ne se réécrivent que si l'objet visé, le côté ou un autre de
  leurs champs change. Le rattachement et le point se fusionnent donc séparément : le rattachement est toujours
  gardé ; le point est celui du dernier écrivain de ce seul champ, périmé peut-être (l'ancien objet déplacé), et
  remis à jour à la prochaine écriture du connecteur. Le cœur recompose le bout à la lecture : la table, la forme
  d'échange, l'archive et l'interface ne changent pas, et rien n'est migré (aucune version publiée n'écrit de
  connecteur). Essai : `a_relinked_end_survives_a_move_of_its_former_object_elsewhere`, dans les deux ordres.
- **Ce que voit une version d'avant** (la 0.2.0-beta.17, lots W1.2 et W1.3) : elle lit l'état sans connaître
  `from.point`, qu'elle garde comme un champ inconnu. Pour qu'elle trouve encore un point, `from` et `to` portent
  aussi celui du moment de leur dernier changement (objet visé ou côté). Elle dessine donc le connecteur vers ses
  objets quand elle les a lus, et sinon jusqu'à ce point-là, qui peut dater d'avant le dernier déplacement ; de
  loin aussi. Rien n'est perdu : elle n'écrit aucun connecteur, et une page qu'elle réécrirait en entier (version
  restaurée) emporte ce champ tel quel, que cette version recompose.
- **Un appareil aux lots W1.2 ou W1.3** qui déplace puis supprime un objet relié ne réécrit pas le point de ses
  connecteurs : supprimé ensuite, l'objet laisse le connecteur aller jusqu'au point d'avant son déplacement. Un
  trait au mauvais endroit, rien de perdu ; le point est remis à jour à la prochaine écriture du connecteur ou de
  son autre objet.

### Une seule géométrie de connecteur

`edgePath` des diagrammes est devenu une enveloppe de `linkPath` (`features/diagram/edgeGeometry.ts`, sans
dépendance), que le tableau appelle aussi : pour deux objets droits, le tableau dessine exactement le tracé d'un
diagramme (essai à l'appui, sur trois tracés et six placements). La géométrie que le tableau avait à lui
(`connectorPath`, `ObjectsLayer.tsx`) est retirée. Ce qui reste propre au tableau, dans `connectors.ts` : l'accroche
d'un objet tourné (elle tourne avec lui ; à angles droits, sa direction est ramenée à l'axe le plus proche), celle
d'un texte (à sa hauteur affichée), un bout sans objet connu ici (son dernier point, tourné vers son côté
enregistré ou vers l'autre bout), et la prise par le tracé (une courbe découpée en 24 segments).

### Règles que ni l'ADR ni l'issue n'écrivent

Le plus simple à chaque fois ; chacune est dans « À décider » de la PR.

- **Créer** : avec l'outil Connecteur, glisser d'un objet à un autre, ou toucher l'un puis l'autre (au doigt,
  sans glisser). Le connecteur neuf est une courbe avec une flèche à l'arrivée, et il est choisi. Lâché sur une
  des quatre accroches de l'objet visé, le bout prend ce côté (`side`) ; ailleurs sur l'objet, aucun : il suit le
  côté qui fait face à l'autre bout, comme `facingSides` des diagrammes.
- **Cas simples** : un connecteur ne relie jamais un objet à lui-même ; deux connecteurs entre les mêmes objets
  sont permis ; un cadre et un objet d'un type inconnu se relient comme un autre (sur leur boîte) ; un bout
  lâché dans le vide ne crée ni ne rattache rien ; un tracé d'encre ne se relie pas. Un connecteur reçu d'ailleurs
  qui ne suit pas ces règles est gardé et dessiné tel quel.
- **Choisir** : par son tracé, à 6 px à la souris ; au doigt, à 22 px (44 px de zone), mais seulement là où il
  n'y a pas d'objet : il passe avant l'objet qu'il traverse quand on le touche de près, jamais quand on touche
  l'objet à côté de lui. Le lasso et le rectangle le prennent par le milieu de son tracé. La gomme ne prend que de
  l'encre. Tab passe aux connecteurs après les objets, ceux qui touchent l'écran ou un objet atteint.
- **Choisi** : pas de cadre, son tracé souligné, une poignée par bout (14 px, zone de toucher de 44 px qui se
  réduit quand les deux bouts sont proches à l'écran, pour ne jamais recouvrir l'autre). Une poignée tirée sur un
  autre objet y rattache le bout ; lâchée dans le vide, rien ne change. Entrée ou un second toucher ouvrent
  l'étiquette, écrite sur place au milieu du tracé, en différé comme le texte d'un objet. Il ne s'aligne pas et
  ne se déplace pas seul : il suit ses objets ; seul le point d'un bout sans objet suit une sélection déplacée
  (et les flèches).
- **Au clavier** : un objet choisi, `C` commence un lien depuis lui ; Tab et Maj + Tab passent d'un objet à
  l'autre (en boucle, sans quitter le canevas), les flèches choisissent un côté, Suppr revient au côté qui fait
  face, Entrée relie, Échap abandonne. « Changer l'objet de départ » ou « d'arrivée », dans la barre d'un
  connecteur choisi, mènent au même choix. Ce qu'il faut faire est lu une fois (annonce et message), pas affiché
  en permanence.
- **Nom pour un lecteur d'écran** : « Connecteur de A à B », chaque bout par le nom de son objet (« un objet hors
  de l'écran » s'il n'est pas lu, « un objet disparu »), suivi de l'étiquette.
- **Copier, coller, dupliquer** : un connecteur copié avec ses deux objets relie les copies ; avec un seul, son
  autre bout reste sur l'objet d'origine ; seul, ses deux objets restant ici, il n'est pas recréé (son double
  tomberait exactement sur lui). Le presse-papiers porte le
  tableau d'où vient la copie : collé dans un autre, un bout sans copie garde ce qu'il visait, son point suit la
  copie, et le cœur le dit disparu.
- **De loin** (25 % et moins) : un connecteur est un trait entre ses deux derniers points connus, en pointillés
  fins si un bout a disparu ; rien ne se prend.
- **Bibliothèque de formes** : la palette des diagrammes (recherche, formes récentes, catégories), sans son repli
  ni sa phrase d'aide dans un panneau. Une forme posée prend la taille que la bibliothèque lui donne et son texte
  de départ (classe UML, table) ; trois formes ont leur objet sur un tableau et deviennent cet objet, comme à la
  conversion du § 5 : la note un post-it, le conteneur un cadre, le texte un texte. Chaque forme est dessinée avec
  sa disposition de texte (centré, sous la forme, en bandeau, en compartiments) et son pictogramme ; un
  identifiant inconnu garde son repli, le rectangle, et se nomme par son identifiant.
- **Dépôt** : une forme glissée depuis l'onglet Insérer est le seul glisser parti de la fenêtre que le tableau
  accepte ; il se reconnaît à son type (`application/x-inkoi-shape`), pas à des fichiers. Une image de
  l'application glissée sur le tableau n'importe toujours rien.

### Relecture du lot (17 décembre 2026)

La relecture sur un Mac (Chromium et WebKit) a relevé neuf défauts, tous corrigés dans le lot, chacun avec son
essai :

- un bout rattaché sur un appareil pouvait être effacé par le déplacement de son ancien objet sur l'autre
  (« Deux appareils, et le champ du point », plus haut) ;
- un connecteur caché sous un objet lui prenait le clic : un connecteur touché de près ne passe avant un objet
  que s'il est dessiné au-dessus de lui (clé `z`) ;
- avec le onzième outil, la palette recouvrait annuler, rétablir et le zoom, panneaux ouverts, de 1 180 à 1 440 px
  de large. Les seuils des requêtes de conteneur ne suivaient plus sa largeur. La vue mesure maintenant la palette
  et le zoom et choisit leur place (`controlsLayout`, essayée de 280 à 2 000 px de large, à la souris et au doigt) ;
- les icônes des choix segmentés de la barre n'étaient pas centrées ;
- le message d'aide d'un lien au clavier s'empilait à chaque lien et couvrait la palette : il est lu à chaque fois,
  affiché une fois par session au plus, et retiré quand le lien finit ;
- un clic du milieu ou un clic droit finissait un lien en cours ; seul l'appui principal compte, et un doigt quand
  seul le stylet dessine déplace la vue ;
- dupliquer ou recoller seul un connecteur dont les deux objets restent en créait un double exactement superposé,
  invisible : rien n'est créé dans ce cas ;
- la barre d'un connecteur choisi couvrait l'objet qu'il relie : elle se pose autour du connecteur et de ses
  objets montés quand elle y tient ;
- une étiquette longue débordait sur les objets reliés : sur le tracé, elle finit par des points de suspension
  au-delà de trente caractères, le texte entier restant dans son champ et dans le nom lu.

### Ce que le lot ne fait pas, et pourquoi

- **Ni points de passage, ni évitement d'obstacles, ni guides d'alignement** : hors du lot.
- **L'étiquette est au milieu du tracé**, sans réglage de sa place.
- **Le cœur ne recalcule aucun point** : un objet déplacé par une version d'avant ce lot laisse un point périmé
  (plus haut).
- **Un connecteur vers un objet d'une région qui attend son journal** n'est pas distingué : l'objet est dans
  l'index, le bout est plein.

## Constats du lot W1.5 (18 décembre 2026)

Le lot W1.5 (#623) exporte un tableau en PNG, SVG et PDF et l'imprime. Il ne touche ni au cœur ni au format : le
contenu vient de la page entière (`fullPage`), comme pour une copie. Ce constat dit ce que les § 2, 3, 6 et 8 sont
devenus dans le code, les règles que ni l'ADR ni l'issue ne donnaient, et ce qui reste à trancher (repris dans la
PR du lot, « À décider »).

**Ce qui est fait comme écrit.** Formats PNG, SVG et PDF déclarés pour le type (`export/index.ts`) ; tableau entier,
un cadre ou la sélection, choisis dans la fenêtre d'export existante ; PDF d'une page par cadre ; couleurs
d'impression déclarées dans `contentColors.ts` (`WHITEBOARD_PRINT`, qui reprend `DIAGRAM_PRINT` et `PRINT_INK`) ;
taille maximale d'une image mesurée, et l'export réduit l'échelle et le dit ; export PNG du tableau de référence en
moins de 5 s, sans tâche longue (dans Chromium et WebKit sans interface, pas dans l'application).

### Une seule description, trois écritures (§ 2)

Le § 2 veut « une seule chaîne de rendu » pour l'écran et les exports. À l'écran, les objets sont des éléments HTML
mis en page par le navigateur. Un export ne peut pas les reprendre tels quels : un `foreignObject` ne s'ouvre pas
hors d'un navigateur et rend un canevas illisible dans WebKit. Le lot fait donc **une seule description d'un
morceau de tableau, la scène** (`whiteboard/scene.ts`), d'où sortent le SVG (`sceneSvg.ts`, qui sert aussi le PDF
et l'impression) et le PNG (`scenePaint.ts`, un canevas). Ce que la scène partage avec l'écran : la lecture des
objets, l'empilement (`byStack`, encre au-dessus des objets comme au lot W1.3), le contour de l'encre
(`strokeOutline`), les contours des formes (`shapeGeometry`) et leurs compartiments, le tracé et les accroches des
connecteurs (`linkPath`, `connectorAnchors`, `shownLabel`). Ce qui diffère, et pourquoi : la **mise en page des
textes**, que le CSS fait à l'écran (`whiteboard.css`), est refaite en calcul, règle par règle, chacune citée dans
le code : `pre-wrap` et `overflow-wrap: anywhere` (coupure après une espace ou un trait d'union, entre deux émojis,
mot trop long coupé entre deux graphèmes), demi-interlignage du CSS pour la ligne de base, marges du post-it,
centrage d'une forme, texte sous une forme (`max-content` entre sa largeur et 220 px), bandeaux, compartiments,
titre d'un cadre en points de suspension. Les largeurs sont **mesurées au canevas dans la police de l'écran**,
polices chargées d'abord (`document.fonts.load`), comme `textMeasure.ts` des carnets. Vérifié : sur 175 textes tirés
au hasard (mots longs, traits d'union, émojis, adresses, huit polices, gras, six tailles), Chromium coupe tous les
textes aux mêmes endroits que la scène, WebKit tous sauf un (une ligne qu'il laisse dépasser de 1/8 de pixel dans
une forme) ; les hauteurs des textes libres sont celles de l'écran au pixel près.

Le PNG est peint **sur la page**, pas dans un worker : seul un canevas de la page voit les polices que la page a
chargées (Inter, Caveat, Literata… embarquées), et un SVG passé en image ne les voit pas non plus, ses lignes ne
tomberaient plus aux mêmes endroits. Le travail est découpé en tranches de 12 ms (`pace.ts`) ; l'**encodage** du PNG
et l'écriture du **PDF**, eux, ne dépendent pas des polices de la page et tournent dans des workers
(`pngWorker.ts` avec un `OffscreenCanvas`, `pdfWorker.ts` avec pdfmake et pdf-lib), avec repli sur la page si la
WebView ne sait pas (`OffscreenCanvas` dans un worker : Safari 16.4, WebKitGTK récent).

### Règles que ni l'ADR ni l'issue n'écrivent

Le plus simple à chaque fois ; chacune est dans « À décider » de la PR.

- **Un cadre** : tout ce qui touche sa boîte sort, coupé à ses bords (objets, tracés, connecteurs, autres cadres) ;
  son titre sort au-dessus, hors de la découpe ; son bord garde sa place dans l'empilement.
- **La sélection** : ce qui est choisi, plus les connecteurs dont les deux objets sont choisis (ils vont avec eux,
  comme à la copie). Un connecteur choisi sans ses objets va jusqu'à leurs accroches, sans les dessiner. La
  sélection est celle de la vue au moment d'ouvrir la fenêtre, réduite à ce que la page lue contient encore.
- **Le PDF du tableau entier** : une page par cadre, dans l'ordre du plan (`readingOrder`) ; s'il reste quelque
  chose hors de tout cadre (un objet, un tracé ou un connecteur qui ne tient entier dans aucun), **une dernière page
  pour le tableau entier**, pour que rien ne manque. Sans cadre, une page. Chaque page a **la taille de ce qu'elle
  montre** (une unité, un pixel CSS, soit 0,75 point), au plus 200 pouces de côté (la limite des lecteurs PDF) :
  un cadre n'a pas de format de papier, et une feuille A4 imposerait une échelle arbitraire ; l'impression, elle,
  ajuste chaque page à sa feuille. Vectoriel : textes en Roboto (la police de pdfmake, qui a les lettres du serbe
  latin), émojis retirés (aucune police du PDF n'en a), images en PNG ou JPEG. **Le PDF est mis en page dans
  la police qu'il écrit** (relecture du lot) : pdfmake écrit tous les textes d'un SVG en Roboto ; coupés pour la
  police de l'écran, ils dépassaient (un texte en Caveat gras, 30 % plus large en Roboto) et le centré tombait
  à côté. Embarquer les polices de l'application n'est pas possible sans dépendance nouvelle : ce sont des
  `woff2` variables découpées par alphabet, alors que pdfkit n'embarque qu'un fichier par style et ne tire pas
  le gras d'un axe variable. Les textes du PDF sont donc mesurés en Roboto (les fichiers de pdfmake, chargés
  dans la page par `FontFace`, `pdfFonts.ts`) : leurs lignes peuvent tomber ailleurs qu'à l'écran, mais rien ne
  dépasse, le centré est centré (le moteur SVG de pdfmake centrant mal, chaque ligne est posée par son début)
  et le soulignement est à sa place.
- **Le fond sort** (points, quadrillage, lignes), comme à l'écran à 100 %, en couleur d'impression pâle, sur une
  feuille blanche. Dans un PNG réduit, son pas double tant qu'il ferait moins de 16 pixels, comme à l'écran.
- **Taille du PNG** : 2 pixels par unité ; au-delà du côté mesuré, d'une surface déjà refusée par le moteur, ou d'un
  **budget de 64 Mpx** qui ne dépend d'aucun moteur (256 Mo de pixels, un encodage de moins de 2 s ; au-delà, le
  tableau entier ne se lit plus de toute façon), l'échelle baisse et la fenêtre le dit avant l'export, en
  pourcentage du zoom (« le tableau à 16 % au lieu de 200 % »), puis le message de fin le répète. Sans canevas qui
  peigne, rien n'est annoncé et l'export dit qu'il ne peut pas faire de PNG.
- **L'impression** (menu de la page et fenêtre d'export) : avant ce lot, le menu ne la proposait pas pour un
  tableau, et `printPage` l'aurait refusée (« ce type de page ne peut pas être exporté »). Elle passe maintenant par
  les pages du PDF, chacune ajustée à une feuille A4 (en paysage si elle est plus large), comme un carnet. Depuis
  la fenêtre d'export, elle suit « Ce qui s'exporte » ; le menu de la page imprime tout le tableau. La feuille est
  un document à part : elle reçoit les `@font-face` des polices que les textes emploient (adresses absolues), et
  l'impression attend qu'elles soient chargées ; chaque ligne y a la largeur de l'écran à 0,6 % près. ⌘P n'est
  pas un raccourci de l'application : dans la WebView, il imprimerait la fenêtre telle qu'elle est.
- **Tableau qui attend son journal** (§ 4) : l'export reste possible, sur ce qui est arrivé ici, et la fenêtre le
  dit. Refuser aurait privé d'une copie lisible un tableau qu'on ne peut plus modifier.
- **Avant de lire** : une frappe en attente, un tracé en cours et les écritures parties du tableau ouvert sont
  enregistrés d'abord (`fullPage` attend `activeBoard.settle`).
- **Images** : absente ou illisible, sa place reste (l'aplat de l'écran) et l'export dit combien manquent, chacune
  comptée une fois, comme les décorations. Une image tournée sort tournée ; elle remplit sa place comme
  `object-fit: cover`.
- **Ce qui ne sort pas** : l'ombre des post-its (un filtre SVG que ni pdfmake ni d'autres logiciels ne lisent) ; un
  objet inconnu sans boîte, que l'écran ne dessine pas non plus ; les liens et identifiants internes (le SVG n'a que
  des textes, des tracés et des images en données, et des identifiants de découpe numérotés).
- **Annuler** : fermer la fenêtre arrête l'export entre deux tranches, rend le canevas, arrête les workers ; rien
  n'est enregistré ni annoncé.
- **Le worker du PNG dit d'abord s'il tient l'image** : son `OffscreenCanvas` peut être plus petit que le canevas
  de la page. Tant qu'il n'a pas dit oui, la page garde son canevas et l'encode elle-même (`toBlob`) s'il refuse,
  et ce refus vaut pour la session ; une fois l'accord donné, les pixels partent par bandes et le canevas est
  vidé.
- **Nom du fichier** : celui de la page, plus le titre du cadre ou « sélection ».
- **Une image n'est écrite qu'une fois dans un SVG** (`xlink:href`, que lisent SVG 1.1, les navigateurs, l'Aperçu
  rapide de macOS, les logiciels d'avant SVG 2 et pdfmake), une étiquette détourée n'est écrite qu'une fois
  (un aplat de la couleur du fond sous elle, que tout logiciel lit ; `paint-order` est du SVG 2,
  qu'un logiciel qui l'ignore peindrait par-dessus les lettres).

### Relecture du lot (18 décembre 2026)

La relecture sur le Mac (Chromium et WebKit) a relevé six défauts, tous corrigés dans le lot, chacun avec son
essai : chaque image écrite deux fois dans le SVG (96 % du fichier d'essai) ; la feuille imprimée sans les
polices de l'application (Caveat remplacée par une cursive 25 % plus large) ; le PDF coupé pour la police de
l'écran et écrit en Roboto ; pas de repli quand le worker du PNG refuse une grande image ; « Imprimer… » qui
ignorait « Ce qui s'exporte » ; une annulation pendant l'envoi des bandes qui laissait une promesse rejetée sans
écoute. Les essais ont trouvé en plus une étiquette de connecteur écrite deux fois dans le texte du PDF. Une seconde
relecture a écarté `paint-order` du fichier SVG (pas lu partout) et demandé cinq essais de plus.

### Ce que les mesures disent

Détail et méthode : `docs/PERFORMANCE.md`, « Tableau blanc : exports (lot W1.5) ». Sur le Mac de l'auteur, le
tableau de référence entier : PNG en 1,3 à 1,5 s (Chromium) et 2,0 à 2,2 s (WebKit), réduit au budget
(9 179 × 6 972 px) ; SVG en 0,9 à 1,3 s, 33 Mo ; PDF de 51 pages en 12,4 s (Chromium) et de 11 à 26 s (WebKit, très variable,
sur une machine chargée), 33 Mo, hors du fil de l'interface.
Aucune pause de l'interface au-delà de 50 ms, sauf au premier export d'une session (52 à 58 ms). Taille maximale
d'un canevas mesurée : 65 535 px de côté dans Chromium, 262 143 px dans WebKit, 268 Mpx de surface dans les deux.

### Ce que le lot ne fait pas, et pourquoi

- **Ni aperçu dans la fenêtre, ni réglage de l'échelle ou du fond** : hors de l'issue.
- **Pas de cible pour le PDF** du tableau entier (12 à 26 s) : l'ADR n'en donne pas ; il ne gèle pas l'interface.
- **Les émojis ne sortent pas dans le PDF**, comme dans les autres exports PDF.
- **Un SVG ouvert ailleurs** dessine ses textes dans les polices du poste qui l'ouvre : les lignes restent coupées aux
  mêmes endroits, mais une police plus large peut dépasser d'un rien.
- **Le PDF ne prend pas les polices de l'écran** (Roboto partout, plus haut) : un texte manuscrit y est en Roboto.

## Constats du lot W1.6 (18 décembre 2026)

Le lot W1.6 (#624) retire la création du mode `board` des diagrammes et ajoute « Convertir en tableau blanc ».
Aucun format enregistré ne change, aucune migration ; une commande s'ajoute au cœur. Ce constat dit ce que le § 5
est devenu dans le code, les règles que ni l'ADR ni l'issue ne donnaient, et ce qui reste à trancher (repris
dans la PR du lot, « À décider »).

**Ce qui est fait comme écrit.** Une page Diagramme en mode `board`, ou un bloc diagramme en mode `board`,
s'ouvre et se modifie comme avant (essais écrits avant tout changement, `boardRegression.test.tsx`, inchangés
ensuite) ; le bouton « Commencer un tableau blanc » a disparu du canevas commun à la page et au bloc ; le dossier
de démonstration crée une page Tableau blanc convertie de `retroBoard`, qui reste pour les essais ; « Convertir
en tableau blanc » est dans le menu de la page Diagramme en mode `board`, crée une nouvelle page à côté sans
toucher l'original, et rend compte ; la fonction est pure (`boardToWhiteboard`, `features/whiteboard/
fromDiagram.ts`) : `note` → post-it, `container` → cadre (texte → titre), `text` → texte, autre forme → `shape`
avec le même identifiant, `style.hue`, `style.fontSize` et `style.bold` → `hue`, `fontSize`, `bold`,
connecteurs → connecteurs (côtés, tracé, flèche, pointillés, teinte, étiquette), tracés → tracés au-dessus des
formes, entrée illisible de `ink` → objet inconnu gardé, mêmes coordonnées ; `docs/formats/diagram.md` dit que
le mode ne se crée plus et renvoie vers `docs/formats/whiteboard.md`.

### Le tableau converti naît d'un coup, dans le cœur

Un tableau naissait jusqu'ici vide (`pages_create`), puis recevait son contenu (`pages_update`, ou
`whiteboards_write`) : deux écritures, et entre les deux une page vide que rien ne retirait si la seconde
échouait. La conversion passe par une commande de plus, `whiteboards_create_beside` (`create_whiteboard_beside`,
`whiteboard_beside.rs`) : la page, à sa place juste après l'original, l'état Yjs de son enveloppe, ses objets
rangés par régions, leurs clés `z`, les états de ses régions et son texte cherché, **dans une transaction**. Un
refus ne laisse rien. Le tableau est créé ici (§ 4, amendement du 9 décembre 2026) : tenu, modifiable tout de
suite, jamais en attente, synchronisé comme un autre (essai entre deux appareils,
`a_board_converted_from_a_diagram_syncs_like_any_other`).

- **Le cœur ne convertit pas.** Le contenu d'un diagramme appartient à l'interface (`content.rs`, « contenu
  opaque », ADR 0006) : elle le traduit, le cœur range. Il ne vérifie pas non plus d'où vient ce qu'on lui donne :
  la commande crée un tableau à côté d'une page, quelle qu'elle soit.
- **L'ordre de la liste est l'empilement.** La conversion n'écrit aucune clé `z` (le cœur les calcule, § 3) : les
  objets arrivent du fond vers le devant, et chacun reçoit la clé suivante. Une clé déjà portée est remplacée.
- **Au-delà des bornes du plan : gardé où il est.** Une écriture de la vue au-delà est refusée (§ 3) ; ici,
  l'objet y était déjà dans le diagramme, et le refuser ferait échouer toute la copie. Il est rangé comme un objet
  reçu (région du bord), se dessine où il est, et le compte rendu le compte. Le pousser plus loin reste refusé.
- **Mesure.** Un diagramme fabriqué de 2 000 formes, 1 500 liens et 6 000 tracés de 40 points (8 Mo) : la
  fonction pure prend 16 à 46 ms dans Chromium ; le cœur crée le tableau en 1,3 s, hors du fil de l'interface
  (`docs/PERFORMANCE.md`, « Tableau blanc : conversion (lot W1.6) »). Le chemin d'écriture cherchait, pour chaque
  objet, qui portait déjà son identifiant parmi tous ceux déjà rangés : 6 s pour ce tableau. Un tableau sans
  aucun objet, rempli d'un coup, ne cherche plus rien (`Drafts::blank`) ; une écriture de la vue n'est pas
  concernée.

### Règles que ni l'ADR ni l'issue n'écrivent

Le plus simple à chaque fois ; chacune a son essai (`fromDiagram.test.ts`) et est dans « À décider » de la PR
quand elle se discute.

- **Empilement.** Les liens d'abord, puis les formes dans l'ordre de `nodes`, cadres compris, puis l'encre dans
  son ordre. C'est l'écran d'un diagramme : React Flow dessine les liens sous toutes les formes, les formes dans
  leur ordre, et le calque d'encre au-dessus. Un cadre n'a pas de place à part : un conteneur de diagramme n'en a
  pas non plus.
- **Identifiants.** Formes, liens et entrées d'encre n'ont pas de noms distincts entre eux, ni toujours de nom.
  Le premier à porter un nom le garde (formes, puis liens, puis encre) ; un nom vide, déjà pris, ou visé par un
  bout de lien sans être celui d'une forme, devient `<nom>~<n>`, que rien d'autre ne porte ni ne vise. Un bout de
  lien suit la première forme qui portait son nom ; un bout sans forme garde le nom visé, que rien ne porte.
- **Coordonnées.** Celles du diagramme, telles quelles : elles y sont absolues, dans un cadre comme ailleurs (un
  cadre « ne possède rien » des deux côtés). Rien n'est arrondi.
- **Sans équivalent : un champ `diagram` sur l'objet, pas un objet inconnu.** L'issue dit « tout ce qui n'a pas
  d'équivalent est gardé en objet inconnu ». C'est fait pour ce qui n'a **pas d'objet** : une entrée de `ink`
  illisible devient `{ type: "diagramInk", entry }`. Mais une forme repliée, un lien à la flèche inconnue ou un
  texte qui a une hauteur **ont** un objet : en faire des objets inconnus les rendrait invisibles et immuables
  pour garder un seul champ. Ce champ est gardé tel quel dans `diagram`, un champ inconnu de l'objet connu, que le
  tableau garde à chaque écriture (§ 3, « rien de perdu »). C'est un champ facultatif de plus, écrit par la seule
  conversion : le schéma reste 1.
- **Ce que le diagramme montre fait foi.** Un lien sans `path` est à angles droits dans un diagramme, une courbe
  dans un tableau : il est écrit `step`. Une flèche `start`, inconnue du diagramme, y est à l'arrivée : elle est
  écrite `end`, et `start` gardé dans `diagram`. Une note sans teinte est jaune (`yellow`) ; une note ou un texte
  sans taille écrit en 14 (un post-it sans taille écrirait en 20, un texte en 16).
- **Liens.** Vers une forme absente : gardé, sans point, non tracé, comme dans le diagramme, et compté. D'une
  forme vers elle-même : gardé tel quel, avec ses points (le tableau dessine ce qu'il reçoit ainsi, lot W1.4).
  Le tracé dessiné par le tableau est celui du diagramme (`edgePath`), pour chaque tracé et chaque côté : essai
  sur 240 placements.
- **Encre.** Une entrée de `ink` est un `InkStroke` des deux côtés : ce que le diagramme trace (`isStroke`)
  passe tel quel, champs inconnus compris, sans recopier ses points. Un outil inconnu est tracé au stylet des
  deux côtés ; le tableau ne le réécrit pas (`intact` faux).
- **Vue.** Le `viewport` du diagramme n'est pas repris : la dernière vue d'un tableau est propre à l'appareil
  (décision 9). La copie s'ouvre comme tout tableau ouvert pour la première fois : sur son premier cadre, sinon
  sur tout le tableau (`firstView`), jamais sur du vide.
- **Menu.** La commande n'est proposée que pour un diagramme en mode `board` qui se lit. Le mode est dans le
  contenu, que le menu n'a pas : la page est lue à l'ouverture du menu d'un diagramme, une fois par date de la
  page. Version plus récente, contenu illisible, autre mode : pas de commande ; si l'état change entre le menu et
  le geste, un refus expliqué, et rien n'est créé.
- **Après la conversion.** La page affichée ne change pas : une fenêtre (`Modal`) dit « Conversion en cours… »,
  puis rend compte, avec « Ouvrir le tableau blanc » (le focus y est) et « Fermer ». Fermée avant la fin, elle
  laisse la conversion finir, et une annonce propose d'ouvrir le tableau. Une conversion à la fois.
- **Titre.** « {titre} (tableau blanc) » ; s'il est déjà porté par une page voisine, un numéro le suit, le
  premier libre. Icône et couverture de l'original, comme une duplication.
- **Le menu de la page se parcourt au clavier.** Ses entrées n'étaient pas dans une `MenuList` (docs/UI.md § 4) :
  ouvert au clavier, il restait hors d'atteinte. Il l'est maintenant, pour toutes ses entrées.

### Autres chemins de création retirés

« Partout où elle existe » (§ 5) : outre le bouton et le dossier de démonstration, le modèle « Voyage » créait
sa carte du séjour en diagramme `board`. Elle est maintenant une page Tableau blanc, convertie par la même
fonction. L'assistant du diagramme ne propose que cartes mentales et flux ; ni la palette, ni « Nouveau », ni
l'import draw.io / Visio (qui ajoute au diagramme ouvert) ne créent ce mode. Ce qui **recopie** un diagramme
`board` existant le recopie tel quel : dupliquer, version restaurée, archive, modèle personnel, synchronisation.

### Ce que l'on voit, comparé au diagramme

Regardé dans Chromium, moteur de démonstration, clair et sombre, 1 280 et 390 px, `retroBoard` et un tableau
d'essai, au même zoom.

- **Post-it** : un rectangle arrondi à l'ombre légère, son texte en haut à gauche ; la note du diagramme a un coin
  plié et son texte centré. La marge intérieure d'un post-it est de 12 px, contre 10 : la boîte du texte perd
  4 px de chaque côté. Un texte qui remplissait exactement la note peut passer une ligne de plus et perdre le
  bas de sa dernière ligne à l'écran (rien n'est coupé dans les données ; le post-it se redimensionne).
- **Texte** : posé par son coin haut gauche, aligné à gauche, il grandit vers le bas ; dans le diagramme il est
  centré dans une boîte de hauteur fixe. Il se décale donc vers la gauche et le haut de sa boîte. **Teinté, il
  prend la couleur de sa teinte** ; dans le diagramme, la teinte d'un texte ne se voyait pas.
- **Cadre** : un contour en pointillés sans fond, son titre au-dessus, en 16 ; le conteneur du diagramme porte son
  titre dedans, en 12, et un fond quand il est teinté. Ce fond cachait les liens qui passaient dessous : ils se
  voient dans le tableau.
- **Forme sans teinte** : remplie d'un gris très léger (le remplissage d'une forme de tableau) ; dans le
  diagramme, de la couleur des surfaces. Les formes teintées sont identiques.
- **Détails** : gras en 700 contre 650 ; texte posé sous une forme en 14 contre 13.

### Ce que le lot ne fait pas, et pourquoi

- **Pas de conversion depuis un bloc diagramme** d'un document : l'ADR ne la prévoit que dans le menu de la page.
- **Pas de conversion d'office, pas de suppression du mode `board`, pas de conversion dans l'autre sens** (§ 5).
- **Le dossier de démonstration n'a plus de diagramme en mode `board`** (§ 5) : pour essayer la conversion devant
  le moteur de démonstration, il faut en fabriquer un (PR du lot, « À décider »).
- **La teinte d'un cadre** ne rend pas le fond du conteneur teinté : un cadre n'a pas de fond (§ 3).

## Constats du lot W1.7 (28 décembre 2026)

Le lot W1.7 (#625) ajoute le bloc « Tableau blanc » d'un document. **Aucune migration, aucune commande de plus,
aucun changement du format d'un tableau** : le cœur n'apprend qu'à compter ce bloc parmi les liens. Les six points que
l'ADR et l'issue laissaient ouverts, et la réponse de l'auteur, sont en fin de section.

**Ce qui est fait comme écrit.** Le bloc est une référence à la page et l'aperçu d'un cadre, pas une copie (§ 8) ;
il est dans le menu « / » et dans l'onglet Insérer, sans onglet de plus (§ 7) ; l'aperçu vient de la chaîne des
exports du lot W1.5 ; un clic ouvre le tableau sur ce cadre ; tableau ou cadre supprimé, le bloc le dit et reste.

### Le nœud

`whiteboardView` porte `pageId` et `frameId` (`null` : le tableau entier). Pas de titre gardé en secours, ni de
réglage d'affichage : l'image suit la largeur de son conteneur (page, colonne, bloc dépliant). Yjs fusionne les deux
attributs séparément : deux appareils qui choisissent en même temps deux tableaux différents peuvent laisser le
tableau de l'un et le cadre de l'autre. Le bloc dit alors « Cadre introuvable », et un nouveau choix le répare ;
rien n'est perdu, puisque rien n'est copié. Un document qui cite un tableau ne peut pas former de boucle : un
tableau ne contient pas de document.

Une version d'Inkoi d'avant ce lot ne connaît pas ce nœud : devant un document qui en contient un, elle suspend
l'édition au lieu de l'effacer (`sharedContent.ts`), comme pour tout nouveau bloc.

### Ce que devient la référence

| Geste                                 | Ce que montre le bloc                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| Tableau à la corbeille, puis restauré | « dans la corbeille », puis l'aperçu revient seul                               |
| Tableau parti avec sa page parente    | « introuvable » (la corbeille n'a d'entrée que pour le parent), puis il revient |
| Supprimé pour de bon                  | « introuvable » ; la référence reste                                            |
| Pas encore arrivé d'un autre appareil | « introuvable, ou pas encore arrivé », puis l'aperçu à la synchronisation       |
| Bloc copié, dupliqué, déplacé         | la même référence : le même tableau                                             |
| Document enregistré comme modèle      | la même référence : chaque document tiré du modèle cite le même tableau         |
| Archive exportée puis importée        | tenue : l'archive garde les identifiants, rien n'est réécrit                    |

Inkoi ne duplique pas un document entier ; ce cas n'existe pas.

**Journal verrouillé.** Une entrée scellée scelle son contenu, donc la référence, et n'est pas indexée : le tableau
n'a pas de rétrolien vers elle, et l'entrée fermée ne se lit ni ne s'exporte. Le tableau, lui, **n'est pas
scellé**, même créé depuis l'entrée : c'est une page à part, que l'on ouvre sans le code.

### L'aperçu

Il ne lit que la page légère et les régions du cadre, choisies par la règle de la vue : un millier d'objets sur
22 000 pour un cadre du tableau de référence. Un connecteur qui sort vers un objet non lu est tracé plein jusqu'à
son dernier point connu : il n'est pas dit disparu. Les couleurs sont celles de l'impression, sur feuille blanche,
dans tous les thèmes : même chaîne, même image à l'écran et dans le fichier.

La hauteur est bornée à `min(70vh, 30rem)`, la largeur à celle du conteneur et à celle du cadre à 100 % ; les
proportions sont toujours gardées. Un cadre très haut devient étroit, un cadre très large devient bas.

### Les exports

Le bloc est **remplacé par une image ordinaire** avant toute préparation propre à un format. Une première version le
laissait en place jusqu'à l'écriture du fichier : les essais passaient, mais le PDF fait dans un vrai navigateur
sortait un lien au lieu de l'image, parce qu'un PNG de canevas est transparent et que pdfmake ne l'intègre
qu'aplati (`pdfImages.ts`). Un essai rejoue ce cas avec un PNG à canal alpha.

Markdown : l'image en `data:` et sa légende, comme les autres images d'un document. Un aperçu qui ne peut pas
être rendu devient une phrase dans le fichier, et l'interface le dit.

### Ce que ce bloc permettrait

Un bloc diagramme en mode `board` (§ 5) pourrait être converti en tableau blanc, sous-page du document, et
remplacé par ce bloc sur le tableau entier. Hors de ce lot.

### Décisions de l'auteur (28 décembre 2026)

Les six points proposés par le lot, acceptés tels quels :

1. **Tableau sans cadre** : l'aperçu montre le tableau entier.
2. **Couleurs** : feuille blanche et couleurs d'impression, même en thème sombre, comme l'export.
3. **Où naît un tableau créé depuis le bloc** : sous-page du document, comme une base ou un portfolio ; il part donc
   avec lui à la corbeille.
4. **Limite de 6 000 objets à l'écran** : gardée ; au-delà, le bloc demande de choisir un cadre. L'export n'a pas cette
   limite. À revoir après une mesure dans l'application.
5. **Journal** : le tableau cité ou créé depuis une entrée verrouillée n'est pas scellé. Sceller un tableau serait un
   lot du cœur.
6. **Livre exporté en PDF ou en EPUB** : composé par le cœur, il ne montre pas l'aperçu et ne le dit pas, comme pour un
   bloc diagramme (la liseuse, elle, le montre). Hors du lot : une issue à part, pour les deux blocs
   (#700, faite depuis : l'interface rend les deux en images, le cœur les place).

## Constats du lot W1.8 (28 décembre 2026)

Le lot W1.8 (#626) ajoute quatre modèles de tableau : rétrospective, analyse SWOT, carte d'empathie et semaine. Ils
créent une page depuis le catalogue, ou se posent dans un tableau ouvert depuis l'onglet Insérer. Aucun format
enregistré ne change, aucune migration, aucune commande de plus, aucune règle du cœur modifiée (des essais
seulement). Ce constat dit les règles que ni l'ADR ni l'issue n'écrivent, ce que le lot ne fait pas, et ce qui
reste à trancher (repris dans la PR du lot, « À décider »).

**Ce qui est fait comme écrit.** Les modèles sont en tête du catalogue existant (`features/templates`), la
rétrospective du dossier de démonstration la première ; l'onglet Insérer d'un tableau a une section « Modèles »,
sans onglet de plus (§ 7), au motif des lignes voisines ; chaque modèle est fait de cadres, de post-its et de
textes ordinaires, aux teintes du thème, dans les trois langues.

### Une seule description par modèle

- **`features/whiteboard/templates.ts`** décrit les quatre modèles en objets de tableau, et rien d'autre ne les
  décrit : le catalogue, l'onglet Insérer et le dossier de démonstration y prennent leurs objets. La rétrospective
  de démonstration est ce modèle, plus trois traits d'encre propres à l'exemple (`retroInk`, `diagram/samples.ts`).
  Un essai la compare, objet par objet, à ce que donnait la conversion du diagramme `retroBoard` (lot W1.6) : seule
  la teinte des cadres change.
- **Tous les cadres des modèles sont teintés**, ceux de la rétrospective en vert et en orange, comme leurs post-its
  (décision de l'auteur, 28 décembre 2026 ; le dossier de démonstration change avec elle). Le pointillé d'un cadre
  sans teinte s'efface en thème sombre. `retroBoard` ne change pas : il sert aux essais de la conversion.
- **Rien ne distingue un objet de modèle** : mêmes champs qu'un objet posé à la main, pas de nom de modèle, pas de
  groupe enregistré. Une fois posés, ils se modifient un par un.
- **Identifiants neufs à chaque pose, aucune clé `z`.** Un objet réécrit sous un identifiant déjà présent
  remplacerait l'ancien : le même modèle posé deux fois donne deux jeux d'objets. Le cœur refuse en entier une
  écriture qui nomme deux fois le même objet (déjà le cas, maintenant essayé :
  `a_write_that_names_an_object_twice_is_refused_whole`), et calcule l'empilement, au-dessus de ce qui est là.
- **Langue** : celle de l'interface au moment de la pose, puis un contenu comme un autre, jamais retraduit.

### Règles que ni l'ADR ni l'issue n'écrivent

- **Semaine sans date, jours dans l'ordre de la langue** (`lib/weekdays.ts`, `Intl.Locale`) : lundi d'abord dans
  les trois langues de l'interface (son anglais est celui du Royaume-Uni) ; une langue dont la semaine commence le
  dimanche suivrait sans rien changer. Un tableau de semaine se réutilise ; une date écrite
  dans un titre serait fausse la semaine suivante, et rien ne la mettrait à jour. Le journal et l'agenda portent
  les dates.
- **Où un modèle se pose** (`freePlace`) : au centre de la vue, à l'échelle du plan (jamais à celle du zoom),
  ramené dans les bornes du plan s'il en sort. Place libre : il y reste. Place prise : il glisse vers la droite,
  juste après ce qui gêne, à 40 unités ; si le plan s'arrête avant, il glisse vers le bas ; s'il n'y a de place ni
  à droite ni en bas, il se pose au centre, au-dessus de la pile. Rien de ce qui est là n'est déplacé.
- **« Prise » se juge sur tout le tableau**, pas sur ce qui est monté à l'écran : objets, encre, titres des cadres,
  écritures en attente, et, pour une région pas encore lue, son emprise dans l'enveloppe. Cette emprise est un
  rectangle : le modèle peut donc se poser plus loin que nécessaire. **Limite** : le cœur ne met pas de texte en
  page, et un texte n'y compte que pour sa première ligne ; un modèle peut donc se poser sur les lignes suivantes
  d'un long texte d'une région jamais lue. L'élargir au jugé n'aurait pas de mesure : le résumé ne dit pas ce
  que la région contient.
- **La vue suit**, si le modèle n'est pas entier à l'écran : elle s'y rend, et s'éloigne s'il le faut, sans
  jamais s'approcher.
- **Un geste en cours est terminé d'abord** (tracé, déplacement, texte ouvert), puis le modèle se pose : deux
  entrées d'historique, et rien du geste n'est perdu.
- **Une pose = une écriture** (`whiteboards_write`), une entrée d'historique, tous ses objets choisis. Un modèle n'a
  pas de tracé : ses objets sont tous dans l'état Yjs de l'enveloppe, donc dans un seul journal, un seul fichier
  du coffre et un seul passage. L'autre appareil le reçoit entier ou pas encore, jamais à moitié
  (`a_template_posed_on_one_device_arrives_whole_on_the_other_in_one_journal`).
- **Tableau en attente de son journal** : l'onglet Insérer est remplacé en entier par le message qui le dit (règle
  du lot W1.3) ; la vue refuse aussi la pose de son côté.
- **Page créée depuis le catalogue** : créée puis remplie (deux écritures, comme tout modèle), ouverte une fois
  remplie. Écriture refusée : le refus est dit, et la page reste ouverte, vide, avec son titre ; l'écriture est tout
  ou rien, et supprimer une page que l'on vient de demander surprendrait. Elle s'ouvre sur son premier cadre, comme tout tableau jamais vu.
- **Aperçu du catalogue : un croquis, pas la chaîne d'export.** `sketch.ts` dessine les objets en SVG avec les
  jetons du thème. La scène de l'export (§ 8) mesure chaque texte, charge des polices et peint aux couleurs
  d'impression : trop pour une vignette de 200 px, et fausse en sombre. Le croquis s'arrête à 400 objets et 200
  tracés, pour un modèle personnel tiré d'un grand tableau. Coût : `docs/PERFORMANCE.md`.
- **Recherche du catalogue** : elle porte aussi sur le type de page (« tableau blanc », « tabla »).

### « Enregistrer comme modèle » sur un tableau

L'entrée était retirée du menu d'un tableau depuis le lot W1.5. Elle est ouverte, et le contenu relu à l'identique :
objets, images, encre, connecteurs, objets inconnus et fond (`boardTemplates.test.tsx`).

- **Images** : le modèle garde la référence de la pièce jointe. Le réglage `templates.user` compte comme une
  citation : le fichier reste quand le tableau est supprimé
  (`a_whiteboard_image_kept_by_a_user_template_outlives_its_board`).
- **Tableau en attente de son journal** : le modèle ne prendrait que ce qui est arrivé. La fenêtre le dit, sans
  l'interdire.
- **« Mes modèles » au clavier** : ses cartes ne s'ouvraient qu'à la souris, pour tous les types ; corrigé.

### Ce que le lot ne fait pas, et pourquoi

- **Pas d'entrée directe dans le menu « Nouveau »** : il n'a que deux livres, les autres modèles y passent par
  « Depuis un modèle ».
- **Pas de « Mes modèles » dans l'onglet Insérer** : ni l'ADR ni l'issue ne le demandent, et un modèle personnel peut
  être un tableau entier, avec de l'encre répartie sur plusieurs régions.
- **Pas de modèle avec image ou encre, ni à télécharger** : hors du lot.

## Constats du lot W1.13 (30 décembre 2026)

Texte riche dans un post-it, une forme ou un texte (#703), dans le périmètre confirmé par l'auteur le 28 décembre 2026.
Aucune décision de cette ADR n'est changée : un champ facultatif de plus (§ 3), schéma 1 et journal inchangés. Le
format est décrit dans [`docs/formats/whiteboard.md`](../formats/whiteboard.md), « Texte riche ».

- **`text` reste le texte, la mise en forme est à côté** (`rich`). Mettre du Markdown ou du HTML dans `text` aurait
  montré ses signes à une version d'avant et dans la recherche. Des positions (« gras de 3 à 9 ») se seraient décalées
  à la première lettre tapée par une version qui ne les connaît pas. `rich` porte donc sa propre copie du texte et se
  recale sur `text` ; le prix est un texte mis en forme écrit deux fois.
- **Pas d'attributs dans le `Y.Text`.** Ils auraient fusionné deux mises en forme faites en même temps, mais une version
  d'avant relit ce `Y.Text` en texte simple, puis réécrit l'objet sans eux dans sa table : au retour, rien ne dirait
  laquelle des deux copies fait foi. Conséquence assumée : deux appareils qui mettent en forme le même objet en même
  temps gardent tout le texte, et la mise en forme du dernier.
- **Une ligne reste une ligne** : une liste est un attribut de ses lignes, sans niveau. Les listes imbriquées ne sont
  pas dans le périmètre ; un champ de plus sur la ligne les porterait.
- **Un lien se souligne sans changer de couleur** : la couleur du texte est déjà tenue lisible sur chaque teinte de
  post-it, l'accent du thème ne l'est pas.
- **Les exports ne portent pas l'adresse des liens** : la règle du lot W1.5 (« rien d'interne » dans un fichier) reste,
  et le moteur SVG de pdfmake ne sait pas les écrire. Le texte est souligné, c'est tout.
- **Vérifié** : 240 objets tirés au hasard (post-its, textes dans cinq polices, six formes ; 1 120 lignes) sont coupés
  aux mêmes endroits à l'écran et dans la scène, dans Chromium et dans WebKitGTK 2.52. L'écriture (raccourcis, listes
  tapées, barre) est essayée dans les deux.

## Amendement du § 7, accepté le 29 décembre 2026 (#704)

- Statut : **accepté** par l'auteur le 29 décembre 2026 (réponse « Accepter variante A », vers 23 h 50 UTC, soit le
  30 à l'heure de Paris), proposé le même jour avec une maquette sur l'écran réel, devant le moteur de
  démonstration. L'accord porte sur le texte ci-dessous, sur la **variante A** de la lisibilité (un voile du fond de
  la page derrière chaque morceau ; la variante B, un texte détouré sans voile, est écartée) et sur les propositions
  qui l'accompagnaient, reprises dans les « Constats du lot W1.14 ». Livré par le lot W1.14.

**La demande** (auteur, 28 décembre 2026) : « j'aimerais que le tableau blanc couvre toute la zone de contenu, y
compris le titre. Je ne pense pas qu'il soit intéressant d'y mettre une couverture par exemple, et les informations
d'en-têtes pourraient être affichées en transparence afin de maximiser l'espace d'affichage ».

**La phrase remplacée** (§ 7, premier point) : « Le canevas occupe la surface de la page (`.main`) : page large comme
un diagramme (`PageView.tsx`, `wide`), en-tête de la page gardé (titre, fil d'Ariane), aucune barre de plus
au-dessus. »

**Le texte accepté** (écrit dans le § 7) :

- **Le canevas occupe toute la surface de la page** (`.main`), d'un bord arrondi à l'autre, sans gouttière ni cadre.
  **L'en-tête de la page est posé sur le canevas**, sans fond ni trait, et ne retient le pointeur que sur ses
  commandes : on dessine sous le titre. Aucune barre de plus au-dessus.
- **Un tableau blanc n'a pas de couverture.**

Le reste du § 7 ne change pas (palette, barre de sélection, panneau de droite, zoom, état vide, coque teintée). Le
diagramme et les autres types de page gardent leur en-tête et leurs gouttières. Une page écrite par une version plus
récente (`isReadOnlyPage`) ne montre pas de canevas : elle garde l'en-tête ordinaire.

### Ce que devient chaque élément de l'en-tête

| Élément                                               | Avant                  | Depuis                                                                                                                                               |
| ----------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fil d'Ariane                                          | au-dessus du titre     | **reste visible**, posé sur le canevas, quand la page a un parent                                                                                    |
| Icône                                                 | tuile de 54 px         | **reste visible**, à la hauteur d'une commande (`--control-h`), devant le titre ; un appui ouvre le sélecteur, comme avant                           |
| Titre                                                 | plusieurs lignes       | **reste visible**, au même endroit, **modifiable sur place** ; une seule ligne, finie par des points de suspension ; entier pendant qu'on le modifie |
| Menu « … »                                            | à droite               | **reste visible**, à droite                                                                                                                          |
| Pastille du type                                      | sous le titre          | **onglet Infos**                                                                                                                                     |
| Date de modification                                  | sous le titre          | **onglet Infos**                                                                                                                                     |
| Étiquettes                                            | sous le titre          | **onglet Infos** (lecture et modification) ; « Étiquettes » du menu « … » ouvre l'onglet                                                             |
| Description                                           | sous le titre          | **onglet Infos** (lecture et modification) ; « Description » du menu « … » ouvre l'onglet                                                            |
| Boutons d'ajout (étiquettes, description, couverture) | au survol de l'en-tête | étiquettes et description : menu « … » et onglet Infos ; **couverture : retirée** pour ce type                                                       |

Les éléments visibles **s'effacent** pendant un geste sur le canevas (tracé, déplacement d'objet ou de la vue,
pincement, molette) et quand la sélection passe dessous ; ils reviennent après le geste. Un en-tête effacé ne retient
pas le pointeur et **reste dans l'ordre de tabulation** ; il ne s'efface jamais tant que le focus du clavier est
dedans. Sous « réduire les animations », il disparaît et revient sans transition.

**Lisibilité sans fond** (variante A). Chaque morceau (fil d'Ariane, titre et son icône, menu) porte un voile du
fond de la page derrière lui seul, à 82 %, écrit avec les jetons de la page ; en contraste élevé, un fond plein et
un trait. L'espace entre les morceaux reste au canevas, pour l'œil comme pour le pointeur.

### La couverture déjà enregistrée

Une couverture enregistrée sur un tableau (avec ou sans « titre sur la couverture ») **reste dans les données** :
elle n'est ni affichée, ni réécrite, ni effacée, y compris après un changement de titre ou une synchronisation ; elle
part toujours dans les exports de données et le coffre. Le titre d'une page « titre sur la couverture » s'affiche à
la place commune. « Ajouter une couverture » sort du menu « … » et de l'en-tête pour ce type. La carte d'une page
(aperçu d'un lien, d'une sous-page) ne dessine plus la couverture d'un tableau. La **couverture de bibliothèque**
(le dos et le plat du livre, `appearance.cover`) est un autre objet : elle n'est pas touchée.

### La vue

- « Tout afficher », le zoom sur la sélection, l'ouverture sur un cadre et la première vue cadrent dans la zone
  libre **sous l'en-tête** : rien n'arrive dessous.
- **Vue enregistrée** (`viewMemory.ts`, point du monde au centre de l'écran et zoom) : le format ne change pas. Le
  point enregistré se lit désormais au milieu de la zone libre sous l'en-tête, qui est aussi, à quelques pixels près,
  le milieu de l'ancien canevas. À la première ouverture après la mise à jour, le zoom et la position horizontale ne
  bougent pas ; le contenu remonte de 27 px à 1 280 px et de 20 px à 390 px pour un en-tête sans étiquettes ni
  description (davantage si l'ancien en-tête en portait), et tout ce qui était visible le reste, hors de l'en-tête.
- **Fenêtre basse** : la page ne défile jamais ; le canevas prend la hauteur qui reste, sans hauteur minimale.

## Constats du lot W1.14 (30 décembre 2026)

Le lot W1.14 (#704) livre l'amendement du § 7 : le canevas sur toute la surface de la page, l'en-tête posé dessus,
pas de couverture. Aucun format enregistré ne change, aucun schéma, aucune commande, aucune dépendance ; le cœur
n'est pas touché, le moteur de démonstration non plus. Ce constat dit ce que l'amendement est devenu dans le code,
les choix acceptés avec lui, ceux que le lot a faits seul, et ce qui reste à trancher (repris dans la PR du lot,
« À décider »).

**Ce qui est fait comme écrit.** `.page-scroll` n'a plus de gouttière ni de défilement pour un tableau, le canevas
remplit `.main` sans cadre, à ses coins arrondis ; le fond et son motif vont jusqu'aux bords ; la coque garde la
teinte de la page (aucune variable de plus, rien sur `:root`). L'en-tête est rendu par `PageView` et posé par la vue
(`head`), avant le canevas dans le document : l'ordre de tabulation est en-tête, canevas, palette. Il porte le fil
d'Ariane, l'icône, le titre et le menu « … » ; le type, la date, les étiquettes et la description sont dans l'onglet
Infos (`BoardInfo`), où ils se lisent et se modifient, et « Description » ou « Étiquettes » du menu ouvrent cet
onglet. Quand on y ferme un champ (Échap, validation), le focus revient au bouton d'ajout ou à ce qui vient d'être écrit, jamais sur `<body>`. Aucune entrée de couverture, bandeau jamais dessiné, classes `has-cover` et `title-on-cover` jamais
posées ; la couverture enregistrée n'est ni lue pour l'affichage, ni réécrite. Une page d'une version plus récente
(`isReadOnlyPage`), une ligne de base en pleine page, l'aperçu d'une version, le bloc d'un document et la fenêtre du
prototype ne passent pas par là : ils ne changent pas.

**Choix acceptés avec l'amendement** (29 décembre 2026).

- **Pointeur.** La bande de l'en-tête ne prend pas le pointeur ; ses morceaux le prennent. Un appui qui commence sur
  le titre modifie le titre (souris, doigt, stylet) ; entre le titre et le menu, il va au canevas ; un tracé parti
  du canevas passe sous le titre, tous ses points écrits.
- **Effacement.** Après 4 px de mouvement (un clic ne le fait pas clignoter), tout de suite au second doigt et à la
  molette ; retour 600 ms après la fin du geste. Il s'efface aussi quand ce que l'on a choisi passe sous lui (boîte
  de la sélection à 12 px près, poignée de rotation comprise), et la barre flottante ne monte jamais sur lui
  (`placeBar`, `ceiling`). Par l'opacité seule : il reste dans l'ordre de tabulation, et ne s'efface jamais tant que
  le focus du clavier est dedans. Le fondu suit `--motion-duration` ; « réduire les animations » le coupe (règle
  commune de `base.css`).
- **Pincement parti de l'en-tête.** Un doigt seul posé sur le titre reste au titre. Dès qu'un second doigt se pose,
  sur l'en-tête ou sur le canevas, le premier est rendu au moteur (`engine.pointerDown`, pointeurs capturés par la
  couche du canevas) : c'est le pincement ordinaire, qui n'écrit rien. Le focus passe alors du titre au canevas. La
  souris et le stylet ne sont jamais rendus : avec « stylet seulement », le stylet sur le titre modifie le titre,
  le doigt sur le canevas déplace la vue.
- **Vue.** La vue mesure la hauteur de l'en-tête (`ResizeObserver`) et la donne au moteur (`engine.top`) : « tout
  afficher », le zoom sur la sélection, l'ouverture sur un cadre, la première vue et la pose d'un modèle cadrent
  dans la zone libre sous lui (`fitRect`, `centredOn`, `viewRect`, paramètre `top`). La vue enregistrée garde son
  format ; son point se lit et s'écrit au milieu de la zone libre, sans dérive d'une ouverture à l'autre (voir
  « Relecture du lot » : ce n'était pas vrai dans un livre avant elle).
  Ce que l'on pose sans viser (modèle, forme de l'onglet Insérer, collage au clavier) arrive au milieu de cette
  zone, et la mini-carte montre et vise la même zone.
- **Fenêtre basse.** La page ne défile jamais ; plus de hauteur minimale de 420 px dans la page.
- **Couverture ailleurs.** La carte d'une page (`pagePreview.ts`) ne dessine plus la couverture d'un tableau. La
  couverture de bibliothèque (`appearance.cover`, « Couverture du carnet… ») reste. La conversion d'un diagramme
  copie encore sa couverture dans les données du tableau, où elle n'est pas affichée : rien n'est perdu.
- **Largeur du voile.** Celle du texte du titre, pas celle du champ : le champ est posé sur la réplique du titre,
  qui donne sa largeur au morceau.

**Choix faits par le lot, à confirmer.**

- **Le fil d'Ariane est écrit en `--text`**, pas en `--text-muted` comme ailleurs et comme sur la maquette acceptée.
  Derrière un voile à 82 %, le pire que l'on puisse glisser dessous (du noir sous une palette claire, du blanc sous
  une sombre) laisse `--text` à 7,7 pour 1 au moins dans chaque palette, mais `--text-muted` entre 3,9 et 4,9 : sous
  4,5 dans plusieurs palettes claires. L'icône du menu reste en `--text-muted` (3 pour 1 au moins, seuil d'une
  icône). `whiteboard.css.test.ts` calcule ces rapports pour chaque palette de `themes.css`.
- **Ce qui suivait l'en-tête le suit sur le canevas** : le navigateur d'un livre (un tableau peut en être une
  partie), l'en-tête et la navigation d'un journal. Ils prennent le pointeur comme les autres morceaux, et la zone
  libre commence sous eux (130 px à 1 280 px et 170 px à 390 px pour une partie de livre, contre 84 et 112 px). Les
  cartes « précédente / suivante » du bas de page ne sont plus rendues pour un tableau, qui n'a plus de bas de
  page : le navigateur du haut porte les deux mêmes liens. À 390 px, ce navigateur tient sur une ligne (sur deux, il prenait 50 px de plus au canevas) : le titre du livre s'y réduit à quelques lettres.
- **Bandeaux de lecture seule.** La vue n'en a qu'un : l'avis du tableau qui attend son journal. Il est posé sous
  l'en-tête, sur le canevas, et la zone libre commence sous lui (`--wb-top`). La copie figée n'affiche pas de
  bandeau dans la vue ; l'aperçu d'une version est un autre écran (`VersionPreview`) ; un import en cours ne montre
  qu'un curseur d'attente. Le titre d'un tableau qui attend son journal reste modifiable, comme celui de toute page
  dans ce cas : c'est une métadonnée.
- **« Tout afficher » ne compte pas la palette du bas**, comme avant ce lot : un objet tout en bas du contenu peut
  se trouver sous elle. La zone libre du lot n'enlève que le haut.

**Le tracé en cours ne coûte rien de plus.** L'effacement est un attribut (`data-gesture`, `data-under`) posé sur
l'élément de la vue par un effet, jamais un état React : aucun composant n'est rendu quand l'en-tête s'efface ou
revient. L'écouteur `pointermove` qui reconnaît le geste n'est posé qu'à l'appui, compare deux nombres, et se
retire dès les 4 px passés : à partir de là, seul le moteur reçoit les points. La sélection sous l'en-tête n'est
recalculée que quand la sélection ou la vue change, pas pendant un tracé. Un essai compte les rendus d'un témoin
placé dans l'en-tête pendant soixante points : zéro (`WhiteboardHead.test.tsx`).

**Mesures** (tableau de référence du § 6, méthode des « Constats du lot W1.2 », même machine sans GPU ; détail dans
`docs/PERFORMANCE.md`, « Tableau blanc : toute la surface de la page »). Le banc officiel ouvre la fenêtre du
prototype, qui n'a pas d'en-tête et ne change pas de taille : il dit seulement que le chemin commun n'a pas bougé.
La page réelle est mesurée à part, dans la démo, avant et après.

| Mesure (cible du § 6)                              | Avant (canevas 634 × 543) | Après (canevas 698 × 745)  |
| -------------------------------------------------- | ------------------------- | -------------------------- |
| Ouverture, premier rendu (< 400 ms)                | 249–290 ms                | 209–233 ms                 |
| Déplacement et zoom, 95ᵉ centile (60 images par s) | 16,7–16,8 ms              | 16,7–16,8 ms               |
| Images de plus de 50 ms, tâches longues            | aucune                    | aucune                     |
| « Tout afficher », première fois                   | 282–376 ms                | 282–301 ms                 |
| Trait, latence au 95ᵉ centile (traitement)         | 5,6–6,2 ms (0,4–0,5 ms)   | 5,7–8,2 ms (0,4–0,5 ms)    |
| Tuiles à 100 % (mémoire)                           | 41 (10,2 Mo)              | 46 (11,5 Mo)               |
| Tuiles au zoom minimum, « tout afficher »          | 202 (50,5 Mo)             | 258 (64,5 Mo), aucun oubli |

Le canevas gagne la moitié de sa surface (+ 51 % à 1 280 × 800, de 344 000 à 520 000 pixels) : cinq tuiles de plus
à 100 %, cinquante-six au zoom minimum, toujours sous le plafond de 96 Mo, sans tuile oubliée. À 390 × 844, après :
canevas de 372 × 751, 26 tuiles à 100 %, 174 au zoom minimum (43,5 Mo), ouverture en 142 à 167 ms. Le banc
officiel, rejoué en alternant le build d'avant et celui d'après : ouverture 46–61 ms contre 49–59 ms, déplacement
et zoom à 16,7–16,8 ms des deux côtés, traitement d'un point à 0,4–0,5 ms des deux côtés. Sa latence du trait au
95ᵉ centile varie de 4 à 17 ms d'un passage à l'autre **dans les deux builds** (un point tombé juste après une image
attend la suivante) : ce centile ne départage rien sur cette machine, la médiane (2,4 à 3,9 ms) et le traitement
oui. Aucune cible n'est déclarée tenue pour l'application : comme au lot W1.2, elles restent à juger dans WKWebView
et WebView2.

### Relecture du lot (30 décembre 2026)

La relecture, faite deux fois dans Chromium et dans WebKit, a trouvé deux défauts et six points mineurs, puis une
régression de la première correction et un défaut du menu ; tous sont corrigés dans le lot.

- **La vue gardée dérivait dans un livre** (23 px par ouverture, sans toucher au canevas). Le navigateur d'un livre
  arrive après le montage (son plan se lit de façon asynchrone), comme l'avis de lecture seule : la vue était placée
  avec l'en-tête du premier instant (84 px), puis enregistrée en quittant avec celui d'après (130 px). Deux règles
  la tiennent maintenant, dans `WhiteboardView.tsx` :
  - **La vue d'ouverture se recalcule tant que personne n'y a touché.** Quand la hauteur gardée libre grandit
    (`keepTop`), la vue visée, la vue gardée ou la première vue est reposée avec la nouvelle hauteur : elle est la
    même que l'en-tête arrive avant ou après, en une ou en deux fois. Un appui ou une touche dans la vue, ou tout
    changement de la vue, y met fin : ensuite, un en-tête qui change ne déplace plus rien. Un en-tête qui rétrécit
    ne repose rien non plus : rien n'est caché, et c'est ce qui arrive en quittant la page. Dans un livre, le
    contenu descend donc de 23 px au moment où le navigateur se pose, quelques millisecondes après l'ouverture.
  - **Le point gardé est pris quand la mise en page est celle que l'on voit** : quand la vue est posée, quand elle
    bouge, quand on touche au tableau (appui, touche). En quittant, ce point déjà pris est écrit tel quel : le
    canevas et l'en-tête ont alors déjà changé de taille (la page suivante est rendue avant le démontage), et relire
    la vue à ce moment déplaçait le point. Le même défaut existait avant le lot (69 px par ouverture dans un livre,
    dans l'autre sens). La vue d'ouverture est gardée elle aussi, comme avant le lot : c'est la « dernière vue » de
    la décision 9, et sa date dit à `viewMemory` que le tableau vient d'être vu. Une première correction ne gardait
    que les vues déplacées ; la seconde relecture a montré qu'un tableau où l'on avait posé un post-it sans bouger
    la vue se rouvrait recadré sur son contenu.
- **Le champ du titre défilait sous la frappe dans Chromium** (le moteur de WebView2) : `white-space: nowrap`
  repliait les espaces de la réplique qui donne sa largeur au champ, plus étroite que lui dès que le titre finissait
  par un espace ou en contenait deux de suite. Le titre est en `white-space: pre` : une ligne, espaces gardés des
  deux côtés. Mesuré dans Chromium : « Mon » suivi de trois espaces tient dans 66 px sans défiler (53 px et 12 px de
  défilement avant).
- **La molette sur une pièce de l'en-tête** déplace et zoome le canevas comme à côté (l'en-tête est le voisin du
  canevas, pas son enfant ; le navigateur d'un livre prend toute la largeur).
- **Le texte d'attente d'un titre vide** est en `--text-muted`, pas en `--text-faint` comme sur une page : sur le
  voile, le plus pâle tombait à 3,4 pour 1 dans la palette la moins contrastée ; `--text-muted` reste à 3,8 au
  moins, au-dessus du seuil d'un grand texte (3 pour 1), tenu par un essai pour chaque palette.
- **« Afficher la description »** du menu ouvre l'onglet Infos d'un tableau, où elle se lit, quand ce tableau est la
  page ouverte. Depuis l'arborescence, le menu d'un tableau qui n'est pas ouvert montre sa description sans ouvrir
  le panneau de la page que l'on regarde, et sans changer de page (comme pour un document).
- **Un titre très court** garde la largeur d'une commande (44 px au doigt, par le jeton).
- **Pincement parti du titre** : le doigt est rendu au moteur là où il est, pas là où il s'est posé ; s'il a glissé
  avant que le second n'arrive, le zoom ne saute pas. Le pointeur n'est suivi sur la fenêtre que tant qu'un doigt
  attend sur l'en-tête, jamais pendant un tracé.
- **Une image ou une forme lâchée sur une pièce de l'en-tête** arrive sur le canevas, là où on la lâche ; un texte
  glissé dans le titre reste au titre, et ce que l'on lâche sur un menu ouvert depuis l'en-tête (rendu ailleurs,
  mais enfant de l'en-tête pour React) n'arrive pas sur le canevas, qui est derrière lui.

Ces corrections n'ajoutent rien au chemin du trait : deux écouteurs de plus à l'appui et à la touche, qui posent un
booléen et prennent le point à garder (trois opérations, comme quand la vue change), et aucun rendu React. Aucun
n'écoute les points d'un tracé.

## Ce qui n'a pas été vérifié

- **Le texte riche dans l'application** (#703) : ni WKWebView, ni WebView2, ni un clavier d'écran, ni une méthode de
  saisie (japonais, accents composés), ni deux vrais appareils avec un coffre (leur fusion est essayée dans le cœur).
- **Le tableau sur toute la page** (#704) : regardé dans Chromium sans interface, devant le moteur de
  démonstration, à 1 280 et à 390 px, en clair et en sombre. Ni WKWebView, ni WebView2, ni WebKitGTK, ni WebKit ; ni
  un vrai doigt ni un stylet (le pincement parti du titre, le stylet avec « stylet seulement » et les 44 px sont
  essayés par des évènements simulés et lus dans la feuille) ; ni la capture du pointeur rendue au canevas sur un
  vrai écran tactile (`setPointerCapture` d'un doigt posé sur un autre élément) ; ni un lecteur d'écran sur
  l'en-tête effacé ; ni une vue réellement enregistrée par une version d'avant (le décalage de 27 et 20 px est
  calculé sur les tailles relevées). La dérive de la vue gardée trouvée à la relecture ne se reproduisait pas dans
  le Chromium de la session (le canevas y a une taille nulle au démontage) : elle est rejouée par un essai qui
  allonge l'en-tête après l'ouverture, et dans la démo avec un plan de livre retardé.
- **Le bloc d'un document dans l'application** (#625) : inséré, choisi, ouvert, exporté dans Chromium sans interface,
  devant le moteur de démonstration ; les liens par le cœur, dans ses essais. Ni WKWebView, ni WebView2, ni
  WebKitGTK, ni le doigt ou le stylet (44 px lus dans la page), ni deux vrais appareils avec un coffre, ni la
  mémoire réelle des canevas, ni le temps d'une lecture à travers l'IPC, ni une imprimante.
- **Les modèles dans l'application** (#626) : catalogue, onglet Insérer et tableaux regardés dans Chromium sans
  interface, devant le moteur de démonstration, à 1 280 et 390 px. Ni WKWebView, ni WebView2, ni WebKitGTK, ni un
  vrai doigt ou un stylet, ni deux vrais appareils avec un coffre (deux bases dans les essais du cœur). Un modèle
  personnel tiré d'un très grand tableau est un réglage de plusieurs mégaoctets : sa durée d'écriture et de
  lecture n'est pas mesurée.

- **La conversion dans l'application** (#624) : menu, fenêtre et tableau converti regardés dans Chromium sans
  interface, devant le moteur de démonstration ; la commande du cœur, par ses essais et entre deux bases. Ni
  WKWebView, ni WebView2, ni WebKitGTK, ni WebKit, ni le doigt sur le menu et la fenêtre, ni un vrai diagramme
  `board` d'un profil existant (ceux des essais sont fabriqués), ni la durée d'une conversion à travers l'IPC.

- **Les connecteurs dans l'application** (#622) : créés, rattachés, étiquetés et suivis dans Chromium sans
  interface, devant le moteur de démonstration ; le bout disparu par le cœur, dans ses essais et entre deux
  bases. Ni WKWebView, ni WebView2, ni WebKitGTK, ni le doigt ou le stylet sur les poignées de bout (zones lues
  dans le CSS, prise au doigt essayée par des évènements simulés), ni deux vrais appareils avec un coffre.

- **La vue dans l'application** (#620) : tout ce qui est mesuré l'est dans un navigateur sans interface (Chromium
  en rendu logiciel dans le conteneur ; Chromium avec le GPU et WebKit de Playwright sur un Mac, à la relecture),
  devant le moteur de démonstration. Ni WKWebView, ni WebView2, ni WebKitGTK, ni un stylet, ni le cœur et
  l'IPC derrière la vue (ouverture, lecture d'une région, premier « tout afficher », écriture d'un tracé). La
  méthode pour un Mac est dans `spikes/whiteboard/README.md` (« Dans l'application »).
- **Le pincement à deux doigts sur un écran tactile, le rejet de la paume et le bouton gomme d'un stylet** : essayés
  par des évènements simulés, pas sur un appareil.

- **Une vraie version publiée devant une archive à la version 2** (#656) : le refus est constaté en faisant tourner
  le cœur du commit `9011f20`, pas l'application installée ; le message affiché (« créée par une version plus
  récente d'Inkoi ») est lu dans son code.
- **L'archive d'un tableau dessiné par une vraie vue** (#656) : la vue existe depuis le lot W1.2 (#620), mais
  les tableaux des essais et de la mesure restent fabriqués ; le poids des états d'un tableau dessiné au stylet
  n'est pas connu.

- **Les deux moteurs dans une vraie WebView** : le prototype W1.0 (§ 2) a été mesuré dans Chromium et WebKit sans
  interface, sur un conteneur Linux lent sans GPU et sur un Mac rapide (Chromium avec et sans GPU ; WebKit de macOS,
  GPU non vérifié). Restent à mesurer dans WKWebView, WebView2 et WebKitGTK de Tauri, au stylet : la latence, les
  images réellement présentées et la mémoire de la WebView, canevas compris. La méthode est prête
  (`spikes/whiteboard/README.md`). Le coût d'un état Yjs de 20 000 tracés, que le prototype n'enregistrait pas,
  est mesuré au lot W1.1 (`docs/PERFORMANCE.md`, « Tableau blanc : cœur (lot W1.1) »).
- **Un poste modeste avec GPU**, par exemple un portable Windows et sa WebView2 : ni le conteneur (lent, sans GPU) ni
  le M4 Pro (rapide) ne lui ressemblent, et l'écart entre les deux n'est attribué ni au processeur, ni au GPU, ni au
  portage de WebKit.
- **L'option A avec l'encre en tuiles** n'a pas été construite : elle est jugée par sa borne basse, le mode `board`
  sans aucune encre.
- **Les remèdes du rendu sans GPU** (objets en tuiles pendant le zoom, tuiles posées en calques), gardés comme des
  options, ne sont pas essayés ;
  seule la cause du zoom lent dans WebKit sans GPU l'est, en cachant la couche des objets ou ses ombres.
- **Le coût d'un retour sur une zone dont les tuiles ont été oubliées**, une fois le plafond de mémoire atteint :
  mesuré au lot W1.2 dans le conteneur (33 à 67 ms), pas dans une WebView.
- **La carte de champs par objet et le `Y.Text` des post-its** : essayés et mesurés au lot W1.1 (« Constats du lot
  W1.1 », plus haut). Le lot W1.3 envoie le texte entier après chaque rafale de frappes, devant le moteur de
  démonstration, qui n'a ni `Y.Text` ni autre appareil. Reste non vérifié : deux appareils qui tapent dans le
  même post-it, avec le cœur et un vrai coffre.
- **Les objets dans l'application** (#621) : créés, déplacés, écrits et collés dans Chromium sans interface,
  devant le moteur de démonstration. Ni WKWebView, ni WebView2, ni WebKitGTK, ni un stylet ou un doigt sur les
  poignées (zones de 44 px lues dans le CSS, pas touchées), ni le presse-papiers du système dans ces WebView (le
  type à nous peut ne pas y être rendu : le repli est essayé, pas le moteur), ni un fichier glissé depuis le
  Finder ou l'Explorateur.
- **Ce qu'une version d'avant fait d'un état Yjs reçu pour une page de type inconnu** : essayé au lot W1.1 (point 3
  de l'essai sur le code d'avant).
- **Une vraie version publiée d'avant** devant un tableau : la sonde du lot W1.1 fait tourner le cœur du commit
  `682fa1b` dans ses essais, pas l'application installée, ni sur macOS ni sur Windows.
- **Une vraie 0.2.0-beta.13 devant un appareil tenu par l'amendement du 9 décembre 2026** : son comportement (elle
  attend les journaux d'un tableau toujours `yjs`, elle garde l'amorce tardive devant une copie figée lue seule) est
  lu dans son code, pas essayé avec son binaire. Dans les essais de ce lot, l'appareil d'avant est celui de la sonde
  (`OlderDevice`), qui ne connaît pas le type.
- **Un tableau tenu en Yjs dès sa création, écrit par une vraie vue** : la vue existe (lot W1.2), mais elle n'a
  été essayée que devant le moteur de démonstration. Le poids des états sans synchronisation et le temps d'un tracé
  sont mesurés par l'outil du cœur, pas au stylet.
- **Un tableau qui attend sans fin** (archive importée, appareil d'origine disparu) : le cœur le tient en lecture
  seule et la copie modifiable en sort ; l'avis et son bouton sont écrits au lot W1.2 et essayés devant le moteur
  de démonstration, pas devant un vrai coffre.
- **Les thèmes d'Excalidraw** au-delà du clair et du sombre : repris de l'ADR 0008, pas revérifiés. Le poids, la
  licence et l'origine des polices, eux, ont été vérifiés sur la version 0.18.1.
- **Le pincement du pavé tactile** (reçu comme une molette avec Ctrl dans Chromium) dans les trois WebView :
  WebView2, WebKitGTK et WKWebView.
- **La taille maximale d'une image d'export dans les WebView de l'application** : mesurée au lot W1.5 dans Chromium
  et WebKit sans interface (« Constats du lot W1.5 »), pas dans WKWebView, WebView2 ni WebKitGTK. L'export ne
  suppose rien : il mesure le côté et essaie le canevas avant de s'en servir.
- **Les exports dans l'application** (#623) : produits et regardés dans Chromium et WebKit sans interface, devant le
  moteur de démonstration ; ni le cœur derrière, ni la fenêtre d'enregistrement du système, ni les workers dans
  une WebView de Tauri (`OffscreenCanvas` dans WebKitGTK), ni une imprimante.
- Le poids du canevas maison est mesuré (7,2 Ko gzip pour le prototype, contre 30 à 60 Ko estimés), celui du
  canevas complet (gomme, lasso, sélection, connecteurs) ne l'est pas.
