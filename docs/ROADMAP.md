# Roadmap de Notylus

> Statut : **décisions validées le 28 octobre 2026** (ADR 0001 à 0015 acceptés, ordre des phases
> confirmé, nom retenu : **Inkoi**). **Backlog créé sur GitHub le 28 octobre 2026** : labels, jalons
> par phase, 26 épiques (#14 et #26 à #50) et 99 sous-issues, avec dépendances, rattachés à la
> roadmap #1. Le tableau GitHub Projects reste à créer depuis le poste de l'auteur (ADR 0014). La liste des
> issues (§5) sera transcrite dans `scripts/github/backlog.mjs` (ADR 0014), puis créée avec
> `bootstrap.mjs`. Voir [VISION.md](VISION.md), [AUDIT.md](AUDIT.md) et [adr/](adr/).

## 1. Phases

| Phase | Jalon                       | Contenu                                                                                                                                                       | Pourquoi à ce moment                                                         |
| ----- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 0     | —                           | **Cadrage** : audit, docs, ADR, backlog                                                                                                                       | Fait dans cette session                                                      |
| 1     | `v0.2 — Fondations`         | Sécurité immédiate, outillage, contrat moteur et démo, i18n, thèmes et accessibilité, trousseau, IA multi-fournisseurs, mises à jour, aide, site du Bestiaire | Chaque nouvel écran n'est construit qu'une fois : traduit, thémé, accessible |
| 2     | `v0.3 — Refonte visuelle`   | **Socle minimal du cœur** (migrations sûres, `page_meta`, corbeille), coque à panneaux, bibliothèque, dossiers, accueil, apparence par objet                  | C'est ce qui manque le plus, et les écrans suivants en héritent              |
| 3     | `v0.4 — Cœur`               | Modèle typé, relations, tâches, FTS5, dossiers intelligents, sync bloc par bloc, IA d'écriture                                                                | Prérequis des nouveaux types de page                                         |
| 4     | `v0.5 — Carnets et journal` | Carnets façon GoodNotes, prototype iPad, journal intime, bullet journal, autres usages                                                                        | S'appuie sur l'apparence (2) et les tâches et la sync (3)                    |
| 5     | `v0.6 — Diagrammes`         | Cartes mentales, flux, tableau blanc, bloc `diagram`, génération par l'IA                                                                                     | Réutilise l'encre et le lasso (4)                                            |
| 6     | `v0.7 — Projets et GitHub`  | Page Projet, Chronologie, relations entre bases, connecteur GitHub, outils IA, MCP                                                                            | Relie diagrammes (5), tâches (3) et issues                                   |
| 7     | `v0.8 — Tableaux de bord`   | Widgets sur les bases, GitHub et Jira, proposés par l'IA                                                                                                      | Requêtes du cœur (3), données GitHub (6)                                     |
| —     | `Plus tard`                 | Reconnaissance d'écriture, Android, tableur multi-feuilles, signature du code, import Notion…                                                                 | Issues existantes non prioritaires                                           |

### Ce qui change par rapport au phasage initial (validé, décision n° 6)

1. **Une phase « 0.5 » de sécurité** : deux correctifs en tête de la phase 1. `write_file` écrit
   n'importe où, et `get_setting` expose la clé d'IA (AUDIT §3). Ils ne peuvent pas attendre.
2. **Un socle minimal du cœur avant la refonte visuelle.** La bibliothèque, les couvertures, les
   épinglés et l'apparence par objet ont besoin de champs nouveaux (`page_meta`). Une migration a
   donc besoin d'une **sauvegarde automatique et d'une transaction**, qui n'existent pas
   aujourd'hui. Ces trois PR passent en début de phase 2. Le reste du cœur reste en phase 3.
3. **Les dossiers intelligents passent en phase 3**, car ils dépendent de l'index et des
   étiquettes. Les dossiers personnalisables restent en phase 2.
4. **L'IA est répartie sur plusieurs phases** au lieu d'une seule :
   - le transport, les clés, le flux et l'annulation arrivent en phase 1 ;
   - les actions d'écriture (relecture, reformulation…) en phase 3 ;
   - les diagrammes en phase 5 ;
   - les outils et MCP en phase 6 ;
   - les tableaux de bord en phase 7.
5. **Un prototype iPad au début de la phase 4** (ADR 0009). Si la latence n'est pas tenue, on le
   sait avant d'avoir investi.
6. **L'ordre des phases 3 à 7 est conservé.** Seule alternative sérieuse : passer les projets et
   GitHub (6) avant les diagrammes (5), si le pilotage de Notylus par lui-même est plus urgent
   que les schémas. Les deux sont indépendants, sauf la carte mentale du modèle « Projet
   logiciel ».

## 2. Dépendances entre épiques

```mermaid
flowchart LR
  F0[F0 Sécurité] --> F1[F1 Outillage]
  F1 --> F2[F2 Contrat moteur + démo]
  F2 --> F3[F3 i18n]
  F2 --> F4[F4 Thèmes + a11y]
  F2 --> F5[F5 Trousseau + IA]
  F1 --> F7[F7 Renommage Inkoi + site]
  F2 --> C7[C7 Jira étendu]
  F2 --> C8[C8 Confluence]
  F2 --> C9[C9 Google Agenda]
  F2 --> C10[C10 Import Notion]
  F7 --> F6[F6 Mises à jour + aide]
  F3 --> F6
  F4 --> D0[D0 Socle cœur minimal]
  D0 --> D1[D1 Coque + panneaux]
  D1 --> D2[D2 Bibliothèque + dossiers]
  D2 --> D3[D3 Accueil]
  D2 --> D4[D4 Apparence par objet]
  D0 --> B1[B1 Modèle typé + perf]
  B1 --> B2[B2 Relations, tâches, FTS5]
  B1 --> B3[B3 Sync Yjs]
  F5 --> C4a[C4a IA d'écriture]
  B2 --> C4a
  D4 --> C5[C5 Carnets GoodNotes]
  B3 --> C5
  D4 --> D5[D5 Journal]
  B2 --> D6[D6 Bullet journal]
  C5 --> D6
  C5 --> C1[C1 Diagrammes]
  B2 --> C2[C2 Projets + Chronologie]
  F5 --> C3[C3 GitHub]
  B2 --> C3
  C3 --> C4b[C4b Outils IA + MCP]
  C2 --> C6[C6 Tableaux de bord]
  C3 --> C6
  C7 --> C6
  B2 --> L1[L1 Projets Livre]
  B3 --> L1
  D1 --> E1[E1 Espaces et arborescence]
  B2 --> E1
  D1 --> I1[I1 Coque immersive]
  D4 --> I1
  D3 --> Q1[Q1 Capture d'idées]
  B2 --> Q1
  D5 --> Q1
  B1 --> M1[M1 Images des documents]
  B3 --> M1
  B2 --> R1[R1 Lignes ouvertes comme des pages]
  I1 --> R1
  M1 --> M2[M2 Entretien de la base et des pièces jointes]
  V1 --> M2
  C5 --> G1[G1 Reprise d'une sauvegarde GoodNotes]
  M1 --> G1
  C1 --> W1[W1 Tableau blanc infini]
  C5 --> W1
  G1 --> W1
```

## 3. Règles de découpage

- **Une issue = une PR** de taille raisonnable (S : moins d'une journée, M : 1 à 3 jours,
  L : 3 à 5 jours). Une issue L se découpe si possible.
- **Chaque issue a ses critères d'acceptation** en cases à cocher. Ils comprennent toujours :
  textes dans les trois langues, aucune couleur en dur, clavier, réduction des animations,
  moteur démo à jour, et vérifications locales vertes.
- **Labels** :
  - `type:` (`epic`, `feature`, `fix`, `refactor`, `perf`, `docs`, `chore`, `security`, `spike`) ;
  - `area:` (`core`, `foundations`, `editor`, `ink`, `ui`, `i18n`, `a11y`, `ai`, `diagrams`,
    `projects`, `github`, `connectors`, `dashboards`, `journal`, `storage`, `mobile`, `ci`) ;
  - `phase:` (`0` à `7`, `plus-tard`) ;
  - `priority:` (`high`, `medium`, `low`) ;
  - `cross-repo` ;
  - `ci:macos`.
- **Jalons** : un par phase (§1).
- **Champs du tableau GitHub Projects** : Phase, Domaine, Priorité, Taille et Statut
  (`Backlog`, `Prêt`, `En cours`, `En revue`, `Terminé`). Vues : Tableau (kanban), Roadmap (par
  jalon) et « Ma semaine ».

## 4. Épiques

| Code | Épique                                                           | Phase | Domaine               | ADR              |
| ---- | ---------------------------------------------------------------- | ----- | --------------------- | ---------------- |
| F0   | Correctifs de sécurité immédiats                                 | 1     | core                  | —                |
| F1   | Outillage, CI et publication de la suite                         | 1     | ci                    | 0011, 0014       |
| F2   | Contrat interface ↔ moteur et mode démo                          | 1     | foundations           | 0002, 0004       |
| F3   | Langues : FR, EN, serbe latin                                    | 1     | i18n                  | 0001             |
| F4   | Thèmes du Bestiaire et accessibilité                             | 1     | a11y, ui              | 0010             |
| F5   | Trousseau et IA multi-fournisseurs                               | 1     | ai, foundations       | 0001             |
| F6   | Mises à jour, raccourcis, aide et notes de version               | 1     | foundations           | 0011             |
| F7   | Renommage en Inkoi et entrée sur le site du Bestiaire            | 1     | ci, cross-repo        | 0011, 0015       |
| D0   | Socle minimal du cœur : migrations sûres, métadonnées, corbeille | 2     | core                  | 0003             |
| D1   | Coque à panneaux ancrables et finitions                          | 2     | ui                    | 0013             |
| D2   | Bibliothèque de carnets et dossiers élégants                     | 2     | ui                    | —                |
| D3   | Accueil personnel                                                | 2     | ui                    | —                |
| D4   | Personnalisation par objet                                       | 2     | ui                    | 0010             |
| B1   | Modèle de domaine typé et performances                           | 3     | core                  | 0003, 0006, 0007 |
| B2   | Relations, tâches, recherche plein texte                         | 3     | core                  | 0003             |
| B3   | Synchronisation bloc par bloc                                    | 3     | storage               | 0005             |
| C4a  | IA d'écriture                                                    | 3     | ai                    | —                |
| C5   | Carnets façon GoodNotes                                          | 4     | ink, mobile           | 0009             |
| D5   | Journal intime                                                   | 4     | journal               | 0012             |
| D6   | Bullet journal                                                   | 4     | journal               | —                |
| D7   | Autres usages et refonte des modèles                             | 4     | ui                    | —                |
| C1   | Diagrammes                                                       | 5     | diagrams              | 0008             |
| C2   | Projets, roadmap et relations entre bases                        | 6     | projects              | —                |
| C3   | Connecteur GitHub                                                | 6     | github                | 0001             |
| C4b  | Outils IA et MCP                                                 | 6     | ai, connectors        | —                |
| C6   | Tableaux de bord                                                 | 7     | dashboards            | 0006             |
| C7   | Connecteur Jira étendu                                           | 1     | connectors            | 0006, 0007       |
| C8   | Connecteur Confluence                                            | 1     | connectors            | 0006, 0007       |
| C9   | Connecteur Google Agenda                                         | 1     | connectors            | 0006, 0007       |
| C10  | Import depuis Notion                                             | 1     | connectors            | 0006             |
| L1   | Projets Livre                                                    | 4     | editor, core          | 0016             |
| E1   | Espaces et arborescence                                          | 4     | ui, core              | 0017             |
| V1   | Historique des versions                                          | 7     | core, storage         | 0018             |
| I1   | Coque immersive                                                  | 2     | ui, a11y              | 0019             |
| Q1   | Capture d'idées                                                  | 4     | ui, core              | —                |
| M1   | Images des documents                                             | 3     | core, editor, storage | 0020             |
| R1   | Lignes ouvertes comme des pages                                  | 3     | ui, core, editor      | 0021             |
| M2   | Entretien de la base et des pièces jointes                       | 3     | core, storage, ui     | 0020             |
| G1   | Reprise d'une sauvegarde GoodNotes                               | 4     | ink, core             | 0006, 0007, 0020 |
| W1   | Tableau blanc infini                                             | 5     | diagrams, ink, core   | 0023, 0008, 0007 |

## 5. Issues proposées (titres et résumés)

Format : **titre de l'issue** (taille, dépendances), puis le résumé. Les titres suivent les
Conventional Commits de la PR attendue. « Reprend #n » signifie que l'issue existante est mise à
jour au lieu d'être dupliquée.

### Phase 1 — Fondations

**F0. Correctifs de sécurité immédiats**

- `fix(core): write_file n'écrit qu'au chemin choisi dans le dialogue natif` (S). Le Rust
  mémorise le chemin choisi derrière un jeton à usage unique ; tout autre chemin est refusé.
- `fix(core): lecture et écriture des réglages par liste de clés autorisées` (S). Plus aucune
  clé secrète (`ai.provider`, `connectors.config.*`) n'est lisible depuis l'interface ;
  `connectors.enabled` et `sync.*` ne sont plus modifiables directement.
- `fix(links): refuser localhost et les adresses privées pour les aperçus et le webhook` (S).
  Protection contre la SSRF.

**F1. Outillage, CI et publication**

- `build: passage à npm, ESLint et Prettier de la suite` (M, après F0). Suppression de pnpm.
  La PR de reformatage est isolée et ajoutée à `.git-blame-ignore-revs`. Règles `<select>`,
  `exhaustive-deps` et `invoke` hors moteur.
- `ci: CI filtrée par chemins, brouillons ignorés, macOS à la demande, titre de PR` (S). Reprise
  de `ci.yml`, `ci-macos.yml` et `pr-title.yml` de Gitsune.
- `build: release-please et CHANGELOG en français` (S). Fin des tags manuels et de
  `set-version.mjs`. `release.yml` est réduit à release-please et `verifier`.
- `build: publication locale commune à la suite et signature des mises à jour` (M). Reprise de
  `publication.mjs`, clé minisign, plus de macOS Intel, d'APK ni d'archive web.
- `chore(suite): signature locale dans scripts/publication.mjs des autres applications` (S,
  `cross-repo`). Le script commun signe désormais les installateurs en local ; Notylus s'ajoute à
  sa liste des applications.
- `chore: backlog GitHub décrit en code et docs/GITHUB.md` (M). Reprise de `bootstrap.mjs`
  (Kagiryu). Remplace `setup-github-project.sh`. Modèles d'issues et de PR mis à jour.
- `chore(github): synchronisation automatique du backlog et des issues` (M). `scripts/github/backlog.mjs` crée et met à jour les issues, mais rien ne vérifie dans l'autre sens que GitHub et le backlog restent d'accord (#213).
- `refactor(connectors): passer Jira, Confluence et Webhooks aux paquets partagés du Bestiaire` (M). Passage à l'option (c) de l'ADR 0001 pour les connecteurs : ils sont extraits dans le dépôt `bestiaire` (`crates/bestiaire-*`, `packages/*`), consommés en sous-module `vendor/bestiaire`, et partagé… (#217).

**F2. Contrat interface ↔ moteur et mode démo**

- `refactor: contrat src/lib/backend unique et erreurs structurées` (L, après F1). Interface
  `Backend`, `tauri.ts`, `ErrorCode`, aucun `invoke` ailleurs, capabilities par groupe.
- `feat: moteur de démo pour npm run dev, sans Rust` (M). `demo.ts` en mémoire avec les données
  d'exemple. `check-bundle.mjs`.
- `feat: export complet des données et retrait d'IndexedDB` (M). Archive JSON et pièces jointes,
  import dans l'application. **Ferme #9** (PWA non retenue, ADR 0002).

**F3. Langues**

- `feat(i18n): moteur de traduction typé (FR, EN, serbe latin)` (M, après F2). Reprise de
  Gitsune : pluriels, `describeError`, sélecteur de langue, tests.
- `feat(i18n): traduire la coque, les réglages et les dialogues` (M).
- `feat(i18n): traduire l'éditeur, les bases, le tableur, l'encre, les exports et les modèles`
  (L, à découper par zone si besoin). Le contenu des modèles et des pages d'exemple est traduit.
  **Reprend #18** (partie traduction).

**F4. Thèmes et accessibilité**

- `feat(ui): palettes du Bestiaire et contraste élevé qui suit le système` (M, après F2).
  `data-kind`, `data-palette`, `themes.css`, tests WCAG, `forced-colors`.
- `refactor(ui): supprimer les couleurs en dur` (L). Environ 270 occurrences, dont les papiers,
  les couvertures et le surligneur. Un test interdit les `#hex` hors de `themes.css`.
- `feat(ui): migrer les thèmes personnalisés v0.1 et éditeur en mode avancé` (M). Fonction
  `migrateTheme` testée sur les 6 thèmes et sur un export v0.1.
- `feat(a11y): taille du texte de l'interface, focus visibles, réduction des animations étendue`
  (M). Conversion des tailles en `rem`.
- `feat(ui): composants Select, Combobox, Menu, Modal et Splitter de la suite` (M). Fin des 14
  `<select>` et des 6 `confirm()` natifs. Focus piégé dans les dialogues. Livrés : `Select`,
  `Combobox`, `Modal`, `askConfirm` ; `Menu` et `Splitter` passent à D1.1.
- `feat(a11y): arbre des pages navigable au clavier et glisser-déposer accessible` (M).
  `role="tree"`, dnd-kit, réordonnancement entre pages d'un même niveau, fonctionne au doigt.
  **Reprend #4** (reste à faire).
- `feat(ui): réglages dans une fenêtre modale redimensionnable` (M, après les composants). Remplace
  le tiroir : sections à gauche, taille gardée, reprise de Gitsune et Loginu. Ajoutée le
  29 octobre 2026 (#166).
- `feat(ui): logos officiels ou icônes colorées des connecteurs` (S). Logo de la marque sous licence
  libre, sinon icône aux teintes du thème. Ajoutée le 29 octobre 2026 (#179).
- `feat(ui): listes déroulantes de la suite à la place des onglets dans les réglages` (S). `Select`
  avec icônes et descriptions. Ajoutée le 29 octobre 2026 (#181).
- `feat(ui): connecteurs groupés (configurés, à configurer) et détail repliable` (S). Cartes
  repliables, état gardé, badge « À configurer ». Ajoutée le 30 octobre 2026 (#194).
- `feat(ui): logos officiels de Google Agenda, Notion et des webhooks` (S). Même source que Jira et
  Confluence, pastille claire en sombre. Ajoutée le 14 novembre 2026 (#219).

**F5. Trousseau et IA**

- `feat(security): clés d'IA et jetons Jira dans le trousseau du système` (M, après F0, F2).
  Module `bestiaire-secrets`, migration depuis `settings`, effacement des anciennes valeurs.
  **Ferme #6**.
- `feat(ai): fournisseurs de la suite, réponses en flux et annulation` (L). Anthropic, OpenAI,
  Gemini, Copilot CLI, local (LM Studio, Ollama…) et compatible, repris de Gitsune 0.5.0 où les
  six fonctionnent. `check_key`, délais d'expiration. **Reprend #7** (partie flux).
- `feat(ai): réglages de l'IA de la suite et panneau d'écriture en flux` (M, après la fenêtre des
  réglages). IA désactivée par défaut, `AiWritePanel`, actions actuelles portées en flux.
- `refactor(ai): couche IA reprise du kit du Bestiaire (bestiaire-ai, @bestiaire/ai)` (M, après
  F5.2, `cross-repo`). `crates/bestiaire-ai` remplacé par le crate du sous-module (service `Ai`),
  catalogue des modèles de `@bestiaire/ai`, noms des fournisseurs traduits, nouveaux codes
  d'erreur du kit. Ajoutée le 3 novembre 2026 (#218, après MrBiggleux/bestiaire#10).

**F6. Mises à jour, raccourcis et aide**

- `feat: mises à jour automatiques depuis le site du Bestiaire` (M, après F1). Manifeste, SHA-256,
  minisign, `UpdateBadge`. L'adresse du site est à confirmer (AUDIT §5). **Reprend #17**
  (partie mises à jour ; la signature du code va en « Plus tard »).
- `feat: raccourcis nommés, palette à score flou et centre de notifications` (M). Reprise de
  `shortcuts.ts` et `NotificationCenter`. Corrige ⌘⇧Z. **Reprend #8** (partie raccourcis).
- `feat: aide intégrée F1 et notes de version après mise à jour` (M, après F3). Trois langues,
  `releaseNotes` lit le CHANGELOG de release-please.

**F7. Renommage en Inkoi et site du Bestiaire** (ADR 0015)

- `refactor!: renommer Notylus en Inkoi` (M, après F1, **avant** F6 mises à jour). Interface,
  crates `inkoi-*`, événements, réglages, trousseau et dossier du coffre. Anciens noms reconnus.
  Identifiant Tauri conservé (précédent de Loginu). Vérifier d'abord que le nom est libre.
- `docs: icône (carpe koï), captures et textes d'Inkoi pour le site` (S).
- `feat(bestiaire): ajouter Inkoi au site` (S, `cross-repo`, PR dans `bestiaire`). Concerne
  `depots.json`, `applications.ts`, les textes en 3 langues et le dégradé.
- `chore(bestiaire): ne plus écrire « six applications » en dur` (S, `cross-repo`). Locales,
  `index.html`, logo et liste dans `publication.mjs` de chaque application.

**C7. Connecteur Jira étendu** (ajoutée le 29 octobre 2026 à la demande de l'auteur ; menée en
parallèle des fondations, sans toucher au stockage des jetons, qui relève de F5)

- `feat(jira): menu contextuel d'un ticket et rafraîchissement groupé` (S). Premier `Menu` de la
  suite ; tous les tickets de la page en une requête `key in (…)`.
- `feat(jira): tickets d'un filtre enregistré ou d'une requête JQL` (M). Filtres favoris, recherche
  paginée, bloc « Liste Jira », cache local.
- `feat(jira): tableau d'un projet` (M). Tableau Scrum ou Kanban, colonnes de sa configuration.
- `feat(jira): mes tickets assignés et notification des nouvelles assignations` (M). Interrogation
  espacée et réglable, notification système.
- `feat(jira): tickets en cours où je suis mentionné dans les tâches` (M). Étude de la requête des
  mentions, lecture seule.
- `feat(jira): tickets assignés dans les tâches, avec rappel à l'échéance` (M). Le suivi de #170 récupère déjà les tickets assignés (non terminés) à chaque interrogation, échéance comprise (#202).

**C8. Connecteur Confluence** (ajoutée le 30 octobre 2026 à la demande de l'auteur ; menée en
parallèle, sur le modèle de Jira)

- `feat(confluence): connecteur Confluence, pages favorites et suivies` (M, après F5.1, C7.3).
  Sites Cloud ou auto-hébergés, jetons au trousseau, CQL par lots, bloc « Pages Confluence » (#192).
- `feat(confluence): suivre une page et notification de ses modifications` (M). Suivi local ou
  côté Confluence (avec confirmation), une requête par interrogation, notification système (#193).

**C9. Connecteur Google Agenda** (ajoutée le 30 octobre 2026 à la demande de l'auteur)

- `feat(google-agenda): connecteur Google Agenda, compte et évènements` (L, après F5.1, F4.10).
  OAuth 2.0 de bureau (PKCE, identifiant client de l'utilisateur), jetons au trousseau,
  `syncToken`, cache local, repli par adresse iCal secrète (#198).
- `feat(google-agenda): évènements dans le calendrier et l'agenda, et leurs rappels` (M).
  Surimpression dans la vue calendrier, panneau des échéances, rappels des évènements sans
  doublon ; Google Tasks à l'étude (les rappels de Google Assistant n'ont pas d'API) (#199).
- `feat(google-agenda): plusieurs comptes Google` (M, après C9.1, C9.2). Comptes en liste avec
  un seul client OAuth, synchronisés en parallèle ; un accès retiré ne touche que son compte ;
  un agenda vu de plusieurs comptes n'apparaît qu'une fois ; reprise sans perte ni reconnexion
  d'une installation à un seul compte.
- `fix(google-calendar): le compte connecté est perdu à chaque redémarrage` (S). Au lancement, `src-tauri/src/lib.rs` relit les réglages enregistrés de chaque connecteur (`secrets::connector_config`, jetons remis depuis le trousseau) puis appelle `connector.configure(saved)` (#336).

**C10. Import depuis Notion** (ajoutée le 30 octobre 2026 à la demande de l'auteur)

- `feat(import): importer un export Notion (ZIP Markdown et CSV)` (M, après F2.3). Sans compte
  ni réseau ; arborescence, blocs, bases, pièces jointes, rapport de conversion (#200).
- `feat(notion): connecteur Notion, import de pages et de dossiers par l'API` (L). Jeton
  d'intégration au trousseau, choix des pages, 3 requêtes par seconde au plus (#201).
- `fix(notion): arborescence, ordre, icônes, fichiers et vues à l'import` (L). Retour de l'auteur
  après un import réel, le 20 novembre 2026 (#286).
- `feat(import): réimporter met à jour les pages non modifiées` (L, après C10.1). Réglage « Mettre
  à jour les pages déjà importées » pour Craft (export et API Craft Connect) : empreinte du contenu
  importé, version « avant un import », page modifiée dans Inkoi gardée et nommée, rien de
  supprimé ; libellés « Connexions » et « API Craft Connect ». Constat du 29 novembre 2026.
- `feat(import): importer des carnets OneNote (Microsoft Graph)` (L). Demande de l'auteur (20 novembre 2026) : reprendre ses carnets OneNote (#299).
- `feat(import): importer un espace Craft (export Markdown ou ZIP)` (M). Demande de l'auteur (20 novembre 2026) : reprendre ses documents Craft (#300).

### Phase 2 — Refonte visuelle

**D0. Socle minimal du cœur**

- `feat(core): migrations en transaction et sauvegarde automatique avant migration` (M).
  `VACUUM INTO`, 5 sauvegardes gardées. Test sur une **vraie base v0.1** (fixture).
- `fix(core): ne plus remplacer un contenu illisible par null` (S). Erreur et quarantaine, sans
  perte.
- `feat(core): métadonnées de page (apparence, épinglé, étiquettes) et corbeille` (M). Tables
  `page_meta` et `trash`, restauration, vidage après 30 jours.

**D1. Coque et finitions**

- `feat(ui): panneaux ancrables et nouvelle coque allégée` (L, après F4). Reprise du docking de
  Loginu, mode focus, une seule recherche. `Menu` et `Splitter` de la suite arrivent ici, avec
  leurs premiers usages (reportés de F4.5).
- `feat(ui): transitions de page, états vides illustrés et micro-animations` (M). Sons
  facultatifs, désactivés par défaut.
- Retours de l'auteur du 20 novembre 2026 :
  - `fix(editor): coller sur une sélection quand la barre de mise en forme est affichée` (S, #285) ;
  - `feat(editor): titre et légende d'un bloc de code` (S, #291) ;
  - `feat(ui): plusieurs pages ouvertes en onglets` (M, #292).
- `feat(editor): encart de fichiers (dépôt, sélection multiple, fichiers rattachés) et encart de lien` (M). Demande de l'auteur (20 novembre 2026), capture de Notion à l'appui (« Charger ou intégrer un fichier », « Ajouter un lien avec un aperçu visuel du site Web ») : un encart posé dans la page, visibl… (#295).
- `feat(editor): icône du connecteur sur les commandes / de la section Connecteurs` (S). Demande de l'auteur (20 novembre 2026) : dans le menu des commandes `/`, la section Connecteurs montre des icônes génériques ; le logo du connecteur (Jira, Confluence, Google Agenda, Notion…) les d… (#296).
- `feat(ui): note rapide depuis l'icône de la zone de notification` (M). Demande de l'auteur (20 novembre 2026) : garder Inkoi ouvert dans la zone de notification (icône déjà présente depuis #98 pour les rappels) et, d'un double-clic sur l'icône, ouvrir une mini-fenêtre… (#298).
- `feat(ai): rendre l'IA trouvable quand elle est désactivée (Copilot détecté, Assistant, palette)` (S). Retour de l'auteur (20 novembre 2026) : « aucune option IA dans l'application, pas de tchat, pas de bouton », alors que GitHub Copilot CLI est connecté sur le poste (#303).
- `feat(editor): page mise en forme façon Craft (feuille sur un arrière-plan, style de page)` (M). Demande de l'auteur (20 novembre 2026), captures de Craft à l'appui (#315).
- `feat(editor): panneau « Insérer » à glisser-déposer, séparateurs décoratifs et saut de page` (M). Demande de l'auteur (20 novembre 2026), capture de Craft à l'appui (#316).
- `feat(editor): format des blocs façon Craft (styles de texte, cartes de pages, décorations Focus et Bloc)` (M). Demande de l'auteur (20 novembre 2026), capture du panneau « Format » de Craft à l'appui (#317).
- `feat(editor): blocs de commande exécutables (documentation de développeurs)` (L). Demande de l'auteur (20 novembre 2026) : une variante du bloc de code, le **bloc de commande** (#318).
- `feat(editor): « Insérer en dessous » dans les actions d'un bloc` (S). Demande de l'auteur (20 novembre 2026) : la poignée d'un bloc propose « Insérer au-dessus », il manque l'option inverse (#319).
- `feat(editor): notes vocales (enregistrement dans l'application, import de dictaphone)` (M). Demande de l'auteur (20 novembre 2026) : enregistrer des notes vocales directement dans Inkoi, ou importer les enregistrements d'un dictaphone (#321).
- `feat(ai): transcrire une note vocale et en faire une page enrichie` (L). Demande de l'auteur (20 novembre 2026) : transcrire une note vocale (enregistrée ou importée) puis en faire une page enrichie (#322).
- `feat(ui): ouvrir une page dans un nouvel onglet depuis un lien, la recherche et l'accueil` (M). Demande de l'auteur (30 novembre 2026) : la barre d'onglets est là, mais l'application n'en utilise jamais qu'un, faute de savoir comment en ouvrir un autre (#518).
- `fix(editor): un bloc dépliant créé ouvert s'affiche fermé s'il est modifié avant la fin de son ouverture` (S). Un bloc dépliant créé ouvert (`open: true`) s'affiche fermé s'il reçoit une modification avant que Tiptap ait fini de l'ouvrir (#593).
- `perf(editor): transcrire un long enregistrement sans décoder tout le son en mémoire` (M). Avant de transcrire, l'interface décode le fichier entier en mémoire (`decodeToPcm`, `src/features/voice/decode.ts`) : `decodeAudioData` rend tout le son en flottants 32 bits, à la fréquence du con… (#602).

**D2. Bibliothèque et dossiers**

- `feat(ui): bibliothèque de carnets en étagère` (L, après D0, D1). Couvertures, tranche,
  élastique, marque-page, grille ou liste, tri, épinglés.
- `feat(ui): éditeur de couverture et miniature de la dernière page` (M). Couleurs, motifs, image
  importée, couverture dessinée au stylet.
- `feat(ui): dossiers personnalisables` (M). Couleur, icône ou emoji, image, grille ou liste,
  épinglés.
- `feat(ui): animation d'ouverture d'un carnet` (S). Élément partagé Motion, coupé par
  « réduire les animations ».
- `feat(ui): hauteur de la couverture et titre sur la couverture` (S). Bandeau bas, moyen ou haut ;
  icône et titre posés sur la couverture. Ajoutée le 14 novembre 2026 (#220).

**D3. Accueil**

- `feat(ui): accueil personnel en widgets` (L, après D2). Récents, épinglés, page du jour, citation
  ou image du jour, tâches du jour. Widgets choisis et réorganisés.

**D4. Personnalisation par objet**

- `feat(ui): panneau Apparence pour un carnet, un dossier ou une page` (M, après D0). Police,
  papier, accent, largeur et fond, appliqués en variables locales.
- `feat(ui): polices manuscrites et de journal embarquées` (S). Licences OFL vérifiées.
- `feat(ui): autocollants, washi tapes et tampons` (L). Bibliothèque de base, import PNG ou SVG,
  recoloration par les jetons.
- `feat(ui): packs de thèmes et de papiers importables et exportables` (M). **Reprend #8**
  (bibliothèque de thèmes personnels).
- Demandes de l'auteur du 20 novembre 2026 :
  - `feat(page): description de page entre le titre et le contenu` (M, #287), en Markdown,
    affichée ou masquée ;
  - `feat(page): catalogue complet d'emojis et icônes personnelles` (M, #290).
- `feat(decor): importer des collections de stickers (zips, rangement, recherche)` (L). Les boutiques de stickers numériques vendent des zips de centaines de PNG transparents, rangés par couleur puis par type (#663).

### Phase 3 — Cœur

**B1. Modèle et performances**

- `perf(core): données de référence et exemple cargo perf` (M). Générateur déterministe, cibles
  de l'ADR 0007.
- `refactor(core): contenu de page typé et versionné, types TypeScript générés` (L).
  `PageContent`, `Unknown` conservé, `specta` ou `ts-rs`.
- `perf(core): pool de connexions SQLite et commandes asynchrones` (M).

**B2. Relations, tâches et recherche**

- `feat(core): relations indexées et rétroliens instantanés` (M). Table `links` remplie à
  l'écriture.
- `feat(core): lignes des bases dans une table dédiée` (L). `db_rows`, migration, vues inchangées.
  **Reprend #15** (partie stockage).
- `feat(core): tâches matérialisées, agenda et rappels côté Rust` (M). **Reprend #19** (partie
  bureau).
- `feat: recherche plein texte avec extraits` (M). FTS5 sans accents, palette, ouverture au bon
  bloc. **Ferme #5**.
- `feat(ui): dossiers intelligents` (M). Filtres enregistrés : étiquettes, type, date.
- `feat(database): contenu riche des cartes, éditeur à blocs et commande « / »` (L, après la table
  des lignes). Éditeur des documents dans le détail d'une ligne, blocs des connecteurs (Jira,
  GitHub), aperçu sur la carte, contenu chargé à la demande.
- `feat(core): recherche insensible aux caractères spéciaux (œ, đ, ß, apostrophes, tirets), partout` (M). Demande de l'auteur (30 novembre 2026) : une recherche insensible à la casse, aux accents et aux caractères spéciaux, partout (#520).

**B3. Synchronisation bloc par bloc**

- `feat(sync): format du coffre v2 et documentation` (L). Journal de mises à jour chiffrées,
  instantanés, `docs/SYNC-FORMAT.md`.
- `feat(editor): documents en Yjs` (L). `y-prosemirror` côté interface, `yrs` côté cœur, JSON
  dérivé pour l'index et les exports.
- `feat(sync): migration v1 vers v2 sans perte` (M). Les appareils v1 sont avertis. **Ferme #14**.
- `fix(editor): un bloc déplacé sur un appareil garde ce qui s'y tape au même moment sur un autre` (M). Trouvé à la relecture de la PR #589 (imbrications de blocs), le 3 décembre 2026 (#592).
- `fix(editor): une frappe reportée dans un bloc déplacé survit à la réunion de ce bloc avec le précédent` (M). Limite écrite à la fusion de la PR #604 (issue #592), acceptée le 6 décembre 2026 (#606).
- `fix(editor): le bloc d'un doublon réglé n'est pas perdu quand l'exemplaire gagnant est un élément de liste` (M). Limite écrite à la fusion de la PR #604 (issue #592), acceptée le 6 décembre 2026 (#607).
- `fix(editor): une frappe entre deux blocs voisins échangés puis remis en place n'est pas perdue` (M). Limite écrite à la fusion de la PR #604 (issue #592), acceptée le 6 décembre 2026 (#608).
- `fix(editor): un bloc supprimé exprès ne revient pas après un doublon réglé` (S). Limite écrite à la fusion de la PR #604 (issue #592), acceptée le 6 décembre 2026 (#609).
- `feat(core): faire une copie modifiable d'une page dont le journal n'arrive pas` (M). Depuis la PR #648 (#646), une page reçue d'un autre appareil avant son journal Yjs se lit et ne s'écrit plus : document, diagramme, et carnet entier dès qu'une de ses pages attend (#649).
- `fix(editor): les modifications d'un document dont l'état ne finit pas par un paragraphe sont perdues à la réouverture` (M). Signalé par l'auteur le 8 décembre 2026 (0.2.0-beta.9, macOS) : sur la page « Bienvenue dans Inkoi », un dégradé posé sur le titre « Pour commencer » depuis l'onglet Format s'affiche, puis a dispar… (#635).
- `fix(core): réparer les pages dont des écritures attendent depuis #635 (combler l'écriture perdue à l'ouverture)` (M). #635 (corrigé par #637, version 0.2.0-beta.10) : avant ce correctif, la première écriture de chaque ouverture d'une page par l'éditeur (le paragraphe vide ajouté en fin de document, horloge 0 de so… (#638).
- `fix(core): une page tenue en Yjs restaurée de la corbeille perd ce qu'un autre appareil y a ajouté entre-temps` (M). Trouvé le 8 décembre 2026 pendant la relecture de la PR #643 (tableau blanc, lot W1.1), puis confirmé sur `main` (commit `e87132f`, version 0.2.0-beta.11) par des essais avec de vrais passages de s… (#644).
- `fix(core): une écriture faite pendant qu'un journal manque retire ce qu'un autre appareil a ajouté` (L). Trouvé le 9 décembre 2026 par la PR #645 (retour de la corbeille, #644), qui le décrit sans le corriger, puis confirmé sur `main` (commit `e87132f`, version 0.2.0-beta.11) par un essai avec de vrai… (#646).
- `fix(core): une page importée d'une archive revient derrière son état Yjs` (M). Trouvé le 9 décembre 2026 par la PR #645 (retour de la corbeille, #644), qui l'a sondé avec de vrais passages de synchronisation et l'a laissé à décider (#647).
- `feat(sync): signaler les fichiers du coffre que l'outil de synchronisation n'a pas téléchargés` (M). Trouvé le 12 décembre 2026 sur les appareils de l'auteur : un Mac et un PC reliés au même coffre, rangé dans un dossier qu'un client de synchronisation de fichiers (ici celui d'un NAS) recopie sur… (#659).
- `fix(sync): déplacer le coffre ne tient pas un fichier non téléchargé pour lu` (M). Suite de #659 (PR #660), point 1 de ses « À décider », retenu par l'auteur le 16 décembre 2026 (#662).
- `feat(sync): synchroniser la bibliothèque de décorations` (M). Une décoration posée sur une page suit la page : elle est dans son contenu, et son image est une pièce jointe, envoyée au coffre avec les autres (#665).

**C4a. IA d'écriture**

- `feat(ai): relecture avec propositions acceptables une à une` (L, après F5). Orthographe locale
  (hunspell, comme Gitsune) et style par l'IA.
- `feat(ai): rédiger, continuer, reformuler, résumer, traduire, extraire les tâches` (M).
- `feat(ai): discussion avec la page en contexte et actions personnelles` (M). **Ferme #7**.

### Phase 4 — Carnets, journal et bullet journal

**C5. Carnets façon GoodNotes**

- `spike(mobile): prototype iPad et mesure de la latence du trait` (M). Tauri iOS, Pencil, rejet
  de la paume. **Reprend #16** (partie iPad).
- `feat(ink): carnets de plusieurs pages, miniatures et zoom fluide` (L). Insérer, réordonner,
  papier par page. **Ferme #2**.
- `feat(ink): outil lasso` (M). Déplacer, redimensionner, recolorer, copier. **Ferme #3**.
- `feat(ink): surligneur, gomme par zone, formes reconnues, rejet de la paume` (M).
- `feat(ink): images et zones de texte dans les pages` (M).
- `feat(ink): importer un PDF pour l'annoter et exporter le carnet annoté` (L). **Reprend #12**
  (partie PDF).
- `feat(editor): bloc dessin unifié avec le moteur des carnets` (M). Le bloc dessin existe depuis
  l'intégration de la branche oubliée ; il reste à partager les outils des carnets (lasso, papier)
  et l'insertion au stylet. **Ferme #10**.
- `feat(sync): synchronisation des carnets tracé par tracé` (M, après B3).
- `fix(ink): la page d'un carnet ne s'ajuste pas à la largeur de sa zone, elle est coupée des deux côtés` (S). Une page de carnet devrait s'ajuster à la largeur de sa zone (« Largeur ajustée : la colonne des pages (responsive, mobile compris) », `src/features/ink/NotebookEditor.tsx`), le zoom se réglant aut… (#628).
- `fix(export): reprendre les décorations dans les exports et à l'impression` (M). Les décorations (autocollants, washi tapes, tampons et images importées, #91) s'affichent sur une page, mais **aucun export ne les reprend** : `src/features/export/` ne lit nulle part le champ `dec… (#664).
- `feat(ink): dupliquer une page de carnet, avec ou sans son contenu` (S). Un planificateur en PDF (menu de la semaine, suivi du budget…) s'importe bien dans un carnet, mais chaque page ne sert qu'une fois (#666).
- `fix(export): reprendre le fond PDF d'un carnet à l'impression` (S). Un carnet dont les pages portent un PDF (#108) **s'imprime sans ce fond** : l'encre, les images et les textes sortent sur une feuille blanche, et rien ne le dit (#669).
- `fix(export): une feuille blanche après chaque page d'un carnet imprimé sur macOS` (S). Sur macOS, l'impression d'un carnet ajoute **une feuille blanche après chaque page A4** : un carnet de 100 pages en donne 200 (#675).

**D5. Journal intime**

- `feat(journal): page du jour, calendrier et « il y a un an »` (M). Humeur, météo saisie à la
  main, photos, clavier ou stylet.
- `feat(security): verrouillage du journal par phrase secrète` (L). Chiffrement au repos, clé de
  secours, exclusion de l'index et de l'IA, verrouillage automatique.
- `feat(security): déverrouillage biométrique du journal` (M). Windows Hello, Touch ID.

**D6. Bullet journal**

- `feat(journal): saisie rapide à puces et signes du bullet journal` (M). Tâche, événement, note,
  priorité, inspiration, migration (`>`, `<`), barré.
- `feat(journal): index, future log, monthly log et daily log reliés` (M).
- `feat(journal): suivis d'habitudes, d'humeur et de lecture` (M). Grilles cochables au clavier ou
  au stylet, gabarits manuscrits.
- `feat(journal): les puces alimentent le panneau Tâches` (S, après B2).

**D7. Autres usages**

- `feat(templates): refonte visuelle des 18 modèles` (M).
- `feat(templates): carnets de lecture et de voyage, notes de réunion, Cornell avec résumé` (L,
  à découper). Actions de réunion envoyées vers les tâches.
- `feat(templates): livre de recettes, galerie et fiche mise en page` (M). Base pré-réglée
  (photo, personnes, temps, difficulté…), fiche en deux colonnes, impression. Ajoutée le
  21 novembre 2026 à la demande de l'auteur, comme les quatre suivantes.
- `feat(editor): blocs Ingrédients (recalcul des portions) et Étapes (minuteurs)` (M).
  Sans conversion d'unités ni valeurs nutritionnelles.
- `feat(recipes): mode « en cuisine » et liste de courses` (M).
- `feat(recipes): import d'une recette depuis une page web` (S). JSON-LD schema.org/Recipe, à la
  demande seulement.
- `feat(export): livre de recettes en PDF` (M, L1.5). Reprend l'assemblage des projets Livre
  (ADR 0016).
- `feat(portfolio): page Portfolio de médias et bloc d'intégration` (L, #232). Images, vidéos,
  liens, fichiers et notes ; mosaïque, filtres, visionneuse ; bloc `/Portfolio`. Ajoutée le
  15 novembre 2026 à la demande de l'auteur.

### Phase 5 — Diagrammes

**C1. Diagrammes**

- `feat(diagram): page Diagramme et format versionné` (M). React Flow, thèmes,
  `docs/formats/diagram.md`. Avancée le 14 novembre 2026 à la demande de l'auteur, avec #121 (#119).
- `feat(diagram): cartes mentales au clavier` (L). Tab et Entrée, replier, réorganiser, mise en
  page automatique.
- `feat(diagram): organigrammes et flux` (M). Formes, connecteurs, alignement. Avancée le 14 novembre
  2026 avec #119 : barre de style, guides, aligner et répartir, annuler, clavier complet (#121).
- `feat(diagram): tableau blanc libre avec calque d'encre` (L). Notes, formes, cadres, lasso
  partagé avec les carnets.
- `feat(editor): bloc diagramme et conversion depuis Mermaid` (M).
- `feat(diagram): exports SVG, PNG et PDF, synchronisation` (M).
- `feat(diagram): bibliothèque de formes par catégories` (L, #230). 148 formes en 10 catégories
  (logigramme, BPMN, UML, entité-relation, organigramme, réseau, maquettes…), recherche, récentes,
  glisser-déposer. Ajoutée le 15 novembre 2026 à la demande de l'auteur.
- `feat(diagram): import de diagrammes draw.io et Visio` (L, #234). `.drawio`, `.xml`,
  `.drawio.svg`, `.vsdx` ; formes, texte, couleurs, connecteurs. Ajoutée le 15 novembre 2026 à la
  demande de l'auteur.
- `feat(ai): générer, compléter et transformer un diagramme` (M). Depuis une sélection ou une
  page, vers un plan ou des tâches, et inversement.

### Phase 6 — Projets et GitHub

**C2. Projets**

- `feat(projects): page Projet` (M). Description, état, liens, jalons.
- `feat(database): vue Chronologie (frise et Gantt)` (L). Façon Microsoft Project : colonnes des
  tâches, barres à glisser et étirer, jalons, avancement, regroupement ; modèle « Planning de
  projet ». Avancée le 14 novembre 2026 à la demande de l'auteur (#127).
- `feat(database): relations entre bases et cumuls` (M). **Reprend #15** (relations et rollup).
  Reçoit les dépendances entre tâches de la chronologie.
- `feat(templates): modèle « Projet logiciel »` (S). Carte mentale, roadmap et tableau de tâches.
- Retours et demandes de l'auteur du 20 novembre 2026, avancés avant la phase 6 :
  - `fix(database): pied de tableau des calculs empilé dans la première colonne` (S, #284) ;
  - `feat(database): vues Galerie, Liste et Blog, image des cartes` (L, #288) ;
  - `feat(database): format Monnaie avec devise et deux décimales` (S, #289).
- `feat(database): groupes repliables dans le kanban (colonnes et groupes)` (M). Demande de l'auteur (20 novembre 2026), capture de Notion à l'appui : un kanban dont les **colonnes** suivent une sélection (la note) et dont les cartes sont réparties en **groupes** repliables qui… (#301).
- Demandes de l'auteur du 29 décembre 2026 sur les bases, après la clôture de l'épique :
  - `feat(database): copier une cellule, une ligne, une colonne ou une sélection, comme dans un tableur` (L,
    #722). Sélection d'une plage en vue tableau ; copie en texte tabulé et en tableau HTML ;
  - `feat(database): image de la ligne en vue tableau, dans la cellule du titre` (S, #723) ;
  - `feat(database): image d'un aperçu de lien comme couverture d'une ligne` (M, #724). L'image est recopiée
    dans Inkoi, jamais lue à distance ;
  - `feat(database): une ligne neuve reste en place tant qu'elle n'est pas validée` (M, #725). Hors du tri et
    des filtres de la vue pendant la saisie.

**C3. Connecteur GitHub**

- `feat(github): comptes GitHub et connecteur désactivé par défaut` (M). Reprise de Gitsune,
  jetons au trousseau, manifeste et permissions.
- `feat(github): cache local et file des modifications hors ligne` (M). Règle de conflit
  documentée.
- `feat(github): issues (liste, détail, création, modification, commentaires)` (L). Étiquettes,
  personnes assignées, requêtes groupées.
- `feat(editor): bloc d'issue GitHub et collage d'une adresse` (S).
- `feat(github): tableau GitHub Projects v2` (L). Liste des projets (si Projects est accessible),
  issues d'un projet, vues Liste et Kanban, colonnes, champs, déplacements.
- `feat(projects): relier un élément de roadmap ou un bloc à une issue` (M).
- `feat(github): vue d'ensemble des dépôts` (M). Activité, issues et PR ouvertes, une requête par
  page.
- `feat(github): pull requests ouvertes, assignées et à relire` (M). Tous dépôts confondus, par la
  recherche GitHub.
- `feat(github): statistiques d'une personne sur un dépôt` (M). Commits, lignes, PR et relectures,
  en cache.

**C4b. Outils IA et MCP**

- `feat(ai): actions des connecteurs exposées comme outils` (M). Confirmation obligatoire pour
  toute écriture.
- `feat(connectors): client MCP` (L). Serveurs stdio et HTTP. **Ferme #13**.
- `feat(mcp): serveur MCP de Notylus en lecture seule` (M).

### Phase 7 — Tableaux de bord

**C6. Tableaux de bord**

- `feat(dashboard): page Tableau de bord et grille de widgets` (M).
- `feat(dashboard): widgets indicateur, graphique, liste filtrée et frise` (L). Requêtes côté
  Rust, graphiques du tableur.
- `feat(dashboard): widgets GitHub` (M). Dépôts, PR, statistiques, vue d'un projet.
- `feat(dashboard): widgets Jira` (S). Filtre, tableau, mes tickets, compteurs.
- `feat(ai): tableau de bord proposé par l'IA` (M).

### Projets Livre (ADR 0016, accepté)

**L1. Projets Livre** : écrire un livre et le publier en PDF et en EPUB. Phase 4, choisie à
l'acceptation de l'ADR 0016 le 22 novembre 2026.

- `feat(editor): notes de bas de page` (L). Nœud en ligne, numéro calculé, Yjs, recherche,
  tous les exports ; utile à tous les documents, livré seul en premier.
- `feat(core): page Livre, rôles des parties et réglages de mise en page` (M). `PageKind::Book`,
  `page_meta.bookRole` ; les parties restent des documents.
- `feat(ui): arborescence du livre, panneau de mise en page et couverture à l'accueil` (M,
  L1.2). « Ajouter un chapitre », la couverture, l'introduction, la table des matières, l'index.
- `spike(export): moteur de composition du livre en PDF` (S). Typst, pdfmake ou Paged.js,
  mesurés sur 300 pages.
- `feat(export): export PDF du livre mis en page` (L, L1.1, L1.2, L1.4). Table des matières
  paginée, notes en bas de page, en-têtes, format, marges et polices.
- `feat(export): export EPUB 3 du livre` (M, L1.5). Validé par EPUBCheck.
- `feat(editor): index manuel du livre` (M, L1.5). Termes marqués, page Index générée.
- `feat(editor): compteur de mots et objectifs d'écriture` (M, L1.2). Mots par document et par
  livre, objectif total et du jour, historique local.
- `feat(templates): modèles Roman et Essai` (S, L1.3).
- `feat(ai): définition d'un mot ou d'une expression` (S). Demande de l'auteur : « Définir » dans le
  menu du correcteur et de la sélection ; l'expression et sa phrase seulement ; synonymes et note.
- `feat(import): manuscrit Word découpé en livre` (L, L1.3). Titres repérés par style, niveau
  hiérarchique ou mise en forme ; aperçu du découpage validé avant import.
- `feat(ai): relecture d'un article ou du livre entier` (M, L1.2). Partie par partie, propositions
  une à une (#103), avancement, interruption et reprise.
- `fix(export): Mermaid et graphiques absents du livre exporté` (M). Constat fait pendant #700 et #709 (#717).
- `fix(export): contenu perdu dans les cellules de tableau à l'export d'un document` (M). Constat fait en corrigeant la PR #731 : à l'export d'un document, une cellule de tableau ne garde que son texte brut (#734).

### Espaces et arborescence (ADR 0017, accepté)

**E1. Espaces et arborescence** : plusieurs espaces, chacun avec son arbre, et de quoi mieux s'y
retrouver. Ajoutée le 22 novembre 2026 à la demande de l'auteur. Les deux premières issues ne
dépendent pas de l'ADR 0017 ; les trois suivantes ont suivi son acceptation le 23 novembre 2026.

- `feat(ui): menu contextuel complet de l'arborescence` (M). Sur une page, un dossier ou la zone
  vide : nouvelle sous-page, nouveau dossier, ouvrir à côté, copier le lien, tout déplier ou
  replier, trier ; actions sur plusieurs pages sélectionnées ; touche Menu et appui long.
- `feat(editor): bloc Sommaire des pages` (M). Sommaire vivant d'une branche de l'arbre (racine,
  profondeur, sections repliables), mis à jour seul, exporté en liste de liens.
- `feat(core): espaces, migration et commandes` (M). Table `spaces`, `pages.space_id` indexé,
  tout dans « Personnel » à la migration, commandes `spaces_*`.
- `feat(ui): sélecteur d'espace et filtres par espace` (M, E1.3). Sélecteur du panneau Pages,
  recherche dans l'espace puis partout, filtres de la bibliothèque et des tâches.
- `feat(sync): espaces dans le coffre` (S, E1.3). Espaces scellés, fusion par espace.

### Historique des versions (ADR 0018, accepté)

**V1. Historique des versions** : revenir à une version antérieure de n'importe quelle page, sans rien perdre.
Ajoutée le 25 novembre 2026 à la demande de l'auteur ; ADR 0018 accepté le même jour (conservation par défaut
24 h / 7 j / 30 j / 1 an et 1 Go, versions nommées dans le coffre après la première livraison).

- `feat(core): versions des pages, instantanés dédupliqués et migration` (L). Tables `page_versions` et
  `version_chunks`, découpage par bloc, ligne ou page de carnet, entrées du journal scellées.
- `feat(core): versions automatiques, avant les opérations risquées, et conservation` (M, V1.1). Une par séance
  puis toutes les 10 minutes, avant l'IA, l'import, une restauration ou une synchronisation qui retire beaucoup ;
  éclaircissement façon Time Machine et budget de place.
- `feat(ui): panneau Versions, aperçu et versions nommées` (M, V1.1). Liste par jour, aperçu en lecture seule,
  « Enregistrer une version… ».
- `feat(core): restaurer une version sans perte` (M, V1.1, V1.3). Version d'avant restauration, transaction Yjs
  ou différence ligne à ligne, « Restaurer comme copie ».
- `feat(ui): comparer deux versions` (L, V1.3). Documents (blocs et mots), bases (lignes et colonnes), carnets,
  diagrammes.
- `feat(sync): versions nommées dans le coffre` (M, V1.3). Étape 2 de l'ADR, après la première livraison.

### Coque immersive (ADR 0019, accepté)

**I1. Coque immersive** : une interface où l'on écrit sans voir un outil. Ajoutée le 29 novembre 2026 à la
demande de l'auteur, après l'étude de Craft et de PrivacyNotes ; ADR 0019 accepté le même jour (« L'interface
suit la page » activé par défaut, barre de mise en forme masquée pour tous, Papeterie par défaut jusqu'au
dernier lot).

- `feat(ui): l'interface suit le style de la page` (M). Teintes de coque déclarées et testées, variables locales
  sur la coque, réglage global, ignoré en contraste élevé.
- `feat(ui): coque calme, onglets dans la barre de titre et zones sans traits` (L, I1.1). Une seule barre, zones
  distinguées par leur teinte, contenu sur une surface arrondie.
- `feat(editor): barre de mise en forme en option et panneau de droite à quatre onglets` (M, I1.2). Barre
  flottante, commandes « / » et onglet Format à sa place ; Insérer, Format, Style, Infos par défaut.
- `feat(ui): galerie de styles de page, familles et styles de saison` (L, I1.1). Une vingtaine de styles en quatre
  familles, arrière-plans à motif en CSS, styles de saison en tête.
- `feat(ui): palettes propres à Inkoi, halos et documentation visuelle` (M, I1.2). Paires claire et sombre,
  halos, DESIGN et UI réécrits.

### Capture d'idées

**Q1. Capture d'idées** : jeter une idée dans Inkoi sans décider d'abord où elle va. Ajoutée le 29 novembre 2026
à la demande de l'auteur, qui veut faire d'Inkoi son application à tout faire, après l'étude de PrivacyNotes. Les
cinq issues sont indépendantes.

- `feat(ui): widget « Capture » de l'accueil` (M). Un champ, une destination (journal du jour, tâche, note
  rapide), le micro des notes vocales.
- `feat(ui): créer depuis la palette avec « + »` (M). Le titre après `+`, le type dans la liste, la date d'une
  tâche comprise dans la saisie.
- `feat(ui): résumé du jour sur l'accueil` (S). Une ligne sous le bonjour : événements, tâches en retard, tâches
  ouvertes, série d'écriture.
- `feat(import): capturer une page web dans une note` (L). Titre, texte principal et images d'une page, avec les
  garde-fous de `inkoi-links`.
- `feat(core): ajouter une note rapide depuis une ligne de commande` (M). `inkoi --capture`, ajout seul dans
  « Notes rapides », désactivé par défaut ; le serveur MCP reste en lecture seule.

### Images des documents (ADR 0020, accepté)

**M1. Images des documents** : sortir les images du contenu des pages. Ajoutée le 29 novembre 2026, après la
comparaison des pages importées de Craft (une page de 22 Mo, dont 22 d'images incorporées) ; ADR 0020 accepté le
même jour (allègement des pages existantes à la demande, fichier d'origine gardé jusqu'à 5 Mio, images distantes
téléchargées). Complété après le lot M1.1 : une ancienne version d'Inkoi retire la pièce jointe d'une image en
modifiant la page ; elle l'ouvrira en lecture seule (schéma de contenu 2, ADR 0020 § 7), et aucune image n'est
écrite en pièce jointe avant ce garde-fou.

- `feat(editor): le bloc image cite une pièce jointe` (M). Attribut `attachment` sur le nœud image, rendu,
  moteur de démonstration, comportement d'un ancien appareil.
- `feat(export): les exports lisent une image en pièce jointe` (M, M1.1). Markdown, HTML, Word, PDF et livre.
- `feat(editor): images ajoutées à la main en pièces jointes` (S, M1.2, M1.6). Commande « / », collage et
  glisser-déposer.
- `feat(import): images importées en pièces jointes` (L, M1.2, M1.6). Tous les importeurs, images distantes
  téléchargées, plus de limite de 2 Mio.
- `feat(core): alléger les pages et avertir de leur poids` (M, M1.2, M1.6). Action « Alléger les pages »,
  avertissement au-delà de 2 Mo, mesure de performance.
- `feat(core): schéma 2 pour une page qui cite une image en pièce jointe` (M, M1.1). Lecture seule sur une
  ancienne version, schéma posé par le cœur à l'enregistrement.

### Lignes ouvertes comme des pages (ADR 0021, accepté)

**R1. Lignes ouvertes comme des pages** : une ligne de base a l'allure et l'adresse d'une page, sans changer
son stockage. Ajoutée le 29 novembre 2026, après la comparaison d'une base importée de Notion (icône perdue,
couverture absente de la fiche, ni onglet ni lien vers la ligne) ; ADR 0021 accepté le même jour (ouverture en
volet par défaut, favoris et récents plus tard, versions de la base).

- `feat(database): icône, couverture et en-tête de page pour une ligne` (M). Champs `icon`, `cover` (resté
  une chaîne) et `coverLook`, fiche avec l'en-tête d'une page, icône dans les vues.
- `feat(database): ouvrir une ligne en pleine page et dans un onglet` (L, R1.1). Pleine page dans la coque,
  onglet `{ pageId, rowId }`, panneau de droite actif sur la ligne.
- `feat(editor): mentions, liens et rétroliens vers une ligne` (L, R1.2). `[[` vers une ligne, table `links`,
  rétroliens par ligne.
- `feat(core): tâches du contenu d'une ligne dans la vue Tâches` (M). Cases à cocher du contenu d'une ligne.
- `feat(import): icône et liens des lignes à l'import Notion` (M, R1.1, R1.3). API et export ZIP.

### Entretien de la base et des pièces jointes (ADR 0020, à amender pour le nettoyage)

**M2. Entretien de la base et des pièces jointes** : voir et reprendre la place que prennent les données. Ajoutée
le 30 novembre 2026, à la fin de l'épique M1 : le fichier de la base ne rend jamais sa place au disque, une pièce
jointe que plus rien ne cite reste pour toujours, et un export embarque les images d'origine. Décisions de
l'auteur du même jour : le compactage est une action des Réglages qui montre la taille avant et après ; les
pièces jointes ont une vue d'ensemble, avec leurs citations et les orphelines ; un export garde les images
d'origine par défaut, la réduction est une option. Supprimer une pièce jointe demande un amendement accepté de
l'ADR 0020.

- `feat(settings): taille de la base et compactage à la demande` (M, M1.5). Tailles dans Réglages › Données,
  compactage hors du fil de l'interface, contrôle d'intégrité.
- `feat(storage): vue des pièces jointes et de leurs citations` (L, M1.5). Liste, poids, nombre de citations,
  liens vers les pages et les lignes, filtre des orphelines ; lecture seule.
- `feat(storage): nettoyer les pièces jointes orphelines` (M, M2.2). Après l'amendement de l'ADR 0020 :
  suppression à la demande, en deux temps, qui suit la synchronisation.
- `feat(export): option pour réduire les images d'un export` (S, M1.2). Désactivée par défaut ; les données
  enregistrées ne changent pas.
- `feat(sync): déplacer ou copier le coffre, sans en créer un nouveau` (L, M2.1). Demande de l'auteur du 30 novembre
  2026 : changer le dossier du coffre en gardant le même coffre et le même appareil, sans rien republier ; copie
  contrôlée sur une clé USB, un disque externe ou un partage réseau.

### Reprise d'une sauvegarde GoodNotes

**G1. Reprise d'une sauvegarde GoodNotes** : reprendre le ZIP d'une sauvegarde complète de GoodNotes, sans passer
par un export PDF qui aplatit l'encre. Ajoutée le 1er décembre 2026, à la demande de l'auteur, après un relevé de sa
propre sauvegarde : 16 carnets dans 4 dossiers, 3 129 pages dont 3 100 dans cinq planificateurs (jusqu'à 1 871 pages
et 111 Mo), 2 273 tracés, quelques zones de texte, environ 750 images. Le format n'est pas documenté (un ZIP par
carnet, des journaux d'éléments en protobuf, compressés en LZ4 au format d'Apple) : l'épique commence par une étude,
qui dit si la lecture est fiable. Les quatre premiers lots suffisent aux carnets de travail ; les planificateurs
demandent en plus les trois suivants. Aucun carnet de l'auteur n'entre dans le dépôt.

- `spike(ink): lire une sauvegarde GoodNotes (format des carnets)` (M, C5.2). Tracés décodés en entier, éléments
  supprimés, ordre des pages ; format écrit dans `docs/formats/goodnotes.md` ; fichiers d'essai fabriqués.
- `feat(import): importer une sauvegarde GoodNotes, dossiers, carnets et fonds de page` (L, G1.1, C5.6, G1.6).
  Lecteur dans le cœur, en flux ; bilan, annulation, aucun doublon au réimport ; après la taille des pages, pour les
  planificateurs en paysage.
- `feat(import): tracés d'une sauvegarde GoodNotes` (L, G1.2). L'encre arrive en tracés modifiables, alignés sur le
  fond.
- `feat(import): zones de texte et images d'une sauvegarde GoodNotes` (M, G1.2, C5.5). Texte simple à ce stade ;
  JPEG 2000 converti à l'import, décodeur choisi par un essai en local.
- `feat(ink): liens d'un PDF cliquables dans un carnet` (M, C5.6). Onglets et calendrier des planificateurs :
  30 000 à 105 000 liens internes par PDF.
- `feat(ink): pages de carnet à la taille et à l'orientation de leur PDF` (M, C5.6). Décision d'architecture
  d'abord : la taille devient une propriété de la page.
- `perf(ink): carnets de 2 000 pages` (L, C5.2, C5.6). ADR 0007 amendée ; mesures avant et après.
- `feat(ink): zones de texte enrichies dans les carnets` (M, C5.5). Gras, couleur de fond, bordure ; l'import
  reprend alors la mise en forme.
- `feat(ink): plan du carnet et signets de pages` (M, C5.2). Signets nommés, plan d'un PDF, aller à une page.

### Tableau blanc infini

**W1. Tableau blanc infini** : un type de page à part, sur un plan sans bord, d'abord support d'encre, avec
post-its, textes, formes, cadres, images et connecteurs. Ajoutée le 7 décembre 2026, à la demande de l'auteur, avec
l'ADR 0023 acceptée le même jour : canevas maison, confirmé par le prototype mesuré (amendement du § 2), contenu
rangé par régions du plan dans le cœur et synchronisé région par région, journal du coffre au format 4. Le mode tableau des diagrammes
(ADR 0008) reste lisible et modifiable, mais ne se crée plus ; rien n'est converti d'office. Place : **avant la suite
de la reprise GoodNotes**, décision de l'auteur du 17 décembre 2026 (« Oui, tableau d'abord », amendement de la
décision 10 de l'ADR 0023) : la vue et les lots qui la suivent (#620 à #626) passent avant #559 à #561. La place
d'origine, après les quatre premiers lots de G1, tenait à l'encre que le tableau reprend : elle sert trois écrans,
et toute évolution s'y vérifie sur les trois.

- `spike(whiteboard): prototype mesuré du canevas du tableau blanc` (M). Moteur de démonstration seul, rien
  d'enregistré ; canevas maison et mode tableau actuel mesurés sur le même tableau de référence ; chiffres dans
  l'ADR 0023 et dans PERFORMANCE.md.
- `feat(core): tableau blanc, type de page, rangement par régions et synchronisation` (L, W1.0, G1.6). Tout le
  cœur, rien à l'écran : schéma, table et migration, corbeille, archive, versions, recherche, états Yjs par région ;
  suit le lot 1 de l'ADR 0022.
- `feat(whiteboard): canevas infini, déplacement, zoom et encre` (L, W1.1). La vue, avec l'encre des
  carnets ; palette d'outils sur le canevas, pas de barre de plus. Amendement de l'ADR 0023 § 2 : zoom dès 2 %,
  mémoire des tuiles bornée, cibles jugées dans WKWebView et WebView2 ; les remèdes du rendu sur un poste lent
  restent des options.
- `feat(whiteboard): post-its, texte, formes, cadres et images` (L, W1.2). Objets, collage, glisser-déposer, barre
  de la sélection ; images en pièces jointes.
- `feat(whiteboard): connecteurs et bibliothèque de formes` (M, W1.3). Un connecteur dont un bout disparaît est
  gardé.
- `feat(whiteboard): exports PNG, SVG et PDF` (M, W1.3). Tableau entier, cadre ou sélection ; PDF : une page par
  cadre.
- `feat(whiteboard): convertir un diagramme en mode tableau en tableau blanc` (M, W1.4). Conversion à la demande,
  en copie ; création du mode tableau retirée.
- `feat(editor): bloc tableau blanc dans un document` (M, W1.5). Par référence à la page, avec l'aperçu d'un cadre.
- `feat(whiteboard): modèles de tableau blanc` (S, W1.3). Rétrospective, SWOT, carte d'empathie, semaine.
- `feat(core): tableau blanc tenu en Yjs dès sa création` (M). ADR 0023 § 4, amendements du 8 décembre 2026, « Ce que la règle ne couvre pas », **copie figée lue seule** : un appareil à jour qui rejoint et ne trouve dans le coffre que la version de l'appareil… (#653).
- `feat(core): l'archive emporte les états Yjs des tableaux blancs` (M). Depuis #653 (PR #654), un tableau blanc est tenu en Yjs dès sa création, et un tableau **sans état d'enveloppe** n'a pas été créé ici : il se lit, ne s'écrit pas, et n'est jamais amorcé (ADR 0023 §… (#656).
- `feat(whiteboard): décorations sur un tableau blanc (autocollants, washi tapes, tampons, images)` (M, W1.3).
  Demandé le 28 décembre 2026 et attendu avant la version 0.2.0-beta.20, comme les trois suivants.
- `feat(ink): reconnaître triangles et losanges, et redresser un tracé déjà posé` (M, W1.2). Le geste « tenir
  immobile » ne connaît que ligne, flèche, rectangle, cercle et ellipse.
- `feat(whiteboard): texte riche dans un post-it` (L, W1.3, W1.5). Gras, italique, barré, listes, cases à cocher et
  liens à l'intérieur du texte.
- `feat(whiteboard): tableau blanc sur toute la surface de la page, en-tête posé sur le canevas` (M, W1.2). Amende
  l'ADR 0023 § 7 (« en-tête de la page gardé ») ; pas de couverture pour ce type.
- `feat(export): tableaux blancs et diagrammes dans le livre exporté` (M). Le PDF et l’EPUB d’un livre sont composés par le cœur, qui ne sait dessiner ni un bloc « Tableau blanc » ni un bloc diagramme (#700).
- `fix(whiteboard): « Tout afficher » ne laisse rien sous les commandes flottantes` (S). Constaté en regardant les modèles de tableau blanc (#626, PR #698) ; décision de l'auteur du 28 décembre 2026 : à traiter à part, pour tous les tableaux (#708).

### Plus tard

Ces issues restent ouvertes, au jalon « Plus tard » :

- **#8** éditeur de raccourcis clavier, choix libre du couple clair/sombre ;
- **#11** reconnaissance d'écriture ;
- **#12** export d'un dossier en zip, émojis dans les PDF ;
- **#16** Android, chaîne iOS, zones sûres ;
- **#17** signature du code Windows et macOS ;
- **#19** notifications planifiées sur mobile, actions dans la notification ;
- **#21** bloc bouton, graphique à partir d'une base.

Revue du 28 décembre 2026 : #15 (bases de données), #18 (accessibilité et traduction) et #20 (tableur) sont fermées,
leurs points sont livrés ; les imports Markdown et Notion de #12 le sont aussi.

## 6. Ce que deviennent les issues existantes

| Issue      | Devenir proposé                                                                   |
| ---------- | --------------------------------------------------------------------------------- |
| #1 Roadmap | Réécrite : liens vers les épiques et vers ce document. Reste l'issue de suivi.    |
| #2, #3     | Reprises par C5 (fermées par leurs PR).                                           |
| #4         | Reprise par F4 (reste à faire).                                                   |
| #5         | Fermée par B2.                                                                    |
| #6         | Fermée par F5.                                                                    |
| #7         | Partagée entre F5 (flux) et C4a (discussion).                                     |
| #8         | Partagée entre F6 (raccourcis) et D4 (thèmes). Fermée quand les deux sont livrés. |
| #9         | **Fermée « non retenue »** si l'ADR 0002 est accepté.                             |
| #10        | Fermée par C5.                                                                    |
| #11        | Plus tard.                                                                        |
| #12        | C5 (PDF) ; le reste plus tard.                                                    |
| #13        | Fermée par C4b.                                                                   |
| #14        | Fermée par B3.                                                                    |
| #15        | B2 (stockage) et C2 (relations, rollup) ; vue galerie et bloc base plus tard.     |
| #16        | C5 (iPad) ; Android plus tard.                                                    |
| #17        | F6 (mises à jour) ; signature plus tard.                                          |
| #18        | F3 et F4.                                                                         |
| #19        | B2 (bureau) ; mobile plus tard.                                                   |
| #20, #21   | Plus tard.                                                                        |

Aucune issue n'est fermée ni réécrite sans votre validation de cette table.
