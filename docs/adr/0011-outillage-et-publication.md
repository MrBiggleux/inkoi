# 0011. Outillage et publication alignés sur la suite

- Statut : **accepté** (28 octobre 2026)

## Contexte

**Notylus** :

- utilise pnpm, alors que la CI de la suite et l'auteur sur Windows utilisent npm (un
  `package-lock.json` traîne à côté de `pnpm-lock.yaml`) ;
- n'a ni ESLint ni Prettier ;
- publie à chaque tag sur Actions : macOS Intel et Apple Silicon, Linux x64 et ARM64, Windows,
  APK et web ;
- lance toute la CI à chaque PR, brouillons compris.

**La suite (Gitsune)** :

- npm, ESLint (avec l'interdiction de `<select>`), Prettier (`singleQuote`, `printWidth` 100) ;
- `rust-toolchain.toml` ;
- release-please (CHANGELOG en français, sections avec emoji) et `pr-title.yml` ;
- `ci.yml` filtré par chemins (`dorny/paths-filter`), brouillons ignorés, actions épinglées par
  SHA, `ci-macos.yml` à la demande (étiquette `ci:macos`) ;
- publication **locale** commune aux applications (`npm run publication`, `scripts/publication.mjs`)
  qui prévient le site du Bestiaire ;
- installateurs Windows, Linux et macOS Apple Silicon seulement ;
- mises à jour signées (minisign, `TAURI_SIGNING_PRIVATE_KEY`).

## Choix proposé

1. **npm** : suppression de `pnpm-lock.yaml` et de `packageManager`. Les scripts suivent ceux de
   Gitsune (`dev`, `build` avec `check-bundle`, `app`, `lint`, `format`, `format:check`,
   `typecheck`, `test`, `publication`).
2. **ESLint et Prettier** : configuration de Gitsune, plus `react-hooks/exhaustive-deps`, plus les
   règles Notylus (pas d'`invoke` hors `backend/tauri.ts`, rien dans `src/bestiaire/` qui importe
   l'application). La PR qui reformate tout est **isolée**, sans changement de logique, et
   ajoutée à `.git-blame-ignore-revs`.
3. **Commits et PR** : release-please (`release-please-config.json` repris, `extra-files` pour
   `Cargo.toml` et `Cargo.lock`) et `pr-title.yml`.
4. **CI** : `ci.yml` repris de Gitsune. Il ne lance que les jobs concernés et ignore les
   brouillons. Le macOS se lance à la demande. **Aucune release automatique sur Actions** :
   - `release.yml` se réduit à release-please et au job `verifier` ;
   - les installateurs sont produits par `npm run publication` sur le poste de l'auteur ;
   - plus de macOS Intel, d'APK ni d'archive web (ADR 0002 et 0009).
5. **Signature des mises à jour** : clé minisign `tauri signer generate`, publique compilée
   (`NOTYLUS_UPDATE_PUBKEY`), privée hors du dépôt. Source des mises à jour : révisée par l'ADR
   [0024](0024-mises-a-jour-depuis-github.md) (releases GitHub, plus le site).
6. **Script de publication commun** : copie de `scripts/publication.mjs` avec le champ
   `publication` de `package.json` (`application: "notylus"`). La liste des applications citée
   dans le commentaire du script est à mettre à jour dans **toutes** les copies (issue
   `cross-repo`).
7. **Site du Bestiaire** : entrée dans `bestiaire/scripts/depots.json`,
   `src/data/applications.ts` (`AppId`), textes `src/i18n/applications/{fr,en,sr}.ts`, icône,
   captures 1440 × 900, dégradé `[data-app='notylus']`. Les mentions « six applications » sont
   écrites en dur (locales, `index.html`, README, CLAUDE.md, logo à 6 pétales) : à généraliser
   dans le dépôt `bestiaire` (issue `cross-repo`).

## Conséquences

- Les minutes Actions servent seulement aux vérifications. Toutes les vérifications tournent en
  local avant de pousser (`CLAUDE.md`).
- La version passe par release-please : fin de `scripts/set-version.mjs` et des tags manuels.
- La PR d'outillage est la **première** de la phase 1, car toutes les suivantes en dépendent.
