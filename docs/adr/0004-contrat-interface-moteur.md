# 0004. Contrat interface ↔ moteur unique et événements

- Statut : **accepté** (28 octobre 2026)

## Contexte

Le contrat actuel (`src/lib/storage/types.ts`) ne couvre que les pages, les réglages et les pièces
jointes. L'IA, les connecteurs, la synchronisation et les fichiers appellent `invoke` directement
depuis plusieurs modules. Les erreurs sont des chaînes en français, et il n'y a aucun événement
Rust → interface.

Gitsune centralise tout dans `src/lib/backend/index.ts` :

- une `interface Backend` avec une méthode par commande ;
- `tauri.ts` et `demo.ts` chargés par `await import` ;
- types en camelCase et énumérations en kebab-case ;
- erreurs structurées `{ code, subject?, detail? }` traduites par `describeError` ;
- événements `gitsune://…` avec un `opId`.

## Choix proposé

- **`src/lib/backend/index.ts`** : `interface Backend` est le seul point d'accès au moteur. Aucun
  `invoke` en dehors de `tauri.ts`, ce que vérifie une règle ESLint `no-restricted-imports` sur
  `@tauri-apps/api/core`.
- **`tauri.ts`** et **`demo.ts`** (ADR 0002) implémentent `Backend`. `scripts/check-bundle.mjs` est
  repris de Gitsune.
- **Types** générés depuis Rust (ADR 0003), en camelCase, énumérations en kebab-case.
- **Erreurs** : `enum ErrorCode` dans le cœur, avec les macros `err!` et `bail!`, sérialisées en
  `{ code, subject?, detail? }`. L'interface les traduit dans les trois langues. Plus aucun texte
  français côté Rust.
- **Commandes typées par domaine** : `pages_*`, `search`, `links_*`, `db_*`, `ai_*`, `github_*`,
  `sync_*`, `updates_*`, `journal_*`. La commande générique `get_setting` / `set_setting` est
  remplacée par des réglages typés, ou par une liste de clés autorisées (correctif S2).
- **Événements** (`notylus://…`) : `progress { opId, done, total, label }`, `ai { opId, text }`,
  `sync { phase, … }`, `pages-changed { ids }` (après une synchronisation ou une écriture venue
  d'ailleurs), `github { … }`. Les flux longs (IA) peuvent passer par `tauri::ipc::Channel` quand
  c'est plus simple. L'annulation se fait toujours par `opId`.
- **Commandes lourdes en `async`** avec `spawn_blocking`. Le stockage passe à un **pool de
  connexions SQLite** en WAL (une connexion d'écriture, plusieurs de lecture) au lieu du `Mutex`
  unique.
- **Capabilities Tauri** : une permission par groupe de commandes, comme Kagiryu (`build.rs`
  `COMMANDS`, `capabilities/default.json`).

## Conséquences

- Ajouter une commande touche quatre endroits : `commands.rs` et `generate_handler!`, `build.rs`,
  `capabilities`, puis `backend/index.ts`, `tauri.ts` et `demo.ts`. C'est noté dans `CLAUDE.md`.
- `src/lib/storage/` disparaît au profit de `backend`. La migration se fait par domaine, sans
  casser l'existant.
