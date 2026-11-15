# Audit du code de Notylus (v0.1, commit `77c91f0`)

> Phase 0, octobre 2026. État des lieux : forces, dette, écarts avec les fondations du Bestiaire
> et risques. Chemins relatifs à la racine du dépôt, sauf mention `gitsune/…` (dépôt de
> référence).

## 1. Vue d'ensemble

| Zone                        | Volume                                               | Tests                                                            |
| --------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------- |
| Interface `src/`            | 25 300 lignes (90 `.ts`, 62 `.tsx`, 14 `.css`)       | 19 fichiers, environ 177 tests (Vitest), aucun test de composant |
| `crates/notylus-core`       | 833 lignes (dont `store.rs` 534)                     | 15                                                               |
| `crates/notylus-ai`         | 337 lignes                                           | 5                                                                |
| `crates/notylus-connectors` | 1 372 lignes, plus un exemple Jira                   | 18                                                               |
| `crates/notylus-links`      | 501 lignes, plus un exemple                          | 12                                                               |
| `crates/notylus-sync`       | 1 310 lignes, plus 379 lignes de tests d'intégration | 15                                                               |
| `src-tauri`                 | 770 lignes, 24 commandes                             | 4                                                                |

Répartition de l'interface par fonctionnalité :

| Fonctionnalité | Lignes |
| -------------- | ------ |
| editor         | 4 352  |
| database       | 3 603  |
| export         | 2 554  |
| `lib/formula`  | 2 069  |
| templates      | 1 347  |
| spreadsheet    | 1 298  |
| ink            | 1 098  |
| sync           | 824    |
| theme          | 658    |

## 2. Forces

- **Un code lisible et sain** : aucun `any`, aucun `ts-ignore`, aucun TODO. Le `tsconfig` est en
  `strict` avec `noUnused*`. Les commentaires en français sont utiles et aucun composant ne
  dépasse 470 lignes.
- **Des fonctions pures et testées là où c'est dur** : moteur de formules (`src/lib/formula/`, 50
  tests), opérations des bases (`src/features/database/ops.ts`), exports (42 tests), papiers et
  tracés d'encre, agenda.
- **Une synchronisation chiffrée sérieuse** (`crates/notylus-sync`) : Argon2id,
  XChaCha20-Poly1305, noms opaques, un dossier par appareil, écritures atomiques, vecteurs de
  versions, résolution déterministe et 9 tests d'intégration. La clé du coffre est déjà gardée
  dans le trousseau (`src-tauri/src/sync.rs`, environ l.386).
- **Des connecteurs pensés pour l'IA** : un manifeste dont les actions sont décrites en JSON
  Schema (`crates/notylus-connectors/src/lib.rs`), désactivés par défaut. Le connecteur Jira masque
  ses jetons avant de les envoyer à l'interface.
- **Un découpage du bundle** par environ 24 `import()` dynamiques (éditeurs, pdfmake, SDK d'IA).
- **Une stack déjà alignée sur la suite** : Tauri 2, React 19, Zustand 5, Motion, Lucide, Vite 8.

## 3. Risques de sécurité (à corriger en premier)

| #   | Problème                                                                                                                                                                                                                         | Où                                                            | Gravité                        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------ |
| S1  | **`write_file` écrit à n'importe quel chemin** donné par l'interface (en-tête `x-path`), sans dialogue ni contrôle. Une XSS dans un aperçu de lien ou un CSS libre devient une écriture arbitraire sur le disque.                | `src-tauri/src/commands.rs:144`                               | **Haute**                      |
| S2  | **`get_setting(key)` / `set_setting` sont génériques** : l'interface peut lire `ai.provider` (clé d'IA en clair) et `connectors.config.jira` (jetons, ce qui contourne le masquage), et écrire `connectors.enabled` ou `sync.*`. | `src-tauri/src/commands.rs`, `src/features/ai/AiSettings.tsx` | **Haute**                      |
| S3  | **Clé d'IA et jetons Jira en clair** dans `notylus.db` (table `settings`), et dans IndexedDB pour le web.                                                                                                                        | `commands.rs` l.20 et l.32 ; issue n°6                        | Haute                          |
| S4  | **SSRF** : `link_preview` et le Webhook acceptent toute adresse http(s), y compris `localhost` et les IP privées.                                                                                                                | `crates/notylus-links/src/lib.rs:53`, `webhook.rs`            | Moyenne                        |
| S5  | **Aucune permission (capabilities) sur les commandes de l'application** : les 24 commandes sont appelables par toute page de la webview.                                                                                         | `src-tauri/capabilities/default.json`                         | Moyenne                        |
| S6  | **Clé d'IA dans le navigateur** (`dangerouslyAllowBrowser`).                                                                                                                                                                     | `src/lib/ai/web.ts:14`                                        | Moyenne, réglée par l'ADR 0002 |

S1 et S2 tiennent en une petite PR (`fix:`) à livrer **avant** la phase 1 :

- `write_file` n'écrit qu'à un chemin choisi dans le dialogue natif, mémorisé côté Rust par un
  jeton à usage unique ;
- les clés `settings` lisibles et modifiables passent par une liste autorisée.

## 4. Dette technique et risques de robustesse

### Données et cœur

1. **Le contenu des pages est un JSON opaque** (`pages.content TEXT`). Le cœur Rust ne connaît
   pas les documents, les bases ni les liens. Les types typés de `crates/notylus-core/src/ink.rs`
   ne sont pas utilisés par le `Store`.
2. **Relations recalculées en parcourant tout** :
   - les rétroliens rechargent le contenu de **tous** les documents à chaque modification
     (`src/features/editor/pageLinks.tsx:198-245`) ;
   - l'agenda charge toutes les bases au démarrage puis les interroge toutes les 30 s
     (`src/store/agenda.ts`).

   Cela ne tiendra pas 5 000 pages.

3. **Aucune recherche plein texte** : la palette ne cherche que dans les titres (issue n°5).
4. **Migrations non transactionnelles** (`store.rs` l.71-74). Une coupure en cours de migration
   laisse une base à moitié migrée, et il n'y a **pas de sauvegarde avant migration**.
   _Corrigé par #79 : migrations en transaction, sauvegarde `VACUUM INTO` avant migration._
5. **Contenu corrompu remplacé silencieusement par `null`** (`store.rs` l.111-113,
   `unwrap_or_default`). La sauvegarde suivante écrase l'original : risque de perte de données.
   _Corrigé par #80 : contenu mis en quarantaine (`pages_quarantine`), jamais remplacé._
6. **Une seule connexion SQLite derrière un `Mutex`**, et des commandes synchrones exécutées sur le
   fil principal de Tauri.
7. **Règles métier écrites trois fois** : l'interdiction des cycles, le calcul de position et la
   suppression en cascade existent dans le Rust, dans `src/lib/storage/indexeddb.ts` et dans
   `src/store/workspace.ts`.
8. **Suppression définitive, sans corbeille**, confirmée par un `confirm()` natif.
9. **Format de synchronisation couplé au JSON de `Page`** :
   - aucune version de schéma par enregistrement ;
   - un client ancien efface les champs qu'il ne connaît pas ;
   - un `kind` inconnu rend la page illisible pour lui ;
   - le hachage du JSON crée de faux conflits dès que la sérialisation évolue.

   Voir l'ADR 0005.

10. **Types TypeScript recopiés à la main** depuis Rust (`src/lib/types.ts`) : ils peuvent
    diverger.

### IA et connecteurs

11. **IA bloquante** : ni flux, ni annulation, ni délai d'expiration (`reqwest::Client::new()`). Les
    erreurs du fournisseur remontent brutes (issue n°7).
12. Les **permissions des connecteurs sont déclaratives** et ne sont jamais appliquées. Le cas
    `c.id === "jira"` est codé en dur dans l'interface.

### Interface

13. **Aucune couche i18n** : 700 à 900 chaînes visibles écrites en dur, et des messages d'erreur
    Rust en français.
14. **Environ 270 couleurs en dur** hors `tokens.ts`. Le pire se trouve dans `base.css` (`--hue-*`,
    `--kind-*`), `paper.ts`, `sheet.css`, `covers.ts` et `color-picker.css`. Le surligneur de
    l'encre est figé à `#f2c94c`.
15. **14 `<select>` natifs** dans 7 fichiers, et **6 `confirm()`** natifs.
16. **Accessibilité** :
    - `Modal` n'a ni focus initial ni piège à focus ;
    - l'arbre des pages n'a ni rôle `tree` ni navigation au clavier ;
    - le glisser-déposer HTML5 de l'arbre ne marche pas au doigt et ne réordonne pas les pages
      d'un même niveau ;
    - il n'y a pas de contraste élevé ;
    - 123 tailles de police sont fixées en px, sans réglage de la taille du texte de
      l'interface.
17. **Raccourcis globaux dispersés**. Par exemple, ⌘⇧Z annule au lieu de rétablir.
18. **Deux chemins Markdown** : `@tiptap/markdown` pour le collage, et un sérialiseur maison
    (`src/features/export/markdown.ts`) pour l'export.
19. **CSS monolithique** : `src/styles/shell.css` fait 1 179 lignes.
20. **Carnets limités à une page de 1000 × 1414**, sans zoom manuel, lasso ni formes.
21. **Rappels inactifs** quand l'application est fermée (issue n°19).

### Outillage et CI

22. **Ni ESLint ni Prettier** côté TS, et donc pas de règle `exhaustive-deps` alors que le code
    compte 35 `useEffect`.
23. **pnpm et npm à la fois** : `packageManager: pnpm`, la CI tourne en pnpm, et un
    `package-lock.json` traîne sur le poste de l'auteur. La suite, elle, utilise npm.
24. **Le workflow de release ne suit pas les règles de la suite** :
    - il construit macOS **Intel** (interdit par la suite), un APK Android non signé et une
      archive web, le tout sur Actions (macOS ×10) ;
    - il ne passe ni par release-please, ni par la publication locale, ni par la signature des
      mises à jour.
25. **La CI tourne sur les PR en brouillon** et lance tous les jobs, quel que soit le fichier
    modifié. Il n'y a pas de vérification du titre de PR.

## 5. Écarts avec les fondations du Bestiaire (référence : Gitsune)

| Fondation                                 | Gitsune (référence)                                                                                                                                                                                            | Notylus aujourd'hui                                                                                                                       | Écart                                                                                                                 |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **i18n** FR typé / EN / SR latin          | `gitsune/src/i18n/`. Une clé manquante ne compile pas (`Paths<typeof fr>`). Pluriels serbes. `describeError` traduit les erreurs `{code, subject, detail}` du moteur.                                          | Absente                                                                                                                                   | **Total**                                                                                                             |
| **Thèmes**                                | `data-kind` et `data-palette` sur `<html>`. Palettes dans `themes.css`. Tests WCAG sur le CSS (`themes.test.ts`). Contraste élevé et `forced-colors` suivis par `useTheme.ts`.                                 | `tokens.ts` : variables `--color-*` sur `:root`, `data-theme`, 6 thèmes, éditeur riche. Pas de contraste élevé, pas de test de contraste. | **Fort** (ADR 0010)                                                                                                   |
| **Accessibilité**                         | `systemContrast`, `data-motion`, densité, focus visibles. Pas de taille de texte globale non plus.                                                                                                             | Réduction des animations seulement.                                                                                                       | Fort, et Notylus doit aller plus loin que Gitsune (taille du texte)                                                   |
| **Mises à jour**                          | `gitsune/src-tauri/src/updater.rs` : manifeste du site, SHA-256, minisign, installation. `store/updates.ts`, `UpdateBadge`.                                                                                    | Absentes                                                                                                                                  | **Total**. Seul Gitsune en a un dans la suite.                                                                        |
| **Secrets**                               | `secrets.rs` (`SecretStore`, `KeyringStore` avec cache, `MemoryStore` pour les tests). L'interface ne voit que des booléens.                                                                                   | Trousseau pour la clé de synchronisation seulement.                                                                                       | Fort (S2, S3)                                                                                                         |
| **IA**                                    | `gitsune/src-tauri/src/ai.rs` : Anthropic, OpenAI (Responses), Gemini, Copilot CLI, local, compatible. Flux SSE, `AiJobs` pour l'annulation, `check_key`. `AiWritePanel`. Désactivée par défaut.               | Claude et compatible OpenAI, bloquants.                                                                                                   | Fort                                                                                                                  |
| **MCP**                                   | Serveur stdio en lecture seule (`gitsune-core/src/mcp.rs`), `lib/mcp.ts`, `store/mcp.ts`.                                                                                                                      | Prévu (issue n°13).                                                                                                                       | Total. Notylus aura besoin d'un **client** MCP (issue n°13) **et** d'un serveur.                                      |
| **Comptes GitHub**                        | `accounts.rs` (PAT pré-rempli, pas d'OAuth device flow), `providers/github.rs` (REST + GraphQL, scopes), `github_issues.rs` (issues, **Projects v2 complet**, alias GraphQL).                                  | Absents (Jira seulement).                                                                                                                 | Total, mais le code est réutilisable                                                                                  |
| **Aide F1, raccourcis, notes de version** | `gitsune/src/help/` (3 langues, testée), `lib/shortcuts.ts`, `store/onboarding.ts`, `lib/releaseNotes.ts` (CHANGELOG de release-please).                                                                       | Absents                                                                                                                                   | Total                                                                                                                 |
| **Composants**                            | `Select` / `Combobox` (ESLint interdit `<select>`), `Menu`, `Splitter`, `TabStrip`, palette à score flou, `NotificationCenter`, `Modal` dans `ui.tsx`.                                                         | Composants maison, `<select>` natifs.                                                                                                     | Fort                                                                                                                  |
| **Panneaux ancrables**                    | Gitsune n'en a pas. **Makeneko** les a créés (`makeneko/src/lib/docking.ts` testé, `store/layout.ts`, `components/workspace/Dock.tsx`). **Loginu** les a repris (« corriger ensemble »).                       | Barre d'activité et panneaux fixes.                                                                                                       | À reprendre de Makeneko (ADR 0013)                                                                                    |
| **Contrat interface ↔ moteur**            | `lib/backend/index.ts` (interface `Backend`), `tauri.ts`, `demo.ts` chargés par `await import`. `check-bundle.mjs`. Événements `gitsune://…`.                                                                  | `lib/storage` (pages seulement). Appels `invoke` dispersés pour l'IA, les connecteurs et la sync.                                         | Fort (ADR 0004)                                                                                                       |
| **Outillage**                             | npm, ESLint, Prettier, release-please, `scripts/publication.mjs` (commun aux 6 applications), CI filtrée par chemins, `ci-macos.yml` à la demande, `pr-title.yml`, `rust-toolchain.toml`.                      | pnpm, release par tag sur Actions, CI complète à chaque fois.                                                                             | Fort (ADR 0011)                                                                                                       |
| **Site du Bestiaire**                     | Entrée dans `bestiaire/scripts/depots.json` et `src/data/applications.ts` (`AppId`, 6 icônes de points forts, captures 1440 × 900), textes dans 3 langues, icône `public/apps/<id>.svg`, dégradé `[data-app]`. | Absent                                                                                                                                    | Total. Attention : « six applications » est écrit en dur dans plusieurs fichiers du site et dans le logo (6 pétales). |
| **Backlog GitHub**                        | Kagiryu : `scripts/github/backlog.mjs` et `bootstrap.mjs` (idempotent, `--dry-run`, `--update`). Loginu : `docs/GITHUB.md`.                                                                                    | `scripts/setup-github-project.sh`, jamais lancé.                                                                                          | Moyen (ADR 0014)                                                                                                      |

### Incohérences relevées dans la suite (pour information)

- `gitsune/src-tauri/src/updater.rs` lit le manifeste à `https://bestiaire-apps.runasp.net`, alors
  que le README du site annonce `https://mrbiggleux.github.io/bestiaire/`. Il faut fixer l'adresse
  de référence avant de copier l'updater.
- Le manifeste du site n'expose pas les `.sig` : `bestiaire/scripts/lib/fichiers.mjs` les ignore.
  Or l'updater de Gitsune exige la signature dès qu'une clé publique est compilée. À vérifier
  avec le site avant d'activer la signature dans Notylus.
- Kodama n'a qu'une licence dans son dépôt, et Kagiryu est en phase de conception
  (`kagiryu-platform` est vide). Aucune des deux n'est donc une source de code aujourd'hui.

## 6. État du suivi GitHub (vérifié le 28 octobre 2026, avant la création du backlog)

> Depuis : labels, jalons, épiques et sous-issues ont été créés (voir ROADMAP.md et #1).

- **Issues** : la roadmap n°1 et **20 sous-issues ouvertes** (n°2 à n°21), avec le seul label
  `enhancement`. Les PR n°22 à n°25 sont fusionnées.
- **Labels** : uniquement ceux de GitHub par défaut, plus `roadmap` et `accessibility`. Les labels
  `area:` / `phase:` / `type:` de `scripts/setup-github-project.sh` **n'ont jamais été créés** :
  le script n'a jamais été lancé.
- **Jalons** : aucun.
- **GitHub Projects** : impossible de vérifier depuis cette session. GraphQL et les points
  d'accès `users/…` sont bloqués dans l'environnement cloud. À vérifier en local avec
  `gh project list --owner MrBiggleux`. Conséquence : **le tableau Projects (v2, GraphQL
  uniquement) devra être créé depuis votre poste**. Labels, jalons, issues et sous-issues
  peuvent être créés depuis une session (REST).
- **Correspondance avec le nouveau backlog** : voir [ROADMAP.md](ROADMAP.md) §5. Aucune issue
  n'est fermée sans votre accord.

## 7. Modifications non commitées sur le poste de l'auteur

Cette session tourne sur un clone neuf de `main` : `git status` y est propre. Les modifications
signalées sur `D:\MyFastRepo\notylus` (README, `ci.yml`, `project.yml`, `release.yml`, `.idea/`,
`package-lock.json`) **ne sont pas visibles d'ici**. Recommandation, à appliquer sur votre poste :

```bash
git stash push -u -m "wip-avant-phase-1" -- README.md .github/workflows
```

```bash
echo ".idea/" >> .gitignore
```

```bash
rm package-lock.json
```

- **README et workflows** : à garder de côté. Ils seront réécrits par la PR d'outillage
  (phase 1). On reprendra ce qui vaut la peine depuis le stash.
- **`.idea/`** : à ignorer.
- **`package-lock.json`** : à supprimer pour l'instant. Il sera régénéré proprement lors du passage
  à npm (ADR 0011).

## 8. Branche intégrée après l'audit

La branche `claude/notion-craft-goodotes-clone-m46pbe` (4 commits partis de `77c91f0`) n'avait pas
été fusionnée. Elle a été intégrée après la phase 0. Ce qu'elle change pour l'audit :

- **Ajouts** :
  - commandes `/` de priorité 2 : mentions `@` et dates en langage naturel (`src/lib/naturalDate.ts`),
    table des matières, KaTeX, Mermaid (`securityLevel: "strict"`), intégrations (liste d'hôtes
    autorisés dans `frame-src`), emojis, vue de base en ligne, **bloc dessin**
    (`src/features/editor/drawing.tsx`, sur le moteur d'encre) ;
  - coloration syntaxique (lowlight, 30 langages) ;
  - **8 thèmes d'éditeurs de code** (Darcula, One Dark, Nord, Solarized, GitHub, IntelliJ). Ils
    ne seront pas gardés comme thèmes de l'application, car ils font trop « outil de
    développement ». Leurs palettes ne serviront plus qu'à colorer les blocs de code
    (ADR 0010, issue #65).
- **Glisser-déposer** :
  - `dragDropEnabled: false` (`tauri.conf.json`) : le glisser-déposer HTML5 refonctionne sous macOS ;
  - la poignée de bloc fonctionne aux événements de pointeur (`blockDrag.ts`) ;
  - l'arbre des pages reste en glisser-déposer HTML5 (#4).
- **CI** :
  - brouillons ignorés, délais maximaux par job, plus de build sur un push vers `main` ;
  - plus de macOS Intel dans la release ;
  - restent à faire : filtres par chemins, macOS à la demande, titre de PR (#55), publication
    locale (#57).
- **Dette ajoutée** :
  - 2 `<select>` natifs de plus (`codeBlock.tsx`, `mentions.tsx`), soit 16 au total ;
  - environ 18 couleurs en dur (palette du bloc dessin, `rich.css`).

  Elles sont ajoutées au périmètre de #69 et #66.

- **Poids** : le morceau `DocumentEditor` pèse environ 725 Ko (lowlight, KaTeX). Mermaid charge
  `elk` (1,4 Mo) à la demande. À mesurer avec l'exemple de perf (#93).
