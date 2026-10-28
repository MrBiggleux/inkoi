# 0005. Synchronisation : fusion bloc par bloc avec Yjs (`yrs`)

- Statut : **accepté** (28 octobre 2026)
- Décision soumise : n° 3 (synchronisation)

## Contexte

`notylus-sync` fusionne **page par page**. Deux modifications concurrentes d'une même page
donnent une gagnante (la plus récente) et une copie « (version en conflit) ».

C'est sûr, mais pénible dès que l'on écrit sur deux appareils, par exemple un document au bureau
et une annotation sur iPad (ADR 0009). Le chiffrement, l'écriture par appareil et les vecteurs de
versions sont solides et réutilisables.

## Options

|                                                     | Rester à la page | **Yjs / `yrs`**                                                                                    | Loro                                                                  |
| --------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Granularité                                         | Page             | Caractère, bloc, élément de liste ou de map                                                        | Idem, plus l'historique et les déplacements d'arbres natifs           |
| Éditeur                                             | —                | **`y-prosemirror` officiel**, extension TipTap `Collaboration` (MIT), annuler et rétablir partagés | `loro-prosemirror` (communautaire), pas d'extension TipTap officielle |
| Rust                                                | —                | `yrs` (MIT), format binaire compatible avec `yjs`                                                  | Cœur écrit en Rust (MIT), le même code en WASM pour le JS             |
| Maturité                                            | —                | Très large adoption, format stable depuis des années                                               | Format stable depuis la 1.0 (octobre 2024), écosystème plus jeune     |
| Poids côté interface (ordre de grandeur, à mesurer) | 0                | `yjs` : quelques dizaines de Ko gzip                                                               | module WASM de l'ordre du Mo                                          |
| Carnets, diagrammes, bases                          | —                | `Y.Map` / `Y.Array`                                                                                | Idem, plus `MovableList` et `Tree`                                    |
| Coût                                                | 0                | Élevé (refonte du format du coffre)                                                                | Élevé, plus l'intégration de l'éditeur                                |

## Choix proposé : Yjs (`yjs` côté interface, `yrs` côté cœur), par étapes

1. **Documents d'abord** (phase 3) : l'état de chaque document est un `Y.Doc` (`y-prosemirror`).
   Le cœur garde le **dernier JSON ProseMirror dérivé** pour l'index, les relations et les exports.
   Les exports ne changent donc pas.
2. **Format du coffre v2** : par appareil, un **journal de mises à jour Yjs** chiffrées
   (`devices/<id>/docs/<HMAC>/<seq>.enc`) plus des **instantanés** périodiques qui compactent le
   journal. Le chiffrement (XChaCha20-Poly1305, clé dérivée par Argon2id) et le principe
   « un appareil n'écrit que chez lui » sont conservés. Les vecteurs de versions restent pour les
   pages non CRDT.
3. **Puis** carnets (un tracé = un élément de `Y.Array`, ajout et suppression sans conflit),
   diagrammes et lignes de bases (`Y.Map` par ligne), au fil des phases 4 à 7.
4. **Migration** : le premier passage v2 transforme chaque page en mise à jour initiale. Les
   appareils v1 voient un coffre « format 2 » et demandent la mise à jour, sans écraser.

## Conséquences

- Fin des copies en conflit pour les documents. Le dernier écrivain ne gagne plus que pour les
  métadonnées simples (titre, place), selon une règle explicite.
- Les journaux de mises à jour grossissent : on compacte à partir de N mises à jour ou de X Ko.
  Le test de performance porte sur un document de 2 000 blocs et 10 000 mises à jour.
- Le chiffrement porte sur des mises à jour binaires et non plus sur des pages JSON :
  `docs/SYNC-FORMAT.md` sera tenu à jour comme le fait Kagiryu pour son format de coffre.
- Réexaminer Loro si `loro-prosemirror` obtient une intégration TipTap officielle **avant** le
  début de la phase 3. Le coût de bascule est alors limité, parce que le format du coffre v2
  stocke des « mises à jour opaques ».
