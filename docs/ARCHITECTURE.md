# Architecture

## Choix techniques

### Pourquoi Tauri 2 (et pas Electron, ni une UI 100 % Rust)

| Critère                      | Tauri 2                                   | Electron          | UI Rust native (egui, Iced, Slint) |
| ---------------------------- | ----------------------------------------- | ----------------- | ---------------------------------- |
| Windows / macOS / Linux      | ✅                                        | ✅                | ✅                                 |
| **Android / iOS**            | ✅ (officiel depuis la v2)                | ❌                | partiel                            |
| **Navigateur**               | ✅ même frontend                          | ✅                | ❌ (ou WASM limité)                |
| Taille / mémoire             | ~10 Mo, WebView du système                | ~150 Mo, Chromium | très léger                         |
| Éditeur riche, encre, thèmes | écosystème web (ProseMirror, Canvas, CSS) | idem              | tout à réécrire                    |
| Cœur en Rust                 | ✅                                        | ❌ (Node)         | ✅                                 |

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
│ lib/        backend (contrat unique) · ai · connectors · sync      │
└───────────────┬───────────────────────────────┬────────────────────┘
                │ Tauri (invoke)                │ Navigateur
┌───────────────▼──────────────┐   ┌────────────▼───────────────────┐
│ src-tauri/  commandes IPC    │   │ IndexedDB, SDK Claude, fetch   │
├──────────────────────────────┤   └────────────────────────────────┘
│ inkoi-core        SQLite   │
│ inkoi-connectors  HTTP…    │
│ inkoi-links       HTTP     │
│ inkoi-sync        dossier  │
│ inkoi-goodnotes   lecture  │
├─ vendor/bestiaire (kit) ─────┤
│ bestiaire-connectors HTTP    │
│ bestiaire-ai        HTTP     │
│ bestiaire-net / -secrets     │
└──────────────────────────────┘
```

`src/lib/backend` expose un contrat unique (`Backend`, ADR 0004) implémenté par `tauri.ts` (commandes Rust), `demo.ts`
(moteur de démonstration en mémoire, ADR 0002 : `npm run dev` ou un build `VITE_DEMO=1`). L'ancien moteur `web.ts`
(IndexedDB) a été retiré en F2.3 : la carte « Données de l'ancienne version web » (Réglages › Données) relit
encore cette base, en lecture seule, pour en faire une archive à importer dans l'application. Le reste de l'interface ignore sur quelle plateforme elle tourne ; ESLint interdit
`@tauri-apps/*` hors de `tauri.ts`. Les moteurs sont chargés par `await import` : `npm run build` vérifie qu'aucun
ne dépend du morceau qui le charge (`scripts/check-bundle.mjs`, repris de Gitsune), sinon l'application resterait
blanche au démarrage.

**Mode démo** : pages d'exemple du premier lancement plus un dossier « Démo » (journal, base, réunion, carnet, suivi
de projet Jira et Confluence), IA simulée en flux (aucune clé enregistrée ni envoyée), Jira et Confluence simulés (site
« Acme (démo) », tickets et pages fictifs), synchronisation simulée (aucun dossier lu ni écrit ; `?sync=on`, `locked`, `missing`, `locked-missing` ou `undownloaded` (fichiers d'un autre appareil pas encore téléchargés, #659 ; déplacer ou copier le coffre y est refusé, changer de dossier les compte et l'ancien dossier ne se supprime pas, #662) pour l'état de départ). Tout se perd au rechargement ; un badge « Démo » le rappelle.
Chaque nouvelle commande y ajoute sa simulation (environ 10 % de chaque issue d'interface).

- **Commandes** nommées par domaine (`pages_*`, `settings_*`, `files_*`, `attachments_*`, `ai_*`, `connectors_*`,
  `links_*`, `sync_*`). Chacune est déclarée dans `src-tauri/build.rs` (`COMMANDS`), qui en fait une permission
  `allow-<commande>` ; `src-tauri/permissions/*.toml` les regroupe par domaine et `capabilities/default.json`
  n'accorde que ces groupes. Une commande non déclarée est refusée.
- **Hors du fil de l'interface** (#95) : une commande Tauri synchrone s'exécute sur le fil principal et fige la
  fenêtre tant qu'elle travaille. Les commandes sont donc `async` et font leur travail bloquant dans `spawn_blocking`
  par `src-tauri/src/db.rs` : `db::read` (lecteur du pool), `db::write` (écrivain), `db::blocking` (trousseau,
  accès multiples). Le test `commands_do_not_run_on_the_main_thread` refuse toute commande synchrone hors d'une courte
  liste (annulations, chemin d'une pièce jointe, lancement de l'installateur).
- **Erreurs** : `src-tauri/src/error.rs` convertit les erreurs des crates en `{ code, subject?, detail? }`
  (`ErrorCode` en camelCase, macros `err!` / `bail!`). L'interface les affiche avec `describeError`
  (`src/i18n`), dans la langue choisie : un texte par code dans `locales/*/errors.ts`, exigé par le type. Le
  moteur du navigateur lève les mêmes codes (`BackendError`), et `unavailableInBrowser` pour ce qui demande le
  cœur Rust. `backend/errors.ts` reste sans dépendance : les moteurs l'importent (`check-bundle.mjs`).
- **Une page se lit après ses écritures, qui partent dans l'ordre** (`backend/readAfterWrite.ts`, appliquée par
  `backend/index.ts` au moteur choisi) : le cœur écrit par une connexion et lit par une autre, donc une lecture
  émise juste après une écriture peut passer devant elle et rendre le contenu d'avant, que l'interface afficherait
  puis enregistrerait par-dessus à la modification suivante. Sur le contrat, `getPage`, `getRowContent` et
  `getRowContents` attendent les écritures en cours de la même page (`updatePage`, `updatePageFields`, `saveDoc`,
  `mergeDocUpdate`, `setRowContent`, `lightenPage`, `movePage`, `movePageToSpace`, et `movePages` pour chaque page
  déplacée) ; la lecture d'une autre page n'attend rien. Une écriture attend de même celles de sa page émises avant elle : chaque commande est une tâche
  à part dans le cœur, qui prend l'écrivain quand elle l'atteint, et un contenu entier arrivé après un plus récent le
  remplacerait. Les lectures des index du cœur (`backlinks`, `linkSources`, `rowLabels`, `searchRows`) ne
  désignent pas la page écrite (une mention tapée dans la fiche d'une base change les rétroliens d'une autre page) :
  elles attendent les écritures de contenu en cours de toute page au moment où elles partent (`updatePage`, `saveDoc`,
  `mergeDocUpdate`, `setRowContent`), et seulement celles-là ; un déplacement, un renommage ou la conversion des
  images, qui ne changent ni les liens ni les titres des lignes, ne les retiennent pas. Sans
  écriture en cours, une commande part tout de suite. Aucune attente n'est bornée : une écriture
  lente (grosse base, écrivain pris par une synchronisation) est le cas à couvrir, et une écriture qui ne finirait
  jamais ne retient que sa page (ses lectures, ses écritures suivantes) : elle ne s'ouvre plus, rien n'est écrasé.
  Ce qui n'est pas encore émis part avant de changer de page : `useWorkspace.open` appelle `flushPendingSaves` (`lib/hooks.ts`), qui écrit d'abord les
  saisies en cours déclarées par `usePendingEdit` (titre d'une ligne, cellule d'une base : elles ne s'écrivent sinon
  qu'en quittant leur champ), puis les enregistrements retardés (`useDebouncedCallback`). Ce qui démonte la page sans
  passer par `open` (accueil, bibliothèque, verrou du journal, page rechargée) écrit pendant le démontage : un
  enregistrement retardé part quand son composant quitte l'écran, et un appel fait après coup s'exécute sans délai
  au lieu d'armer un minuteur que plus personne ne viderait. Le cas d'origine : une base modifiée dans la vue
  intégrée à un document, puis ouverte. Un test qui simule le moteur le fait **sous** cette règle
  (`vi.mock('@/lib/backend/demo')`), pas à sa place. Avec le gel d'une page (« Alléger les pages », plus bas) :
  la conversion (`lightenPage`) attend les écritures en cours de sa page, y compris celle d'une fiche déjà
  refermée que plus personne ne suit, et la page ne se lit pas pendant sa conversion. Un enregistrement retenu
  par le gel (`holdSave`) n'est pas encore émis : la règle ne le connaît pas, la conversion ne l'attend donc pas
  (pas d'attente mutuelle), et c'est le gel que l'éditeur attend (`freezeEnd`) avant de lire. `open` pendant un
  gel déclenche les enregistrements différés, qui sont retenus comme les autres et repartent à la fin du gel.
- **Langues** (F3) : moteur de la suite dans `src/bestiaire/i18n` (`createI18n`, clés typées `Paths<typeof fr>`,
  pluriels `Intl.PluralRules`, `few` en serbe), textes d'Inkoi dans `src/i18n/locales/{fr,en,sr}/` (un
  fichier par zone, le français est la référence typée). Composants : `useT()` et `useLocale()` ; stores et
  fonctions : `t()` et `currentLocale()`. Langue enregistrée dans `ui.language` (`store/language.ts`), celle du
  système au premier lancement, choisie dans Réglages › Général ; `lang` de la page suit. Les tests tournent en
  français (`src/test/setup.ts`). La traduction des écrans avance par #63 et #64.

## Modèle de données

- **Page** : `id`, `parentId` (arborescence), `title`, `icon`, `kind`, `content` (JSON), `position`, `cover`.
  `cover` (migration SQLite n° 2) : `{ type: "gradient" | "color" | "image", value, y, height?, title?, image? }`
  (`height` : `small`, `medium` par défaut ou `large` ; `title` : icône et titre posés sur la couverture, #220) ; les images importées sont
  réduites (1800 px, JPEG) et stockées en `data:` avec la page, les liens doivent être en `https:`. Une image
  venue du contenu de la page (« Mettre en couverture ») y est citée par l'identifiant de sa pièce jointe, avec
  dans `image` ce qu'elle avait dans le contenu (« Images des documents », plus bas).
  `kind` vaut `document`, `notebook`, `database`, `spreadsheet`, `diagram`, `whiteboard`, `portfolio`, `book`,
  `project`, `dashboard` ou `folder` (dossier sans contenu). `schema` (migration n° 6, #94) : version de la forme du contenu, posée par le cœur
  à chaque écriture ; 1, sauf un carnet (2, ou 3 dès qu'une de ses pages porte sa taille) et un document ou une base
  qui cite une image en pièce jointe (2).
- **Contenu typé et versionné** (#94, ADR 0003 §1) :
  - `PageKind::Unknown(nom)` garde un type écrit par une version plus récente (synchronisation, archive) au lieu de le
    lire comme un document. `crates/inkoi-core/src/content.rs` donne une vue typée du contenu par type (`PageContent` :
    document `{ type: "doc" }`, carnet, base, objets opaques pour le reste ; champs non typés gardés) et le dernier
    schéma connu par type (`current_schema` : 2 pour un document et une base, 3 pour un carnet, 1 pour le reste).
  - **Schéma posé par le cœur** (ADR 0020 §7, lot M1.6) : `content::schema_after` est la seule fonction qui décide
    du schéma d'un contenu, et aucun appelant ne le choisit. Un document passe au schéma 2 dès que son contenu
    enregistré cite une image en pièce jointe (nœud `image` dont l'attribut `attachment` est un texte non vide, où
    qu'il soit dans l'arbre) ; une base, dès que le contenu d'une de ses lignes en cite une. Une page neuve part
    de `empty_schema` (1, ou 2 pour un carnet).
    - Chemins : `update_page` (JSON de l'éditeur, version restaurée, réimport confirmé), `save_doc` et
      `apply_remote_doc` (qui passent par lui), `set_row_content` (fiche d'une ligne : seule cette fiche est lue),
      `import_page` (synchronisation, archive, importeurs), le retour de la corbeille (`settle_schema`), une
      entrée scellée du journal (le contenu en clair décide, puis le schéma est scellé avec lui) et l'amorce de
      l'état Yjs d'un document (`doc_state` : une page d'avant ce lot qui citerait déjà une image monte avant
      d'être publiée).
    - **Il ne redescend pas** quand la dernière image est retirée : une version de la page peut encore la citer,
      le journal Yjs du document reste au format 2, et le savoir pour une base demanderait de relire toutes ses
      lignes à chaque enregistrement d'une fiche. Par aucun chemin : une page reçue garde au moins le schéma
      qu'elle porte, et jamais moins que celui déjà en base pour la même page et le même type
      (`import_page_stored`, qui rend le schéma écrit). Seule une entrée scellée du journal prend celui de la
      version reçue, scellé avec son contenu.
    - Base gardée entière par une version d'avant (reçue à un schéma qu'elle ne connaissait pas) : ses lignes
      sont rangées dans `db_rows` à l'ouverture (`settle_inline_rows`, 3 ms sur la base de référence quand il
      n'y a rien à faire), sans changer ce qu'on en lit, ni sa date, ni son schéma. Le schéma est filtré en SQL
      avant toute lecture du JSON : une base d'un schéma encore inconnu n'est pas analysée à chaque lancement.
      - C'est une écriture que personne n'a demandée : elle est précédée d'une sauvegarde
        (`backups/notylus-<date>-<n°>-before-rows.db`, même rotation que celles d'avant migration), faite
        seulement s'il y a quelque chose à ranger ; la copie faite avant une migration à la même ouverture en
        tient lieu. Sans sauvegarde réussie, rien n'est rangé.
      - Le rangement est d'abord essayé à blanc, dans une transaction annulée : la sauvegarde n'est faite que
        pour un rangement qui aboutit. Un rangement qui échouerait à chaque lancement ferait sinon une copie à
        chaque lancement, et la rotation chasserait les sauvegardes d'avant migration.
      - Une erreur à cette étape ne ferme pas la base : les lignes restent dans le JSON de la page, lues comme
        avant, et l'essai reprend au lancement suivant. Rien ne le signale à l'utilisateur.
    - Coût sur le chemin chaud (ADR 0007) : le contenu d'un document n'est parcouru que tant que la page est au
      schéma 1, sans allocation, et le parcours s'arrête à la première image trouvée ; une page au schéma 2 ne
      relit rien. Mesures dans [PERFORMANCE.md](PERFORMANCE.md).
    - Aucune migration : une page existante garde son schéma jusqu'à sa prochaine écriture.
    - Tests : `schema_tests.rs` (chaque chemin, et une version qui ne connaît que le schéma 1 :
      `content::as_version_knowing`), suite partagée `tests/fixtures/content_schema_cases.json`.
  - **Schéma 3 d'un carnet** (ADR 0022 §4, lot 1 « garde-fou ») : la même fonction fait passer un carnet du
    schéma 2 au 3 dès que le contenu écrit porte une page avec `size` (taille propre, absente ou nulle pour un A4
    en portrait). Le garde-fou a précédé toute écriture : l'interface ne pose `size` que depuis le lot 4 (import
    d'un PDF, page vierge ; « Taille des pages », plus bas).
    - **Interface, entre le lot 1 et le lot 2** (ADR 0022 §4, amendement du 8 décembre 2026) : le cœur savait
      ranger le schéma 3, l'interface ne savait pas encore dessiner une page à sa taille et l'aurait montrée en
      A4. Une version publiée dans cet intervalle ouvre donc un carnet au schéma 3 en lecture seule :
      `isReadOnlyPage` compare le schéma à `drawnSchema`, `PageView` rend `ReadOnlyPage` (aperçu, invitation à
      mettre Inkoi à jour) et n'ouvre pas `NotebookEditor`, seul endroit de l'interface qui pose un tracé ou un
      objet dans un carnet.
    - **Depuis le lot 2** (« Géométrie à l'écran ») : chaque écran qui dessine une page de carnet lit sa taille
      par `pageSize` (« Carnets de plusieurs pages », plus bas). La ligne du carnet est retirée de
      `DRAWN_SCHEMAS` : `drawnSchema('notebook')` vaut le schéma courant, 3, et le carnet s'ouvre dans son
      éditeur. Le mécanisme reste, pour un type que le cœur sait écrire avant que l'interface ne le dessine (le
      tableau blanc, aujourd'hui).
    - Mêmes chemins que plus haut (`update_page`, mise à jour Yjs reçue, `import_page`, version restaurée, retour
      de la corbeille), même règle : il ne redescend pas, et se fusionne au plus grand entre les schémas 2 et 3
      (`content::schema_merges(type, schéma)`). Un carnet neuf naît au schéma 2 (`empty_schema`), un carnet d'une
      page (schéma 1) reste converti d'abord, un schéma plus récent n'est jamais touché.
    - **Validation de `size`** (`notebook_pages::check_page_size`, appelée par `content::validate`) : un objet
      `{ width, height }`, deux nombres finis et strictement positifs, en points, dont le rapport tient la page
      entre 354 et 2 828 unités de haut pour 1 000 de large (hauteur `1000 × height / width`, arrondie au
      dixième). Hors de cela, l'écriture est refusée (`invalidContent`, la page et la raison en détail), jamais
      corrigée, et rien n'est écrit. C'est une règle d'intégrité : elle n'existe que dans le cœur (ADR 0006).
      - Elle ne vaut que pour ce qu'on demande d'écrire ici (`update_page`). Un contenu reçu n'est jamais
        refusé : mise à jour Yjs d'un autre appareil, `import_page` (synchronisation, archive, corbeille). Le
        refuser arrêterait chaque passage de synchronisation sur ce carnet, sans rien protéger.
      - Une taille refusée déjà en base pour la même page est tolérée telle quelle : l'interface renvoie les
        champs de chaque page à chaque enregistrement, et le carnet doit rester modifiable. Un carnet resté
        entier dans son JSON (plus bas) est rangé avant cette validation, qui lit la taille dans la table ; un
        refus annule ce rangement avec le reste de la transaction.
    - **Rangement** : un carnet au schéma 3 est rangé page par page comme au schéma 2 (« Carnets de plusieurs
      pages », plus bas) ; `size` est dans `meta`, avec les champs de la page.
    - Carnet gardé entier par une version d'avant (reçu au schéma 3, qu'elle ne connaissait pas) : ses pages
      sont rangées dans `notebook_pages` à l'ouverture (`settle_inline_notebooks`), avec les mêmes précautions
      que les lignes d'une base : essai à blanc, sauvegarde `backups/notylus-<date>-<n°>-before-notebook-pages.db`
      seulement s'il y a quelque chose à ranger, rien de rangé sans elle, base ouverte quoi qu'il arrive. Le JSON
      de la page fait foi : la table peut avoir gardé les pages d'avant, que cette version d'avant ne lisait
      plus. Ni la date ni le schéma ne changent.
      - Ces carnets sont cherchés dans le parcours de `pages` qui trouvait déjà les carnets du schéma 1 à
        convertir (`notebooks_to_settle`) : la table n'a pas d'index par type, et un second parcours coûtait
        à chaque ouverture (docs/PERFORMANCE.md).
      - Tant que ce rangement n'a pas pu se faire, le carnet reste sûr : `get_page_light` rend ses pages avec
        tous leurs tracés (rien n'est lu à la demande dans la table), et la première écriture le range dans sa
        transaction (`settle_inline_notebook`), comme le retour de la corbeille.
    - Coût sur le chemin chaud : un enregistrement lit le champ `size` de chaque page envoyée, sans toucher aux
      tracés, tant que le carnet est au schéma 2 ; au schéma 3, plus rien n'est relu pour le schéma. La
      validation lit le même champ. Mesures dans [PERFORMANCE.md](PERFORMANCE.md).
    - Aucune migration (ADR 0022 §3) : une base existante et un carnet sans `size` restent identiques octet pour
      octet (`tests/migrations.rs`).
    - Tests : `page_size_tests.rs` (bornes, chaque chemin d'écriture, corbeille, archive, versions, rangement à
      l'ouverture, et une version qui ne connaît que le schéma 2 : `content::as_version_knowing_notebooks`), la
      même suite partagée, et `crates/inkoi-sync/tests/sized_page_schema.rs`.
  - Règles du cœur : une page d'un type inconnu ou d'un schéma plus récent reste listée, renommable, déplaçable et
    supprimable, mais `update_page` refuse d'en réécrire le contenu (`ReadOnlyContent`, code `readOnlyContent`) ;
    `create_page` refuse un type inconnu (`unknownKind`) ; un contenu dont la forme ne correspond pas au type est refusé
    (`invalidContent`). Corbeille, archive (`schema` dans `pages.json`, 1 s'il manque) et `import_page` gardent le type et
    le schéma tels quels. Test d'acceptation : `unknown_kind_is_never_rewritten` (`store.rs`).
  - Interface : `kindInfo(kind)` (icône et nom génériques), `isReadOnlyPage` (`src/lib/pageKinds.ts`, d'après
    `CURRENT_SCHEMAS`, généré depuis `current_schema`, et `drawnSchema`, le dernier schéma que l'interface sait
    dessiner quand elle est en retard sur le cœur : 0 pour un tableau blanc ; le carnet ne l'est plus depuis le
    lot 2 de l'ADR 0022, voir « Schéma 3 d'un carnet » plus haut) ; aucun éditeur ne s'ouvre, le menu de la page n'offre ni
    copie, ni export, ni modèle. `ReadOnlyPage` (`src/app/`) affiche un avis qui invite à mettre Inkoi à jour ;
    pour un type connu d'un schéma plus récent, la page **se lit** en dessous, rendue par l'export HTML dans un
    cadre isolé (`pagePreviewHtml`, comme l'aperçu d'une version) : une base montre son tableau, puis le contenu
    des fiches de ses lignes ; aucune fiche ne s'ouvre. Une vue de cette base dans un document (`databaseView.tsx`) montre le même avis au lieu
    d'une vue modifiable. L'interface ne calcule jamais de schéma. Démo : `?future` (un type inconnu, un document
    et une base d'un schéma plus récent) ; son moteur pose le schéma comme le cœur (`demoSchema.ts`, même suite
    de cas).
  - Types du contrat **générés** depuis `model.rs` par ts-rs (dépendance de test seulement) dans
    `src/lib/generated/core.ts` ; `ts_export_is_up_to_date` échoue si le fichier n'est plus à jour (régénérer :
    `INKOI_BLESS=1 cargo test -p inkoi-core ts_export`). `src/lib/types.ts` en reprend les types et ne précise que les
    champs opaques pour le cœur (`cover`). ts-rs plutôt que specta : il suit les attributs serde déjà en place
    (`rename_all`, `default`, `flatten`), sans dépendre de la version de Tauri ni ajouter de code au binaire.
- Document : `content` = JSON ProseMirror (avec le nœud `calc` pour les blocs de calcul, les marques `textStyle`
  (couleur) et `highlight` (couleur de surlignage)). Le calcul dans le texte est une règle de saisie (`inlineCalc.ts`) :
  il n'ajoute que du texte. L'italique `*…*` suit la règle Markdown (pas d'espace intérieur) pour ne pas avaler les `*`.
- Blocs du document (`features/editor/blocks.tsx`, `media.tsx`, `pageLinks.tsx`) : `details` (dépliant, attribut
  `heading` pour les titres dépliants), `ingredients` (`servings` de base, `items` : quantité,
  fourchette, unité, texte, intertitre ; analyse, recalcul et fractions dans `recipes/ingredients.ts`), `steps` (`items`
  avec identifiant stable ; durée lue dans le texte, `recipes/steps.ts` ; minuteurs hors document, `recipes/timers.ts`),
  `callout` (emoji, vide sans icône, teinte, `look` : fond et cadre par défaut, cadre, bordure gauche avec ou sans
  fond ; modèles Info, Astuce… dans `callouts.ts`, aussi en commandes « / »), `columns` > `column` (largeurs relatives dans
  `widths`), tables TipTap, `image` (pièce jointe citée par `attachment`, ou adresse dans `src` ; `width` en %,
  `caption`, `ratio` ; voir « Images des documents » ci-dessous), `attachment`
  (référence `{ id, name, mime, size }`), `pageLink` (sous-page) et `pageMention` (`[[`, en ligne). Les titres des
  pages liées sont lus en direct dans l'arborescence ; l'attribut `title` n'est qu'une copie pour l'export. Les
  rétroliens viennent de l'index `links` du cœur (#96, voir plus bas). L'attribut global `background` (`data-bg`)
  colore le fond d'un bloc.
- **Citation de bloc et bloc synchronisé** (#21) : nœud `blockRef` (`pageId`, `blockId`, `mode` `quote` ou `synced`,
  `editor/blockRef.tsx`), vue `BlockRefView` (choix de la page puis du bloc ; contenu rendu par un éditeur en lecture
  seule, `CitedContent`, chargé à la demande). Les blocs citables (`CITABLE` de `blockRefs.ts`, fonctions pures et
  testées) portent un attribut global `blockId`, posé à la première citation : dans la page source par
  `updateContent` (comme les cases cochées du panneau Tâches), jamais recopié par Entrée, une copie ou un doublon
  (l'extension `BlockIds` garde l'original). Le contenu n'est jamais copié : relu dans la page source (révision,
  `updatedAt`), et résolu à l'export par `withBlockRefs` (`export/blockRefs.ts`). Le cœur compte `blockRef` parmi les
  liens (`LINK_NODES`) : la page citée l'affiche dans ses rétroliens. Les entrées d'un journal verrouillé ne sont ni
  proposées, ni affichées, ni exportées. `openBlock` (`store/searchTarget.ts`) ouvre la source sur le bloc.
- Blocs avancés : `tableOfContents` (calculé en direct, `headingsOf`), `mathInline` / `mathBlock` (attribut `latex`,
  rendu KaTeX), `mermaid` (attribut `code`, bibliothèque chargée à la demande, rendus en file), `embed` (adresse
  d'origine ; `lib/embed.ts` en déduit l'adresse du lecteur, et la CSP `frame-src` n'autorise que ces services),
  `drawing` (tracés de l'encre des carnets dans le JSON, largeur logique 1000), `databaseView` (`pageId` d'une base,
  `viewId` propre au bloc : changer de vue dans le document ne change pas celle de la base), `codeBlock` coloré par
  lowlight (highlight.js) avec les couleurs `--syn-*` du thème. Un bloc qui rend l'interface d'une autre
  fonctionnalité (la vue d'une base) est sous `.prose` : une règle de l'éditeur écrite pour une balise nue s'y
  appliquerait. Les règles de tableau passent donc par `.tableWrapper`, l'enveloppe que Tiptap donne à ses tableaux
  (`tableStyles.test.ts`), et la vue reprend le texte de l'interface au lieu d'hériter de celui du document
  (`--ui-font-size`, `--ui-line-height` : docs/UI.md §3).
- Mentions : `dateMention` (`id`, `date`, `time`, `reminder`, `done`), `personMention` (`name`, personnes retenues
  dans le réglage `mentions.people`, 200 noms au plus, gardé par l'archive « toutes mes données »), menu `@` (`lib/naturalDate.ts` comprend « demain 9h », « lundi », « 25/12 »…).
  `docAgenda.ts` tire des documents les échéances du panneau Tâches : dates avec rappel, et dates écrites dans une
  tâche (cocher depuis le panneau coche la tâche).
- **Imbrications** (`nesting.ts`) : le schéma accepte tout bloc dans un encadré, le contenu d'un bloc dépliant, une
  citation, une colonne, une cellule (`block+`) et, après son premier paragraphe, dans un élément de liste
  (`paragraph block*`), à toute profondeur. Les commandes raisonnent donc sur **le bloc du curseur dans son
  conteneur**, jamais sur « le bloc de premier niveau » : `blockDepth` (le nœud le plus profond dont le parent est un
  conteneur de blocs, `holdsBlocks`), `slotAfter` / `slotAfterSelection` / `afterBlock` (où poser un bloc à côté du
  curseur ; depuis le titre d'un bloc dépliant, au début de son contenu, qui s'ouvre), `handledIndex` (le bloc qui
  porte la poignée : la première ligne d'un élément de liste est l'élément, la première ligne de texte d'un encadré
  ou d'une citation est ce conteneur). S'en servent : le panneau Insérer et son dépôt (`insertBlocks.ts`), le menu
  « / » (`runSlash`, `setList`, `wrapBlock` : une transformation reste dans le conteneur, `clearNodes` en sortait le
  bloc), la poignée et ses transformations (`BlockHandle.tsx`), les décorations et le fond (`blockFormat.ts`,
  `formatBlocks`), le collage d'une adresse et « Afficher en aperçu » (`LinkPreviewBlock.tsx`, `linkLayout.ts`), le
  dessin au stylet, l'interprétation Markdown, l'insertion d'une réponse de l'IA. Une commande du menu « / » part en
  **une seule transaction** (la commande tapée retirée et le bloc posé s'annulent ensemble ; une chaîne Tiptap envoie
  sa transaction même quand une de ses commandes échoue, d'où `editor.can()` avant `wrapBlock`). Sur un bloc
  imbriqué qui n'est pas du texte (liste, citation), « Transformer › Encadré » entoure le bloc entier
  (`wrapBlockAt`). Clavier (`nestingKeys.ts`) : **Tab** fait entrer le bloc du curseur à la fin du conteneur qui le
  précède (un bloc dépliant fermé s'ouvre), **Maj + Tab** le sort de son encadré, de son bloc dépliant ou de sa
  citation. Seul le bloc de texte du curseur se déplace, sélection vide : Tab rend la main à un menu de suggestion
  ouvert (« / », « @ », « [[ », « : »), à du texte sélectionné (contrôle suivant) et à un bloc sélectionné
  (image, carte : ses boutons) ; listes, tableaux et code gardent leurs touches. Un déplacement est, pour Yjs,
  une suppression suivie d'une insertion : depuis #592, ce qu'un autre appareil tape au même moment **dans le bloc
  déplacé** le suit à la fusion (« Blocs déplacés », plus bas), et une modification faite ailleurs est gardée. Trois limites tiennent au schéma enregistré, que ce lot ne change pas (le changer est une décision
  d'architecture, ADR 0020 §7, et `nestingSync.test.ts` gèle les expressions de contenu) : le premier bloc d'un
  élément de liste reste un paragraphe, le titre d'un bloc dépliant reste du texte, et seuls les types de
  `DECORATED` portent une décoration. Un bloc décorable qui a sa propre vue passe par `withBlockLook`
  (`blockLook.ts`), qui pose décoration et fond sur son enveloppe : sans lui, rien ne se voit dans l'éditeur.
- **Carte dans un élément de liste** : un lien affiché en aperçu dans une tâche ou une puce garde donc le
  paragraphe de tête, vidé, et la carte le suit (`linkOnlyParagraph` rend `place: 'after'`) ; « Dans le texte »
  rend le lien à ce paragraphe. `itemHead.ts` replie ce paragraphe vide hors du curseur (classe `item-head-card`,
  pointeur fin seulement : au doigt il reste visible pour être touché) et nomme la case par la carte
  (`itemLabel`) ; `taskTitle` (`src/lib/tasks.ts`) et `task_title` (`tasks.rs`) donnent le même titre à l'agenda
  (cas partagé `cardTasks` ; pour une carte de lien : le titre choisi, sinon celui du site, sinon l'adresse). Le
  greffon ne relit à chaque frappe que l'étendue changée et les éléments de liste qui la contiennent, jamais la
  liste entière (une page de tâches est souvent une seule liste de plusieurs milliers d'éléments ; `itemHead.test.ts`
  borne le nombre de nœuds visités). Export Markdown : la carte prend la ligne de la case ; devant une sous-liste,
  une citation ou du code, la case reste seule sur sa ligne et le bloc suit en retrait (`listItemToMarkdown`, cas
  partagé `nesting_export.json`, relu par le cœur et par l'éditeur).
- **Avancement des tâches** (`taskProgress.ts`) : `countTasks` compte les cases d'un bloc à tous les niveaux
  (cases à cocher et puces de tâche du journal faites ou à faire qui sont nommées : un titre, ou une date sur la
  ligne ; c'est la règle de l'index des tâches, `isNamedBullet` de `src/lib/tasks.ts`, que le compteur appelle au
  lieu d'en écrire une seconde, pour ne jamais afficher une tâche que la vue Tâches ne voit pas). Le compte est gardé par nœud (`WeakMap`) : ProseMirror partage les nœuds qui n'ont pas
  changé, une frappe ne recompte donc que les blocs qui la contiennent. Il s'affiche sur le titre d'un bloc
  dépliant (`showTaskProgress`, appelé par la vue du bloc à chaque mise à jour ; l'élément est remplacé, jamais
  modifié, pour que ProseMirror ne relise pas le bloc) et dans l'en-tête de la page (`PageTaskProgress`, renseigné
  par `TaskProgressFeed`, que seul l'éditeur de la page ajoute). Rien n'est écrit dans le document : ni un autre
  appareil ni les exports n'en voient rien. Deux pièges de la vue Tiptap du bloc dépliant : elle redessine son
  bouton (`renderToggleButton`) avec le nœud de **sa création** quand le bloc s'ouvre ou se ferme sans transaction
  (clic en lecture seule, ouverture différée d'un bloc créé ouvert), d'où `setToggleNode` / `toggleNode`, qui
  gardent le nœud courant par bouton ; et un changement de langue ne recrée pas l'éditeur, les compteurs affichés
  se réécrivent donc sur l'abonnement au store de langue (nombres par `Intl.NumberFormat(currentLocale())`).
- Glisser-déposer par la poignée (`blockDrag.ts`) : aux **événements de pointeur** (souris, doigt, stylet), pas au
  glisser-déposer HTML5 qui dépend du WebView. Cible = le bloc survolé à toute profondeur (`blockAt` : élément de
  liste, bloc d'un encadré, d'un bloc dépliant, d'une citation, d'une colonne, d'une cellule ; depuis la marge de la
  page, le bloc entier) ; dépôt avant ou après selon la moitié visée (et non la position dans le texte, comme par
  défaut dans ProseMirror), le schéma ayant le dernier mot ; un élément de liste sorti de sa liste y est enveloppé,
  un paragraphe déposé dans une liste en devient un élément, un bloc qui ne peut pas le devenir se pose dans
  l'élément du dessus (`dropInList`) ; un bloc retiré n'emporte jamais son conteneur (`removeBlock` laisse un
  paragraphe vide ; le dernier élément d'une liste emporte sa liste, pas l'encadré qui ne contenait qu'elle) ;
  monter ou descendre au bord d'un conteneur en sort, et dans une liste passe à l'élément voisin, à la fin de celui
  d'avant ou sous la première ligne de celui d'après (`shiftBlock`) ; un bloc lâché sur lui-même ou dans un de ses
  descendants ne bouge pas (une copie, elle, y entre) ; défilement automatique près des bords, Échap annule,
  `⌥` / `Ctrl` copie. Le geste entier est couvert dans jsdom (`blockDrag.test.ts` : boîtes et `posAtCoords`
  simulés, éditeur monté dans React pour que le contenu d'un encadré ait un DOM).
- `dragDropEnabled: false` (tauri.conf.json) : sinon Tauri capte tous les glisser-déposer du WebView pour ses
  événements de fichiers (sous macOS, WebKit ne reçoit alors plus ni `dragover` ni `drop`) ; les fichiers déposés
  depuis le Finder ou l'Explorateur arrivent ainsi dans l'éditeur par le glisser-déposer HTML5.
- **Pièces jointes** : hors du JSON des pages. Dans l'application, commande `attachments_save` (corps binaire brut,
  nom dans l'en-tête `x-name`) → `<données de l'app>/attachments/<uuid>.<ext>` ; lecture par le protocole `asset:`
  (portée limitée à ce dossier, `convertFileSrc`), ouverture par l'application du système (`opener`, même portée).
  Moteur de démonstration : en mémoire, mêmes identifiants `uuid.ext` (`lib/attachmentId.ts`, règles du cœur
  `is_attachment_id` et `new_attachment_id`), adresses `blob:` dont le type se lit sur l'extension. Aucune pièce
  jointe n'est supprimée.
  - **Adresses** (`lib/useAttachmentUrl.ts`) : résolues une fois par séance et par identifiant, pour les carnets, le
    portfolio, les bases et les images des documents ; une adresse connue est rendue dès le premier rendu.
    `attachments_path` est une commande synchrone : `tauri.ts` ne l'appelle qu'une fois, pour le dossier, puis déduit
    les autres chemins (`attachmentPathResolver`, qui vérifie l'identifiant comme le moteur). Un document de cinquante
    images fait donc une demande, pas cinquante.
  - **Disposition d'un bloc pièce jointe** (`src/lib/attachmentLayout.ts`, commandes dans
    `src/features/editor/attachmentLayout.ts`) : ligne, carte, ou lecteur quand le type en a un, avec les mots et les
    icônes des aperçus de lien. Attribut `layout` ; `null`, absent, inconnu ou impossible pour le type : l'allure
    d'avant ce choix (le lecteur, sinon la ligne), sans rien réécrire. Menu du bloc, ou onglet Format. Dans un encart
    de fichiers, toujours une liste : l'attribut est gardé, pas montré.
    Comme pour un aperçu de lien, seul l'attribut change (`AttrStep`) ; un appareil resté sur une version d'avant, qui
    ne le connaît pas, le retire quand il retouche la page autour du bloc : le bloc revient à l'allure d'avant, jamais
    le fichier (`attachmentView.test.tsx`). Exports et impression n'en dépendent pas.
  - **Aperçu et vignettes** : `AttachmentPreview` (fenêtre) montre ce que la WebView sait afficher ; un texte est lu
    sur ses 256 premiers Ko (`attachmentText.ts`, en-tête `Range`, que `asset:` sert en 206) et jamais interprété. La
    vignette d'une carte et le cadre d'un PDF ne lisent le fichier que quand ils arrivent à l'écran (`useOnScreen`).
    Les vignettes des PDF (pdf.js, une à la fois, PDF refermé aussitôt, sans toucher à ceux des carnets) restent en
    mémoire pour la séance, jamais dans le document (`pdfThumbnail.ts`). La taille notée dans le document s'affiche
    mais ne borne aucune lecture : le plafond (50 Mo) se lit sur la taille réelle (`attachmentSize.ts`, `HEAD`).
  - **Sons** : `soundPlayers.ts` tient les lecteurs montés, par pièce jointe ; une transcription lit une phrase et suit
    la lecture par là, dans chaque disposition et quel que soit le bloc qui joue. En ligne et en carte, le lecteur est
    monté sans rien charger, et ne paraît qu'une fois le son joué.
- **Images des documents** (ADR 0020, `features/editor/media.tsx`, `imageSource.ts`) : le nœud `image` cite une pièce
  jointe par `attachment` (son identifiant), ou porte une adresse dans `src` : `https:`, ou `data:` (PNG/JPEG réduite
  à 1800 px) pour les images enregistrées dans le contenu avant l'ADR. Un nœud porte l'un ou l'autre. L'éditeur
  n'écrit plus de `data:` (lot M1.3, ci-dessous), les importeurs non plus (lot M1.4, section « Import »), et celles
  d'une page existante restent lues telles quelles tant que « Alléger les pages » ne les a pas sorties (lot M1.5,
  ci-dessous).
  - **Image ajoutée à la main** (lot M1.3 ; `imageUpload.ts`, `lib/files.ts`) : par la commande « / », par collage
    ou par glisser-déposer, dans un document comme dans la fiche d'une ligne (mêmes extensions). L'image est
    préparée (`prepareImage`), enregistrée en pièce jointe (`saveAttachment`), puis citée par le nœud. Le schéma 2
    de la page ou de la base est posé par le cœur à l'écriture suivante, rien ne le demande ici.
    - Préparation : le fichier d'origine est gardé jusqu'à 5 Mio (`IMAGE_KEEP_LIMIT`), sans être recompressé ;
      au-delà il est réduit à 1 800 px de large, en JPEG pour une photo, en PNG sinon. GIF et SVG restent tels
      quels. Un format que tous les appareils ne lisent pas (HEIC, TIFF) est converti de la même façon s'il se
      décode ; une image qui ne se décode pas est gardée telle quelle, sans proportions. L'extension du fichier
      enregistré vient du type de l'image, pas de son nom (une image collée s'appelle souvent « image »).
    - **Métadonnées retirées** (`lib/imageMetadata.ts`, appelé par `prepareImage` et, pour une image d'entrée du
      journal gardée sans être redessinée, par `inlineImage`) : le fichier gardé ne
      porte plus EXIF (position GPS, appareil, auteur, dates), XMP, IPTC, commentaires, miniature, ni ce qui suit
      la fin de l'image (la vidéo d'une « photo animée »). Les données de l'image sont recopiées octet pour octet ;
      l'orientation est réécrite seule (bloc EXIF de 26 octets) quand la photo n'est pas à l'endroit, le profil de
      couleur, la transparence et l'animation sont gardés. JPEG, PNG, WebP et GIF ; un BMP ou un SVG sans
      métadonnées n'a rien à retirer. La structure est lue, jamais devinée : fichier abîmé, AVIF, SVG d'un éditeur
      de dessin (auteur, chemin de fichier) restent tels quels. Suite de cas partagée avec le cœur, vrais fichiers
      portant une position GPS et octets attendus : `crates/inkoi-core/tests/fixtures/image_metadata/` (son
      LISEZMOI dit comment ils sont faits et vérifiés). Une image gardée avec ses métadonnées, faute de savoir
      les retirer, est dite à l'ajout (`editor.media.metadataKept`), comme un import le dit à son rapport.
    - **Entrée du journal, qui le dit** : `keepsImagesInline` demande au cœur (`getPageMeta`) dès que le cache de
      l'interface (`useLibrary.metas`) ne dit pas « oui » : ce cache se charge une fois, peut échouer, ou arriver
      avant la création de l'entrée du jour. Sans réponse du cœur, la page est tenue pour une entrée. Pour ce qui se
      décide dans une transaction (contenu collé), `keepsImagesInlineNow` répond tout de suite, « oui » tant que le
      cœur n'a pas répondu « non » ; ce n'est qu'un aiguillage, **l'enregistrement d'une pièce jointe redemande
      toujours au cœur**. Un « non » n'est gardé que jusqu'au prochain changement de métadonnées dans l'interface
      (l'entrée du jour est créée, ouverte, puis marquée), et seule la réponse à la dernière demande est retenue.
    - **Entrée du journal** (`keepsImagesInline`, `inlineImage`) : une image ajoutée dans une entrée ne devient pas
      une pièce jointe. Elle reste dans le contenu, en `data:`, redessinée comme avant l'ADR (1 800 px), donc
      scellée avec l'entrée (docs/SECURITY.md). Un bloc image collé d'une page ordinaire y est redessiné depuis
      l'image jointe par la copie ou, à défaut, depuis le fichier de la pièce jointe, et ne la cite plus ; une
      image `data:` collée reste comme elle arrive. Un autre fichier (PDF, vidéo, enregistrement) reste une pièce
      jointe.
    - **Pendant l'enregistrement, le document vit** (`imagePending.ts`) : on y tape, on y sélectionne autre chose,
      on quitte la page. Rien de ce qui est collé n'attend donc la fin d'un enregistrement pour entrer, ni
      n'arrive ailleurs que là où on l'a mis. Un greffon suit, de transaction en transaction, les blocs image en
      attente et les emplacements gardés pour des fichiers.
      - Un bloc en attente se reconnaît à un **repère**, un identifiant de bloc (`blockId`) posé sur lui au
        collage et retiré quand il reçoit son image (sauf s'il était déjà le sien). Ni sa position ni « une image
        sans adresse » ne suffisent : le bloc voisin est souvent une image en pièce jointe, sans adresse elle
        aussi. Le repère suit le bloc déplacé, et le retrouve quand Annuler ou Rétablir le recrée.
      - Bloc retiré (supprimé, collage annulé) : sa tâche n'est pas lancée si elle attendait son tour ; si elle
        était en cours, son résultat est gardé, sans message. Le bloc revenu (Annuler, Rétablir, bloc coupé puis
        collé) reçoit son image ou relance sa tâche. Le document n'est reparcouru pour le retrouver que si un
        contenu inséré le porte, une fois pour tous les blocs absents.
      - Page qui se ferme : `DocumentEditor` et la fiche d'une ligne rendent d'abord leur image aux blocs encore
        en attente (`returnPendingImages`) : ils reprennent leur `data:`, comme avant l'ADR, et la dernière
        écriture de la page la porte. C'est le nettoyage d'un effet de mise en page (`useLayoutEffect`) : il
        passe avant le démontage de `EditorContent`, après lequel un changement n'atteint plus le document Yjs
        (la restitution n'entrait alors que dans le JSON, et la page rouverte montrait un bloc vide : vu en
        vrai navigateur, pas dans les tests). Rien n'est perdu ; si la page se ferme sans cela, chaque image
        qui n'a pas pu entrer est dite.
      - Fichier collé sur une sélection : la sélection n'est remplacée qu'**à l'entrée des fichiers**
        (`holdAnchor` garde ses deux bornes). Un refus du moteur, une page fermée, un Annuler entre-temps ne
        perdent ni ne doublent rien. Seule une plage de texte ou un bloc sélectionné se remplacent ; des
        cellules de tableau sélectionnées ne sont pas vidées.
    - Fichiers collés ou déposés (`insertFiles`) : une image va dans un bloc image, tout autre fichier dans un
      bloc fichier ; ils entrent ensemble, dans l'ordre et en un pas d'historique. L'emplacement est gardé au
      moment du collage (`holdAnchor` ; la sélection est remplacée tout de suite) et suivi jusqu'à la fin de
      l'enregistrement : une sélection faite entre-temps n'est ni remplacée ni déplacée.
    - Contenu collé ou déposé qui porte une image `data:` (HTML d'une page web, Markdown, bloc d'une page d'avant
      l'ADR) : il entre tout de suite, texte compris, et dans la même transaction chaque image `data:` devient un
      bloc image en attente, sans `src`, son image gardée en mémoire. Enregistrée, le bloc reçoit sa pièce jointe.
      **En cas d'échec, le bloc reprend sa `data:`**, comme avant l'ADR : l'image n'est jamais perdue, et l'échec
      est dit. Le document, son JSON et ses mises à jour Yjs ne portent donc de `data:` qu'en dernier recours. Une
      adresse `https:` reste une adresse. Le Markdown collé est marqué `USER_INSERT`, n'étant pas un collage natif.
    - Image copiée d'une autre installation d'Inkoi : elle arrive avec un identifiant de pièce jointe et son
      image en `data:`. L'identifiant ne vaut que si le fichier existe ici. Connu de la séance (enregistré ou
      affiché, `isKnownAttachment`), il est gardé sans rien vérifier ; sinon l'image est chargée pour le savoir
      (`attachmentImageLoads`, l'adresse d'une pièce jointe se calculant sans lire le disque), et la pièce jointe
      est créée depuis la `data:` si elle manque.
    - Bloc image (commande « / ») : pendant l'enregistrement le bloc reste (« Préparation de l'image… »,
      `role="status"`) et le focus va au texte qui le suit, pas au bloc : sélectionné, une touche tapée le
      remplacerait. Annuler retire la citation, pas le fichier : rétablir retrouve l'image.
    - Annuler : dans un document tenu en Yjs, la pièce jointe d'une image collée rejoint le collage (hors de
      l'historique : annuler retire le collage, rétablir le rend avec son image). Ailleurs (fiche d'une ligne),
      elle s'annule avec lui si elle l'a suivi de près, à part sinon.
    - `dataUrlBlob` (`lib/files.ts`) lit une `data:` comme le navigateur qui l'affiche : pourcents décodés même
      autour d'un « % » nu, base64 avec espaces ou remplissage encodé. Une `data:` illisible reste dans son bloc.
    - Les champs du bloc (légende, adresse d'une image en ligne) gardent leur souris et leur clavier
      (`stopImageEvents`) : sans cela ProseMirror sélectionne le bloc au clic, reprend le focus, et la saisie
      remplace le bloc. Échap remonte, pour fermer ce qui est ouvert.
  - Lecture, sans jamais réécrire le document : pièce jointe d'abord, `src` si elle manque (nœud qui porterait les
    deux) ; un identifiant qui n'en a pas la forme reste dans le document et n'est jamais transformé en chemin.
  - Pièce jointe absente (inconnue du moteur, fichier pas encore synchronisé) : le bloc reste, avec son texte de
    remplacement et sa légende, et dit « Image introuvable sur cet appareil ».
  - HTML (presse-papiers, glisser d'un bloc ; `imageClipboard.ts`) : `<img data-attachment="…">`. Une autre
    application ne peut rien faire de cet identifiant : la copie emporte aussi l'image elle-même en
    `src="data:…"`, telle que le document la portait avant l'ADR (1 800 px au plus, JPEG ou PNG ; GIF et SVG tels
    quels jusqu'à 2 Mio). Le presse-papiers s'écrit sans attendre, l'image est donc lue à l'avance, quand un bloc
    image reste 250 ms dans la sélection : parcourir une page bloc à bloc ne lit aucun fichier. Huit images par
    sélection, l'une après l'autre ; douze gardées et 16 Mio au plus, oubliées au verrouillage du journal. La
    réduction et l'encodage se font hors du fil de l'interface (`createImageBitmap`, `OffscreenCanvas`), jamais par
    `toDataURL`. Une image copiée avant d'avoir été lue, absente de l'appareil ou au-delà de la huitième part sans
    `src` : la copie le dit (« N images de la copie ne pourront pas être collées dans une autre application »).
    Recollée dans Inkoi, la pièce jointe suffit (ci-dessus), et un bloc glissé dans le même éditeur, que
    ProseMirror dépose sans repasser par le HTML, perd ce `src` au dépôt (`withoutClipboardSources`).
  - **Menu d'une image** (`imageMenu.tsx`, demande du 1er décembre 2026), dans tout éditeur qui en affiche (page,
    fiche d'une ligne, aperçu d'une version) : un seul bouton « plus » sur l'image, sur le modèle des actions
    d'une couverture (`.image-actions`, visible au survol, sur l'image sélectionnée, quand il a le focus, et
    toujours au doigt, où il fait 44 px). Il ouvre le menu du kit (`bestiaire/Menu.tsx`) ; le **clic droit** sur
    l'image ouvre le même, à la place de celui du webview : React écoute sur le conteneur du portail du bloc,
    donc avant ProseMirror, qui ignore un évènement déjà annulé. La légende et le texte de la page gardent le
    menu du système, et une image prise dans une sélection plus large laisse le clic droit à la sélection
    (`inWiderSelection`).
    - Entrées : « Enregistrer sous… » (`backend.saveFile`, le dialogue des fichiers joints ; nom tiré du texte de
      remplacement, extension du fichier), « Copier l'image » (`lib/imageCopy.ts` : `navigator.clipboard.write`,
      en PNG, seul format que tous les webviews écrivent ; l'écriture est demandée dans le geste, l'image lui
      est donnée en promesse, ce qu'exige WebKit), « Ouvrir en grand » (une `Modal` du kit, fermée par Échap),
      « Remplacer… » (le chemin d'un ajout : pièce jointe, ou `data:` dans une entrée du journal ; légende et
      largeur gardées), « Mettre en couverture » (là où l'hôte la propose, ci-dessous) et « Supprimer ».
    - Les entrées se calculent à l'ouverture, pas au rendu du bloc, qui n'est pas redessiné quand l'éditeur passe
      en lecture seule : page verrouillée, gel, version d'avant ne gardent que les trois premières. Une image
      introuvable sur l'appareil éteint ce qui a besoin du fichier. Une image qui ne peut pas devenir une
      couverture (adresse `http:`, image introuvable, ou, dans une entrée du journal, `data:` d'un type que le
      bandeau n'affiche pas : SVG, BMP) garde l'entrée, éteinte, avec sa raison.
    - Clavier (`ImageKeys`, `media.tsx`) : sur l'image sélectionnée, Tab donne le focus à **son** bouton (pas à
      celui d'une autre image, et sans décaler l'élément de liste qui la porte), la touche Menu ou Maj + F10
      ouvre son menu, focus sur la première entrée. À la fermeture le focus revient d'où il vient (le document,
      l'image toujours sélectionnée ; le bouton de l'image après un clic droit dans un éditeur qui n'avait pas le
      focus), jamais à `<body>`.
  - **Image du contenu ↔ couverture** (`imageCover.ts`, `imageMove.ts`) : l'éditeur ne sait pas ce qu'est une
    couverture, celui qui l'héberge le lui dit par l'extension `ImageCover`. Deux hôtes : la fiche d'une ligne
    (`useRowImageMove`, plus bas) et la page ordinaire.
    - **Page ordinaire** (`features/cover/pageImageMove.ts`, `usePageImageMove.ts`,
      `crates/inkoi-core/src/page_image.rs`, commande `pages_image_move`) : « Mettre en couverture » dans le menu
      de l'image, « Déplacer dans le contenu » sur le bandeau (`PageBanner`, `PageView.tsx`). Le cœur change
      l'état Yjs du document, le JSON de la page et sa couverture dans **une transaction**, par les règles du
      geste des lignes (`row_image::move_in_content`, `ensure_kept` : couverture attendue, image jamais perdue,
      place admise). Seuls les blocs du geste changent dans l'état Yjs (`ydoc::edit_blocks_update`) : une saisie
      faite ailleurs en même temps est gardée à la fusion. Le JSON écrit est celui de l'état changé, comparé à
      celui que le geste devait donner ; un document jamais ouvert part de son amorce. Le moteur de
      démonstration en a une copie, tenue d'accord par `page_image_cases.json`.
    - **Couverture en pièce jointe** : `cover.value` d'une page peut être l'identifiant d'une pièce jointe (image
      venue du contenu), en plus d'une adresse `https:` ou d'une `data:` ; `cover.image` garde ce que l'image
      avait dans le contenu (légende, texte de remplacement, largeur, proportions). `useCoverImage`
      (`covers.ts`) en donne l'adresse au bandeau et à la carte d'une page ; l'inventaire des pièces jointes lit
      déjà `pages.cover` (citée, jamais orpheline). Une version d'Inkoi d'avant affiche un bandeau neutre et
      garde la valeur.
    - **Image intégrée** (`data:`, import ancien) : le geste aboutit. Le cœur la sort d'abord en pièce jointe par
      la règle d'« Alléger les pages » (`row_image::lighten_gesture`, `lighten::attach_embedded`), dans la même
      opération, pour une ligne comme pour une page, vers la couverture comme vers le contenu ; le fichier créé
      est retiré si l'écriture échoue. Une `data:` qui ne se convertit pas n'est pas mise en couverture
      (`imageNotAttachable`). Dans une **entrée du journal**, rien ne sort : la `data:` passe telle quelle entre
      le contenu et la couverture, scellés ensemble (ADR 0020 §2).
    - **Page ouverte** : le chemin d'« Alléger les pages ». Ce qui restait à l'écran part d'abord, la page est
      gelée (`freezePage`), le cœur écrit, les enregistrements retenus repartent par la fusion de leur mise à
      jour Yjs, puis la révision recharge la page : éditeur neuf, couverture écrite. Le geste n'est donc pas dans
      l'historique de l'éditeur ; le message a un bouton « Annuler », qui refait l'inverse à partir de ce qui est
      enregistré. Une version de la page est prise avant chaque geste si les versions automatiques sont actives,
      et toujours quand le geste sort une image intégrée (une conversion, ADR 0020 §4 ; de même pour une ligne).
    - **La même image en couverture et dans le contenu** (relecture de la PR 551) : une référence n'est pas une
      identité. Le cœur n'écarte le bloc à mettre que si un bloc de la même image porte déjà tout ce qu'il
      porte (`covered` : chaque attribut non nul et non vide, légende, texte de remplacement, `blockId`,
      décoration) ; sinon il entre, même si l'image est citée ailleurs, et rien de ce qu'il portait ne se
      perd. Il **ne dit que ce qu'il a fait** : `put`, dans sa réponse, est la référence du bloc réellement
      entré, `null` s'il n'en est entré aucun (comparé entre le cœur et la démo par les deux suites partagées).
      « Annuler » ne défait que cela (`undoToCover`, `undoToContent`, et leurs pendants de `useRowImageMove`) : un
      bloc entré ressort, pris à la place où le geste l'a mis (`imageInContent`, avec cette place en indication) ;
      sinon rien ne sort du contenu et la couverture d'avant revient telle qu'elle était. « Déplacer dans le
      contenu », quand le contenu a déjà un bloc de l'image qui porte tout ce que la couverture garde, retire
      donc la couverture sans rien ajouter, et le dit. Le bloc que remet une annulation peut avoir un double
      (la même photo insérée deux fois) : il porte le nombre de blocs identiques que le contenu avait juste
      après le geste (`twins`), et n'entre que si le contenu n'en a pas davantage (`covering`, après la
      conversion d'une `data:`). **Ce compte vient du cœur** : il le rend avec le geste (`twins` de
      `PageImageMoved` et de `RowImageMoved`, `row_image::undo_twins`), calculé dans la transaction sur le
      contenu écrit, pour le bloc que l'annulation remettrait (l'image de la couverture écrite, avec ce
      qu'elle garde, filtré comme `keptImageAttrs`) ; zéro sans image en couverture. L'interface le renvoie
      tel quel, sans relire la page ni recompter (ADR 0006) : une lecture en échec, ou un second geste écrit
      avant elle, ne peut plus le fausser. Le moteur de démonstration en a la copie (`undoTwins`), tenue
      d'accord par les deux suites partagées. Le bloc remis est donc celui que le cœur a compté : l'interface
      le construit depuis la couverture écrite par le geste (`moved.cover`, `moved.row`), jamais depuis celle
      du moment d'annuler, qui ne sert qu'à vérifier que l'image est la même (`expect`) ; une couverture qui
      a perdu entre-temps ce qu'elle gardait ne change pas le bloc. Les suites partagées comparent, pour
      chaque cas, le bloc que construit l'interface (`imageOfPageCover`, `imageOfCover`) à celui que compte
      le moteur de démonstration (`pageUndoBlock`, `rowUndoBlock`). Une annulation le remet à côté de son
      double ; une seconde annulation (le bouton reste dans le centre de notifications, qui le dit déjà
      sans rien rejouer) ou une reprise qui le trouve déjà remis ne le remet pas ; une reprise sur le
      contenu d'avant (`over`, `replayOf` garde ce compte) le remet.
    - **Ce que l'image garde** (`keptImageAttrs`) : légende, texte de remplacement, titre, largeur, proportions,
      décoration, et son repère `blockId`, sans lequel une citation de ce bloc faite depuis une autre page ne le
      retrouverait pas à son retour.
    - **Pendant le geste, le bandeau n'écrit rien** : entre la réponse du cœur et le rechargement, il montre
      encore l'ancienne couverture, et l'écrire écraserait la nouvelle (`isPageImageMoving`, garde de
      `changeCover` dans `PageView.tsx`). Retirer ou remplacer une couverture qui cite une pièce jointe (elle
      vient donc du contenu) ôte la dernière citation de l'image : le message offre « Annuler », qui relit la
      couverture enregistrée et ne remet celle d'avant que si c'est encore celle que le retrait a laissée,
      hors de tout geste en cours (`undoRemoval`) ; sinon il ne fait rien et le dit.
    - **Entrée du journal** : son image passe intégrée en couverture, et le cœur refuse celle que le bandeau
      n'afficherait pas (`row_image::shows_as_cover` : PNG, JPEG, GIF, WebP, AVIF ; erreur `coverNotShown`).
      L'interface éteint l'entrée du menu par la même règle (`isSafeImage`).
    - **Version d'avant une conversion** : prise quand le geste sort une image intégrée de ce qui est
      enregistré ; un geste rejoué, dont la page ou la ligne a déjà la pièce jointe, n'en prend pas une seconde.
    - **Limite, entre deux appareils** : la couverture voyage avec la page (la plus récente l'emporte), le
      contenu avec le journal Yjs (il fusionne). Une modification concurrente de la même page sur un autre
      appareil peut l'emporter sur la couverture posée ici alors que le retrait du bloc fusionne : l'image n'est
      alors plus citée, ni d'un côté ni de l'autre. Son fichier n'est pas retiré par le geste, et la version
      d'avant la porte.
  - Première image d'un contenu (`features/database/cardImage.ts`, `firstImage` : carte d'une base, photo d'une
    recette) : la pièce jointe d'un bloc image, sinon son adresse, avec les règles de `imageSource.ts`. Une vue
    réglée sur « Première image du contenu » retombe sur la couverture de la ligne quand son contenu n'a pas
    d'image (`cardPicture`) : une image mise en couverture depuis le contenu reste sur la carte.
  - Recherche : seule la légende est indexée, comme avant. Exports, impression, aperçu d'une version, lecteur de
    livre et livre (PDF, EPUB) : ils lisent l'image de la pièce jointe (lot M1.2, section « Export »).
  - **« Alléger les pages »** (lot M1.5, ADR 0020 §4 et §5 ; `crates/inkoi-core/src/lighten.rs`,
    `features/lighten/`) : les images `data:` d'une page existante deviennent des pièces jointes. Rien n'est
    converti d'office.
    - **Cœur**, une page à la fois (`lighten_page`) : chaque image `data:` d'un document, ou du contenu riche des
      lignes d'une base, est préparée par la règle des imports (`prepare_image`, `image_attachment_id` : fichier
      d'origine jusqu'à 5 Mio, réduit au-delà, sans ses métadonnées, identifiant tiré du contenu), écrite sans
      rien écraser, puis la page est écrite **en une transaction**, après une version « avant une conversion ».
      Une page allégée retombe donc sur les mêmes fichiers qu'un import, et deux images identiques ne font
      qu'une pièce jointe, dans une page comme d'une page à l'autre. Le nœud converti ne garde pas de `src` ; il
      garde légende, largeur, texte de remplacement et repère de bloc, et reçoit ses proportions si elles sont
      connues (écrites comme l'éditeur les écrit : `1`, pas `1.0`).
    - **Document tenu en Yjs** : la conversion part de son état, celui que l'éditeur affiche, et modifie chaque
      élément image **en place** (`ydoc::edit_attrs_update` : `src` retiré, `attachment` et `ratio` posés).
      Aucun bloc n'est retiré ni réinséré. `update_page`, lui, passe par `replace_update`, qui remplace tout ce
      qui va du premier au dernier bloc changé : deux appareils qui allégeaient la même page en dupliquaient le
      contenu, et une saisie faite ailleurs entre deux images disparaissait à la fusion. En place, les deux
      appareils écrivent les mêmes valeurs (l'identifiant vient du contenu) et convergent, et une saisie
      concurrente est gardée. L'état converti remplace l'ancien en base (gardé avec une mise à jour à sa suite,
      l'ancien porterait encore les images), le JSON de la page est celui de cet état, le schéma 2 et le format 2
      du journal suivent d'eux-mêmes. Si le JSON était en retard sur l'état (éditeur dépassé), c'est l'état qui
      fait foi, comme à chaque mise à jour reçue ; la version d'avant garde le JSON tel qu'il était.
    - **Document jamais ouvert** (pas d'état Yjs) : il part de l'état qu'il aurait eu à sa première ouverture
      (son amorce, la même sur tous les appareils pour la même page au même contenu), converti de la même façon
      et gardé avec la page : il devient tenu en Yjs, comme s'il avait été ouvert. Un seul chemin pour les
      documents : un appareil qui n'a jamais ouvert la page et un autre qui vient de l'ouvrir écrivent la même
      chose, sans conflit annoncé. Un document dont rien ne se convertit reste sans état.
    - **JSON en retard sur un état déjà allégé** (un éditeur dépassé a enregistré son JSON d'avant) : l'état n'a
      rien à convertir, le JSON se réaligne sur lui, après une version d'avant. Sans cela la page resterait
      lourde et proposée, pour une action sans effet.
    - **Base** : seules les lignes qui portent une image sont lues, et elles sont écrites par leur position
      (deux lignes au même identifiant, ou sans identifiant, sont converties chacune pour elle-même) ; la
      recherche et les liens de la base ne sont recalculés qu'une fois. Une base aux lignes gardées dans son
      JSON est réécrite entière.
    - **Aucune perte** : reste dans le contenu, nommée au compte rendu, une `data:` qui ne se décode pas, ou
      d'un type que le cœur ne reconnaît pas et que tous les appareils n'affichent pas (TIFF, HEIC, icône : la
      pièce jointe n'aurait pas d'extension et ne s'afficherait plus comme une image). Une `data:` est lue comme
      le navigateur qui l'affiche (schéma, type et `;base64` sans égard à la casse, retours à la ligne et
      remplissage manquant ou derniers bits quelconques admis), et c'est le fichier qui dit son type. Un nœud
      qui cite déjà une pièce jointe la garde si son fichier s'affiche (ni vide, ni autre chose qu'une image :
      l'éditeur retomberait sur `src`) : seule sa `data:` part ; sinon l'image est tirée de la `data:`. Un échec laisse la page comme elle était, et les
      fichiers créés pour elle ne sont retirés que dans ce cas ; une page d'un schéma plus récent, ou qui attend
      son journal, n'est pas réécrite. **Les entrées du journal ne sont jamais touchées**, verrouillage activé ou
      non : c'est le cœur qui le dit (`is_journal_entry` : entrée scellée, ou date d'entrée dans ses métadonnées).
    - **Page qui n'a plus rien à donner** : le passage note, par page, combien d'images incorporées il a
      laissées (réglage local `lighten.kept`, ni synchronisé ni exporté). Tant que la page en porte exactement
      autant, elle n'est plus proposée, ni par l'action ni par l'avertissement de poids ; une image de plus dans
      son contenu la repropose.
    - **L'appareil qui reçoit la page allégée garde sa version d'avant** : `version_before_shrink` prenait une
      version « avant synchronisation » quand le contenu perdait plus de 40 % ; elle en prend une aussi quand la
      mise à jour reçue retire une image tenue dans le contenu, même d'une longue page qui ne rétrécit presque
      pas. Les images sont comptées sur le texte enregistré (`"src":"data:`), sans décoder la page, et seulement
      si elle en porte une.
    - **Commandes** : `pages_lighten_plan` (les pages à faire, hors journal : un parcours de la base, lancé par
      l'action seulement, sans égard à la casse de `data:` ; avec le poids de leur contenu et la place qui reste
      dans le budget des versions), `pages_lighten` (une page), `pages_weight` (poids
      du contenu, lu sans le décoder) et `pages_merge_doc` (ci-dessous ; refusée pour une page sans état Yjs,
      dont le contenu serait remplacé par le seul ajout).
    - **Interface** (`lighten.ts`) : elle enchaîne les pages, ce qui donne la progression, l'arrêt entre deux
      pages et la reprise (une page allégée n'a plus rien à sortir). Le passage continue si les Réglages se
      ferment ; le focus revient alors à la page (`holdFocus`).
    - **Page ouverte pendant sa conversion** (`editorFreeze.ts`) : ce qui reste à l'écran part dans la base, puis
      la page est gelée dans le même tour. Le gel met ses éditeurs en lecture seule, mais la lecture seule
      n'arrête ni le champ de légende d'une image, ni une transaction programmée (image en cours
      d'enregistrement, bloc qui se rafraîchit), ni un éditeur qui se rend lui-même la saisie : **la garde est à
      l'enregistrement**. Tant que la page est gelée, aucun enregistrement ne part (`holdSave`). À la fin du
      gel, les enregistrements différés pas encore partis sont déclenchés (ils sont donc retenus eux aussi),
      puis tous repartent un par un, dans l'ordre, chacun attendu avant le suivant ; la page reste tenue pour
      gelée tant qu'il en reste. Un éditeur qui s'ouvre pendant le gel attend sa fin pour lire sa page
      (`freezeEnd`). Un éditeur de document sait s'il date d'avant une réécriture (`rewritesOf`, noté avant de lire
      l'état) : il n'envoie alors plus son JSON, resté à l'état d'avant, mais sa mise à jour Yjs seule
      (`mergeDocUpdate`, `merge_doc_update`), que le cœur fusionne avant de relire le contenu de l'état ; une
      fusion en échec est dite et retentée une fois. Rien n'écrit donc l'ancien contenu par-dessus la page
      allégée, et rien de ce qui a été saisi pendant la conversion n'est perdu. La fiche d'une ligne n'a pas de
      fusion : si elle a enregistré pendant le gel (ou si elle est modifiée pendant sa relecture), son contenu
      repart tel quel, avec ce qui y a été saisi, et la base est convertie une seconde fois ; modifiée encore,
      elle est dite au compte rendu, à relancer. Ensuite la révision remplace l'éditeur du document ;
      la fiche relit son contenu sans rien enregistrer ; la grille d'une base, dont les cellules n'ont pas
      changé, reste en place.
    - **Avertissement de poids** (`HeavyPageNotice`) : un document dont le contenu dépasse 2 Mo et porte des
      images à sortir le dit sous son titre, avec « Alléger cette page ». Une entrée du journal, une page lourde
      sans image à sortir et une base n'avertissent pas : la base se traite depuis Réglages › Données. La pesée,
      faite à chaque ouverture, cherche la forme exacte `"src":"data:` : une page qui ne porterait que des
      `DATA:` n'avertit pas, l'action la trouve.
    - **Ce qui ne se convertit pas** : la couverture et l'icône d'une page, qui ne sont pas dans son contenu ;
      les cellules « Fichiers et médias » d'une base qui porteraient une `data:` (`database/files.ts`) : ce ne
      sont pas des nœuds image, l'action ne les lit pas.
    - **Place sur le disque** : chaque version « avant une conversion » porte le contenu lourd, et la base ne
      rend jamais seule sa place au disque. Après l'action, le fichier de la base ne maigrit donc pas, et les
      pièces jointes s'y ajoutent. La carte des Réglages le dit, et renvoie à « Compacter la base » (lot M2.1,
      plus bas), qui rend la place une fois la version d'avant retirée.
    - **Budget des versions** (ADR 0018 §3, décision de l'auteur du 30 novembre 2026) : ces versions comptent
      dans le budget, et partent **les premières** quand il est dépassé, les plus anciennes d'abord, avant toute
      version d'une autre origine (`trim_versions_to_budget`). Avant de commencer, l'action lit son plan
      (`lighten_plan` : pages à faire, poids de leur contenu, place qui reste) ; si le poids dépasse la place,
      elle le dit et demande confirmation (`askConfirm`), pour une page seule comme pour toutes. Après chaque
      page, les versions d'avant qui font dépasser le budget partent aussitôt (`trim_before_convert_to_budget`,
      qui ne touche à aucune autre version), et le compte rendu dit combien. Le poids du plan est un majorant :
      une version est compressée, et une base partage ses lignes d'une version à l'autre.
    - Limite : un processus arrêté entre l'écriture d'un fichier et celle de sa page laisse ce fichier sans
      page, que la reprise réemploie (même identifiant).
  - **Appareil resté sur une version d'avant** (test `imageAttachment.test.ts`) : son schéma ne connaît pas
    `attachment`. S'il recevait le nœud, modifier le bloc image ou un bloc voisin retirerait l'attribut de l'état
    Yjs, et la perte se propagerait aux autres appareils. Le garde-fou (ADR 0020 §7, lot M1.6) a deux moitiés :
    - la page passe au **schéma 2** (« Contenu typé et versionné », ci-dessus) : une version d'avant qui reçoit
      ce schéma ouvre la page en lecture seule et ne la réécrit pas. C'est ce qui protège une base, une page
      nouvelle pour cet appareil et un document qu'il ne tient pas en Yjs ;
    - les mises à jour Yjs du document partent au **format 2 du journal** (« Synchronisation », ci-dessous) : une
      version d'avant garde son schéma local pour un document qu'elle tient en Yjs, et ignore celui de la version
      de page. Elle s'arrête donc devant le journal, ne reçoit jamais le nœud image et n'a rien à retirer. Elle
      garde le document tel qu'il était avant la première image, encore modifiable ; ses saisies fusionnent chez
      les autres, et elle reprend la lecture une fois à jour.
    - Limite : sur un même appareil revenu à une version d'avant (même base), la fiche d'une ligne d'une base au
      schéma 2 peut encore être réécrite, car cette version ne contrôle pas ce chemin quand les lignes sont
      rangées dans `db_rows` ; son interface ne l'ouvre que depuis la vue d'une base dans un document.
- **Markdown** (`features/editor/markdown.ts`, `@tiptap/markdown`) : le texte brut collé qui ressemble à du Markdown est
  interprété, sauf si le presse-papiers porte déjà du HTML mis en forme ou si le curseur est dans un bloc de code. La
  commande « Interpréter le Markdown » remplace les blocs sélectionnés par leur interprétation.
- Carnet : `content` = `{ paper, paperColor, strokes[] }`, chaque tracé = outil, couleur, taille, points `{x, y, p}` en
  coordonnées de page (indépendantes du zoom). Les papiers sont générés en SVG (`features/ink/paper.ts`) : le même
  dessin sert à l'écran, dans les miniatures et dans les exports PDF.
- Base de données (`features/database/model.ts`) : `properties` (colonnes typées, options colorées), `rows`
  (valeurs par id de propriété), `views` (tableau, kanban groupé par une sélection, calendrier sur une date,
  chronologie ; filtres, tris, colonnes masquées, agrégats). Toutes les opérations sont des fonctions pures (`ops.ts`), testées.
  - **Stockage des lignes** (#97, migration n° 8, `crates/inkoi-core/src/db_rows.rs`) : table `db_rows (page_id, position,
data)`, une ligne JSON par ligne de la base. `pages.content` garde propriétés et vues avec `"rows": []` ; `get_page`
    remet les lignes, `update_page` et `import_page` les rangent et ne réécrivent que celles qui changent. Le reste de
    l'application (vues, synchronisation, archive, corbeille) voit le même JSON qu'avant. Une base dont une ligne n'est
    pas un objet garde ses lignes dans le contenu, telles quelles.
  - **Contenu riche des lignes** (#163, migration n° 12) : un document ProseMirror par ligne, dans la colonne
    `db_rows.content`, hors du JSON de la ligne. `get_page` le remet dans `rows[i].content` (synchronisation, archive,
    corbeille, recherche, rétroliens) ; l'interface reçoit la base sans lui, avec un aperçu par ligne
    (`db_rows::light_rows` dans `pages_get` / `pages_update` : cases cochées, tickets Jira liés, début du texte,
    première image) et le lit à l'ouverture de la fiche (`rows_content_get`). La première image (`preview.image`,
    pièce jointe ou adresse `https:` courte, `true` pour une autre) dit à la carte, sans lire le contenu, si elle a un
    cadre ; l'aperçu n'est jamais enregistré, une version d'avant l'ignore. Une ligne écrite sans `content` garde le sien, retrouvé par son
    identifiant ; `rows_content_set` n'écrit que cette ligne (son bloc de recherche, les liens de la base). Les notes en
    texte d'avant (`notes`) deviennent un paragraphe par ligne de texte : à l'ouverture d'une base migrée
    (`core.rowNotes`, en transaction, après la sauvegarde) et à la réception d'une ligne d'une version plus ancienne.
    Fiche : `RowDrawer` + `RowContentEditor` (l'éditeur des documents, chargé à la demande), en pleine page au besoin ;
    exports : le tableau puis une section par fiche (`databaseDocument`), contenu lu par `withRowContents`.
  - **Ligne ouverte comme une page** ([ADR 0021](adr/0021-lignes-ouvertes-comme-des-pages.md), lot R1.1) : une ligne a
    une icône et une couverture, sans changer de stockage. Ce sont trois champs optionnels du JSON `data` de sa ligne,
    que le cœur ne lit pas et garde tels quels dans tous ses chemins (lecture, cellule modifiée, lignes déplacées,
    contenu de la fiche, versions, corbeille, synchronisation, archive : `row_icon_and_cover_are_kept_on_every_path`) ;
    aucune migration, et une ligne qui ne les a pas ne porte aucune clé de plus.
    - `icon` : un emoji, ou une image (pièce jointe, adresse `https:`).
    - `cover` : l'image de couverture (pièce jointe ou adresse), **toujours une chaîne**, comme avant l'ADR.
    - `coverLook` : avec une image, sa position et la hauteur du bandeau (`{ y, height }`) ; sans image, le dégradé
      ou la couleur (`{ type: "gradient" | "color", value, height }`).

    La couverture d'une page est un objet (`PageCover`) ; celle d'une ligne garde sa chaîne pour les appareils restés
    sur une version d'avant, qui lisent `cover` comme une image : un objet à cet endroit leur ferait perdre l'image
    des cartes et la photo d'une recette, et refuser le livre de recettes (le cœur y attend une chaîne). `rowLook.ts`
    porte la seule lecture (`rowCover`, qui rend un `PageCover` : cartes, fiche, recettes) et l'écriture
    (`withRowCover`, `withRowIcon`, opérations `setRowCover` et `setRowIcon`) ; une couverture de page trouvée dans
    `cover` se lit aussi, sans jamais être écrite. Copier une ligne copie son icône et sa couverture. Un ancien
    appareil garde ces champs quand il modifie une cellule, déplace une ligne ou change une propriété (l'interface
    recopie la ligne, le cœur réécrit son JSON) ; seule sa copie d'une ligne les perd.
    - **Images** (`rowImages.ts`) : une image choisie pour la couverture ou l'icône est enregistrée en pièce jointe
      (ADR 0020), jamais en `data:` dans la ligne, relue en entier à chaque ouverture de la base. Une `data:` déjà
      là (recettes d'exemple, anciens imports) reste lue.
    - **Image du contenu ↔ couverture** (`rowImageMove.ts`, `useRowImageMove.ts`, `row_image.rs`, demande du
      30 novembre 2026) : « Mettre en couverture » sur une image du contenu d'une fiche (entrée du menu de
      l'image, présente seulement quand l'éditeur a l'extension `ImageCover`, que lui donne la fiche ; au clavier,
      Tab sur l'image sélectionnée, puis son menu), « Déplacer dans le contenu » sur la couverture. Seule la
      référence bouge, aucun fichier n'est retiré ; il n'en est créé que pour une image intégrée (`data:`), que
      le cœur sort d'abord en pièce jointe (« Images des documents », plus haut). Le même geste vaut pour une
      page ordinaire (`page_image.rs`).
      - **Le cœur fait le déplacement** (`rows_image_move`, `SqliteStore::move_row_image`) : il lit la ligne et son
        contenu, les change et les écrit dans une transaction. Il refuse sans rien écrire si la couverture (image et
        allure) n'est plus celle que l'interface a vue (`rowImageChanged`), si une référence d'image présente avant ne
        l'est plus après (`rowImageLost`) et si le contenu écrit n'a pas la forme d'un document. Une image remise
        dans le contenu ne va que dans un bloc du schéma qui l'accepte (`IMAGE_PARENTS` : document, citation,
        encadré, colonne, cellule, contenu d'un bloc repliable, élément de liste après son paragraphe), sinon en
        tête. Le geste est décrit par son résultat (image qui sort, image qui entre, couverture) et
        il est idempotent : le rejouer ne double rien. Le moteur de démonstration en a une copie
        (`demoRowImage.ts`), tenue d'accord par une suite de cas partagée (`row_image_cases.json`), qui porte aussi
        la liste des blocs admis (comparée au schéma de l'éditeur) et les identifiants de pièces jointes reconnus.
      - **Rien ne repasse par-dessus** : pendant le geste, les fiches de la base sont gelées (`freezePage`) et les
        vues de la base retiennent leurs enregistrements (`rowSync.ts`). Ce qu'une fiche de la ligne enregistrait
        pendant ce temps n'est pas écrit tel quel : le cœur y applique le geste et l'écrit en une fois
        (`rewritten(row, rewrite)` de `editorFreeze.ts`, champ `over`). Puis les vues reprennent de la ligne écrite
        ce que le geste a changé (`rowWritten`, `withGesture` : couverture, date, aperçu ; une modification de la
        même ligne faite pendant le geste reste), et les fiches relisent leur contenu hors historique. L'écriture
        du cœur n'a pas de délai : son issue est toujours attendue (un message le dit passé `rewriteTimeout`), car
        abandonnée en route elle aboutirait sans que fiches et vues la suivent.
      - Une couverture image déjà en place prend la place de l'image dans le contenu (une adresse `http:` aussi,
        telle quelle ; une `data:` en pièce jointe) ; légende, texte de remplacement, largeur et proportions suivent la couverture
        dans `coverLook.image`. « Annuler », dans le message du geste, refait l'inverse à partir de ce qui est
        enregistré au moment d'annuler.
    - **Fiche** (`RowHead.tsx`) : de haut en bas, couverture, icône, titre, propriétés, contenu, avec les composants
      de l'en-tête d'une page : `PageCover` (qui reçoit l'adresse résolue de la pièce jointe et le rangement de
      l'image ; pas d'option « titre sur la couverture »), `IconTile` et `PageTitleField`
      (`components/PageHead.tsx`, extraits de `PageHeader`). Le titre s'écrit dans la base en quittant le champ, et à
      la fermeture de la fiche s'il est en attente ; Entrée mène au contenu, comme dans une page. Échap ferme la
      fiche depuis son contenu aussi : ProseMirror annule toujours le comportement par défaut de la touche, la fiche
      regarde donc si un menu de l'éditeur (`.slash-anchor`) était ouvert quand elle a été pressée, au lieu de se
      fier à `defaultPrevented`. Recette (D7.4) : sa photo ne s'affiche plus si elle est la couverture, déjà en
      bandeau.
    - **Vues** (`RowIcon.tsx`) : l'icône devant le titre dans le tableau, la liste, le kanban, la galerie, le blog,
      le calendrier, la chronologie et les pastilles de relation ; rien n'est rendu pour une ligne sans icône. Les
      cartes montrent la couverture quelle que soit sa forme (`cardCoverInRow`).
    - **Recherche** : un résultat trouvé dans une ligne porte `row` (`SearchRow` : titre et icône, lus par
      `search_row` pour les seuls résultats gardés, un par base au plus) ; la palette l'affiche comme une page, sa
      base en précision.

  - **Trois façons d'ouvrir une ligne** (ADR 0021 §1 et §4, lot R1.2) : en volet, en pleine page, dans un onglet.
    Rien ne change dans le cœur ni dans le stockage : la ligne reste dans `db_rows`, et c'est toujours **la vue de sa
    base** qui l'affiche et l'écrit.
    - **Adresse** : le couple base et ligne, `{ pageId, rowId }` (`Target`, `features/tabs/model.ts`).
      `useWorkspace` porte `currentRowId` à côté de `currentId` ; `open(id, rowId?)` affiche la ligne seule, et
      `open(id)` la base : c'est ainsi que le fil d'Ariane ramène à la base. `store/rowTarget.ts` nomme les trois
      ouvertures (`openRowInDrawer`, `openRowAsPage`, `openRowInTab`) et celle d'un résultat de recherche ou de
      l'agenda (`openRow` : en volet, ou dans son onglet si la ligne en a déjà un). `open` écrit d'abord ce qui
      attendait, et la vue suivante lit la base et le contenu de la ligne après ces écritures (« Une page se lit
      après ses écritures », plus haut) : la fiche quittée reste montée le temps de sa sortie. `open` ferme aussi
      le volet (`ui.openRow`) dès que l'adresse change : il ne se rouvre pas au retour sur la base, ni dans un
      document qui l'intègre.
    - **Saisies d'une ligne** : le titre se garde en brouillon dans `RowHead` et s'écrit en quittant le champ ;
      sans saisie en cours, le champ suit le titre de la base et l'en-tête n'écrit jamais (la même ligne a deux
      en-têtes un instant, quand le volet sort et que la pleine page entre). Le brouillon ne s'efface que lorsque
      la base l'a rejoint : le volet qui sort garde la ligne d'avant la saisie, et montrerait sinon l'ancien titre
      le temps de sa sortie. Une cellule de texte (`CellInput`, `Cell.tsx`) s'écrit aussi quand son champ est
      démonté sans avoir perdu le focus (ligne sortie de la fenêtre du tableau, accueil, page rechargée) ; Échap
      rend la valeur d'avant la saisie, même si une purge l'avait déjà écrite. Les deux se déclarent par
      `usePendingEdit` : un onglet changé ou fermé au clavier, un clic du milieu, ne perdent rien. Les deux
      écrivent au démontage dans le nettoyage d'un `useLayoutEffect`, avant que la vue de la base n'envoie ce
      qui attendait : la saisie part dans la même écriture.
    - **Pleine page** (`RowPage.tsx`) : `PageView` charge la base comme pour sa propre vue et passe `rowId` à
      `DatabaseView`, qui rend la ligne à la place de ses vues. De la base à l'une de ses lignes, la page, sa
      révision et l'article restent les mêmes : rien n'est relu, l'état de la base (modifications en attente
      comprises) est gardé. La ligne affichée et la révision de l'article vont avec la page **chargée**, pas avec
      la page demandée : tant que la suivante se charge, l'ancienne reste telle quelle à l'écran (ni la vue de la
      base à la place de la ligne, ni la base remontée avec le contenu lu à son ouverture). La vue d'une base
      intégrée à un document (`editor/databaseView.tsx`) suit la même règle : sa clé porte la révision lue avec
      la base, pas la révision courante, sans quoi elle repartait de l'ancien contenu quand la base changeait
      ailleurs, et l'enregistrait par-dessus. La mise en page est celle d'une page : le bandeau (`RowCover`) sur toute la largeur de
      la surface, puis `.page.page-row`, la colonne du texte, avec `RowHead` (fil d'Ariane `PageBreadcrumb` jusqu'à
      la base, pastille « Fiche », menu), les propriétés et le contenu (`RowBody`, partagé avec le volet). À droite
      du fil d'Ariane, la place de la ligne dans la vue active et ses voisines. La coque garde la teinte de la base
      (`AppShell` suit `currentId`). Depuis une ligne en pleine page, ouvrir une autre ligne (voisine, liée,
      nouvelle) la met à sa place.
    - **Volet** (`RowDrawer.tsx`) : l'ouverture par défaut. Il est rendu par un portail dans `main.main`, donc posé
      sur la surface de contenu et non sur la fenêtre : le panneau de droite reste utilisable. Sous 720 px, il
      prend toute la fenêtre. Ordre d'empilement 34 et 35 : au-dessus de la page, sous ce qui flotte (éléments de
      l'éditeur, fenêtres, menus). Son menu (`RowMenu`, `MenuList`) ouvre la ligne en pleine page ou dans un
      onglet ; celui de la pleine page la rouvre en volet.
    - **Onglet** : `Tab` est `{ pageId, rowId?, title?, icon?, pinned? }`, désigné par sa clé (`tabKey` :
      l'identifiant de la page, suivi de « / » et de celui de la ligne). Fermer l'onglet de la base garde ceux de
      ses lignes ; celui d'une ligne part avec sa base mise à la corbeille (`prune`). L'onglet garde le titre et
      l'icône de sa ligne : il s'affiche, et se restaure au lancement, sans lire la base. `useRowTabs`
      (`rowTabs.ts`), monté avec la base, les remet à jour, ferme l'onglet d'une ligne disparue et, si c'était la
      ligne affichée, rend la place à la base (`useTabs.syncRows`). Le réglage `ui.tabs` garde aussi `active`,
      l'adresse de la ligne affichée : `useWorkspace.load` la lit avec `ui.lastPage`, qui reste l'identifiant de
      la base. Une version d'avant lit un onglet de ligne comme celui de sa base (premier arrivé, doublons
      écartés), et le réécrit ainsi : les onglets de lignes sont alors perdus, rien d'autre.
    - **Ouvrir depuis une vue** (`rowOpener.ts`) : un clic ouvre le volet ; Ctrl/⌘ + clic, le clic du milieu ou
      Ctrl/⌘ + Entrée, un nouvel onglet, comme pour une page (`app/pageOpener.tsx`, ci-dessous).
  - **Ouvrir une page dans un nouvel onglet** (#518) : `app/pageOpener.tsx` porte le geste de tout ce qui ouvre une
    page (lien et mention d'un document, carte, rétrolien, résultat, accueil, bibliothèque, dossier, ligne d'une
    base, tâche, fil d'Ariane, journal, étiquettes) : `opener(ouvrir)` rend les props de l'élément, `ouvrir(nouvelOnglet)`
    fait le reste (`openPage`, `openRow`, `openSearchHit`, `openBlock`, `openAgendaItem` prennent ce booléen).
    Clic : ici ; Ctrl/⌘ + clic, clic du milieu (appui et relâcher annulés : ni défilement automatique sous Windows, ni
    collage de la sélection sous Linux), Ctrl/⌘ + Entrée : `useTabs.openInNewTab`, au premier plan comme depuis
    l'arbre ; clic droit, touche Menu ou appui long au doigt (évènements tactiles ; le `contextmenu` que Windows et
    Android envoient au même geste est ignoré ; l'appui pris par l'élément le plus profond ne l'est pas une seconde
    fois par la carte qui le contient ; sur une carte qui se glisse, `onTouchStart` se compose avec celui du capteur
    tactile de dnd-kit, et `cancelLongPress` part au début du glisser) : « Ouvrir »,
    « Ouvrir dans un nouvel onglet », ou `newTabEntry` dans le menu que l'élément a déjà (livre, pochette). Le focus
    passe par `holdFocus` : il reste à l'élément s'il est encore là, sinon il va à la page ouverte. Une page déjà
    ouverte dans un onglet y est montrée (`navigate`) ; pas de limite au nombre d'onglets. La palette garde son
    propre clavier (`Command.runInTab`). **Onglet neuf** (`useTabs.fresh`, bouton « + » de `TabBar`, raccourci
    `newTab`) : l'Accueil s'affiche dans un onglet sans page, au bout de la rangée ; la première page ouverte d'un
    clic le remplit (`navigate` sans onglet d'origine), alors qu'un geste de nouvel onglet (Ctrl / ⌘ + clic,
    Rouvrir) place le sien à droite de l'onglet courant ; quitter l'Accueil le referme. Le fermer (×, Suppr,
    Ctrl + W, son menu) ramène à la vue d'où il a été ouvert ; Ctrl + Page suivante ou précédente part de lui, le
    dernier de la rangée, et les flèches de la barre le comptent. Il n'est jamais enregistré. Hors d'une page
    (Accueil, Bibliothèque), fermer l'onglet de la page courante ne fait pas quitter la vue : sa voisine devient la
    page courante, sans changer l'espace affiché (`useWorkspace.open(id, rowId, { stay: true })`). Sur écran
    étroit, la rangée des onglets reste affichée dès qu'il y a un onglet : « + » y est le seul moyen visible d'en
    ouvrir un second au doigt ; sans aucun onglet, elle n'apparaît pas (l'Accueil ouvre les pages). Un glisser qui
    commence ferme le menu qu'un appui long vient d'ouvrir (`cancelLongPress`).
    - **Panneau de droite** (`editor/activeEditor.ts`) : l'éditeur du contenu d'une ligne se déclare par
      `activateEditor`, en volet comme en pleine page. Les éditeurs ouverts forment une pile : une fiche ouverte
      par-dessus un document (vue d'une base dans la page) passe devant lui et le lui rend en se fermant. Insérer,
      Format, le sommaire et les compteurs suivent l'éditeur actif ; les composants qui lisent son état prennent
      `editorKey(editor)` pour clé. La barre de mise en forme du document (option), posée sur la coque hors du
      voile, est éteinte (`inert`) tant qu'une fiche a la main ; « Rechercher dans la page » n'est proposée que
      devant un éditeur qui a une barre où l'afficher (`declareFindBar`, `editor/findUi.ts`), pas devant le contenu
      d'une ligne. Devant une ligne ouverte, les rétroliens sont les siens (lot R1.3, plus bas) ; étiquettes,
      apparence et versions restent celles de la base.
    - **Défilement** (`app/pageViewMemory.ts`) : noté par clé d'onglet. De la base à l'une de ses lignes, la page
      ne se recharge pas : un effet note la place de la base et fait commencer la ligne en haut ; le fil d'Ariane
      ramène à la base là où on l'avait laissée.
    - **Lecture seule** : devant une base au schéma plus récent, `PageView` n'ouvre aucune ligne (ni éditeur, ni
      écriture) et rend à l'onglet l'adresse de la base ; de même pour une adresse de ligne sur une page qui n'est
      pas une base.

  - **Citer une ligne** (ADR 0021 §5, lot R1.3) : la mention (`pageMention`) et le bloc « page » (`pageLink`)
    portent un attribut `rowId` à côté de `pageId` ; sans lui, ils visent la page, comme avant.
    - **Affichage** (`editor/pageLinks.tsx`, `RowChip`) : l'icône de la ligne, sinon celle de sa base, et son
      titre. Une ligne n'est pas dans la liste des pages : son libellé se lit dans le cœur
      (`rows_labels` → `backend.rowLabels`), par `useRowLabel` (`store/rowLabels.ts`). Les demandes d'un même tour
      partent en **un appel** (toutes les mentions d'un document qui s'ouvre), et un libellé est relu quand la
      date de modification de sa base bouge.
      Deux lectures qui se croisent : seule la réponse à la dernière demande est gardée. Une ligne que plus rien
      n'affiche quitte le cache. Le titre est recopié dans le nœud (`title`), comme pour une page :
      les exports l'utilisent, et une ligne supprimée laisse une mention lisible, qui ne mène nulle part.
    - **Ouverture** : `openRow` (`store/rowTarget.ts`), comme un résultat de recherche : en volet sur sa base, ou
      dans son onglet si elle en a un.
    - **« [[ »** propose les pages tout de suite, puis les lignes que choisit le cœur (`rows_search` →
      `backend.searchRows`, plusieurs lignes par base là où `searchPages` garde un passage par page) : celles dont
      le **titre** porte chaque mot tapé, en début de mot, cinq au plus, à partir de deux caractères. La casse et
      les accents des lettres latines sont ignorés ; les autres signes (devanagari, voyelles arabes, accents grecs)
      comptent, comme dans l'index ; tout ce qui n'est ni lettre, ni chiffre, ni signe sépare les mots
      (« Col·lecció » : « col », « lecció »). Les pages, connues de l'interface, ne suivent pas cette règle : elles
      se cherchent par sous-chaîne. Pendant que le cœur répond, le menu montre déjà les pages (`floatingMenu`, `instant`) :
      Entrée choisit, et les lignes s'ajoutent à l'arrivée sans changer le choix fait au clavier.
    - **« Copier le lien »** dans le menu d'une ligne (`copyRowLink`, `app/pageLink.ts`) : une mention en HTML
      (`span[data-page-mention][data-row]`), collée telle quelle dans un document ou dans une autre ligne.
    - **Rétroliens** : `links_sources` → `backend.linkSources(pageId, rowId?)`, lu par `useBacklinkSources`. Une
      source est une page, ou la ligne d'une base dont le contenu porte le lien : elle est nommée, avec sa base.
      Le panneau Rétroliens et l'onglet Infos montrent ceux de la ligne ouverte, en pleine page comme en volet.
      Ils se relisent quand une page change, et quand une fiche est enregistrée : la révision de l'index des liens
      (`store/linkIndex.ts`). La fiche relève aussi la date de sa base (`useWorkspace.rowContentSaved` : récents,
      « modifié il y a »), mais une base ouverte reliée à celle-ci, qui la relirait en entier, suit la date de ses
      lignes (`rowsStampOf`), que l'enregistrement d'une fiche ne change pas (`useRelatedDatabases`).
    - **Un appareil resté sur une version d'avant** ne connaît pas `rowId` : il affiche une mention de la base,
      au titre de la ligne. Ouvrir le document n'y change rien. Mais à sa première modification, où que ce soit
      dans le document, toutes les mentions de ligne y perdent leur ligne (la liaison Yjs de l'éditeur recrée les
      nœuds dont les attributs ne sont pas ceux de son schéma) : elles deviennent des mentions de la base, sur
      tous les appareils après synchronisation. Le texte et le titre gardé restent. Vérifié par une sonde sur le
      schéma d'avant ; sans correction possible depuis une version récente. Le schéma du contenu ne change pas :
      l'auteur a retenu le 30 novembre 2026 d'accepter ce comportement plutôt que d'ouvrir ces pages en lecture
      seule sur une version d'avant (ADR 0021, « Précisions de mise en œuvre du lot R1.3 »).

  - **Filtres et tris** : mêmes règles dans les vues (`visibleRows`) et dans le cœur (`database.rs`, `query_rows` :
    SQLite ne sort que les cellules utiles), vérifiées par la suite de cas partagée
    `crates/inkoi-core/tests/fixtures/database_queries.json`. Tri par clés calculées une fois par ligne, texte comparé
    « naturellement » sans accents ni casse (`compareNatural` / `compare_natural`, unités UTF-16), dates dans l'ordre
    chronologique, vides toujours en dernier. Le cœur refuse (`UnsupportedQuery`) ce qu'il ne reproduirait pas à
    l'identique : formules, texte affiché (localisé) des nombres et des dates. `query_rows` servira aux tâches
    matérialisées et aux tableaux de bord ; les vues interactives filtrent toujours dans l'interface, qui a les
    modifications pas encore enregistrées. Filtres « et » / « ou » imbriqués (`FilterGroup`, `filterMode` de la vue,
    `FilterItem` du cœur, `Compiled`), comme ceux de Notion : une propriété disparue vaut « vrai », un « ou » vide aussi.
    Dates relatives (`today`, `oneWeekAgo`…) et périodes (`thisWeek`, `pastMonth`…, semaine du lundi au dimanche)
    résolues par `relativeDates.ts` et `resolve_date` / `period`, à partir du jour donné à la requête (`today`, sinon
    celui de l'appareil) ; mois ajoutés ramenés au dernier jour du mois. `atLeast` / `atMost` comparent la valeur d'un
    nombre (égalité d'un nombre Notion : les deux à la fois).
- **Groupes** (`groups.ts`) : kanban (colonnes et sections), galerie, liste, blog et tableau se groupent sur toute propriété de
  `GROUPABLE_TYPES` (sélection, étiquettes, case, texte, lien, e-mail, téléphone, nombre). `groupsOf` rend des groupes en
  forme d'options : les vraies pour une sélection ou des étiquettes (renommables, colorables, « Ajouter une colonne »),
  calculées sinon, leur identifiant portant la valeur (`groupValue`). Une ligne à plusieurs étiquettes est dans chacun de
  leurs groupes ; la déposer ailleurs remplace l'étiquette du groupe quitté (`movedValue`), d'où les identifiants
  glissables « colonne|section|ligne » du kanban. `hideEmptyGroups` masque les groupes sans ligne. Toutes les vues
  passent par les mêmes fonctions : `groupProperty` (propriété de la vue), `shownGroups` / `viewGroups` (groupes
  affichés, à partir des lignes visibles : filtres et recherche avant, tris gardés dans chaque groupe), `groupKey` et
  `toggleGroup` (groupes repliés, `View.collapsed`), `groupCells` (valeur d'une ligne créée dans un groupe), et le
  titre repliable `GroupToggle`. Le tableau regroupé met ses groupes à plat (`tableItems` : en-tête, lignes,
  « Nouvelle ligne ») pour son virtualiseur ; une ligne à plusieurs étiquettes y a une clé par groupe
  (`groupRowKey`). Non regroupé, il lit les lignes visibles telles quelles. Onglets des vues :
  glissés (dnd-kit, `moveView`), menu contextuel (renommer, `duplicateView`, déplacer, supprimer). Vue en ligne : le
  changement d'onglet se compare à la vue affichée par le bloc, et non à la vue active de la base.
- **Formulaire** (`FormView.tsx`, vue `form`) : les propriétés visibles de la vue (sans les formules) à remplir dans un
  brouillon hors de la base, prêté aux cellules par un contexte imbriqué ; « Envoyer » ajoute la ligne (`addRow`).
  Import Notion : les vues `form` deviennent des formulaires, leurs propriétés masquées comprises.
- **Chronologie** (`TimelineView.tsx`, `timeline.ts`, #127) : Gantt façon Microsoft Project. La vue
  garde `dateProperty` (début), `endProperty` (fin incluse ; sans elle, des jalons),
  `progressProperty` (nombre, pourcentage ou sur 100 ; sinon terminé = 100 %), `groupBy` (sélection,
  barre récapitulative par groupe) et `scale` (`day`, `week`, `month`). Colonnes des tâches figées à
  gauche, frise virtualisée (`@tanstack/react-virtual`), vue chargée par `React.lazy`. Une barre se
  glisse ou s'étire au pointeur (jours entiers, heure des dates gardée) ou au clavier (flèches,
  Maj : fin, Alt : début) ; une tâche sans date se planifie d'un clic. Dépendances (#128) : `view.dependency`
  désigne une relation de la base vers elle-même (« dépend de ») ; flèches en équerre (`dependencyLinks`, conflit en
  pointillés), et `rescheduleSuccessors` repousse les tâches suivantes qui commenceraient trop tôt, en cascade.
- **Relations et cumuls** (`relations.ts`, #128) : une propriété `relation` garde les identifiants des lignes liées ;
  `relation.databaseId` vide désigne la base elle-même (survit à une copie, un import, un modèle). Un `rollup` compte
  les lignes liées ou en fait la somme, la moyenne, le min, le max. Les bases liées sont lues par
  `useRelatedDatabases` et rangées dans un registre que `cellValue` / `cellText` consultent (affichage, filtres, tris,
  exports) ; une version (`useRelationVersion`) redessine ce qui en dépend. Le cœur indexe chaque base liée dans
  `links` (`kind = relation`) et refuse les requêtes sur ces propriétés calculées (`UnsupportedQuery`).
- Tableur (`features/spreadsheet/model.ts`) : cellules non vides indexées par référence (`B7`), saisie brute
  (`=SOMME(B2:B6)`) + mise en forme, graphiques décrits par une plage. Classeur (#20) : la première feuille reste à
  la racine du contenu (une page d'une seule feuille garde exactement l'ancien format), les suivantes dans `sheets`,
  chacune avec `id` et `name` ; `activeSheet` garde la feuille affichée. Opérations pures dans
  `features/spreadsheet/workbook.ts` (feuilles, lignes et colonnes, testées).
- Portfolio (`features/portfolio/`, #232) : `content` = `PortfolioContent` versionné
  (`docs/formats/portfolio.md`) : éléments image, vidéo, lien, fichier, note. Fichiers locaux en
  pièces jointes (images avec une vignette JPEG de 640 px à part, `media.ts`), donc dans l'export
  complet et la synchronisation ; liens et vidéos en ligne : aperçu obtenu par le cœur
  (`useLinkPreview`), lecteur des services autorisés par la CSP (`toEmbed`). Opérations pures et
  testées (`ops.ts`). Cartes `memo` ; mosaïque en colonnes CSS ; visionneuse (`Viewer.tsx`) ; bloc
  de document `portfolioView` (`editor/portfolioEmbed.tsx`, vue chargée à la demande).
- Tableau de bord (`features/dashboard/`, C6.1) : `content` = `DashboardContent` (`docs/formats/dashboard.md`), validé
  par le cœur (liste de widgets à identifiant). Grille pure dans `model.ts` (placement sans chevauchement, tassement,
  clavier, case sous le pointeur), vue `DashboardView.tsx` (glisser au pointeur, flèches et Maj + flèches, annonces
  `aria-live`). Requêtes exécutées par le cœur : `dashboard.rs` (`run_widgets`, commande `dashboard_run`) les regroupe
  par base et compte par `database.rs::count_rows`, qui lit les lignes une fois pour toutes les requêtes ; démo :
  `visibleRows` chargé à la demande.
- Projet (`features/project/`, C2.1) : `content` = `ProjectContent` (`docs/formats/project.md`), validé par le cœur :
  état, début et échéance, description, jalons, pages rattachées par rôle. Les pages rattachées sont indexées dans
  `links` (`kind = projectLink`) : le projet apparaît dans leurs rétroliens. La vue réunit pages rattachées et pages
  rangées sous le projet (`projectPages`, pur et testé), les tâches datées de ces pages (`useAgenda`) et les pages qui
  citent le projet.
- Diagramme (`features/diagram/`, #119, ADR 0008) : `content` = `DiagramContent` versionné
  (`docs/formats/diagram.md`) : formes (rectangle, décision, base de données, document, note…),
  connecteurs entre leurs points d'accroche, vue du canevas. Affiché par React Flow
  (`@xyflow/react`, MIT ; lien d'attribution masqué, crédit ici), dont les variables `--xy-*`
  reçoivent les jetons du thème ; couleurs des formes en teintes `--hue-*`. Un contenu illisible ou
  d'une version plus récente n'est jamais remplacé (`readDiagram`). Opérations pures et testées dans
  `ops.ts` (ajouter, relier, supprimer) et `layout.ts` (#121 : guides d'alignement, aligner et
  répartir, dupliquer, côtés d'accroche face à face, ordre de lecture pour Tab, historique de 100
  états qui n'annule jamais la vue). Le clavier du canevas est celui de l'éditeur, pas celui de
  React Flow (`disableKeyboardA11y`) ; la barre de style (`StylePanel.tsx`) occupe une rangée au-dessus
  du canevas et ne cache aucune forme.
  - **Bibliothèque des formes** (#230) : `library.ts` (identifiant, taille, disposition du texte, pictogramme Lucide ;
    catégories par type de diagramme, une forme pouvant figurer dans plusieurs), `shapes.ts` (géométries, la plupart
    en repère unitaire mis à l'échelle par `unit`), `ShapeNode` (dispositions : centrée, compartiments `--`, sous la
    forme, pictogramme, bandeau, zone `textBox`), `ShapePalette` (recherche sans accents, récentes et catégories
    ouvertes dans `localStorage` par `recentShapes.ts`, glisser-déposer `application/x-inkoi-shape`). Une forme
    inconnue est gardée et dessinée en rectangle.
  - **Import draw.io et Visio** (#234, `import/`) : `drawio.ts` (XML `mxfile`, pages compressées en DEFLATE brut
    - base64, géométrie relative aux groupes, classes UML en pile, styles) et `vsdx.ts` (ZIP OPC lu par fflate,
      masters et héritage des cellules, pouces → 96 px, origine en bas à gauche, groupes, `Connects`). Correspondance
      de formes par mots-clés (`shapeFromName`), teintes par `nearestHue`, fusion par `mergeImported` (identifiants
      neufs, côtés face à face). Lecteurs chargés à la demande ; l'import passe par l'historique (Ctrl+Z).
- **Historique des versions** (V1.1, ADR 0018, `crates/inkoi-core/src/versions.rs`) : une version est un instantané
  complet de la page **telle qu'elle est stockée**, découpé en morceaux rangés par leur empreinte (BLAKE3, 16
  octets) dans `version_chunks` (par page ; petits morceaux tels quels, les autres en deflate) ; `page_versions`
  garde le manifeste binaire (découpage, empreintes), le titre, l'icône, les métadonnées et l'origine. Document :
  un bloc de premier niveau par morceau ; base : une ligne et son contenu riche ; carnet : une page et ses tracés ;
  le reste : le contenu entier. Une entrée du journal est versionnée scellée (ses versions d'avant sont scellées à
  leur tour, et rouvertes si elle revient en clair). Ni la recherche, ni les tâches, ni les liens, ni l'IA, ni le
  serveur MCP ne lisent ces tables. À la corbeille, une page garde ses versions ; supprimée pour de bon, elle les
  emporte. Commandes `versions_list`, `versions_get`, `versions_create`, `versions_label`, `versions_delete`.
  Versions automatiques (V1.2, `versions/retention.rs`) : au plus une toutes les 10 minutes de modification sur l'écrivain,
  et avant un import, une proposition de l'IA ou une synchronisation qui réduit la page ; tâche de fond
  (`src-tauri/src/versions.rs`) qui éclaircit (heure, jour, semaine, horizon) et tient le budget du réglage
  `versions.retention` (versions nommées toujours gardées). Commande `versions_usage`.
  Interface (V1.3, `src/features/versions/`) : panneau Versions (liste virtualisée par jour), aperçu en lecture seule
  rendu par l'export HTML dans un `iframe` isolé (`sandbox` vide) à la place de la page (`store/versions.ts`), fenêtre
  « Enregistrer une version… » (raccourci `saveVersion`).
  Restauration (V1.4, `versions/restore.rs`) : version `before-restore`, puis écriture par `update_page` (Yjs aligné
  bloc par bloc, lignes par identifiant, index) ; « Restaurer comme copie » crée une page juste après l'originale.
  Comparaison (V1.5, `features/versions/compare.ts`) : version contre page actuelle, dans l'interface (blocs, mots,
  lignes et colonnes, pages de carnet, formes), chaque changement écrit et pas seulement coloré.
  Versions nommées dans le coffre (V1.6, `versions/transfer.rs`, `inkoi-sync/src/versions.rs`) : publiées telles
  qu'elles sont rangées, reçues après les pages ; format du coffre inchangé (SYNC-FORMAT § 11).
- Le cœur Rust empêche de déplacer une page dans sa propre descendance (même règle côté IndexedDB).

## Formules

`src/lib/formula/` : tokeniseur, analyseur (précédence Excel), évaluateur et calcul d'une feuille avec résolution des
dépendances et détection des cycles (`#CYCLE!`). Noms de fonctions français et anglais, séparateur `;` ou `,`,
nombres à virgule. Classeur : `evaluateWorkbook` calcule toutes les feuilles ensemble (références
`Feuille2!A1` et `'Ventes 2026'!B2:B9`, cycles entre feuilles, feuille inconnue → `#REF!`). Changements de
structure : `rewriteFormula` (`rewrite.ts`) réécrit les références d'une formule après une insertion ou une
suppression de lignes ou de colonnes, ou le renommage ou la suppression d'une feuille, comme Excel (cellule
supprimée → `#REF!`, plage rétrécie), sans toucher au reste du texte. `offsetFormula` décale les références relatives d'une formule recopiée (poignée de
recopie, Ctrl+D / Ctrl+R) ou collée ; les références `$` restent fixes. Plages entières (`A:A`, `2:5`) bornées à
l'étendue remplie de la feuille (`EvalContext.extent`). Dates (`dates.ts`) : numéros de série d'Excel (jours depuis le
30/12/1899), une date écrite (`2026-11-27`, `27/11/2026`) convertie par `toNumber` dès qu'un calcul en a besoin, format
de cellule « Date » (`formatValue`, langue de l'interface). Mise en forme conditionnelle du tableur :
`src/features/spreadsheet/conditional.ts` (module pur) calcule l'apparence de chaque cellule à partir des règles de la
feuille (`SheetContent.rules`, première règle prioritaire, formules relatives au coin de la plage par
`offsetFormula`) ; `sheetLooks` (`workbook.ts`) sert à la grille comme aux exports, les plages des règles suivent les
changements de structure (`rewriteRules`). Couleurs des cellules et des règles : couleurs de contenu
(`SHEET_FILLS`, `SHEET_RULE_STYLES`… dans `contentColors.ts`), posées en variables locales et effacées en contraste
élevé. Classeurs Excel : `src/features/spreadsheet/xlsx.ts` écrit et lit le format `.xlsx` avec fflate et le
DOMParser, sans autre dépendance (feuilles, valeurs et formules avec leur valeur calculée, styles, formats, largeurs,
mise en forme conditionnelle ; chaînes et formules partagées à la lecture, bornes contre les bombes zip et les
feuilles géantes) ; `src/lib/formula/excel.ts` traduit les formules (noms anglais et virgules pour Excel, langue de
l'interface à l'import). Testé sur un fichier réenregistré par LibreOffice (`fixtures/libreoffice.xlsx`). Graphique d'un tableur dans un document : bloc
`sheetChart` (`editor/sheetChart.tsx`, vue `spreadsheet/SheetChartView.tsx`) qui ne garde que `pageId` et `chartId` ;
les données sont recalculées depuis le tableur (`embed.ts`) à l'affichage, et à l'export par `withSheetCharts`
(`export/sheetCharts.ts`), qui les rend en tableau. Graphique d'une base (#21) : bloc
`databaseChart` (`editor/databaseChart.tsx`, vue `dashboard/DatabaseChartView.tsx`), dont les attributs sont le seul
réglage ; `dashboard/embed.ts` en fait un widget « Graphique », calculé par `dashboard_run`, dessiné par `ChartBody` et
réglé par `WidgetDialog` comme dans un tableau de bord ; `withDatabaseCharts` (`export/databaseCharts.ts`) le résout à
l'export, tous les graphiques en une demande. Le même
moteur sert au tableur, aux propriétés « Formule » des bases (`prop("Prix")`) et aux blocs
de calcul des documents.

## Bouton (#21)

Bloc `actionButton` (`editor/actionButton.tsx`, `src/features/actionButton/`), réglé dans une fenêtre et relu par
`readButton` : un document peut venir d'ailleurs. **Modèle** : `runTemplate.ts` insère les blocs d'un document sous le
bouton (sans leurs `blockId`), ou crée une sous-page (`createTree`) et son lien. **Action de connecteur** : catalogue
`ai_tools`, écritures seulement ; `toolFields` tire le formulaire du JSON Schema ; `RunToolDialog` montre tout ce qui part
et appelle `ai_tool_run` avec `confirmed` (règle et journal du cœur, communs avec l'assistant). Le focus n'y arrive
jamais sur « Envoyer », et une touche tenue n'appuie qu'une fois (`ignoreRepeat`) : deux appuis sur Entrée n'envoient rien. Un paramètre que le
schéma ne connaît pas ne part pas. Les webhooks sont écartés : leur adresse est un secret, et les paramètres sont gardés
dans le document et dans le journal. Les exports l'ignorent.

## Rappels

Les **tâches** (#98, `crates/inkoi-core/src/tasks.rs`, migration n° 9) sont matérialisées dans la table `tasks` :
dates des lignes de bases, et dates des documents (avec un rappel, ou dans une case à cocher). Chaque écriture d'une
base ou d'un document les remplace dans la même transaction (comme les liens), la corbeille les retire et les rend ;
après la migration, un recalcul unique (`core.tasksReindex`) remplit la table. L'extraction est la même qu'en
TypeScript (`src/lib/tasks.ts`, utilisé par la démo et par l'interface pour une mise à jour immédiate), vérifiée par
la suite de cas partagée `crates/inkoi-core/tests/fixtures/tasks_cases.json`. Une ligne est « terminée » si une case
est cochée ou si son statut est une option marquée « terminé ». L'agenda lit `tasks_list` au lieu d'ouvrir toutes les
pages ; un titre vide reçoit un titre par défaut traduit (`withFallbackTitle`).

**Tâches du contenu d'une ligne** (ADR 0021 §5, lot R1.4, migration n° 26) : le contenu d'une ligne de base donne
les mêmes tâches qu'un document (case à cocher datée, date écrite dans une tâche, date avec rappel ; pas de registre
du jour), à la suite des dates de ses cellules. Chacune garde sa ligne dans `tasks.source_row` (`sourceRow` côté
interface) ; son `row_id` est alors l'identifiant de la tâche dans ce contenu, comme dans un document. Une ligne sans
identifiant n'en donne pas.

- **À l'écriture** : `set_row_content` ne réécrit que les tâches de cette ligne (`index_row_tasks`, index partiel
  `tasks_source_row`), sans relire le contenu des autres lignes ni les cellules ; une base aux lignes inhabituelles
  (identifiants en double, ligne sans identifiant qui a un contenu) est relue en entière. Écrire toute la base
  (import, synchronisation, version restaurée, cellule) les recalcule avec le reste : le contenu des lignes y est
  déjà, gardé par `store_rows`. Une ligne retirée emporte ses tâches ; la corbeille, celles de toute la base.
- **Bases existantes** : au premier lancement (`reindex_row_tasks_if_needed`, drapeau `core.rowTasks`), les seules
  bases dont une ligne a un contenu, trouvées par `db_rows`.
- **Interface** : `databaseTasks` (`src/lib/tasks.ts`) lit aussi le contenu des lignes (moteur de démonstration,
  suite partagée) ; la vue d'une base, qui n'a que des lignes allégées, ne refait que les tâches de ses cellules et
  garde les autres (`useAgenda.updateDatabase`), sauf celles d'une ligne retirée. La fiche refait celles de sa ligne
  à chaque enregistrement (`useAgenda.updateRow`).
- **Vue Tâches** : la tâche nomme sa base et sa ligne (`TaskSource`, libellé de la ligne lu par `useRowLabel`), et
  s'ouvre sur la case (`openAgendaItem` → `openRowAt` : la fiche de la ligne, en volet ou dans son onglet, sélectionne
  et met en valeur le nœud de cet identifiant ; une fiche déjà ouverte sur la ligne suit la cible et y va aussi).
  Cocher réécrit le contenu de la ligne seul (`rewriteRowContent`, `features/database/rowRewrite.ts`), sous le gel
  des éditeurs de la base (`editorFreeze.ts`) : une fiche ouverte sur cette ligne finit d'écrire, puis relit ; une
  saisie retenue pendant le gel dans une fiche de **cette ligne** repart après, et la coche est alors refaite
  par-dessus. Le gel connaît la ligne de chaque fiche (`trackEditor(…, { row })`, `holdSave(…, { row })`) : une
  fiche d'une autre ligne qui écrivait ne relit rien et ne fait rien refaire (`rewritten(row)`). Précisions de la
  relecture de la PR 511 :
  - **Une réécriture à la fois par base** : deux réécritures en même temps gèleraient la base chacune de son côté et
    la seconde effacerait la première ; elles passent en file, et attendent aussi une conversion d'images en cours.
  - **État calculé une fois** : ce que cocher change (`taskDonePatch` : `checked`, ou l'échéance suivante d'une
    tâche répétée) est calculé à la première lecture, puis posé tel quel (`setTaskAttrs`) à chaque reprise : une
    tâche répétée n'avance que d'une échéance.
  - **Trois reprises au plus** : si la fiche de la ligne a écrit par-dessus à chaque fois, la réécriture rejette
    avec `RowRewriteConflict` ; la vue Tâches relit ce qui est enregistré et le dit (« Réessayez »).
  - **Attente bornée** (relecture de la PR 517) : chaque étape (écriture en cours des fiches, lecture, écriture) a
    un délai (`rewriteTimeout`, 20 s). Au-delà, la base est dégelée, l'échec dit (`RowRewriteTimeout`) et la
    réécriture suivante part ; sans lui, une écriture qui ne finit jamais laissait les fiches de la base en lecture
    seule et les coches suivantes en attente pour toujours. Une écriture lente qui aboutit après le délai passe
    encore avant ce que les fiches avaient retenu (les écritures d'une page partent dans l'ordre).
  - **Date de la base** : une réécriture réussie la relève comme la fiche (`rowContentSaved`).
  - **Double clic** : un second clic part de l'état que la réécriture en file va poser, pas de celui que la liste
    montre encore (`toggleRowTask`) ; cocher puis décocher aussitôt finit décoché.
  - **Échecs dits** : la vue Tâches, l'accueil et le projet cochent par `toggleOrReport`, qui affiche l'erreur
    (ligne supprimée, tâche qui n'est plus dans la fiche, base d'une version plus récente) et relit les tâches.
  - **Ligne dupliquée** : son contenu copié porte des tâches de mêmes identifiants. Leurs clés disent leur ligne
    (`agendaItemKey` dans les listes ; `reminderKey` et `Task::reminder_key`, `<base>:<ligne>/<tâche>:…`) : chacune
    son rappel. Les clés des autres tâches n'ont pas changé.

  Le rappel d'une telle tâche ouvre la fiche (`ReminderEvent.sourceRow`).

**Tâches enrichies** (migration `tasks::MIGRATION_DETAILS`) : une case à cocher porte ses détails dans les attributs
du `taskItem` : `id`, `due` (`YYYY-MM-DD`), `time` (`HH:mm`), `reminder` (`none`, minutes avant l'échéance, ou
`at:YYYY-MM-DDTHH:mm` pour un moment choisi), `repeat` (`daily`, `weekdays`, `weekly`, `monthly`, `yearly`),
`priority` (`low`, `medium`, `high`) et `flagged`. Avec une échéance valide et un identifiant, elle devient une tâche
`propertyId: 'task'` (cas `taskDetails` de la suite partagée) ; la table `tasks` gagne `priority`, `flagged` et
`repeat`, et `due_reminders` lit aussi les rappels `at:` (index `tasks_reminder`). Dans l'éditeur,
`src/features/editor/richTask.tsx` étend `TaskItem` : une décoration montre la ligne de détails sous le texte (façon
Craft), la fenêtre `TaskDetailsHost` les modifie (raccourci `taskDetails`), et un `appendTransaction` fait avancer une
tâche répétée cochée (`rolledOver` de `taskDetails.ts`, logique pure testée) sauf pour les changements venus de Yjs.
Le panneau Tâches la coche par `setTaskDone`, avec la même règle. Ses **listes** (Toutes, Aujourd'hui, À venir, Avec
indicateur, Prioritaires, Répétées, Par page) viennent de `src/features/tasks/lists.ts` (`groupList`, `listCounts`,
logique pure testée) ; la liste choisie est retenue sur l'appareil (`localStorage`, clé `inkoi.tasks.list`).

Les **rappels des pages** sont calculés par le cœur (`due_reminders` : échus depuis moins d'un jour, tâche non faite,
pas encore envoyés, table `reminders_fired` reprise de l'ancienne liste `reminders.fired`) et notifiés par
`src-tauri/src/background.rs`, toutes les 30 secondes, même fenêtre fermée : la notification du système part du
cœur, puis l'évènement `inkoi://reminder` donne le toast. Le cœur n'a pas de traductions : l'interface lui envoie ses
textes (`reminders_configure`), gardés pour le lancement suivant. **Zone de notification** (réglage `system.tray`,
actif par défaut) : fermer la fenêtre la cache, l'icône la rouvre, son menu quitte Inkoi. Sans icône, la fenêtre
principale n'est cachée que si quelque chose montre encore qu'Inkoi tourne : sous macOS, où il reste dans le Dock
(`background::dock_shows_app`, un clic sur le Dock la rouvre par `RunEvent::Reopen`, ⌘Q quitte) ; ailleurs, la
fermeture quitte l'application (décidé le 1er décembre 2026). Sous macOS, une fenêtre en plein écran en sort avant
d'être cachée (`src-tauri/src/fullscreen.rs`), sinon son bureau resterait affiché, tout noir. **Lancement avec la
session** : `tauri-plugin-autostart`, fenêtre cachée (`--hidden`) ; `tauri-plugin-single-instance` montre la fenêtre
déjà ouverte au lieu d'en lancer une seconde. Réglages › Général › Arrière-plan. **Taille et position de la
fenêtre** (comme Gitsune) : `tauri-plugin-window-state` les enregistre à la fermeture (et en quittant) et les rétablit
à la création, agrandie ou plein écran compris, jamais la visibilité ; la fenêtre principale est créée cachée
(`tauri.conf.json`) et `background::start` la montre une fois replacée, sauf lancement caché ; la note rapide en est
exclue. **Quitter sans rien perdre** (`src-tauri/src/quit.rs`) : « Quitter » du menu de l'application (⌘Q sous
macOS : `app_menu.rs` remplace l'entrée prédéfinie de Tauri, qui terminait sans `ExitRequested`), du menu de l'icône
et l'installation d'une mise à jour sont retenus ; fermer la fenêtre principale quand ni l'icône ni le Dock ne la
gardent quitte l'application, retenu de même. Le cœur envoie `inkoi://before-quit` ; la page lance ce qui attend
(`app/beforeQuit.ts` : saisies, enregistrements retardés des pages, documents, livres, diagrammes, thème et onglets,
taille d'un widget de l'accueil, dernier morceau d'une note vocale), attend leurs écritures, la fin d'un gel
(« Alléger les pages ») et les écritures locales encore en vol (`lib/backend/writesInFlight.ts`), puis répond par
`app_quit_ready`. Sans réponse au bout de 3 secondes, la sortie reprend quand même. Hors de portée : « Quitter » depuis
le Dock et la fermeture de la session sous macOS, un arrêt forcé. Le moteur de démonstration n'a pas
de cœur : `store/agenda.ts` y calcule encore les rappels des pages.

Les évènements **Google Agenda** (#199) rejoignent ce mécanisme sans le réécrire : `store/googleCalendarWatch.ts` garde
les évènements d'hier à dans 4 semaines (portée des rappels de Google), lus dans le cache du connecteur, donc
disponibles hors ligne ; la même boucle déclenche leurs rappels (`dueGoogleReminders`,
`features/googleCalendar/agenda.ts`). La clé d'un rappel (`google:<évènement>:<début>:<minutes>`) ne dépend que de
l'évènement, de son heure et du délai : une synchronisation qui relit l'évènement ne le fait pas ressonner, un
évènement déplacé sonne à sa nouvelle heure. Elle rejoint `reminders.fired` (500 dernières clés), avec celles des tickets
Jira (dans la démo, aussi celles des pages). Un rappel ne sonne pas pour un évènement terminé ni plus d'un jour après son heure ; un réglage les coupe. Le
panneau « Tâches et rappels » montre les évènements du jour (pas encore terminés) et des 7 prochains jours, et la vue
calendrier des bases les superpose (bascule « Afficher Google Agenda », propre à la vue : `View.googleCalendar`),
en lecture seule, ouverts dans Google Agenda. Ces rappels (et ceux des tickets Jira) restent dans l'interface, qui
détient leurs données : ils sonnent tant que la fenêtre existe, cachée comprise.

## Export

`features/export/` convertit chaque type de page : Markdown, HTML autonome (aussi utilisé pour l'impression), Word
(`docx`), PDF (`pdfmake`, chargé à la demande), CSV (séparateur `;` + BOM pour Excel en français), SVG pour les
carnets. L'enregistrement passe par la boîte de dialogue native ou par un téléchargement dans le navigateur.
Dans l'application, l'interface ne fournit jamais de chemin. `files_choose_save_path` ouvre le dialogue côté Rust et
renvoie un jeton à usage unique. `files_write` reçoit ensuite le fichier en binaire brut avec ce jeton (en-tête
`x-token`) et n'écrit qu'à l'emplacement choisi (`src-tauri/src/save_targets.rs`).
Images du PDF (`export/pdfImages.ts`) : pdfkit décompresse les pixels d'un PNG transparent ou entrelacé dans un
Worker `blob:`, que la CSP refuse sans erreur (l'export restait bloqué). Avant pdfmake, chaque image intégrée est donc
ramenée à la résolution d'impression (200 ppp), aplatie sur le papier et réécrite en PNG RVB (JPEG pour une photo
JPEG) ; `isPdfSafeImage` fait d'une image encore à risque un lien. Ne pas ouvrir `worker-src` à `blob:` pour cela.
Avant l'export, `simplify()` (`prosemirror.ts`) ramène les blocs riches à des blocs simples que tous les formats
savent écrire : encadré → citation avec emoji, dépliant → titre ou paragraphe gras + contenu, colonnes mises à plat,
tableau → `TableData` (même rendu que les bases), lien de page → « 📄 Titre », pièce jointe → « 📎 nom (taille) ».
Les images `data:` PNG/JPEG sont incorporées dans Word et PDF.

Images des documents (`export/images.ts`, ADR 0020 §3) : un seul lecteur pour tous les formats, que l'image soit une
`data:`, une adresse `https:` ou une pièce jointe. Il applique les règles de l'éditeur (`imageSource.ts`, jamais
recopiées) : pièce jointe d'abord, `src` en secours, identifiant invalide jamais lu.

- **Avant le format**, `withAttachmentImages(contenu)` lit les pièces jointes citées et les met dans le contenu en
  `data:` : après lui, une image en pièce jointe est une image incorporée, et tout ce qui suit la traite comme telle
  (préparation du PDF, intégration dans Word, filtre du HTML). Chaque pièce jointe est lue une fois, quatre de front
  au plus, par son adresse (`resolveAttachmentUrl` puis `fetch` : `asset:` dans l'application, `blob:` en démo ;
  aucune commande de plus) et encodée par le navigateur (`FileReader`), hors du fil de l'interface. Seul un fichier
  de type image est repris (type servi, sinon extension de l'identifiant, `imageTypeOfId`).
- **Dans le format**, `imageParts(nœud)` dit quoi écrire : l'adresse, la légende, la largeur et les proportions ; ou,
  pour une pièce jointe restée telle quelle (absente du disque, illisible, pas une image), `src: null` : le format
  écrit alors le texte de remplacement (`imageLabel`, « 🖼 texte ») et la légende, et l'export continue. Un export
  appelé sans la lecture préalable rend ce même texte : jamais un chemin.
- Markdown et HTML restent des fichiers seuls : l'image y est incorporée telle qu'elle est enregistrée. Word n'intègre
  que le PNG et le JPEG : `redraw` redessine les autres images (WebP, GIF, SVG) en PNG sur un canevas. Le PDF passe
  ensuite par `preparePdfImages`, comme pour une `data:`.
- Appelants : `exportPage` (après les blocs cités d'autres pages et la mise en document d'une base), l'impression et
  l'aperçu d'une version (`withPageImages`, qui lit aussi le contenu des fiches d'une base), le lecteur de livre, et
  la page jointe à une discussion avec l'IA (même Markdown qu'avant : une image y part en `data:` dans le début de
  page envoyé, `PAGE_CHARS`). `export/notebookImages.ts` partage la conversion (`rasterDataUrl`).

- **Recherche plein texte** (`crates/inkoi-core/src/search.rs`, #5, migration n° 10) : `search_text (page_id, block, text)`,
  une ligne par titre (bloc `''`, tenue par des déclencheurs sur `pages`), par bloc de premier niveau d'un document
  (`bN`) et par ligne de base (`r:<id>`) ; l'index FTS5 `search` (`unicode61 remove_diacritics 2` : sans accents ni
  casse) en est le reflet, à contenu externe, tenu par des déclencheurs. Une écriture ne réécrit que les blocs
  changés ; pour une base aux propriétés inchangées, seules les lignes que `store_rows` a réécrites sont réindexées.
  `search(query, limit)` : chaque mot entre guillemets (aucun opérateur interprété), le dernier en préfixe, classement
  bm25, un résultat par page avec son extrait (passages entre `\u0001` et `\u0002`, rendus en `<mark>` sans HTML).
  Commande `pages_search` ; la palette ajoute une section « Dans le contenu » (requête après 150 ms de pause), et
  ouvrir un résultat mène au bloc (sélection + décoration `search-flash`, `searchFlash.ts`) ou à la fiche de la ligne.
  Extraction miroir en TypeScript (`src/lib/searchText.ts`, démo), suite partagée `search_cases.json`. Projets : description et jalons (C2.1). Pas encore
  indexés : carnets (en attente de l'OCR), tableurs, diagrammes, portfolios (titre seulement).
- **Règle du repli** (#520, `crates/inkoi-core/src/fold.rs` et `src/lib/fold.ts`) : ce qui est tapé dans une
  recherche et le texte où l'on cherche passent par la même règle, écrite une fois dans le cœur (`fold`) et une
  fois dans l'interface (`foldText`), tenues égales par la suite partagée `fold_cases.json` (table, séparateurs,
  replis, ce qui est trouvé, où tombe le surlignage), que lisent aussi les tests de chaque endroit qui cherche.
  - **La règle**, dans l'ordre : décomposition (NFD) ; signes combinants retirés après une lettre latine seulement
    (dévanagari, arabe vocalisé, grec gardent les leurs) ; recomposition (NFC) ; minuscules ; **table des lettres**
    qui ne se décomposent pas (« œ » → « oe », « æ » → « ae », « ß » → « ss », « đ » → « d », « ł » → « l »,
    « ø » → « o », « ð » → « d », « þ » → « th », « ħ » → « h », « ŧ » → « t », « ı » → « i », « ĳ » → « ij »,
    « ſ » → « s », digrammes « ǆ ǉ ǌ ǳ », ligatures « ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ », formes pleine chasse, sigma final ; 115
    entrées avec les majuscules et les lettres accentuées dont l'index ne retire pas les signes, « ǿ », « ǽ »,
    « ǣ », « ǡ », « Ǯ ») ;
    chaque suite de **séparateurs** (espaces de toute sorte, apostrophes droites et courbes, guillemets, traits
    d'union et tirets) devient une espace. « aujourd hui » trouve « aujourd’hui », « porte monnaie » trouve
    « porte-monnaie », et l'inverse.
  - **Index plein texte** (migration n° 29, `search::MIGRATION_FOLD`) : `search_text` et `row_titles` gardent le
    texte d'origine ; leurs déclencheurs indexent ce texte passé par la table des lettres, par une expression SQL
    pure (`fold_sql!`, des `replace` engendrés depuis la table de `fold.rs`, la seule copie). `unicode61` fait le
    reste (casse, accents, coupe aux séparateurs). Aucune fonction propre à Inkoi dans un déclencheur : une
    version antérieure de l'application ou un outil SQLite écrivent encore dans la base, et l'index reste juste.
    La table remplace des lettres par des lettres : le rang de chaque mot est celui du texte d'origine, et
    l'extrait (`snippet`) surligne le bon mot (« coeur » marque « Cœur »). Les requêtes (`fts_query`,
    `row_fts_query`) passent chaque mot par la même table (`index_fold`) ; `title_has_words` par `fold`.
    - L'expression rend le texte d'`index_fold` pour **tout** texte, caractère NUL compris (`GLOB` s'arrête au
      NUL : un texte qui en porte un passe par la table entière). Sans cela, le `delete` d'un déclencheur
      retirerait d'autres mots que ceux indexés et laisserait un mot fantôme.
    - L'index garde chaque lettre latine comme `fold` la replie (essai
      `the_index_keeps_latin_letters_as_fold_does`, tous les points de code des plages latines). Écart admis,
      décrit dans l'essai par sa nature : les majuscules des blocs latins récents (étendu D depuis U+A796,
      étendu E) que `unicode61` ne met pas en minuscules, trouvées dans la recherche globale dans leur seule
      casse. Leur nombre suit la version d'Unicode de Rust (37 avec Rust 1.97, 41 avec Rust 1.100), l'essai n'en
      dépend pas. Hors des plages latines, « µ », que l'index range avec le mu grec.
    - **L'index n'est plus le reflet exact de son contenu. Ne jamais le reconstruire par `'rebuild'`** : FTS5
      relirait `search_text` sans les déclencheurs et referait, sans erreur, un index non replié. Pour le refaire,
      réécrire `search_text` (`reindex_search`). De même, `'integrity-check'` comparé au contenu (`rank` à 1)
      échoue dès qu'un texte porte une lettre de la table, sans que l'index soit abîmé ; sans `rank`, il ne
      vérifie que l'index et reste juste (essai `the_index_is_not_the_mirror_of_its_content`).
  - **Migration** : dans sa transaction, après la sauvegarde automatique, elle remplace les six déclencheurs puis
    réindexe les seules lignes que la table change (fonctions `inkoi_has_fold_letter` et `inkoi_index_fold`,
    enregistrées pour la migration seulement : une passe par texte, au lieu d'un `replace` par lettre). Une base
    sans ces lettres n'écrit rien. Changer la table des lettres demande une nouvelle migration du même modèle.
    Tests : base de schéma 28, base v0.1 réelle (`tests/fixtures/v0.1.db`), connexion sans les fonctions.
  - **Coût des déclencheurs** : préparer une requête qui les entraîne (écriture dans `search_text` ou
    `row_titles`, titre d'une page) compile l'expression, 0,1 à 0,3 ms. Ces requêtes passent par `prepare_cached`
    (essai `writes_that_index_are_prepared_once`), et la connexion d'écriture garde 128 requêtes prêtes au lieu
    de 16 (`STATEMENT_CACHE`, `store.rs`). Mesures : `docs/PERFORMANCE.md`.
  - **Filtres des bases** (`database.rs`, `features/database/ops.ts`) : « contient », « est » et leurs contraires
    comparent deux replis. Une valeur faite de séparateurs seuls (« - », une apostrophe, une espace) se compare
    telle qu'elle est tapée (`is_only_separators`, `isOnlySeparators`) : repliée, elle vaudrait une espace, que
    porte tout texte de deux mots. Le **tri** et les **groupes** gardent leur clé d'avant (`normalize`,
    `sortText`) : l'ordre affiché d'une base ne dépend pas de la table (tests des deux côtés).
  - **Interface** : arbre, déplacement, palette, « [[ », « / », « @ », relations, options, bibliothèque de modèles,
    pièces jointes, icônes, emojis, caractères spéciaux, aide et moteur de démonstration cherchent par
    `foldText` / `foldQuery`. Le repli ne garde pas les longueurs : `foldMap` et `findFolded` rendent les bornes
    dans le texte d'origine (recherche dans la page, extrait du moteur de démonstration) ; le chemin court de
    `foldMap` ne sert que pour un texte fait de caractères dont le repli reste à sa place (plages listées, chaque
    point de code essayé). **Recherche dans la page** : une occurrence commence et finit à la frontière d'un
    caractère du texte (« coe » trouve « Cœ », « co » et « e » ne trouvent pas « œ », « s » ne trouve pas
    « ß »), pour que « remplacer » n'écrase jamais la moitié d'une lettre double ; une saisie faite de
    séparateurs seuls se cherche telle quelle, espaces de bord comprises (« — » ne trouve que les tirets
    cadratins), pour que « tout remplacer » ne touche pas aux espaces.
  - **Hors de la règle** : « dj » ne trouve pas « đ », « d » suffit (décidé le 5 décembre 2026) ; l'apostrophe
    modificative (U+02BC) et le trait d'union conditionnel (U+00AD) ne sont pas des séparateurs ; les noms de
    fichiers, les identifiants de formules et l'analyse des dates gardent leur propre normalisation, qui ne
    cherche rien, comme la clé d'un ingrédient des recettes (`features/recipes/cooking.ts`), enregistrée avec
    les rayons choisis (`notylus.recipes.aisles`) : une clé enregistrée ne change pas avec la règle ;
    `src/bestiaire/listbox.ts` garde celle du kit (ADR 0001).
- **Pool de connexions** (`crates/inkoi-core/src/pool.rs`, #95) : `Database` ouvre un écrivain (qui migre la base) et
  quatre lecteurs en lecture seule (`SqliteStore::open_reader`, `query_only`). En WAL, une lecture n'attend pas une
  écriture : ouvrir une page pendant qu'une synchronisation applique ses pages prend 0,2 à 3 ms au lieu de ~70 ms
  (`docs/PERFORMANCE.md`). Un lecteur ne peut pas mettre un contenu illisible en quarantaine : `Database::read` refait
  alors la lecture sur l'écrivain. L'export d'archive se fait sur un lecteur, dans une transaction de lecture
  (`archive::export_to_file`) : cohérent, sans bloquer les enregistrements. La synchronisation garde l'écrivain
  (`Database::writer`), comme avant.
- **Relations indexées** (`crates/inkoi-core/src/links.rs`, #96, migration n° 7) : table `links (source, target, kind)`
  et index `links_target`. Chaque écriture d'un document (`update_page` avec contenu, `import_page` : synchronisation,
  archive, imports ; restauration de la corbeille) remplace ses liens dans la **même transaction**, en ne réécrivant
  que ce qui a changé (une saisie de texte ne touche pas la table). Liens = mentions `pageMention` et blocs `pageLink`
  (`links::extract`, miroir TypeScript `src/lib/pageLinks.ts` pour la démo). La source supprimée emporte ses liens
  (`ON DELETE CASCADE`) ; ceux qui visent une page à la corbeille restent, pour revenir avec elle. La migration
  rattrape les documents existants en SQL (`json_tree`), avec la même règle (test `backfill_matches_extract`).
  Commande `links_backlinks` → `backend.backlinks(pageId)` : une requête au lieu de relire tous les documents.
  Un **tableau blanc** cite les pages du texte riche de ses objets (`whiteboardLink`, #703). Une écriture par objets ou
  une fusion reçue ne relit pas le tableau (`index_board_links`) : les pages ajoutées entrent, et une page que les
  objets écrits ne citent plus n'en sort que si aucune région ne la nomme encore (`instr`, puis lecture de celles qui
  répondent). Une page légère, qui n'a pas ces objets, n'y touche pas. Les tableaux rangés par une version d'avant sont
  rattrapés une fois (`boardLinks`, migration n° 33, qui ne pose qu'un drapeau) : seuls ceux dont une région nomme une
  page sont relus.
- **Liens à la précision de la ligne** (`links.rs`, ADR 0021 §5, lot R1.3, migration n° 23) : une mention ou un
  bloc « page » peut viser une ligne (`attrs.rowId`), et un lien écrit dans le contenu d'une ligne garde cette ligne
  pour source. Ajout seulement : `links` ne change ni de forme ni de sens (« la page `source` cite la page
  `target` » ; une base y cite toujours ce que citent ses lignes), et une table de plus,
  `row_links (source, source_row, target, target_row, kind)` avec l'index `row_links_target (target, target_row)`,
  porte la précision de tout lien dont la source ou la cible est une ligne (`''` : la page elle-même). Les deux
  sont remplies par la même extraction (`extract_rows`), dans la transaction de l'écriture. Une mention qui vise
  une ligne n'entre pas dans `links` : elle cite la ligne, pas sa base.
  - `backlinks_of(target, target_row)` → commande `links_sources` : ce qui cite une page ou une ligne. Pour une
    page, une base qui ne la cite que par ses lignes est remplacée par ces lignes ; elle reste en son nom si elle
    la cite aussi par une relation, ou si la ligne n'a pas d'identifiant.
  - `set_row_content` n'indexe que les liens de la ligne écrite (`index_row_links`) : ceux des autres sont déjà
    dans `row_links`, leur contenu n'est plus relu. Les relations de la base restent en place (avant le lot,
    écrire le contenu d'une ligne les effaçait de `links` jusqu'au prochain enregistrement de la base). Une base
    aux lignes inhabituelles (une autre ligne au même identifiant, une ligne sans identifiant qui a un contenu :
    leurs liens ne sont pas dans `row_links`) est relue en entière, comme avant le lot ; l'index des identifiants
    le dit (ci-dessous).
  - Bases existantes : `row_links` est remplie au premier lancement (`reindex_row_links_if_needed`, drapeau
    `core.rowLinks` posé par la migration), pour les seules bases qui ont dans `links` un lien venu d'une ligne :
    lu dans l'index, sans parcourir les pages. Test sur une base réelle d'avant le lot
    (`tests/fixtures/avant-r1.3.db`, `tests/migrations.rs`).
  - Migration n° 25 (relecture de la PR 508) : une réparation unique (`repair_row_links_if_needed`, drapeau
    `core.rowLinksRepair`), aussi pour une base déjà passée par la n° 23. Les documents qui citent une ligne,
    écrits ou reçus avant la mise à jour, étaient indexés comme citant la base : trouvés par le texte de leur
    contenu (`"rowId":"`, un passage sur les documents, cette fois seulement), ils sont relus. Les relations
    effacées par l'ancien `set_row_content` sont remises d'après les propriétés de chaque base qui en a une, sans
    lire ses lignes. Aucun contenu n'est réécrit.
  - **Index des identifiants des lignes** (migration n° 24, `db_rows_id` sur `(page_id, identifiant)`) : une ligne
    se trouve sans parcourir sa base, pour lire ou écrire le contenu de sa fiche, lire son libellé, et savoir si la
    base a une autre ligne au même identifiant ou une ligne sans identifiant. L'identifiant indexé est le texte de
    `id`, sinon `NULL` (un nombre, un JSON illisible : jamais d'erreur à l'écriture) : `row_id_sql!` dans
    `db_rows.rs`. Les requêtes l'écrivent à l'identique avec `INDEXED BY db_rows_id` : sans statistiques, SQLite
    préfère la clé primaire d'une table `WITHOUT ROWID`. Test `row_lookups_use_the_id_index`.
  - `row_labels` (commande `rows_labels`) : titre et icône de lignes citées, en un appel ; chacune par l'index des
    identifiants, ou, au-delà de 250 lignes d'une même base, en un passage sur ses lignes dont seul l'identifiant
    est analysé. `search_rows` (commande `rows_search`) : les lignes dont le titre porte chaque mot
    (`title_has_words`), cherchées dans un **index des seuls titres** (migration n° 27 : `row_titles` et son index
    plein texte `row_title_search`, entretenus par `index_search` et `index_search_rows`, comme le texte cherché ;
    les bases existantes au premier lancement). Le coût suit le nombre de titres qui portent les mots, pas celui
    des lignes qui les portent ailleurs (une option partagée par 20 000 lignes). L'index donne les candidats,
    tels qu'écrits dans la saisie (`row_fts_query`), et la règle du titre décide ; les `limit × 8` mieux classés
    sont lus d'abord, les autres seulement s'il en manque : rien n'est manqué. Suite partagée avec le moteur de
    démonstration : `row_search_cases.json`. Les mots suivent la règle du repli (#520, ci-dessus). Lignes au même identifiant (inhabituelles) : la première partout,
    comme `row_labels` qui la nomme ; une autre qui change ou part ne touche pas son titre (chemin complet comme
    chemin par différence).
  - **Index dérivés à l'ouverture** : les rattrapages d'après migration (liens par ligne, réparation, tâches,
    texte cherché, titres des lignes) tournent chacun dans sa transaction ; un échec n'empêche pas d'ouvrir la
    base, le drapeau reste et l'essai reprend au lancement suivant. L'échec est tracé (sortie d'erreur), et
    `pending_catch_ups` liste les rattrapages encore à faire : la carte « Place sur le disque » de Réglages ›
    Données les nomme (`StorageUsage.pendingIndexes`).
  - Miroir du moteur de démonstration : `src/lib/pageLinks.ts` (`extractLinks`, `linkSources`, `citingPages`),
    vérifié par la suite de cas partagée `crates/inkoi-core/tests/fixtures/links_cases.json`.
- **Place sur le disque et compactage** (lot M2.1, `crates/inkoi-core/src/storage.rs`, `src-tauri/src/storage.rs`,
  carte « Place sur le disque » de Réglages › Données, `features/settings/StorageSettings.tsx`) :
  - `Database::storage_usage` : taille du fichier de la base et de son journal d'écriture (`-wal`), somme des
    versions (`versions_size`) et parcours du dossier des pièces jointes. Aucune page n'est lue. Tailles affichées
    en Mo et Go décimaux (`formatDiskSize`), comme la carte des versions.
  - `Database::compact`, sur demande seulement, l'écrivain tenu de bout en bout : contrôle d'intégrité (une base
    abîmée n'est pas touchée, `databaseDamaged`) ; place libre vérifiée, deux fois les données de la base
    (`diskSpace`) ; journal vidé ; `VACUUM INTO` dans une copie voisine (`notylus.db-compact`) ; contrôle
    d'intégrité de la copie ; base verrouillée en écriture (premier pas de l'API de sauvegarde de SQLite, qui ne
    copie rien), puis seulement contrôle de `PRAGMA data_version` par une connexion témoin ouverte avant la
    reconstruction ; recopie de la copie dans la base, en **une transaction**, à travers l'écrivain ; copie
    retirée ; point de contrôle `TRUNCATE`, qui recopie le journal dans le fichier, le ramène à sa nouvelle taille
    et vide le journal ; contrôle rapide. Jusqu'à la recopie, rien n'est écrit dans la base : un refus, une erreur,
    un disque plein (`diskSpace`) ou un contrôle en échec la laissent telle quelle (`databaseDamaged` le dit).
  - Après la recopie, la base est remplacée : un point de contrôle en échec ne fait pas échouer le compactage
    (`pending`, dit sans en supposer la cause) ; une anomalie relevée par le contrôle rapide est une erreur à
    part, `compactedDamaged` (« la base a été compactée, mais son contrôle a ensuite relevé une anomalie »), qui ne
    dit pas « rien n'a été modifié » ; une erreur qui empêche ce contrôle (interruption, entrée-sortie) ne dit rien
    de la base : le compte rendu la nomme (`unchecked`), et le compactage suivant contrôle la base d'abord. Un
    disque plein est dit avec la place libre lue tant que la copie est encore là.
  - Place libre : celle que donne le système (`fs4`, `statvfs`). Sous APFS, elle ne compte pas la place
    « purgeable » que le Finder ajoute (mesuré sur le poste de l'auteur : 1 731,7 Go contre 1 763,0 Go) : un refus
    est possible quand le Finder montre juste assez de place.
  - Pourquoi pas un `VACUUM` en place : il est atomique, mais son résultat ne se contrôle qu'une fois validé. Pourquoi
    pas un échange de fichiers : il faudrait fermer toutes les connexions, lecteurs du pool et `inkoi --mcp` compris.
  - **Pas de sauvegarde avant** : rien n'est transformé (SQLite recopie les enregistrements tels quels), la base
    n'est remplacée que par une copie contrôlée, en une transaction ; une sauvegarde de plus ajouterait encore la
    taille de la base au moment où la place manque, sans rien garantir de plus. Les sauvegardes de `backups/`
    restent celles d'avant une migration.
  - **Arrêt brutal** : avant la recopie, la base n'a pas changé ; la recopie est une transaction ; le point de
    contrôle se rejoue à l'ouverture ; une copie laissée par un arrêt est retirée à l'ouverture suivante
    (`Database::open`). Essai : `crates/inkoi-core/tests/compact_kill.rs` tue pour de bon un processus qui compacte,
    à des moments répartis sur toute la durée, puis rouvre, contrôle et relit tout.
  - **Pendant le compactage** : les lecteurs du pool lisent (chacun garde l'état qu'il a commencé à lire), les
    enregistrements attendent l'écrivain, l'interface affiche « Compactage en cours ». Une lecture longue (un
    export) qui retient l'ancien état empêche le point de contrôle de rendre la place : le compte rendu le dit
    (`pending`), la base est compactée et la place sera rendue au passage suivant.
  - **Refus** (`databaseBusy`) : pendant une synchronisation (le verrou des passages de `SyncHandle`, gardé jusqu'à
    la fin, fait aussi attendre un passage qui voudrait commencer) ; quand l'écrivain reste tenu plus de 2 s (import
    d'une archive, écriture d'un import, page que l'on allège) ; quand un autre processus a écrit pendant la
    reconstruction (`PRAGMA data_version`, vu une fois la base verrouillée : aucune écriture ne peut passer entre
    le contrôle et la recopie). Aujourd'hui aucun autre processus n'écrit dans la base (`inkoi --mcp` l'ouvre en
    lecture seule, une seule instance) : ce contrôle protège d'un changement futur. « Alléger les pages » rend
    l'écrivain entre deux pages : c'est la carte qui attend la fin du passage.
  - **Interface** : l'état du compactage est dans un store (`features/settings/compaction.ts`, comme `useLighten`) ;
    fermer les Réglages ne le perd pas, et la carte rouverte le montre en cours, puis son compte rendu. Le compte
    rendu, erreurs comprises, est dans une zone vivante (`role="status"`) toujours rendue : un lecteur d'écran
    l'annonce, alors que le focus reste sur le bouton. Une erreur est gardée telle quelle et décrite à
    l'affichage, dans la langue du moment. `compactedDamaged`, le seul échec qui demande d'agir, atteint
    l'utilisateur où qu'il soit : un message qui ne s'efface pas seul (avec « Ouvrir Données »), et dans la carte
    il reste, même après un allègement. Les tailles sont relues après chaque passage, réussi ou non ;
    illisibles, la carte reste, avec son action. La lecture d'un export Notion ou Craft, avant son écriture, ne tient pas la base :
    le compactage peut se faire pendant ce temps, l'écriture de l'import attend sa fin.
- **Pièces jointes et leurs citations** (lot M2.2, `crates/inkoi-core/src/citations.rs`, commande
  `storage_attachments`, vue `features/attachments/`, carte « Pièces jointes » de Réglages › Données) :
  - **Calculé à la demande**, quand la vue s'ouvre, sur un lecteur du pool (les enregistrements n'attendent pas),
    hors du fil de l'interface. Aucun index tenu à l'écriture : rien n'est lu à l'ouverture d'une page ni au
    lancement, et aucun chemin d'écriture (éditeur, import, synchronisation, version restaurée, corbeille) ne peut
    oublier de le tenir à jour. Une entrée scellée du journal n'étant jamais indexée (ADR 0012), un index ne
    pourrait pas tenir ses citations. Mesures et raisons du choix : `docs/PERFORMANCE.md` (lot M2.2).
  - **Fichiers listés** : ceux dont le nom a la forme qu'écrivent Inkoi et ses importeurs, un UUID et une extension
    facultative de 1 à 8 lettres ou chiffres (`is_saved_attachment_name`). Les autres (`Thumbs.db`, `desktop.ini`,
    une copie partielle, un fichier nommé `png`) ne sont pas des pièces jointes : comptés (`foreign`), jamais listés.
  - **Repérage** : les identifiants des fichiers sont cherchés tels quels (Aho-Corasick, un passage pour tous) dans
    tout ce qui peut en citer : contenu, icône, couverture et métadonnées des pages ; lignes des bases (données et
    contenu riche) ; pages des carnets ; réglages (bibliothèque des décors) ; icônes des espaces ; versions (morceaux
    décompressés, une fois chacun, et en-têtes : icône, couverture) ; corbeille (la branche entière) ; contenus en
    quarantaine ; **tous** les états Yjs (`doc_states`, `doc_pending`). La forme du nœud n'importe pas : image, bloc
    fichier (PDF, vidéo, son), transcription, cellule « Fichiers et médias », icône et couverture d'une ligne, décor,
    image et fond PDF d'un carnet, portfolio, couverture d'un livre. Un identifiant écrit dans un texte compte aussi :
    une pièce jointe de trop peut être gardée, aucune ne peut être oubliée. Toutes les sources sont lues dans une même
    transaction de lecture.
  - **États Yjs sans page** : celui d'une page présente cite pour elle (son JSON peut être en retard sur lui). Celui
    d'une page à la corbeille cite pour sa branche : une modification reçue d'un autre appareil pendant qu'elle y est
    va dans l'état, pas dans le JSON de la corbeille, et la page la retrouve à son retour (elle revient au niveau de
    ses états, voir « Corbeille »). Celui d'une page ni
    présente ni à la corbeille est « détaché » (`detached`) : journal reçu avant sa page (`apply_remote_doc`), ou
    reste d'une page supprimée. Tous deux gardent le fichier.
  - **Brouillon de la note rapide** : il vit dans le stockage local de sa fenêtre, et ses enregistrements sont écrits
    dans le dossier avant que la note le soit. L'interface dit leurs identifiants au cœur dans le réglage
    `quickNote.draftFiles` (à chaque changement de la liste, et avant chaque calcul) : ils sont cités (`draft`).
    Ce réglage n'est jamais repris d'une archive.
  - **Statut**, décidé par le cœur : citée (page, ligne, réglage, espace, brouillon) ; gardée (seulement une version,
    la corbeille, la quarantaine ou un état Yjs détaché : pas orpheline) ; inconnue (rien de ce qui a pu être lu ne la
    cite, alors qu'une source ne l'a pas été) ; récente (rien d'enregistré ne la cite, mais le fichier a moins de
    `ORPHAN_AFTER_DAYS` jours, 7, ou pas de date) ; orpheline (rien d'enregistré ne la cite, tout a été lu, et le
    fichier est plus ancien que le délai). Une même page qui cite deux fois un fichier compte une citation.
  - **Sources non lues** : une entrée scellée du journal (page, version, branche à la corbeille, une fois par
    branche) n'est lue que si sa clé est ouverte dans le processus, en mémoire, sans rien écrire ; verrouillée, elle
    n'est ni lue ni citée (`unread`). Une source abîmée (morceau de version illisible, entrée indéchiffrable, version
    qui ne se relit pas) ne fait pas échouer le calcul : elle est nommée (`unreadable` : lieu, page, titre, erreur) et
    comptée comme non lue. Dans les deux cas, ce que rien d'autre ne cite est « inconnu ». La vue ne montre alors ni le
    nom (il viendrait de l'entrée) ni l'aperçu (ce pourrait être sa photo) d'une pièce jointe inconnue, ni dans la liste
    ni dans le détail, et elle relit tout quand le journal se verrouille ou s'ouvre.
  - **Ce que le calcul ne lit pas**, et qu'un nettoyage (lot M2.3) doit prendre en compte avant de supprimer quoi
    que ce soit. C'est la raison du délai avant « orpheline », et le texte de la vue dit « rien d'enregistré ne la
    cite », pas « rien ne la cite » :
    - une modification pas encore enregistrée (éditeur, fiche, carnet en cours de saisie) ;
    - l'historique d'annulation d'un éditeur, après la suppression d'un bloc image, d'un fichier ou d'une ligne ;
    - le presse-papiers (un bloc copié ou coupé, collé plus tard) ;
    - les autres appareils du coffre, et ce que le coffre n'a pas encore livré ici (une page qui citera le fichier) ;
    - les sauvegardes de `backups/` (d'avant une migration, d'avant le rangement des lignes, d'avant la reprise d'un
      coffre), qui citent les fichiers de leur époque ;
    - les archives exportées (« toutes mes données »), qui emportent leurs fichiers ;
    - les enregistrements en cours, rangés à part jusqu'à leur fin (`recordings`), puis cités par la note ou le
      brouillon ;
    - le journal verrouillé et les sources abîmées, eux, sont dits (« inconnue »).
  - **Questions laissées à M2.3**, tranchées par l'amendement de l'ADR 0020 :
    - **le délai part de la date du fichier** : le nettoyage ne s'en sert plus. Il compte son délai à partir de la
      mise de côté, une action datée et confirmée ; le délai de 7 jours reste contre un fichier tout juste ajouté ;
    - **un état Yjs détaché garde ses fichiers** : ils restent « gardés », jamais retirés. Sa page peut revenir d'un
      autre appareil ; retirer ces états demande une décision sur la synchronisation des documents, hors du lot.
  - **Tables** : chacune est rangée dans `SCANNED` (avec ses colonnes) ou `IGNORED` (avec la raison) ; un essai
    compare ces listes au schéma, et une migration qui ajoute une table ou une colonne le fait échouer tant qu'on n'a
    pas dit si elle peut citer une pièce jointe. Un essai par sorte de citation, et des mutations (chaque source
    retirée tour à tour) le vérifient.
  - **Vue** : liste virtualisée (une ligne de 56 px : aperçu chargé à l'affichage, nom, type, poids, date, statut),
    tri (date, nom, poids, type, citations), recherche (nom, identifiant, titres de ce qui cite), filtres en pastilles
    (toutes, orphelines, gardées ; récentes et inconnues quand il y en a). La ligne active reste dessinée hors de la
    vue (le focus ne se perd pas en défilant, Tab la trouve toujours) ; pendant une relecture, le focus reste dans la
    fenêtre. Le détail dit ce qui cite et ce qui garde, et ouvre la page, la ligne (fiche en pleine page) ou la page
    d'une version ; une branche à la corbeille, un état détaché ou un réglage ne s'ouvrent pas.
  - Moteur de démonstration : `src/lib/backend/demoAttachments.ts`, mêmes règles sur les données simulées. Ses
    illustrations sont datées d'un mois avant son lancement : la démo montre une pièce citée, une citée seulement par
    une version, une orpheline et une mise de côté ; un fichier ajouté pendant l'essai est « récent ».
- **Nettoyage des pièces jointes orphelines** (lot M2.3, amendement de l'ADR 0020,
  `crates/inkoi-core/src/citations/cleanup.rs`, `crates/inkoi-sync/src/removals.rs`) :
  - **Ce qui peut partir** : une orpheline au sens ci-dessus, et elle seule. Citée, gardée (version, corbeille,
    quarantaine, état détaché), récente ou inconnue (journal verrouillé, source abîmée) : jamais. Un nom qui n'est
    pas `uuid.ext` (`couverture-<page>.jpg`, fichier déposé à la main) n'est jamais touché.
  - **Mise de côté** (`storage_attachments_set_aside`) : la vue envoie les orphelines choisies ; le cœur refait
    l'inventaire sur l'écrivain, qui ne laisse passer aucune écriture entre le calcul et la note, et refuse ce qui ne
    l'est plus (`refused`). Le fichier ne bouge pas : il reste lisible, se synchronise, et une page qui le cite de
    nouveau l'affiche. Table `attachments_aside` (date, retrait reçu ou non). « Remettre »
    (`storage_attachments_restore`) efface la note.
  - **Retrait** (`attachments_purge_due`), au bout de `ASIDE_DAYS` jours (30) : l'inventaire est refait ; de nouveau
    citée ou gardée, elle quitte la liste ; encore orpheline, son fichier est effacé et le retrait noté
    (`attachments_removed`) ; inconnue ou récente, elle attend. Un fichier absent du disque est jugé d'après ce qui
    cite son identifiant (`attachment_holds`) : cité, il quitte la liste sans être noté retiré. La date d'un fichier
    est relue juste avant de l'effacer : `copy_attachment` redonne la date du jour à un fichier qu'un import réutilise
    (écrit avant la page qui le cite). Il passe dans l'entretien de fond des versions
    (`src-tauri/src/versions.rs` : 30 s après le lancement, puis toutes les 6 heures) et à l'ouverture du journal. Sans
    échéance passée, rien n'est calculé : aucun parcours au lancement.
  - **Synchronisation** (`docs/SYNC-FORMAT.md` § 6) : la liste des retraits de l'appareil est publiée dans
    `devices/<appareil>/attachments-removed.enc` (180 jours), en tête du passage. L'union des dossiers laisse de côté
    les identifiants listés par un appareil ; après l'application des pages reçues, chacun est réglé sur ce qui le
    cite ici. Retrait de cet appareil : copie du coffre effacée une fois si rien ne le cite (noté avant, compté et
    retenté s'il échoue, sans arrêter le passage), retiré de la liste s'il est cité de nouveau (la copie redescend),
    en attente s'il est inconnu. Retrait reçu : cité ou gardé, gardé (et remis au coffre s'il y manque) ; inconnu, il
    attend ; libre, il est mis de côté (appliqué une fois : `attachments_removals_seen`). Un fichier listé qui manque
    ici n'est téléchargé que s'il est cité ou gardé ici. Le calcul de ce qui cite est refait si la liste en attente
    ou les clés du journal ont changé, si le passage a envoyé ou reçu quelque chose, si le dernier a échoué, et au
    moins une fois par heure (`crates/inkoi-sync/src/removals.rs`, mémoire du processus).
  - **Ce que le délai couvre** : une modification pas encore enregistrée, l'historique d'annulation et le presse-papiers
    vivent moins de 30 jours ; une page qui cite le fichier sur un autre appareil le garde là-bas et le remet au
    coffre. **Ce qu'il ne couvre pas** : une sauvegarde de `backups/` restaurée après le retrait cite un fichier qui
    n'est plus là, et l'image y manque (les sauvegardes ne contiennent pas les pièces jointes).
  - **Interface** : dans le filtre « Orphelines », une case par ligne (hors du bouton de la ligne, même place dans
    l'ordre du clavier) et « Toutes les orphelines » ; la barre dit le compte et le poids choisis ; « Mettre de côté »
    demande confirmation (nombre, place rendue, date du retrait), puis la vue passe sur le filtre « Mises de côté ».
    Le détail d'un fichier mis de côté dit sa date de retrait, s'il vient d'un retrait reçu, et propose « Remettre ».
- Les migrations SQLite sont versionnées via `PRAGMA user_version` (`crates/inkoi-core/src/store.rs`, #79) :
  - avant la première migration d'une base existante, copie complète par `VACUUM INTO` dans `<données>/backups/`
    (`notylus-<date>-<n°>-v<version>.db`, 5 gardées) ; si la copie échoue, rien n'est migré, et le fichier
    incomplet est retiré (il ne compte pas dans la rotation) ;
  - chaque migration et son `user_version` sont dans une même transaction : une coupure laisse la base à la
    dernière version complète. Une migration ne contient donc ni `BEGIN`, ni `PRAGMA foreign_keys` (sans effet
    dans une transaction ; utiliser `PRAGMA defer_foreign_keys`) ;
  - `tests/fixtures/v0.1.db`, écrite par le cœur de la v0.1 (`generer_v0_1.rs`), est relue champ à champ après
    migration par `tests/migrations.rs`. Toute nouvelle migration doit garder ce test vert.
- **Contenu illisible** (#80, migration n° 4) : jamais remplacé par `null`. `get_page` copie le texte brut dans
  `pages_quarantine` (une ligne par contenu distinct) et échoue avec `CorruptContent` (code `corruptContent`) ;
  `PageView` affiche alors un message au lieu de l'éditeur, donc rien ne l'écrase. Renommer ou déplacer la page
  garde le contenu brut ; seul « Repartir d'une page vide » (confirmé, `content: null` dans le patch) le
  remplace, l'original restant en quarantaine. `import_page` (synchronisation, archive) met l'original de côté
  avant de le remplacer ; la synchronisation n'envoie jamais une page illisible ; l'archive l'omet de
  `pages.json` et range les contenus bruts dans `quarantine.json`. Une couverture illisible est affichée
  absente mais gardée en base.
- **Métadonnées et corbeille** (#81, migration n° 5, ADR 0003) :
  - `page_meta` (`meta.rs`) : épinglée, étiquettes (nettoyées par `normalize_tags` : espaces, doublons sans la
    casse, 60 caractères), apparence propre (JSON opaque). Une page sans ligne a les valeurs par défaut ; la ligne part
    avec la page (`ON DELETE CASCADE`). Commandes `pages_meta_get` / `_list` / `_update`. Exportées dans l'archive
    (`page_meta.json`) et synchronisées avec leur page (#86, voir « Synchronisation »).
  - `trash` (`trash.rs`) : `pages_delete` met la page et toute sa branche (requête récursive, parents d'abord) dans une
    seule ligne, colonnes brutes comprises (un contenu illisible y reste tel quel), avec ses métadonnées. La restauration
    remet tout à l'identique, à la racine si le parent a disparu ; elle est refusée (`pageExists`) si la page est
    revenue entre-temps. Une sous-page revenue entre-temps (synchronisation) garde sa version actuelle, lignes d'une
    base, pages d'un carnet et régions d'un tableau blanc comprises : la restauration ne range que ce qu'elle remet. Seule exception à
    « l'identique », **une page tenue en Yjs revient au niveau de ses états, jamais derrière** : ils ont pu avancer
    pendant qu'elle était à la corbeille (journal des autres appareils), et un état ne s'aligne jamais sur une page
    qui ne l'a pas absorbé. Son contenu est donc relu de l'état s'il en diffère, dans la transaction de la
    restauration (`catch_up_with_states`, `ydoc.rs`), par le chemin d'une mise à jour reçue : index, tâches,
    relations, et version d'avant si un document y perd beaucoup. Un tableau blanc, reconnu au type de sa page (l'état
    de l'enveloppe d'un tableau sans champ ni cadre est vide), rejoint ses états partie par partie
    (`absorb_whiteboard_states`) et ne prend jamais le chemin des documents : aucune version de plus. Restent comme ils sont partis : une page sans
    état ou dont l'état attend son journal, une entrée scellée du journal intime, un document laissé tel quel par
    #638 (son contenu porte un texte que l'état ne montre pas). Vidage après `trash.retentionDays` jours (30 par défaut, 0 : jamais) au démarrage et à
    l'ouverture de la corbeille. « Remplacer les pages locales » de la synchronisation passe aussi par la corbeille.
    Pour la synchronisation, une page à la corbeille est une page supprimée ; restaurée, elle repart comme une
    nouvelle version.
  - Interface : suppression sans confirmation suivie d'un toast « Annuler » ; `TrashDialog` (pied du panneau Pages, palette)
    pour restaurer, supprimer définitivement, vider et choisir le délai.

## Imports

- **Sauvegarde GoodNotes** (#558, épique #557 ; crate `inkoi-goodnotes`) : lecteur seul, sans base ni Tauri. Le
  format n'est pas documenté : [formats/goodnotes.md](formats/goodnotes.md) dit ce qui est prouvé, supposé ou
  inconnu. Un carnet se lit en deux temps (`NotebookReader::notebook`, puis `page_content` page par page) ; toute
  taille est bornée (`Limits`) ; un élément inconnu ou illisible est rendu à part (`PageContent::unknown`,
  `errors`), jamais perdu en silence. Crate à part : un format étranger qui peut changer, compilé et essayé seul
  en quelques secondes ; les imports #559 à #561 l'appellent depuis le cœur. Ses essais ne lisent que des carnets
  fabriqués (`fabrique`, option du même nom pour les essais des imports) ; `--example releve` passe le lecteur sur
  une vraie sauvegarde, en local, sans rien en afficher que des comptes (et les noms de symboles et de couleurs des
  dossiers, le vocabulaire de GoodNotes).
- **Import d'une sauvegarde GoodNotes** (#559 ; `inkoi_core::goodnotes`, qui dépend de `inkoi-goodnotes` ; commandes
  `goodnotes_choose`, `goodnotes_import`, `goodnotes_cancel`, `src-tauri/src/goodnotes.rs`) : dossiers, carnets et
  fonds de page ; tracés (#560), zones de texte et images (#561) comptés au bilan, pas repris. Ce qu'il reprend, ce
  qu'il laisse et ses règles : [formats/goodnotes.md](formats/goodnotes.md) § 14.
  - **Choix par jeton** : `goodnotes_choose` ouvre la boîte de dialogue, lit l'aperçu (répertoire du ZIP et
    `.goodnotesmeta`) et rend un jeton à usage unique (`SaveTargets`) ; `goodnotes_import` n'accepte que ce jeton.
  - **En flux, hors de l'écrivain** : un carnet à la fois, copié dans `<profil>/imports/goodnotes-*.tmp` (le lecteur
    demande `Read + Seek`), effacé en sortie quoi qu'il arrive ; fonds PDF copiés par morceaux dans le dossier des
    pièces jointes, nommés d'après leur empreinte BLAKE3 (un fichier pour 400 pages ou deux carnets). L'écrivain
    n'est pris que pour écrire un carnet, en une transaction (décision revue sous l'écrivain) : un carnet arrive
    entier ou pas du tout ; les fichiers écrits pour un carnet qui n'arrive pas sont retirés, jamais un fichier qui
    était déjà là.
  - **Un import à la fois** : le cœur tient le dossier de travail pendant un import (`Running`) et refuse un second
    import (`GoodnotesError::Busy`, code `GoodnotesImportRunning`). **Au lancement**, `goodnotes::spawn_recovery`
    (tâche de fond) appelle `recover_interrupted` : restes d'un import coupé par la fermeture retirés (carnet copié,
    fonds d'un carnet jamais écrit), la base lue seulement s'il reste une liste ; rien pendant un import.
  - **Identité** : carnet et pages tirés des identifiants GoodNotes (`notebook_page_id`, `page_id`, UUID v5), jamais
    du nom du fichier. **Suivi** : réglage local `imports.goodnotes.<carnet>` (`Record` : identifiant GoodNotes, titre
    écrit, empreinte de chaque page écrite), sans migration ; il dit une page modifiée ou supprimée dans Inkoi au
    réimport (`ReimportOptions`, textes propres aux carnets).
  - **Avancement** par l'évènement `inkoi://goodnotes-progress` (carnet en cours, pages lues) ; annulation entre deux
    pages ; bilan `GoodnotesReport` (champs communs avec `NotionReport`, une ligne par carnet) rendu par
    `GoodnotesReportDialog`. Moteur démo : `demoGoodnotes.ts` (sauvegarde simulée, annulation, réimport).
- **Règle commune** (`inkoi_core::import`) : rien n'est écrasé. Une page déjà présente (même identifiant) est
  gardée telle quelle, les pages racines arrivent dans un dossier créé pour l'occasion (seulement si une page y
  arrive), tout s'écrit dans une transaction, et une pièce jointe n'est jamais remplacée (fichier `.partiel` renommé
  à la fin, identifiant vérifié par `is_attachment_id`). Utilisée par l'archive « toutes mes données » et par Notion.
- **Archive « toutes mes données »** (`inkoi_core::archive`, commandes `data_export` et `data_import`) : un ZIP
  lisible sans Inkoi. `manifest.json` (format `notylus-archive`, version, compte des pages, des pièces jointes et
  des états), `pages.json` (chaque page dans sa forme d'échange), `settings.json` (jamais de secret),
  `attachments.json` et `attachments/<id>`, `spaces.json` et `page_spaces.json`, `page_meta.json`,
  `quarantine.json` (contenus illisibles, gardés bruts, jamais relus). Le même format sort de l'application, du
  moteur de démonstration et de la récupération de l'ancienne version web (`src/lib/archive.ts`).
  - **Page qui a laissé un état Yjs ici** (#647 ; corbeille, suppression) : elle rejoint cet état, quel que soit son
    type, et le contenu de l'archive est gardé en version (`from-archive`) ; voir docs/SYNC-FORMAT.md, « Page importée
    d'une archive ».
  - **États Yjs des tableaux blancs** (#656, décision de l'auteur du 9 décembre 2026, ADR 0023 § 4) : un tableau
    n'étant jamais amorcé, l'archive emporte ses états (`states.json`, `states/<n>.yjs`), et l'import les repose
    dans la transaction des pages, avant d'écrire la page d'après eux (`write_page`,
    `SqliteStore::restore_archived_state`, `import_whiteboard_archived`). Rien pour les autres types de page :
    leur amorce tardive reste.
  - **Version** : `VERSION` (2) est la dernière que cette version sait lire ; une archive n'est écrite à la
    version 2 (`STATES_VERSION`) que si elle porte au moins un état, à la version 1 (`FIRST_VERSION`) sinon,
    identique fichier pour fichier à celle d'avant. Une version publiée d'avant refuse la version 2 en entier
    (`Unsupported`, « créée par une version plus récente »), et lit toujours une archive sans tableau tenu.
  - **Bilan** (`ImportReport`) : pages, pages déjà présentes, pièces jointes, réglages, dossier d'accueil ; et
    pour les tableaux : `whiteboardsHeld` (importés avec l'état de leur enveloppe, ils s'écrivent),
    `whiteboardsAwaiting` (sans lui : lecture seule, copie modifiable), `whiteboardsRealigned` (rangés d'après
    leurs états, qui ne disaient pas ce que dit `pages.json`), `statesRejected` (états écartés, avec leur
    raison). L'interface les dit dans le message de fin d'import (`features/settings/importSummary.ts`), dans
    les trois langues.
  - **Règles** (détail et tableau des raisons dans [formats/whiteboard.md](formats/whiteboard.md), « Archive ») :
    l'état fait foi sur `pages.json` ; un état déjà en base pour ce tableau est fusionné avec celui de
    l'archive ; un état illisible, tronqué ou d'une autre forme est écarté et nommé, sans annuler l'import ; une
    page déjà présente garde ses états ; une archive sans états s'importe comme avant, son tableau attend.
  - **Moteur de démonstration** : il ne tient aucun état Yjs. Il lit les deux versions, laisse les états de
    côté, et son archive reste à la version 1 (un tableau qu'elle porte attend, une fois importé dans
    l'application). Il n'écrit jamais un état qu'il aurait lu : après une modification, cet état serait en
    retard sur le contenu, et l'application, pour qui l'état fait foi, la perdrait.
  - **Tests** : `archive/states_tests.rs` (aller et retour, version, corbeille, mises à jour en attente, tableau
    qui attendait, archive d'avant ce lot `tests/fixtures/archive-avant-656.zip`, états écartés un par un),
    `crates/inkoi-sync/tests/whiteboard_archive.rs` (appareil restauré qui rejoint le coffre, archive plus
    ancienne que le coffre), `src/lib/archive.test.ts` (l'archive au format 2 écrite par le cœur).
- **Export Notion « Markdown & CSV »** (`inkoi_core::notion`, commande `data_import_notion`) :
  - `export.rs` lit le ZIP et ses parties imbriquées (copiées dans un fichier temporaire), noms en UTF-8 même sans
    l'indicateur du ZIP. Arborescence d'après les chemins : `Page <id>.md` et son dossier `Page <id>/`, base
    `Base <id>.csv` (ou `_all.csv`, toutes les lignes) et son dossier, une page par ligne ; un dossier sans page
    devient un dossier. L'identifiant Notion (32 chiffres hexadécimaux) devient l'identifiant de la page : un
    second import ne duplique rien.
  - `markdown.rs` (pulldown-cmark) et `blocks.rs` convertissent en blocs de l'éditeur ; `blocks.rs` servira aussi aux
    blocs de l'API Notion. `<aside>` → encadré, `<details>` → dépliant, `$$` → équation, ` ```mermaid ` → Mermaid,
    lien seul sur sa ligne → sous-page (ou vue de la base), lien dans le texte → mention. Images en pièces
    jointes citées par leur nœud (ci-dessous).
  - **Images importées** (ADR 0020 §2, lot M1.4 ; `import/images.rs`), pour tous les importeurs : une image
    n'entre plus dans le contenu de sa page. Elle devient un fichier du dossier des pièces jointes, que le nœud
    `image` cite (`attachment`, avec ses proportions `ratio`) ; la limite de 2 Mio a disparu. Le schéma 2 de la page
    et le format 2 de son journal suivent d'eux-mêmes, posés par le cœur à l'écriture (un test par importeur).
    - **Une seule règle avec l'éditeur** : fichier d'origine gardé jusqu'à 5 Mio, réduit à 1 800 px de large
      au-delà (JPEG pour une photo, PNG sinon), GIF et SVG tels quels, image que l'appareil ne décode pas gardée
      telle quelle. `image_rule` (Rust) et `imageRule` (`src/lib/files.ts`) lisent la même suite de cas,
      `tests/fixtures/image_rule_cases.json`. Le cœur décode PNG, JPEG, GIF et WebP ; une image réduite est
      redressée d'après l'orientation de l'appareil photo avant d'être réencodée. HEIC et TIFF ne sont pas des
      images pour l'import : des fichiers joints, comme avant.
    - **Ce qui est un fichier dans la source reste un fichier** (`Assets::image` et `Assets::file`) : seuls un
      bloc image ou une image incorporée (`![…](…)`, `<img>`) suivent la règle des images. Un lien vers une image
      (`[plan.png](plan.png)`), un bloc Fichier de Notion qui contient une image restent des fichiers joints,
      recopiés octet pour octet, ni réduits ni nettoyés. Le même fichier lié et incorporé donne deux pièces
      jointes. Une image ne devient un nœud image que si tous les appareils l'affichent et si elle se lit en
      mémoire (`import_image_mime` : 32 Mio au plus) ; HEIC, TIFF ou image trop lourde restent des fichiers
      joints, pour tous les importeurs, Evernote et Keep compris.
    - **Type reconnu dans le fichier** (`recognized_mime`) : il l'emporte sur le type annoncé par la source
      (`image/x-png` d'un export Evernote, image OneNote sans extension), pour la règle comme pour l'extension
      du fichier enregistré.
    - **Réduction bornée en mémoire** (`reduce_cost`, 768 Mio) : une estimation par excès, pas un plafond
      mesuré. Elle compte trois fois l'image décodée (l'image, la mémoire de travail du décodeur, une copie
      entière), l'image intermédiaire du redimensionnement (largeur d'origine × nouvelle hauteur, en flottants)
      et le résultat ; au-delà l'image reste telle quelle (capture « pleine page » très haute, photo de plus
      de 100 Mpx). L'image est réduite avant d'être redressée, et garde son profil de couleur s'il est RVB
      (celui d'un JPEG CMJN ne décrit plus l'image décodée ; aucun sur une image en niveaux de gris). Un WebP
      animé n'est pas réduit, quel que soit son poids : il n'en resterait que la première image.
    - **Métadonnées retirées** (`import/metadata.rs`, décision du 30 novembre 2026) : le fichier gardé ne porte
      plus EXIF (position GPS, appareil, auteur, dates), XMP, IPTC ni commentaires ; l'image n'est pas
      recompressée, son orientation et son profil de couleur restent. C'est la règle de l'éditeur
      (`lib/imageMetadata.ts`), écrite une seconde fois en Rust : les deux lisent les fichiers de
      `tests/fixtures/image_metadata/` et rendent les mêmes octets. Elle passe par deux endroits, qui appellent la
      même fonction : `prepare_image` (image tenue en mémoire ou téléchargée par un connecteur) et la recopie d'une
      image de l'archive (`Plan::write_attachments`, `clean_image`, images listées par `ImportedImages::copies`),
      pour ne pas tenir en mémoire toutes les images d'un gros import. Un fichier joint (PDF, image restée un
      fichier) est recopié en flux, tel quel. Une image qu'on ne
      sait pas nettoyer sans risque (AVIF, SVG d'un éditeur de dessin, fichier abîmé) reste telle quelle, et le
      rapport la nomme sous sa page (`metadataKept`, ajouté pour tous les imports de fichiers par
      `Plan::with_images`) ; cette remarque a sa propre réserve et n'est pas omise d'un rapport déjà plein. L'identifiant reste celui de l'original : un réimport retrouve le même fichier, et ne
      réécrit pas une pièce jointe déjà là (celles d'un import d'avant gardent leurs métadonnées).
    - **Identifiant tiré du contenu** (`image_attachment_id`, BLAKE3 de l'original) : deux images identiques ne
      font qu'une pièce jointe, dans un import comme d'un import au suivant. Un réimport ne laisse donc aucun
      fichier en double et reconnaît la page inchangée ; `reimport` et `Plan` comptent les images citées avec
      les fichiers joints (`cited_images`).
    - **Écriture** : le fichier d'origine est recopié de l'archive à la fin, comme tout fichier joint ; seule une
      image réduite, ou sans fichier à recopier (image d'un `.docx`), attend en mémoire (`ImportedImages`). Trop
      lourde pour être lue (plus de 32 Mio), une image reste un fichier joint, et le rapport le dit
      (`imageAsAttachment`).
    - **Image écrite dans le texte** (`![…](data:image/png;base64,…)` d'un fichier Markdown, export Notion
      compris) : décodée (`data_url`) et jointe comme les autres (`attach_embedded`) ; elle était remplacée par
      son texte. Illisible, elle reste telle quelle. Une `data:` du HTML d'une note OneNote ou Keep reste telle
      quelle aussi : ces lecteurs n'ont pas de quoi la joindre ; comme celles des pages existantes, elle relève
      du lot M1.5.
    - **Aucun fichier orphelin après un échec** : `Plan::commit` retire les fichiers qu'il vient de créer si
      l'écriture des pages échoue ; un fichier qui était déjà là n'est jamais touché. Les imports par l'API
      retirent de même ce qu'ils ont téléchargé, base indisponible comprise. **Une fois les pages écrites, leurs
      fichiers restent**, même si une étape d'après échoue : les retirer laisserait des pages sans leurs
      images, qu'un second import ne recopierait pas. Des étiquettes ou une épingle qui ne se posent pas
      n'arrêtent pas l'import : les suivantes sont posées et le rapport le dit (`metaNotApplied`). Une image
      préparée qu'aucune page ne cite (le convertisseur l'a aplatie) n'est pas écrite.
    - **Imports par l'API** : chaque connecteur télécharge ce que ses permissions autorisent (manifeste), et
      l'image téléchargée est enregistrée tout de suite (`store_image`). Notion : ses fichiers hébergés ;
      OneNote : les ressources de Graph ; Craft : les images de son domaine (`*.craft.do`, `https`, sans jeton,
      30 s et 32 Mio par image, une à la fois, 5 000 tentatives au plus). La règle d'hôte de Craft s'applique à
      **chaque redirection, avant qu'elle soit suivie** (client à part, `image_client`) : aucune requête ne part
      vers un autre hôte. **Les images téléchargées sont celles que citent les pages qui seront écrites** :
      les documents sont convertis une première fois sans rien de téléchargé, `Plan::remote_images` relève les
      adresses des nœuds image produits (sous-pages et encadrés compris, pages déjà là exclues), puis ils sont
      convertis de nouveau avec ce qui a été enregistré. Chaque adresse de Craft finit donc enregistrée ou
      nommée au rapport. Une image d'un autre hôte garde son adresse.
      Une image distante qui n'a pas pu être enregistrée garde son adresse aussi, et le rapport la nomme
      (`remoteImage`) : elle n'est plus retirée de la page. Un import de fichiers ne télécharge jamais rien.
    - Hors du contenu, donc hors de l'ADR : la couverture et l'icône d'une page importée de Notion restent
      incorporées (`hosted_cover`, `hosted_icon`).
  - `database.rs` déduit le type des colonnes au plus prudent (case, nombre, date, adresse, courriel, sélection,
    multi-sélection, sinon texte : une plage de dates ou une relation restent en texte, intactes).
  - **Lignes** (lot R1.5, ADR 0021 §6, `attach_rows`) : le fichier d'une ligne (`Base <id>/Ligne <id>.md`) est relié à
    la ligne du CSV de même titre (le CSV ne porte pas l'identifiant). Le titre entier, emoji compris, relie d'abord,
    puis le titre sans son emoji ; entre lignes de même titre, celle dont les valeurs sont celles des propriétés en
    tête du fichier (`Note: 2`) ; si rien ne départage, la première, et le rapport le dit (`rowAmbiguous`). La ligne
    prend l'identifiant Notion du fichier, l'emoji en tête du titre pour icône, et le corps du fichier pour contenu
    (propriétés retirées, liens reciblés, images, fichiers liés et fichiers de son dossier compris) : plus de document
    à part, et ses sous-pages vont sous la base (§ 7). Un lien vers elle mène à la ligne (`pageMention` ou `pageLink`
    avec `rowId`). Un fichier qu'aucune ligne ne nomme reste une page, comme avant (un titre que le Markdown
    réinterprète, `*Re*`, ou un titre vide n'est pas relié : rien n'est perdu).
  - **Export plus récent** d'une base déjà importée : la base n'est pas réécrite. `existing` porte aussi les lignes
    qui ont déjà un contenu (`<base>/<ligne>`, `SqliteStore::rows_with_content`) : leur fichier ne refait rien (un
    second import du même export ne duplique rien). Une ligne ajoutée, ou remplie, depuis garde son corps dans une
    page sous la base, comme avant le lot, et le rapport le dit (`rowAsPage`). Le document qu'un import d'avant avait
    fait d'une ligne n'est ni déplacé ni supprimé, et ses liens y mènent toujours. Le moteur de démonstration suit
    la même règle (`lib/notionImport.ts`).
  - Ce qui ne se convertit pas reste dans la page, en texte ou en pièce jointe, et figure au rapport
    (`IssueCode`, libellés dans `lib/notionImport.ts`) ; un fichier cité par aucune page est joint à la page de son
    dossier.
  - Lecture et conversion (`plan`) hors du fil de l'interface et sans verrou ; seule l'écriture (`Plan::commit`)
    verrouille la base. 1 000 pages : environ 0,2 s en version optimisée (test `mille_pages`).
- **Export Craft en Markdown** (#300, `inkoi_core::craft`, commande `data_import_craft`) : réutilise la lecture
  du ZIP, le convertisseur Markdown et `Plan` de Notion. Un `.md` devient un document (titré par son premier titre
  de niveau 1, sinon le nom du fichier), un dossier devient un dossier, sauf `X/` ou `X.assets/` voisin de `X.md`,
  qui range les sous-pages et les fichiers de `X` (sous-pages dans l'ordre des liens de `X`, puis l'alphabet).
  Identifiants UUID v5 tirés du chemin : un second import ne duplique rien. `==texte==` devient un surlignage hors
  du code, `<callout>` un encadré ; un lien `craftdocs://` (document hors de l'export) garde son texte et figure au
  rapport. Un `.md` seul est enveloppé dans un ZIP en mémoire (`plan_markdown`).
  - **Evernote** (`inkoi_core::enex`, commande `data_import_evernote`) : un ou plusieurs `.enex`
    lus en flux (`quick-xml`) ; le contenu ENML passe par le lecteur HTML de OneNote après réécriture : `<en-media>`
    (fichier désigné par le MD5 de son contenu, crate `md-5`) → `<img>` / `<object>` `enex:<rang>`, `<en-todo>` en
    tête de ligne → case à cocher (compris par `onenote::html::todo`), `<en-crypt>` → 🔒 au rapport. Fichiers rangés
    dans un ZIP en mémoire (noms neutres `.bin`, repère `enex.md`) pour réutiliser `Plan::commit` ; images en pièces
    jointes citées par leur nœud, fichiers non cités joints en fin de note. Étiquettes posées après l'écriture
    (`Plan::with_meta`), dates de création et de modification gardées, un dossier par carnet s'il y en a plusieurs,
    identifiant stable par carnet, titre et date de création. Moteur démo : texte seulement (`demoEnex.ts`).
  - **Google Keep** (`inkoi_core::keep`, commande `data_import_keep`) : export Takeout en ZIP ou dossier décompressé
    (`obsidian::zip_folder`) lu par `Source::open_any` (aucune page Markdown exigée). Chaque `.json` portant un champ
    propre à Keep est une note : `textContentHtml` par le lecteur HTML de OneNote (sinon `textContent` ligne à
    ligne), `listContent` en liste à cocher, `attachments` en images (pièces jointes citées par leur nœud) ou
    fichiers joints, cherchés aussi sous une autre extension (écart connu de Takeout), `annotations` en aperçus de
    lien. Libellés et
    épingles par `Plan::with_meta`, notes archivées dans un sous-dossier dont le titre vient de l'interface, corbeille
    ignorée, identifiant stable par chemin du `.json`. Moteur démo : texte et listes (`demoKeep.ts`).
  - **Google Docs et Word en documents** (`inkoi_core::docs_import`, commande `data_import_docs`) : `.docx` ou ZIP
    Takeout de Drive (ses `.docx`, `Takeout/Drive/` retiré, dossiers recréés, fichiers de verrou `~$` ignorés), lus
    par le lecteur du manuscrit (`docx::read`) ; un document par fichier, titre des propriétés sinon nom du fichier
    (un premier paragraphe identique retiré), styles de titre en titres 1 à 3, images sorties du contenu en pièces
    jointes (`attach_images`). Moteur démo : une page vide par fichier (le navigateur ne lit pas le .docx).
  - **Apple Notes, et un cahier Goodnotes exporté seul** (PDF) : `features/ink/pdfNotebooks.ts`, côté interface,
    sans commande propre : un carnet par PDF dans un dossier daté, pages ajoutées par `importPdf` et `insertPdfPages`
    (#108), enregistré par `updatePage` ; bilan au format des autres imports. La sauvegarde Goodnotes entière passe
    par l'import du cœur (plus haut) ; le bouton « Choisir des PDF exportés » reste pour un cahier partagé en PDF.
  - **Markdown, texte et Obsidian** (commande `data_import_markdown`, Réglages › Imports) : le même lecteur avec une
    variante `craft::Flavor` (`Markdown`, `Obsidian`), qui choisit l'espace de noms des identifiants, l'icône du
    dossier et les fichiers lus comme documents (`.txt` pour Markdown : un paragraphe par ligne, sans
    interprétation). Fichiers choisis un à un : ZIP en mémoire (`plan_files`) ; dossier : ZIP temporaire sans
    compression (`obsidian::zip_folder`, dossiers cachés exclus). `inkoi_core::obsidian` prépare chaque note avant
    la conversion : en-tête YAML retiré, liens `[[Note]]`, `[[Note|texte]]`, `[[Note#Titre]]` et intégrations
    `![[fichier]]` changés en liens Markdown relatifs, la note étant cherchée par son chemin puis par son nom
    (le chemin le plus court), code intact ; un premier titre identique au nom de la note est retiré.
  - **Fidélité** (d'après des exports réels, l'export de Craft n'étant pas documenté) : `::texte::` est aussi un
    surlignage (ouvert en début de mot : `std::vector` reste du texte) ; un élément de liste `+` (raccourci des blocs
    dépliants de Craft) devient un bloc dépliant (`markdown::convert_craft`), son premier paragraphe ou titre en
    résumé ; un `<callout>`, un `<aside>` ou un `<details>` écrit en retrait dans un élément de liste, ou derrière
    le `>` d'une citation, reste dans cet élément ou cette citation (`segments` le remplace par un repère que le
    convertisseur rend à sa place ; avant, il fermait la liste et sortait au premier niveau, ou restait en texte
    dans la citation) ; un bloc lien ou vidéo de Craft, exporté en paragraphe qui ne contient qu'un lien web (ou en vignette liée
    à une vidéo YouTube ou Vimeo), devient un aperçu de lien (`link_card`, `preview_card`) : le texte du lien pour
    titre, `status: 'pending'`, disposition par défaut, décoration gardée, rien de chargé avant que la carte soit
    à l'écran (l'export ne donne pas la disposition choisie dans Craft) ; les aperçus `X_png_preview.png`
    jamais cités ne s'ajoutent pas en fin de page. Les images suivent la règle commune des imports (« Images
    importées », ci-dessus) ; HEIC et TIFF restent des fichiers joints.
    Les décorations de bloc de Craft sortent en citations : `>` (Focus ou Bloc, indiscernables) devient la décoration
    Focus d'Inkoi, `> >` (les deux) la décoration Bloc, sur les blocs de premier niveau seulement (`decorate`) ; une
    citation dans une liste reste une citation.
  - **TextBundle** : `X.textbundle/text.md` devient `X.md` et `X.textbundle/assets/` le dossier `X.assets/`
    (`textbundle_path`, à la lecture du ZIP) ; un `.textpack` (TextBundle zippé) se lit comme une partie de l'export.
  - **Garde-fou** : `craft::tests::contenu_accepte_par_l_editeur` écrit le contenu converti d'un document qui
    réunit ces cas et son amorce Yjs dans `tests/fixtures/craft_schema.json` (`INKOI_BLESS=1` pour le refaire) ;
    `src/lib/craftSchema.test.ts` l'ouvre dans l'éditeur réel (`enableContentCheck`) : aucune page en lecture seule.
    Si un contenu est refusé malgré tout, l'avertissement de l'éditeur montre le détail de l'erreur du schéma. Moteur démo :
    `readNotionExport(…, 'craft')`. La disposition de l'export de Craft n'est pas documentée : le lecteur s'en tient
    aux chemins et aux liens relatifs.
  - Le moteur démo convertit en TypeScript (`lib/notionImport.ts`, mêmes règles, Markdown simplifié), testé sur le
    même export fictif (`crates/inkoi-core/tests/fixtures/notion-export/`).
- **Réimport depuis Craft** (`inkoi_core::import::reimport`, export et API Craft Connect) : un second import ne
  réécrit une page déjà importée que si l'utilisateur le demande (`Reimport::Update`, paramètre `reimport` de
  `data_import_craft` et de `craft_import`). Le plan convertit alors tout l'export, puis `Plan::commit_reimport`
  compare chaque page à celle de la base **par son identifiant** (aucune lecture de toutes les pages) :
  - **Empreinte** : l'import note dans `page_imports` (migration 22) l'empreinte BLAKE3 du titre et du contenu qu'il
    écrit, et la page parente dans la source. Une page est « non modifiée dans Inkoi » tant que son empreinte
    actuelle est celle-là. L'empreinte se calcule sur une forme canonique (`reimport::canonical`) : celle de
    `ydoc::normalize`, sans les attributs que l'éditeur ajoute avec leur valeur par défaut, sans le titre recopié
    des liens de page, sans l'état ouvert ou replié des blocs dépliants, sans les paragraphes vides de la fin. Une
    page seulement ouverte, que l'éditeur a réenregistrée sous sa forme, garde donc son empreinte. La table des
    valeurs par défaut (`import/editor_defaults.json`) est tenue identique au schéma de l'éditeur par
    `src/features/editor/editorDefaults.test.ts`.
  - **Décision** : page identique à la nouvelle conversion, inchangée (ni réécrite, ni versionnée) ; page non
    modifiée, remplacée (titre et contenu, par `update_page` : état Yjs, liens, tâches et recherche suivent) après
    une version `before-import` créée même là où les versions automatiques sont coupées ; page modifiée dans
    Inkoi, gardée et nommée au rapport (`KeptModified`), que la source ait changé ou non, ou remplacée, version
    gardée, avec `Reimport::Replace`.
    Identifiant, place, icône choisie, étiquettes, apparence et liens entrants ne changent jamais. Entrée du
    journal, page devenue d'un autre type, contenu illisible : jamais touchés.
  - **Pages d'avant ce suivi** (sans empreinte) : tenues pour modifiées dès que `updated_at` diffère de
    `created_at` (un import écrit les deux dates égales, toute écriture avance la seconde). La première mise à
    jour, ou une page trouvée identique, leur donne une empreinte.
  - **Rien n'est supprimé** : une sous-page que la source n'a plus (retrouvée par `source_parent`) et une pièce
    jointe que la page ne cite plus sont signalées (`MissingInSource`, `AttachmentDropped`) et restent. Les pièces
    jointes d'un import Craft ont un identifiant stable (chemin, taille et somme de contrôle de l'archive) : le
    même fichier n'est pas copié deux fois, et seuls les fichiers des pages écrites sont copiés.
  - **Rapport** : `pages` (créées), `updated` et `updatedIds` (l'interface recharge celles qui sont ouvertes),
    `kept`, `unchanged` ; les remarques de conversion des pages non écrites sont retirées. Les imports Notion,
    Markdown et Obsidian ne sont pas concernés : ni empreinte, ni identifiant stable de pièce jointe.
  - Le suivi est local à l'appareil (ni synchronisé, ni dans l'archive) et suit la page à la corbeille ; supprimée
    pour de bon, elle l'emporte (`drop_orphan_imports`).

## Synchronisation

`crates/inkoi-sync` (sans Tauri) synchronise la base avec un **coffre** : un dossier que l'utilisateur synchronise
déjà par ailleurs (OneDrive, Google Drive pour ordinateur, partage du NAS, Syncthing…). Aucun serveur Inkoi.

```
Inkoi/notylus-sync.json                 en-tête en clair : paramètres Argon2id, sel, texte de contrôle
Inkoi/devices/<appareil>/device.enc       nom de l'appareil, dernière synchronisation
Inkoi/devices/<appareil>/pages/<nom>.enc  dernière version de chaque page écrite par cet appareil
Inkoi/devices/<appareil>/docs/<nom>/      journal Yjs d'un document : mises à jour et instantanés (coffre v2)
Inkoi/devices/<appareil>/decor-library.enc  bibliothèque des décors (« Mes images », #665)
Inkoi/attachments/<nom>.enc               pièces jointes (écrites une fois)
```

Le format de chaque fichier (trames, étiquettes, règles de lecture) est décrit dans [SYNC-FORMAT.md](SYNC-FORMAT.md),
tenu à jour à chaque changement de format.

- **Craft Connect** (#326, connecteur `craft` d'`inkoi_connectors`, commandes `craft_import` / `craft_cancel`) : lit un
  espace par l'API, sans export. Adresse de la connexion API (champ `secret`) et jeton éventuel (`token`) au
  trousseau ; l'interface ne reçoit que `hasLink` et `hasToken`. `GET /documents` (lecture tolérante :
  `items`, `rootBlockId`, état de suppression), puis `GET /blocks?id=…` en `text/markdown`, une requête toutes les
  0,65 s (100 par minute et par espace au plus chez Craft), reprise sur `429` (`Retry-After`), annulable.
  `inkoi_core::craft::connect` range chaque document comme un export : les sous-pages `<page>` / `<card>`
  deviennent `X/<id>.md` liés depuis `X.md`, puis `plan_connect` suit le chemin de l'export (mêmes conversions,
  identifiants tirés des identifiants Craft, rien n'est réécrit au second import, sauf réimport demandé : voir
  « Réimport depuis Craft »). Rien n'est écrit avant la fin de la lecture ; conversion et écriture hors du fil de
  l'interface, en une transaction. La connexion se crée dans Craft sous « Connexions » (« Connections » en
  anglais ; l'onglet s'appelait « Imagine » en 2025).
- **Chiffrement** : clé de 32 octets dérivée de la phrase secrète (Argon2id, 64 Mio, 3 passes), sous-clés HMAC-SHA256
  pour le chiffrement et les noms. Chaque fichier est compressé puis scellé avec XChaCha20-Poly1305 (nonce aléatoire,
  nature du fichier authentifiée) ; les noms sont un HMAC de l'identifiant. Le stockage ne voit ni titres, ni contenu,
  ni types de pièces jointes. La phrase n'est jamais écrite ; la clé dérivée peut être gardée dans le trousseau du
  système (Gestionnaire d'identifiants Windows, Trousseau Apple, Secret Service sous Linux), sous `coffre-<coffre>`,
  par le trousseau de la session (`AppState::secrets`, `secrets::system_store`) : sous macOS, dans l'élément unique
  des secrets d'Inkoi (voir les connecteurs). « Déconnecter » l'oublie par un effacement demandé (`delete_requested`),
  hors de la garde de la session, qui ne protège que des effacements à l'aveugle. Dans cet ordre (`sync.rs`, `unlink`) :
  la session est retirée sous son verrou (un « Déverrouiller » ne la trouve plus), la clé oubliée hors de tout verrou
  (ni la session ni la base : macOS peut poser une question, et les écritures des pages ne l'attendent pas), puis la
  base, sous son verrou. Si le trousseau refuse, ou si la clé reste sous « Notylus », la session est remise, rien ne
  change et l'erreur s'affiche. « Se souvenir » écrit la clé hors de tout verrou ; les réglages ne s'écrivent ensuite
  (`key_kept`, comme ceux de « Réglages » : `sync_configure`) que par `update_config`, sous le verrou de la base, en
  revérifiant sous ce même verrou que la session est toujours là : un « Déconnecter » passé entre-temps ne voit pas ses
  réglages revenir, et la clé écrite après lui est oubliée de nouveau. Ordre des verrous : la base, puis la session.
  Exception à l'échec : rien à oublier. `keyring` ne distingue pas « pas de trousseau » (Linux sans Secret Service) de
  « trousseau qui refuse » (les deux sont des `PlatformFailure` selon le système) ; les réglages retiennent donc si la
  clé est gardée (`keyKept`) : établi à la connexion (une clé de ce coffre déjà au trousseau, sous « Inkoi » ou
  « Notylus », compte même sans « se souvenir » ; illisible à ce moment, elle est tenue pour absente, et le lancement
  suivant corrige), à l'enregistrement et à chaque lancement. Jamais gardée : la déconnexion aboutit quel que soit le
  trousseau. Inconnu (réglages d'avant ce champ, trousseau illisible depuis) : elle échoue tant que le trousseau ne
  répond pas, choix prudent pour macOS (décidé le 1er décembre 2026). Limite connue : un poste Linux sans Secret
  Service, relié avant ce champ, ne se délie pas tant qu'un lancement n'a pas pu lire le trousseau.
- **Choix du dossier** : la boîte de dialogue est ouverte par le cœur (`sync_choose_folder`). L'interface ne reçoit
  qu'un jeton et la description du dossier, et `sync_connect` n'accepte que ce jeton : aucun chemin ne vient de
  l'interface (même patron que `files_write`, `src-tauri/src/save_targets.rs`).
- **Déplacer ou copier le coffre** (M2.5, #514 et sa relecture, `crates/inkoi-sync/src/relocate.rs` et `adopt.rs`,
  commandes `sync_relocate`, `sync_choose_destination`, `sync_old_folder`) : changer de dossier sans créer de
  coffre. **Aucun fichier du coffre ne change** ([SYNC-FORMAT.md](SYNC-FORMAT.md) reste tel quel) : le dossier
  n'est qu'un réglage local (`sync.config`, champ `folder`).
  - **Copie contrôlée** (`copy_vault`) : le dossier d'origine est relu avec la clé ; la place libre de la destination
    est vérifiée avant d'écrire (taille du coffre, un bloc par fichier, 1 Mio de marge ; une place que le système ne
    sait pas dire ne bloque pas) ; les fichiers sont copiés par morceaux dans un dossier d'attente caché, à côté de la
    destination (`.inkoi-copie-<32 hex>`), en-têtes en dernier, chacun avec sa date de modification et vidé sur le
    support. Le dossier d'origine est **relu après chaque tour** : un fichier arrivé, réécrit ou retiré pendant la
    copie (un autre appareil y écrit) est repris, quatre tours au plus, après quoi la copie est refusée. Le contrôle
    se fait **contre la source** : en-tête et texte de contrôle relus avec la clé, mêmes fichiers et mêmes tailles
    que la dernière lecture de la source, et chaque fichier de la copie relu en entier, son empreinte (SHA-256)
    comparée à celle des octets lus dans la source. Le dossier d'attente prend alors la place de la destination,
    par un renommage (puis le dossier parent est vidé sur le support). Tout est copié, y compris ce que cette
    version ne connaît pas (fichiers d'une version plus récente), sauf les fichiers cachés (temporaires, dossiers de
    service des outils de synchronisation) et ceux du système. Un **lien symbolique** fait tout refuser
    (`vaultSymlink`) : le suivre copierait autre chose que le coffre, le sauter donnerait pour entière une copie qui
    ne l'est pas. Erreur, annulation, support retiré : le dossier d'attente est retiré, et la copie suivante au même
    endroit retire ce qu'un arrêt brutal aurait laissé. Dans une destination qui existe déjà (vide, fichiers cachés
    mis à part), les entrées sont déplacées une à une sans rien écraser ; si l'une ne peut pas l'être, celles qui
    l'ont été repartent. La destination n'est donc jamais un coffre incomplet : absente, ou complète.
  - **Déplacer** : copie contrôlée, puis l'appareil est relié au nouveau dossier (`switch_folder`). Même coffre,
    même identifiant d'appareil, même clé au trousseau (rangée sous l'identifiant du coffre, pas sous son dossier),
    même état de synchronisation : la copie vient d'être faite ici, sous le verrou des passages, l'état la décrit
    aussi bien que l'original, et le passage suivant ne republie rien. Un arrêt avant l'écriture des réglages laisse
    l'appareil relié à l'ancien dossier, intact ; après, au nouveau, complet.
  - **Changer de dossier** (la destination contient déjà ce coffre : même identifiant, texte de contrôle relu avec
    la clé). Ce dossier n'a pas été copié ici à l'instant : copie plus ancienne (clé USB, sauvegarde reprise),
    dossier déplacé par l'outil de synchronisation, copie faite par un autre appareil. Trois gestes, puis la
    bascule :
    1. **Compléter** (`complete_vault`), si le dossier courant se lit encore : ce qu'il a de plus y est recopié,
       les fichiers que la destination n'a pas et ceux qu'elle a en plus ancien, **pour tous les appareils**, avec
       le contrôle de la copie (place libre, écriture atomique, empreinte relue, destination revérifiée juste
       avant le renommage). Rien n'est retiré de la destination, et un fichier qu'elle a en plus récent n'est pas
       touché. C'est le seul cas où un appareil écrit dans le dossier d'un autre : il y pose les fichiers de cet
       autre, tels quels. Trois natures de fichiers ont leur règle (`Compare::to_complete`) :
       - **journal** : le numéro d'un fichier vient du dossier où il a été écrit (`dernier + 1`), pas de
         l'appareil. D'un dossier à l'autre, le même numéro porte autre chose, et un instantané couvre une autre
         suite. Les journaux ne se recopient donc **pas d'une suite dans une autre**. Un journal (un appareil, un
         document) n'est recopié que s'il est **absent** de la destination (relevé avant la première écriture ;
         un dossier qui n'a que des fichiers cachés, comme les fantômes d'iCloud, n'est pas absent), et
         seulement **jusqu'où un lecteur le lit** dans le dossier courant : arrêt au premier trou, au premier
         fichier refusé qu'aucun instantané ne couvre, au premier format plus récent (`journal::readable`).
         Jamais un fichier de la destination n'est remplacé : un exemplaire refusé à la lecture (abîmé, ou
         simplement tronqué par un téléchargement en cours) est **signalé** (`journalDamaged`), car rien ne
         prouve que celui du dossier courant est le même, ni qu'aucun appareil n'a lu le sien. Le journal se recopie dans l'ordre où un lecteur le lit (son instantané avant les mises à jour qui le suivent, alors que son nom se range après elles) : une complétion interrompue laisse un début lisible, qu'elle ne reprend pas à la relance (il n'est plus absent). Pour la même raison, la recopie d'un journal **s'arrête au premier fichier laissé de côté** (illisible à cet instant : droits, fichier « à la demande » hors ligne ; retiré entre-temps ; reçu par la destination depuis le parcours) : ce qui le suivrait derrière un trou ne serait lu de personne. Tout ce qui manque aux journaux
         voyage par le deuxième et le troisième geste : l'appareil le lit dans le dossier courant, puis le
         republie sous son propre journal, au numéro suivant, là où tout lecteur le lit ;
       - **pièce jointe** : absente, elle est reprise. Présente, elle n'est remplacée que si son exemplaire a été lu et refusé (abîmé) et que celui du dossier courant se déchiffre ; un exemplaire qui se déchiffre n'est jamais
         remplacé. À taille égale, elle est tenue pour bonne sans être relue (ce sont les gros fichiers du
         coffre) : un exemplaire abîmé de même taille n'est pas réparé ici, mais au retrait de l'ancien
         dossier, qui la déchiffre de toute façon (voir plus bas) ;
       - **en-tête** : jamais, la destination garde le sien.

       Ce qui ne se lit pas dans le dossier courant est **laissé de côté et compté**, sans faire sauter le
       reste (sauf la suite du journal recopié auquel il appartient, voir plus haut) : un fichier (droits, fichier « à la demande » hors ligne), un sous-dossier qui ne se parcourt
       plus, une entrée dont le système ne dit rien ; une entrée disparue pendant le parcours est ignorée. Si
       le dossier courant **disparaît en cours de route** (support débranché : son en-tête ne se lit plus), la
       complétion s'arrête et le dit (`sourceMissing`) : elle ne passe pas pour complète.

    2. **Lire les journaux du dossier courant** (`absorb_journals`), s'il se lit encore : ce que les autres
       appareils y ont écrit et que celui-ci n'avait pas encore lu entre dans sa base, comme lors d'un passage
       (lecture seule côté dossier). C'est l'état de l'appareil qui le porte ensuite dans la destination, sous
       son propre journal. Les pages dont le contenu change sont annoncées à l'interface dès qu'elles sont
       enregistrées (événement `inkoi://sync-relocate-changed`), qui les relit, même si la suite échoue (une
       relance ne les annoncerait plus : elles sont déjà lues) ; elle a d'abord rangé ce qui était à l'écran.
       Un fichier du journal illisible compte parmi les fichiers laissés de côté ; un journal arrêté devant un
       fichier manquant (`journalGaps`) ou d'un format plus récent (`journalNewer`) est dit dans le compte
       rendu : ce qui le suit n'a été lu par personne, ni recopié, et l'ancien dossier, qui l'a encore, n'est
       pas couvert (son retrait est refusé, ce que le compte rendu annonce).
    3. **Réaligner l'état de l'appareil** (`adopt::plan`, `Adoption::apply`), toujours. D'abord, si le journal de cet appareil ne se lit pas d'un bout à l'autre dans la destination (fichier abîmé, trou laissé par une complétion interrompue ou un fichier laissé de côté), un **instantané** de tout l'état du document y est posé au numéro suivant (`heal_own_journals`, `healed`) : rien n'est remplacé, un lecteur arrêté devant le défaut lit l'instantané qui le couvre, et ce que l'appareil écrit ensuite est lu de tous. Il prend le plus récent du format du document et de ceux des fichiers du journal (au-delà du défaut aussi), comme un compactage. Le fichier refusé qu'il couvre ne compte plus comme un défaut du journal (`read_log`) : le journal se compacte de nouveau, le fichier abîmé ne quitte le dossier que par un compactage qui a tout lu depuis un instantané, et l'adoption compte la part de l'appareil (elle ne republie pas ce que l'instantané contient). Puis : l'état décrit le dossier
       où l'appareil a synchronisé, pas celui-ci. Ce qu'il y a **lu** est oublié (empreintes `sync_files` des
       versions de pages, curseurs des journaux, sans oublier qu'un échange a eu lieu) et relu une fois au passage
       suivant, ce qui ne publie rien. Les empreintes des versions nommées sont gardées, mais rien n'en dépend :
       une version nommée **supprimée ici** est retenue par son identifiant (réglage local `sync.versionsDeleted`,
       jamais synchronisé, oublié en quittant le coffre) et n'est pas réimportée quand son fichier est relu, que
       le dossier ait changé ou que le support ait arrondi sa date (exFAT : 10 ms, FAT : 2 s) ; la règle vaut
       pour « Déplacer » comme pour un passage ordinaire. Ce qu'il y a **publié** est
       comparé au dossier : une page dont le dossier n'a pas la dernière version connue ici (aucun fichier à sa
       place, seul ou à plusieurs, ne la couvre ; une version parallèle ne la couvre pas) est marquée à publier,
       suppression comprise, et chaque document repart de ce que les journaux du dossier contiennent vraiment
       (`rebase_doc_shared` ; un état en attente de son journal n'est pas touché). Dossier complet : rien n'est à
       publier. Sinon l'appareil republie ce qui manque, sous son identifiant et la suite de son compteur, donc
       sans conflit, y compris une page reçue d'un autre appareil que le dossier n'a pas, ou ce que la
       complétion n'a pas pu lire.
       La bascule écrit le nouveau dossier **et** cet état dans une seule transaction. Un autre coffre dans la
       destination : refus (`vaultDifferent`). Coffre verrouillé ici : la clé du trousseau, sinon la phrase secrète,
       ouvre la destination, et « mémoriser la clé » est proposé comme au déverrouillage.
  - **Copier** : la même copie contrôlée, sans toucher aux réglages. Elle se reprend sur un autre ordinateur par
    « Rejoindre un coffre » puis « Reprendre le coffre », avec la phrase secrète. Copier sur une copie déjà là est
    refusé (rien n'est remplacé) ; seulement à la demande, ni rappel ni planification.
  - **Fichiers non téléchargés** (#662, `placeholder.rs`) : un outil de synchronisation réglé « à la demande »
    laisse des fichiers à leur taille, faits de zéros. Le déplacement les tenait pour lus : il les copiait, puis
    retirait l'ancien dossier sur la foi de ces doubles faits de zéros (et l'outil propageait l'effacement jusqu'aux
    vrais octets), ou écrivait par-dessus dans le nouveau dossier. Désormais un tel fichier est **« pas lu »,
    jamais « lu et refusé »** (`FileReading::NotDownloaded`, `Opening::Unread`), et **un double fait de zéros ne
    couvre rien** (`same_content`) :
    - **copie** (`copy_vault`) : refusée si un fichier du coffre n'est pas téléchargé (`SyncError::NotDownloaded`,
      code `syncNotDownloaded`, avec leur nombre et les premiers chemins). Copié, il deviendrait à la destination
      un fichier fait de zéros que rien ne distingue plus d'un vrai. Il se reconnaît sur les octets lus pour la
      copie : le refus arrive pendant la copie vers le dossier d'attente (retiré), jamais après la mise en place ;
    - **complétion** (`complete_vault`) : un fichier du dossier courant fait de zéros n'est pas recopié, et rien
      n'est écrit par-dessus un fichier du nouveau dossier fait de zéros (sa vraie version, peut-être plus récente,
      n'est pas arrivée) ; un fichier de journal du nouveau dossier fait de zéros n'est pas compté « abîmé ». Ils
      sont comptés (`Completed::not_downloaded`, `notDownloaded` du résultat) et l'interface le dit ;
    - **réalignement** (`adopt.rs`) : quand le nouveau dossier ne montre pas la dernière version connue ici d'une
      page, mais qu'un **autre** appareil y a une version de cette page pas encore téléchargée, la page **attend**
      (`Adoption::pending`, `pendingPages`, réglage `sync.adoptPending` avec l'identifiant du coffre). La republier
      tout de suite écrirait une version rivale de celle qui n'est pas arrivée (une copie de conflit si elle est
      plus récente) ; ne jamais la republier laisserait le dossier sans la version d'ici, si elle est plus
      ancienne. Chaque passage regarde, avant de lire les versions distantes, si ces versions sont arrivées
      (`settle_pending` : une lecture d'un réglage quand rien n'attend) et marque alors la page à publier si le
      dossier ne l'a toujours pas. La version de **cet** appareil faite de zéros reste traitée comme un fichier
      abîmé (décision du 16 décembre 2026) : la page est republiée. Les documents tenus en Yjs repartent, comme
      avant, de ce qui se lit des journaux du dossier : au pire une republication de trop dans le journal de cet
      appareil, sans conflit possible ;
    - **retrait** (`remove_vault`) : refusé, **avant toute écriture** (aucune pièce jointe n'est encore réparée) et
      avant tout retrait, si un fichier de l'ancien dossier, ou l'exemplaire du nouveau qui devrait le couvrir,
      n'est pas téléchargé (`SyncError::FolderNotDownloaded`, code `syncFolderNotDownloaded`). Un fichier non
      téléchargé de l'ancien dossier n'est couvert que par un exemplaire du nouveau qui se lit et le couvre selon
      les règles ci-dessous. Les fichiers qui arrêtent le retrait sont rangés par raison (`Missing`) : « pas
      téléchargés » d'abord, sinon `FolderAhead` comme avant ;
    - **coût** : un coffre sain n'est pas lu davantage, les zéros se reconnaissent sur les octets déjà lus
      (`placeholder::Zeros`). Les seules lectures de plus (`placeholder::probe`, les premiers octets d'un fichier
      sain) visent l'exemplaire du nouveau dossier que la complétion s'apprête à **remplacer**, celui que le
      premier contrôle d'un retrait tiendrait pour plus récent **sur sa seule date** (fiche, espaces, clés,
      retraits, en-tête, fichiers inconnus), et les fichiers qui arrêtent déjà une copie ou un retrait, pour dire
      pourquoi. Mesures dans [PERFORMANCE.md](PERFORMANCE.md).
  - **Ancien dossier** : jamais retiré d'office. Les réglages le retiennent (`previousFolder`) s'il contient ce
    coffre au moment de la bascule, et l'interface propose de le garder ou de le supprimer, après confirmation.
    `remove_vault` refuse si le nouveau dossier n'est pas ce coffre relu avec la clé, ou si l'ancien contient un
    fichier que le nouveau n'a pas au moins aussi récent (`uncovered_files`, `covered`). « Plus récent » se lit
    selon la nature du fichier :
    - **pièce jointe** : l'exemplaire du nouveau dossier **se déchiffre** et porte bien ce nom. Sa taille ne
      prouve rien : elle est nommée par son identifiant, pas par son contenu, et un exemplaire abîmé garde sa
      taille. Chaque pièce jointe du nouveau dossier est donc relue en entier avant le retrait. S'il a été lu
      et **refusé** (abîmé) et que celui de l'ancien se déchiffre, il est **réparé** (copie déchiffrée à son
      tour, puis renommage), le retrait se poursuit et l'interface le dit ; un exemplaire qui n'a pas pu être
      lu (droits, fichier « à la demande ») n'est pas remplacé, le retrait refuse. Sans la réparation, un exemplaire abîmé à la même taille, que la
      complétion ne relit pas et que son auteur ne republie pas (le nom est déjà là), interdirait pour toujours
      le retrait de l'ancien dossier ;
    - **version de page** : le compteur de versions de son auteur, lu dans les deux fichiers. Il ne fait que
      croître, d'un dossier à l'autre comme d'une écriture à l'autre ; les dates n'y entrent pas (deux supports ne tiennent pas la même heure, un volume FAT garde l'heure locale). Un exemplaire du nouveau dossier qui ne s'ouvre pas ne couvre rien, quelle que soit sa date : seul son double exact le couvre ; de même pour une **version nommée**, qui doit en outre être celle de son chemin (même version, même page : `version_opens`), une autre rangée sous ce nom ne couvrant rien. (À la complétion, un tel exemplaire n'est pas remplacé s'il porte une date plus récente ; plus ancien, il l'est par celui, lisible, du dossier courant.) ;
    - **fichier du journal** : son **contenu**, jamais son numéro ni sa date. Il est couvert si ce qu'un
      lecteur lit dans les journaux du nouveau dossier, tous appareils confondus, l'inclut déjà (le fusionner
      n'y change rien), qu'un fichier du même nom s'y trouve ou non ; ce qui suit un trou du nouveau dossier
      n'y est pas « présent ». **Refusé** dans l'ancien dossier (on le quitte parce qu'il est abîmé), il est
      couvert par l'exemplaire que le nouveau a sous ce nom, si un lecteur l'y lit, dans la même suite (tous
      les autres fichiers communs aux deux journaux sont identiques). **Pas lu** (droits, fichier « à la
      demande »), seul un exemplaire identique octet pour octet le couvre. Sinon le retrait refuse, et le
      message dit les deux causes possibles (un appareil y écrit encore, un fichier manque ou ne se lit pas)
      et l'issue : relier les autres appareils, ou garder le dossier et le supprimer à la main ;
    - **le reste** (versions nommées, fichiers de l'appareil, fichiers inconnus, page illisible) :
      présent dans le nouveau dossier, et à dates nettement différentes, la plus récente ; à dates proches (deux
      secondes, la précision d'un volume FAT) ou illisibles, seul un contenu identique compte, comparé en flux
      par morceaux de 64 Kio, sans charger les fichiers.

    Chaque fichier est contrôlé trois fois : au parcours ; une fois l'en-tête mis de côté, tous ensemble, avant le
    premier retrait (un appareil qui écrivait encore pendant le parcours arrête tout sans que rien soit retiré) ;
    puis juste avant son retrait. L'en-tête est d'abord mis de côté sous un nom caché (`.inkoi-retrait.json`) : le
    dossier n'est plus un coffre pour personne pendant le retrait. Un retrait qui **échoue** sans avoir tout retiré
    (fichier réécrit entre-temps, `FolderAhead` ; support retiré ; annulation ; premier contrôle refusé d'un retrait
    repris) **rend l'en-tête** sous son nom (`restore_header`) : un appareil qui écrit encore dans ce dossier le
    retrouve, au lieu de « dossier introuvable ». Seul un arrêt brutal le laisse de côté : le retrait se reconnaît
    (`removal_started`) et reprend à la demande suivante, et **« Le garder »** (`sync_old_folder`, `forget`) rend
    l'en-tête, sous le verrou des passages, avant de cesser de proposer le dossier. Un en-tête déjà là n'est jamais
    remplacé (celui mis de côté est seulement retiré) ;
    les dossiers de service des outils de synchronisation restent. Ancien dossier introuvable (lecteur débranché,
    déjà supprimé) : `syncOldFolderMissing`, il n'est ni retiré ni oublié en silence. Deux chemins qui désignent
    le même dossier (casse différente sur un volume qui n'en tient pas compte) sont reconnus par leur identité
    dans le système de fichiers, sous Unix : un coffre n'est jamais « l'ancien dossier » de lui-même.

  - **Limites connues** : entre le dernier contrôle d'un fichier et son renommage dans la destination, un autre
    appareil peut y poser un fichier du même nom, que le renommage remplace (fenêtre d'un appel système ; le
    réalignement republie alors ce que cet appareil sait) ; deux montages du même partage réseau sont vus comme
    deux dossiers (`resolved` compare des chemins, et des identités de fichiers sous Unix seulement) ; une
    annulation demandée avant le début de la copie est perdue si la table des annulations est pleine de seize
    demandes restées sans copie ; une version nommée supprimée ici n'est pas supprimée chez les autres
    appareils, et sa liste (`sync.versionsDeleted`) ne se vide qu'en quittant le coffre : elle n'est pas bornée,
    et elle est relue et décodée pour chaque fichier de version lu ; une version reçue dont on a retiré le nom
    ici avant de la supprimer n'y est pas retenue, et peut revenir. Coût sur un gros coffre, sous le verrou
    des passages : `attachment_opens` charge chaque pièce jointe entière en mémoire, une à la fois, et la
    comparaison garde l'état de chaque document lu dans les journaux du nouveau dossier pendant tout le
    parcours (relu une fois par la complétion, deux fois par le retrait). Un fichier du journal abîmé sur place sans
    que sa taille ni sa date changent (altération du support) n'est vu qu'au premier passage dans un autre dossier,
    ou quand l'appareil réécrit dans ce journal (voir « Réparation à chaque passage »). La présence d'un en-tête et
    son renommage par `restore_header` se font en deux temps : un en-tête rapporté entre les deux par l'outil de
    synchronisation serait remplacé par celui mis de côté, du même coffre (rien ne se perd). Un retrait arrêté **pendant**
    les retraits (fichier réécrit dans l'intervalle d'un appel système, support retiré) rend l'en-tête d'un dossier
    dont une partie des fichiers est déjà partie (tous couverts par le nouveau) : un appareil qui y écrit encore et
    dont un journal a été vidé y reprend sa numérotation à 1, et les autres appareils restés là ne lisent plus ce
    qu'il y écrit ; rien n'est perdu (sa base le garde, et le changement de dossier le republie), mais il faut relier
    ces appareils au nouveau dossier. Le contrôle d'ensemble rend ce cas étroit. Un fichier refusé de l'ancien dossier, sans autre fichier commun à son
    journal dans les deux dossiers, est couvert par l'exemplaire lisible du nouveau sans que rien vérifie la
    suite : si le refus ne venait que d'un téléchargement en cours dans un dossier miroir, et que le nouveau
    dossier tient ce numéro d'une autre suite, le retrait ferait disparaître l'original (cas étroit).

  - **Réparation à chaque passage** (`engine::heal_journals`) : un passage ordinaire répare de même le journal de
    l'appareil pour un document quand il ne se lit plus d'un bout à l'autre (fichier abîmé ou perdu par l'outil de
    synchronisation, journal abîmé recopié tel quel par « Déplacer »), par le même instantané, sans rien remplacer.
    - **Contenu de l'instantané** : l'état local **réuni** à tout ce qui se lit encore du journal, fichier par fichier,
      au-delà du fichier refusé ou du trou aussi (`Journal::salvage`, mêmes contrôles qu'à la lecture). La base de
      l'appareil peut être en retard sur son propre journal (base restaurée d'une sauvegarde : l'identifiant d'appareil
      revient avec elle) ; ce qui se lit du journal est d'abord appliqué à la base (`apply_remote_doc`, la page est
      rendue comme changée), puis l'instantané est pris. Sans cela, le compactage suivant, qui lit le journal par
      l'instantané, ferait quitter le coffre à ce que seuls les fichiers dépassés portaient. Changer de dossier fait
      de même (`heal_own_journals`, pages changées annoncées à l'interface).
    - **Ce qui est relu** (relire chaque journal coûterait environ 500 ms pour 4 700 journaux, docs/PERFORMANCE.md) :
      à chaque passage, les journaux où l'appareil vient d'écrire et ceux dont la réparation a échoué au passage
      d'avant ; à la **revue**, au premier passage dans un dossier puis au plus une fois par heure, tous ceux dont la
      **liste des fichiers** (noms, tailles, dates : `Journal::listing_print`) a changé depuis la revue d'avant. Un
      passage sans changement ne parcourt aucun journal. Réglages locaux, jamais synchronisés : `sync.journalChecks`
      (dossier, date de la revue, empreinte par document), écrit seulement à la revue ; `sync.journalPending`
      (réparations en échec), écrit seulement quand il change. La liste plutôt que la date du dossier : celle-ci ne
      change pas de façon fiable sur un volume FAT (clé USB).
    - **Échec de la réparation** (dossier en lecture seule, clé verrouillée, erreur de la base) : il n'arrête pas
      la réparation des autres journaux ni la réception de ce que les autres appareils ont écrit ; il est compté
      (`journalsUnhealed`, affiché dans les réglages) et retenté au passage suivant. Une page déjà rattrapée sur le
      journal avant l'échec (base restaurée) est tout de même annoncée à l'interface. Une erreur `Poisoned` (verrou de
      la base empoisonné) n'est pas un échec de réparation : elle arrête le passage. Réserve : dans un dossier en
      lecture seule, un passage où l'appareil a quelque chose à publier s'arrête déjà à l'écriture de la mise à jour
      (`journal.append`), avant la réparation (comme sur la version d'avant). Un document sans état à poser (en
      attente de son journal, page absente) est revu à la revue suivante.
    - **Format plus récent** : un fichier d'un format plus récent au-delà de l'arrêt de la lecture bloque la
      réparation (`Healing::Newer`, compté dans `newer` comme à la lecture) ; rien n'est posé ni compacté dans ce
      journal tant que cette version ne sait pas le lire. Un fichier plus récent avant l'arrêt n'empêche pas la
      réparation : l'instantané prend son format. Un fichier plus récent laissé sous un instantané (journal qui se
      lit d'un bout à l'autre) est dit (`Healing::ReadsPastNewer`, compté dans `newer` à chaque passage qui réécrit
      ce document, une fois chez un lecteur) sans bloquer le compactage ni être supprimé ; la revue ne relit pas ce
      journal tant que sa liste ne change pas.
    - **Rien n'est effacé sans avoir été lu** : le compactage ne supprime que les fichiers que sa lecture a lus. Un
      fichier refusé, ou illisible à l'instant (droits retirés, support), reste dans le dossier pour toujours s'il ne
      redevient pas lisible ; le journal se compacte autour de lui et reste borné. Les fichiers laissés en place sous
      un instantané de réparation sont lus après lui (`walk_log`) ; un fichier redevenu lisible rend ce qu'il porte.
      Leur format compte dans celui de l'instantané du compactage qui les reprend. Coût : un déchiffrement de plus
      par fichier laissé, à chaque lecture de ce journal ; `Journal::reads_through` vérifie en plus que ces fichiers
      n'apportent rien que la suite n'ait déjà, en deux chargements du document quel que soit leur nombre (l'état de
      la suite, puis le même avec tous ces fichiers appliqués d'un coup). Après une réparation, les fichiers qui
      suivaient le défaut restent ainsi sous l'instantané jusqu'au compactage suivant : chaque passage qui réécrit ce
      document paie ce coût (docs/PERFORMANCE.md). Un fichier en attente d'une dépendance refusée (mise à jour Yjs
      incomplète) ne fait réparer qu'une fois.
    - **Limites** : un fichier abîmé ou perdu dans un journal où l'appareil n'écrit pas est réparé à la revue
      suivante (au plus une heure après), pas au passage même. Un fichier réécrit à la même taille dans la même
      tranche de deux secondes sur un volume FAT (dates à deux secondes près) garde la même empreinte : il n'est vu
      que quand l'appareil réécrit dans ce journal ou au premier passage dans un autre dossier. Un fichier redevenu
      lisible sous un instantané n'atteint tout de suite qu'un appareil neuf et son auteur : un lecteur déjà passé ne
      le relit pas, il en reçoit le contenu par une réparation de l'auteur, quand celui-ci réécrit ce document ou à
      la revue si la liste des fichiers a changé (des droits rendus ou un fichier « à la demande » enfin téléchargé
      ne changent ni la taille ni la date). Un lecteur qui dépasse un fichier d'un format plus récent laissé sous un
      instantané le compte une fois et n'y revient pas, même mis à jour. La revue d'après une
      grosse publication relit tous les journaux écrits depuis la précédente (le passage qui publie ne retient pas
      leur empreinte, pour ne pas réécrire le réglage à chaque modification). Une base restaurée d'une sauvegarde
      dont le journal se lit d'un bout à l'autre ne rattrape pas ce que son propre journal porte au-delà de la
      sauvegarde : rien ne le répare, et l'appareil ne relit pas son propre journal (comme sur la version d'avant) ;
      ce qu'il écrit ensuite se fusionne chez les autres sans rien perdre, mais sa base reste en retard sur ces
      pages jusqu'à une nouvelle écriture de leur part.
  - **Verrou** : `sync_relocate` et le retrait de l'ancien dossier prennent le verrou des passages
    (`SyncHandle::idle`, comme le compactage de la base) : refusés pendant un passage (`syncBusy`), et un passage
    demandé entre-temps attend. Hors du fil de l'interface ; avancement par l'événement
    `inkoi://sync-relocate-progress`, annulation par `sync_relocate_cancel` (une demande arrivée avant le début
    de la copie est retenue). Aucun chemin ne vient de l'interface : la destination se choisit dans le dialogue
    natif et reste derrière un jeton, comme pour `sync_connect`. La connexion et la déconnexion ne prennent pas ce
    verrou : la bascule vérifie donc que l'appareil est toujours relié à ce coffre sous le même identifiant.
  - **Autres appareils** : tant qu'ils ne sont pas reliés au nouveau dossier, ils continuent dans l'ancien. Les
    réglages y proposent toujours « Changer de dossier… », coffre ouvert ou verrouillé, qui suit le chemin ci-dessus.
    Si l'ancien dossier disparaît, le passage échoue par `syncFolderMissing`, que le coffre ait déjà été ouvert ou
    non, et un avertissement porte le même bouton. Rejoindre un **autre** coffre passe par la déconnexion.
  - **Limites connues** : une version nommée reçue d'un autre
    appareil n'est pas republiée par celui qui l'a reçue (règle d'avant ce lot) ; elle ne rejoint une copie
    ancienne que par la complétion, ou par son auteur. Un dossier copié sans garder les dates (copie à la main)
    fait relire les versions nommées : un nom donné ici reprend celui de l'auteur (une version supprimée ici,
    elle, ne revient pas). Une pièce jointe retirée depuis peut revenir dans le dossier par la
    complétion (les autres appareils ne la téléchargent pas si rien ne la cite). Entre le dernier contrôle d'un
    fichier et son retrait ou son remplacement, une écriture par un autre appareil passerait inaperçue :
    l'intervalle est d'un fichier, il ne se ferme pas tout à fait sur un dossier que d'autres peuvent écrire.
    Deux copies lancées en même temps vers le même dossier parent, depuis deux appareils : la seconde retire le
    dossier d'attente de la première, qui échoue sans rien mettre en place. Le titre du dialogue natif est celui
    du système.
  - **Essais** : `crates/inkoi-sync/tests/relocate.rs` (rien n'est republié, ni appareil en double ; arrêt brutal à
    chaque étape ; copie reprise avec la phrase secrète ; autre coffre refusé ; place libre ; support retiré et
    annulation ; contrôle contre la source ; lien symbolique ; mise en place interrompue ; copie ancienne avec et
    sans l'ancien dossier, pages et journal ; tolérance de deux secondes ; ancien dossier ; journal réparé qui se
    compacte de nouveau ; réparation au passage ordinaire et après « Déplacer » ; recopie arrêtée au premier fichier
    laissé de côté ; en-tête rendu après un retrait arrêté ; version nommée d'un autre nom), les essais du module
    `journal` (fichier refusé couvert par un instantané, format plus récent avant un trou, format de l'instantané de
    réparation) et `src-tauri/src/sync.rs` (bascule, arrêt brutal vu du relancement, refus pendant un passage, coffre
    verrouillé, annulation précoce, ancien dossier introuvable, « Le garder » qui rend l'en-tête d'un retrait
    commencé, trousseau simulé).
- **Un dossier par appareil** : un appareil n'écrit que dans le sien, le client de synchronisation ne voit donc jamais
  deux appareils modifier le même fichier (pas de « copie en conflit » OneDrive). Écritures atomiques (fichier
  temporaire puis renommage) ; un fichier incomplet échoue au déchiffrement et sera relu au passage suivant.
- **Un dossier gardé en entier sur chaque appareil** (#659, `crates/inkoi-sync/src/placeholder.rs`) : un client de
  synchronisation réglé « à la demande » crée les fichiers des autres appareils à leur taille, sans leur contenu (rien
  que des zéros), et une lecture par un programme ne le télécharge pas toujours. Inkoi ne le demande pas au système
  (API propres à chaque client) : il refuse ces fichiers comme les illisibles (relus au passage suivant, curseurs
  arrêtés devant eux, aucune écriture de rattrapage ; la réparation des pages touchées par #635 attend), mais les
  compte à part (`SyncReport::not_downloaded`) et le dit : comptes du dernier passage et avis dans Réglages ›
  Synchronisation, point d'avertissement et titre de l'indicateur. Un fichier illisible (abîmé, tronqué, vide) l'est
  toujours, et son compte s'affiche aussi. Un autre appareil dont la fiche `device.enc` ne se lit pas est montré
  « pas encore lu » (`SyncReport::unread_devices`), au lieu de disparaître de la liste. La reconnaissance ne se fait
  que sur un fichier déjà refusé, sur les octets lus (zéros) ou, si la lecture a échoué, sur les métadonnées (drapeau
  `SF_DATALESS` de macOS, attributs hors ligne et de rappel de Windows) : un coffre sain ne lit rien de plus.
  Lectures concernées : journaux (`Journal::read_file`), versions de pages et fiches (`scan_remote`), espaces, clés du
  journal intime, listes de retraits, versions nommées, pièces jointes (union et téléchargement des fichiers listés).
  Les espaces, les clés du journal intime et les listes de retraits qui ne se lisent pas sont comptés parmi les
  fichiers illisibles comme les autres (#662 ; une entrée de `devices/` qui n'est pas un dossier n'a aucun de ces
  fichiers : rien n'est compté pour elle). Le déplacement du coffre les reconnaît aussi (#662, « Fichiers non
  téléchargés » plus bas) : un fichier fait de zéros y est « pas lu », jamais « refusé ». `absorb_journals` les
  compte toujours parmi ce qui n'a pas pu être lu, et les dit aussi à part (`Absorbed::not_downloaded`).
- **Versions** : chaque version de page porte un vecteur de versions (un compteur par appareil, compteur réservé avant
  écriture). Une page modifiée sur deux appareils entre deux passages donne deux versions parallèles : la gagnante est
  choisie de façon déterministe (page existante > suppression, puis modification la plus récente, puis empreinte), la
  perdante devient une page « (version en conflit) » dont l'identifiant dérive de la version, et une version de fusion
  est publiée. Tous les appareils convergent sans ping-pong, même s'ils résolvent le même conflit en parallèle.
  Une différence de titre ou de place seule ne crée pas de copie.
- **Métadonnées** (#86) : chaque version porte aussi la ligne `page_meta` de la page (épinglée, étiquettes, apparence :
  couvertures, réglages des dossiers). Elles entrent dans l'empreinte seulement si elles diffèrent des valeurs par
  défaut (une page sans métadonnées garde son empreinte d'avant). Un changement de métadonnées ne touche pas
  `updated_at` (le tri « récents » ne bouge pas) : `update_page_meta` vide le `updated_at` de `sync_pages` pour que le
  passage suivant réexamine la page. Une version écrite avant #86 n'a pas de métadonnées : celles de l'appareil sont
  gardées. Deux changements parallèles de métadonnées seules se départagent comme deux versions (pas de copie de
  conflit), l'un des deux est donc perdu ; une fusion champ par champ viendra avec la synchronisation par bloc.
- **Formats** (#94) : chaque version porte `format` (`RECORD_FORMAT`, 1 ; absent des versions d'avant). Une version d'un
  format plus récent n'est ni lue ni remplacée : elle est comptée dans `SyncReport.newer` (« en attente de mise à
  jour » dans les réglages). Le type et le schéma d'une page voyagent avec elle ; le schéma n'entre dans l'empreinte
  qu'au-delà de 1 (les empreintes d'avant ne changent pas). Un fichier du journal porte lui aussi son format : 1,
  2 pour les mises à jour et les instantanés d'un document au schéma 2 (ADR 0020 §7), ou 3 pour ceux de tous les
  états d'un carnet au schéma 3, le carnet et chacune de ses pages (ADR 0022 §4 ; `ydoc::update_format` dans le
  cœur, `JOURNAL_FORMAT` dans `inkoi-sync`). Le format se décide à l'écriture de chaque fichier, d'après le
  schéma de la page : un appareil à jour qui a fusionné l'image d'un autre n'écrit plus ce document au format 1.
  Une version d'avant arrête la lecture de ce journal devant lui et le compte aussi dans `newer` ; elle garde du
  document une copie figée, encore modifiable, dont les saisies fusionnent chez les autres.
- **Journal Yjs** (coffre v2, ADR 0005, #100, `journal.rs`) : par appareil et par document, des mises à jour Yjs
  chiffrées et numérotées, compactées en instantanés au-delà de 64 mises à jour ou 256 Kio (l'instantané est écrit
  avant toute suppression). La lecture suit des curseurs gardés par l'appelant, s'arrête au premier trou ou fichier
  illisible et repart d'un instantané quand les mises à jour attendues ont été compactées. Chaque passage lit d'abord
  les journaux des autres appareils (curseurs dans le réglage `sync.docCursors`), puis publie les modifications des
  documents d'ici (#101, ci-dessous).
- **Format du coffre** (#102) : 2 depuis les documents en Yjs. Le premier appareil à jour qui synchronise un coffre au
  format 1 le migre : passage ordinaire, amorce de chaque document (un à la fois, la base n'est pas bloquée), en-tête
  réécrit au format 2, second passage qui publie. Les versions d'avant ne savent plus vérifier le texte de contrôle :
  elles s'arrêtent et demandent la mise à jour (détail dans [SYNC-FORMAT.md](SYNC-FORMAT.md)).
- **Documents en Yjs** (#101) : la version d'un document tenu en Yjs porte `yjs: true`. Son contenu n'entre plus dans
  les empreintes (il fusionne par le journal) : deux modifications parallèles ne font plus de copie, et la version
  gagnante n'apporte que le titre, la place et les métadonnées, le contenu restant celui de l'état Yjs d'ici. Une
  version plus ancienne (appareil pas encore à jour, sans `yjs`) n'écrase jamais un document tenu en Yjs : son contenu,
  s'il diffère, devient une copie. Une page reçue d'un appareil qui l'édite en Yjs, avant son journal, attend celui-ci
  en lecture seule (l'amorcer ici dupliquerait son texte à la fusion).
- **Schéma et synchronisation** (ADR 0020 §7, détail dans [SYNC-FORMAT.md](SYNC-FORMAT.md) § 4) : entre versions
  concurrentes, le schéma se fusionne au plus grand des têtes du même type, et deux versions au même contenu ne
  font pas de copie. Le cœur ne l'écrit jamais plus petit que celui en base ; quand il garde plus que la version
  appliquée, la page est réexaminée au passage suivant, qui la publie telle qu'elle est. Le schéma d'un document
  tenu en Yjs n'entre pas dans son empreinte : la première image ne publie pas de version de page, donc ne
  défait pas un renommage concurrent. L'état Yjs d'un document dont la page est absente (corbeille, coffre
  remplacé) n'est pas publié : son format se lit sur la page (tests `attachment_image_schema.rs`).
- **Suppressions** : version « supprimée » ; une modification l'emporte sur une suppression parallèle. Les sous-pages
  encore présentes d'une page supprimée ailleurs remontent d'un niveau.
- **État local** (migration n° 3) : `sync_pages` (vecteur et empreinte de la dernière version échangée, `updated_at`
  pour repérer vite les pages modifiées) et `sync_files` (date et taille des fichiers distants déjà lus).
- **Déroulé d'un passage** : lecture des fichiers distants sans verrou, état local (verrou), plan (fonction pure),
  écriture des fichiers, puis application en transaction des pages qui n'ont pas changé entre-temps (les autres
  attendent le passage suivant).
- **Interface** (`store/sync.ts`) : passage au démarrage, chaque minute, au retour sur la fenêtre et 10 s après une
  modification. Les sauvegardes retardées des éditeurs partent d'abord (`flushPendingSaves`), puis les pages reçues
  sont rechargées. Une sauvegarde faite sur une version remplacée entre-temps (`usePageSaver`) n'écrase rien : elle
  devient une page « (modifications locales) ».
- Après un passage qui a changé des pages, les métadonnées sont relues (`useLibrary.load`).
- Limites actuelles : fusion bloc par bloc pour les documents seulement (carnets, diagrammes et bases à la page,
  phases 4 à 7), pièces jointes jamais supprimées du coffre, réglages (thème, connecteurs) propres à chaque appareil,
  pas de changement de phrase secrète, copie du coffre seulement à la demande.

### Documents en Yjs (ADR 0005, #101)

L'état d'un document à blocs est un `Y.Doc`, au même format binaire dans l'éditeur (`yjs`, extension `Collaboration`
de TipTap et `@tiptap/y-tiptap`) et dans le cœur (`yrs`, `crates/inkoi-core/src/ydoc.rs`). Le JSON ProseMirror reste
le contenu de la page : l'index, les relations, les tâches, la recherche et les exports le lisent comme avant.

- **Forme** (celle de `y-tiptap`) : fragment XML `default` ; un nœud est un élément XML (nom = type, attributs non
  nuls) ; des nœuds texte consécutifs forment un texte XML dont les attributs de mise en forme sont les marques.
  Les attributs du nœud racine (décorations de la page, #91), que `y-tiptap` ne synchronise pas, sont dans la carte
  `docAttrs` (`DocAttrsSync` de `src/features/editor/collab.ts`, Ctrl+Z compris).
- **JSON dérivé** (`ydoc::to_json`, `yDocToJson`) : celui de `yXmlFragmentToProsemirrorJSON`, marques triées. Il ne
  diffère de celui de l'éditeur que par les attributs nuls absents et l'ordre des marques (`normalize`, `normalizePm`
  les effacent) ; index, tâches, liens et exports en donnent le même résultat (tests). Suite de cas partagée
  `crates/inkoi-core/tests/fixtures/ydoc_cases.json` : le cœur lit les `Y.Doc` écrits par `y-tiptap`, l'éditeur
  lit les amorces écrites par `yrs` (`INKOI_BLESS=1` dans `src/features/editor/ydoc.test.ts` puis
  `tests/ydoc_cases.rs`).
- **Amorce** : un document sans état en reçoit un à sa première ouverture (`pages_doc_state`), construit depuis son
  JSON avec un identifiant de client dérivé de la page et du contenu : deux appareils qui amorcent la même page au
  même contenu produisent les mêmes éléments, que Yjs ne duplique pas.
- **Stockage** (migration n° 11) : `doc_states` (état, ce que le coffre en a déjà, compteur à publier, attente du
  journal) et `doc_pending` (mises à jour de l'éditeur ajoutées à la suite, regroupées par 64 : un enregistrement
  n'écrit que quelques octets en plus du JSON). Aucune clé étrangère : l'état survit à sa page, à la corbeille
  comme après une suppression reçue, pour le cas où elle revient. Il ne part avec une page supprimée pour de bon
  (`drop_deleted_pages_data`, à côté de ses versions) que sur un appareil qui n'a rien échangé avec un coffre
  depuis sa dernière connexion ; la règle et ses raisons sont dans [SYNC-FORMAT.md](SYNC-FORMAT.md) § 5.
- **Page reçue avant son journal** (#646, [SYNC-FORMAT.md](SYNC-FORMAT.md) § 4 et § 5 « Carnets ») : document,
  carnet ou diagramme dont la version est `yjs` et qui n'a pas d'état ici (`doc_states.awaiting`), ou page d'un
  carnet que `nbOrder` cite sans état. Elle se lit et ne s'écrit qu'à l'arrivée du journal : un état ne s'aligne
  jamais sur une page qui ne l'a pas absorbé.
  - **Cœur** : `update_page_inner` refuse toute écriture de son contenu (`CoreError::AwaitingJournal`, code
    `awaitingJournal`), demandée ou tirée de l'état : aucun chemin n'en tire une d'un état qui attend, vide, et
    elle effacerait la page. Pour un carnet, `reconcile_notebook_states` garde dans l'ordre les pages qui attendent
    (`keep_waiting`), n'amorce rien à leur place, refuse une écriture demandée qui les touche et laisse telle
    quelle une écriture venue d'ailleurs (`asked`). Seules les pages touchées sont lues : l'ordre du carnet n'est
    décodé que si l'une d'elles n'a pas d'état. Réimports Notion et Craft : la page est passée, gardée.
  - **Interface** : `pages_awaiting` (`SqliteStore::awaits_journal` : la page, ou une page de son carnet, attend ;
    une ligne par page de l'ordre, jamais les tracés) met les éditeurs de carnet et de diagramme en lecture seule
    avec un avis, relu à chaque révision de la page. `DocumentEditor` le lit dans `pages_doc_state`. Un
    enregistrement refusé le dit (`usePageSaver`) ; la transcription automatique attend le passage suivant.
  - **Synchronisation** : `pull_docs` annonce la page (le carnet pour l'une de ses pages) dès que son journal
    arrive, même si le contenu ne change pas ; l'éditeur se relit et repasse en écriture.
  - **Copie modifiable** (#649) : l'attente peut ne jamais finir (appareil d'origine perdu, journal jamais copié
    ou illisible). L'avis des trois éditeurs (`AwaitingJournalNotice`, `features/sync/`, classe `.page-notice`)
    offre « Faire une copie modifiable » : `pages_copy_awaiting` (`SqliteStore::copy_awaiting_page`,
    `awaiting_copy.rs`) crée en une transaction une page sœur neuve juste après l'original (même parent, même
    espace, `position_after` de « Restaurer comme copie »), avec le contenu présent ici, l'icône, la couverture,
    les étiquettes, l'apparence et la description, par le chemin d'écriture habituel (index, liens, tâches, pages
    du carnet ; images et PDF par leur référence). La copie n'a pas d'état Yjs : elle le reçoit comme toute page
    créée ici, avec ses propres clients ; l'original n'est pas touché (contenu, état, attente) et se rouvre à
    l'arrivée de son journal. Pour un carnet, la copie porte les pages présentes ici, dans l'ordre connu, et
    `missingPages` compte celles que `nbOrder` cite sans qu'elles soient ici (0 pour un carnet attendu en
    entier : son ordre n'est pas connu). Refus : page qui n'attend pas (`notAwaitingJournal`, il y a la
    duplication), entrée scellée du journal (même code : elle n'a jamais d'état Yjs, et sa copie sortirait du
    journal en clair), contenu d'une version plus récente (`readOnlyContent`). **Tableau blanc** (#653) : il se
    copie aussi, qu'il attende son enveloppe ou une région. La copie est un tableau créé ici, tenu en Yjs dès sa
    création, qui reprend ce qui est présent par le rangement en régions (`whiteboard_take`, le chemin de
    `whiteboards_write`) et non par `update_page`, qui refuserait ce qu'un tableau reçu peut porter (un objet
    sans identifiant) ; elle revient en page légère, et `missingPages` vaut toujours 0 (rien ne compte les
    régions d'un tableau). Son avis et son bouton viennent avec la vue (#620). Lever l'attente sur la page
    elle-même est écarté : l'amorce et le vrai journal auraient des clients différents, et le texte ou les
    tracés seraient doublés à son arrivée. Le cœur ne sait pas depuis quand une page attend (ni `doc_states` ni
    `sync_pages` ne gardent la date de réception) : l'avis ne le dit pas.
- **Éditeur** (`DocumentEditor.tsx`) : l'état est chargé avant l'éditeur ; chaque mise à jour Yjs part, regroupée
  toutes les 600 ms, avec le JSON de l'éditeur (`pages_save_doc`). Annuler et rétablir passent par Yjs.
  - **Aucune écriture n'échappe** (#635) : le `Y.Doc` est écouté dès sa création, avant que l'éditeur n'existe.
    L'éditeur y écrit déjà en se montant (paragraphe vide ajouté en fin de document par `trailingNode` quand
    l'état ne finit pas par un paragraphe : amorce du cœur, modèle, import), avant ses propres effets. Ces
    écritures attendent la première modification et partent avec elle : ouvrir une page sans la modifier
    n'enregistre rien (ni date, ni version, ni page à publier). Avant ce correctif, l'écouteur était posé dans un
    effet de l'éditeur : la première structure de son client Yjs (horloge 0) ne partait jamais. Yjs n'intègre les
    structures d'un client que dans l'ordre de ses horloges : à chaque réouverture, toutes les suivantes restaient
    en attente. Le cœur (yrs 0.28) est moins strict : une structure qui ne s'appuie, par ses voisins et son parent,
    que sur ce qu'il a (dégradé posé sur un titre existant) s'y intègre par-dessus le trou (`Skip`) ; n'y attendent
    que celles qui dépendent du paragraphe perdu (texte tapé dedans) et celles du même client qui les suivent. Le
    contenu de la page et ce que le cœur dérive de l'état montraient donc des modifications que l'éditeur rouvert
    ne montrait pas.
  - **Garde du cœur** : `save_doc` et `merge_doc_update` refusent une mise à jour qui suppose une structure ou une
    suppression qu'ils n'ont pas (`ydoc::lacks_dependency`, erreur `docUpdateIncomplete`), sans rien écrire. Ne
    sont jugées que les structures et suppressions nouvelles : ce que l'état garde déjà en attente (pages touchées
    avant le correctif) peut revenir dans un renvoi. L'état et les mises à jour en attente sont décodés, pas
    intégrés. La garde est plus stricte que yrs, à dessein, et alignée sur Yjs (continuité des horloges) : un essai
    d'intégration dans yrs (`has_missing_updates`) ne la remplace pas, il laisserait passer une écriture que
    l'éditeur ne montrerait pas. L'éditeur renvoie alors tout ce qu'il a de plus que l'état lu à l'ouverture
    (`Y.encodeStateAsUpdate` depuis ce vecteur d'état) ; un renvoi refusé à son tour est dit et la saisie reste à
    enregistrer, un enregistrement qui aboutit rouvre le droit au renvoi. Le moteur de démonstration fait le même
    contrôle (`lacksDependency`).
  - **Enregistrement en échec** (base occupée…) : comme une fusion en échec, la mise à jour reprend sa place en tête
    de ce qui reste à enregistrer, l'échec est dit (`describeError`) et l'enregistrement est retenté une fois, à la
    fermeture de l'éditeur au plus tard.
  - **Structures en attente** : Yjs et yrs les gardent en réencodant un état (`encode_state_as_update_v1` y fusionne
    `pending` et `pending_ds`) : regroupement par paquets (`apply`), écriture hors de l'éditeur (`replace_update`),
    fusion d'un autre appareil (`ymove::apply_remote`) ; le journal du coffre fusionne des mises à jour sans les
    intégrer. Une mise à jour reçue d'un autre appareil n'est jamais refusée : la dépendance qui lui manque peut
    arriver plus tard (trois appareils, journaux lus dans un autre ordre), et elle s'intègre alors partout.
  - **Pages touchées avant ce correctif, réparées une fois** (#638, `crates/inkoi-core/src/ygaps.rs`, complément du
    8 décembre 2026 à l'ADR 0005) : l'horloge 0 de chaque client touché est comblée par une structure effacée (GC)
    de longueur 1, `01 01 <client> 00 00 01 00` en v1, les mêmes octets sur tout appareil.
    - **Repérage** : une fois, au premier passage de synchronisation après la migration n° 31 (table `doc_gaps`,
      marqueur `core.docGapsScanned` écrit ensuite). L'état et les mises à jour en attente de chaque document sont décodés sans être
      intégrés, ceux de la corbeille compris ; seul le trou exact `[0, 1)` est la signature de #635. Une page qui a
      un autre trou est laissée telle quelle et comptée. Les pages repérées restent dans `doc_gaps` : les passages
      suivants n'y lisent qu'une table vide ou presque, plus aucun document. Une page à la corbeille attend son
      retour sans qu'aucun journal soit relu pour elle ; supprimée pour de bon, elle n'a plus rien à réparer.
    - **Clients de cet appareil seulement** : un trou d'un client étranger peut être une structure pas encore
      reçue, qu'un GC publié effacerait partout. Un client est d'ici s'il est dans `doc_clients` ou si aucun
      journal d'un autre appareil n'en porte de structure pour ce document (lu par `inkoi-sync`,
      `Journal::others_clients`) : l'écriture qui attend n'est jamais arrivée par le coffre. Un journal qui ne se
      lit pas jusqu'au bout fait attendre la page au passage suivant (ses journaux sont alors relus à chaque
      passage, pour elle seule) ; un client étranger la fait laisser telle quelle, comptée. Sans coffre, rien n'est
      jugé. **Limite** : un appareil qui tient le même trou republie à chaque envoi tout le client troué (le
      vecteur d'état d'un état troué ne compte pas ce client). Dès qu'un autre appareil a écrit dans une page
      touchée, son journal porte donc le client, et l'auteur lui-même le tient pour étranger : la page reste
      telle quelle partout, et c'est dit.
    - **Rien n'est effacé en silence** : ce qui dépend du paragraphe perdu (texte tapé dedans, bloc posé contre lui)
      serait effacé par le comblement, dans Yjs comme dans yrs. Avant le comblement, yrs le garde en attente ; une
      page où yrs garde quelque chose en attente est laissée telle quelle, et comptée. Son texte reste dans le
      contenu de la page.
    - **Écriture** : essai à blanc, sauvegarde de la base (`notylus-<date>-<n°>-before-gaps.db`), puis une
      transaction : version « Avant une réparation » de la page, état comblé (à publier, il part au même passage),
      contenu relu de l'état par le chemin d'une fusion reçue (index, tâches, relations, aperçus). Le compte rendu
      du passage le dit une fois (`docsRepaired`, `docsLeftAside`) ; l'interface en fait un message, dans les trois
      langues.
- **Contenu fusionné, contenu inconnu** (`src/features/editor/sharedContent.ts`) : Yjs fusionne sans connaître le
  schéma, et deux gestes valides faits chacun de son côté peuvent laisser ce que le schéma refuse (gras ici et code
  là sur le même texte, liste ou encadré vidé par deux suppressions, élément de liste qui ne commence plus par un
  paragraphe).
  - Ce qui se tolère sans risque est accepté par le schéma : le lien et le terme d'index se posent sur du code
    (ils portent un contenu, `markRules.ts`) ; une mise en colonnes reçue à une colonne ou à sept est acceptée
    telle quelle, alors qu'une modification faite sur l'appareil en garde de deux à six (`columnCount.ts`).
  - Le reste est **réparé à la lecture**, dans la projection du `Y.Doc` vers ProseMirror, par une règle
    déterministe qui ne déplace ni ne retire aucun contenu : le code l'emporte sur les marques d'apparence (règle
    `addToSet` de ProseMirror, le résultat de deux gestes faits l'un après l'autre) ; un conteneur reçoit le bloc
    vide qui lui manque.
  - Rien n'est écrit à l'ouverture : un bloc réparé rejoint le `Y.Doc` quand l'utilisateur le modifie
    (`y-tiptap` écrit le bloc entier, et une saisie retire alors du `Y.Doc` la marque d'apparence que l'autre
    appareil avait posée). Chaque appareil qui l'écrit garde son ajout (un bloc vide par appareil), sans
    va-et-vient. Le cœur garde le `Y.Doc` tel quel (cas partagé « marques fusionnées ») ; les exports
    et le livre montrent ce que montre l'éditeur.
  - Un contenu inconnu (nœud ou marque d'une version plus récente) met l'éditeur en lecture seule sans toucher au
    `Y.Doc` : la garde de `sharedContent.ts` refuse toute transaction locale (commande, `dispatch`, annulation) ;
    seules passent celles qui appliquent le `Y.Doc` (`isChangeOrigin` de `y-tiptap`, attributs du nœud racine de
    `DocAttrsSync`). La projection, `onInvalidContent` et le contrôle de `Collaboration` la verrouillent par le même
    chemin ; une insertion faite sur l'appareil que le schéma refuse n'écrit rien, ne verrouille rien et est
    seulement signalée. Une marque
    inconnue est masquée, son texte reste affiché ; un nœud inconnu n'est pas affiché. L'avertissement nomme
    l'un ou l'autre et dit que rien n'est perdu. Sans `onInvalidContent`, `y-tiptap` 3.3 effaçait du document
    partagé tout élément qu'il ne savait pas construire ; un appareil resté sur une version d'avant ce correctif
    le fait encore.
  - **Exposant et indice** (PR 529, `textMarks.ts`) : le schéma les tolère ensemble, sans exclusion ; poser l'un
    retire l'autre par les commandes. Deux appareils qui posent l'un ici et l'autre là laissent un texte qui porte
    les deux : la réparation (`compatibleMarks`) n'y touche pas, la page reste modifiable, les deux boutons sont
    enfoncés et un clic n'en laisse qu'un ; les exports et le livre écrivent l'exposant seul. Ce sont des marques
    d'apparence (`CODE_EXCLUDES`, `markRules.ts`) : avec du code, le code l'emporte sur eux comme sur le gras.
  - **Appareil resté sur une version d'avant** : ce sont deux marques nouvelles. Une version qui a la garde
    ci-dessus mais pas ces marques ouvre une page qui en porte en lecture seule, le texte affiché sans exposant
    ni indice, `Y.Doc` intact. Une version plus ancienne encore, sans `onInvalidContent`, effacerait du `Y.Doc`
    le paragraphe entier, et l'effacement se synchroniserait : avant d'utiliser exposant ou indice sur un
    appareil, mettre à jour tous les appareils qui partagent ce coffre.
  - **Dégradés du texte et du surlignage** (`paint.ts`) : pas une marque nouvelle, justement pour ce qui précède, mais un
    attribut `gradient` de `textStyle` et de `highlight`, à côté de `color`, qui garde la première couleur. Une version
    d'avant ouvre la page en écriture et affiche cette couleur ; l'ouvrir n'y change rien, modifier un paragraphe y
    retire ses dégradés (la couleur reste), sur tous les appareils. Le fond d'un bloc tient dans `background` : une
    version d'avant l'affiche en gris et le garde. La valeur est une chaîne (`sunset`, `45 #0055ff #ff00aa`) et non un
    objet : Yjs compare les attributs par `===`. `readGradient` (`theme/gradients.ts`) valide tout ce qui est lu.
- **Écritures hors de l'éditeur** (agenda, modèles, IA, archive, corbeille) : `update_page` et `import_page` amènent
  l'état Yjs au nouveau contenu en ne remplaçant que les blocs changés (comparés sur le JSON d'avant, sans dériver tout
  le document) ; une modification faite ailleurs dans un autre bloc est gardée à la fusion. Cet alignement suppose
  que la page écrite a absorbé son état : c'est pourquoi une page qui revient de la corbeille le rejoint d'abord
  (voir « Corbeille »), sans quoi sa première écriture retirerait chez tous ce qu'il a reçu entre-temps.
- **Blocs déplacés** (#592, complément de l'ADR 0005) : déplacer un bloc, pour Yjs, c'est le supprimer et le réécrire
  ailleurs ; ce qu'un autre appareil y tape au même moment resterait dans l'élément supprimé. Deux moitiés, la même
  règle des deux côtés, tenue par une suite de cas rejouée par l'éditeur et par le cœur
  (`crates/inkoi-core/tests/fixtures/ymove_cases.json` ; un cas « tardif » y est rejoué d'un coup puis en deux
  temps, le retrait après le déplacement, et un cas « en file » une mise à jour à la fois, comme le journal du
  coffre ; chaque cas compare aussi le nombre de témoins de retrait au repos ; les fusions de suites à trois
  appareils y sont rejouées une à une, depuis l'état relu par yrs et depuis l'état brut d'un éditeur ouvert) et
  par une table de lecture des entrées et des témoins (`ymove_entries.json`) :
  - **registre** : la carte `moves` du `Y.Doc`, une entrée par déplacement (clé : `<source>/<client>:<début>`, le
    type dont le contenu part puis l'écriture qui le déplace ; valeur : `to`, `by`, `known` et, pour un texte, `src`,
    la provenance de chaque caractère de la copie). Deux déplacements du même type ne s'écrasent jamais. L'éditeur
    l'écrit après chaque transaction locale (`features/editor/blockMoves.ts`, `recordMoves` : types supprimés et
    créés de même contenu, descendants compris, et textes que `y-tiptap` réécrit sur place entre deux voisins) ; le
    cœur l'écrit pour les blocs qu'une écriture hors de l'éditeur fait vraiment changer de place (`replace_update`,
    `plan_blocks`, `ymove::record`) : un bloc resté identique à sa place relative garde son élément et n'entre pas
    au registre, qui ne grossit donc pas d'une écriture à l'autre. Une entrée abîmée est lue de la même façon des
    deux côtés (`readEntry`, `entry_of` : identifiants en chiffres et bornés, entrée ignorée, `known` lu comme
    inconnu ou provenance écartée selon ce qui est illisible), sans calcul qui puisse déborder ;
  - **report** : `apply_remote_doc` passe par `ymove::apply_remote`. L'état qu'elle reçoit est celui que le cœur
    garde, réencodé par yrs (le contenu supprimé y est nettoyé) ; un état encodé sans nettoyage (celui d'un éditeur
    ouvert, dont l'historique garde les conteneurs supprimés) donne la même fusion : ce qu'elle relit de l'état
    d'avant, elle le relit nettoyé. Les deux moitiés lisent le registre en clés triées et les sources dans l'ordre
    de leurs identifiants. Le registre n'est lu que si la mise à jour
    reçue lui apporte une entrée (les clés arrivées sont relevées pendant la fusion) : une frappe se fusionne sans
    le parcourir (il pèse dans l'état comme tout contenu, une soixantaine d'octets par entrée). Quand un déplacement arrive pour un type encore en vie ici, ce que cet
    appareil y avait écrit et que l'auteur du déplacement ne connaissait pas (`known`) est reporté dans le type qui
    le remplace ; le report compte comme une modification locale (`dirty`), publiée au passage suivant. Seul l'auteur
    d'une frappe la reporte, et seule la table locale `doc_clients` dit qui il est : clients Yjs des éditeurs de cet
    appareil et des écritures du cœur dans un document (`save_doc`, `merge_doc_update`, `reconcile_doc`, reports,
    images allégées ou posées). Le client d'une amorce (le même sur tous les appareils) et ceux des carnets et des
    diagrammes (sans registre) n'y sont pas. Ce que le coffre n'a pas encore (`shared`) ne dit rien : une frappe
    reçue d'un autre appareil n'y est plus dès que `shared` est vidé ou rebasé ;
  - **le même bloc déplacé des deux côtés** : deux entrées de la même source qu'aucune ne suit. Tout appareil qui
    les voit règle le doublon à la fusion, sans attendre l'auteur de l'exemplaire perdant : le gagnant est le même
    partout (plus grand client, puis écriture la plus tardive), chacun y reporte ce qu'il a écrit dans l'autre
    exemplaire (la provenance `src` dit, caractère par caractère, ce que le gagnant connaissait déjà), puis l'autre
    est retiré, avec l'élément de liste ou l'enveloppe qu'il laisserait vide. Dans le doute, les deux exemplaires
    restent : exemplaire perdant déplacé ou réécrit sur place depuis, bloc transformé d'un côté, texte réécrit sur
    place contre copie neuve, contenus différents passés par le même texte, provenance illisible ;
  - **un retrait ne laisse jamais un autre appareil sans report** : l'appareil qui retire un exemplaire écrit avec
    lui un témoin de retrait (clé `!source/client:horloge`), pour que le retrait n'arrive jamais sans rien au
    registre. Celui qui avait gardé l'exemplaire dans le doute revoit alors le doublon : sa frappe dans un texte
    seul en double rejoint le gagnant, et ce que l'exemplaire portait d'autre (frappe, contenu d'un autre bloc
    arrivé par une réécriture sur place) est reposé avec lui, à sa place (`restore`), puis noté au registre comme
    un déplacement de l'exemplaire retiré. Le doublon revient, rien n'est perdu ;
  - **conteneur remplacé ou retiré par l'autre appareil** : une liste que l'éditeur recrée pour y poser un
    élément est lue comme déplacée vers la neuve (ses enfants y sont partis, elle est du même type et de la même
    écriture ; sans enfant pour les relier, le conteneur du même type que la même écriture a posé tout contre
    l'ancien), et ce que cet appareil avait posé dans l'ancienne y est reporté ; un déplacement arrivé dans un
    conteneur déjà supprimé ici fait reposer sa source avec ce que cet appareil y avait écrit, et en entier si elle
    est l'exemplaire gagnant, réécrit, d'un bloc dont cet appareil a retiré le sien (`wonOver`, `won_over`, témoin
    lu par sa seule clé) ; une liste retirée
    avec l'exemplaire perdant par l'appareil qui la voyait vide est reposée, sans l'exemplaire, par celui qui y
    avait posé autre chose ; une frappe partie avec un autre déplacement d'un texte resté en place n'a pas été
    reportée, sa copie n'est pas retirée. Rien n'est reposé dans un conteneur que son auteur a supprimé ;
  - **élément d'un autre** : un élément écrit par un autre appareil, inconnu de l'auteur du déplacement, est
    reporté par son auteur ; s'il porte aussi une frappe ou un report de cet appareil, cet appareil le reporte
    aussi, en entier (son auteur, qui n'a peut-être pas encore reçu ce qui s'y est écrit, le reporterait sans). Le
    bloc peut rester en double ;
  - **coût** : les entrées d'une même source qu'aucune autre ne suit, et la première, se trouvent en un passage
    (par client, la plus grande horloge connue et la fin d'écriture la plus proche), sans comparer les entrées deux
    à deux.

  L'éditeur ne reçoit jamais de mise à jour d'un autre appareil pendant qu'il est ouvert (la page est rechargée) :
  son `rescueMoves` vaut pour les essais à deux éditeurs et pour une fusion en direct à venir. Une version d'avant
  ignore `moves` et la garde. Limites (détail et essais dans le complément de l'ADR 0005) : suppressions, mises en
  forme et attributs changés dans l'ancien élément ne sont pas reportés ; un déplacement reçu avant la mise à jour
  dont il dépend (trois appareils) perd la frappe ; annuler un déplacement après un report laisse la frappe où elle
  a été reportée ; une base copiée sur une seconde machine partage `doc_clients` et double le report ; une frappe
  d'avant la mise à jour, pas encore publiée, n'est pas reportée ; l'exemplaire gagnant supprimé par son auteur
  emporte le bloc (la suppression l'emporte), de même s'il est vidé au lieu d'être supprimé ; l'exemplaire gagnant
  déposé par son auteur dans un conteneur supprimé ici, après un doublon, revient même si son auteur le supprime
  ensuite, et il est perdu si c'est un élément de liste ; une frappe reportée, puis le bloc joint au précédent par
  l'auteur du déplacement, est perdue, de même qu'une frappe entre deux voisins échangés sur place puis remis quand
  chaque appareil en dépose un ailleurs ; un bloc dont la source
  est reposée avec une frappe, ou dont l'élément part avec un conteneur recréé alors qu'un autre appareil y avait
  écrit, peut rester en double, et ce qui est reporté dans un conteneur recréé n'est pas noté au registre ; le
  registre n'est pas compacté.

- **Moteur de démo** : il garde les mises à jour sans embarquer Yjs ; l'éditeur amorce lui-même un document sans
  état, et un contenu écrit hors de l'éditeur efface les mises à jour gardées.

## Aperçus de liens

- `crates/inkoi-links` (sans Tauri) récupère l'aperçu d'une adresse : l'API **oEmbed** du site si elle est connue
  (YouTube, Vimeo, Dailymotion, Spotify, SoundCloud), sinon la page HTML lue jusqu'à `</head>` (1 Mo au plus,
  8 s, 5 redirections) puis analysée : Open Graph → Twitter Cards → `<title>` / `meta description`, icône la plus
  nette. Seuls `http` et `https` sont acceptés, et seulement vers l'internet public : `bestiaire-net` (kit) refuse
  l'ordinateur, le réseau local et les adresses réservées, à la résolution DNS comme à chaque redirection (SSRF).
  Les connecteurs du kit suivent la même règle ; un site Jira ou Confluence du réseau local doit être déclaré. `cargo run -p inkoi-links --example apercu -- <url>` pour tester.
- Commande Tauri `links_preview` ; les images des aperçus viennent des sites (`img-src https:` dans la CSP) et les
  liens s'ouvrent dans le navigateur du système (`tauri-plugin-opener`).
- Navigateur : le CORS interdit de lire les pages des autres sites. Seules les API oEmbed ouvertes (YouTube, Vimeo)
  donnent un aperçu complet ; ailleurs, la carte se limite au domaine et à l'icône.
- `src/lib/links.ts` met les aperçus en cache pour la session ; le bloc `linkPreview` (TipTap) enregistre titre,
  description et image dans le document, ce qui permet l'affichage hors ligne et l'export (Markdown, HTML, Word, PDF).
- **Disposition et textes** (`src/lib/linkLayout.ts`, commandes dans `src/features/editor/linkLayout.ts`) : façon
  Craft, un aperçu s'affiche en ligne, en petite carte, en carte ou, pour une adresse que `toEmbed` reconnaît, en
  lecteur (`LinkPlayer` : l'image et un bouton ; le cadre du bloc intégré, `EmbedFrame`, ne se charge qu'au clic,
  seul à recevoir la permission `autoplay`). Attribut `layout` ; `null`, absent ou inconnu : l'allure d'avant ce
  choix (carte pour une vidéo, petite carte sinon), sans rien réécrire. Le choix et les textes se règlent dans
  l'onglet Format quand le bloc est sélectionné (bouton « Disposition et textes » de la carte ; sur écran tactile,
  un premier toucher sélectionne la carte et montre ses actions dessous). La décoration Focus ou Bloc s'applique
  aussi à une carte.
  - **Textes** : `title` et `description` ne tiennent que ce que l'utilisateur ou un import y a mis ; le site est
    noté à part (`siteTitle`, `siteDescription`, `withPreview`), et se montre quand le champ est vide
    (`shownTexts`, aussi pour les exports). Aucun chargement ni actualisation ne touche donc un texte saisi. Un
    texte que le site ne donne pas est noté `''` : le site a été lu, la carte n'est pas relue à chaque ouverture.
    « Rétablir », champ par champ, vide le champ ; jamais quand le site, déjà lu, n'a pas ce texte (ce serait
    effacer la saisie) ; un bloc d'avant ce lot, sans note, relit le site d'abord.
  - **Chargement** : un aperçu à charger porte `status: 'pending'` (écrit par cette version : imports Craft,
    collage, carte transformée…) ou `loading` (écrit avant, ou par les imports Notion, Keep et OneNote, sans
    titre). Il ne se charge que quand le bloc approche de l'écran (`useOnScreen`, un seul
    `IntersectionObserver`, qui suit les arrivées et les départs) : un document de 2 000 blocs dont 200 aperçus à
    charger en demande 2 à l'ouverture. Rien ne se charge ni ne s'écrit dans un éditeur en lecture seule.
    L'actualisation (« Actualiser l'aperçu ») est un état local de l'appareil, jamais un attribut du document.
    Une carte `ready` sans titre ni note du site (`lostSiteTexts` : une version d'avant a retiré les notes) relit
    son aperçu de même quand elle approche de l'écran, sans rien écrire dans `title` ; l'ancien appareil, qui
    reçoit les notes sans les connaître, n'écrit rien en retour. Un bloc d'avant ce lot sans titre (site sans
    titre) est ainsi relu une fois, quand on le voit.
  - **Hors ligne** : un chargement automatique qui échoue n'écrit rien dans le document. La carte garde son état
    (`pending`, `ready`) et montre ce qu'elle a (titre importé, image, domaine). Le squelette est réservé à une
    actualisation demandée et à la première tentative d'un aperçu à charger qui n'a encore rien à montrer ;
    une carte qui se monte alors que l'issue est connue (`knownPreview` : réponse en cache, échec récent) n'en
    montre pas. Elle retente à son prochain passage à l'écran ; au retour du réseau (`online`, qui lève la
    pause) ; sur la fenêtre (`focus`, pause respectée : pas de rafale hors ligne) ; un seul écouteur de chaque,
    partagé, retiré avec la dernière carte en échec (`retrySignal.ts`). Rien ne se charge ni ne s'écrit quand
    l'éditeur n'est pas modifiable (action de l'IA, « Alléger », déplacement d'image, version affichée) :
    `useEditable` le relit à chaque `update` et `transaction`, et à l'évènement `editable` que le gel de
    `editorFreeze.ts` émet (une transaction y laisserait des greffons modifier le document en plein gel) ; la
    carte repart quand il redevient modifiable, la réponse venant du cache.
    `fetchLinkPreview` ne redemande pas une adresse moins de 30 s après un échec ; les échecs plus vieux sont
    oubliés. Seule une actualisation demandée qui échoue le dit, par un message sur cet appareil, pour cette
    adresse. `status: 'error'`, qu'écrivaient les versions d'avant, s'affiche toujours (« Aperçu
    indisponible ») ; celle-ci ne l'écrit plus. La fiabilité d'`online` dans le WKWebView de Tauri n'est pas
    vérifiée.
  - **Transformer en carte** (onglet Format, ou carte de survol d'un lien seul) : un paragraphe qui ne contient
    qu'un lien web devient une carte, là où une carte peut prendre sa place (premier niveau, citation, colonne,
    cellule ; pas le premier paragraphe d'un élément de liste ou de tâche). Le texte du lien devient le titre, la
    décoration suit. Refusé, avec un message, pour un paragraphe cité par d'autres blocs (`blockId`) : la carte
    n'est pas citable. L'identifiant reste après la suppression de la dernière citation (le cœur indexe la page
    citée, pas le bloc) : un tel paragraphe est refusé aussi. Ce qu'elle ne garde pas (autres marques que le lien, alignement, retrait, police,
    attributs du lien) est signalé ; « Annuler » le rend. Le retour « Dans le texte » rend un lien au titre
    affiché, avec la décoration, et la description dans un second paragraphe, sauf si elle est égale à la note du
    site. Dans le doute (carte d'avant ce lot, ou notes retirées), elle suit : un paragraphe en trop s'efface
    d'une touche, une saisie perdue ne se retrouve pas.
  - Exports : ligne et lecteur donnent le lien titré seul, les cartes le lien, la description et le site ; jamais
    l'adresse perdue.
  - **Appareil resté sur une version d'avant** (décision de l'auteur, 2 décembre 2026 : perte de la disposition
    acceptée, aucun changement du schéma du contenu ; `linkPreview.test.tsx`, dont une copie du bloc publié dans
    la 0.2.0-beta.1, monté avec sa vue). Il ouvre la page sans erreur et montre les textes du bloc, avec son allure
    d'avant ; il ne connaît pas `pending` et ne recharge donc pas un aperçu que cette version a demandé. Quand il
    retouche la page autour d'une carte (bloc inséré ou supprimé à côté, carte modifiée), y-prosemirror retire de
    l'état synchronisé les attributs qu'il ne connaît pas (comme pour l'image en pièce jointe, ADR 0020 §7) : la
    carte revient à sa disposition par défaut partout, sa décoration et les notes du site se perdent. Le JSON de la
    page qu'il enregistre ne les a jamais. Adresse, titre et description saisis ne se perdent pas ; l'appareil à
    jour relit ensuite l'aperçu d'une carte restée sans titre ni note (ci-dessus). Limites, sur l'ancien appareil :
    une carte chargée sur un appareil à jour, au titre et à la description vides (ceux du site se montrent
    ailleurs), n'y montre que le domaine, sans titre ni description ; un bloc encore `loading` (écrit par lui, ou
    par un import Notion, Keep, OneNote, sans titre) y est rechargé et reçoit le titre du site, comme avant ce
    lot ; « Actualiser l'aperçu » cliqué sur cet appareil remplace encore un titre et une description saisis par
    ceux du site. Une carte aux textes saisis dont un ancien appareil a retiré les notes garde ses textes mais
    n'est pas relue (son titre est rempli) : la description du site ne s'y montre plus si le champ est vide,
    « Rétablir » relit le site avant de vider un champ, et « Dans le texte » garde sa description, faute de
    savoir si elle venait du site.
  - Réimport Craft : ce qu'une carte lit du site en s'affichant (image, icône, nom, type, état, notes du site) est
    de l'état d'affichage pour l'empreinte (`is_view_state`) ; une page importée dont les cartes se sont chargées
    reste « non modifiée », que le lien ait un titre ou non.

### Recettes depuis une page web (D7.7)

- `inkoi_links::recipe` lit la recette publiée par la page au format schema.org `Recipe` (JSON-LD, à la racine,
  dans un tableau ou dans `@graph`) : titre, description, photo (chaîne, `ImageObject` ou tableau, rendue absolue),
  personnes (`recipeYield`), durées ISO 8601, catégorie, ingrédients, étapes (texte, `HowToStep`, `HowToSection`).
  Rien n'est tiré du texte de la page : sans recette structurée, l'import est refusé (`NoWebRecipe`). Les champs
  absents sont listés (`missing`) pour l'aperçu. Pages fictives de test dans `crates/inkoi-links/src/recipe/fixtures/`.
- Même client et mêmes garde-fous que les aperçus (internet public seulement), page lue en entier jusqu'à 4 Mo, photo
  jusqu'à 12 Mo (image seulement, SVG refusé), rangée en pièce jointe et posée en couverture de la fiche.
- Commandes `recipes_fetch` et `recipes_save_photo` (`src-tauri/src/recipes.rs`), refusées tant que le réglage
  `recipes.webImport` ne le permet pas (`WebImportDisabled`) : désactivé par défaut, jamais repris d'une archive.
- Interface : `WebRecipeDialog` (barre d'un livre de recettes), puis `webRecipe.ts` (fonctions pures, testées)
  remplit les propriétés du livre qui portent le nom attendu (personnes, préparation, cuisson, catégorie existante)
  et écrit le reste dans la fiche : blocs Ingrédients et Étapes, notes, lien vers la source.

### Livre de recettes en PDF (D7.8)

- L'interface prépare les fiches (`recipeBook.ts`, testé) : pastilles et photo comme à l'écran, blocs Ingrédients et
  Étapes mis en listes, colonnes gardées ; catégories dans l'ordre des options de la propriété Sélection du livre.
- `inkoi_book::recipes::assemble_recipes` en fait un livre au modèle neutre : couverture (photo), page de titre,
  sommaire, une partie par catégorie, une fiche par recette (photo recadrée `max_height`, pastilles, contenu, colonnes
  `Block::Columns` côte à côte). Les photos, et les images du contenu des fiches (ADR 0020), sont incorporées
  (`data:`) ou lues dans les pièces jointes (identifiant vérifié, `Assets::add_attachment`) ; une adresse réseau
  n'est jamais téléchargée.
- Même gabarit `book.typ` que les livres, allure `recipes` (`Layout.style`) : texte aligné à gauche, une fiche par page
  (A4, A5), ou deux par page en A4 paysage (`twoUp` : fiches en deux colonnes, une par colonne). Commande
  `books_export_recipes`, hors du fil de l'interface. Mesure : `cargo run --release -p inkoi-book --example recipes --
<photo>` (100 fiches avec photos dans les trois formats).

## Encre et stylet

1. `pointerdown` → capture du pointeur ; en mode « stylet seul », le doigt est ignoré (`touch-action: pan-y`).
2. `pointermove` → `getCoalescedEvents()` récupère tous les échantillons, pas seulement un par image.
3. Seul le tracé en cours est redessiné sur un canvas dédié ; les tracés validés sont sur un autre canvas.
4. `pointerup` → le tracé rejoint la page ; sauvegarde différée.

Le bouton gomme des stylets (Surface Pen, Wacom) est reconnu via `event.buttons & 32`.

**Formes reconnues** (`features/ink/shapes.ts`, #106 et #702). Un tracé tenu immobile 550 ms en fin de geste
devient un trait, une flèche, un rectangle, un cercle, une ellipse, un triangle ou un losange nets ; la forme reste
un tracé d'encre ordinaire (points denses), rien ne change au format. Quatre appelants, le même code : carnets
(`NotebookPageView`), bloc Dessin (`editor/drawing.tsx`), diagramme en mode tableau (`diagram/BoardInk.tsx`) et
tableau blanc (`whiteboard/engine.ts`).

- **Hors du chemin du trait.** `recognizeShape` n'est appelée que dans la minuterie de la tenue immobile
  (`armHold`) et dans « Redresser » : `pointermove` ne fait qu'ajouter des points et réarmer la minuterie. Un essai
  le compte (`engine.test.ts`, « le trait en cours ne passe jamais par la reconnaissance »).
- **Qui l'emporte.** Trait puis flèche pour un tracé ouvert, comme avant. Pour un tracé fermé, trois candidats :
  le rectangle droit et l'ellipse du cadre, comme avant, et le polygone que dessinent les sommets du tracé
  lui-même (trois ou quatre côtés, chacun la droite qui passe au mieux par ses points). Le polygone ne l'emporte
  que si ses côtés collent au tracé et s'il l'explique mieux que les deux autres. Trois sommets : un triangle,
  **tel que dessiné** (seuls un côté à moins de 4° d'un axe et un sommet à moins de 5 % du milieu sont
  redressés). Quatre sommets aux diagonales à moins de 12° des axes et aux côtés voisins (le plus court fait au
  moins 70 % du plus long) : un losange, **redressé sur ses axes**. Quatre côtés droits autrement : jamais une
  ellipse ; un rectangle si le rectangle droit l'explique, sinon **rien** (un rectangle penché reste tel quel).
  La règle et ses seuils sont en tête de `shapes.ts` ; les jeux d'essai, dans `test-fixtures/shapes.ts`.
- **Échelle.** Les seuils sont en pixels. Les carnets et le bloc Dessin reconnaissent en unités de la page
  (échelle 1) ; le tableau blanc donne son zoom (`recognizeShape(points, zoom)`), à la tenue comme à la
  demande : ce qui est reconnu est ce que l'on voit. Partout, la forme est écrite au centième d'unité du tracé,
  arrondie une seule fois : un arrondi en pixels à l'échelle du geste se verrait à un zoom plus fort.
- **« Redresser » un tracé déjà posé** (`straighten`, `straightenStrokes`) : la forme que la tenue immobile aurait
  faite, ou rien si le tracé ne ressemble à rien ou s'il est **déjà une forme nette** (`clean` : il suit le dessin
  à un demi-pixel près, et jamais à plus d'une demi-unité du tracé, et le parcourt en entier ; vu de loin, le
  tremblement d'une main tiendrait sinon dans un demi-pixel). Une forme nette n'est réécrite **à aucun zoom** : la flèche est
  comparée à celle qui a ses propres barbes (leur longueur est bornée en pixels, donc propre à l'échelle du
  geste), le cercle à l'ellipse de son cadre (ses quatre bouts sont des points du dessin), et un trait ou un
  triangle déjà droits ne sont pas reposés sur un axe. Le tracé garde son **identifiant**, son outil, sa couleur et son épaisseur : il est réécrit entier,
  comme un tracé déplacé, et l'autre appareil le reçoit à la place de l'ancien, sans doublon
  (`whiteboard_sync.rs`). Tableau blanc : `CanvasEngine.straighten`, une seule écriture pour toute la sélection,
  donc un seul « Annuler », et un résultat annoncé seulement une fois l'écriture faite (`kept`) ; le tracé d'une région non lue, illisible, ou dont la forme sortirait du plan reste
  tel quel. Carnets et bloc Dessin : la même commande dans les actions du lasso, par leur `onCommit` / `commit`
  habituel. Le mode tableau d'un diagramme ne la propose pas.

### Carnets de plusieurs pages (#2)

- **Format (schéma 2)** : `{ paper, paperColor, pages: [{ id, paper?, paperColor?, strokes, decorations? }] }` ; le
  papier du carnet sert aux pages ajoutées. **Schéma 3** (ADR 0022) : la même forme, où une page au moins porte sa
  taille (`size: { width, height }`, en points) ; posé et validé par le cœur (« Contenu typé et versionné », plus
  haut), rangé de la même façon. L'écran lit `size` depuis le lot 2 et l'écrit depuis le lot 4 (« Taille des
  pages », plus bas) ; une page qui la porte déjà la renvoie telle quelle. Un carnet d'une page (schéma 1, tracés à la racine) devient sa première page
  (`notebook_pages::upgrade_v1`, `lib/notebook.ts` côté interface) : à l'ouverture de la base (migration n° 13, après
  sauvegarde, en transaction), à l'import (synchronisation, archive) et au retour de la corbeille. Une version d'avant
  ouvre ces carnets en lecture seule (#94).
- **Stockage** (schémas 2 et 3, `notebook_pages::is_stored_schema`) : `notebook_pages`, une ligne par page
  (`stroke_count`, `meta`, puis `strokes` en dernier) ;
  `pages.content` garde `"pages": []`. `get_page` remet tout (synchronisation, export, corbeille) ;
  `get_page_light` (commande `pages_get`) donne les pages sans leurs tracés, sauf la première ; `notebook_pages_get`
  lit ceux des pages affichées. Une page écrite sans `strokes` garde les siens : l'interface n'envoie que les pages
  modifiées (`savePayload`).
- **Interface** : `NotebookEditor` (défilement continu, seules les pages proches de l'écran ont leurs canevas : la
  plage se calcule depuis le défilement et la table des positions), `NotebookPageView` (une page : papier,
  tracés, tracé en cours, décorations), `PageStrip` (miniatures, dnd-kit), opérations pures dans `notebookPages.ts`.
  Zoom : Ctrl/⌘ + molette sous le pointeur, pincer à deux doigts (un tracé commencé est abandonné), boutons.
- **Aller à une page** (`goTo` : miniature, page ajoutée, PDF importé ; `pageArrival.ts`) : défilement animé,
  immédiat si l'on a demandé moins d'animations. Le haut de la page arrive **sous la barre collée du carnet**, à
  12 px d'elle. La barre peut ne pas être collée au départ (haut du carnet) : sa place une fois collée se calcule
  (`stuckBarBottom` : la boîte intérieure de la zone de défilement, d'où `position: sticky` compte, le décalage
  `top` de la barre et sa hauteur, qui fait plusieurs lignes sur un écran étroit), et la cible est juste dès le
  départ : un seul mouvement, sans correction après coup. Le navigateur borne le défilement en bas du carnet.
  - **Page annoncée.** La page en cours est celle du milieu de l'écran, sauf juste après « aller à une page » :
    c'est alors la page d'arrivée (`Arrival`, `nextArrival`), tant que l'on s'approche de la cible ou que l'on y
    est. Sur une fenêtre haute, ou en bas du carnet, la page choisie est en haut et une autre occupe le milieu :
    sans cela, la barre annonçait cette autre page, et « + » insérait après elle. Dès que l'on défile soi-même,
    la règle du milieu reprend.
  - **Le saut d'un lien** (`jumpTo`, plus bas) n'est pas concerné : il saute sans animation, mesure la barre une
    fois collée, puis corrige. Il lâche seulement une arrivée en cours.
  - Mesures dans [PERFORMANCE.md](PERFORMANCE.md) (« Écriture de la taille des pages ») ; essais :
    `pageArrival.test.ts`, `NotebookArrival.test.tsx`.
- **Dupliquer une page** (#666, menu d'une miniature : « Dupliquer la page », « Dupliquer vierge ») : la copie est
  placée juste après sa page, affichée, et reçoit le focus. Elle est faite par l'interface (`duplicatePage`,
  `notebookPages.ts`) et part au cœur par l'enregistrement ordinaire, comme une page insérée : **aucune commande de
  plus**, aucune règle de plus dans le cœur, rien à ajouter au moteur de démonstration.
  - **Ce qui est repris.** Entière : le papier, la taille, le fond PDF, les tracés, les images, les textes et les
    décorations. Vierge : le papier, la taille et le fond PDF, pour réutiliser la page d'un planificateur. La liste
    est fermée : un champ que cette version ne connaît pas n'est pas recopié (il pourrait porter des identifiants).
    Les champs sont repris tels que la page les porte : un papier hérité du carnet le reste, et `size` n'est jamais
    inventé (seul l'import d'un PDF en pose une : `sizeForPdf`, « Taille des pages », plus bas).
  - **Identifiants.** La page, ses tracés, ses images, ses textes et ses décorations en reçoivent de nouveaux
    (`crypto.randomUUID`). Le PDF de fond est **cité, pas recopié** : même pièce jointe, même page. L'inventaire des
    pièces jointes lit chaque ligne de `notebook_pages` : le fichier reste « cité » tant que l'une des deux pages le
    porte (`citations/tests.rs`).
  - **Tracés lus avant la copie.** Le carnet ouvert est allégé : une page jamais affichée n'a que le nombre de ses
    tracés (`strokeCount`). Écrite ainsi, sa copie serait pour le cœur une page neuve sans tracés, donc vide.
    `duplicatePage` refuse donc une copie entière d'une page non chargée (`unloaded`) ; l'éditeur lit d'abord ses
    tracés (`getNotebookPages`), et ne copie rien s'ils ne peuvent pas l'être : lecture en échec, page inconnue du
    cœur qui annonce des tracés, carnet passé en lecture seule pendant la lecture (#646). « Dupliquer vierge » ne
    lit rien.
  - **Pourquoi dans l'interface et pas dans le cœur** (ADR 0006). Un carnet s'enregistre par sa liste de pages
    entière : une page absente de la liste est supprimée, et l'éditeur protège la version qu'il a ouverte
    (`usePageSaver`, révision). Une commande du cœur qui ajouterait une page à côté serait effacée par
    l'enregistrement différé suivant, parti d'un état d'avant, ou demanderait de vider puis de suspendre cet
    enregistrement autour d'elle. Elle ne verrait pas non plus les tracés posés depuis moins de 800 ms, pas encore
    enregistrés. Et « Rétablir » doit garder la copie en mémoire, tracés compris, quel que soit celui qui l'a
    faite. La copie reste donc une modification de l'éditeur comme les autres, écrite par un seul chemin. Les deux
    règles dont elle dépend sont celles du cœur, inchangées et essayées avec elle (`notebook_pages.rs`) : une page
    écrite sans `strokes` garde les siens, une page neuve n'a que ceux qu'on lui envoie.
  - **Taille que le cœur refuserait.** Une taille hors bornes ou mal formée, tolérée sur la page qui la porte déjà
    (contenu reçu, ADR 0022 §1), serait refusée sur une page neuve, et avec elle tout l'enregistrement du carnet.
    Une telle page n'est pas dupliquée (`sizeCanBeCopied`, `pageSize.ts` : la règle de `check_page_size`, pour ne
    pas tenter l'écriture ; le cœur reste seul juge), et un message le dit.
  - **Annuler, rétablir.** L'historique de l'éditeur porte, à côté des pages modifiées, la page ajoutée
    (`{ added }`) et la page retirée (`{ taken }`, par `takePage` et `putPageBack`). Annuler retire la copie et la
    garde entière ; rétablir remet **la même page**, avec ses identifiants, après la page qui la précédait (où
    qu'elle soit), et la renvoie au cœur avec ses tracés. Pour Yjs, l'état d'une page retirée de l'ordre reste : la
    page y revient telle quelle, une seule fois (`notebook_duplicate.rs`). Une copie supprimée entre-temps, ou
    restée seule dans le carnet, fait oublier l'étape. Insérer, déplacer et supprimer une page ne s'annulent
    toujours pas.
  - **Affichage et focus.** La page créée est montrée par un saut (`jumpTo`, comme après un lien) : son haut ne
    finit pas sous la barre du carnet, et elle prend le focus. Quand on annule, le focus revient à la page
    d'origine s'il était sur la copie (page ou miniature) ; un bouton de la barre garde le sien.
  - **Liens du PDF.** La copie porte le même fond, donc les mêmes liens, lus de la même façon. Un lien qui vise une
    page du PDF présente deux fois mène à la plus proche de la page d'où l'on part (`notebookPageOf`, #562).
  - **Miniatures.** Une page ajoutée change le rang ou le total de chaque miniature, toutes rendues de nouveau ;
    leur encre (`ThumbInk`, mémoïsée) n'est retracée que si leurs tracés ont changé (`PageStrip.test.tsx`,
    docs/PERFORMANCE.md).
  - **Essais.** `notebookPages.test.ts` (la copie), `NotebookDuplicate.test.tsx` (l'éditeur : page jamais
    affichée, annuler, focus, clavier, liens), et entre deux appareils `crates/inkoi-sync/tests/notebook_duplicate.rs`,
    qui rejoue ce que l'interface écrit : `test-fixtures/duplicatedPage.json`, produit et tenu à jour par l'essai
    de `duplicatePage`.
- **Taille des pages** (ADR 0022 §1 et §5, lot 2) : une page est dessinée à sa taille.
  - **Une seule fonction** lit la taille : `pageSize(page)` (`features/ink/pageSize.ts`) rend la largeur (toujours
    1000 unités), la hauteur (`1000 × height / width`, au dixième ; 1414 sans `size`) et les points pour
    l'export. Elle rend **le même objet** pour le même champ `size` (cache par identité) : une page réécrite autour
    de sa taille (tracé posé, objet déplacé) garde la même valeur, qui sert telle quelle de dépendance à un
    `memo` ou à un effet. Une taille illisible se lit comme une page sans taille ; une taille hors des bornes du
    cœur (354 à 2 828 unités, que seul un contenu fabriqué peut porter) est dessinée à la borne.
  - **La hauteur fixe n'existe que là** : `PAGE_HEIGHT` et `1414` sont refusés ailleurs par
    `pageSize.guard.test.ts`, qui nomme ses exceptions une à une (le réexport de `strokes.ts` pour
    `pdfBackground.test.ts`, que l'ADR interdit de modifier ; les vignettes du sélecteur de papier) et n'en laisse
    aucune aux exports depuis le lot 3. Le même essai refuse `pdfFrame` et `outsideFrame` appelées sans la taille
    de la page. `hasOwnSize(page)` dit si la page porte une taille lisible : sans, elle est un A4.
  - **Table des positions** (`pageTable.ts`) : somme des hauteurs des pages qui précèdent chaque page, en unités,
    donc indépendante du zoom et de la largeur de la zone ; le haut de la page `i` vaut
    `before[i] × échelle + i × intervalle`. Construite une fois depuis les `size` déjà en mémoire, gardée dans
    l'état de l'éditeur, et **reprise telle quelle** tant que les tailles ne changent pas (`nextPageTable`, une
    passe sur des identités) : un tracé posé ne la refait pas, ni ce qui en dépend (pages montées, écoute du
    défilement). Pages à l'écran et page en cours : recherche dichotomique (`pageAt`, `pagesBetween`) ; « aller à
    une page » : lecture de la table (`pageTop`).
  - **Écrans** : `NotebookPageView` (feuille, papier tracé pour cette hauteur, deux canevas à la hauteur de la
    page), `PdfLayer` et `PdfLinksLayer` (place du PDF et des liens par `pdfFrame(bg, pageSize(page))`, toujours
    « contenu »), `PageStrip` (même largeur, hauteur selon la page), `CompareView` (miniature à la taille de la
    page de chaque côté, `notebookThumb.ts`), collage (`keepInside` : un collage plus haut que la page d'arrivée
    se cale en haut, sans être réduit), pose d'une image ou d'une décoration (gardée dans la hauteur de la page).
  - **Écriture** (ADR 0022 §1 et §6, lot 4) : deux fonctions de `pageSize.ts`, et elles seules, écrivent `size`.
    - **`sizeForPdf(pdf)`**, appelée par `insertPdfPages` : la page créée depuis une page de PDF prend sa taille
      affichée, en points (celle de `pdf.width` et `pdf.height`, rotation `/Rotate` comprise), toujours et sans
      choix (décision 8). Trois cas. Proportions d'un A4 en portrait à 2 unités près (de 1 412 à 1 416 unités,
      bornes comprises, comptées depuis les 1 414 de la page sans taille) : **aucun champ**, la page est écrite
      comme avant le lot, son carnet reste au schéma 2 et une version d'avant continue de le modifier. Dans les
      bornes du cœur : la taille du PDF, telle quelle. Plus étiré que les bornes : jamais refusé, la page est la
      plus petite page à la borne qui contient le PDF **à sa taille réelle** (un PDF trop haut garde sa hauteur
      et reçoit une page plus large, où il est centré ; un PDF trop large garde sa largeur et reçoit une page plus
      haute, où il est posé en haut), le côté calculé arrondi au centième de point vers le haut pour rester du
      bon côté de la borne.
    - **`sizeToCopy(page)`**, appelée par `insertPage` : la page vierge prend la taille de la page qu'elle suit,
      comme elle prend son papier (la dernière page quand on ajoute à la fin). C'est la taille **telle que la
      page est dessinée** : la sienne quand le cœur l'accepte ; la taille à la borne pour une taille hors bornes
      (tolérée sur la page qui la porte déjà, refusée sur une page neuve) ; aucune pour une page sans taille ou
      à la taille illisible. Une page vierge ne fait donc jamais refuser l'enregistrement du carnet.
    - **Toujours acceptée par le cœur.** Les deux fonctions finissent par la règle de `check_page_size`
      (`sizeCanBeCopied`) et ne rendent aucune taille plutôt qu'une taille refusée : une seule page refusée
      ferait refuser tout l'enregistrement. La suite `crates/inkoi-core/tests/fixtures/pdf_page_size_cases.json`
      est lue des deux côtés : l'interface doit produire la taille dite (`pageSize.write.test.ts`), le cœur doit
      l'accepter et refuser celle du PDF écrite telle quelle (`page_size_tests.rs`).
    - **Chemins.** Tout PDF passe par `insertPdfPages` (import en carnets de Réglages › Imports, bouton PDF du
      carnet, PDF déposé sur une page) et toute page vierge par `insertPage` (« + » de la barre, « Ajouter une
      page », « Insérer après » d'une miniature). La duplication (#666) recopie la taille telle quelle. Rien
      d'autre ne crée de page avec une taille : carnet neuf, modèles, feuilles de suivi du journal et carnet
      converti du schéma 1 restent en A4.
    - **Papiers** (`paper.ts`) : dessinés à la taille de la page depuis le lot 2. Lignes, quadrillages et points
      gardent leur pas en unités. Le storyboard dessine autant de rangées que la page en contient (trois sur un
      A4, une sur un A4 en paysage, aucune sous 488 unités : il reste l'en-tête), et le résumé de la page
      Cornell prend au plus la moitié de la place sous l'en-tête. Sur un A4, les seize papiers sortent au
      caractère près comme avant (`test-fixtures/papers.before.json`).
    - **Page remplie par son PDF** (`pdfFillsPage`, `pdfBackground.ts`) : plus aucune bande de papier de plus
      d'une demi-unité autour du PDF, la règle des exports (`outsideFrame`). C'est le cas d'une page à la taille
      de son PDF et d'un PDF en A4 portrait sur une page sans taille. Le bouton du papier y est éteint
      (`aria-disabled` : il garde le focus), avec son motif en info-bulle, en description pour un lecteur d'écran
      (`aria-describedby`) et en message à l'appui, pour le doigt et le stylet ; le sélecteur resté ouvert se
      referme. Une page **partiellement** remplie (PDF en paysage d'avant le lot, « contenu en haut » d'un A4 ;
      PDF plus étiré que les bornes) garde son papier dans les bandes libres, et son choix.
    - **Moteur de démonstration** : `updatePage` y refuse une taille mal formée ou hors bornes sur une page
      neuve et la tolère sur la page qui la portait déjà (`demoPageSizeError`, `demoSchema.ts`), comme
      `content::validate_page_sizes`.
    - **Essais** : `pageSize.write.test.ts` (les deux fonctions, un balayage de 30 000 tailles),
      `notebookPages.sized.test.ts` (opérations pures), `notebookWrites.before.test.ts` (un carnet en A4 ou sans
      PDF s'écrit au caractère près comme avant le lot, relevé pris sur `main`), `pdfDocument.sizes.test.ts`
      (vrai pdf.js, pages tournées), `paper.sized.test.ts`, `pdfFills.test.ts`, `NotebookWrites.test.tsx`
      (l'éditeur), `export/notebookExports.imported.test.ts` (le carnet importé sort à la taille de chaque page dans
      chaque export). Ce que l'interface écrit (`test-fixtures/importedPdf.json`) est rejoué par le cœur
      (`page_size_tests.rs`) et entre deux appareils (`crates/inkoi-sync/tests/notebook_pdf_sizes.rs`).
  - **Ce qui reste en A4** : le journal et les modèles (leurs pages n'ont pas de `size`), et les pages
    existantes, qu'aucune mise à jour ne réécrit (les actions « Ajuster les pages au PDF » et « Revenir à une
    page A4 » sont le lot 5).
- **Copier ou exporter** : toujours par la page complète (`features/export/fullPage.ts` : contenu des fiches d'une
  base, #163, et tracés de toutes les pages). Chaque export pose une page par feuille, **à la taille de la page**
  (ADR 0022 §5, lot 3), d'après `notebookSheets` (`export/svg.ts` : le dessin et la `pageSize` de chaque page).
  Un carnet sans page à taille propre sort exactement comme avant le lot 3 (relevé pris sur `main`,
  `notebookExports.before.test.ts`).
  - **SVG** (`notebookToSvg`) : pages l'une sous l'autre, à la même largeur, chacune à sa hauteur, 40 unités entre
    deux. Dimensions physiques : la largeur de la page la plus large (210 mm pour un A4, 297 mm pour un A4 en
    paysage), la hauteur à la même échelle.
  - **HTML et impression** (`notebookToHtml`, `print.ts`) : un `<svg>` par page, au `viewBox` de la page ; à
    l'écran il prend la largeur de la fenêtre, à l'impression il occupe une feuille A4 et s'y ajuste, centré. Une
    page plus large que haute porte `class="landscape"` et prend une feuille A4 en paysage par une page nommée de
    CSS (`@page landscape`). Elle garde `max-width: 100%` : un moteur qui n'applique pas les pages nommées (WebKit,
    qui les dit pourtant comprises à `CSS.supports`) l'imprime ajustée dans la largeur d'une feuille en portrait,
    sans déborder ni réduire le reste du document. Ces règles ne sont ajoutées qu'à un carnet qui a une telle
    page. L'aperçu d'une version et la page en lecture seule passent par cet export.
  - **Fond PDF à l'impression** (#669, `printPdfPages.ts`) : chaque page PDF est rendue par pdf.js en JPEG, à
    300 ppp sur la place que la page occupe sur sa feuille, **une à une** (canevas vidé, page libérée), et gardée
    en `Blob` : le HTML imprimé ne porte que son adresse `blob:`, posée par `pdfBackgroundSvg` comme l'image de
    l'export SVG (même place, `pdfFrame`). Rendu « pour l'impression » (`intent: 'print'` : drapeaux d'impression des annotations
    suivis, pas de `requestAnimationFrame`, suspendu dans une fenêtre cachée). `printPage` attend que chaque
    image soit décodée (quatre à la fois) avant `print()`, et révoque les adresses au retrait de l'iframe.
    Fermer la fenêtre d'export annule (`signal` de `PrintOptions`) : rendu arrêté après la page en cours, images
    libérées aussitôt, rien d'imprimé ni d'annoncé. Un PDF absent ou une page illisible laisse
    la place blanche et se compte (`missingPdfPages`), comme dans les exports PDF (`annotatedPdf`, paramètre
    `report`) et SVG ; l'appelant le dit (`reportMissing`, `decorNotice.ts`). Un carnet sans fond PDF imprime le
    même HTML qu'avant (`printPdf.test.ts`). Banc d'essai dans un vrai navigateur :
    `scripts/impression-carnet.mjs` (docs/PERFORMANCE.md, « Fond PDF à l'impression »).
  - **PDF** (`notebookToPdfDefinition`, `notebookPdf`) : pdfmake (0.3) ne donne qu'une taille de feuille à tout le
    document. Sans page à taille propre, c'est un A4, et le PDF sort de pdfmake tel quel. Sinon, la feuille est la
    plus petite qui contient chaque page, chaque dessin posé en haut à gauche de la sienne, à sa taille en points ;
    puis `pdfSheets.ts` (pdf-lib, chargé à ce moment-là) ramène chaque feuille à sa page : une translation posée
    autour de son flux (`translateContent`) descend le dessin à l'origine, et sa boîte (`MediaBox`) devient
    `[0 0 largeur hauteur]` ; rien n'est redessiné, métadonnées gardées. Une boîte qui ne part pas de l'origine
    serait valide, mais `sips` (l'outil de conversion de macOS) la rend blanche. Le carnet annoté
    (`annotatedPdf.ts`) crée déjà chaque page : elle prend la taille de sa page, et la feuille de pdfmake y est
    reprise par le même rectangle (`sheetBox`). Images : à la résolution d'impression de la page la plus large.
    Décorations (#664) : dessinées après l'encre dans chaque sortie (« Décorations », plus bas).

### Tableau blanc infini (ADR 0023, lots W1.1 à W1.8)

Type de page `whiteboard` (`PageKind::Whiteboard`) : un plan sans pages. Le lot W1.1 a posé **tout le cœur** ; le
lot W1.2 (#620) la **vue** (« Vue », en fin de section), le lot W1.3 (#621) les **objets** dans cette vue, sans
toucher au cœur ; le lot W1.4 (#622) les **connecteurs** et la bibliothèque de formes, avec une seule chose de
plus au cœur : dire quels bouts de connecteur ont disparu ; le lot W1.5 (#623) les **exports** PNG, SVG, PDF et
l'impression, sans toucher au cœur. Format : [formats/whiteboard.md](formats/whiteboard.md) ;
synchronisation : [SYNC-FORMAT.md](SYNC-FORMAT.md) § 5, « Tableaux blancs ».

- **Contenu** (`WhiteboardContent`, schéma 1, `content.rs`) : `background` et `items`. Le cœur ne vérifie d'un
  objet que son identifiant ; un type ou un champ inconnu est gardé tel quel.
- **Rangement** (`crates/inkoi-core/src/whiteboard.rs`, migration n° 32, d'ajout seul) : `pages.content` garde
  l'enveloppe (champs du tableau, cadres et connecteurs) ; `whiteboard_regions` garde les autres objets par carré
  de 2 048 unités, avec leur nombre, leurs bornes et leurs clés d'empilement extrêmes (`items` en dernière
  colonne : lire les bornes ne parcourt pas les objets) ; `whiteboard_items` dit dans quelle région est un objet.
  Les deux tables partent avec la page (`ON DELETE CASCADE`).
- **Règles tenues par le cœur** (ADR 0006), jamais réécrites dans l'interface :
  - la région d'un objet et ses bornes (`whiteboard::place`), sur ses champs enregistrés, sans mesurer de texte ;
  - les clés d'empilement `z` (`whiteboard/zkey.rs`, indexation fractionnaire en base 62) : l'interface demande
    une place (devant, derrière, au-dessus de tel objet), le cœur écrit la clé ;
  - les bornes du plan (±1 000 000) : une écriture de l'interface au-delà est refusée, par `whiteboards_write`
    comme par la page légère de `pages_update` (`CoreError::WhiteboardOutOfBounds`, code
    `whiteboardOutOfBounds`, traduit dans les trois langues) ; un objet reçu au-delà est gardé et rangé dans la
    région du bord ;
  - un identifiant ne sert qu'une fois par état Yjs (un objet : une fois sur tout le tableau ; un tracé : une
    fois dans sa région) : le second d'un doublon reçoit un identifiant dérivé (`whiteboard::stored_ids`, que la
    recherche suit).
- **Lire et écrire** :
  - `get_page` assemble la forme d'échange (enveloppe, puis objets de chaque région) : synchronisation, archive,
    corbeille, export ;
  - `get_page_light` (commande `pages_get`) rend l'enveloppe et, dans `regions`, le nombre d'objets et les bornes
    de chaque région, sans leurs objets ; dans `lostEnds`, les objets visés par un bout de connecteur que le
    tableau n'a plus (`lost_ends` : une recherche par bout dans l'index `whiteboard_items`, aucune région lue),
    calculés à la lecture et jamais enregistrés ;
  - `whiteboards_regions` lit les objets des régions demandées ; `whiteboards_write` écrit des objets, en retire,
    les replace dans l'empilement et change le fond, en une transaction qui ne relit et ne réécrit que les régions
    touchées (une seule pour un tracé). Sa réponse dit aussi, dans `ends`, l'état des bouts de connecteur que
    l'écriture a pu faire disparaître ou revenir (objets écrits ou retirés qu'un connecteur vise, bouts des
    connecteurs écrits) ; sans connecteur concerné, aucune recherche. Les deux commandes sont `async` et passent
    par `db::read` / `db::write` ;
  - `update_page` avec la forme d'échange remplace tout le tableau (version restaurée, import) ; avec la page
    légère (`regions` présent), il n'écrit que l'enveloppe, et refuse un objet de région qui y serait perdu ;
  - un tableau qui attend un journal d'un autre appareil est en lecture seule (`AwaitingJournal`, comme toute page
    qui attend, #646) : en entier tant que son enveloppe l'attend, puis pour les tracés d'une région en attente
    (`SqliteStore::whiteboard_awaiting` dit s'il en reste) ;
  - un tableau est **tenu en Yjs dès sa création** (#653, ADR 0023 § 4, amendement du 9 décembre 2026) :
    `create_page` écrit sa page et l'état vide de son enveloppe dans la même transaction
    (`hold_new_whiteboard`). Un tableau sans état d'enveloppe n'a pas été créé ici : il attend ses journaux, et
    rien ne l'amorce (`whiteboard_awaiting`, `await_unheld_whiteboard`). Seule une archive qui porte ses états
    le rend tenu sans l'avoir créé ici (`restore_archived_state`, `import_whiteboard_archived`, #656) ;
  - une écriture sans effet ne change pas la date du tableau.
- **Ce qui suit** : la corbeille garde les régions telles qu'elles sont rangées et les rend à l'identique, puis
  au niveau de leurs états Yjs si des journaux sont arrivés entre-temps ;
  l'archive passe par la forme d'échange et emporte ses états Yjs (#656, « Imports », plus bas) ; les versions
  (ADR 0018) stockent un morceau par région (rangement
  `Layout::Regions`, enregistrement au format 2 d'un appareil à l'autre) ; la recherche indexe les textes, pas
  l'encre (blocs `w:<identifiant>`, réindexés objet par objet à l'écriture) ; les images comptent comme des
  citations de pièces jointes, dans l'enveloppe comme dans les régions.
- **Synchronisation** (`ywhiteboard.rs` ; ADR 0023 § 4 et ses amendements des 8 et 9 décembre 2026) : un état Yjs
  pour l'enveloppe, qui porte tous les objets qui ne sont pas des tracés (une carte de champs par objet, un
  `Y.Text` par texte), et un état par région (`<tableau>@<rx>,<ry>`) pour ses seuls tracés (une valeur chacun) ;
  journal du coffre au format 4. Les tables, elles, restent rangées par régions : une écriture d'objet amende
  l'état de l'enveloppe (`amend_whiteboard_envelope`, les objets écrits et retirés seulement), une mise à jour
  reçue de l'enveloppe ne réécrit que les régions dont les objets ont changé (`refresh_whiteboard_envelope`).
  `ydoc::route_state` est la seule fonction qui lit un identifiant d'état (page entière, page de carnet, région
  de tableau). Une page reçue s'écrit par `import_whiteboard_received` : pour un tableau tenu en Yjs ici, ses
  métadonnées seulement (`import_page_metadata`, aucune région relue, schéma en base gardé, espace du nouveau
  parent) ; une version d'un schéma plus récent est gardée telle quelle ; sinon chaque partie est celle de son
  état s'il est déjà ici, ou celle de la copie reçue, qui attend son journal, toujours. Un état ne s'aligne jamais
  sur une table qui ne l'a pas absorbé (`docs/SYNC-FORMAT.md`). Devant la copie figée qu'un appareil d'avant
  republie, `engine::resolve` ne prend que les métadonnées, ne crée pas de copie en conflit et ne répond pas si
  elles sont déjà celles d'ici. La synchronisation n'amorce plus aucun tableau (#653) : elle publie tout tableau
  `yjs` dès sa première version (`engine::snapshot`), et « tenu en Yjs » se lit au type de la page
  (`engine::resolve`), sans relire les autres versions du passage. Un appareil qui ne lit que la copie figée
  d'un appareil d'avant attend donc les journaux au lieu d'amorcer des états rivaux.
- **Tableau gardé entier par une version d'avant** (reçu d'un appareil à jour, type inconnu pour elle) : rangé
  à l'ouverture de la base (`settle_inline_whiteboards`), avec les précautions des carnets : rien à ranger, rien
  de fait ; sauvegarde `backups/notylus-<date>-<n°>-before-whiteboard-regions.db` d'abord, rien de rangé sans
  elle ; base ouverte quoi qu'il arrive ; ni la date ni le contenu ne changent. Ces tableaux sont cherchés dans
  le parcours de `pages` qui trouvait déjà les carnets à ranger (`notebooks_to_settle`), sans second parcours.
- **Vue** (`src/features/whiteboard/`, lots W1.2 et W1.3) : chargée par `React.lazy` depuis `PageView` (son
  moteur est dans son propre morceau), page large, en-tête de la page gardé, aucune barre au-dessus. Trois pièces
  hors de React, reliées par `WhiteboardView.tsx` :
  - `session.ts`, le tableau ouvert : enveloppe et résumés, régions lues par lots à l'approche de l'écran et
    oubliées au-delà de 120 000 objets, écritures à la fin de chaque geste (`whiteboards_write`), annulation,
    écriture refusée défaite et dite, objet neuf gardé quand le tableau attend son journal, journal reçu repris
    sans toucher à la vue ni au geste en cours. **Tracés et objets y passent par le même chemin.** La région d'un
    objet neuf n'est pas devinée : il attend la réponse du cœur (ADR 0006), et une place demandée dans
    l'empilement se montre sous une clé provisoire. Pour chaque objet dont une écriture est en route, il garde ce
    que le cœur en a (`Flight`) : une écriture refusée y ramène l'écran, quand plus aucune autre ne nomme l'objet.
    L'enveloppe et les résumés ne sont repris que d'une lecture de la page qui n'a croisé aucune écriture, faite
    par lui (`refresh`, `pull`) ;
  - `engine.ts`, le canevas : encre en tuiles de 256 px à des paliers de zoom en puissances de deux, mémoire
    bornée (`tiles.ts` : 96 Mo × densité sur ordinateur, la moitié au doigt ou sous 4 Go, jamais moins d'une fois
    et demie la vue), tuile périmée gardée à l'écran jusqu'à son redessin, tracé en cours sur un canevas à part
    par le code des carnets, objets en HTML montés près de l'écran et peints en aplats dans les tuiles à 25 % et
    moins, gestes (stylet, doigt, pincement, paume, barre d'espace) ;
  - `geometry.ts`, `model.ts` et `objects.ts`, purs : vue, bornes du zoom (2 % à 800 %) et du plan, régions à
    lire, lecteurs des objets (ceux du tableau, pas ceux des carnets), création et gestes des objets (toujours à
    partir de l'objet enregistré, qui repart entier), toucher et lasso, fusion du texte tapé avec un texte reçu,
    place de la barre de la sélection (`placeBar`). Deux boîtes pour un objet : `objectBox`, la règle de
    rangement du cœur (une ligne pour un texte), qui juge du bord du plan ; `reachBox`, ce qu'il occupe à l'écran
    (un texte à sa hauteur mesurée ou estimée), qui décide du montage, du toucher et de la sélection.

  **Objets** (lot W1.3). Le canevas de l'encre est au-dessus de la couche des objets (`ObjectsLayer.tsx`, sans
  pointeur) : l'outil Sélection et le lasso trouvent ce qui est dessous par le calcul (`engine.pick`, tracés
  d'abord), la gomme ne prend que de l'encre, et les outils post-it, forme et texte donnent à la vue un point ou
  un rectangle (`onPlace`). Au-dessus de l'encre, `SelectionTools.tsx` pose le cadre d'un objet seul (huit
  poignées, rotation) et la barre flottante ; plusieurs choses gardent le cadre du lasso des carnets. Un geste se
  montre sans rien écrire (table `moving` pour les objets, canevas du dessus pour les tracés) et s'écrit une fois.
  Le texte d'un objet s'écrit dans l'objet même, monté au-dessus de l'encre (`ObjectEditor.tsx` : champ non
  contrôlé, écriture en différé, fusion à trois d'un texte reçu). Presse-papiers et dépôt sont pris sur la scène
  (`copy`, `cut`, `paste`, `drop`), images par `importPageImage` des carnets (pièces jointes).

  **Connecteurs** (lot W1.4). Une seule géométrie de connecteur dans l'application :
  `features/diagram/edgeGeometry.ts` (`linkPath`), que `edgePath` des diagrammes appelle aussi. Le tableau y ajoute
  ce qui lui est propre dans `connectors.ts`, pur : accroches d'un objet tourné ou d'un texte à sa hauteur
  affichée, côté qui fait face, bout sans objet connu ici (son dernier point), prise par le tracé, et l'objet JSON
  de chaque commande, toujours à partir de l'objet enregistré. `session.ts` les écrit par le chemin des objets ;
  un geste qui écrit ou retire un objet relié réécrit le dernier point connu de ses connecteurs **dans la même
  écriture** (`withConnectors`), donc dans le même geste à annuler, et la vue montre ce que le cœur dit des bouts
  disparus (`lostEnds`, `ends`, `isLost`). Le moteur prend un connecteur par son tracé (`pick` : de près avant
  l'objet qu'il traverse, au doigt de plus loin là où il n'y a pas d'objet) et mène l'outil Connecteur
  (`onLink`) ; `ConnectorTools.tsx` pose le cadre d'un connecteur choisi (poignées de bout, étiquette écrite sur
  place) et le lien en cours. Pointeur, poignée et clavier passent par le même état de la vue (`linking`).
  Dans l'état Yjs, le point de chaque bout a son champ à lui (`from.point`, `to.point`, recomposés par le cœur à
  la lecture) : un bout rattaché sur un appareil n'est pas effacé par son ancien objet déplacé sur l'autre.

  **Décorations** (lot W1.11, #701). La fenêtre est celle des carnets (`DecorPicker`, « Décorations de page » plus
  bas) : la vue s'inscrit dans `store/decor.ts` et pose ce qu'on y choisit au milieu de ce que l'on voit. Un motif
  intégré est un objet `decoration` (`newDecoration`), dessiné par `BuiltinArt` et `decor.css` ; une image de « Mes
  images », un objet `image` marqué `decor` (`newDecorImage`). Leur teinte (`tone`) est un jeton du thème, réglé par un
  bouton à lui dans la barre : ce n'est pas la teinte (`hue`) d'un post-it. À l'export, la scène porte le dessin des
  carnets exportés (`builtinArt`, couleurs `DECOR_PRINT`) : opération `art`, écrite telle quelle en SVG, passée par une
  image SVG décodée pour le PNG. Les images de décoration sont lues à part (`Scene.decorRefs`) : jamais aplaties sur
  un fond, opacité en masque dans le PDF (`pdfDecorImages`). Pendant un zoom, l'ombre des motifs est suspendue
  (`.zooming`, posée par le moteur) : WebKit recalcule un filtre à chaque échelle.

  **Texte riche** (#703, `docs/formats/whiteboard.md`). `text` reste le texte en clair, que lisent la recherche, les
  lecteurs d'écran, une version d'avant et le `Y.Text` du cœur ; la mise en forme est un champ à part, `rich`.
  `richText.ts` en fait tout le calcul, sans éditeur : lecture, recalage sur un texte changé ailleurs (`alignRich`),
  fusion à trois (`mergeRich`). Un objet sans mise en forme reste un seul nœud de texte ; les autres passent par
  `RichTextView`. L'écriture sur place est une petite vue ProseMirror (`RichEditor`, schéma et commandes dans
  `richEditing.ts` : une suite de lignes, la liste en attribut), chargée juste après l'ouverture du tableau ; titres
  de cadre et étiquettes gardent leur champ d'une ligne (`ObjectEditor`), et les deux partagent l'écriture différée
  (`useObjectDraft`). Les commandes sont dans la barre de la sélection (`TextTools`), à la place de celles de l'objet
  entier pendant l'écriture ; elle et l'éditeur se parlent par `textSession.ts`, pour ne pas redessiner la vue à
  chaque mouvement du curseur. Les objets sont sous l'encre et ne reçoivent pas le pointeur : `richHit` demande au
  navigateur quelle case ou quel lien est sous un point ; au doigt, une case se prend jusqu'à 22 px autour d'elle.
  Un HTML collé est lu par `richPaste.ts`, pas par les règles du schéma : une liste y entoure ses lignes, alors qu'elle
  est ici un attribut de chacune. Exports : `wrapContent` (`scene.ts`) coupe le paragraphe
  entier, chaque morceau mesuré dans sa police, par le même `foldParagraph` qu'un texte simple.

  **Bibliothèque de formes** (lot W1.4) : `ShapePalette` des diagrammes, posée dans l'onglet Insérer par
  `ShapeLibrary.tsx`, chargée à la demande (sa feuille, `shapePalette.css`, est à elle pour ne pas tirer
  `diagram.css`). Un clic pose la forme au milieu de la vue, un glisser là où on la lâche : `SHAPE_DRAG_TYPE`
  (`diagram/library.ts`) est le seul glisser parti de la fenêtre que le dépôt du tableau accepte. `ObjectsLayer`
  dessine chaque forme avec la disposition de texte de la bibliothèque, et un identifiant inconnu en rectangle.

  `PageView` garde la vue montée quand la page est relue après une synchronisation (clé de l'article sans la
  révision, pour ce type seulement) : le nouveau contenu arrive par la prop `page`. Les panneaux de la coque
  lisent le tableau ouvert par `activeBoard.ts` (fond dans l'onglet Style, plan des cadres et nombre d'objets
  dans l'onglet Infos, objets à poser dans l'onglet Insérer : `InsertPanel.tsx`, `shapeChoices.ts` et
  `ShapeLibrary.tsx`), sans charger le moteur. La dernière vue est gardée dans `localStorage`
  (`viewMemory.ts`). `DRAWN_SCHEMAS` (`src/lib/pageKinds.ts`) n'a plus de ligne pour le tableau : entre les lots
  W1.1 et W1.2, elle valait 0 et le tableau s'ouvrait sans éditeur, comme une page d'un type inconnu. Le menu
  d'une page Tableau blanc propose l'export, l'impression (lot W1.5) et « Enregistrer comme modèle » (lot W1.8) ; la
  copie passe par la page entière (`fullPage`). Banc de mesure : `prototype/PrototypeWindow.tsx` ouvre le tableau de
  référence dans cette vue (`spikes/whiteboard/`).

- **Exports** (lot W1.5). Une seule description d'un morceau de tableau, la **scène**
  (`features/whiteboard/scene.ts`, pure) : tableau entier, un cadre (coupé à ses bords, son titre au-dessus) ou
  la sélection (plus les connecteurs entre deux choisis). Elle reprend ce qui sert l'écran (lecture `model.ts`,
  `byStack`, encre de `strokeOutline`, `shapeGeometry` et `compartments` des diagrammes, `linkPath`,
  `connectorAnchors`, `shownLabel`) et refait en calcul la mise en page que le navigateur fait à l'écran
  (`whiteboard.css`) : textes coupés comme `pre-wrap` et `overflow-wrap: anywhere` (`wrapText`, mesuré au canevas
  dans la police de l'écran), lignes de base du CSS, post-it coupé à son bord, texte sous une forme, bandeaux,
  compartiments, titre d'un cadre en points de suspension. Couleurs d'impression : `WHITEBOARD_PRINT`
  (`contentColors.ts`). De la scène sortent trois écritures : `sceneSvg.ts` (SVG autonome : export SVG, pages du
  PDF lues par pdfmake, feuilles imprimées), `scenePaint.ts` (canevas : export PNG). `features/export/whiteboard.ts`
  les mène : contenu entier (`fullPage`, après les écritures en attente du tableau ouvert, `activeBoard.settle`),
  thème et polices de l'écran (`readLook`, `document.fonts.load`), pièces jointes en données, taille du PNG
  (`canvasLimit.ts` : côté mesuré, surface essayée, budget de 64 Mpx), PDF d'une page par cadre (`pdfScenes`,
  chaque feuille à la taille de sa page par `pdfSheetSizes.ts`), HTML imprimé. Tout le travail est découpé en
  tranches (`whiteboard/pace.ts`) ; l'encodage du PNG (`pngWorker.ts`, `OffscreenCanvas`, bandes de pixels, après
  l'accord du worker sur la taille) et le PDF (`pdfWorker.ts`, pdfmake et pdf-lib) tournent dans des workers, avec
  repli sur la page. Le PDF est mis en page dans la police qu'il écrit, Roboto (`pdfFonts.ts`) ; la feuille
  imprimée reçoit les `@font-face` des polices de l'écran que ses textes emploient (`fontFaceCss`). La fenêtre
  d'export (`ExportDialog.tsx`) y ajoute le choix de ce qui s'exporte (`WhiteboardScope.tsx`) et ses avis. Le
  module, la scène et les workers sont chargés à la demande (`scripts/check-bundle.mjs`).
- **Conversion d'un diagramme en mode `board`** (lot W1.6, #624, ADR 0023 § 5). Le mode `board` des diagrammes
  ne se crée plus (bouton retiré de `DiagramEditor.tsx`, donc de la page et du bloc ; dossier de démonstration et
  modèle « Voyage » en pages Tableau blanc) ; un diagramme déjà en mode `board` s'ouvre et se modifie comme avant
  (`diagram/boardRegression.test.tsx`). « Convertir en tableau blanc », dans le menu de la page
  (`app/PageMenu.tsx`, proposée par `useConvertibleBoard` au seul diagramme `board` qui se lit), passe par :
  - `whiteboard/fromDiagram.ts`, `boardToWhiteboard` : fonction pure, de `DiagramContent` vers un tableau entier
    (objets du fond vers le devant, sans clé `z`) et son compte rendu (`ConversionReport`). Règles dans
    [formats/whiteboard.md](formats/whiteboard.md), « Tableau converti d'un diagramme » ;
  - `whiteboard/convertBoard.ts` : la page est relue (après ses enregistrements en attente), convertie, et le
    tableau créé ; `store/boardConversion.ts` tient l'état (une conversion à la fois), `BoardConvertDialog.tsx`
    la fenêtre (« Conversion en cours… », puis le compte rendu). Tout cela est chargé à la demande ;
  - `whiteboards_create_beside` (`create_whiteboard_beside`, `crates/inkoi-core/src/whiteboard_beside.rs`) : la
    page juste après sa voisine, l'état Yjs de son enveloppe, ses objets rangés par le chemin de
    `whiteboards_write` (`whiteboard_fill`), leurs clés `z` dans l'ordre de la liste, en **une transaction**. Un
    refus ne laisse aucune page. Le cœur ne convertit rien : le contenu d'un diagramme reste à l'interface.
    Un tableau de modèle dont les objets n'ont pas de clé `z` est rempli par `whiteboards_write`
    (`templates/instantiate.ts`).
- **Bloc « Tableau blanc » d'un document** (lot W1.7, #625, ADR 0023 § 8). Nœud `whiteboardView`
  (`editor/whiteboardBlock.tsx`), deux attributs : `pageId` et `frameId` (`null` : le tableau entier). Ni titre, ni
  objet, ni image : une référence. Aucune commande ni aucun format de tableau ne change.
  - **Liens** : `whiteboardView` fait partie de `LINK_NODES` (`links.rs`, miroir `src/lib/pageLinks.ts`, cas communs
    `links_cases.json`) : le tableau cité a le document dans ses rétroliens.
  - **Aperçu** (`export/whiteboardFrame.ts`, chargé au premier bloc à l'écran) : `readOutline` lit la page légère
    (cadres, connecteurs, résumé des régions), `readPicture` les seules régions du cadre (`regionsToRead`, la règle
    de la vue), puis `prepareBoard`, `buildScene` et `ScenePainter` des exports. `Board.away` nomme les objets
    visés par un connecteur et non lus : ils existent, leur bout va à son dernier point connu. `holdPicture`
    partage une image entre les blocs du même cadre (clé : page, cadre, date de modification) et la lâche avec le
    dernier. À l'écran, un aperçu lit `PREVIEW_BUDGET` objets au plus ; un export n'a pas cette limite.
  - **À l'écran seulement** : `useOnScreen` ; hors de l'écran le canevas est vidé, ses proportions restent. L'aperçu
    est relu à chaque retour à l'écran et quand la liste des pages annonce un changement (`updatedAt`,
    `revisions`), sans minuterie ; à date égale, rien n'est repeint.
  - **Netteté** : la largeur peinte est celle de la feuille à la densité de l'écran, bornée à deux pixels par unité
    (`previewWidth`). Le bloc borne sa **demande** par la même fonction et ne repeint que si elle dépasse la
    précédente : une densité de 2,5 ou 3, ou un cadre de 400,6 de large, ne le fait pas repeindre au repos. Pendant
    « Changer de tableau », l'aperçu quitte la page : il est lâché, puis repeint au retour.
  - **Ouvrir** : `openFrame` (`store/searchTarget.ts`) garde le cadre visé, que la vue du tableau lit à son ouverture
    (`whiteboard/aimedView.ts`) à la place de la vue gardée, et la place du bloc, rendue au retour.
  - **Exports** (`export/whiteboardViews.ts`) : `withWhiteboardViews` remplace chaque bloc par un nœud `image`
    ordinaire avec sa légende **avant** toute préparation propre à un format (le PDF aplatit le PNG, Word le redessine) ;
    l'image d'un cadre haut est rétrécie pour tenir dans une page A4 (`TALLEST`) ; un bloc sans image reste, avec
    `attrs.issue`, et devient une phrase. L'impression, les fiches d'une base et la
    liseuse d'un livre (`book/partHtml.ts`) passent par là. L'extrait d'une page et le texte donné à l'assistant ne
    lisent pas le tableau : ils n'ont qu'un repère. Le PDF et l'EPUB d'un livre, composés par le
    cœur, reçoivent leur image de l'interface (« Projets Livre », figures).
- **Modèles** (lot W1.8, #626, ADR 0023 § 8, « Constats du lot W1.8 »). `whiteboard/templates.ts` est la seule
  description des quatre modèles (rétrospective, SWOT, empathie, semaine) : objets `frame`, `note` et `text` ordinaires,
  identifiants neufs à chaque appel, sans clé `z`.
  - **Catalogue** : `boardTemplateContent` donne le contenu d'une page, créée puis remplie par `whiteboards_write`
    (`templates/instantiate.ts`), ouverte une fois remplie. Aperçu : `whiteboard/sketch.ts`, un croquis SVG aux jetons
    du thème, sans la scène de l'export.
  - **Onglet Insérer** : `InsertPanel.tsx` envoie `{ template }` par `activeBoard.ts` ; `placeTemplate`
    (`WhiteboardView.tsx`) termine le geste en cours, cherche une place (`freePlace`, jugée sur tout le tableau par
    `BoardSession.occupied`), et pose le tout par un seul `commit` : une écriture, une entrée d'historique.
  - **Dossier de démonstration** : la rétrospective est ce modèle, plus `retroInk` (`templates/seed.ts`).
- **Moteur de démonstration** (`src/lib/backend/demoWhiteboard.ts`) : page légère, lecture par régions,
  `writeWhiteboard`, bornes du plan, clés d'empilement et bouts disparus (`lostEnds`, `ends`), sur les mêmes cas
  que le cœur (`crates/inkoi-core/tests/fixtures/whiteboard_rules.json`, écrit par le cœur avec `INKOI_BLESS=1`). Un tableau
  d'exemple (`src/features/whiteboard/samples.ts`) n'est semé que par le moteur de démonstration, jamais dans
  l'application.
- **Tests** : `whiteboard/tests.rs`, `ywhiteboard/tests.rs`, `archive/states_tests.rs`, `citations/tests.rs`,
  `search.rs` (cœur) ; `tests/whiteboard_sync.rs`, `tests/whiteboard_archive.rs` (synchronisation) ; `demoWhiteboard.test.ts`,
  `seedWhiteboard.test.ts`, `src/app/whiteboardView.test.tsx` et `src/features/whiteboard/*.test.ts(x)`
  (interface : géométrie, tuiles, modèle, objets, connecteurs, session, moteur, vue, objets et connecteurs dans
  la vue, scène d'export et ses écritures), `src/features/export/whiteboardExport.test.ts`,
  `ExportDialog.whiteboard.test.tsx` et `canvasLimit.test.ts` (exports de bout en bout), dont
  `session.fuzz.test.ts` : des gestes tirés au hasard (graine fixe) devant un cœur lent et qui refuse, où l'écran
  doit finir par dire ce que le cœur contient (`FUZZ_SUITES=600` pour la relecture).

## IA

- **Sans abonnement** : clé personnelle ou modèle local, configurable dans les réglages.
- **Six fournisseurs**, ceux de la suite : Claude, OpenAI et Gemini (clé d'API), GitHub Copilot (CLI de
  l'utilisateur, aucun jeton vu par Inkoi), modèle local (LM Studio, Ollama, Jan, llama.cpp : sans clé, rien ne
  quitte la machine) et point d'accès compatible OpenAI. Réglage `ai.provider` : `{ provider, model?, endpoint? }`,
  `null` par défaut (désactivée).
- **Kit du Bestiaire** (#218) : la couche IA est le crate `bestiaire-ai` du sous-module (`vendor/bestiaire`, ancien
  `crates/bestiaire-ai` d'Inkoi complété du meilleur de Gitsune, Loginu et Makeneko). `src-tauri/src/ai.rs` ne
  garde que les commandes Tauri, le réglage et sa migration ; l'état de l'application est un `bestiaire_ai::Ai`
  (`ai::service` : clients `bestiaire-net` avec le user agent `Inkoi/<version>`, trousseau `AppState::secrets`,
  demandes en cours). Reprises sur 429 / 503 / 529 avant le flux (`Retry-After`), flux coupé signalé (`network`),
  texte trop long et modèle inconnu reconnus pour tous les fournisseurs ; les erreurs d'un serveur choisi par
  l'utilisateur citent son hôte. Pas de règle du poste (`Policy`) : l'IA reste désactivée tant que l'utilisateur ne
  choisit pas de fournisseur ; une variable d'environnement viendra avec le renommage en Inkoi.
- **En flux** : `ai_complete` envoie le texte au fur et à mesure (événement `inkoi://ai`, avec l'identifiant de la
  demande) ; `ai_cancel` l'interrompt en gardant le début (`Ai::complete`, `Ai::cancel`). `ai_check` vérifie une
  clé, `ai_local_models` liste les modèles d'un serveur, `ai_copilot_status` décrit la CLI. Seul le texte que
  l'interface envoie (celui que l'utilisateur a choisi) part chez le fournisseur.
- **Catalogue** (modèles proposés, prix, serveurs locaux, exemples d'adresses) : `@bestiaire/ai`, copie générée de
  celui du crate, réexporté par `src/lib/ai`. Noms du modèle local, du point d'accès compatible et des gammes :
  `settings.ai` des fichiers de langue (`providerName`, `tierName`) ; prix mis en forme par `formatPrice` dans la
  langue de l'interface. Les codes d'erreur du kit sont convertis par `src-tauri/src/error.rs` (`aiProvider` →
  `aiApi`, `processFailed` → `commandFailed`, `aiKeystore` → `keyringUnavailable`, `blocked` → `aiBlocked`) ; un
  test vérifie que l'interface les connaît tous.
- Desktop/mobile : les appels passent par le cœur Rust ; la clé n'est jamais exposée au JavaScript des pages.
  Elle est rangée dans le **trousseau du système**, une par fournisseur (`ai:<fournisseur>`), jamais en base
  (`src-tauri/src/secrets.rs`, par `Ai::key` / `Ai::set_key` sur le trousseau `bestiaire-secrets` du kit). Une clé
  encore en base (migration des secrets reportée, trousseau indisponible) reste lue par `ai_complete`. `settings_get` renvoie la configuration
  sans la clé (`hasKey`), et `settings_set` garde celle du fournisseur quand l'interface n'en envoie pas. L'interface ne
  lit et n'écrit que les réglages listés dans `settings_access.rs`. Les connecteurs et la synchronisation passent par
  leurs commandes dédiées.
- Navigateur (version web) : SDK officiel `@anthropic-ai/sdk` pour Claude ou `fetch` vers un modèle local ou compatible
  OpenAI, en un seul morceau ; OpenAI, Gemini et Copilot sont réservés à l’application.
- Modèle Claude par défaut : `claude-opus-5-5`, avec repli automatique côté serveur en cas de refus
  (`fallbacks: "default"`).

### PDF à annoter (#108)

- **Modèle** (`features/ink/pdfBackground.ts`, testé) : une page de carnet porte `pdf = { ref, page, width, height }`
  (pièce jointe du PDF, numéro de page, taille affichée en points). Le cœur garde ce champ tel quel (méta de
  `notebook_pages`, opaque) ; aucune migration. La page PDF est **contenue** dans la page du carnet, à sa taille
  (`pdfFrame(bg, pageSize(page))` : A4 sans `size`, ADR 0022) : centrée en portrait, en haut en paysage. Une page
  qui porte la taille de son PDF en est donc remplie, sans second mode de placement. `insertPdfPages` ajoute une page par page du PDF,
  sur papier blanc uni, **à la taille de sa page de PDF** (`sizeForPdf`, « Taille des pages », plus haut : sans
  `size` pour un A4 en portrait), et remplace la page vierge d'un carnet neuf. Une page importée avant le lot 4
  reste telle qu'elle est.
- **Import et rendu** (`pdfDocument.ts`) : pdf.js, version « legacy » (WebView plus anciennes, WebKitGTK), chargé à
  la demande (`import()`) avec son worker ; l'analyse et le décodage n'ont jamais lieu sur le fil de l'interface. Le
  PDF est gardé en pièce jointe (synchronisée comme les autres), ses pages lues une à une pour leur taille. `PdfLayer`
  dessine la page entre le papier et l'encre, seulement à l'écran (pages virtualisées, miniatures par
  `IntersectionObserver`), dans un canevas hors écran recopié d'un coup, annulé quand la page sort ; trois documents
  au plus restent ouverts. Données de pdf.js (décodeurs wasm et leur repli JavaScript, CMaps, polices standard) :
  servies sous `/pdfjs/` par le greffon `pdfjsData` de `vite.config.ts` (copiées dans `dist/` au build, rien d'Internet). CSP :
  `script-src 'self' 'wasm-unsafe-eval'` pour ces décodeurs.
- **Liens du PDF** (#562, `pdfLinks.ts`, `PdfLinksLayer.tsx`) : les onglets et le calendrier d'un planificateur sont
  des liens internes, jusqu'à 100 000 par fichier. **Rien n'est lu à l'ouverture ni enregistré** : pas de champ de
  plus dans le carnet, pas de commande de plus dans le moteur.
  - **L'outil décide.** L'outil « Liens » de la barre du carnet (`Tool = 'links'`, proposé dès qu'une page porte un
    PDF) monte sur chaque page à l'écran une couche de boutons au-dessus de l'encre. Avec un autre outil, cette couche
    n'existe pas : aucun lien n'est lu et un tracé ne peut rien ouvrir. Dans ce mode, aucun tracé ne commence
    (`PageInk` rend la main), le doigt fait défiler, et les images et zones de texte de la page sortent du parcours
    de Tab et ne répondent plus au clavier (`PageObjects`, `locked`). Les commandes explicites de la barre (annuler,
    coller, importer, ajouter une page) restent permises. L'outil n'est proposé que si un fond PDF est lisible
    (`readPdfBackground`) ; s'il n'y en a plus, le carnet revient au stylo, et un PDF importé ensuite ne ramène pas
    l'outil Liens sans qu'on le choisisse.
  - **Lecture à la demande** (`pdfPageLinks`, `pdfDocument.ts`) : `page.getAnnotations()` de pdf.js pour la page
    affichée, analysée dans son worker, 120 ms après son arrivée à l'écran (une page qui ne fait que défiler n'est pas
    lue) ; les 32 dernières pages lues restent en mémoire. `readPdfLinks` ne garde que les annotations `Link` qui
    mènent quelque part (destination, action `NextPage` / `PrevPage` / `FirstPage` / `LastPage`, adresse `http`,
    `https` ou `mailto`), place leurs zones en unités de page par `pdfFrame` (rotation comprise,
    `convertToViewportPoint`), les borne à la page PDF et en garde 2 000 au plus par page, dans l'ordre de lecture.
  - **À l'appui** : la destination n'est cherchée qu'alors (`resolvePdfPage` : `getDestination` pour un nom,
    `getPageIndex` pour une référence), puis la page du carnet est trouvée **par son fond** (`notebookPageOf` : même
    pièce jointe, même numéro de page), pas par son rang : les pages peuvent avoir été déplacées. Destination
    introuvable ou page retirée du carnet : un message, et l'on ne bouge pas. Le saut est immédiat (pas de défilement
    animé à travers des centaines de pages) ; la page d'arrivée prend le focus et son haut n'est pas caché sous la
    barre collante du carnet (mesurée après le saut). Carnet fermé pendant la recherche : rien n'est dit.
  - **Retour** : la page quittée et la place où l'on en était vont dans un fil de 50 entrées (`trailAfter`), gardé
    le temps de la séance ; bouton « Revenir » de la barre et Alt + ← (`notebookBack`, écouté sur le carnet et non sur
    la fenêtre : dans l'arbre, la même touche range une page). Une page d'origine supprimée depuis est passée.
  - **Lien sortant** : un PDF vient d'ailleurs. Ni `file:`, ni `javascript:`, ni `tel:`, ni rien d'autre que le
    Web et le courriel ne devient un lien (`safeExternalUrl`, et pdf.js ne remplit `url` que pour une adresse
    absolue valide). Une adresse du Web qui porte des identifiants (`https://banque.exemple@autre.exemple/`, qui
    mène à `autre.exemple`) est refusée ; un courriel est réduit à ses destinataires (copie cachée, sujet, corps et
    pièce jointe retirés). Le titre d'une fenêtre tient sur une ligne et se coupe par la fin (dès 30 caractères
    sur un téléphone) : celui de `askConfirm` ne porte donc ni l'hôte, dont c'est la fin qui dit où l'on va, ni les
    destinataires. Le message, qui passe à la ligne n'importe où (`.confirm-message`), les donne en premier et en
    entier (`externalPlace` : `url.host`, port compris, en punycode pour un nom international), puis l'adresse
    complète ; une adresse coupée (`shownUrl`, confirmation et nom du lien) ne l'est jamais avant la fin de l'hôte.
    Puis `openExternal`. Les adresses locales (`localhost`, `127.0.0.1`, `[::1]`) restent permises : l'hôte est
    montré avant d'ouvrir.
  - **Clavier et toucher** : un arrêt de tabulation par page (« roving tabindex », revenu au premier lien si une
    relecture en donne moins), flèches d'un lien à l'autre, Début, Fin, Entrée ; avec Alt, Ctrl, ⌘ ou Maj, la
    couche laisse la touche (Alt + ← est le retour). Chaque lien s'annonce par son rang (« Lien 12 sur 400 ») : la
    page visée n'est connue qu'à l'appui. Un pointeur suit le lien sous le point visé, le plus petit si deux zones
    se recouvrent (`linkAt`, quel que soit le bouton du dessus) ; au doigt et au stylet, un appui à côté d'une
    petite zone suit le lien le plus proche dans la limite d'une zone de 44 px à l'écran ; à la souris, la zone
    exacte. Un clic reçu par un lien mais arrondi hors de toutes les zones (au bord, le navigateur donne `clientX` /
    `clientY` entiers) suit ce lien. Entrée ou Espace (un clic sans pointeur) suit le lien qui a le focus.
  - **Essais** : `pdfLinks.test.ts` lit de vrais PDF fabriqués par `test-fixtures/pdfMaker.ts` avec le vrai pdf.js
    (dont un fichier de 100 000 liens) ; `PdfLinksLayer.test.tsx` joue la couche seule (clic, zoom, clavier) et
    `NotebookLinks.test.tsx` le carnet entier. Aucun PDF de l'auteur dans le dépôt.
- **Export** : PDF (`export/annotatedPdf.ts`, pdf-lib chargé à la demande) : l'export habituel du carnet par pdfmake,
  zone du PDF laissée vide (`pdfUnder` : papier découpé autour, `outsideFrame`), puis chaque page d'origine glissée
  dessous, vectorielle (`embedPage`, boîte de recadrage, rotation `/Rotate` par `pdfPlacement`), dans une page du
  PDF à la taille de la page du carnet (ADR 0022, lot 3). SVG : la page PDF
  en image JPEG (`pdfPageImage`, environ 150 points par pouce).
  - **Poids** (#664) : une page se pose en deux temps. `importPages` copie d'abord, en un lot par PDF
    (`copyPages`, un seul copieur de pdf-lib), les pages réduites à leur dessin (contenu, ressources, boîtes,
    rotation) ; puis `embedPage` les pose, dans le même document. Posée d'un seul `embedPage`, chaque page
    recopiait tout ce qu'elle cite : les polices et les images communes (une fois par page), les pages visées par
    ses liens internes, avec leur contenu, et son propre contenu, que pdf-lib réécrit dans la page posée. Les
    copies de travail sont retirées avant l'enregistrement (`flush`, puis `context.delete`). Les contenus étaient
    déjà compressés : ils étaient écrits deux fois, pas en clair. Une page d'origine reprise par deux pages du
    carnet n'est posée qu'une fois.
  - **Mesures** (PDF fabriqué de 100 pages, une image commune à toutes ; carnet de 100 pages, trois traits et un
    autocollant par page ; original 0,56 Mo, calque de pdfmake 0,42 Mo) : 7,29 Mo avant, 1,05 Mo après. Avec douze
    liens internes par page (un planificateur à onglets, 0,58 Mo) : 62,47 Mo avant, 1,05 Mo après, et 1 s au lieu
    de 4,3 s. Pages rendues à l'identique, au pixel près. Le PDF annoté pèse ses deux sources, plus 355 octets
    d'assemblage par page (`annotatedPdfWeight.test.ts`).

### Assistant : discussion et actions personnelles (#7)

- **Panneau** `assistant` du dock (`features/ai/ChatPanel.tsx`), fermé par défaut ; ouvert par le menu Panneaux ou
  la palette. Conversation de la session seulement (`store/chat.ts`), rien n'est enregistré.
- **Contrat** : une consigne et un message (`AiRequest`), donc la conversation part en transcription
  (`chatRequest`, historique borné à 24 000 caractères, le dernier message toujours gardé) ; cela marche avec tous
  les fournisseurs, sans changer le cœur.
- **Page en contexte** : seulement si l'accord est coché, lue à l'envoi (`docToMarkdown`, 40 000 caractères au
  plus, troncature signalée au modèle). Seul un document peut être joint ; un journal verrouillé
  (`page_meta.appearance.journal.locked`, D5) ne l'est jamais (`isLockedJournal`).
- **Insérer** : dans l'éditeur ouvert (`useActiveEditor`), après le bloc du curseur, en blocs
  (`insertAfterSelection`). Réponses rendues par `MarkdownText` (nœuds React seulement, aucun HTML injecté).
- **Mes actions** : réglage `ai.actions` (`usePersonalActions`, autorisé dans `settings_access.rs`), gérées dans
  Réglages › IA, proposées dans l'Assistant et dans le menu IA de la sélection.
- **Commande « / IA »** (#21) : élément `ai` de `slashCommands.tsx` (proposé si `useAi` a une configuration), qui ouvre
  `AiSlashPrompt` par le store `useAiPrompt` ; `runAiWrite` (`lib/ai`) n'ajoute le contenu de la page que sur
  demande (case ou `PAGE_PROMPTS`). Les commandes « / » récentes sont gardées en local
  (`slashRecents.ts`, clé `notylus.slash.recents`, cinq au plus).

### Actions d'écriture (#104)

- **Sélection ou bloc** : `AiSelectionMenu` (barre de sélection) ; la poignée d'un bloc sélectionne son texte puis
  ouvre ce menu (`useAiMenu`). Le texte part en Markdown (`selectionMarkdown`, `editor.markdown.serialize`) et la
  réponse revient en blocs (`insertMarkdown`, `contentType: 'markdown'`). Une image en pièce jointe ou en `data:`
  ne part pas : le Markdown la cite par un repère (`inkoi-image:…`), et le bloc retrouve ses attributs quand la
  réponse revient avec lui. Actions : `AI_ACTIONS` (améliorer,
  reformuler, résumer, continuer, extraire les tâches) et `runAiTranslation` (langues `TRANSLATION_LANGUAGES`,
  noms par `Intl.DisplayNames`). Tâches extraites (`tasksFromAnswer`) ajoutées à une base par `getPage` +
  `addRow` + `updatePage` (`features/ai/aiText.ts`).
- **Toute la page** (menu de la page) : « Traduire la page » et « Mettre en forme » (`features/ai/pageAi.ts`,
  `store/pageAi.ts`, `PageAiPanel.tsx`). Seuls partent les blocs que le Markdown rend à l'identique
  (`roundTrips` : paragraphes, titres, listes, cases, citations, gras, liens…) ; couleur, mention, formule,
  code, ticket ou image restent tels quels et coupent la suite en morceaux d'au plus 6 000 caractères. La page est
  en lecture seule pendant la demande ; les réponses sont appliquées en une transaction (`applyRuns`), donc un seul
  « Annuler ». Arrêter garde les morceaux finis ; si la page a changé entre-temps (synchronisation), rien n'est
  appliqué.

### Relire et corriger (#103)

- **Envoi** : seulement au clic (menu de la page, barre de sélection). `reviewSegments` prend les blocs de texte
  (sans le code ; code en ligne et nœuds masqués par des espaces, ils ne peuvent pas être réécrits), en demandes de
  6 000 caractères au plus (`batchSegments`). Le modèle répond par un tableau JSON `{ i, find, replace, reason }`
  (`reviewRequest`, `parseReview`, testés dans `features/ai/review.test.ts`).
- **Dans la page** : extension `AiReview` (`features/ai/reviewPlugin.ts`), état d'un greffon ProseMirror : extrait
  barré et remplacement en décorations, rien n'est écrit. Les blocs envoyés sont suivis à travers les modifications
  (`anchors`) ; une réponse ne vise que les blocs restés identiques, une proposition dont l'extrait change
  disparaît.
- **Accepter** : `insertText` ; « Tout accepter » en une transaction, donc un seul « Annuler » (Yjs). Panneau :
  `ReviewPanel.tsx`, état des demandes : `store/review.ts`. Démo : relecture simulée (`simulateReview`).

## Notes vocales (#321)

- **Enregistrement** (`features/voice/recorder.ts`) : micro → `MediaRecorder` (Opus en WebM, sinon M4A ou
  Ogg selon la WebView) → un morceau par seconde, écrit par `recordings_append` (`src-tauri/src/recordings.rs`,
  `sync_data` à chaque morceau) dans `recordings/<id>.part`, décrit par `<id>.json` (type, début, page).
  `recordings_finish` en fait une pièce jointe ; un enregistrement interrompu reste là et `RecoveryHost` le
  propose au lancement (ou quand un bloc qui enregistrait disparaît), sans rien jeter seul.
- **Bloc** : le bloc fichier (`attachment`) avec `record: true` montre l'enregistreur, puis devient la pièce
  jointe du son (exports, recherche et synchronisation inchangés). Lecteur `AudioPlayer` : vitesse 1×, 1,5×,
  2×, position gardée sur l'appareil (`localStorage`), durée des WebM retrouvée par un saut à la fin.
- **Note rapide** : bouton micro, sons joints sous le texte (`QuickNoteDraft.audio`). La fenêtre a les seules
  permissions d'enregistrement en plus.
- **Dictaphone** (`DictaphoneImport`, Réglages › Données) : une note par fichier audio, datée d'après sa date
  de modification, dans le dossier choisi.
- **Micro** : `NSMicrophoneUsageDescription` dans `src-tauri/Info.plist` (macOS) ; refus expliqué
  (`micError`). Aucun son ne quitte l'appareil.

### Transcription sur l'appareil (#322)

- **Moteur** : crate `inkoi-transcribe` (whisper.cpp par `whisper-rs`, sans Tauri ni réseau). Modèles
  multilingues `tiny`, `base`, `small` (`MODELS` : taille et SHA-256 des fichiers de
  `ggerganov/whisper.cpp` sur Hugging Face), téléchargés à la demande par `transcribe_download` dans
  `models/whisper/` sous un nom `.partiel`, puis vérifiés et renommés (`install`) : un fichier altéré
  est effacé, jamais lu. Compilation : cmake, un compilateur C++ et libclang : `whisper-rs-sys` génère les liaisons C
  par bindgen sur chaque machine. Ne pas utiliser ses liaisons fournies (`WHISPER_DONT_GENERATE_BINDINGS`) : générées
  sous Linux, elles contiennent les types de `stdio` de la glibc avec des tailles vérifiées à la compilation, fausses
  sous Windows (`long` de 4 octets, erreur E0080 sur `_IO_FILE`). Le crate `cmake` choisit le générateur Visual Studio
  installé : avec Visual Studio 2026, il faut CMake 4.2 ou plus (générateur « Visual Studio 18 2026 », README).
- **Son** : décodé par la WebView (`decodeAudioData`, tous les formats qu'elle lit, Opus/WebM compris)
  puis rééchantillonné en 16 kHz mono par un `OfflineAudioContext` ; le PCM part en binaire brut vers
  `transcribe_run`, qui transcrit dans `spawn_blocking` (progression `inkoi://transcribe`, annulation
  par le rappel d'abandon de whisper.cpp). Rien ne quitte l'appareil. 13 s de parole : ~2 s avec `tiny`.
- **Bloc** `transcript` (`features/voice/transcript.tsx`) : `{ attachmentId, language, segments }`,
  inséré sous le son en un pas d'historique. Un clic sur une phrase lit le son à cet endroit, la phrase en cours est
  surlignée. « Corriger » (`TranscriptEdit`, règles dans `transcriptEdits.ts`) modifie les phrases, écrites en
  quittant leur champ, en sortant du bloc ou après 10 s sans frappe. Limite : les phrases sont un seul attribut du
  bloc, réécrit en entier ; si deux appareils en corrigent deux en même temps, une seule correction survit. Indexé
  par la recherche (cas partagés `search_cases.json`), exporté en paragraphes horodatés.
- **Automatique** (`features/voice/autoTranscribe.ts`, réglage désactivé par défaut) : une file dans la fenêtre
  principale, une note à la fois, par `transcribe_run` seulement (jamais `ai_transcribe`). Y entrent la fin d'un
  enregistrement, les notes d'un import de dictaphone, un enregistrement récupéré, et les sons d'une note rapide une
  fois écrite. Une transcription demandée à la main passe devant : celle en cours s'arrête et reprendra du début.
  Avant de lire un son, la file regarde sa page (`voiceNoteState`) : déjà transcrite ou supprimée, la note sort de la
  file ; journal verrouillé ou lecture seule, elle attend que la page se rouvre, et les suivantes passent devant.
  Réglage et file sont dans le `localStorage` (`inkoi.transcribe.auto`, `inkoi.transcribe.queue` : identifiants et
  échecs, jamais le son ni le texte), donc propres à l'appareil, comme les modèles installés. Au lancement suivant la
  file reprend ; après deux arrêts brutaux pendant la même note, elle n'est plus relancée. `insertTranscript` pose le
  bloc dans l'éditeur ouvert (un pas d'historique à part de la frappe) ou, page fermée, sous le gel d'« Alléger les
  pages » (`editorFreeze.ts`), avec une version automatique d'avant.
- **Mettre en forme** (`FormatTranscriptDialog`, `formatTranscript.ts`) : le texte horodaté (jamais le son)
  part au fournisseur affiché avant l'envoi, par morceaux de 12 000 caractères coupés entre deux phrases
  (titre et résumé au premier). Les dates reviennent `@AAAA-MM-JJ` et deviennent des mentions
  (`datesToMentions`) ; le tout s'insère sous la transcription ou la remplace, en une commande (un Annuler).
- **Par le fournisseur d'IA** (second choix de `TranscribeDialog`, après l'appareil) : `ai_transcribe` lit la pièce
  jointe et l'envoie telle quelle à `Ai::transcribe` du kit (API `audio/transcriptions` d'OpenAI, d'un modèle local
  ou d'un point d'accès compatible ; `Provider::transcribes`), annulable par `ai_cancel`. Le nom du fournisseur est
  affiché avant l'envoi, rien ne part sans le clic sur « Envoyer ». Plus de 25 Mo : `audioTooLarge` avant tout envoi
  (le message conseille l'appareil) ; fournisseur sans transcription : `aiTranscribeUnsupported`. Les phrases
  reviennent dans le même format (`Transcript`), donc le même bloc.

## Blocs de commande (#318)

Un bloc de code avec l'attribut `command` (et `commandId`, identifiant donné au premier geste)
devient un **bloc de commande** : du texte avec un bouton « Exécuter », comme un livre interactif
qui ne fait rien de lui-même. Les exports le rendent comme un bloc de code `shell`.

- **Un seul chemin vers une exécution** : `execute` de `features/commands/CommandBlock.tsx`,
  appelé par le clic (ou Entrée, Espace) sur le bouton. Aucun effet, chargement, collage,
  synchronisation, import ni outil d'IA n'y mène (garde-fou testé dans `commands.test.ts`).
- **Confirmation** : la commande exacte et son dossier, la première fois ; « Ne plus demander »
  garde l'empreinte SHA-256 (commande + dossier) dans `commands.blocks.approved`. Un seul
  caractère changé, ou un autre dossier, redemande.
- **Moteur** (`src-tauri/src/shell.rs`) : refuse tant que `commands.blocks.enabled` est faux
  (désactivé par défaut, jamais repris d'une archive : `data::importable`). Le dossier de
  travail d'un bloc n'est fixé que par le sélecteur du système (`shell_pick_dir`) et rangé dans
  `commands.dirs`, hors de `settings_access` : ni l'interface ni une page ne peuvent désigner un
  dossier. Shell : `$SHELL -l -c` sous Unix (le `PATH` de l'utilisateur), PowerShell sous
  Windows, ou celui choisi. Sorties ligne à ligne par `inkoi://shell` (2 Mo au plus), arrêt
  du groupe de processus (`SIGTERM` puis `SIGKILL`, `taskkill /T` sous Windows). Sous Unix, le
  signal part par l'appel système `killpg` (`signal_group`), jamais par le programme du
  système : celui de procps-ng, sous Linux, lit un numéro négatif comme une option et n'en garde
  que le premier chiffre, ce qui visait un autre groupe ou tous les processus de l'utilisateur.
  Les numéros de groupe 0 et 1 sont refusés, et un essai de source interdit de relancer ce
  programme depuis `src-tauri/src` ou `crates/`.
- La sortie n'est jamais enregistrée dans la page ; couleurs ANSI lues par `@bestiaire/log-render`,
  jetons `--ansi-*` de `themes.css` tirés de chaque palette.
- Un bloc copié garde son `commandId` : sur le même appareil, il retrouve le même dossier.

## Orthographe (#103)

- **Hunspell en WebAssembly** (`hunspell-asm`) dans un Web Worker (`src/lib/spell/worker.ts`, repris de Gitsune) ;
  dictionnaires `dictionary-fr`, `-en`, `-en-gb`, `-sr-latn` copiés dans le build et chargés à la première
  vérification d'une langue. Aucun service en ligne.
- **Éditeur** : extension `Spellcheck` (`features/editor/spellcheck.ts`), ajoutée par l'éditeur des pages et celui
  du contenu des lignes (pas par `documentExtensions`, partagé avec les tests). Fautes en décorations, vérifiées
  après 300 ms de pause ; chaque bloc garde ses mots en cache tant qu'il ne change pas, le worker garde la réponse
  de chaque mot. L'orthographe de la WebView est coupée (`spellcheck="false"`) pour ne pas souligner deux fois.
- **Menu** : clic droit, touche Menu ou Maj+F10 sur un mot souligné ; F7 va à la faute suivante. Réglage
  `editor.spell` (`store/spell.ts`) : activé, langues (vide : celles de l'interface), dictionnaire personnel ;
  « Ignorer » vaut jusqu'à la fermeture.

Définition par l'IA (L1.10) : « Définir » dans le menu d'un mot souligné (`spellcheck.ts`), dans le menu IA de la
sélection et par le raccourci nommé `define`. `features/ai/define.ts` prend la sélection (ou le mot au curseur) dans
un seul bloc et sa phrase (`contextAround`), rien d'autre ; `lib/ai/define.ts` (pur, testé) écrit la consigne, lit la
réponse JSON (repli sur le texte) et garde les réponses de la session en mémoire. La bulle (`DefinitionPopover`,
montée une fois dans `App.tsx`, store `useDefinition`) agit sur la vue de l'éditeur d'où vient la demande : synonyme
qui remplace l'expression (seulement si elle est toujours à sa place), définition en note de bas de page.

## Connecteurs

Un connecteur publie un **manifeste** (identité, permissions, actions décrites par un schéma JSON) et implémente
`invoke(action, input)`. Il est désactivé par défaut ; l'utilisateur l'active après avoir vu ses permissions.

Un connecteur peut avoir des **réglages** (`config()` / `configure()`) : l'application les enregistre
(`connectors.config.<id>`) et les recharge au démarrage ; l'interface ne reçoit qu'une version sans secrets.

**Kit du Bestiaire** (#217) : le contrat (trait `Connector`, manifeste, registre, erreurs codées), Jira, Confluence
et le webhook viennent du crate `bestiaire-connectors` du sous-module `vendor/bestiaire`, partagé avec Gitsune et
Baku ; les types et règles côté interface, de `@bestiaire/connectors` (`src/lib/jira.ts` et `confluence.ts` les
réexportent et gardent l'état, le collage et les demandes groupées). `crates/inkoi-connectors` ne garde que Notion
(il écrit des pages : `inkoi-core`) et Google Agenda (OAuth, cache de l'agenda), et assemble le registre
(`registry` : webhook, Jira, Confluence et GitHub du kit). Points communs du kit :

- **Erreurs codées** `{ code, subject?, detail? }`, sans texte dans le moteur : `noSite`, `issueNotFound`,
  `accountRequired`, `shortLink`, `tokenRejected`, `rateLimited`… converties en `connector…` par
  `src-tauri/src/error.rs` et traduites dans `locales/*/errors.ts`.
- **Réseau** : un client `bestiaire-net` par connecteur, user agent `Inkoi/<version>`, 15 s par requête, reprises
  des lectures sur 429 / 503 selon `Retry-After` (20 s au plus ; au-delà, `rateLimited` tout de suite), jamais d'une
  écriture. Internet public seulement : un Data Center interne est déclaré site par site (« Serveur du réseau
  local », `localNetwork`). Les sites auto-hébergés enregistrés avant le kit gardent cet accès
  (`inkoi_connectors::migrate_config`) jusqu'à leur prochain enregistrement.
- **Hébergement** Cloud ou auto-hébergé : choix de l'utilisateur enregistré dans le site ; le formulaire le propose
  d'après l'adresse (`suggestDeployment`), le moteur ne le devine jamais.
- **GitHub** (C3.1) : le connecteur du kit (repris de Gitsune), enveloppé par `inkoi_connectors::github::InkoiGitHub`
  pour les réglages d'Inkoi : portées `repo`, `read:org`, `project` ; connexion par code seulement si l'application
  OAuth d'Inkoi existe (`CLIENT_ID` ou variable de compilation `INKOI_GITHUB_CLIENT_ID`), sinon les actions
  `login_*` sont retirées du manifeste et l'interface (`src/lib/github.ts`, `GitHubSettings`) ne propose que le jeton
  personnel. Comptes dans la configuration du connecteur, jetons au trousseau
  (`connector:github:accounts/<id>/auth/token`) ; un compte connecté par code est enregistré par le moteur
  (`take_updates`), le jeton ne passe jamais par l'interface.
- **GitHub hors ligne** (C3.2) : `src-tauri/src/github.rs` (commandes `github_read`, `github_write`,
  `github_outbox*`) sur la règle de `inkoi_connectors::github_offline` et les tables locales de
  `inkoi_core::offline` (ni synchronisées, ni archivées) :
  - **lecture** : chaque réponse des lectures (`READ_ACTIONS` : dépôts, issues, détail, étiquettes et personnes,
    projets, tableaux) est gardée par compte et par demande (`connector_cache`, clé = action + paramètres triés,
    2 000 réponses au plus par compte) ; sans réseau (`network`, `timeout`), la dernière revient avec sa date et
    `offline: true` ;
  - **écriture** : sans réseau, `create_issue`, `update_issue`, `comment_issue`, `move_project_item` et
    `add_to_project` attendent dans `connector_outbox`, dans l'ordre, avec les valeurs que l'utilisateur avait
    sous les yeux (`base`, `issueBase` côté interface) ; elles sont rejouées au retour du réseau (évènement
    `online`, 2 s après) et au lancement, un rejeu à la fois ;
  - **règle de conflit** : au rejeu, les valeurs actuelles des issues modifiées sont relues en un lot (action
    `issue_snapshots` : une requête GraphQL à alias par dépôt, 50 issues au plus). Un champ que le serveur n'a
    pas changé depuis `base` part ; un champ déjà à la valeur voulue n'est pas renvoyé ; un champ changé
    autrement : **le serveur gagne**, rien n'est écrasé, la modification reste dans la file en conflit avec
    les valeurs du serveur et est **proposée de nouveau** (Réglages › Connecteurs › GitHub) : appliquer quand
    même (les valeurs du serveur deviennent la base), publier sa version en commentaire (titre, description)
    ou l'abandonner (confirmé). Listes comparées sans casse ni ordre, textes sans blancs finals. Commentaires,
    issues créées et déplacements n'ont pas de conflit. Une modification refusée (droits, issue supprimée,
    compte retiré) reste en échec, visible, jusqu'au choix de l'utilisateur : jamais perdue ;
  - le réseau perdu pendant un rejeu l'arrête : ce qui n'est pas parti reste entier dans la file. Un compte
    retiré perd ses réponses gardées, pas ses modifications en attente.
- **Issues GitHub** (C3.3) : vue principale `view: 'github'` (`features/github/GitHubIssues.tsx`, chargée à la
  demande), état dans `store/githubIssues.ts`, règles pures dans `features/github/issuesModel.ts`. Liste lue par
  l'action `issues` du kit, paginée par curseurs (100 par requête, 1 000 au plus, `IssueQuery.limit`, filtres
  `assignee` et `milestone`) ; liste virtualisée (`@tanstack/react-virtual`, lignes en `memo`). Lectures par
  `githubRead`, écritures par `githubWrite` avec la `base` de l'issue affichée : sans réseau, cache et file (C3.2) ;
  la modification s'affiche tout de suite (`applyPatch`), la liste et l'issue sont relues après un rejeu.
- **Bloc d'issue** (C3.4) : nœud `githubIssue` de l'éditeur (`features/editor/GitHubIssueBlock.tsx`), attributs
  `reference` (`owner/repo#n`), `accountId`, `issue` (dernière version connue), `offline`, `fetchedAt`. Lecture par
  `githubRead('issue')` : sans réseau, la réponse du cache revient marquée `offline`, et la copie gardée dans le bloc
  reste lisible même sans cache (exports compris). Références lues par `features/github/issueRef.ts` (adresse ou
  `owner/repo#n`, compte choisi par l'hôte) ; une adresse ou une référence collée dans une ligne vide devient un bloc.
  Un clic ouvre l'issue dans la vue Issues (`reveal`). Pièces communes à la vue et au bloc : `IssueBits.tsx` et
  `github.css`, pour que l'éditeur n'embarque pas la vue.
- **Projets GitHub** (C3.5) : onglet « Projets » de la vue GitHub (`useUiStore.githubTab`, onglets
  `GitHubTabs.tsx`), vue `features/github/GitHubProjects.tsx` chargée à la demande, état dans
  `store/githubProjects.ts`, règles pures dans `features/github/projectsModel.ts` (colonnes d'un champ à choix
  unique ou itération, déplacement, filtre façon GitHub). Projets par `account_projects` (compte et organisations, une
  requête) et `projects` (dépôt ouvert dans les issues), tableau par `project_board` (champs, vues enregistrées,
  `values` de chaque élément), lectures gardées (C3.2). Déplacement par `move_project_item` (option ou
  `iterationId`), affiché tout de suite et mis en file sans réseau ; ajout par `add_to_project` (identifiant global de
  l'issue, lu par `issue`). Kanban avec dnd-kit (souris, doigt, clavier) et menu « Déplacer vers » ; liste
  virtualisée, regroupée par le champ de la vue. Sans portée `read:project`, la vue l'explique.
- **Liens vers les issues** (C3.6) : un bloc `githubIssue` crée dans `links` une ligne vers `github:owner/repo#n` (en
  minuscules, `links::issue_target`) : genre `issue` depuis un document, `roadmap-item` depuis le contenu d'une ligne de
  base (élément de roadmap). Le détail d'une issue liste ces pages (`IssueInInkoi`, rétroliens de la cible). L'aperçu
  d'une ligne (`db_rows::preview`, `rowPreview`) porte un ticket `github` avec l'état gardé dans le bloc (`open`,
  `closed`, `not-planned`) : visible hors ligne sur les cartes et les lignes de la chronologie (`RowTickets`). Les
  blocs posés avant sont indexés au prochain enregistrement de leur page.
- **Dépôts GitHub** (C3.7) : onglet « Dépôts » (`GitHubRepos.tsx`, chargé à la demande), état dans
  `store/githubRepos.ts`, règles pures dans `features/github/reposModel.ts` (filtres, tri, propriétaires, totaux).
  Action `repository_overview` du kit : une requête GraphQL par page de 100 dépôts (300 lus), compteurs d'issues et de
  PR ouvertes compris, lecture gardée (C3.2). Liste virtualisée ; un clic ouvre les issues du dépôt.
- **Pull requests GitHub** (C3.8) : onglet « Pull requests » (`GitHubPulls.tsx`, chargé à la demande), état dans
  `store/githubPulls.ts`, règles pures dans `features/github/pullsModel.ts` (listes, filtre, propriétaires suivis
  mémorisés par compte), ligne commune `PullRow` (`PullBits.tsx`). Action `pull_request_lists` du kit : une recherche
  par liste (`author:@me`, `review-requested:@me`, `assignee:@me`, `user:` des propriétaires suivis, cinq au plus),
  toutes dans une seule requête GraphQL, avec vérifications, relecture, conflits (`mergeable`) et étiquettes ; lecture
  gardée (C3.2). Bloc `githubPullRequests` de l'éditeur (`GitHubPullsBlock.tsx`) : liste choisie et quinze premières
  PR enregistrées dans le document, exportées en tableau (`githubPullsCollection`).
- **Outils de l'IA** (C4b.1) : les actions des connecteurs activés, proposées au modèle dans l'Assistant (interrupteur
  désactivé par défaut). Règle dans `inkoi_connectors::ai_tools` (testée) : catalogue tiré des manifestes (`connecteur__action`,
  JSON Schema des manifestes), actions de compte cachées (`HIDDEN`), lectures listées par connecteur (`READS`, dont
  les exécutions, journaux de jobs et alertes de sécurité de GitHub ; un essai oblige à classer toute action de GitHub) — **toute autre
  action est une écriture** — et `authorize` : une écriture sans `confirmed` est bloquée. Commandes (`src-tauri/src/ai_tools.rs`) :
  `ai_tools`, `ai_converse` (un tour en flux, `Ai::stream` du kit, outils compris ; rien n'est exécuté), `ai_tool_run` (même
  chemin que `connectors_invoke`, journal `ai.toolLog` de 200 entrées), `ai_tool_log(_clear)`. Boucle de conversation pure
  (`lib/ai/tools.ts`, `runToolConversation`) : lectures automatiques, accord demandé pour chaque écriture (carte
  `ConfirmWrite`), six tours au plus. La garde du journal verrouillé s'applique avant l'envoi.
- **Client MCP** (C4b.2) : connecteur `mcp` (`crates/inkoi-connectors/src/mcp/`). Réglages `{ servers: [{ id, name,
enabled, transport }] }`, transport stdio (`command`, `args`, `env: [{ id, secret }]`) ou HTTP (`url`, `token`) ; secrets
  au trousseau par les champs `secret` / `token` (`credentials`), gardés quand l'interface les renvoie vides (`merge`),
  jamais rendus (`public` : `hasToken`, `hasSecret`). `protocol.rs` : JSON-RPC 2.0, `initialize` (2025-06-18, aucune
  capacité cliente : le serveur ne peut rien demander d'autre qu'un `ping`), `tools/list` paginé, lecture des résultats.
  `session.rs` : flux ligne à ligne générique (stdio, ou mémoire dans les tests), processus lancé sans shell
  (`kill_on_drop`, `cmd /C` sous Windows pour `npx`), fin de `stderr` gardée pour expliquer un échec, 16 Mo par message.
  `http.rs` : Streamable HTTP (réponses JSON ou SSE, `Mcp-Session-Id`, `DELETE` en fin de session). Une session par
  action ; liste des outils gardée dix minutes (`catalog`). Outils proposés à l'IA par `ai_tools::mcp_catalog`
  (`mcp__<serveur>__<outil>`, **toujours des écritures**) et appelés par l'action `call`. Essai de bout en bout :
  `tests/mcp_stdio.rs` lance le serveur de référence `examples/mcp_reference_server.rs` ; contre un serveur réel :
  `cargo run -p inkoi-connectors --example mcp_probe -- stdio npx -y @modelcontextprotocol/server-everything`.
- **Serveur MCP d'Inkoi** (C4b.3) : `inkoi --mcp --data <dossier>` (`src-tauri/src/mcp_server.rs`, lancé avant
  l'instance unique dans `main.rs`), transport stdio repris de Gitsune (`inkoi-core/src/mcp.rs`). Base ouverte par
  `open_database` : connexion `query_only` ([`SqliteStore::open_reader`]), refusée si son schéma n'est pas celui de la
  version (le serveur ne migre jamais). Réglages `{ enabled, spaces }` dans `mcp.json` à côté de la base (propres à
  l'appareil, jamais synchronisés), écrits par `mcp_server_set` ; désactivé, le serveur refuse de démarrer. Outils
  `list_spaces`, `search_pages` (FTS5), `list_pages` (par l'index du parent), `read_page` (texte des blocs par
  `search::extract`, tronqué), `list_tasks` (index des dates) : tous `readOnlyHint`. Entrée scellée du journal
  (`content LIKE '{"$sealed":%'`) et espaces non choisis filtrés dans chaque requête, index compris.
- **Statistiques GitHub** (C3.9) : onglet « Statistiques » (`GitHubStats.tsx`, chargé à la demande), état dans
  `store/githubStats.ts`, règles pures dans `features/github/statsModel.ts` (échelle, barres, mémoire du dépôt et de la
  période), graphique `WeekChart.tsx` (SVG, séries `--series-1` / `--series-2`, survol et flèches, tableau des
  données). Action `contributor_stats` du kit : `/stats/contributors` et une requête GraphQL de compteurs, en
  parallèle ; une réponse 202 (GitHub calcule) revient en `computing` et le store refait l'essai (2 s, 4 s, 8 s…).
  Le cœur relit le cache avant le réseau pour les actions de `github_offline::MAX_AGE` : une réponse complète de
  moins d'une heure est rendue sans requête (`fresh_enough`).
- **Jeton partagé** : le manifeste de Confluence déclare `credentialsFrom: "jira"` ; `connectors_set_config` passe
  alors `tokenFrom` à `bestiaire_connectors::credentials::borrow_tokens`, sans identifiant écrit en dur.

**Jira** (kit : `bestiaire-connectors/src/jira`) : plusieurs sites, Cloud (e-mail + jeton d'API) ou auto-hébergé
(jeton d'accès personnel, identifiant + mot de passe) ou public (anonyme). Les tickets passent par l'API REST v2,
commune aux deux ; la recherche par `/rest/api/3/search/jql` sur Cloud et `/rest/api/2/search` en auto-hébergé.
Une adresse choisit son site d'elle-même (hôte + chemin de base). Le bloc `jiraIssue` de l'éditeur garde la dernière
version du ticket (affichage hors ligne, exports) et la recharge si elle date de plus de 10 minutes. Les rechargements
d'une page ne font qu'une requête par site : `fetchJiraIssue` (`src/lib/jira.ts`) regroupe les demandes des blocs
dans l'action `get_issues` (JQL `key in (…)`, 100 clés par lot) ; sur Cloud, une clé inexistante fait refuser toute la
requête, qui est relancée une fois sans les clés citées dans l'erreur. Le menu contextuel d'un ticket (clic droit,
touche Menu ou Maj+F10) utilise `Menu` de la suite (`src/bestiaire/Menu.tsx`).

**Notion** (`crates/inkoi-connectors/src/notion`, commandes `notion_import` / `notion_cancel`, `src-tauri/src/notion.rs`) :
import de pages et de bases partagées avec une intégration interne, en lecture seule. Le jeton (champ `token` des
réglages) va au trousseau ; l'interface ne voit que `hasToken`.

- `client.rs` : en-tête `Notion-Version: 2026-03-11` (sources de données), une requête toutes les 340 ms au plus
  (3 par seconde, file commune), reprise sur `429` / `529` / `502-504` après `Retry-After` (puis attente croissante,
  5 reprises), sauf `public_api_request_blocked`. Annulation vérifiée avant chaque requête et pendant les attentes.
- `fetch.rs` : chaque page (`/v1/pages/{id}`) avec ses blocs (`/v1/blocks/{id}/children`, paginé, récursif ; un bloc
  synchronisé est lu sous l'original), chaque base (`/v1/databases/{id}` → `data_sources`, schéma par
  `/v1/data_sources/{id}`, lignes par `POST /v1/data_sources/{id}/query`). Les sous-pages et bases incorporées
  suivent. Les fichiers hébergés par Notion (adresse signée valable une heure, hôtes `*.amazonaws.com`,
  `file.notion.so`…) sont téléchargés dès la page lue ; un fichier externe garde son adresse. La conversion
  (`inkoi_core::notion::api`, mêmes blocs et même rapport que le ZIP) se fait une fois tout lu.
- Lignes d'une base (ADR 0021, lot R1.5) : leur corps devient leur contenu, leur couverture et leur icône une pièce
  jointe s'il s'agit d'une image hébergée par Notion (préparée comme une image de bloc ; un emoji ou une image
  externe restent tels quels, jamais une image `data:`), même pour une ligne cochée seule et lue d'abord comme une
  page. Une icône gardée avec ses métadonnées, faute de savoir les retirer, figure au rapport (`metadataKept`). Une
  icône hébergée coûte une requête par ligne, deux pour une ligne lue d'abord comme page. Un lien vers une ligne (mention, lien dans le texte, bloc « lien vers une page ») mène à la ligne :
  `PageRef.row`, `pageMention` ou `pageLink` avec `rowId`, jamais une vue de toute la base.
- Écriture en une transaction (`import::write_pages`, puis `import::update_pages` pour les pages déjà importées dont
  l'utilisateur a confirmé la mise à jour, `askConfirm`). Interrompu ou en échec : rien n'est écrit, les fichiers
  téléchargés sont effacés. Avancement : événement `inkoi://notion-progress`.
- Interface : `NotionSettings.tsx` (guide, jeton, test) et `NotionImportDialog.tsx` (arbre à cases tiré de
  `/v1/search`, progression, annulation, rapport). Moteur démo : espace simulé (`backend/demoNotion.ts`).
- Couleurs du texte et du surlignage de Notion : les teintes de `TEXT_COLORS` (copie dans `notion/blocks.rs`,
  vérifiée par `contentColors.test.ts`). Couverture reprise si c'est une image externe en `https:`.

Au-delà du ticket seul (épique #165) :

- **Listes** (`query`, bloc `jiraList` : « Liste Jira », « Mes tickets Jira ») : requête JQL ou filtre enregistré
  (`filter = ID` ; `filters` liste les favoris puis, sur Cloud, `/filter/search`). Pagination par `nextPageToken`
  (Cloud) ou `startAt` (auto-hébergé), 100 tickets par page, 500 par défaut et 1 000 au plus ; seuls les champs
  affichés sont demandés. Liste virtualisée (`@tanstack/react-virtual`), tri et colonnes au choix.
- **Tableaux** (`boards`, `board`, bloc `jiraBoard`) : API Agile, colonnes et ordre de la configuration du tableau,
  tickets du sprint actif (Scrum) ou du flux (Kanban : non terminés, ou terminés depuis 14 jours), par lots de 50.
- **Suivi** (`src/store/jiraWatch.ts`) : une interrogation espacée (5 minutes par défaut, réglable), suspendue hors
  ligne et fenêtre cachée, sur les sites avec un compte. Les tickets assignés sont comparés aux clés de la dernière
  interrogation (`jira.watch.state`) : seuls les nouveaux sont notifiés, jamais au premier passage.
  Ces tickets deviennent aussi des tâches (#202, sans requête de plus) : ceux qui ont une échéance rejoignent
  l'agenda (`useAgenda.jira`), donc les groupes datés, la pastille et la boucle des rappels (le jour même ou la
  veille à 9 h ; la date fait partie de la clé du rappel, une échéance déplacée le réarme) ; les autres ont leur
  section. En lecture seule : un clic ouvre le ticket, rien ne part vers Jira. Le dernier état (clé, résumé,
  statut, échéance) est gardé pour l'affichage hors ligne.
- **Mentions** (`mentions`) : JQL n'a pas d'opérateur « mentionné ». Les candidats (en cours, mis à jour depuis
  30 jours, observés ou contenant le nom affiché) sont vérifiés dans la description et les commentaires (nœud
  `mention` de l'ADF, `[~nom]` du balisage wiki). Ils rejoignent le panneau Tâches, en lecture seule et masquables.

Les listes et tableaux gardent leur dernier résultat dans le document (réduit par `compactIssue`), pour l'affichage
hors ligne et les exports (titre suivi d'un tableau). Leurs vues sont chargées par `React.lazy`. Essai en direct :
`cargo run -p bestiaire-connectors --example jira -- https://issues.apache.org/jira HADOOP-1`, depuis
`vendor/bestiaire`. Le kit ajoute « mes tickets ouverts » (action `my_issues`), pas encore utilisée par Inkoi.
**Confluence** (kit : `bestiaire-connectors/src/confluence`, épique #191) : mêmes formes de sites et d'identifiants
que Jira (compte Atlassian). Les listes passent toutes par une recherche CQL, une requête par liste (pages de 100) :
`/wiki/rest/api/search` sur Cloud (champs `content.space,content.version`, page suivante par le `cursor` de
`_links.next`), `/rest/api/content/search` en auto-hébergé (`space,version`, `start`). Seuls les paramètres de
`_links.next` sont repris, jamais l'adresse : la requête reste sur le site configuré, et l'adresse de chaque page est
construite depuis lui. Pages favorites (`favourite = currentUser()`) et suivies (`watcher = currentUser()`, bloc
`confluenceList`), carte d'une page collée (`confluencePage` : `…/pages/<id>`, `?pageId=`, billets, ou
`/display/ESPACE/Titre`, cherché par espace et titre) ; les cartes d'une page Inkoi se rechargent en une requête
`id in (…)` par site (`fetchConfluencePage`). Un site Confluence peut reprendre le jeton d'un site Jira : l'interface
envoie `tokenFrom: <site Jira>` et le cœur (`credentials::borrow_tokens` du kit) copie le jeton d'un trousseau à l'autre,
seulement si les deux adresses ont le même hôte. Les blocs gardent leur dernier résultat (hors ligne, exports en
tableau ou en aperçu de lien).

**Suivi d'une page Confluence** (`src/store/confluenceWatch.ts`, #193) : « Suivre cette page » dans le menu d'une carte
ou d'une liste ; « Suivre aussi dans Confluence… » ajoute l'utilisateur aux observateurs (`POST
/user/watch/content/<id>`, en-tête `X-Atlassian-Token: no-check`) après `askConfirm`, et l'arrêt du suivi propose de
même de le retirer. Les pages suivies (identifiant, titre, adresse, dernière version vue) sont dans
`confluence.watch.state`. Une interrogation espacée (5 minutes par défaut, réglable, suspendue hors ligne et fenêtre
cachée) fait une requête par site pour toutes ses pages suivies (action `changes` : `id in (…) and lastmodified >=
"AAAA-MM-JJ"`, la veille de la dernière interrogation car les dates CQL suivent le fuseau du compte). Seule une
version plus récente que la dernière vue, faite par quelqu'un d'autre (`byMe`, comparé à `accountId` sur Cloud,
`userKey` ou `username` en auto-hébergé, lus une fois par `/user/current`), donne une notification système : jamais
pour ce qui précède le suivi.

Les jetons sont rangés dans le trousseau du système (`connector:<id>:<chemin>`, par exemple
`connector:jira:sites/acme-0/auth/token`) ; la base ne garde que la configuration sans eux, et l'interface ne reçoit
que `hasToken`. Les secrets en clair des versions précédentes sont déplacés au trousseau au lancement, puis la base est
purgée (`VACUUM`) ; si le trousseau est indisponible, rien n'est effacé et l'essai recommence au lancement suivant.

**Sous macOS, un seul élément pour tous les secrets** (`src-tauri/src/secrets/bundle.rs`, `BundleStore`). Le trousseau
de macOS (trousseau « fichier », seul accessible sans compte de développeur Apple, celui de la crate `keyring`) protège
chaque élément par sa liste d'accès, où l'application est inscrite par l'exigence désignée de sa signature : une
version qu'il ne reconnaît pas pose une question par élément (cinq demandes au lancement pour cinq secrets, constat du
30 novembre 2026). Tous les secrets d'Inkoi (clés d'IA, jetons des connecteurs, clé du coffre) vont donc dans
l'élément `secrets` du service `Inkoi`, en JSON (`{"format":1,"secrets":{clé: valeur}}`) : une demande au plus. La
signature stable (docs/SIGNATURE.md, « Signature du code macOS ») supprime aussi celle-là d'une version à l'autre.

- **Lecture** : une fois par session, puis en mémoire pour les lectures (`Zeroizing`). Une lecture en échec
  (« Refuser », trousseau verrouillé) est retenue pour la session : pas de nouvelle question, et rien ne s'écrit ni ne
  s'efface (un enregistrement remplacerait sinon l'élément entier). Les connecteurs démarrent sans leurs secrets, la
  garde (`GuardedStore`, ci-dessous) refuse les enregistrements jusqu'au lancement suivant, et l'interface le dit au
  lancement (`secrets_status`, `src/lib/keychainNotice.ts`).
- **Écriture** : chaque modification relit l'élément **au trousseau** (jamais la copie en mémoire), le modifie,
  l'écrit, puis le **relit** et le compare ; un écart est une écriture en échec. La mémoire ne prend le nouvel état
  qu'après cette relecture, et elle est relue après une écriture en échec (une écriture passée mais non vérifiée ne
  laisse pas la mémoire et le trousseau en désaccord). Le tout sous un verrou : fenêtre principale, note rapide et
  tâches de fond sont dans le même processus. `tauri_plugin_single_instance` sépare aussi la version de développement
  de l'installée (même identifiant, même socket `/tmp/io_github_mrbiggleux_notylus_si.sock`) ; deux processus qui
  écriraient quand même ne s'effaceraient pas, grâce à la relecture d'avant l'écriture, sauf à l'instant près.
- **Reprise des éléments d'avant** (un par secret) : un secret absent de l'élément unique est cherché à son ancienne
  place ; trouvé, il est copié, l'élément relu, puis l'ancienne place effacée et **relue** : `keyring` 3.6.3 rend `Ok`
  sous macOS même quand `SecKeychainItemDelete` échoue (`security-framework` ignore son code de retour), et la clé
  n'est tenue pour absente de son ancienne place qu'après cette relecture. Une étape en échec laisse l'ancien élément,
  repris ou effacé plus tard (la valeur sert dans la session). Une ancienne place illisible est une lecture en échec,
  jamais un secret absent. Une clé absente n'est cherchée qu'une fois par session. Les secrets du service `Notylus`
  (`RenamedStore`) et ceux encore en clair dans la base (`secrets::migrate`) passent par là aussi. `RenamedStore` suit la
  même règle pour « Notylus » : son ancien service est lu sans cache (`NativeStore`), chaque effacement y est relu, un
  effacement voulu qui y laisse la valeur échoue sans rien changer, et une opération à la fois (une reprise en cours ne
  croise pas un effacement qui la rendrait vivante après lui). Un ancien élément (« Notylus » ou « Inkoi ») qui reste
  après son effacement donne l'erreur `keyringStaleItem`, qui nomme le service et le compte à supprimer à la main
  (relancer n'y change rien), et la session ne réessaie plus de l'effacer : chaque essai pourrait poser une question
  de macOS à chaque enregistrement. Le lancement suivant réessaie une fois.
- **Effacement** : l'ancienne place d'abord, effacement relu (sinon l'ancienne valeur reviendrait par la reprise),
  puis l'élément. Si l'ancienne place ne s'efface pas, le secret reste aussi dans l'élément unique et l'erreur remonte.
- **Format** : le champ `format` est lu d'abord, seul, membres en double compris (serde garderait sinon le dernier en
  silence). L'entier `1` : lu. En double, ou toute autre valeur (`2`, `1.0`, `"1"`, `true`, `null`…), quelle que soit
  la forme du reste (version suivante) : ni lu, ni copié, ni réécrit, et le message ne cite jamais le contenu. Toute
  version d'Inkoi écrit ce champ ; un élément sans lui n'en vient pas.
- **Élément illisible** (pas de l'UTF-8, pas un objet JSON, sans `format`, ou au format 1 mal formé : `secrets`
  absent, en double, pas un objet de chaînes, ou une clé en double qui perdrait une valeur) : copié octet
  pour octet dans `secrets.quarantaine.<empreinte>` (SHA-256 du contenu : une seule copie par contenu, même relancé),
  copie relue, puis tenu pour vide et remplacé à la première écriture ; jamais remplacé sans copie relue. L'interface
  le dit au lancement, avec le nom de la copie (Trousseaux d'accès, service « Inkoi »), dans les trois langues, et
  rappelle de la supprimer une fois tout remis : elle peut contenir les jetons et la clé du coffre, que « Déconnecter »
  n'efface pas d'elle.
- **Élément effacé à la main en cours de session** : la modification suivante le trouve absent alors que la session
  l'a vu. Le recréer avec la seule clé écrite perdrait les autres secrets, le réécrire depuis la mémoire déferait un
  effacement voulu : plus rien ne s'écrit avant le lancement suivant (`KeyringUnavailable`, « disparu du trousseau »),
  les lectures continuent sur la mémoire. Au lancement suivant, l'élément absent est un départ à neuf.
- **Retour à une version d'avant** : elle cherche un élément par secret et ne trouve pas ceux qui ont été repris ; ses
  connecteurs démarrent sans jetons (à ressaisir). L'élément unique n'est pas touché : revenue à cette version-ci,
  l'application retrouve tout. Un jeton ressaisi dans l'ancienne version reste à son ancienne place, masqué par
  celui de l'élément unique tant que celui-ci en a un.
- **Lectures au lancement** : l'élément unique (une demande au plus), plus une recherche par clé absente, sans
  demande (un élément absent ne déclenche rien). Lire les secrets seulement quand un connecteur sert ne réduirait rien :
  le premier secret lu charge l'élément entier, et les tâches de fond (rappels, synchronisations) les lisent dès le
  lancement.
- **Windows et Linux** gardent un élément par secret (`KeyringStore` du kit) : ils ne posent pas de question par
  application, et le gestionnaire d'identification de Windows limite un secret à 2 560 octets
  (`CRED_MAX_CREDENTIAL_BLOB_SIZE`), qu'un seul élément avec plusieurs jetons OAuth dépasserait.

**Un secret que la session n'a pas pu lire n'est jamais effacé.** Un connecteur relit ses secrets une seule fois, au
lancement (`secrets::connector_config`) ; si le trousseau ne répond pas (verrouillé, accès refusé après une mise à
jour), il démarre sans eux. Or un champ secret vide veut dire « à effacer » à l'enregistrement des réglages
(`secrets::save_connector_config`, appelé par `connectors_set_config` et `connectors_invoke`) : sans garde, le premier
enregistrement après le retour du trousseau détruirait les jetons restés illisibles. Le trousseau de la session
(`secrets::session_store`, dans `AppState::secrets`) est donc enveloppé par `GuardedStore` : dès qu'une lecture a
échoué, il refuse jusqu'à la fermeture d'effacer un secret présent (écrire reste permis, effacer une entrée absente
aussi). L'enregistrement est alors refusé avec `keyringUnavailable`, et le message demande de relancer Inkoi une fois
le trousseau accessible : c'est au lancement suivant que les secrets sont relus. La règle vaut pour toute la session
et pour tous les secrets, parce qu'une lecture en échec arrête la relecture d'un connecteur (`fill_secrets` du kit) :
ses secrets suivants n'ont pas été lus non plus. Un ancien service (« Notylus », `RenamedStore`) illisible compte
comme une lecture en échec, pas comme un secret absent. La garde ne voit que les erreurs : un trousseau qui répond
« absent » pour une entrée qui existe ne se distingue pas d'une entrée absente.

`save_connector_config` procède dans cet ordre : les champs vidés sont effacés d'abord (un refus de la garde, pour
des secrets non lus donc vides en mémoire, arrête l'enregistrement avant d'avoir rien écrit, ni au trousseau ni en
base) ; les secrets présents sont écrits ensuite ; les clés que les réglages ne citent plus sont effacées en dernier,
pour qu'un secret qui change de clé (identifiant d'un élément, forme des réglages) soit écrit sous la nouvelle avant
d'être effacé de l'ancienne.

**Google Agenda** (`crates/inkoi-connectors/src/google_calendar`, épique #196), en lecture seule :

- **Connexion** : OAuth 2.0 pour applications de bureau. Le navigateur du système s'ouvre (service `Host` donné aux
  connecteurs par l'application, `tauri-plugin-opener`), Google revient sur `http://127.0.0.1:<port>` (port éphémère),
  avec PKCE (S256) et un `state` vérifié, portée `calendar.readonly`. L'identifiant client est celui de l'utilisateur
  (son projet Google Cloud, type « Application de bureau », guide pas à pas dans les réglages) : aucun identifiant
  n'est livré. Tant que ce projet est « En test », seuls les comptes déclarés comme utilisateurs test (100 au plus)
  peuvent se connecter, et leur autorisation expire après 7 jours : le guide le dit, et l'attente d'une connexion
  renvoie à la page « Audience » du projet.
- **Plusieurs comptes** (C9.3) : `accounts`, une liste ; chaque compte a un identifiant stable (`account-1`,
  `account-2`…), son adresse (identifiant de son agenda principal), son jeton d'actualisation et ses agendas cochés.
  Un identifiant n'est jamais réattribué (`accountSeq`, compteur enregistré avec les réglages, qui survit aux comptes
  retirés et au changement de client) : un autre compte Google n'hérite pas du jeton, du cache ou du `syncToken`
  rangés sous l'identifiant d'un compte déconnecté.
  Un seul client OAuth pour tous. `connect` ajoute un compte (`prompt=select_account consent` : Google fait choisir
  lequel) ; avec `accountId`, il reconnecte ce compte (`login_hint`). Le compte obtenu est reconnu à son adresse :
  une adresse déjà dans la liste garde son identifiant et ses cases, seul son jeton est remplacé (pas de doublon, et
  l'ancien jeton n'est pas révoqué : chez Google, révoquer un jeton retire l'accès du compte entier). `disconnect`
  et `calendars` prennent un `accountId` (`calendars` sans lui relit tous les comptes : c'est la forme qu'appelle
  l'outil de l'IA). Les jetons d'actualisation et le code secret du client vont au trousseau
  (`connector:google-calendar:accounts/<id>/token`, `…:client/secret`) ; le jeton d'accès de chaque compte ne vit
  qu'en mémoire et se renouvelle seul, sous son propre verrou. Un renouvellement refusé (`invalid_grant` : accès
  retiré, projet « en test » expiré après 7 jours) ne touche que ce compte : il reste dans la liste, sans jeton
  (`hasToken: false`, « À reconnecter » dans les réglages, un message à la découverte), avec ses agendas cochés et
  leur cache ; les autres comptes continuent, et le compte porte `accessLost`. La déconnexion révoque le jeton du
  compte (`/revoke`) et oublie le cache des agendas que lui seul affichait ; sa réponse dit ce qu'il en est chez
  Google : `revoked`, sinon `notRevoked`, soit `unreachable`, soit `noToken` quand le compte n'avait pas de jeton
  sans que Google l'ait refusé (jeton illisible au trousseau pendant la session : il existe peut-être encore, rien
  n'a pu être révoqué, et l'interface le dit). Changer d'identifiant client déconnecte tous les comptes et purge leur
  cache.
- **Reprise d'une version à un seul compte** : ces versions gardaient `account` et `calendars` à la racine des
  réglages, et le jeton sous `…:account/token`. Au lancement (`secrets::connector_config`), en deux temps. D'abord la
  forme, sans toucher au trousseau : le compte devient `accounts[0]` (`account-1`, agendas cochés compris,
  `google_calendar::migrate_legacy`), réécrit en base dans la même transaction que la marque
  `connectors.google-calendar.legacyToken`. Ensuite le jeton : lu sous l'ancienne clé, écrit sous
  `…:accounts/account-1/token`, et l'ancienne clé n'est effacée qu'après ; la marque est levée en dernier. Trousseau
  indisponible : rien n'y est écrit ni effacé, le compte paraît « à reconnecter » le temps de la session, et la
  reprise recommence au lancement suivant (un enregistrement fait entre-temps ne peut plus effacer l'ancienne clé,
  que la base ne cite plus ; si la base a refusé la nouvelle forme, elle la cite encore, et c'est la garde du
  trousseau de la session qui refuse l'effacement). Les deux clés sont lues pour de bon, car un jeton vide en mémoire
  peut être une clé illisible : si le compte a un jeton sous sa nouvelle clé (reconnecté entre-temps), ou s'il a été
  déconnecté, l'ancienne clé est seulement effacée ; si la nouvelle clé ne se lit pas, rien n'est fait ; si aucune
  des deux n'a de jeton alors que le compte attend le sien (trousseau qui répond « absent » à tort), la marque reste
  jusqu'à ce que l'ancienne clé se lise ou que le compte soit reconnecté ou déconnecté. Le cache d'une version à un seul compte ne dit pas quel compte l'a lu : c'est `account-1`, et la
  synchronisation reprend avec le même `syncToken`. Ces réglages restent propres à chaque appareil : ils ne partent
  ni dans le coffre ni dans l'archive.
- **Sans compte** : adresse iCal secrète d'un agenda (`calendar.google.com/calendar/ical/…`, seul hôte admis), au
  trousseau comme un mot de passe (`…:feeds/<id>/secret`), relue seulement si son `ETag` change. Lecteur iCalendar
  maison (`ical.rs`) : récurrences courantes, exceptions, rappels `VALARM` ; une heure avec `TZID` est lue dans le
  fuseau de l'ordinateur.
- **Synchronisation** (`sync`) : par agenda coché, `events.list` avec `singleEvents=true` ; la première fois depuis un
  mois en arrière (`timeMin`), puis par `syncToken` (incompatible avec `timeMin`), qui n'apporte que les changements
  et les suppressions ; `410 Gone` relance une synchronisation complète. Une requête par agenda (plus ses pages de
  2 500 évènements), jamais une par évènement. Les comptes et les adresses iCal sont lus en parallèle (les agendas
  d'un même compte à la suite) : un compte lent ou en panne ne retient pas les autres, et son échec fait une seule
  ligne du rapport, à son nom. Le rapport liste aussi les comptes sans jeton (`reconnect`), qui ne sont plus
  interrogés. Interrogation espacée côté interface (`store/googleCalendarWatch.ts`, 15 minutes par défaut, réglable
  et désactivable), suspendue hors ligne et fenêtre cachée.
- **Un agenda, une fois** : un agenda coché dans plusieurs comptes (agenda partagé) n'a qu'une entrée de cache, par
  `calendarId` : il n'est lu et affiché qu'une fois. Son lecteur est le compte qui y a le meilleur accès
  (`accessRole` de `calendarList`, gardé avec chaque agenda : `owner`, `writer`, `writerWithoutPrivateAccess`,
  `reader`, `freeBusyReader`) ; à accès égal, celui qui tient déjà le cache (sa lecture reste incrémentale), puis
  l'ordre de la liste. Un compte qui ne voit que les disponibilités d'un agenda ne le lit donc pas à la place de son
  propriétaire, même s'il en tenait le cache. Des réglages enregistrés avant que le niveau soit gardé le font relire
  une fois par la synchronisation (une requête `calendarList` par compte concerné, sans toucher à la liste ni aux
  cases). L'entrée retient le compte qui l'a lu (`account`), seul à rejouer son `syncToken`. Si un meilleur lecteur
  apparaît, ou si le lecteur ne peut plus lire (déconnecté, à reconnecter, agenda décoché ou `404` pour lui), le
  compte suivant relit l'agenda en entier, aussi loin que le cache garde (60 jours) ; l'ancien cache n'est remplacé
  qu'une fois cette relecture réussie. Une panne passagère ne change pas de compte, et un compte en échec n'a
  qu'une ligne dans le rapport. Le cache d'un compte retiré, s'il reste affiché par un autre, perd son lecteur et son
  `syncToken` (à la déconnexion, au changement de client, à la relecture du cache au lancement). Un `syncToken`
  refusé par `400` est traité comme un `410` : une relecture complète, une fois.
- **Rappels et changement de lecteur** : les rappels sont propres à chaque compte, ceux de l'évènement comme ceux
  par défaut de l'agenda. Quand un agenda change de lecteur, un évènement dont un rappel (ancien ou nouveau) est déjà
  échu garde ceux de l'ancien lecteur (`events::keep_due_reminders`) : la clé du rappel, qui porte les minutes, ne
  change pas, et rien ne ressonne. Les autres évènements prennent les rappels du nouveau lecteur. L'identifiant d'un
  évènement reste `google:<calendarId>:<eventId>`, sans le compte : la clé des rappels ne bouge pas, quel que soit
  le compte qui lit. Chaque évènement renvoyé porte `accountId` et `accountEmail`, pour l'affichage (infobulle du
  calendrier et du panneau, notification du rappel quand il y a plusieurs comptes).
- **Cache** : évènements et jetons de synchronisation dans le réglage `connectors.cache.google-calendar` (illisible par
  l'interface), écrit seulement s'il a changé ; `events` lit une fenêtre de dates dans ce cache sans requête réseau, ce
  qui suffit hors ligne, y compris pour un compte à reconnecter. Un connecteur signale ce qu'il a changé de lui-même
  pendant une action (`take_updates` : compte connecté ou à reconnecter, cache), et `connectors_invoke` l'enregistre
  (secrets au trousseau). Il ne le signale qu'une fois : des réglages que le trousseau refuse (un compte tout juste
  connecté) restent en réserve en mémoire et repartent avec l'enregistrement suivant du même connecteur
  (`src-tauri/src/connector_updates.rs`) ; l'échec est rendu à l'action qui les a produits, un nouvel essai manqué
  reste silencieux. Une erreur ne cite jamais l'adresse iCal (l'erreur de `reqwest` est rendue sans son adresse).
- **Rappels** : ceux de l'évènement (`reminders.overrides`, méthode `popup`), sinon les `defaultReminders` de
  l'agenda (voir « Rappels » ci-dessus). Les « Rappels » de Google Assistant ou Keep n'ont pas d'API publique.
- **Google Tasks** (étude, #199) : pas encore repris. L'API demanderait une seconde portée (`tasks.readonly`), donc
  une nouvelle autorisation et l'activation d'une seconde API dans le projet de l'utilisateur ; elle n'a pas de
  `syncToken` (seulement `updatedMin`, sans les suppressions sauf `showDeleted`) et l'échéance d'une tâche n'a pas
  d'heure (l'API la tronque à la date). Ce serait une sous-issue à part, si le besoin se confirme.
- Logo officiel (SVG Logos, CC0 1.0, `src/assets/connectors/`), comme Jira, Confluence, Notion et les webhooks (#219).

Les actions étant décrites en JSON Schema, elles pourront être exposées directement à l'IA comme outils.
Étape suivante prévue : un connecteur générique **MCP** (Model Context Protocol) pour brancher n'importe quel
serveur MCP existant (Google Drive, GitHub, Slack…).

## Personnalisation de l'interface

Les couleurs viennent des **palettes** (ADR 0010, modifié par l'ADR 0019 §3), toutes dans `src/styles/themes.css` :
trois paires propres à Inkoi (Koï et Koï de nuit, Pivoine et Figue, Nénuphar et Étang), celles reprises de la suite
(Papeterie, Lanterne, Brume, Ardoise, en clair et en sombre) et deux palettes à contraste élevé. `data-palette`
et `data-kind`, posés sur `<html>` (et sur les aperçus des réglages), choisissent la palette ; la liste est dans
`src/features/theme/palettes.ts`, chaque palette y ayant sa palette associée de l'autre famille (`pair`), et
`themes.test.ts` vérifie les contrastes WCAG (texte à 4,5:1, 7:1 en contraste élevé). Les jetons portent les noms de
la suite (`--bg`, `--bg-elev`, `--bg-elev-2`, `--text`, `--accent`, `--on-accent`, `--error`…) ; ceux de la v0.1
(`--color-*`) restent des alias pour le CSS personnalisé. La famille fournit aussi les ombres, voiles, teintes des
étiquettes (`--hue-*`), types de page (`--kind-*`), séries des graphiques et force des halos.

**Palette par défaut** : Koï (`DEFAULT_PALETTE`, dont le bloc porte aussi `:root`). Elle ne vaut que pour un profil
neuf. Au chargement (`store/theme.ts`), un thème enregistré (`ui.theme`) est repris tel quel ; sans thème enregistré,
`startingTheme` donne Koï à un profil neuf et **Papeterie à un profil qui a déjà servi**, qui l'avait comme thème par
défaut sans l'avoir choisie : une mise à jour ne change pas ses couleurs. Le profil qui a servi se reconnaît à
`ui.onboarding` (écrit au premier lancement par `store/onboarding.ts`) ou, avant les notes de version, à
`ui.lastPage` ; ils sont lus dans la même volée que le thème, avant que le reste du démarrage ne les écrive. Le choix
est noté aussitôt dans `ui.theme`, réduit à `{ id, palette }` : `parseTheme` complète le reste d'après le préréglage,
qui continue donc de suivre l'application. Si la lecture se trompait, ce serait dans le sens sans dommage : un profil
neuf pris pour un ancien reçoit Papeterie.

**Première image** : le thème est un réglage du moteur, lu de façon asynchrone. Pour que la fenêtre ne s'ouvre pas
sur le thème par défaut avant de changer de couleurs, `features/theme/boot.ts` garde une **copie de l'apparence** dans
le stockage local (`inkoi.theme.boot` : le thème affiché, la copie dans « Mes thèmes » du thème personnel affiché,
« suivre le système » et « suivre le contraste du système », rien d'autre). Elle est écrite par `store/theme.ts` dès que les réglages sont lus puis à chaque changement, jamais avant
(le thème par défaut d'un profil encore inconnu n'y est pas noté) ; illisible ou d'un autre format, elle est ignorée.
Tant que « Mes thèmes » est illisible, elle garde la copie du thème personnel qu'elle connaissait déjà (même thème
seulement) : on n'en sait rien, on ne remplace pas ce que l'on savait ; le magasin s'en sert alors comme copie connue.
`main.tsx` appelle `startAppearance` (`app/firstPaint.ts`) avant le premier rendu de React, dans la fenêtre principale
comme dans celle de la note rapide, qui partagent ce stockage :

- **copie présente** : le magasin a démarré dessus, et le thème est posé sur `<html>` de façon synchrone, avec le
  thème associé si le système a changé de luminosité depuis (même calcul que le magasin, `shownTheme`) et la palette
  de contraste si le système la demande (`currentSystemContrast`). Palette, famille, arrondis, densité et taille du texte sont justes dès la première image ;
- **pas de copie** (premier lancement, premier lancement après la mise à jour qui l'a introduite, stockage vidé) :
  l'application est montée et charge son contenu, mais reste invisible sur le fond du système
  (`data-boot='pending'`, `themes.css`) jusqu'à la lecture des réglages, 2 s au plus. Un profil resté sur Papeterie ou
  sur un thème sombre ne voit donc pas le thème par défaut, même cette fois-là ; les transitions sont coupées pendant
  l'attente pour que le thème du profil soit posé sans fondu.

La lecture des réglages est lancée par `startAppearance`, avant le premier rendu ; `App` l'attend (`loadOnce`) au lieu
de relire, et `load` rejoint une lecture en cours. Si le moteur n'a pas de thème alors qu'une copie existe (réglages
remis à zéro ; moteur de démonstration, qui repart de rien à chaque rechargement), le thème et le suivi du système de
la copie sont gardés.

**Aucune perte du thème** (`store/theme.restart.test.ts`, avec un moteur simulé qui refuse ce que le vrai refuse) :

- **réglages autorisés** : le moteur ne lit et n'écrit que les clés de `settings_access.rs`, alors que le moteur de
  démonstration accepte tout. Une clé oubliée ne se voit donc que dans l'application installée ; lue avec le thème,
  elle faisait échouer toute sa lecture (`ui.followPage` et `ui.formatBar` : le thème retombait sur celui par défaut à
  chaque lancement). `lib/backend/settingKeys.test.ts` compare chaque clé lue ou écrite par l'interface à cette liste.
  Avant #548, le thème n'était pas seulement « jamais relu » : le magasin, resté sur le thème par défaut, l'écrivait
  à la place de celui du profil au premier changement de luminosité du système (apparence automatique de macOS), à
  ⌘ + / ⌘ −, à un préréglage ou à l'enregistrement d'un thème personnel. Rien ne peut récupérer un thème déjà écrasé :
  un profil peut devoir le rechoisir une fois après la mise à jour ;
- **lecture** : le thème est la donnée du profil, sa lecture ratée fait échouer `load` sans rien écrire. Les autres
  réglages (suivis du système, de la page, barre de mise en forme) ne l'empêchent jamais : illisibles, ils gardent leur
  valeur du moment, et le thème ne bascule pas d'après un suivi du système supposé. Une liste de thèmes personnels
  illisible (échec de lecture, autre chose qu'une liste d'objets) n'empêche pas non plus de lire le thème : elle est
  laissée telle quelle en base et n'est jamais réécrite (`personalUnreadable`), et « Mes thèmes » le dit. Elle est
  relue (`ensurePersonal`) à l'ouverture de « Mes thèmes », avant une action sur la liste (rejouée si elle se lit), et
  dès une retouche du thème personnel actif, qui atteint alors sa copie. Importer ou exporter un pack tant qu'elle reste
  illisible ne fait rien, et le dit ;
- **écriture** : tant que les réglages ne sont pas lus, le magasin ne connaît que le thème par défaut ou la copie de
  l'apparence. Une action faite à ce moment-là (`untilLoaded`) s'affiche, attend une lecture réussie, qu'elle relance,
  et se rejoue sur les réglages du profil ; rien n'est écrit avant. D'où les changements écrits en fonction du thème
  courant (`setTheme((t) => …)`). Avant de quitter, `prepareToQuit` attend ces actions (`themeActionsSettled`) puis
  envoie leurs écritures. Ce qui dépend du thème lu (`seedLayout` dans `App.tsx`) attend la première lecture réussie
  (`whenLoaded`), même relancée plus tard ;
- **thème affiché** (`shownTheme`, `features/theme/boot.ts`) : une seule règle, appliquée par la première image
  (`firstTheme`), la lecture des réglages, le suivi du système, soleil / lune et la relecture de « Mes thèmes ». Le
  thème choisi, ou son thème associé (`pairedTheme`) si le système est de l'autre luminosité et que le thème le suit ;
  puis, pour un thème personnel sur la palette de sa copie, la copie elle-même, couleurs comprises (`withCopy`). Des
  couleurs personnalisées figent la famille, puisque le suivi les effacerait, sauf celles de la copie affichée sur sa
  palette, que le retour sur cette palette rend : un thème personnel coloré suit donc le système (avant la PR qui a
  posé cette règle, ses propres couleurs le figeaient ; changement décidé par l'auteur le 2 décembre 2026). Que `ui.theme` porte les couleurs de la copie ou non, le
  résultat est le même : la première image et le thème lu ensuite coïncident, et une relecture de la liste n'a rien à
  écrire. Liste illisible : la copie connue est celle que garde la copie de démarrage pour ce même thème (la liste ne
  s'écrit pas tant qu'elle est illisible, la dernière copie lue reste la sienne), avec les retouches faites à
  l'aveugle rejouées dessus en mémoire, comme le fera la relecture : une lecture ratée ne change pas l'affichage, et
  une retouche à l'aveugle reste à l'écran. La copie de démarrage, elle, garde la copie lue, sans ces retouches. Sans aucune copie connue, les couleurs du thème figent la famille, rien ne se perd, et la
  relecture réaligne l'affichage. Seul écart connu : au premier lancement après la mise à jour qui a posé cette
  règle, la copie de démarrage n'a pas encore la copie ; un thème personnel coloré sous un système de l'autre
  luminosité s'affiche alors figé à la première image, puis suit le système une fois les réglages lus ;
- **suivi du système** (`syncWithSystem`) : il ne change que le thème affiché, jamais le thème enregistré ni la copie
  d'un thème personnel. Couper « Suivre le système » enregistre le thème affiché, qui devient le thème choisi ;
- **copie d'un thème personnel** : elle n'est écrite que par les gestes de « Mes thèmes » et par une retouche
  (`setTheme` avec une fonction), appliquée à la copie elle-même (`retouchCopy`), jamais le thème affiché recopié à sa
  place. La copie garde sa palette, sa luminosité et ses couleurs personnalisées ; une couleur retouchée sur la palette
  associée reste au thème affiché (des couleurs pensées pour une famille n'ont pas de sens sur l'autre) et se perd au
  soleil / lune suivant, qui reprend la copie. Choisir un thème, soleil / lune et couper le suivi enregistrent le thème
  affiché sans toucher à la copie. Sur la palette de la copie, l'affichage et la copie restent égaux après une
  retouche. Une retouche faite pendant que la liste est illisible est gardée et rejouée sur la copie à la prochaine
  lecture réussie (une seconde après la dernière retouche, ou avant de quitter : `themeActionsSettled` relance une
  relecture tant qu'une retouche à l'aveugle attend) ; l'affichage se réaligne alors, sans
  écrire `ui.theme`. Si cette relecture échoue encore, l'application le dit une fois (« Retouche non enregistrée dans
  … ») : la retouche n'existe qu'à l'écran et dans `ui.theme`, et la copie, qui reste la référence du thème, l'emporte
  au lancement suivant. Elle n'est pas gardée ailleurs pour être rejouée plus tard : une seconde source, rejouée sur une
  liste qui a pu changer entre-temps, risquerait de la remplacer ;
- **relecture** (fenêtre de la note rapide, à chaque réaffichage) : ce qu'elle relit peut être en retard sur une
  écriture retardée de la fenêtre principale, elle ne réécrit donc pas la copie de l'apparence ;
- **choix explicite** (`chooseTheme` : galerie, palette de commandes, thème personnel, import) : choisir un thème de
  l'autre luminosité que le système arrête « Suivre le système », comme le bouton soleil / lune. Sinon le suivi
  ramenait le thème associé au lancement suivant ;
- **thème associé** (`pairedTheme`) : seule la palette change. Un préréglage garde la disposition et la coloration du
  code, qui se règlent sans le rendre personnel ; un thème personnel garde tout sauf ses couleurs personnalisées, que sa
  copie rend au retour sur sa palette. Un aller et retour clair / sombre rend le thème de départ.

Avant que l'application ne démarre, le navigateur peint une page vide : elle prend le fond du système
(`:root:not([data-palette])`), pas celui de la palette par défaut. Un thème gardé sans « suivre le système » peut
être de l'autre luminosité (sombre sous un système clair) : `public/first-paint.js`, un script bloquant chargé par
`index.html` avant l'application, lit la même copie et pose `data-boot-kind` sur `<html>`, et la page vide prend la
luminosité du thème. Il lit la copie comme `boot.ts` : la luminosité vient de la palette (une table des palettes,
tenue alignée sur `palettes.ts` par un essai), une palette inconnue rend la copie illisible, des couleurs vides n'en
sont pas, et celles de la copie d'un thème personnel sur sa palette ne figent pas la famille (`shownTheme`). Il est dans un fichier à part parce que la politique de sécurité du contenu refuse les scripts
en ligne, et bloquant parce qu'un module ne s'exécute qu'après la première image ; `firstPaint.test.ts` l'exécute
contre la copie écrite par `boot.ts`, pour que la clé et le format restent les mêmes. Reste hors de portée de la
page : ce que la fenêtre native montre avant que la page ne peigne.

**Halos** (ADR 0019 §3) : deux `radial-gradient` de l'accent aux coins opposés du fond de la fenêtre. `themes.css`
les compose (`--halo-color`, `--halo-1`, `--halo-2`, `--halos`) sur `:root`, sur toute palette posée localement et
sur une coque teintée, parce qu'une propriété personnalisée est calculée là où elle est déclarée : composée sur
`:root` seulement, elle garderait l'accent de la racine. `shell.css` les peint sur `.app`
(`background: var(--halos, none), var(--shell-elev, var(--bg-elev))`) ; barre de titre et panneaux n'ont plus de fond
à eux, sauf un panneau ouvert en tiroir sur écran étroit. L'accent est fondu dans un voile (`--halo-veil`, blanc en
clair, noir en sombre) à hauteur de `--halo-tone`, puis posé à `--halo-a` et `--halo-b` : le fond se teinte sans se
rapprocher du texte. Autour d'une page qui teinte la coque, `--halo-accent` vaut l'accent de la teinte et les réglages
plus pâles `--halo-tint-*` s'appliquent, ces fonds étant déjà au plus près des seuils. `--halos` vaut `none` avec le
réglage « Halos » coupé (`shape.halos` du thème, `data-halos='off'`), en contraste élevé et en couleurs forcées, y
compris là où ils seraient recomposés. `halos.test.ts` refait le calcul dans le pire des cas (le coin, halo entier)
et vérifie texte, accent, états, code et teintes des étiquettes sur chaque palette et chaque teinte de coque, ainsi
que l'absence de recouvrement des deux halos. Le dégradé change d'un coup avec la teinte, la couleur de fond en
fondu : un dégradé ne s'anime pas.

Les couleurs de contenu, enregistrées dans les pages ou imprimées (couleurs du texte, encres, papiers, couvertures,
exports), ne suivent pas le thème : elles sont toutes dans `src/features/theme/contentColors.ts`.
`contentColors.test.ts` refuse toute autre couleur en dur, dans le CSS comme dans le code.

Un thème (`src/features/theme/tokens.ts`) est un objet JSON : sa palette, la typographie, les formes (halos compris),
la densité, les animations, la disposition et le CSS libre, convertis en variables CSS sur `:root`. Un thème
enregistré avant un réglage (les halos, par exemple) le reçoit à sa valeur par défaut, sans rien perdre du reste. Les couleurs ajustées dans l'éditeur
sont des surcharges posées en ligne par-dessus la palette, ignorées en contraste élevé. `parseTheme` complète les thèmes
partiels et migre ceux de la v0.1 : les six anciens thèmes deviennent la palette la plus proche, un thème d'éditeur de
code garde sa coloration du code.

- **Coloration du code** (`data-code-colors`) : automatique (couleurs `--syn-*` de la palette) ou celle d'un éditeur
  (Darcula / IntelliJ, GitHub, Solarized, One, Nord), réservée aux blocs de code.
- **Contraste élevé du système** (`prefers-contrast: more`, couleurs forcées de Windows) : suivi par défaut
  (`useSystemContrast`) ; la palette de contraste de la famille remplace alors celle du thème, et `data-forced` passe aux
  couleurs du système.

## Fondations de la suite (`src/bestiaire/`)

Modules repris des autres applications du Bestiaire (ADR 0001), sans dépendance vers le reste d'Inkoi : ESLint y
refuse les imports `@/…` et `../…`. Chaque fichier porte en tête sa provenance et ses écarts.

| Module                          | Provenance                                    | Écarts                                                                 |
| ------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------- |
| `listbox.ts` (+ tests)          | Gitsune `src/lib/listbox.ts` (36e18ba)        | aucun                                                                  |
| `Select.tsx` (Select, Combobox) | Gitsune `src/components/Select.tsx` (36e18ba) | styles dans `bestiaire.css`, liste au-dessus des popovers              |
| `Modal.tsx`                     | Gitsune `Modal` de `src/components/ui.tsx`    | focus initial, piège du focus, focus rendu à la fermeture              |
| `confirm.ts`, `ConfirmHost.tsx` | Gitsune `ConfirmDialog` (`SimpleDialogs.tsx`) | appel par promesse : `await askConfirm({ … })`                         |
| `useModalSize.ts` (+ tests)     | Gitsune `useModalSize` de `ui.tsx` (ae2c599)  | clé `bestiaire.modal.<clé>`, bornes testées                            |
| `i18n/` (+ tests)               | Gitsune `src/i18n/` (ae2c599)                 | moteur seul, `createI18n` paramétré par les langues                    |
| `docking.ts` (+ tests)          | Loginu `src/lib/docking.ts` (d1cbe0a)         | générique (panneaux de l'application), sans les anciennes versions     |
| `dockLayout.ts` (+ tests)       | Loginu `src/store/layout.ts` (d1cbe0a)        | fabrique `createLayoutStore`, `toggleZone`, `seed`                     |
| `dockDrag.ts`                   | Loginu `src/store/drag.ts` (d1cbe0a)          | panneau quelconque, pas de glisser au doigt                            |
| `Dock.tsx`, `dockContext.ts`    | Loginu `Dock.tsx`, `PanelsMenu.tsx` (d1cbe0a) | registre et textes par contexte, tiroirs, mode focus, menus au clavier |

### Coque à panneaux ancrables (#82, ADR 0013)

La coque n'a plus de barre d'activité (DESIGN §1) : la barre de titre porte les onglets des pages, la recherche,
Nouveau, la synchronisation, les notifications, le bouton **Panneaux**, l'aide, le thème et les réglages ; la page est
entourée de quatre zones d'ancrage (`Dock.tsx` du kit : gauche, droite, sous la page, tout en bas), chacune faite de
groupes d'onglets.

**Coque calme** (I1.2, ADR 0019 §2), dans `styles/shell.css` :

- **Une seule barre** : `TabBar` est rendu par `TitleBar`, entre la marque et la recherche. La rangée occupe la place
  libre même sans onglet, défile sans barre quand elle déborde (l'onglet actif revient dans la vue) et ne marque
  aucun onglet actif hors d'une page (Accueil, Bibliothèque, GitHub). Sous 1 000 px la recherche se réduit à son
  icône ; sous 720 px les onglets passent sur une ligne à eux, sous la barre, affichée dès qu'il y a deux onglets ou
  un onglet épinglé. Un onglet montre une page, ou une ligne de base ouverte en pleine page (ADR 0021 §4 : icône et
  titre de la ligne). Le fil d'Ariane (`PageBreadcrumb`, `components/PageHead.tsx` : pages parentes seulement, et
  la base elle-même pour l'une de ses lignes) est dans l'en-tête de la page (`PageHeader`, `RowHead`).
- **Zones sans traits** : `.app` porte le fond de la fenêtre (celui des barres et des panneaux, ou la teinte de la
  page) et règle `--zone-line` (trait des zones de la coque, transparent) et `--dock-line-color` (variable du kit,
  `bestiaire/dock.css`, qui garde ses traits sans elle). En contraste élevé ou en couleurs forcées, les deux
  reprennent la bordure de la palette : les séparations restent visibles.
- **Surface de contenu** : `main.main`, arrondie (`calc(var(--radius) * 1.5)`), posée dans la fenêtre avec la
  gouttière `--shell-gutter` (`var(--space)`), fond `--bg`. La page, l'Accueil, la Bibliothèque et GitHub y défilent ;
  l'emplacement de la barre de mise en forme (`ToolbarSlot`) est au-dessus, sur la coque : vide, donc sans hauteur,
  tant que la barre est masquée et qu'aucune recherche n'est ouverte.
- **Zones de clic** : lignes de l'arbre, onglets des pages et des panneaux (`--dock-tab-height`,
  `--dock-head-height`) et commandes des barres à `--control-h` ; 44 px au doigt, barre de titre comprise. Sur un
  écran étroit au doigt, l'aide et le thème quittent la barre (ils restent dans la palette de commandes) et
  « Nouveau », réduit à son icône, garde son visuel à `--control-h` dans une zone de toucher de 44 px.
- **Air de la barre de titre** : `--titlebar-control` (hauteur de ses commandes) et `--titlebar-air` (ce qui les
  sépare du bord) valent pour chaque rangée ; sur deux lignes, la première garde donc la hauteur de la barre.
- **En-tête de page à l'étroit** : `.page-header-top` est un conteneur de requête (`container-type: inline-size`),
  parce qu'un panneau ouvert le réduit autant qu'une fenêtre étroite. Sous 36 rem, ses boutons « Ajouter… »
  (étiquette, description, couverture) quittent la rangée et restent dans le menu de la page (`PageMenu` ;
  `onAddCover` pour la couverture, propre à l'en-tête) : la rangée ne déborde plus et le bouton « … » reste dans la
  page. La tuile de l'icône et la pastille du type ne rétrécissent pas.
- **Titre de page sur plusieurs lignes** (`PageHeader`) : une zone de texte d'une seule ligne de texte (Entrée
  n'insère jamais de saut de ligne et mène au contenu d'un document ; un texte collé perd ses retours à la ligne), mais
  qui passe à la ligne à l'écran et grandit avec son contenu : le titre reste entier quand la page est étroite. Sa
  hauteur vient d'une réplique invisible superposée dans la même case de grille (`.page-title-box`, `shell.css`), sans
  mesure en JavaScript ; la même réplique dit si le curseur est sur la dernière ligne (flèche bas : ligne suivante du
  titre, puis le contenu). Posé sur une couverture, le titre agrandit le bandeau, dont la hauteur choisie devient un
  minimum (`.page-cover.title-on`, `cover.css`).
- **La coque ne défile jamais** : `.app` est en `overflow: clip`, et `.tree-scroll` est le bloc de référence de son
  mode d'emploi `.sr-only`. Un élément en position absolue échappe au défilement d'un ancêtre non positionné : posé
  après un arbre plus haut que son panneau, il rendait le document défilable et décalait toute l'application.

- **Panneaux** : `store/layout.ts` (`PANEL_IDS`, `DEFAULT_DOCKING`, store `inkoi.layout` du stockage local) et
  `app/panels.tsx` (registre, textes du dock). Pages, Tâches et Journal à gauche ; à droite, un groupe **ouvert** à
  quatre onglets (I1.3, ADR 0019 §2) : Insérer, Format, Style (`appearance`, le panneau Apparence sous un autre libellé)
  et Infos. Sommaire (`features/panels/OutlinePanel`, titres lus par `useActiveEditor` : l'éditeur du document
  ouvert, ou celui du contenu d'une ligne de base ouverte, en volet comme en pleine page), Index,
  Rétroliens (`BacklinksPanel`, `editor/backlinks.ts`), Versions, Étiquettes et Assistant sont dans le même groupe,
  fermés : le menu Panneaux, la palette ou leur bouton les ouvrent en onglet de plus.
- **Onglet Infos** (`features/panels/InfoPanel.tsx`) : les compteurs du document en tête (`writing/DocumentStats`, mots,
  signes, temps de lecture, recomptés 400 ms après la frappe), puis quatre sections repliables qui montent tels quels
  les panneaux Sommaire, Rétroliens, Étiquettes et Versions. Chaque section n'est montée que dépliée, et les trois
  panneaux lourds par `React.lazy` : rien n'est chargé pour une section fermée. Sections ouvertes gardées dans le
  stockage local (`inkoi.infoSections`) ; l'état vide d'un panneau repris se réduit à sa phrase (`panels.css`).
- **Onglets en sélecteur segmenté** : `shell.css` règle, pour la zone de droite, les variables du kit
  `--dock-tab-flex`, `--dock-tab-min-width`, `--dock-tab-padding`, `--dock-tab-icon`, `--dock-tabs-padding`,
  `--dock-tabs-bg` et `--dock-tab-active-bg` (`bestiaire/dock.css`, aspect d'origine sans elles) : quatre noms sans
  icône qui se partagent la largeur, sur une piste teintée. Un panneau ancré ailleurs prend l'allure de sa zone.
- **Disposition enregistrée par une version précédente** : `createLayoutStore` accepte `upgrade`, appelé sur ce qui a
  été lu avant `normalizeDocking` ; `upgradeDocking` (`store/layout.ts`, testé) s'en sert. Une disposition qui ne
  connaît pas l'onglet Infos et **n'a jamais été retouchée** (mêmes panneaux dans les mêmes groupes, mêmes panneaux
  fermés ; l'onglet affiché, les tailles et le repli ne comptent pas) devient la nouvelle disposition d'origine, la
  barre latérale gardée comme elle était : c'est le cas courant, `seedLayout` enregistrant la disposition dès le
  premier lancement. Une disposition **personnalisée** n'est pas touchée : Infos y arrive fermé, dans le menu Panneaux.
- **Moins de 1 100 px** (`keepRoomForPage`, `TIGHT_WIDTH`) : entre les deux zones latérales la page n'aurait plus que
  500 px ; la zone de droite se replie d'elle-même, au lancement et quand la fenêtre rétrécit, et se rouvre quand la
  place revient (marque `inkoi.layout.tight` du stockage local), sauf si on l'a ouverte ou repliée à la main
  entre-temps. Lancé après `seedLayout` : un repli marque la disposition comme enregistrée.
- **Déplacer** : glisser un onglet (évènements pointeur, guides façon Visual Studio), ou son menu (clic droit, Maj+F10,
  touche Menu) : ancrer à gauche, à droite, sous la page, tout en bas, séparer, fermer, replier, disposition d'origine.
  Poignées de zone et de groupe au clavier (flèches, Origine).
- **Barre latérale** : la zone du panneau Pages (`toggleSidebar`, `Ctrl+\`). Le réglage d'apparence « Barre latérale
  à gauche / à droite » et sa largeur agissent sur cette zone (`placeSidebar`, `resizeSidebar`) ; à la première
  ouverture, la disposition reprend ceux du thème (`seedLayout`).
- **Mode focus** (`focus`, `Ctrl+Maj+F`) : la page seule, non enregistré. **Écran étroit** : zones latérales en
  tiroirs, une seule à la fois (`keepOneDrawer`), repliées au démarrage et après une action (`closeSidebarOnMobile`).
- `Splitter` de Gitsune n'est pas repris : les poignées du dock le remplacent, et aucun autre écran n'en a besoin.

Une liste ouverte (`.select-popover`, rendue dans `<body>`) ne ferme pas le `Popover` qui la contient, et Échap la
ferme avant le popover ou la fenêtre. `Modal` accepte `resizable="<clé>"` : poignée, agrandissement (bouton ou
double-clic sur le titre) et taille gardée ; les réglages s'en servent (`features/settings/SettingsDialog.tsx`).
`Menu` arrive avec le menu contextuel des tickets Jira (#167), `Splitter` avec la coque à panneaux (D1.1).

### Mises à jour (`crates/bestiaire-updater`, #72, [ADR 0024](adr/0024-mises-a-jour-depuis-github.md))

Crate autonome (ADR 0001, option b), sans Tauri, repris de Gitsune puis de Baku (`src-tauri/src/updater.rs`) et
paramétré par l'application (`UpdaterConfig` : dépôt, version, clé publique) : à déplacer dans le kit quand une seconde
application l'adoptera. Il lit les releases du dépôt par l'API publique de GitHub, choisit la version la plus récente
(préversions sur demande, et toujours celles de la version de test installée) qui a l'installateur du système (NSIS ou
MSI sous Windows, AppImage ou paquet sous Linux, image disque sous macOS). Le téléchargement est vérifié par sa taille,
son empreinte SHA-256 et sa signature minisign (`<installateur>.sig`, `tauri signer sign`, nom du fichier compris, qui doit porter exactement la version
annoncée) : en cas d'écart, le fichier est supprimé. Sans signature publiée ou sans clé compilée, la version est annoncée et sa page
s'ouvre. Les adresses des fichiers sont bâties par le moteur, jamais lues dans la réponse. L'installation ne lance que
le fichier vérifié, gardé par le moteur. Tests : choix de la version et du fichier, release incomplète, adresses,
signature et empreinte refusées, et téléchargement de bout en bout sur un serveur local.

`src-tauri/src/updates.rs` en fait les commandes `updates_check`, `updates_download` (avancement par
`inkoi://update-progress`) et `updates_install` (Inkoi se ferme, ou le fichier est ouvert par le système). La clé
publique vient de `INKOI_UPDATE_PUBKEY` ou de `src-tauri/updates.pub`, lus par `build.rs`
([SIGNATURE.md](SIGNATURE.md)). Interface : `store/updates.ts` (réglage `ui.updates`), `features/updates/`
(pastille de la barre de titre, fenêtre chargée à la demande, section de Réglages › Général). Le moteur de démo
est à jour, sauf avec `?update` dans l'adresse (captures).

### Bibliothèque (#84)

Vue principale (`ui.view === 'library'`, quittée à l'ouverture d'une page), chargée à la demande :
`features/library/Library.tsx`. Logique pure et testée dans `library/model.ts` : filtres par type, tri (récents,
titre selon la langue, type), épinglés (`page_meta.pinned`, lus en une fois par `listPageMeta`), couverture stable tirée
de l'identifiant (`BOOK_COVERS` de `contentColors.ts`, motif CSS) en attendant celle choisie dans
`page_meta.appearance.cover` (#85), navigation au clavier dans la grille (`gridMove`). La grille et la liste sont
virtualisées (`@tanstack/react-virtual`, rangées de livres) ; seules les 5 pages récentes sont lues pour leurs
miniatures (`Thumbnail.tsx`, mises en cache pour la séance). Préférences (vue, tri, filtre) : stockage local
`inkoi.library`.

**Étiquettes** (`features/tags/`) : rangées dans `page_meta.tags` depuis #81 (synchronisées avec la page, #86),
nettoyées par le cœur (`normalize_tags` : espaces, 60 caractères, doublons sans la casse). `PageTags` les pose sous
le titre (`Combobox` du kit, suggestions des étiquettes en usage), `TagsPanel` (panneau `tags`, zone de droite) liste
celles de l'espace affiché (`useInScope`) avec leur nombre de pages et les pages qui portent toutes les étiquettes
choisies. Renommer ou retirer une étiquette partout passe par `rename_tag` (commande `pages_meta_rename_tag`) : une
transaction, sans la casse, fusion avec une étiquette existante ; une entrée du journal n'est touchée qu'ouverte (ses
étiquettes sont scellées). Couleur tirée du nom (`tagColor`, teintes `--hue-*`), rien d'enregistré en plus. Logique
pure et testée (`model.ts`) ; cœur : `meta.rs` et `tests/journal.rs`.

**Dossiers intelligents** (#99, `features/smartFolders/`) : filtres enregistrés dans le réglage `ui.smartFolders`
(archive comprise, propres à l'appareil comme les autres réglages) : étiquettes (toutes exigées, casse ignorée), types
(aucun : tous sauf les dossiers), date de modification, texte. Logique pure et testée (`model.ts`) ; le texte passe
par la recherche plein texte (#5, `searchPages`, 500 pages au plus). `useSmartFolderPages` (`store/smartFolders.ts`)
lit pages et métadonnées dans leurs stores et relance la recherche du texte quand une page est modifiée : un dossier
suit chaque changement sans rechargement. Affichés comme filtres de la bibliothèque (à la place du filtre par type) et
dans la barre latérale (`SmartFolderList`, nombre de pages en direct) ; fenêtre d'édition `SmartFolderDialog` (nombre
de pages trouvées pendant la saisie).

**Éditeur de couverture** (#85, `CoverEditor.tsx`, menu de la page ou du livre) : `page_meta.appearance.cover` =
`{ style, base, shade, label, ink, pattern, image?, drawing? }`. `style` : teinte et motif, image (pièce jointe réduite à
480 px, jamais dans les métadonnées lues en bloc), dessin (traits bornés, `readStrokes`) ou dernière page (miniature
`Thumbnail`, générée à l'affichage du livre et gardée pour la séance). `CoverFace.tsx` dessine la face pour le livre et
l'aperçu. En contraste élevé, les couvertures prennent les jetons du thème (`library.css`). Épingler : menu de la page, clic droit ou Maj+F10 sur un livre. Le cadenas du journal viendra avec
le journal (phase 4).

**Ouverture d'un carnet** (#87, `store/flight.ts`, `library/BookFlight.tsx`) : `startBookFlights` écoute le passage
entre la bibliothèque et une page (`useUiStore.subscribe`). Le rappel s'exécute avant que React ne retire la
bibliothèque : la couverture cliquée (`[data-book-id]`) est encore à l'écran et se mesure. `BookFlight` (chargé avec la
bibliothèque) pose une copie de la couverture (`CoverFace`) au-dessus de l'interface et l'anime par `useAnimate` :
vol jusqu'à la zone de la page, couverture qui pivote autour de la reliure sur une feuille de la couleur de la page,
puis fondu. Au retour, la page se referme et rejoint son livre, attendu quelques images (étagère chargée à la demande
et virtualisée) et caché pendant ce temps (`.in-flight`) ; hors de la vue, la couverture se range en s'effaçant. Pas
de `layoutId` : un élément partagé de Motion suppose l'ancien et le nouvel élément dans le même rendu, alors que la
bibliothèque disparaît d'un coup et que la page arrive après sa lecture. Jamais lancé quand les animations sont coupées
(`reducedMotion`), ni pour un dossier ; durée multipliée par la vitesse des animations du thème.

### Dossiers personnalisables (#86)

`features/folders/FolderView.tsx` (chargée à la demande par `PageView`) montre le contenu d'un dossier : sous-dossiers
en pochettes de leur couleur, autres pages en couvertures (`Book` de la bibliothèque), ou tout en liste (`BookRow`).
Réglages dans `page_meta.appearance.folder` = `{ color?, view?, sort?, pinnedFirst? }`, seuls les écarts au défaut étant
gardés (`withFolderSettings`) ; logique pure et testée dans `folders/model.ts` (lecture tolérante, tri stable, épinglés
d'abord, comptes en un parcours). Couleur : une des `BOOK_COVERS` de `contentColors.ts`, ou tirée de l'identifiant ;
elle teinte aussi la tuile d'icône de l'en-tête et l'icône du dossier dans le panneau Pages (variable locale
`--folder-tint`), et s'efface devant le contraste élevé. L'icône (ou l'emoji) et la bannière sont celles de toute page
(`pages.icon`, `pages.cover`). Changement appliqué tout de suite et rétabli si l'écriture échoue
(`useLibrary.setFolder`). Parcours au clavier commun avec la bibliothèque (`library/useGridKeys.ts`, parti du livre
qui a le focus).

### Apparence par objet (#89, ADR 0010 couche 3)

**Polices embarquées** (#90) : Literata, Fraunces, Caveat, Kalam et Patrick Hand (licence OFL, `THIRD_PARTY.md`)
s'ajoutent aux piles de `FONT_STACKS`, donc au thème comme au panneau Apparence. `src/styles/fonts.css`, généré par
`scripts/fonts.mjs` depuis les paquets Fontsource, ne déclare que des `woff2` latin et latin étendu ; une police n'est
téléchargée par la WebView qu'à son premier usage (`unicode-range`), aucune requête ne sort de l'application. Le test
`styles/fonts.test.ts` garde ces règles.

`page_meta.appearance.page` = `{ font?, paper?, accent?, width?, background? }` (`features/appearance/model.ts`,
lecture tolérante, un réglage absent suit le thème), synchronisé avec la page (#86). `PageView` pose sur son conteneur
(`.page-scroll.page-look`) des variables **locales** : `--font-content` et `--content-width` directement, et pour les
couleurs les deux variantes (`--look-accent-light` / `-dark`, `--look-bg-light` / `-dark`) avec des attributs
`data-look-*`. `shell.css` choisit la variante selon `data-kind` et n'applique accent et fond qu'hors contraste élevé
(`:root:not([data-palette^='contraste']):not([data-forced='on'])`) ; `--accent-soft` et `--selection` sont recalculés
localement (ceux de `:root` gardent l'accent du thème). Le papier (lignes, points, quadrillage) est dessiné aux jetons
du thème et reste en contraste élevé ; les pages d'un carnet gardent leur propre papier. Dans un **document**, le texte
est aligné sur le papier comme dans un cahier (`editor.css`, « Papier aligné ») : chaque bloc de texte a une hauteur
multiple d'une ligne (`--look-line`, interligne du thème), les espaces entre blocs sont des marges intérieures, et chaque
bloc dessine ses traits depuis son haut. Le texte retombe donc sur ses lignes même après une image ou un tableau, dont la
hauteur est libre. Teintes dans
`contentColors.ts` (`PAGE_ACCENTS`, `PAGE_BACKGROUNDS`), contrastes testés contre toutes les palettes : texte ≥ 7:1 sur
chaque fond, accent ≥ 4,5:1 sur le fond du thème et sur chaque fond. Réglage par le panneau **Apparence** du dock
(`AppearancePanel.tsx`, page ouverte), ouvert par « Apparence… » du menu de la page ou la palette ; écriture
immédiate, rétablie si elle échoue (`useLibrary.setLook`, même chemin que les réglages des dossiers).

**Page en feuille** (#315) : l'apparence d'un document s'enrichit de `sheet`, `backdrop` (teinte ou dégradé de
`PAGE_BACKDROPS`), `backdropImage` (image réduite à 1 600 px en `data:`, ou `https:` ; lue seulement si sûre,
`isBackdropImage`), `text` (`PAGE_TEXTS`, ≥ 7:1 sur chaque fond, testé) et `divider` (`line`, `pattern`, `hand`).
`PageView` enveloppe alors couverture et article dans `.page-sheet` (seulement pour un document) : l'arrière-plan reste
sur `.page-scroll` (`--look-backdrop-now` ; attaché à la boîte du conteneur, il ne défile pas avec la feuille), la feuille prend la couleur du document,
des bords arrondis et une ombre ; le contraste élevé efface feuille, arrière-plan et couleur du texte. Les séparateurs
sont dessinés en CSS (`editor.css`, masque SVG pour le tracé à la main). Galerie « Tous les styles » : `LOOK_PRESETS`,
appliqués par `replaceLook` (qui remplace toute l'apparence, comme un style enregistré). Couverture choisie depuis le
panneau : `store/coverRequest.ts`, appliquée par `PageView` qui tient la page ouverte. Exports : `export/printLook.ts`
prend les variantes claires ; le HTML ajoute fond, feuille, police et séparateurs, le PDF dessine fond et feuille sous
chaque page (`background` de pdfmake, première teinte d'un dégradé, image JPEG ou PNG intégrée) et ses séparateurs.

**Galerie de styles** (ADR 0019 §4, lot I1.4) : `LOOK_PRESETS` compte 23 styles, chacun avec sa famille (`light`,
`dark`, `material`, `seasonal`) et, pour un style de saison, sa période (`season`, du jour au jour, qui peut passer
le Nouvel An). `galleryFor(date)` (`features/appearance/gallery.ts`, pure et testée) range la galerie : les styles dont
la période est en cours d'abord (la fête avant la saison qui la contient), puis les autres dans l'ordre du
calendrier ; la famille « saisons et fêtes » ouvre la galerie tant qu'un de ses styles est de saison, sinon elle la
ferme. `StyleGallery.tsx` l'affiche en familles repliables (état dans `inkoi.styleFamilies`, stockage local) ; la date
est lue une fois à l'ouverture du panneau. Une vignette est une miniature de la page : l'arrière-plan peint à
l'échelle de la page puis réduit de moitié, la feuille, « Aa » dans la police du style et son séparateur. Le style de
la page porte `aria-current`, et son application est annoncée (`role="status"`). Les **arrière-plans à motif** sont
des dégradés CSS sans image (`dot`, `glow`, `layers` de `contentColors.ts`) : un point est un calque répété sur sa
propre tuile, des tuiles de tailles différentes donnant un semis sans répétition visible ; le premier `#rrggbb` de la
valeur reste la couleur du fond, que l'export PDF reprend (`solidOf`). `shell.css` ne règle plus la position ni la
taille de l'arrière-plan que pour une image (`data-look-backdrop='image'`).

**Style toujours sombre** (ADR 0019 §4) : l'apparence a un réglage `mood` (`dark`, ou absent : la page suit le thème),
posé par les styles de la famille « sombres », par quelques styles de fête et par « Ambiance » dans l'onglet Style.
Sous un thème clair, `moodAttributes` (`features/appearance/model.ts`) donne au conteneur de la page
(`.page-scroll.page-look`), et à celui de la coque quand elle est teintée par la page, la famille sombre **et la
palette associée** à celle du thème (`data-kind`, `data-palette` = `pair` de `palettes.ts`), avec la coloration du code
et l'ombre du thème (`data-code-colors`, `data-shadow`, pour leurs règles à deux attributs). Les règles de
`themes.css` ciblant ces attributs où qu'ils soient, tous les jetons se redéfinissent d'eux-mêmes sur ce conteneur :
états, code, teintes des étiquettes, ombres. `shell.css` y reprend ce que la racine avait déjà calculé (`color`,
`--border-line`, `color-scheme`), choisit la variante sombre de l'apparence et de la teinte de coque, et donne à la
page un fond même sans couleur de page. Les couleurs ANSI de `themes.css` sont recomposées sur `[data-palette]`. Les
contrastes sont ceux déjà testés : une variante sombre sur une palette sombre ordinaire. Rien en contraste élevé ni en
couleurs forcées (`moodAttributes` ne rend rien), ni sous un thème déjà sombre. Limite : les couleurs personnalisées
d'un thème, posées en ligne sur `<html>`, ne valent que pour sa famille ; la page assombrie prend la palette associée
telle quelle. Ce qui choisit ses couleurs hors du CSS lit `usePageDark` (`features/appearance/mood.ts` : le rendu
Mermaid). Les fenêtres, les menus et les réglages, rendus hors de `.app`, gardent la palette de l'application.
L'impression et les exports gardent la variante claire (`printLook.ts` ignore `mood`).

**L'interface suit la page** (ADR 0019 §1, lot I1.1) : chaque fond (`PAGE_BACKGROUNDS`) et chaque arrière-plan
(`PAGE_BACKDROPS`) déclare sa **teinte de coque** (`shell`, type `ShellTint`) en clair et en sombre : trois aplats, du
plus clair au plus soutenu (`bg` pour l'onglet actif, `elev2` pour les champs et les onglets inactifs, `elev` pour les
barres et les panneaux), puis le texte, le texte atténué et l'accent posés dessus. `shellTintOf`
(`features/appearance/model.ts`) choisit la teinte : l'arrière-plan d'une feuille, sinon le fond de la page ; aucune
pour une page sans fond ni arrière-plan, ni derrière une image. `shellAttributes` la pose en variables **locales**
(`--shell-*-light`, `--shell-*-dark`) sur `.app` (`app/AppShell.tsx`), avec l'attribut `data-shell-tint` ; l'Accueil,
la Bibliothèque et GitHub n'en portent pas. `shell.css` prend la variante de la famille du thème, puis redéfinit les
jetons de la palette (`--bg`, `--bg-elev`, `--bg-elev-2`, `--bg-hover`, `--text`, `--text-muted`, `--text-faint`,
`--border`, `--border-strong`, `--border-line`, `--accent`, `--on-accent` et les dérivés de l'accent) **sur les zones
de la coque** (`.titlebar`, onglets compris, `.dock`, `.doc-toolbar-slot`) : tout ce qu'elles contiennent suit sans
règle de plus ; le fond de la fenêtre, autour de la surface de contenu, est `--shell-elev` sur `.app`. La page n'en
fait pas partie, elle garde la palette de l'application et son propre style, que le réglage soit actif ou non ; les fenêtres et les réglages, rendus hors de `.app`, aussi. Survol et bordures sont le texte de la
teinte fondu dans ses barres (`color-mix`). Les états (`--error`, `--ok`, `--warn`), les teintes des étiquettes et des
types de page et la coloration du code restent ceux de la palette : `contentColors.test.ts` vérifie qu'ils se lisent
sur chaque teinte, aux seuils de `themes.test.ts` (ce qui impose des teintes claires au moins aussi claires que leur
arrière-plan). Rien en contraste élevé ni en couleurs forcées (même garde que l'apparence par objet). Le changement de
teinte est un fondu des couleurs des barres (`--motion-duration`), immédiat sans animations. Réglage « L'interface suit
la page » : `ui.followPage` (`store/theme.ts`), activé par défaut, hors du thème comme « Suivre le système » (ni
exporté, ni changé par un préréglage), dans Réglages › Apparence et dans l'onglet Style (panneau Apparence). **Styles toujours
sombres sous un thème clair** (question 4 de l'ADR) : un `data-kind` local sur `.app` ne suffit pas. Les jetons de
famille suivent (teintes, ombres, voiles), mais les états et le code viennent de `data-palette`, `--shadow` de
`data-shadow` et `color-scheme` de `<html>` ; et ce que porte `.app` vaut aussi pour la page qu'il contient. La
variante suit donc la famille du thème : chaque teinte ayant ses deux variantes, toutes teintent sous tous les thèmes.

**Panneau Insérer** (#316, `features/panels/InsertPanel.tsx`) : les commandes du menu « / » (`filterItems`), par
groupes ; un clic ou Entrée lance la commande dans une ligne vide préparée par `prepareSlot` (`insertBlocks.ts` : la
ligne vide du curseur, sinon une nouvelle ligne après son bloc) ; le bloc courant n'est jamais transformé. Glisser un
élément pose `application/x-inkoi-insert` ; l'extension `InsertDrop` (`handleDrop`) choisit la frontière entre deux
blocs de premier niveau (moitié haute ou basse du bloc survolé) et y insère. Grille de tableau (`tableGrid.tsx`) :
dans le panneau, et au curseur pour « / Tableau » (`TableGridHost`), 8 × 8 au plus, au survol ou aux flèches.
Séparateurs : attribut global `variant` de `horizontalRule` (`pageLayout.ts`, `data-variant`), sinon le style de la
page (`divider`, panneau Apparence), sinon le trait fin ; règles CSS une fois par style (`editor.css`), et
`dividerCss` pour l'export HTML. Saut de page : nœud `pageBreak` (atome), espace marqué à l'écran, `break-after: page`
à l'impression et en HTML, `pageBreak: 'after'` en PDF, `PageBreak` en Word, `<div style="break-after: page">` en
Markdown.

**Format des blocs** (#317, `features/editor/blockFormat.ts`) : attributs globaux `align` et `indent` (0 à 4) et
`font` (identifiant de `FONT_STACKS`, rendu en `font-family` en ligne) sur `paragraph` et `heading`, `variant`
(`strong` / `caption`) sur `paragraph`, `decoration` (`focus` / `block`) sur les blocs de premier niveau ; rendus en
`data-align`, `data-indent`, `data-font`, `data-style`, `data-decoration`. Des voisins décorés pareil sont fusionnés
en CSS (`+` et `:has(+ …)`). Commandes : `setTextStyle` (Titre, Sous-titre, En-tête = titres 1 à 3), `setAlign`,
`changeIndent` (dans une liste : `sinkListItem` / `liftListItem`), `setDecoration`, `setFont`, `setBlockBackground`
(attribut `background` de `BlockColor`), `setBlockTextColor`. Raccourcis nommés `alignCenter`, `alignRight`,
`alignJustify` (Ctrl+Maj+L est déjà la bibliothèque : la même touche revient à gauche). Panneau
`features/panels/FormatPanel.tsx` (`useEditorState`, état comparé champ par champ). Cartes : attributs `display`
(`link` / `card`) et `columns` (1 à 3) du bloc `pageLink`, posés sur l'enveloppe du `NodeView` (option `attrs` de
`ReactNodeViewRenderer`) pour une grille en `inline-block` ; `pageDisplay.ts` règle les blocs page voisins ensemble ;
aperçu lu par `backend.getPage` (`pagePreview.ts`, mis en cache par page et date de modification). Exports :
`blockRuns` (`prosemirror.ts`) regroupe les voisins décorés pareil (bordure ou fond une seule fois) et les cartes
voisines (grille en HTML, colonnes en PDF, une ligne encadrée par carte en Word, lien en gras en Markdown) ; un bloc
simplifié (encadré, dépliant) garde sa décoration. Couleurs d'export : `PRINT.focusBar`, `blockFill`, `cardBorder`.

**Description de page** (#287) : colonne `page_meta.description` = `{ text, hidden }` (Markdown léger, 4 000 caractères
au plus ; vide, elle disparaît), migration `meta::MIGRATION_DESCRIPTION`, gardée par la corbeille et synchronisée avec
la page. Affichée par `app/PageDescription.tsx` (rendu `MarkdownText`, écriture au clic), sous le titre, ou en tête
de page quand le titre est sur la couverture.

### Décorations (#91)

`features/decor/` : autocollants, washi tapes, tampons et images importées, posés librement sur une page. Modèle
(`model.ts`, testé) : `{ id, type, ref, tone, x, y, size, rotate }`, centre et largeur dans une page large de 1 000
unités (le carnet : ses propres unités ; un document : la largeur de sa colonne de texte), 100 au plus par page, valeurs
bornées à la lecture.

- **Stockage dans le contenu** : attribut `decorations` du nœud racine d'un document (`decoratedDocument.ts`,
  `tr.setDocAttribute`, donc dans l'historique d'annulation) ; champ `decorations` du contenu d'un carnet. Elles sont
  enregistrées, synchronisées et archivées avec la page.
- **Motifs intégrés** (`library.tsx`, dessins originaux) : SVG en `currentColor` sur `--decor-tone`, un jeton du thème
  (`accent`, `ok`, `warn`, `error`, `text-muted`) ; liseré d'autocollant en `--bg-elev`. Ils suivent le thème, le mode
  sombre et le contraste élevé. Un tampon garde une clé (texte traduit à l'affichage) ou `date:AAAA-MM-JJ`.
- **Import** (`prepare.ts`, testé) : PNG, JPEG ou WebP réduits à 800 px en PNG (transparence gardée) ; SVG passé par
  `sanitizeSvg` (liste blanche d'éléments et d'attributs de dessin, aucune référence hors du fichier, ni `javascript:`
  ni `data:`), testé contre les attaques connues (script, `on*`, `foreignObject`, `set`/`animate`, `style`, `image`,
  `use` extérieur). Le fichier est une pièce jointe affichée par `<img>`, où aucun script ne s'exécute de toute façon.
  Une image de plus de 800 px de large est toujours redessinée ; un PNG déjà assez petit n'est gardé tel quel, sans
  ses métadonnées (`stripImageMetadata`), que si son fichier pèse moins que sa copie redessinée (un PNG en palette
  triplerait en RVBA). Dimensions lues dans l'en-tête du PNG avant de décoder : 50 millions de pixels au plus.
- **Calque** (`DecorLayer.tsx`) : au-dessus du texte ou de l'encre, il ne capte que les clics sur les décorations.
  Glisser, poignées de rotation et de taille (pointeur, enregistré au relâcher), clavier (flèches, `[` `]`, `+` `−`,
  Suppr), consigne pour les lecteurs d'écran. Sélecteur `DecorPicker.tsx` (chargé à la demande), ouvert par la commande
  « / Décoration », le menu de la page ou le bouton du carnet (`store/decor.ts` : l'éditeur ouvert reçoit le motif et
  le pose au milieu de la partie visible).
- **Exports et impression** (#664, `export/decorations.ts`, logique pure ; `export/decorImages.ts`) :
  - **Carnet** : le PDF (avec ou sans PDF de fond), le SVG et l'impression reprennent les décorations de chaque page,
    en unités de page, dans un groupe `<g class="decor">` écrit après l'encre par `notebookPageSvgBody` (dernier
    dessiné, donc au-dessus, comme `DecorLayer` à l'écran) : centre, largeur et rotation de l'écran
    (`decorTransform` : `translate(x y) rotate(r) scale(taille / largeur propre) translate(-l/2 -h/2)`), pour chaque
    taille de page (ADR 0022) puisque le dessin est celui de la page. Un carnet sans décoration sort au caractère
    près comme avant.
  - **Motifs intégrés** : le dessin de l'écran lui-même (`BuiltinArt`, rendu en texte par `renderToStaticMarkup`),
    jamais recopié, donc vectoriel. Ses valeurs d'écran sont remplacées : teinte et liseré par les couleurs fixes
    `DECOR_PRINT` de `contentColors.ts` (famille claire pour les papiers clairs et les documents, tons moyens pour
    l'ardoise, liseré blanc partout ; 3:1 sur chaque papier et sur le liseré, testé), mélange `color-mix` du papier
    d'une washi tape calculé, identifiants de `useId` remplacés par un nom tiré du motif et de sa teinte (deux
    dessins du même nom sont identiques). Un essai refuse tout `var(…)`, `currentColor` ou `color-mix` resté dans
    une sortie. L'ombre portée de l'écran (`drop-shadow`) n'est pas reprise. Dans un PDF, le motif d'une washi tape
    est écrit case par case (`spreadPatterns`) : pdfmake pose un `<pattern>` sans tenir compte de la rotation ni de
    l'échelle du groupe translucide où il se trouve, et le motif ne suivait pas la bande.
  - **Tampons** : texte traduit et date dans la langue de l'interface au moment de l'export. Dans le PDF, pdfmake ne
    sait pas charger Roboto dans un SVG : le texte passe par Helvetica, police standard qui n'a que les lettres de
    WinAnsi. « Đ » y devient « Ð », sa jumelle (`pdfStampText`) ; un essai vérifie que chaque tampon et chaque mois,
    dans les trois langues, s'écrit avec cette police (`PDF_WRITABLE`).
  - **Images importées** : lues une fois par pièce jointe (`decorImageData`, par `imageBlob`, le lecteur des
    images de document), avec leur taille propre (en-tête d'un PNG, sinon ce que le navigateur décode, sinon les
    attributs d'un SVG) : leurs proportions sont celles de l'écran (`height: auto`). Définies une fois par fichier
    (`<image id>`, données en `xlink:href` seul) et posées par `<use>` : une image posée dix fois n'est écrite
    qu'une fois (dans un SVG ou un HTML, la première page la définit pour les suivantes, `oneFile` ; chaque
    feuille remise à pdfmake se suffit). SVG et impression gardent le fichier tel quel (PNG transparent, SVG
    assaini vectoriel).
  - **PDF** : pdfkit décompresserait un PNG transparent dans un Worker que la CSP refuse (« Export », plus haut),
    et l'aplatir sur le papier cacherait l'encre ou le PDF de fond. `pdfDecorImages` redessine donc chaque image à
    la résolution d'impression de sa plus grande pose (`decorPointWidths`, jamais agrandie sauf un SVG ; seul
    usage d'un canevas, `decorRaster.ts`), et `splitAlpha` l'écrit en deux images opaques : ses couleurs (PNG RVB) et
    son opacité (PNG gris), réunies dans le dessin par un `<mask>` de luminance que pdfmake écrit en masque du PDF
    (`SMask`). Un pixel tout à fait transparent prend la couleur de ses voisins visibles : les lecteurs lissent
    l'image et son masque séparément, et le bord s'assombrirait.
  - **Document** : l'export HTML pose chaque décoration sur la colonne de texte (`decorationsHtml`, un `<svg>` par
    décoration dans `.doc-body`, longueurs en `cqw` : dix unités de page par centième de la largeur de la colonne,
    comme `left`, `top` et `width` à l'écran). La place suit la colonne ; le texte, lui, se recoupe selon la largeur
    de la fenêtre, et s'en écarte sur un écran étroit. PDF, Word, Markdown et impression ont leur propre mise en
    page : les décorations n'y sont pas reprises, et la fenêtre d'export le dit avant l'export (`.page-notice`,
    `unplacedDecorations`, fiches d'une base comprises) ; une impression lancée du menu de la page le dit après
    coup (`reportPrinted`).
  - **Rien ne disparaît en silence** : une pièce jointe absente ou illisible n'arrête pas l'export ; la décoration
    est omise et comptée (`ExportResult.missingDecorations`, `printPage`), et un message le dit
    (`reportMissingDecorations`).
  - **Écart mesuré** (carnet fabriqué, quatre tailles de page, un motif de chaque sorte, une image tournée, un SVG ;
    écran et sorties rendus à la même taille et superposés, boîte de chaque décoration comparée) : 2,4 unités au
    plus (0,5 mm sur un A4), 1 unité en moyenne, pour le PDF (avec et sans PDF de fond), le SVG et l'impression
    de Chromium.

#### Mes images : collections et import en nombre (#663)

- **Rangement** (`store/decorLibrary.ts`, `features/decor/collections.ts`, testés) : toujours le réglage
  `decor.library`, lu par l'interface ; depuis #665, il n'est plus réécrit en entier par elle (voir « Mes images entre
  appareils » plus bas). Une image y gagne des champs facultatifs :
  `collection` (le nom de l'import qui l'a apportée), `tags` (étiquettes tirées des dossiers), `hash` (empreinte du
  fichier d'origine, SHA-256 tronqué à 16 chiffres) et `origin: 'files'` (venue d'un zip ou d'un lot de fichiers).
  **Pas de table, pas de migration** : une bibliothèque d'avant se lit telle quelle, et une collection n'est que le
  nom que ses images partagent (renommer vers un nom pris réunit les deux, importer plus tard sous le même nom
  complète la collection). 5 000 images au plus (`MAX_LIBRARY_IMAGES`) : 1 Mo de JSON, écrit en 3 à 7 ms et lu en 5
  à 7 ms par le cœur ; mesures à 200, 5 000 et 20 000 dans `docs/PERFORMANCE.md`. Les opérations passent l'une après
  l'autre, dans l'ordre où l'utilisateur les a faites.
- **Citations** : le calcul des citations (`crates/inkoi-core/src/citations.rs`) lit tous les réglages et y cherche
  les identifiants des fichiers, quelle que soit la forme de l'entrée : une image de la bibliothèque reste citée
  (`CitationPlace::Settings`, titre `decor.library`), jamais proposée au nettoyage. Une collection retirée ne
  retire que des entrées du réglage : les pièces jointes restent, donc les décorations posées aussi, citées par leur
  page ; celles qui ne sont posées nulle part deviennent orphelines après le délai habituel. La fenêtre « Pièces
  jointes » isole ces images par le filtre « Décors » (`inventory.ts`, `inDecorLibrary`).
- **Mes images entre appareils** (#665, `crates/inkoi-core/src/decor_library.rs`, `crates/inkoi-sync/src/decor.rs`,
  [SYNC-FORMAT.md](SYNC-FORMAT.md) § 12) : le cœur tient un **registre** (réglage `decor.libraryState`, ni exporté ni
  lu par l'interface), une entrée par image sous la clé `h:<empreinte>` (ou `i:<pièce jointe>` sans empreinte), avec
  trois registres datés fusionnés au plus récent (ajout, champs, retrait). `decor.library` n'est plus que sa **vue**,
  écrite par le cœur, qui seul applique la règle (ADR 0006) : l'interface demande une **opération**
  (`decor_library_change` : `add`, `remove`, `renameCollection`, `removeCollection`), appliquée sous le verrou de
  l'écrivain à la bibliothèque du moment, et reçoit la bibliothèque à jour. Un passage de synchronisation entre deux
  écritures d'un import ne s'efface donc pas, et une image retirée ne revient pas d'un autre appareil. Chaque passage
  lit les `decor-library.enc` des autres appareils (quand leur date change), réunit, réécrit la vue si elle change et
  republie le registre s'il a changé ; l'interface relit la liste sur `SyncReport.decorLibraryChanged`. Un fichier
  illisible ou non téléchargé n'efface rien : compté, relu au passage suivant, et tant qu'il ne se lit pas,
  l'inventaire des pièces jointes porte une source illisible (`decor.libraryMark`, liste `unread`), donc rien n'est
  dit orphelin. Le fichier d'ici est relu quand sa date ou sa taille n'est plus celle notée à son écriture (base
  restaurée d'une sauvegarde). Une image reçue avant son fichier est montrée en attente dans la grille
  (`useLibraryThumb`), jamais retirée ; la copie d'ici qu'un double reçu remplace reste citée tant que l'image
  retenue n'est pas arrivée (`decor.libraryStandins`, propre à l'appareil). La réunion de plusieurs bibliothèques n'est pas coupée au plafond de 5 000, qui ne borne que les ajouts ;
  l'interface affiche tout et le dit. Moteur démo : les opérations sur une liste (`demoDecorLibrary.ts`), sans
  registre ni fusion.
- **Zip lu par tranches** (`zipSource.ts`, testé) : un zip n'est jamais chargé en entier (il peut dépasser 1 Go).
  Son répertoire est lu en fin de fichier (`Blob.slice`), Zip64 compris, puis chaque image est lue et décompressée à
  la demande (`fflate`, `inflateSync` dans un tampon de la taille annoncée). `__MACOSX`, `.DS_Store`, fichiers
  cachés et ce qui n'est pas une image sont ignorés ; un nom en UTF-8 sans le drapeau du zip (macOS) est lu en
  UTF-8, et recomposé (NFC). Archive piégée : refusée en entier pour un chemin qui sort d'elle (`../`, absolu,
  lettre de lecteur), plus de 100 000 entrées ou un répertoire de plus de 64 Mo ; une image qui annonce plus de
  30 Mo est comptée et laissée de côté ; une entrée qui ment sur sa taille est tronquée à la taille annoncée, donc
  comptée illisible. Rien n'est jamais écrit sur le disque d'après un chemin du zip.
- **Étiquettes** (`collections.ts`) : les morceaux du chemin des dossiers, coupés aux « / » et aux « _ » seulement,
  sans numéro d'ordre en tête (« 2-Bleu » → « Bleu ») ni nombre seul. Un nom de plusieurs mots reste une étiquette
  (« Vert menthe », « Cadre photo ») ; la recherche trouve chacun de ses mots. Deux écritures d'un nom ne font qu'un
  groupe (`tagKey` : `foldText`, qui ramène aussi le trait d'union à une espace, puis le « s » final de chaque mot
  retiré) : « Icone », « Icones », « Icônes », « Numéros » en NFD, « Cadre photo » et « Cadre-photo », « Vert
  menthe » et « Vert Menthe ». Le groupe prend l'écriture la plus portée. Rien n'est propre à un vendeur.
- **Ordre** (`planImport`, `comparePaths`) : celui d'une archive est quelconque. Les zips, leurs dossiers et les
  images de chaque dossier sont rangés en ordre naturel, dossier par dossier (« Post-it 2 » avant « Post-it 10 »,
  la couleur 4 avant la 5), les fichiers choisis seuls en dernier : c'est l'ordre de l'aperçu, de l'import et de
  la bibliothèque. Le sélecteur ne propose que les étiquettes qui affinent encore le résultat (ni
  absentes, ni portées par toutes ses images) ; plusieurs étiquettes choisies se cumulent.
- **Aperçu** (`planImport`) : un dossier par ligne, coché ou non, avec son nombre d'images et son poids ; recherche,
  « Tout cocher » et « Tout décocher » pour des centaines de dossiers. Des images posées dans un dossier dont les
  sous-dossiers portent les images à l'unité, et huit fois plus lourdes qu'elles (médianes), sont prises pour des
  planches et décochées d'office. Le nom de la collection est proposé d'après les zips, avec les collections
  existantes en suggestions. La place prise est estimée en préparant douze images, de la plus légère à la plus
  lourde (`samplePicks`, `estimatePrepared`). Au-dessus du plafond, l'import ne commence pas : l'utilisateur
  réduit son choix.
- **Import par lots** (`importJob.ts`, magasin Zustand, testé) : 16 images ou 24 Mo par lot ; pour chacune,
  l'empreinte (un fichier déjà dans la bibliothèque, ou deux fois dans l'import, est passé avant d'être décodé),
  la préparation, la pièce jointe. Le décodage est dosé en pixels (24 millions de front, quatre images au plus) :
  une image de 2000 × 2000 px occupe 16 Mo décodée. Entre deux lots la main est rendue à l'interface, l'avancement
  publié, l'annulation prise en compte. L'import vit hors du sélecteur : fermer la fenêtre ne l'arrête pas, et la
  bibliothèque reste utilisable pendant ce temps. **Rien hors de la bibliothèque** : les images enregistrées y
  entrent au plus une seconde après, et toujours à l'arrêt (fin, annulation, panne du moteur) ; ce qui est importé
  reste. Une image illisible est comptée et dite, sans arrêter le reste. Une application fermée en plein import
  peut laisser au plus une seconde d'images hors de la bibliothèque : le nettoyage des pièces jointes les proposera.
- **Sélecteur** (`ImageLibrary.tsx`, testé) : recherche (nom, collection, étiquettes ; `foldText`), liste des
  collections, pastilles d'étiquettes, grille virtualisée (`@tanstack/react-virtual`, une rangée par ligne de la
  grille). Une seule vignette dans l'ordre de tabulation ; flèches, Origine, Fin et Page pour se déplacer, Entrée
  pour poser, Suppr pour retirer (le focus passe à la voisine). Une image importée seule reste hors collection et
  se pose aussitôt, comme avant.
- **Dossier entier** : pas proposé. `<input webkitdirectory>` n'a pas pu être vérifié dans les trois WebView
  (WebKitGTK en particulier) ; un zip du dossier fait le même travail.

### Thèmes personnels et packs (#92, reprend #8)

- **Mes thèmes** (`features/theme/personal.ts`, testé ; `PersonalThemes.tsx`) : réglage `ui.themes`, identifiants
  `perso-…`, 50 au plus, noms uniques. Le thème personnel appliqué suit ses retouches (`useThemeStore.setTheme` met à
  jour sa copie) ; un préréglage modifié reste `custom` tant qu'il n'est pas enregistré.
- **Styles de page** (`SavedLook` de `appearance/model.ts`, `store/looks.ts`, réglage `ui.looks`) : une apparence par
  objet (#89) nommée, appliquée en un clic depuis le panneau Apparence.
- **Mes images** (`store/decorLibrary.ts`, réglage `decor.library`) : images de décoration importées (#91), reposées
  depuis le sélecteur, rangées en collections (#663, « Mes images : collections et import en nombre »).
- **Pack** (`features/theme/packs.ts`, testé ; `packActions.ts`) : archive zip `.inkoi-pack` (`fflate`) avec
  `pack.json` (format, version, nom, thème actif, thèmes, styles, liste des images) et `images/<n>.svg|png`. Les
  polices ne voyagent pas : un thème nomme celles qu'Inkoi embarque (#90). À la lecture : tailles annoncées vérifiées
  avant décompression (300 Mo au total, 2 Mo par image, 5 000 images), seuls `pack.json` et `images/<n>.<ext>` sont
  lus, thèmes relus par `parseTheme`, styles par `readSavedLooks`, SVG assainis (`sanitizeSvg`), PNG reconnus à leur
  signature, version plus récente refusée. Le manifeste est lu d'abord (`openPack`), les images ensuite, par lots de
  16 (`readPackImages`), chaque lot entrant aussitôt dans la bibliothèque. L'import applique le thème du pack (même
  rendu que chez son auteur) et ajoute thèmes, styles et images à ceux de l'appareil ; « Importer » accepte aussi un
  thème seul en JSON (#8).
  - **Pack sans thème** (#663) : `pack.json` sans `theme` garde le thème en place (avant, il était remplacé par le
    thème par défaut), et ses images forment une collection au nom du pack. Un pack avec thème l'applique comme
    avant, ses images sans collection restant sans collection.
  - **Versions du format.** La version 1 est celle que lit toute version d'Inkoi : un thème, 200 images et 30 Mo
    au plus. Un pack qui en sort (pas de thème, davantage d'images ou de poids) est écrit en **version 2**, qu'une
    ancienne version refuse proprement (« pack plus récent ») au lieu de le lire à moitié. Un pack qui tient dans
    ces bornes reste en version 1 et s'ouvre partout. Chaque image peut porter `collection`, `tags` et `hash` :
    des champs en plus, que la version 1 ignore.
  - **Export** (`PackExportDialog.tsx`) : plus de coupe à 200 images. Les images sans collection partent
    toujours ; les collections se cochent, celles importées de fichiers (`origin: 'files'`, souvent sous licence
    personnelle) décochées d'office. Un pack de plus de 300 Mo d'images n'est pas écrit, et c'est dit ; une image
    illisible ou de plus de 2 Mo est comptée dans le message. L'origine ne voyage pas.
  - **Sans doublon** : l'empreinte de chaque image voyage dans le pack (à défaut, elle est calculée sur ses
    octets) ; réimporter un pack n'ajoute rien. Un pack qui compte plus d'images que la bibliothèque n'a de place
    n'importe rien, ni thème ni images, et le dit.

### Modèles dans la direction Papeterie (#117)

- **Apparence de chaque modèle** (`features/templates/looks.ts`, `TEMPLATE_STYLES`) : une apparence de page (#89) et
  une couverture de bibliothèque (#84) par identifiant de modèle, choisies dans les listes de `contentColors.ts`
  (crème, encre, terre cuite, serif, écriture manuscrite pour le journal). `template()` les ajoute à la page principale
  (`styled`) ; une apparence déjà présente (rôle d'une partie de livre) est gardée. Un modèle oublié ne compile pas
  (`satisfies Record<TemplateId, …>`), et un test relit chaque apparence (`looks.test.ts`).
- **Métadonnées connues tout de suite** : `instantiate` range dans la bibliothèque les métadonnées qu'il écrit ; la
  page du jour (#110) ajoute sa date à l'apparence du modèle au lieu de la remplacer.
- **Aperçus regénérés** (`TemplatePreview`) : chaque modèle est construit une fois à l'ouverture du navigateur (de
  nouveau si la langue change), puis dessiné en page miniature avec ses variables d'apparence (`lookAttributes`,
  règles `.page-look` de `shell.css` : même rendu en clair et en sombre, effacé par le contraste élevé), son titre,
  sa couverture de page et sa couverture de bibliothèque (`CoverFace`).

### Modèles par usage (#118)

- **Réunion** : les actions sont des tâches datées (`datedTodos`, puce `dateMention` à la fin de la ligne) ; une date
  dans une tâche suffit à l'envoyer dans le panneau Tâches (#98), sans autre mécanisme.
- **Lecture** : pages, pages lues et avancement (formule `ARRONDI(prop(…) / prop(…) * 100; 0)`) ; chaque ligne reçoit
  une fiche (citations, notes) dans son contenu riche (#163), écrit avec la base par `update_page`.
- **Voyage** : une page Portfolio vide (photos, #232) et une carte simplifiée hors ligne, un diagramme en mode tableau
  blanc (#119) dont les lieux sont reliés par le trajet en pointillé (`tripMap`).
- **Cornell** : le carnet nomme ses trois zones par des zones de texte placées sur le papier `cornell` ; le document
  « Notes Cornell » les met en colonnes (1 / 2) avec un encadré de résumé.
- Tests : `usages.test.ts` (dont les actions de réunion relues par `documentTasks`).

### Livre de recettes (D7.4)

- **Modèle** (`features/recipes/template.ts`) : une base pré-réglée (catégorie, personnes, préparation, cuisson, temps
  total en formule, difficulté, régime, étiquettes, note), trois recettes dont la couverture est une illustration PNG
  intégrée (`illustrations.ts` : une couverture de ligne n'accepte que des images matricielles, `isSafeImage`) et dont
  le contenu riche (#163) met ingrédients et étapes en colonnes. Vues : galerie, « Rapides » (filtre temps total ≤ 30)
  et tableau par catégorie.
- **Fiche mise en page** : champ facultatif `DatabaseContent.rowLayout = { type: 'recipe', chips: [ids] }`, gardé
  par `readDatabase` ; le cœur garde le JSON de la base tel quel hors des lignes (`db_rows`), donc aucune migration. `readRowLayout` écarte les
  pastilles inconnues ; sans mise en page, la fiche reste la fiche ordinaire. `RowDrawer` affiche alors la photo
  (`RecipePhoto`, même recherche d'image que les cartes de galerie), les pastilles (`RecipeChips`) et range les
  propriétés sous « Toutes les propriétés ».
- **Impression** : `recipePrintContent` assemble photo intégrée, pastilles et contenu, imprimé par `printPage(page,
{ size })` en A4 ou A5 (règle `@page` de l'export HTML).
- Tests : `features/recipes/model.test.ts`.

### Accueil (#88)

Vue principale `ui.view === 'home'` (`features/home/Home.tsx`, chargée à la demande), affichée au démarrage si le réglage
`ui.home` le demande (`{ startup, widgets }`, propre à l'appareil, liste blanche de `settings_access.rs`). `App` attend
ce réglage et l'espace de travail avant le premier rendu : pas de page affichée un instant avant l'accueil. Raccourci
`home`, bouton du panneau Pages, palette.

- **Widgets** (`widgets.tsx`) : page du jour, citation du jour (domaine public, `home.quotes`, tirée par le numéro du
  jour), tâches du jour (`todayTasks` : en retard, du jour, cochées du jour ; cochées sur place par `toggleAgendaItem`,
  partagée avec le panneau Tâches), étagère des récents (tranches aux couleurs des couvertures), épinglés, « Il y a un an »
  (journal, #110). Les habitudes viendront avec leur suivi.
- **Page du jour** : créée avec le modèle « Journal » et marquée par `page_meta.appearance.journal.date`
  (`AAAA-MM-JJ`, à l'heure locale). La marque est synchronisée avec la page : un autre appareil retrouve la même page du
  jour au lieu d'en créer une seconde. C'est la « date du journal » de `page_meta` prévue par l'ADR 0003.
- **Personnaliser** : retirer, ajouter, réorganiser (dnd-kit : souris, doigt, clavier avec annonces traduites pour les
  lecteurs d'écran). Grille « bento » en CSS (`grid-auto-flow: dense`, page du jour sur deux rangées).
- **Rapidité** : rien n'est lu hors de la mémoire, sauf le contenu de la page du jour. Mesuré sur le build de
  production (`vite preview`, mode démo qui recrée ses exemples à chaque chargement) : accueil affiché 550 à 620 ms
  après le début de la navigation (cible : 800 ms).

### Journal (#110)

Une entrée du journal est un document ordinaire dont `page_meta.appearance.journal` porte la date (`AAAA-MM-JJ`, heure
locale), l'humeur (1 à 5) et la météo saisie à la main : tout est synchronisé avec la page, sans nouveau type ni
nouvelle commande. Modèle pur et testé dans `features/journal/model.ts` (`readJournal`, `withJournal`,
`journalEntries`, `onThisDay`, `monthGrid`) ; `store/journal.ts` ouvre ou crée l'entrée d'un jour
(`openJournalDay`, modèle « Journal », titre à la date) et `library.setJournal` écrit humeur et météo.

- **Panneau Journal** (`JournalPanel`, chargé à la demande) : calendrier du mois en grille ARIA (un seul jour dans
  l'ordre de tabulation, flèches, Page préc./suiv., Début, Fin), point sous les jours écrits, « ce jour-là » du jour
  choisi. Il suit l'entrée ouverte quand une page est affichée.
- **En-tête d'une entrée** (`JournalHeader`, sous le titre dans `PageView`) : humeur en groupe radio, météo, et pour un
  document « Photo » et « Dessin » insérés au curseur par `insertById` (chargé à la demande).
- **Accueil** : widget « Il y a un an » (`onThisDay`) ; raccourci `journal` et commande de la palette.
- Le verrouillage (#111, ADR 0012) s'appuiera sur cette marque pour savoir quelles pages chiffrer.

### Journal verrouillable (#111, ADR 0012)

Cœur (`crates/inkoi-core/src/journal/`), synchronisation (enveloppes dans `journal-keys.enc`, migration 11 :
`updated_at` des enveloppes, `SYNC-FORMAT.md` § 7), commandes `journal_*` et interface :

- `store/journalLock.ts` : état (`enabled`, `unlocked`, `sealed`, jamais la clé), actions, délai de verrouillage
  automatique (stockage local, propre à l'appareil) et `generation`, la `key` de `.app` : au verrouillage, toute
  l'application est remontée, rien d'une entrée ne reste dans l'état React.
- `features/journal/JournalLock.tsx` : barre du panneau Journal, formulaire d'ouverture (phrase ou clé de secours,
  aussi à la place d'une entrée fermée dans `PageView`), activation en deux temps (phrase, puis clé de secours montrée
  une fois et oubliée à la fermeture), changement de phrase. `useAutoLock.ts` compare l'heure de la dernière activité
  à l'horloge (une mise en veille verrouille au réveil).
- `features/journal/aiGuard.ts` : garde de `startCompletion` (`setAiGuard`) ; depuis une entrée, la demande n'est
  envoyée qu'après une confirmation qui montre le texte.
- L'arbre montre « 🔒 Entrée du … » pour une entrée fermée (`lockedEntryDate`). Modèle de menace : [SECURITY.md](SECURITY.md).

- **Clé** : `journal_keys` (migration 10) garde les enveloppes de la clé du journal (phrase : Argon2id ; secours :
  24 mots BIP39, `journal/recovery.rs`, listes officielles française et anglaise). Plusieurs clés sont possibles (deux
  appareils qui auraient verrouillé chacun de leur côté) ; les nouveaux scellements prennent la plus ancienne ouverte.
- **Entrée scellée** : `content = {"$sealed": {v, key, entry, data}, "type": "doc", "content": []}`, titre vide, ni
  icône ni couverture ; `data` scelle titre, icône, couverture, contenu et métadonnées (`Plain`), lié à l'entrée et
  au schéma (données additionnelles authentifiées). `page_meta` ne garde que l'épingle et
  `{"journal": {"date", "locked": true}}`.
- **Lecture** : `get_page` ouvre une entrée (`JournalLocked` si fermé) ; `get_page_stored`, `all_pages` (archive) et
  la synchronisation la gardent scellée. `list_pages` et `page_meta` prennent titre et métadonnées dans les en-têtes
  ouverts en mémoire (`JournalVault`, partagé par l'écrivain et les lecteurs du pool).
- **Écriture** : `update_page` et `update_page_fields` rescellent (`update_sealed_page`) ; déplacer ou épingler une
  entrée fermée reste possible. Une date de journal posée sur un document scelle la page aussitôt
  (`journal_seal_pending`, aussi au déverrouillage et à l'import) ; fermé, c'est refusé.
- **Jamais indexé, jamais en Yjs** : les index lisent le contenu stocké (vide), `doc_state` amorce l'état en mémoire
  sans le garder, `save_doc` n'ajoute aucune mise à jour.

### Bullet journal (#113)

Liste `bulletLog` d'entrées `bulletEntry` (`features/editor/bulletJournal.ts`), attributs `kind` (`task`, `event`,
`note`), `state` (`open`, `done`, `migrated`, `scheduled`, `cancelled`) et `mark` (`none`, `priority`, `inspiration`) ;
règles et signes dans `features/journal/bullets.ts` (pur, testé). Le signe est un bouton du NodeView (un clic fait ou
défait une tâche) ; commandes `setBulletKind`, `setBulletState`, `toggleBulletMark` derrière des raccourcis nommés
(`bulletTask`… dans `lib/shortcuts.ts`). Nœuds génériques pour Yjs, la recherche et la synchronisation ; exports HTML,
Markdown, Word et PDF avec le signe à la place de la case. Les puces de tâches rejoignent le panneau Tâches (#116) :

- une puce de tâche à faire ou faite (ni migrée, ni planifiée, ni abandonnée) compte comme une case à cocher : une date
  écrite dedans en fait une tâche (`mention`), faite quand la puce l'est ;
- dans le registre d'un jour (#114), une puce de tâche sans date et non vide prend le jour du registre (`propertyId`
  `bullet`, `rowId` `bullet:<rang parmi les puces de tâches>`). Le cœur lit ce jour dans `page_meta` à l'indexation
  (`log_day_of`) et recalcule les tâches de la page quand il change (`put_page_meta`) ;
- extraction commune (`src/lib/tasks.ts`, `tasks.rs`, cas `bulletLog` de `tasks_cases.json`) ; cocher dans le panneau
  fait ou rouvre la puce (`setBulletDone`, `setMentionDone` dans `features/editor/docAgenda.ts`) : la même donnée que
  le clic sur le signe ou le raccourci.

### Logs du bullet journal (#114)

Un log est un document ordinaire marqué dans `page_meta.appearance.bujo` (`{ kind, period }` : `index` et `''`,
`future` et `AAAA`, `monthly` et `AAAA-MM`, `daily` et `AAAA-MM-JJ`), synchronisé avec la page comme la date d'une
entrée du journal : ni nouveau type ni nouvelle commande. Modèle pur et testé dans `features/journal/logs.ts`
(`readLog`, `withLog`, `bujoLogs`, `parentLog`, `shiftLog`, `nearestLog`, `indexOutline`, `logPage`).

- **Création** (`store/bulletJournal.ts`, `openLog`) : au premier clic, avec ses parents (l'index à la racine dans
  l'espace du journal, le registre futur et le mois sous l'index, le jour sous son mois) et un contenu de départ fait
  de listes `bulletLog` : une section par mois pour le registre futur, un calendrier (un jour par ligne) et des tâches
  pour le mois. Deux clics rapprochés partagent la même création.
- **Liens** (`LogNav`, sous le titre dans `PageView`) : index, registre futur, mois, jour, log précédent et suivant de
  même sorte (le plus proche qui existe) et registre du jour. Ils se déduisent des marques, jamais du titre ni de la
  place dans l'arbre : renommer ou déplacer un log ne casse rien.
- **Index** (`BujoIndex`, sur la page d'index) : années, registres futurs, mois et jours, puis les collections (les
  autres pages rangées sous l'index), recalculés depuis les marques à chaque changement. La table n'est pas écrite dans
  le document : aucune modification concurrente entre appareils, mais elle ne part pas dans les exports.
- Un log n'est pas une entrée du journal intime : il n'est jamais scellé par le verrou (#111).

### Suivis d'habitudes, d'humeur et de lecture (#115)

- **Bloc `tracker`** (`features/editor/TrackerBlock.tsx`, atome TipTap) : la grille d'un mois, rangée dans ses
  attributs (`kind`, `title`, `month`, `rows`, `marks` : ligne → `AAAA-MM-JJ` → valeur). Les objets passent tels quels
  dans le JSON et dans Yjs (cartes imbriquées) : rien à changer dans le cœur. Modèle pur et testé dans
  `features/journal/trackers.ts` (lecture défensive, cases, valeur suivante, totaux, déplacement au clavier, tableau
  d'export).
- **Même donnée au clavier et au stylet** : grille WAI-ARIA (une case dans l'ordre de tabulation, flèches, Début,
  Fin, Espace, chiffres de l'humeur) ; les évènements pointeur (souris, doigt, stylet) tracent sur plusieurs jours,
  affichés pendant le geste et écrits d'un coup au lâcher (`touch-action: none` sur les cases). Les cases étant
  rangées par date complète, changer de mois ne perd rien.
- **Exports** : `simplify` (`export/prosemirror.ts`) le change en titre et en tableau (`dataTable`), rendu par tous les
  formats.
- **Gabarits manuscrits** (`features/journal/trackerSheets.ts`, modèle « Suivis manuscrits ») : un carnet sur papier
  pointillé, trois pages dont les traits suivent les points du papier (habitudes du mois, humeur de l'année, lectures),
  des tracés et des zones de texte ordinaires.

### Projets Livre (L1.2, ADR 0016)

Type de page `book` (`PageKind::Book`) dont le contenu est la mise en page (`BookContent`, `crates/inkoi-core/src/book.rs`,
format `docs/formats/book.md`), validée par le cœur. Les parties sont les pages enfants du livre ; leur rôle est rangé
dans `page_meta.appearance.bookRole` (synchronisé avec l'apparence, sans migration), chapitre par défaut.
`books_outline` (`SqliteStore::book_outline`) lit le plan : branche du livre par une requête récursive indexée, rôles
par `json_extract`, mots comptés dans `search_text` (sans les titres), jamais dans les contenus. Interface :
`src/lib/book.ts` (rôles, mots, plan du moteur de démonstration, mêmes règles que le cœur), `features/book/BookView.tsx`
(plan réordonnable, rôle par partie, ajout de parties, panneau `BookLayout.tsx` avec aperçu en vis-à-vis ; mise en
page effective dans `features/book/layout.ts`, mêmes défauts que le cœur). Arbre (L1.3) : « Ajouter un chapitre »,
« Ajouter au livre… » et « Rôle dans le livre… » (`BookMenus.tsx`) ; `addBookPart` range chaque partie à sa place
(`insertBefore`, pur, testé) et le cœur calcule la position. Le moteur de démonstration valide la mise en page comme le
cœur (`bookContentError`).

Plan du livre (`features/book/BookPlan.tsx`, règles pures dans `plan.ts`) : liste virtualisée, branches repliables
(gardées par livre dans le stockage local, clé `inkoi.bookPlan.collapsed`), filtre par titre, sélection multiple.
Regrouper, déplacer vers une partie ou monter d'un niveau passent par `move_pages` du cœur (`tree.rs`, commande
`pages_move_many`) : plusieurs pages en une transaction, dans l'ordre donné, une page qui suit son ancêtre déplacé
restant sous lui ; l'arbre est relu une seule fois. « Déplacer vers… » (`MoveDialog`) l'emploie aussi.

Écriture (L1.8) : `inkoi-core::writing`, table `writing_days(page_id, day, start, words)` (migration en
transaction, non synchronisée). `save_doc`, chemin de l'éditeur seulement, relit avant la première écriture du jour les mots de la page
(texte de `search_text`, sans le titre) puis ceux d'après chaque enregistrement ; un import, la synchronisation ou une
archive n'y passent pas, une entrée scellée du journal jamais. `writing_stats` (commande du même nom) somme par jour
`max(words - start, 0)` dans la branche d'un livre ou tout l'espace, et calcule la série. Objectifs dans le livre
(`goalWords`, `dailyGoal` de `BookContent`), écrits par `features/book/saveBook.ts` champ par champ (la mise en page
n'écrase pas les objectifs). Interface : `features/writing/` (panneau du livre, compteurs du document dans l'onglet
Infos, recomptés 400 ms après la frappe, widget `writing` de l'accueil) ; règles du moteur de démonstration dans `lib/writing.ts`.

**Barre de mise en forme du document** (`features/editor/DocumentToolbar.tsx`) : sur la coque, au-dessus de la surface
de contenu, hors du défilement ; l'éditeur la rend par un portail dans l'emplacement `ToolbarSlot` posé par `App`
(`toolbarSlot.tsx`, module léger du morceau principal). **Masquée par défaut** (I1.3, ADR 0019 §2) : le réglage
`ui.formatBar` (`formatBar` / `setFormatBar` de `store/theme.ts`, hors du thème comme `followPage`) la rétablit, depuis
Réglages › Apparence ou la commande « Afficher la barre de mise en forme » de la palette. Elle réunit les commandes
courantes (annuler, style et police, marques, couleur, lien, listes, citation, séparateur, retrait, alignement,
Markdown, panneaux Insérer et Format) ; les compteurs sont passés dans l'onglet Infos. Sans elle, chaque commande garde
un accès au clavier :

| Commande                     | Accès sans la barre                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| Annuler, rétablir            | `undo`, `redo` ; palette                                                                    |
| Style du texte, police       | onglet Format ; « / » (Texte, Titre 1 à 3) ; `paragraph`, `heading1` à `heading3`           |
| Gras, italique               | barre flottante ; onglet Format ; `bold`, `italic`                                          |
| Souligné, barré, code        | onglet Format ; `underline`, `strike`, `inlineCode`                                         |
| Couleur du texte, surlignage | barre flottante ; onglet Format (couleur, surlignage)                                       |
| Lien                         | barre flottante ; onglet Format (adresse saisie sur place)                                  |
| Listes, cases à cocher       | onglet Format ; « / » ; `bulletList`, `orderedList`, `taskList` ; `-`, `1.`, `[ ]`          |
| Bloc dépliant, citation      | onglet Format ; « / » ; `>` en début de ligne                                               |
| Séparateur                   | « / » ; onglet Insérer ; `---`                                                              |
| Retrait, alignement          | onglet Format ; Tab et Maj+Tab dans une liste ; `alignCenter`, `alignRight`, `alignJustify` |
| Interpréter le Markdown      | palette ; menu du bloc                                                                      |
| Recherche dans la page       | `findInPage` ; palette                                                                      |
| Panneaux Insérer et Format   | onglets du panneau de droite ; menu Panneaux ; palette (le focus va à l'onglet)             |
| Compteurs                    | onglet Infos                                                                                |

Une commande de panneau de la palette pose le focus sur l'onglet affiché (`showPanel`, `CommandPalette.tsx`) : Tab mène
ensuite à son contenu, au lieu de laisser le focus sur `<body>`. Les commandes de l'éditeur (recherche, annuler,
rétablir, Markdown) n'apparaissent dans la palette qu'avec un document ouvert ; la palette n'importe l'éditeur qu'en
type (`activeEditor.ts`, `findUi.ts`) et charge `markdown.ts` à la demande.

**Recherche dans la page** : `features/editor/pageSearch.ts`
(fonction pure `findMatches`, testée, sans casse ni accents, par bloc de texte et bornée à 1 000 occurrences ;
greffon ProseMirror qui garde la requête, les occurrences en décorations et la courante, recalculées si le texte
change). Remplacer passe par des transactions ordinaires (annulation, Yjs) ; « Tout remplacer » en une seule.
Raccourci `findInPage` (la WebView n'a pas de recherche à elle) ; état d'ouverture dans le store `useFindUi`
(`findUi.ts`, module léger). Son champ s'ouvre dans l'emplacement de la barre, que celle-ci soit affichée ou non. La
barre flottante de la sélection (`DocumentEditor`) est allégée : gras, italique, surligner, couleur, lien, terme
d'index (livre) et IA.

Lecture du livre : `features/book/BookPartNav.tsx` (bandeau en tête de chaque partie et cartes en bas, raccourcis
`bookPrevPart` / `bookNextPart`) et `BookReader.tsx` (mode lecture, chargé à la demande par `App`, store
`bookReader`). Le lecteur virtualise les parties (hauteur estimée d'après les mots, puis mesurée), lit chacune à son
approche par `getPage` et la rend par l'export HTML (`blocksToHtml`, texte échappé, aucun script ; ancres des notes
préfixées par partie, `reader.ts` ; images en pièces jointes lues par `withAttachmentImages`, ADR 0020). Il ne lit ni couverture, ni table des matières, ni index ; la dernière partie
lue et la taille du texte restent sur l'appareil. Plan partagé : `useBookOutline`.

Export PDF (L1.5, Typst retenu par le spike L1.4) : crate `crates/inkoi-book`, sans Tauri.

- `assemble` lit le plan (`book_outline`) puis chaque partie et construit le **modèle neutre** (`model.rs` : livre,
  mise en page effective, parties, blocs, notes rattachées à leur appel ; partagé avec l'EPUB de L1.6). `convert.rs`
  traduit les documents : un bloc que le livre ne connaît pas devient son texte, une image incorporée (`data:`)
  un fichier virtuel, une image à une adresse réseau n'est pas téléchargée. Une page illisible ou scellée garde son
  titre, jamais son contenu.
- Images en pièces jointes (ADR 0020) : `assemble` reçoit le lecteur de pièces jointes qui sert aux recettes
  (`ReadAttachment`, branché par `books.rs` sur le dossier des pièces jointes, identifiant vérifié par
  `is_attachment_id`). `Assets::add_attachment` lit le fichier, reconnaît son format à ses premiers octets (PNG, JPEG,
  GIF, WebP, SVG) et le range dans les fichiers virtuels, une seule fois par identifiant. Mêmes règles que l'éditeur :
  pièce jointe d'abord, `data:` en secours, identifiant invalide jamais lu. Une pièce jointe absente du disque laisse
  son texte de remplacement et sa légende, dans le PDF comme dans l'EPUB, sans interrompre l'export.
- **Figures** (#700, `figures.rs`) : un tableau blanc (`whiteboardView`) et un diagramme, que seule l'interface sait
  dessiner. `books_figures` en donne la liste, chacune une fois, avec une **clé** tirée de ce que le bloc montre
  (jamais de son rang) et les parties où elle paraît. `book/figures.ts` les rend une à une par la chaîne des exports
  d'un document (PNG sur papier blanc, 2 400 px au plus) et les renvoie dans la demande d'aperçu ou d'export
  (`figures`) : une image avec sa légende, ou une phrase. Cette phrase est imprimée : elle a son propre texte
  (`pages.book.export.boardUnavailable`), sans les signes que les polices du livre n'ont pas (un essai lit leurs
  tables `cmap`). `Figures::new` range chaque image une fois et rétrécit celle
  qui dépasserait 80 % de la hauteur du texte. Une clé inconnue à l'assemblage : le livre a changé entre-temps,
  l'export s'arrête (`bookFiguresChanged`) et l'interface recommence une fois. `useBookFigures.ts` garde le rendu
  pour l'aperçu, les réglages et les exports d'une même fenêtre, qui dit ce qui manque et dans quelle partie.
- **Dessins et citations** (#709) : un dessin (`drawing`) est une figure comme une autre. Un tracé abîmé devient une
  phrase, dans le livre comme dans la liseuse et les exports d'un document (`docBlocks`). Une citation de bloc ou un
  bloc synchronisé (`blockRef`) est remplacé par le bloc cité **avant** la recherche des figures et la conversion
  (`quotes.rs`), dans `books_figures` comme dans l'assemblage : ce que porte le bloc cité est donc rendu lui aussi. Une
  entrée de journal verrouillé n'est jamais lue, même journal ouvert. Sans bloc à montrer, il reste un `blockRef` avec
  `issue` (`page`, `block`, `locked`) : une figure que l'interface remplace par une phrase et compte. L'interface suit
  les mêmes règles pour la liseuse et l'export d'un document (`resolveBlockRefs`, `editor/blockRefs.ts`) ; les cas de
  `crates/inkoi-book/tests/fixtures/block_ref_cases.json` tiennent les deux ensemble.
- **Contenu dans les attributs** (#718, `cards.rs`) : une date mentionnée, une recette, une transcription, un fichier,
  un lien, un suivi, une carte Jira, GitHub ou Confluence n'ont pas de texte dans le document. Le cœur les lit dans
  leurs attributs, sans réseau. Les mots et les formats qu'il y ajoute (noms des mois, forme d'une date, séparateurs,
  « Total »…) viennent de l'interface dans la demande d'export (`texts`, préparés par `book/bookTexts.ts`), dans la
  langue du **livre** : aucun texte traduit en Rust. Pour une langue qu'Inkoi ne parle pas, `Intl` donne ses dates et
  l'application les autres mots. Un suivi écrit ses jours (« 1–3, 5 ») : trente colonnes ne tiennent pas sur une page.
  Un calcul passe par les figures : le cœur a l'expression, l'interface en donne le résultat. Une vue de base et un
  portfolio aussi, remplacés par une phrase et comptés. Le livre de recettes (D7.8) profite de la même lecture.
  `crates/inkoi-book/tests/fixtures/editor_blocks.json` donne le sort de **chaque** type de l'éditeur (écrit, figure ou
  absent avec sa raison) : un essai de l'interface le compare au schéma, un essai du cœur à ce qui est écrit. Un
  nouveau bloc sans sort fait donc tomber la suite. Texte de l'interface changé : `BOOK_FIXTURE=write` avec
  `bookTexts.test.ts`.
- **Code et tâches** (#729) : `Block::Code` porte le titre et la légende d'un bloc de code. Dans le gabarit, le titre
  ne reste pas seul en bas d'une page, et la légende est la dernière ligne du **même paragraphe** que le code : Typst
  garde ensemble les deux dernières lignes d'un paragraphe, même repliées. Seule une
  légende de plus d'une dizaine de lignes, qui se coupe entre les pages, peut commencer en haut de la suivante. Sur une
  page centrée ou alignée à droite, le code se place en entier et garde ses retraits. Ne pas découper le code pour cela (lignes
  vides perdues, débordement d'une très longue ligne). L'échéance d'une tâche, un attribut elle aussi, s'écrit après son texte, dans le livre
  (`cards::task_due`) comme dans tout ce qui passe par `docBlocks` (`withDue`) : exports d'un document, impression,
  liseuse, aperçus. Une cellule de tableau, lue telle quelle par `docTable`, passe par `withDues`. Les cas `tasks` de `editor_blocks.json` tiennent les deux règles ensemble.
- `compose` passe le modèle **en JSON** au gabarit fixe `book.typ` : le texte de l'auteur n'est jamais interprété
  comme du code Typst. Le `World` n'expose que le gabarit, `/book.json` et `/images/…` (aucun fichier, aucun paquet,
  aucun réseau). Polices : Literata, Fraunces et Inter intégrées (`fonts/`, OFL, `build.py`), puis celles du système
  (`typst-kit`, recensées une fois) pour les piles qui les demandent ; `assemble::families` traduit les piles
  `FONT_STACKS`. Typst est épinglé (`=0.15.1`).
- Commandes `books_preview` (premières pages en SVG), `books_export_pdf` (PDF en binaire brut, enregistré ensuite par
  `files_write`) et `books_cancel` (`src-tauri/src/books.rs`) ; avancement par `inkoi://book-progress`, annulation
  entre deux parties. Interface : `features/book/BookExportDialog.tsx` (réglages de `BookLayout` réduits, aperçu
  recomposé après chaque enregistrement, SVG affichés en `<img>`), ouverte par « Exporter… » sur un livre ; le moteur
  de démonstration dessine des pages simplifiées (`demoPreview.ts`) et réserve le PDF à l'application.

Export EPUB 3 (L1.6) : `inkoi_book::epub` écrit l'archive depuis le même modèle neutre (crate `zip`, `mimetype` en
premier et sans compression) : un XHTML par partie, `content.opf` (identifiant `urn:isbn:` ou celui du livre,
`dcterms:modified`, image de couverture), `nav.xhtml` (table des matières imbriquée selon la profondeur des parties,
repères), `toc.ncx`, feuille de style sobre sans police incorporée. Les notes deviennent des `aside
epub:type="footnote"` en fin de partie, avec lien retour, numérotées comme dans le PDF. Commande `books_export_epub`
(même assemblage, avancement et annulation que le PDF, sans composition Typst) ; bouton « Exporter en EPUB » de
`BookExportDialog`. Le moteur de démonstration réserve l'EPUB à l'application.

Index manuel (L1.7) : marque TipTap `indexTerm` (`features/editor/indexTerms.ts`, attributs `entry` et `sub`,
`null` : le texte marqué), posée par la fenêtre `IndexTermDialog` (barre de mise en forme d'une partie de livre,
raccourci `indexTerm`) et listée par le panneau `index` (`features/panels/IndexPanel.tsx`). Le cœur lit la marque
dans `convert.rs` : une ancre `Inline::IndexMark` avant chaque suite de textes marqués ensemble. `index::build`
numérote les ancres dans l'ordre de lecture (`idx-<n>`), regroupe les entrées (casse et espaces ignorés) et les trie
selon la langue du livre (lettres sans accents, lettres propres au serbe latin à leur rang, chiffres et signes en
tête) ; `Book::index` les porte. La partie au rôle `index` les rend : en PDF, `book.typ` retrouve la page de chaque
ancre (`locate`, numéros cliquables, une page citée une fois) ; en EPUB, des liens vers les ancres des parties.

Manuscrit Word (L1.11) : `inkoi-core::docx` lit le `.docx` (roxmltree) en blocs ProseMirror avec, pour chaque
paragraphe, ses indices de titre (style « Titre n » ou « Heading n », niveau hiérarchique du paragraphe ou du style,
gras, corps moyen) ; texte, marques, liens web, notes de bas de page et de fin, listes, tableaux et images incorporées
sont repris, le texte supprimé en suivi de modifications ne l'est pas. `inkoi-core::manuscript` sépare un titre collé à
sa signature (« Titre28-06-2024, Lieu, Auteur »), repère les titres (style, niveau, titre qui précède une signature
répétée, mise en forme) et propose un rôle à chacun : dans un recueil signé, chaque titre signé est un article, un titre
plus marqué qui l'annonce une partie ; sinon, le premier niveau qui revient fait les chapitres. `write_book` crée le
livre selon le plan validé, en une transaction (parties avec le rôle `part`, texte d'avant le premier titre dans une
page « Début » de rôle `introduction`). Commandes `manuscript_open` (boîte de dialogue, lecture hors du fil de
l'interface, manuscrit gardé en mémoire en attendant la validation), `manuscript_import`, `manuscript_discard`
(`src-tauri/src/manuscript.rs`) ; fenêtre `features/manuscript/ManuscriptImportDialog.tsx` (rôle par niveau ou par
titre, liste virtualisée, logique pure dans `model.ts`). Démo : recueil simulé (`demoManuscript.ts`).

Relecture d'un livre par l'IA (L1.12) : `features/book/review.ts` (pur, testé) choisit les parties à relire (texte
du livre, sans couverture, page de titre, table des matières ni index), estime les demandes (lots de 6 000 signes de
la relecture) et décrit la séance ; `store/bookReview.ts` la mène partie par partie : la partie s'ouvre et sa relecture
est demandée (`useReview.request`), lancée par son éditeur comme « Relire et corriger » (#103). La séance est gardée sur
l'appareil (`localStorage`, `inkoi.bookReview`) pour être reprise ; `BookReviewDialog` (choix et estimation) et
`BookReviewBar` (avancement, Partie suivante, Interrompre), montée dans `App.tsx`.

### Sommaire des pages (E1.2)

Bloc atomique `pageTree` (`features/editor/pageTree.tsx`) dont les seuls attributs sont `root` (`self`, `all` ou
l'identifiant d'une page) et `depth` (1 à 3, 0 pour tous) : les titres viennent de l'arbre du store, jamais recopiés
dans le document. Branche calculée en un parcours par `pageTreeOf` (`pageTreeModel.ts`, pur, testé), lignes en `memo`
redessinées seulement quand leur page change ; au-delà de 200 pages, les sections s'ouvrent repliées. Exports et
impression : `features/export/pageTrees.ts` déplie chaque bloc en liste à puces des titres au moment de l'export. Le
cœur n'a rien à apprendre (attributs génériques en Yjs, aucun texte à indexer).

### Espaces (E1.3, ADR 0017)

Plusieurs arborescences dans la même base : l'espace est un attribut de **chaque** page
(`pages.space_id`, migration n° 18, index `pages_space(space_id, parent_id)`), table `spaces (id, name, icon, color,
position, …)`. La migration crée « Personnel » (`personal`, nom vide : l'interface affiche le nom traduit) et lui
donne toutes les pages. Liens, rétroliens, recherche, tâches et synchronisation restent communs ; l'interface filtre.

- **Règle tenue par le cœur** (`crates/inkoi-core/src/spaces.rs`, ADR 0006) : une sous-page a l'espace de son parent.
  Toute écriture qui peut changer un parent (`update_page_fields`, `update_page`, entrée scellée du journal,
  `import_page` de la synchronisation et des imports, corbeille) appelle `settle_space`, qui ne parcourt la branche
  (une requête récursive) que si son espace change. Remonter une page à la racine lui garde son espace.
- **Commandes** : `spaces_list` (avec le nombre de pages), `spaces_create`, `spaces_update` (nom, icône, teinte : un
  nom de la palette, jamais une couleur), `spaces_reorder`, `spaces_delete` (refusé pour un espace qui a des pages,
  `spaceNotEmpty`, et pour le dernier, `lastSpace`), `pages_move_to_space` (la branche, à la racine de l'espace).
  `pages_create` prend un `spaceId` facultatif (racine) et rend la page avec son espace ; `pages_search` filtre par
  `spaceId` ; `trash_restore` reçoit l'espace courant pour une branche dont l'espace a disparu (la corbeille garde
  l'espace d'origine, colonne `trash.space_id`).
- **Archive** : `spaces.json` et `page_spaces.json` ; à l'import, les espaces manquants sont recréés (même
  identifiant) et chacun reçoit son dossier « Données importées » ; une archive plus ancienne va dans l'espace demandé.
- **Interface** (E1.4) : `store/spaces.ts` tient la liste, l'espace affiché et le filtre « espace » (stockage local,
  par appareil), et l'espace du journal (réglage `ui.journalSpace`). Avec un seul espace, rien ne change à l'écran
  (`useHasSpaces`). Le panneau Pages filtre l'arbre par `spaceId` (des branches entières, par la règle du cœur) ;
  `features/spaces/` : sélecteur (`SpaceSwitcher`), fenêtres choisir / créer / gérer (`SpaceDialogs`, raccourci
  `switchSpace`, palette, clic droit sous les pages), filtre et étiquette (`SpaceFilter`, `SpaceTag`). Une page racine
  naît dans l'espace affiché ; ouvrir une page d'un autre espace y fait passer l'arbre. Palette : l'espace affiché
  d'abord, puis « dans les autres espaces ». Bibliothèque, dossiers intelligents et tâches : `useInScope`. Imports
  Notion, Craft et OneNote : leur dossier rejoint l'espace affiché (`importIntoCurrentSpace`).
- **Synchronisation** (E1.5) : chaque appareil publie ses espaces et ses suppressions dans
  `devices/<appareil>/spaces.enc` ; fusion par espace, la modification la plus récente l'emporte, un espace qui a des
  pages n'est jamais supprimé (redaté, il revient partout). L'espace d'une page racine voyage avec sa version (champ
  `space`) ; l'interface relit les espaces quand un passage en a changé (`SyncReport.spacesChanged`). Détail :
  [SYNC-FORMAT.md](SYNC-FORMAT.md) § 4 et § 8.
- Moteur démo : seul l'espace des pages racines est gardé, celui d'une sous-page se lit en remontant à sa racine.

### Notes de bas de page (L1.1, ADR 0016 §2)

Nœud en ligne et atomique `footnote` (`features/editor/footnotes.ts`) ; son texte est l'attribut `content`, le contenu
en ligne d'un paragraphe (texte, marques, liens, mentions, sauts de ligne), lu par `footnoteModel.ts` (pur, testé). Le
numéro n'est jamais enregistré : un greffon garde la position des appels dans l'ordre du document et la donne aux vues
par une décoration ; il ne reparcourt le document que si une transaction touche une note (la frappe ordinaire ne fait
que décaler les positions). Petite fenêtre d'édition (un mini-éditeur TipTap d'un seul paragraphe) et liste sous le
document : `FootnoteViews.tsx`. Exports : `docBlocks` numérote les notes (`footnotesOf`) ; HTML et Markdown (`[^n]`) en
fin de document, Word en vraies notes (`FootnoteReferenceRun`), PDF en bas de page en plusieurs passes de pdfmake
(`docToPdfBlob` : la première dit sur quelle page tombe chaque appel, la suivante réserve la place en bas des pages ;
au-delà de 40 % de la page, les notes passent en fin de document). Cœur : attribut JSON d'un `XmlElement` en Yjs (cas
partagé `ydoc_cases.json`), texte cherché avec son bloc (`search.rs`, `searchText.ts`), mentions comptées dans les
liens (`links.rs`), import Markdown `[^1]` (`notion/markdown.rs`).

### États vides, micro-animations et sons (#83)

- **Illustrations** (`components/Illustration.tsx`) : un dessin au trait par type d'objet vide (page, dossier,
  tâches, corbeille, recherche, notifications, portfolio, sommaire, rétroliens, tableau), trait en `currentColor`,
  aplats et élément animé à l'accent du thème ; `EmptyState` y ajoute le texte et les actions.
- **Animations** : la page s'ouvre en fondu (existant), la couverture aussi ; une coche rebondit (`check-pop`) ; une page
  déposée dans l'arbre « se pose » (`settle`, sur sa seule ligne : pas d'animation de mise en page de tout l'arbre,
  trop coûteuse sur 5 000 pages). Tout est coupé par `data-motion` et « réduire les animations » (base.css).
- **Sons** (`lib/sounds.ts`, `store/sounds.ts`) : synthétisés par Web Audio (aucun fichier), réglage `ui.sounds`
  désactivé par défaut (Apparence › Animations). Case cochée (un seul écouteur `change` pour toute l'application),
  page ouverte, page déposée dans l'arbre.

### Renommage en Inkoi (#75, ADR 0015)

Précédent de Loginu (ex-Loggy) : tout ce que l'on voit ou tape prend le nouveau nom, ce qui est invisible et lié aux
données reste tel quel, et les anciens noms restent acceptés là où ils ont pu être enregistrés.

| Élément                                 | Après le renommage                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| Interface, aide, fenêtre, installateurs | « Inkoi » (`productName`, paquet `inkoi`, binaire `inkoi`)                                |
| Crates                                  | `inkoi-core`, `inkoi-connectors`, `inkoi-links`, `inkoi-sync`                             |
| Événements du moteur                    | `inkoi://…`                                                                               |
| User agent, archive exportée            | `Inkoi/<version>`, `inkoi-<date>.zip`, thèmes `*.inkoi-theme.json`                        |
| Clé publique des mises à jour           | `INKOI_UPDATE_PUBKEY` (l'ancienne `NOTYLUS_UPDATE_PUBKEY` reste lue)                      |
| Trousseau                               | service `Inkoi` ; un secret du service `Notylus` est repris à sa lecture (`RenamedStore`) |
| Dossier du coffre de synchronisation    | `Inkoi/` ; un coffre `Notylus/` existant est retrouvé et gardé                            |
| **Gardés** : identifiant Tauri          | `io.github.mrbiggleux.notylus` (dossier des données, WebView, réglages)                   |
| **Gardés** : base et sauvegardes        | `notylus.db`, `backups/notylus-<date>-….db`                                               |
| **Gardés** : formats                    | archive `notylus-archive`, en-tête du coffre `notylus-sync.json` et son texte de contrôle |
| **Gardés** : stockage du navigateur     | clés `notylus.*` du `localStorage`, base IndexedDB `notylus` de l'ancienne version web    |

Sous Windows, l'installateur d'Inkoi s'installe à côté de l'ancien « Notylus » (nom de produit différent) : les
données sont partagées (même identifiant). Pour désinstaller l'ancienne entrée, **laisser décochée** la case qui
supprime les données de l'application : ce sont aussi celles d'Inkoi.

### Kit du Bestiaire (`vendor/bestiaire`)

Code partagé de la suite, dans le dépôt `bestiaire` (`docs/KIT.md` là-bas), consommé en sous-module : dépendances
Cargo `path` (l'espace de travail exclut `vendor`), alias Vite / TypeScript `@bestiaire/*` vers
`vendor/bestiaire/packages/*/src/index.ts`. ESLint, Prettier et Vitest ignorent `vendor/` ; la CI lit le sous-module
sans jeton (le dépôt `bestiaire` est public). Un défaut se
corrige dans `bestiaire`, puis `git -C vendor/bestiaire checkout <commit>` et `git add vendor/bestiaire`.

| Module du kit           | Provenance                                                                                            | Remplace dans Inkoi                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `bestiaire-secrets`     | Notylus `crates/bestiaire-secrets` (d5ddf2a), lui-même repris de Gitsune (ae2c599)                    | `crates/bestiaire-secrets`                              |
| `bestiaire-net`         | Notylus `crates/notylus-net` (SSRF, d5ddf2a), Gitsune `providers/mod.rs` (client, erreurs codées)     | `crates/notylus-net`                                    |
| `bestiaire-connectors`  | Notylus `crates/notylus-connectors` (d5ddf2a), Gitsune branche `claude/jolly-turing-klsrc2` (2bfee43) | contrat, registre, `jira/`, `confluence/`, `webhook.rs` |
| `@bestiaire/connectors` | Notylus `src/lib/{jira,confluence}.ts` (d5ddf2a), Gitsune `src/lib/links.ts` (ae9906a)                | types et règles de `src/lib/{jira,confluence}.ts`       |
| `bestiaire-ai`          | Notylus `crates/bestiaire-ai` (a7a2fc0), Gitsune, Loginu et Makeneko (`ai.rs`, `copilot.rs`)          | `crates/bestiaire-ai`, `AiState` de `ai.rs`             |
| `@bestiaire/ai`         | Notylus `src/lib/ai/providers.ts` (a7a2fc0), Gitsune `src/lib/assist.ts`                              | `src/lib/ai/providers.ts`, types de `src/lib/ai`        |
