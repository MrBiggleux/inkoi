# Architecture

## Choix techniques

### Pourquoi Tauri 2 (et pas Electron, ni une UI 100 % Rust)

| Critère                       | Tauri 2                                    | Electron              | UI Rust native (egui, Iced, Slint) |
| ----------------------------- | ------------------------------------------ | --------------------- | ---------------------------------- |
| Windows / macOS / Linux        | ✅                                          | ✅                     | ✅                                  |
| **Android / iOS**              | ✅ (officiel depuis la v2)                  | ❌                     | partiel                            |
| **Navigateur**                 | ✅ même frontend                            | ✅                     | ❌ (ou WASM limité)                 |
| Taille / mémoire               | ~10 Mo, WebView du système                 | ~150 Mo, Chromium     | très léger                         |
| Éditeur riche, encre, thèmes  | écosystème web (ProseMirror, Canvas, CSS) | idem                  | tout à réécrire                    |
| Cœur en Rust                   | ✅                                          | ❌ (Node)              | ✅                                  |

Tauri est le seul choix qui coche à la fois **Rust**, **mobile** et **navigateur** avec une seule base de code
d'interface. Les points sensibles (stockage, appels IA, connecteurs, clés) restent dans le cœur Rust.

### Frontend : React + TypeScript + Vite

- **TipTap 3** (sur ProseMirror) pour l'éditeur à blocs : schéma de document robuste, extensible, collaboratif à terme.
- **perfect-freehand** + Canvas 2D + Pointer Events pour l'encre.
- **Zustand** pour l'état global (proche d'un service Angular injecté, sans boilerplate).
- **Motion** pour les animations, pilotées par le thème (désactivables, vitesse réglable).
- **dnd-kit** pour le glisser-déposer du kanban et du calendrier (souris, doigt, clavier).
- **Lucide** pour les icônes, **Inter** (embarquée, aucune requête réseau) pour la typographie.

## Couches

```
┌───────────────────────── Interface (src/) ─────────────────────────┐
│ app/        coque : barre latérale, palette, vue de page           │
│ features/   editor · ink · theme · ai · connectors · settings      │
│ store/      état global (Zustand)                                  │
│ lib/        storage · ai · connectors  ← abstraction de plateforme │
└───────────────┬───────────────────────────────┬────────────────────┘
                │ Tauri (invoke)                │ Navigateur
┌───────────────▼──────────────┐   ┌────────────▼───────────────────┐
│ src-tauri/  commandes IPC    │   │ IndexedDB, SDK Claude, fetch   │
├──────────────────────────────┤   └────────────────────────────────┘
│ notylus-core        SQLite   │
│ notylus-ai          HTTP     │
│ notylus-connectors  HTTP…    │
│ notylus-links       HTTP     │
└──────────────────────────────┘
```

`src/lib/storage` expose un contrat unique (`Storage`) implémenté deux fois : SQLite via Rust et IndexedDB.
Le reste de l'interface ignore sur quelle plateforme elle tourne.

## Modèle de données

- **Page** : `id`, `parentId` (arborescence), `title`, `icon`, `kind`, `content` (JSON), `position`, `cover`.
  `cover` (migration SQLite n° 2) : `{ type: "gradient" | "color" | "image", value, y }` ; les images importées sont
  réduites (1800 px, JPEG) et stockées en `data:` avec la page, les liens doivent être en `https:`.
  `kind` vaut `document`, `notebook`, `database`, `spreadsheet` ou `folder` (dossier sans contenu).
- Document : `content` = JSON ProseMirror (avec le nœud `calc` pour les blocs de calcul, les marques `textStyle`
  (couleur) et `highlight` (couleur de surlignage)). Le calcul dans le texte est une règle de saisie (`inlineCalc.ts`) :
  il n'ajoute que du texte. L'italique `*…*` suit la règle Markdown (pas d'espace intérieur) pour ne pas avaler les `*`.
- Carnet : `content` = `{ paper, paperColor, strokes[] }`, chaque tracé = outil, couleur, taille, points `{x, y, p}` en
  coordonnées de page (indépendantes du zoom). Les papiers sont générés en SVG (`features/ink/paper.ts`) : le même
  dessin sert à l'écran, dans les miniatures et dans les exports PDF.
- Base de données (`features/database/model.ts`) : `properties` (colonnes typées, options colorées), `rows`
  (valeurs par id de propriété), `views` (tableau, kanban groupé par une sélection, calendrier sur une date ; filtres,
  tris, colonnes masquées, agrégats). Toutes les opérations sont des fonctions pures (`ops.ts`), testées.
- Tableur (`features/spreadsheet/model.ts`) : cellules non vides indexées par référence (`B7`), saisie brute
  (`=SOMME(B2:B6)`) + mise en forme, graphiques décrits par une plage.
- Le cœur Rust empêche de déplacer une page dans sa propre descendance (même règle côté IndexedDB).

## Formules

`src/lib/formula/` : tokeniseur, analyseur (précédence Excel), évaluateur et calcul d'une feuille avec résolution des
dépendances et détection des cycles (`#CYCLE!`). Noms de fonctions français et anglais, séparateur `;` ou `,`,
nombres à virgule. Le même moteur sert au tableur, aux propriétés « Formule » des bases (`prop("Prix")`) et aux blocs
de calcul des documents.

## Rappels

Les échéances viennent des propriétés « Date » des bases de données (`features/database/agenda.ts`). Toutes les
30 secondes, `store/agenda.ts` déclenche les rappels échus : notification système (`tauri-plugin-notification`
ou API Notification du navigateur) et toast dans l'application. Une ligne est « terminée » si une case est cochée
ou si son statut est une option marquée « terminé ». Limite actuelle : les rappels ne sonnent que si l'application
est ouverte.

## Export

`features/export/` convertit chaque type de page : Markdown, HTML autonome (aussi utilisé pour l'impression), Word
(`docx`), PDF (`pdfmake`, chargé à la demande), CSV (séparateur `;` + BOM pour Excel en français), SVG pour les
carnets. L'enregistrement passe par la boîte de dialogue native (`tauri-plugin-dialog` + commande `write_file`
recevant le fichier en binaire brut) ou par un téléchargement dans le navigateur.
- Les migrations SQLite sont versionnées via `PRAGMA user_version` (`crates/notylus-core/src/store.rs`).

## Aperçus de liens

- `crates/notylus-links` (sans Tauri) récupère l'aperçu d'une adresse : l'API **oEmbed** du site si elle est connue
  (YouTube, Vimeo, Dailymotion, Spotify, SoundCloud), sinon la page HTML lue jusqu'à `</head>` (1 Mo au plus,
  8 s, 5 redirections) puis analysée : Open Graph → Twitter Cards → `<title>` / `meta description`, icône la plus
  nette. Seuls `http` et `https` sont acceptés. `cargo run -p notylus-links --example apercu -- <url>` pour tester.
- Commande Tauri `link_preview` ; les images des aperçus viennent des sites (`img-src https:` dans la CSP) et les
  liens s'ouvrent dans le navigateur du système (`tauri-plugin-opener`).
- Navigateur : le CORS interdit de lire les pages des autres sites. Seules les API oEmbed ouvertes (YouTube, Vimeo)
  donnent un aperçu complet ; ailleurs, la carte se limite au domaine et à l'icône.
- `src/lib/links.ts` met les aperçus en cache pour la session ; le bloc `linkPreview` (TipTap) enregistre titre,
  description et image dans le document, ce qui permet l'affichage hors ligne et l'export (Markdown, HTML, Word, PDF).

## Encre et stylet

1. `pointerdown` → capture du pointeur ; en mode « stylet seul », le doigt est ignoré (`touch-action: pan-y`).
2. `pointermove` → `getCoalescedEvents()` récupère tous les échantillons, pas seulement un par image.
3. Seul le tracé en cours est redessiné sur un canvas dédié ; les tracés validés sont sur un autre canvas.
4. `pointerup` → le tracé rejoint la page ; sauvegarde différée.

Le bouton gomme des stylets (Surface Pen, Wacom) est reconnu via `event.buttons & 32`.

## IA

- **Sans abonnement** : clé personnelle ou modèle local, configurable dans les réglages.
- Desktop/mobile : les appels passent par `notylus-ai` (Rust) ; la clé n'est jamais exposée au JavaScript des pages.
- Navigateur : SDK officiel `@anthropic-ai/sdk` ou `fetch` vers une API compatible OpenAI.
- Modèle Claude par défaut : `claude-opus-5-5`, avec repli automatique côté serveur en cas de refus
  (`fallbacks: "default"`).

## Connecteurs

Un connecteur publie un **manifeste** (identité, permissions, actions décrites par un schéma JSON) et implémente
`invoke(action, input)`. Il est désactivé par défaut ; l'utilisateur l'active après avoir vu ses permissions.

Un connecteur peut avoir des **réglages** (`config()` / `configure()`) : l'application les enregistre
(`connectors.config.<id>`) et les recharge au démarrage ; l'interface ne reçoit qu'une version sans secrets.

**Jira** (`crates/notylus-connectors/src/jira`) : plusieurs sites, Cloud (e-mail + jeton d'API) ou auto-hébergé
(jeton d'accès personnel, identifiant + mot de passe) ou public (anonyme). Les tickets passent par l'API REST v2,
commune aux deux ; la recherche par `/rest/api/3/search/jql` sur Cloud et `/rest/api/2/search` en auto-hébergé.
Une adresse choisit son site d'elle-même (hôte + chemin de base). Le bloc `jiraIssue` de l'éditeur garde la dernière
version du ticket (affichage hors ligne, exports) et la recharge si elle date de plus de 10 minutes. Essai en direct :
`cargo run -p notylus-connectors --example jira -- https://issues.apache.org/jira HADOOP-1`.
Les jetons sont stockés dans la base locale, comme la clé d'IA, en attendant le trousseau du système (#6).

Les actions étant décrites en JSON Schema, elles pourront être exposées directement à l'IA comme outils.
Étape suivante prévue : un connecteur générique **MCP** (Model Context Protocol) pour brancher n'importe quel
serveur MCP existant (Google Drive, GitHub, Slack…).

## Personnalisation de l'interface

Un thème (`src/features/theme/tokens.ts`) est un objet JSON complet converti en variables CSS sur `:root`.
Tout le CSS consomme ces variables : changer un réglage met à jour l'interface sans rechargement.
`parseTheme` complète les thèmes partiels ou anciens, ce qui rend l'import/export robuste aux évolutions.
