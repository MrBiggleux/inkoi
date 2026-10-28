# 0002. Version navigateur

- Statut : **accepté** (28 octobre 2026)
- Décision soumise : n° 2 (version navigateur)

## Contexte

Notylus tourne aujourd'hui en navigateur avec un stockage IndexedDB complet
(`src/lib/storage/indexeddb.ts`). La release publie une archive web, et l'issue n° 9 prévoit une
PWA. Cette double implémentation a un coût :

- règles métier écrites trois fois (cycles, positions, cascade) ;
- clé d'IA exposée au navigateur (`dangerouslyAllowBrowser`) ;
- ni synchronisation, ni connecteurs, ni trousseau côté web.

La refonte du cœur (ADR 0003 à 0006) **multiplie** ce coût : recherche FTS5, relations, CRDT,
GitHub, verrouillage du journal…

Gitsune a choisi un **mode démo** : `npm run dev` lance l'interface avec un moteur simulé
(`demo.ts`, en mémoire). Ce mode sert au développement et aux captures, sans prétendre être un
produit.

## Options

|                                        | Complète (IndexedDB)                                                                                                                         | **Mode démo** (comme Gitsune)                                         | Abandon                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------- |
| Coût de maintenance                    | Très élevé : chaque fonction du cœur est écrite deux fois (SQLite + FTS5 → IndexedDB + MiniSearch, `yrs` → `yjs` côté web, trousseau → rien) | Faible : `demo.ts` répond avec des données plausibles, en mémoire     | Nul                       |
| Développement de l'interface sans Rust | Oui                                                                                                                                          | **Oui** (`npm run dev`, rechargement instantané, captures Playwright) | Non : il faut `tauri dev` |
| Sécurité                               | Clé d'IA dans le navigateur                                                                                                                  | Aucune clé (IA simulée)                                               | —                         |
| Utilisateurs v0.1 web                  | Conservés                                                                                                                                    | Exporter puis importer dans l'application (outil fourni)              | Idem                      |
| Produit                                | Une application web hors ligne                                                                                                               | Une démo publiable sur le site du Bestiaire                           | —                         |

## Choix proposé : mode démo

- `src/lib/backend/demo.ts` implémente l'interface `Backend` (ADR 0004) en mémoire, à partir des
  données d'exemple (modèles, carnets, une base, un projet, un journal fictif).
- L'implémentation IndexedDB est **supprimée** après une étape de transition. La dernière version
  qui la contient propose « Exporter toutes mes données » (archive JSON + pièces jointes), et
  l'application de bureau sait l'importer.
- L'issue n° 9 (PWA) est fermée comme « non retenue », avec un lien vers cet ADR.
- La version web disparaît de la release. La démo peut, si on le souhaite, être publiée sur le
  site du Bestiaire.

## Conséquences

- Le cœur Rust devient la **seule** source de vérité. Plus de règle métier dupliquée.
- `npm run build` vérifie que `tauri.ts` et `demo.ts` restent des morceaux séparés
  (`scripts/check-bundle.mjs`, repris de Gitsune).
- Sans application installée, il n'y a plus de Notylus utilisable. Les cibles mobiles (Android,
  iPad) passent par Tauri, ce qui est déjà le plan (ADR 0009).
- **Coût estimé** :
  - démo : environ 3 jours (le moteur démo grandit avec chaque fonction, environ 10 % de chaque
    issue d'interface) ;
  - transition et export : environ 2 jours.

  À comparer avec la version complète : environ 30 à 40 % de travail en plus sur toutes les
  phases 3 à 7.
