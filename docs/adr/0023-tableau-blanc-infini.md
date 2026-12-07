# 0023. Tableau blanc infini : une vue à part

- Statut : **accepté** (7 décembre 2026 ; proposé le même jour), avec les onze réponses proposées : voir
  « Décisions prises à l'acceptation », en fin de fichier.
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

Ce que fait le code aujourd'hui (relu le 7 décembre 2026, `main` à `c43abc8`) :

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

|                                 | A. React Flow, comme le mode `board`                                         | B. Canevas maison sur l'encre des carnets                                   | C. Excalidraw (plan B de l'ADR 0008)                                                  |
| ------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Licence                         | MIT (vérifié)                                                                | —                                                                           | MIT (vérifié, 0.18.1)                                                                 |
| Latence du trait                | Même tracé en cours que les carnets ; outil de mesure branché, aucun chiffre | Même code que les carnets : 13,8 ms au 95ᵉ centile (mesuré, carnet de démo) | Son propre dessin à main levée ; non mesurée                                          |
| Tracés nombreux                 | Un `<path>` par tracé, tous dans le DOM (vérifié) ; à revoir en canevas      | Tuiles de canevas : seul ce qui est à l'écran se dessine (à écrire, estimé) | Rendu sur canevas, conçu pour cela (non mesuré ici)                                   |
| Objets nombreux                 | Formes hors écran démontées au-delà de 150 (vérifié)                         | Même principe, à écrire                                                     | Pris en charge                                                                        |
| Thèmes, jetons, contraste élevé | Total : nœuds React et variables CSS (vérifié)                               | Total                                                                       | Clair ou sombre, palette et style « croquis » à lui (ADR 0008, non revérifié)         |
| Clavier et accessibilité        | Clavier repris par Inkoi (`disableKeyboardA11y`, `onKeyDown`)                | Tout à écrire, sur le modèle du diagramme                                   | Raccourcis et annonces à lui, hors des conventions d'Inkoi                            |
| Poids du lot                    | 56 Ko gzip, déjà chargé par les diagrammes (mesuré)                          | Encre : 2,4 Ko gzip (mesuré) ; canevas neuf : 30 à 60 Ko gzip (estimé)      | 338 Ko gzip à l'ouverture, 2,4 Mo en tout, 13 Mo de polices (mesuré)                  |
| Hors ligne                      | Oui                                                                          | Oui                                                                         | Polices sur un CDN par défaut ; à embarquer (`EXCALIDRAW_ASSET_PATH`)                 |
| Format et synchronisation       | Le nôtre                                                                     | Le nôtre                                                                    | Le sien, à traduire dans les deux sens ; une seconde encre, différente de `InkStroke` |
| Ce qu'il apporte                | Poignées, connecteurs, mini-carte                                            | Une seule chaîne de rendu pour l'écran et les exports                       | Tout un tableau blanc, prêt                                                           |
| Effort                          | Moyen à élevé : l'encre et le rangement sont à refaire de toute façon        | Élevé                                                                       | Moyen pour l'afficher ; élevé pour les thèmes, la synchronisation et la conversion    |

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

- **Un état Yjs par région**, plus un état du tableau pour l'enveloppe (cadres et connecteurs compris).
- **Identifiant d'un état de région : `<tableau>@<rx>,<ry>`**, pas `#`. Le `#` est le séparateur des pages de carnet
  (`ynotebook.rs`, `PAGE_SEPARATOR`) : `apply_remote_doc` envoie tout identifiant qui en contient vers
  `refresh_notebook`, et `split_doc_id` sert aussi à trouver la page propriétaire d'un état et le format de son
  journal (quatre appels, tous dans `ydoc.rs`). Ces appels passent par une seule fonction, qui rend la page
  propriétaire et la nature de l'état (page de carnet, région de tableau, page entière) ; un essai vérifie qu'un état
  de région n'atteint jamais le chemin des carnets, et l'inverse. Les identifiants de page sont des UUID, sans `@`.
- **Fusion, une nouveauté** : dans une région, une carte `wbItems`, une entrée par objet, **elle-même une carte de
  champs** (texte JSON). Ni les carnets ni les diagrammes ne font cela : dans un carnet, `images` et `texts` sont
  chacun un seul champ de la page, et un tracé modifié est retiré puis réinséré ; dans un diagramme, une forme est une
  seule valeur JSON. La carte de champs permet de déplacer un post-it sur un appareil et de changer sa teinte sur
  l'autre en gardant les deux.
  - **Coût** : une carte Yjs et ses métadonnées par objet, et un élément par champ écrit. **Les tracés n'en ont pas** :
    un tracé reste une seule valeur, comme dans un carnet, ce qui limite le surcoût aux quelque 2 000 objets du
    tableau de référence. Poids de l'état et temps d'amorce mesurés au lot W1.1.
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
- **Objet qui change de région pendant qu'un autre appareil le modifie** : il peut se retrouver dans les deux
  régions, avec le même identifiant. Le cœur garde les deux, et donne un nouvel identifiant au second à sa prochaine
  écriture : un doublon visible, rien de perdu (même parti que l'ADR 0005 pour les blocs déplacés).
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
  pointeur ; pincer à deux doigts à l'écran ; de 5 % à 800 %.
- **Stylet et doigt** : le stylet dessine ; le doigt déplace la vue quand « stylet seulement » est actif, comme dans
  les carnets (`penOnly`, rejet de la paume). Un second contact pendant un tracé l'abandonne (`pinching`).
- **Clavier** : flèches pour déplacer la vue (sans sélection) ou l'objet choisi (Maj : grand pas), `+` et `-` pour le
  zoom, `0` pour 100 %, Maj + 1 « tout afficher », Maj + 2 « zoom sur la sélection », Tab et Maj + Tab d'un objet à
  l'autre dans l'ordre de lecture (cadres d'abord). Raccourcis déclarés dans `src/lib/shortcuts`.
- **Vue d'ensemble** : « tout afficher » se calcule sur les bornes des régions et de l'enveloppe, sans lire les
  objets. Mini-carte à la demande, fermée par défaut. Les cadres forment le plan du tableau (onglet Infos) : un clic y
  amène la vue.
- **Hors écran, rien ne se dessine.** L'encre se peint par tuiles de canevas, gardées en mémoire tant qu'elles
  servent, redessinées au changement de palier de zoom ; seul le tracé en cours est redessiné pendant l'écriture
  (règle de CLAUDE.md). Les objets ne sont montés qu'à l'écran. De loin, une région se dessine depuis une image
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

- **Le canevas occupe la surface de la page** (`.main`) : page large comme un diagramme (`PageView.tsx`, `wide`),
  en-tête de la page gardé (titre, fil d'Ariane), aucune barre de plus au-dessus.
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
11. **Texte d'un post-it modifié sur deux appareils hors ligne** : **texte fusionné** comme celui d'un document (un
    `Y.Text` par objet à texte, la différence calculée par le cœur), pas le dernier écrivain.

## Ce qui n'a pas été vérifié

- **Les performances du mode `board` sur un grand tableau** : l'outil de latence y est branché, mais aucun chiffre
  n'est publié, ni pour la latence ni pour la fluidité. Le coût d'un état Yjs de 20 000 tracés est estimé à partir
  de deux mesures des carnets qui ne le donnent pas directement. C'est l'objet du prototype W1.0.
- **Le canevas maison** : poids (30 à 60 Ko gzip) et tenue des cibles sont des estimations.
- **La carte de champs par objet et le `Y.Text` des post-its** : poids de l'état, temps d'amorce et comportement des
  fusions décrits au § 4 sont lus dans le fonctionnement de Yjs, pas essayés ; ils le seront au lot W1.1.
- **Ce qu'une version d'avant fait d'un état Yjs reçu pour une page de type inconnu** : `apply_remote_doc` ne
  regarde pas le type de la page (`ydoc.rs:1378-1418`), mais la suite n'a pas été suivie jusqu'au bout. Le format 4
  propre aux tableaux rend la question sans objet ; un essai sur le code d'avant le confirmera au lot W1.1.
- **Les thèmes d'Excalidraw** au-delà du clair et du sombre : repris de l'ADR 0008, pas revérifiés. Le poids, la
  licence et l'origine des polices, eux, ont été vérifiés sur la version 0.18.1.
- **Le pincement du pavé tactile** (reçu comme une molette avec Ctrl dans Chromium) dans les trois WebView :
  WebView2, WebKitGTK et WKWebView.
- **La taille maximale d'une image d'export** (PNG du tableau entier) dans ces WebView : au-delà, l'export réduit
  l'échelle ou découpe ; à mesurer au lot W1.5.
- **Le build complet** n'a pas pu être lancé dans cette session (sous-module `vendor/bestiaire` absent) : le poids de
  React Flow est mesuré seul, pas celui du morceau de la page Diagramme.
