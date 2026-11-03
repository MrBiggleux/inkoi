# 0001. Partage des fondations du Bestiaire

- Statut : **accepté** (28 octobre 2026)
- Décision soumise : n° 1 (partage des fondations)

## Contexte

Les applications du Bestiaire partagent aujourd'hui leur code **par copie**. Le code le signale
avec des commentaires comme « repris de Kodama : corriger ensemble » (`gitsune/src-tauri/src/ai.rs`
l.11), « reprise de Makeneko et Loginu » (aide) ou « script commun aux six applications : le
corriger dans toutes » (`scripts/publication.mjs`).

Les fondations que Notylus doit adopter sont presque entièrement génériques. Seul le nom de
l'application change :

- i18n ;
- thèmes et tests WCAG ;
- `secrets.rs` ;
- `updater.rs` ;
- transport IA ;
- patron `backend` avec `check-bundle` ;
- aide et notes de version ;
- `Select`, `Menu` et `Splitter` ;
- docking ;
- `publication.mjs`.

Ce qui change se limite à :

- `SERVICE`, `APP` ;
- le préfixe `gitsune.*` ;
- les événements `gitsune://` ;
- `GITSUNE_UPDATE_PUBKEY`.

Les dépôts sont **privés** et les minutes Actions comptées.

## Options

|                                    | (a) Copie, comme aujourd'hui           | (b) Modules autonomes dans Notylus, prêts à extraire                         | (c) Dépôt commun (crates + paquet npm en dépendance git)                                                     |
| ---------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Mise en place                      | Nulle                                  | Faible : découper au moment de la copie                                      | Forte : nouveau dépôt, CI, versions, documentation                                                           |
| Correction d'un bogue commun       | À reporter à la main dans 6 à 8 dépôts | Idem, mais dans un dossier bien délimité, donc facile à comparer (`diff -r`) | Une PR, puis une montée de version dans chaque application                                                   |
| CI privée                          | Rien à changer                         | Rien à changer                                                               | Dépendances git privées : jeton ou clé de déploiement dans **chaque** dépôt, cache Cargo ou npm plus fragile |
| Évolution propre à une application | Libre                                  | Libre, à l'aide de paramètres (`AppIdentity`)                                | Il faut l'anticiper dans l'API commune ou forker                                                             |
| Risque                             | Dérive silencieuse entre les copies    | Dérive visible, mais toujours manuelle                                       | Couplage : une montée de version peut casser plusieurs applications                                          |
| Coût estimé pour Notylus           | ~0                                     | +1 à 2 jours sur la phase 1                                                  | +1 à 2 semaines, et un travail sur **toutes** les applications                                               |

## Choix proposé : (b), en visant (c) plus tard

Reprendre les fondations de Gitsune dans des **modules autonomes**, sans dépendance vers le
reste de Notylus. Chaque module est paramétré par une identité d'application, au lieu de
constantes en dur.

- **Rust** : `crates/bestiaire-secrets`, `crates/bestiaire-updater`, `crates/bestiaire-ai`
  (transport, flux, annulation, Copilot CLI), `crates/bestiaire-github` (comptes, REST et
  GraphQL, issues, Projects v2). Chacun reçoit un
  `AppIdentity { id, service, event_prefix, update_pubkey }`.
- **Interface** : `src/bestiaire/` (`i18n/` moteur seul, `themes/`, `components/Select`, `Menu`,
  `Splitter`, `Modal`, `docking/`, `help/` moteur seul, `shortcuts`, `releaseNotes`, `updates`).
  Les textes et les palettes propres à Notylus restent hors de ce dossier.
- **Règle ESLint** : rien dans `src/bestiaire/` n'importe `@/features`, `@/app` ou `@/store`.
  Vérifiée par `no-restricted-imports`.
- **Provenance** : chaque module porte un en-tête « repris de Gitsune `<commit>` ; écart : … ».
  Le tableau des provenances est tenu dans `docs/ARCHITECTURE.md`.

Le passage à (c) devient alors un déplacement de dossiers. On le décidera à l'échelle de la
suite, avec une issue `cross-repo`, quand deux applications au moins auront adopté le même
découpage.

## Conséquences

- La phase 1 coûte un peu plus que la copie, mais on n'invente aucune convention : les noms,
  formats et tests sont ceux de Gitsune.
- Il faut faire remonter dans Gitsune les corrections trouvées pendant la reprise (par exemple
  l'adresse du manifeste, voir AUDIT §5). On ouvre alors une issue dans le dépôt concerné, pas
  un correctif silencieux.
- Une issue `cross-repo` est créée côté Bestiaire pour discuter de l'option (c), sans la bloquer.

## Suivi

- 2 et 3 novembre 2026 : l'option (c) est en place pour une partie des fondations. Le dépôt
  `bestiaire` porte le « kit », consommé en sous-module `vendor/bestiaire` : connecteurs, réseau
  et trousseau (#217), puis la couche IA (#218, MrBiggleux/bestiaire#10). `crates/bestiaire-ai`
  de Notylus, qui en a été le point de départ, est supprimé : un défaut de l'IA commune se
  corrige dans `bestiaire`, puis on monte le sous-module, au lieu d'être reporté à la main dans
  Gitsune, Loginu et Makeneko.
