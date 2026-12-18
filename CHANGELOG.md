# Changelog

## [0.2.0-beta.19](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.18...v0.2.0-beta.19) (2026-12-18)


### ✨ Nouveautés

* **whiteboard:** exports PNG, SVG et PDF, et impression ([#690](https://github.com/MrBiggleux/inkoi/issues/690)) ([2b80b80](https://github.com/MrBiggleux/inkoi/commit/2b80b808cc952d72b60b8c204b5bcecea0b2cebe))

## [0.2.0-beta.18](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.17...v0.2.0-beta.18) (2026-12-17)


### ✨ Nouveautés

* **whiteboard:** connecteurs et bibliothèque de formes ([#687](https://github.com/MrBiggleux/inkoi/issues/687)) ([51510af](https://github.com/MrBiggleux/inkoi/commit/51510af2a2bf8576eea0f60e0972e238ae06d778))


### 🐛 Corrections

* **tree:** icône et titre alignés quelle que soit la police d'émojis ([#689](https://github.com/MrBiggleux/inkoi/issues/689)) ([c2c8764](https://github.com/MrBiggleux/inkoi/commit/c2c87648365f04b8981b4b0b5edac94cba506678))

## [0.2.0-beta.17](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.16...v0.2.0-beta.17) (2026-12-17)


### ✨ Nouveautés

* **ui:** des commandes faciles à toucher sur tablette et téléphone ([#685](https://github.com/MrBiggleux/inkoi/issues/685)) ([cf98cb1](https://github.com/MrBiggleux/inkoi/commit/cf98cb19c09ca37c21340c50a2a1cfa529222871))
* **whiteboard:** canevas infini, déplacement, zoom et encre ([#683](https://github.com/MrBiggleux/inkoi/issues/683)) ([5df0648](https://github.com/MrBiggleux/inkoi/commit/5df06489ee060812b501c0775c5de9a52bf4db2d))
* **whiteboard:** post-its, texte, formes, cadres et images ([#686](https://github.com/MrBiggleux/inkoi/issues/686)) ([2c51067](https://github.com/MrBiggleux/inkoi/commit/2c51067f69cc4c1e0cf9904e71f4fa6a28981e5d))

## [0.2.0-beta.16](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.15...v0.2.0-beta.16) (2026-12-17)


### ✨ Nouveautés

* **core:** l'archive emporte les états Yjs des tableaux blancs ([#680](https://github.com/MrBiggleux/inkoi/issues/680)) ([1966f57](https://github.com/MrBiggleux/inkoi/commit/1966f57de1f9f8ea60b56946737e456e0ddef756)), closes [#656](https://github.com/MrBiggleux/inkoi/issues/656)
* **ink:** écriture de la taille des pages de carnet (ADR 0022, lot 4) ([#681](https://github.com/MrBiggleux/inkoi/issues/681)) ([35597df](https://github.com/MrBiggleux/inkoi/commit/35597df3e7f79a906d8a96da5203571abda718a7))


### 🐛 Corrections

* **app:** quitter le plein écran avant de cacher la fenêtre sur macOS ([#678](https://github.com/MrBiggleux/inkoi/issues/678)) ([95145e1](https://github.com/MrBiggleux/inkoi/commit/95145e1c0c355a371d76a1d183bf467ca152cb7b))
* **core:** garder l'état Yjs d'une page quand une archive la remplace ([#682](https://github.com/MrBiggleux/inkoi/issues/682)) ([7909b06](https://github.com/MrBiggleux/inkoi/commit/7909b06ec11ba59c729f154d907bc30018741fab)), closes [#647](https://github.com/MrBiggleux/inkoi/issues/647)

## [0.2.0-beta.15](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.14...v0.2.0-beta.15) (2026-12-16)


### ✨ Nouveautés

* **sync:** synchroniser la bibliothèque de décorations ([#674](https://github.com/MrBiggleux/inkoi/issues/674)) ([8b80e9a](https://github.com/MrBiggleux/inkoi/commit/8b80e9a8227fd183b712656915a3ed897f626a4d))


### 🐛 Corrections

* **export:** reprendre le fond PDF d'un carnet à l'impression ([#673](https://github.com/MrBiggleux/inkoi/issues/673)) ([5874f5b](https://github.com/MrBiggleux/inkoi/commit/5874f5b21e4ff0948c97696f9c373af5d41b8c67))
* **export:** une seule feuille par page d'un carnet imprimé sur macOS ([#677](https://github.com/MrBiggleux/inkoi/issues/677)) ([68aaa0f](https://github.com/MrBiggleux/inkoi/commit/68aaa0f3c644435a81e321878f83f45c697fbabc)), closes [#675](https://github.com/MrBiggleux/inkoi/issues/675)

## [0.2.0-beta.14](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.13...v0.2.0-beta.14) (2026-12-16)


### ✨ Nouveautés

* **core:** tableau blanc tenu en Yjs dès sa création ([#654](https://github.com/MrBiggleux/inkoi/issues/654)) ([bbd9014](https://github.com/MrBiggleux/inkoi/commit/bbd9014fa3030ea8c5e768503137663482701d1f))
* **decor:** importer des collections de stickers (zips, rangement, recherche) ([a97a350](https://github.com/MrBiggleux/inkoi/commit/a97a3501a27963feb3b5d87a3cc13338d1ca287d)), closes [#663](https://github.com/MrBiggleux/inkoi/issues/663)
* **export:** exports et impression d'un carnet à la taille de chaque page ([#658](https://github.com/MrBiggleux/inkoi/issues/658)) ([141f778](https://github.com/MrBiggleux/inkoi/commit/141f778817d396b4b5d7dd9bb98c754313a60c85))
* **ink:** dupliquer une page de carnet, avec ou sans son contenu ([035f659](https://github.com/MrBiggleux/inkoi/commit/035f659749aaeb3b2d6ea0dcca7881a620369f79)), closes [#666](https://github.com/MrBiggleux/inkoi/issues/666)
* **ink:** pages de carnet dessinées à leur taille ([#655](https://github.com/MrBiggleux/inkoi/issues/655)) ([41142e8](https://github.com/MrBiggleux/inkoi/commit/41142e822ba66b823ced5c55e8dcad431d529b7e))
* **sync:** signaler les fichiers du coffre que l'outil de synchronisation n'a pas téléchargés ([#660](https://github.com/MrBiggleux/inkoi/issues/660)) ([aec35c2](https://github.com/MrBiggleux/inkoi/commit/aec35c2122993cfa91c18f218ee73145f83f0dbd))


### 🐛 Corrections

* **decor:** étiquettes de plusieurs mots, ordre naturel et grille sans débordement ([01c9002](https://github.com/MrBiggleux/inkoi/commit/01c9002221704d595396e254c7e2facd020c1b3c)), closes [#663](https://github.com/MrBiggleux/inkoi/issues/663)
* **export:** reprendre les décorations dans les exports et à l'impression ([8a3abda](https://github.com/MrBiggleux/inkoi/commit/8a3abdab765ae4a0f4b1841a46d88a68e36b38c3)), closes [#664](https://github.com/MrBiggleux/inkoi/issues/664)
* **sync:** déplacer le coffre ne tient plus un fichier non téléchargé pour lu ([2789414](https://github.com/MrBiggleux/inkoi/commit/27894145bcf1f840597ed022bcecca26727a0a96)), closes [#662](https://github.com/MrBiggleux/inkoi/issues/662)

## [0.2.0-beta.13](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.12...v0.2.0-beta.13) (2026-12-09)


### ✨ Nouveautés

* **core:** faire une copie modifiable d'une page dont le journal n'arrive pas ([#650](https://github.com/MrBiggleux/inkoi/issues/650)) ([6f8c18b](https://github.com/MrBiggleux/inkoi/commit/6f8c18bd1da195e8ec0930d37c1163ddd1ceb72d))
* **core:** tableau blanc, type de page, rangement par régions et synchronisation ([#643](https://github.com/MrBiggleux/inkoi/issues/643)) ([2233552](https://github.com/MrBiggleux/inkoi/commit/2233552ef8cc38bbb0348a3df490a8d1d0c7ceb6))

## [0.2.0-beta.12](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.11...v0.2.0-beta.12) (2026-12-09)


### ✨ Nouveautés

* **core:** garde-fou des pages de carnet à taille propre (ADR 0022, lot 1) ([#641](https://github.com/MrBiggleux/inkoi/issues/641)) ([e87132f](https://github.com/MrBiggleux/inkoi/commit/e87132f21e6d92a7ddd7f0f2c1cbfa1d736efded))


### 🐛 Corrections

* **core:** une écriture pendant qu'un journal manque ne retire plus l'ajout d'un autre appareil ([#648](https://github.com/MrBiggleux/inkoi/issues/648)) ([7436c59](https://github.com/MrBiggleux/inkoi/commit/7436c5994957ccfc9885620a753bd38767e51fd7))
* **core:** une page tenue en Yjs revient de la corbeille au niveau de ses états ([#645](https://github.com/MrBiggleux/inkoi/issues/645)) ([9c40a7e](https://github.com/MrBiggleux/inkoi/commit/9c40a7e318b60fe8fafb4f9b7e5cb84fae1ad9f5)), closes [#644](https://github.com/MrBiggleux/inkoi/issues/644)

## [0.2.0-beta.11](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.10...v0.2.0-beta.11) (2026-12-08)


### 🐛 Corrections

* **core:** réparer une fois les pages touchées par [#635](https://github.com/MrBiggleux/inkoi/issues/635) (combler l'horloge 0 perdue à l'ouverture) ([#639](https://github.com/MrBiggleux/inkoi/issues/639)) ([6ffd981](https://github.com/MrBiggleux/inkoi/commit/6ffd9817d1d44c3a85b37db096f14a8fdfe7d517))

## [0.2.0-beta.10](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.9...v0.2.0-beta.10) (2026-12-08)


### 🐛 Corrections

* **editor:** les modifications d'un document dont l'état ne finit pas par un paragraphe sont perdues à la réouverture ([#637](https://github.com/MrBiggleux/inkoi/issues/637)) ([990877a](https://github.com/MrBiggleux/inkoi/commit/990877a99568dfa8496273c8559bb3f6b9bdb826))


### 📚 Documentation

* **adr:** amendement de l'ADR 0023 accepté, remèdes du rendu en options ([#634](https://github.com/MrBiggleux/inkoi/issues/634)) ([d2f4e29](https://github.com/MrBiggleux/inkoi/commit/d2f4e29fb023db104a0bb49f392731bf223579f4))

## [0.2.0-beta.9](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.8...v0.2.0-beta.9) (2026-12-07)


### 🐛 Corrections

* **ink:** la page d'un carnet s'ajuste à la largeur de sa zone ([#629](https://github.com/MrBiggleux/inkoi/issues/629)) ([e86c0ac](https://github.com/MrBiggleux/inkoi/commit/e86c0acf8cc8963a2b164a04783777f8adda369a))

## [0.2.0-beta.8](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.7...v0.2.0-beta.8) (2026-12-07)


### ✨ Nouveautés

* **ink:** liens d'un PDF cliquables dans un carnet ([#613](https://github.com/MrBiggleux/inkoi/issues/613)) ([d15be7a](https://github.com/MrBiggleux/inkoi/commit/d15be7ac914fbf808a603eac9a3a4a0026e05a7d))


### 🐛 Corrections

* une image tirée par mégarde n'est plus ajoutée au carnet ni au portfolio (vignette de papier, visualiseur) ([#614](https://github.com/MrBiggleux/inkoi/issues/614)) ([dfd477f](https://github.com/MrBiggleux/inkoi/commit/dfd477f22c3c5982ab5b4e57592588571020963f))


### 📚 Documentation

* **adr:** tableau blanc infini (0023) ([#615](https://github.com/MrBiggleux/inkoi/issues/615)) ([f66e304](https://github.com/MrBiggleux/inkoi/commit/f66e304ceb76268bf66f7aaf03ab0747e43edcbe))
* **adr:** taille et orientation des pages de carnet (0022) ([#611](https://github.com/MrBiggleux/inkoi/issues/611)) ([b27f30d](https://github.com/MrBiggleux/inkoi/commit/b27f30d713ffacb4d5a24386c4d099a281fb2ca0))

## [0.2.0-beta.7](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.6...v0.2.0-beta.7) (2026-12-06)


### ✨ Nouveautés

* **core:** recherche insensible aux caractères spéciaux (œ, đ, ß, apostrophes, tirets), partout ([#603](https://github.com/MrBiggleux/inkoi/issues/603)) ([9190bba](https://github.com/MrBiggleux/inkoi/commit/9190bba19634c2518921e0d8b7f01f6ef6025168))


### 🐛 Corrections

* **editor:** un bloc déplacé sur un appareil garde ce qui s'y tape au même moment sur un autre ([#604](https://github.com/MrBiggleux/inkoi/issues/604)) ([5b46dd5](https://github.com/MrBiggleux/inkoi/commit/5b46dd5bf2286729bc792475cb684fa7f6f4f7df))

## [0.2.0-beta.6](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.5...v0.2.0-beta.6) (2026-12-03)


### ✨ Nouveautés

* **editor:** couleur libre et dégradés pour le texte, le surlignage et les fonds de bloc ([#596](https://github.com/MrBiggleux/inkoi/issues/596)) ([6991d7e](https://github.com/MrBiggleux/inkoi/commit/6991d7e6fc0886593cb8951dcde307a5bb8d6993))
* **editor:** dispositions et aperçu en fenêtre des pièces jointes ([#595](https://github.com/MrBiggleux/inkoi/issues/595)) ([9c068c5](https://github.com/MrBiggleux/inkoi/commit/9c068c5224b677445090cd5e2e1f46a55478f727))


### 🐛 Corrections

* **build:** application macOS compilée sans certificat annoncée « non signée » ([#601](https://github.com/MrBiggleux/inkoi/issues/601)) ([d5c49d8](https://github.com/MrBiggleux/inkoi/commit/d5c49d8f1e262cf571f31a2b5b366d449e3df051))
* **editor:** décoration d'un tableau autour de lui, réunie aux blocs voisins ([#599](https://github.com/MrBiggleux/inkoi/issues/599)) ([8fea325](https://github.com/MrBiggleux/inkoi/commit/8fea3258898ba1910ad26cc87bc99944ac8cee5a))
* **editor:** décoration et fond visibles sur le code, les encadrés et les images ([#598](https://github.com/MrBiggleux/inkoi/issues/598)) ([289d9e8](https://github.com/MrBiggleux/inkoi/commit/289d9e879e6b2daace7ab383e432bbecfb05934c))
* **ui:** kanban groupé affiché en entier et listes décorées dans leur cadre ([#594](https://github.com/MrBiggleux/inkoi/issues/594)) ([8fac757](https://github.com/MrBiggleux/inkoi/commit/8fac7570a6f32a26b5f8c1189bb711e2e4cf8135))

## [0.2.0-beta.5](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.4...v0.2.0-beta.5) (2026-12-03)


### ✨ Nouveautés

* **voice:** transcription automatique des notes vocales, sur l'appareil seulement ([#591](https://github.com/MrBiggleux/inkoi/issues/591)) ([b653953](https://github.com/MrBiggleux/inkoi/commit/b653953f50c4ce2e21aa9cfd6ba8085086258ef5))


### 🐛 Corrections

* **editor:** imbrications de blocs sans limite, et carte de lien posée à la place de son lien ([#589](https://github.com/MrBiggleux/inkoi/issues/589)) ([611737f](https://github.com/MrBiggleux/inkoi/commit/611737f5b99cf8f61f8c0f0ee64cb83328141f4d))
* **editor:** le cœur compte les doubles du bloc que remet « Annuler » ([#587](https://github.com/MrBiggleux/inkoi/issues/587)) ([26a2c40](https://github.com/MrBiggleux/inkoi/commit/26a2c4093fcc9ffcda30db24e590c6be38cdb454))
* **sync:** rejoindre un coffre et changer de dossier se trouvent dans les réglages ([#586](https://github.com/MrBiggleux/inkoi/issues/586)) ([1397360](https://github.com/MrBiggleux/inkoi/commit/13973608284d4c1df2b91c9a422133fff74b538a))
* **transcribe:** la transcription sur l'appareil ne se croit plus annulée (erreur -6) ([#590](https://github.com/MrBiggleux/inkoi/issues/590)) ([1461659](https://github.com/MrBiggleux/inkoi/commit/146165998790e9ac968dacfbdf5075e834a000c1))

## [0.2.0-beta.4](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.3...v0.2.0-beta.4) (2026-12-03)


### 🐛 Corrections

* **build:** installateurs macOS et Linux d'une préversion ([#584](https://github.com/MrBiggleux/inkoi/issues/584)) ([d8b13e6](https://github.com/MrBiggleux/inkoi/commit/d8b13e6197ffa6e84a5d49ad6b157dd9b0350315))

## [0.2.0-beta.3](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.2...v0.2.0-beta.3) (2026-12-03)


### 🐛 Corrections

* **build:** une préversion se compile sous Windows, le MSI reçoit une version en nombres ([#583](https://github.com/MrBiggleux/inkoi/issues/583)) ([bedadb1](https://github.com/MrBiggleux/inkoi/commit/bedadb1fa210f4f7f70a76fd33cb86a27f7e4765))
* **ci:** vérifications de publication qui passent sous Rust 1.100 et sous Windows ([#580](https://github.com/MrBiggleux/inkoi/issues/580)) ([a4347f7](https://github.com/MrBiggleux/inkoi/commit/a4347f78aa02eda97ea063638583a750392d8df7))
* **sync:** journal réparé à chaque passage, compacté après réparation, et en-tête rendu ([#575](https://github.com/MrBiggleux/inkoi/issues/575)) ([1a80651](https://github.com/MrBiggleux/inkoi/commit/1a80651330b1d59e563af74bfa229680027de17f))

## [0.2.0-beta.2](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.1...v0.2.0-beta.2) (2026-12-02)


### ✨ Nouveautés

* **editor:** modes d'affichage des liens et des médias, titre et description modifiables ([#579](https://github.com/MrBiggleux/inkoi/issues/579)) ([599803e](https://github.com/MrBiggleux/inkoi/commit/599803e76cfad9a756c43965e27cffe8ebafc2f3))


### 🐛 Corrections

* **ui:** cartes sans image, fond des décorations, icônes d'encadré et survol de l'arbre ([#576](https://github.com/MrBiggleux/inkoi/issues/576)) ([262aa48](https://github.com/MrBiggleux/inkoi/commit/262aa48a4e7b34cd56456db95967b0f40d50dc09))

## [0.2.0-beta.1](https://github.com/MrBiggleux/inkoi/compare/v0.1.0...v0.2.0-beta.1) (2026-12-02)


### ✨ Nouveautés

* **a11y:** arbre des pages navigable au clavier et glisser-déposer au pointeur ([4847e7a](https://github.com/MrBiggleux/inkoi/commit/4847e7a7e6d9189d69c5169eae8294910649e25f))
* **a11y:** arbre des pages navigable au clavier et glisser-déposer au pointeur ([#4](https://github.com/MrBiggleux/inkoi/issues/4)) ([9ac4cd7](https://github.com/MrBiggleux/inkoi/commit/9ac4cd75f908ad9b3c7eb016ec2eaa100ea5f728))
* **a11y:** taille du texte de l'interface, focus visibles et animations coupées partout ([bd4095f](https://github.com/MrBiggleux/inkoi/commit/bd4095fcd4ab2815effc81637e3147ea8461fd76))
* **a11y:** taille du texte de l'interface, focus visibles et animations coupées partout ([#68](https://github.com/MrBiggleux/inkoi/issues/68)) ([667d2a1](https://github.com/MrBiggleux/inkoi/commit/667d2a1679fa8163cefcaa18a0fcc37eb7361f87))
* **ai:** actions des connecteurs exposées comme outils ([#435](https://github.com/MrBiggleux/inkoi/issues/435)) ([edb4863](https://github.com/MrBiggleux/inkoi/commit/edb4863d940de79c1f8a4bcadfa2259ae0a24122)), closes [#136](https://github.com/MrBiggleux/inkoi/issues/136)
* **aide:** aide intégrée F1 et notes de version après une mise à jour ([a033606](https://github.com/MrBiggleux/inkoi/commit/a033606dc3af87e51e070a1d58505725cb36ecbd))
* **aide:** aide intégrée F1 et notes de version après une mise à jour ([18af02c](https://github.com/MrBiggleux/inkoi/commit/18af02cd37942ce9a04fd4364f62eccda8ae84fc)), closes [#74](https://github.com/MrBiggleux/inkoi/issues/74)
* **ai:** définition d'un mot ou d'une expression ([#376](https://github.com/MrBiggleux/inkoi/issues/376)) ([e72a1ad](https://github.com/MrBiggleux/inkoi/commit/e72a1ad260606fe4969c86002221d41c374cb3b7))
* **ai:** discussion avec la page en contexte et actions personnelles ([#279](https://github.com/MrBiggleux/inkoi/issues/279)) ([1cb671e](https://github.com/MrBiggleux/inkoi/commit/1cb671e0ad64fe94b1cafa84ab76a3e3d1ad3f0d)), closes [#7](https://github.com/MrBiggleux/inkoi/issues/7)
* **ai:** fournisseurs de la suite, réponses en flux et annulation ([#185](https://github.com/MrBiggleux/inkoi/issues/185)) ([062fe09](https://github.com/MrBiggleux/inkoi/commit/062fe090c84e3225f398d4d9bac6cd497bfdfa5f)), closes [#70](https://github.com/MrBiggleux/inkoi/issues/70)
* **ai:** générer, compléter et transformer un diagramme ([#421](https://github.com/MrBiggleux/inkoi/issues/421)) ([5f69a21](https://github.com/MrBiggleux/inkoi/commit/5f69a219fbd90d17ace27b2824bda1f1dbb6ded9))
* **ai:** mettre en forme une transcription (titre, résumé, tâches, dates) ([#333](https://github.com/MrBiggleux/inkoi/issues/333)) ([5863afb](https://github.com/MrBiggleux/inkoi/commit/5863afbae766205d9457967e60b9e6e12617c96d))
* **ai:** rédiger, continuer, reformuler, résumer, traduire, extraire les tâches ([#277](https://github.com/MrBiggleux/inkoi/issues/277)) ([ebfc108](https://github.com/MrBiggleux/inkoi/commit/ebfc108e411ebbb3208952f973e0a5f6b890c1a9)), closes [#104](https://github.com/MrBiggleux/inkoi/issues/104)
* **ai:** réglages de l'IA de la suite et panneau d'écriture en flux ([#187](https://github.com/MrBiggleux/inkoi/issues/187)) ([8d1e66d](https://github.com/MrBiggleux/inkoi/commit/8d1e66d3c9d60e29eb39a6b2511c377dd9fb41f5)), closes [#71](https://github.com/MrBiggleux/inkoi/issues/71)
* **ai:** relecture avec propositions acceptables une à une ([#276](https://github.com/MrBiggleux/inkoi/issues/276)) ([3b85404](https://github.com/MrBiggleux/inkoi/commit/3b85404161322a550d7658c1c3f725abc92aa553)), closes [#103](https://github.com/MrBiggleux/inkoi/issues/103)
* **ai:** relecture d'un article ou du livre entier ([#378](https://github.com/MrBiggleux/inkoi/issues/378)) ([787cdfd](https://github.com/MrBiggleux/inkoi/commit/787cdfd2d7541e831bc101dc90113dbf5964c67c))
* **ai:** tableau de bord proposé par l'IA ([#451](https://github.com/MrBiggleux/inkoi/issues/451)) ([6e354bd](https://github.com/MrBiggleux/inkoi/commit/6e354bd4e56bed2767c6a2d8df4535c499d09dc7))
* **ai:** transcrire une note vocale sur l'appareil (whisper.cpp) ([#331](https://github.com/MrBiggleux/inkoi/issues/331)) ([e5e7bba](https://github.com/MrBiggleux/inkoi/commit/e5e7bbacd94a4691901286beb9177be537a313a7))
* **app:** enregistrer ce qui attend avant de quitter ([#538](https://github.com/MrBiggleux/inkoi/issues/538)) ([5dfd068](https://github.com/MrBiggleux/inkoi/commit/5dfd0681782b126bfd841ebef7cd23539368e57b))
* **book:** plan du livre repliable et réorganisation en lot ([#382](https://github.com/MrBiggleux/inkoi/issues/382)) ([700c1d8](https://github.com/MrBiggleux/inkoi/commit/700c1d8c1a98525265fd83fbaa10f9148a91f9ce))
* **confluence:** connecteur Confluence, pages favorites et suivies ([#203](https://github.com/MrBiggleux/inkoi/issues/203)) ([ede4d1a](https://github.com/MrBiggleux/inkoi/commit/ede4d1abfd405d70216ad3ee2eeadd79eb1015d3))
* **confluence:** suivre une page et notification de ses modifications ([#205](https://github.com/MrBiggleux/inkoi/issues/205)) ([b874341](https://github.com/MrBiggleux/inkoi/commit/b87434180eac34c65003940b77012f9b3e03c45a))
* **connectors:** client MCP ([#436](https://github.com/MrBiggleux/inkoi/issues/436)) ([e9ab74c](https://github.com/MrBiggleux/inkoi/commit/e9ab74c0f4cae290381470e01d7333c89662ea57)), closes [#13](https://github.com/MrBiggleux/inkoi/issues/13)
* **connectors:** importer depuis Craft par l'API Craft Connect ([#452](https://github.com/MrBiggleux/inkoi/issues/452)) ([08a5df9](https://github.com/MrBiggleux/inkoi/commit/08a5df9c70ea8c5fe1e3536e47994b41f2288b13))
* **core:** contenu de page typé et versionné ([#261](https://github.com/MrBiggleux/inkoi/issues/261)) ([b3a21f6](https://github.com/MrBiggleux/inkoi/commit/b3a21f64e9b823e3304a4ebd3b46168b13963b74)), closes [#94](https://github.com/MrBiggleux/inkoi/issues/94)
* **core:** espaces, migration et commandes ([#386](https://github.com/MrBiggleux/inkoi/issues/386)) ([f5d5ca3](https://github.com/MrBiggleux/inkoi/commit/f5d5ca3b36beddbac6879f0cbdeca90cf5703a37))
* **core:** lignes des bases dans une table dédiée ([#264](https://github.com/MrBiggleux/inkoi/issues/264)) ([15ac404](https://github.com/MrBiggleux/inkoi/commit/15ac404fb63037b385a2ba594ba43eb0e14455dc)), closes [#97](https://github.com/MrBiggleux/inkoi/issues/97)
* **core:** métadonnées de page (apparence, épinglé, étiquettes) et corbeille ([f70732f](https://github.com/MrBiggleux/inkoi/commit/f70732fdc7e84f39165fa11964e7a762c02a32dc)), closes [#81](https://github.com/MrBiggleux/inkoi/issues/81)
* **core:** migrations en transaction et sauvegarde automatique avant migration ([ffcd3e2](https://github.com/MrBiggleux/inkoi/commit/ffcd3e21d46fdd38ed73c1f94abbbafdc8d90859)), closes [#79](https://github.com/MrBiggleux/inkoi/issues/79)
* **core:** page Livre, rôles des parties et réglages de mise en page ([#372](https://github.com/MrBiggleux/inkoi/issues/372)) ([8bf1daa](https://github.com/MrBiggleux/inkoi/commit/8bf1daaabc5f54e47f73f4ec77867f22e650635b))
* **core:** relations indexées et rétroliens instantanés ([#263](https://github.com/MrBiggleux/inkoi/issues/263)) ([9977288](https://github.com/MrBiggleux/inkoi/commit/9977288399f1d1deb9c0d2f4560f27c01367fcaa)), closes [#96](https://github.com/MrBiggleux/inkoi/issues/96)
* **core:** restaurer une version sans perte ([#446](https://github.com/MrBiggleux/inkoi/issues/446)) ([900f871](https://github.com/MrBiggleux/inkoi/commit/900f87166eb1c1dc384d011713a78dd38d863896))
* **core:** schéma 2 et journal au format 2 pour une page qui cite une image en pièce jointe ([#495](https://github.com/MrBiggleux/inkoi/issues/495)) ([c872084](https://github.com/MrBiggleux/inkoi/commit/c872084d773cf7b361c8da90d032cd88d831ac30))
* **core:** tâches du contenu d'une ligne dans la vue Tâches ([#511](https://github.com/MrBiggleux/inkoi/issues/511)) ([85ec213](https://github.com/MrBiggleux/inkoi/commit/85ec21353732777d89764b7bdd7316076476e98b))
* **core:** tâches matérialisées, agenda et rappels côté Rust ([#265](https://github.com/MrBiggleux/inkoi/issues/265)) ([fdda7ca](https://github.com/MrBiggleux/inkoi/commit/fdda7ca52e2be737c0b250a252102441cb937ae3)), closes [#98](https://github.com/MrBiggleux/inkoi/issues/98)
* **core:** versions automatiques, avant les opérations risquées, et conservation ([#444](https://github.com/MrBiggleux/inkoi/issues/444)) ([149191a](https://github.com/MrBiggleux/inkoi/commit/149191aaf852461dad11895191a4a866b2d704a0))
* **core:** versions des pages, instantanés dédupliqués et migration ([#443](https://github.com/MrBiggleux/inkoi/issues/443)) ([75b2385](https://github.com/MrBiggleux/inkoi/commit/75b2385b804975b358179799f1d54949374e4481))
* **dashboard:** page Tableau de bord et grille de widgets ([#438](https://github.com/MrBiggleux/inkoi/issues/438)) ([50f3b31](https://github.com/MrBiggleux/inkoi/commit/50f3b31264f7ae10e7935d99e5a3fa8e4b86158c)), closes [#138](https://github.com/MrBiggleux/inkoi/issues/138)
* **dashboard:** widgets GitHub ([#449](https://github.com/MrBiggleux/inkoi/issues/449)) ([7eabbf0](https://github.com/MrBiggleux/inkoi/commit/7eabbf07612f96cb358162c7bc12a58362ab9835))
* **dashboard:** widgets indicateur, graphique, liste filtrée et frise ([#442](https://github.com/MrBiggleux/inkoi/issues/442)) ([4a03f68](https://github.com/MrBiggleux/inkoi/commit/4a03f6861c4e31955da364f68b9a3b8dd197528b)), closes [#139](https://github.com/MrBiggleux/inkoi/issues/139)
* **dashboard:** widgets Jira ([#450](https://github.com/MrBiggleux/inkoi/issues/450)) ([8f3c941](https://github.com/MrBiggleux/inkoi/commit/8f3c9418f341bae439f53879887d001abfdcfc40))
* **database:** contenu riche des cartes, éditeur à blocs et commande « / » ([#272](https://github.com/MrBiggleux/inkoi/issues/272)) ([ae4a948](https://github.com/MrBiggleux/inkoi/commit/ae4a948e4730edba384f4cfb6ed4857ea422137f)), closes [#163](https://github.com/MrBiggleux/inkoi/issues/163)
* **database:** filtres « ou » en groupes, dates relatives et vue Formulaire (import Notion) ([#342](https://github.com/MrBiggleux/inkoi/issues/342)) ([4f0efc8](https://github.com/MrBiggleux/inkoi/commit/4f0efc814a828ea5401f13d779679bac3f53ab9f))
* **database:** format Monnaie avec devise et deux décimales ([#297](https://github.com/MrBiggleux/inkoi/issues/297)) ([ed33984](https://github.com/MrBiggleux/inkoi/commit/ed339843a4151ba4b4b1aa46b5d74a0386aa6577)), closes [#289](https://github.com/MrBiggleux/inkoi/issues/289)
* **database:** groupes repliables dans le kanban ([#312](https://github.com/MrBiggleux/inkoi/issues/312)) ([381b380](https://github.com/MrBiggleux/inkoi/commit/381b380debb2f3bd75958fe47eac0d0b39b2ad6a)), closes [#301](https://github.com/MrBiggleux/inkoi/issues/301)
* **database:** groupes sur toute propriété, onglets de vues réordonnables et vue en ligne corrigée ([#344](https://github.com/MrBiggleux/inkoi/issues/344)) ([96521b5](https://github.com/MrBiggleux/inkoi/commit/96521b53a54fc3cd94b074e2b52b520f8019525c))
* **database:** icône, couverture et en-tête de page pour une ligne ([#491](https://github.com/MrBiggleux/inkoi/issues/491)) ([e7c1581](https://github.com/MrBiggleux/inkoi/commit/e7c1581f8f2110e0276452268994fb2746ead4c7))
* **database:** mettre une image du contenu d'une fiche en couverture, et inversement ([#533](https://github.com/MrBiggleux/inkoi/issues/533)) ([ac16308](https://github.com/MrBiggleux/inkoi/commit/ac163084a51ff8fa16df924f32e8672134a0637f))
* **database:** ouvrir une ligne en pleine page et dans un onglet ([#498](https://github.com/MrBiggleux/inkoi/issues/498)) ([d810e0e](https://github.com/MrBiggleux/inkoi/commit/d810e0e71eb27f71a9903ed770d5b936a972fffe))
* **database:** regroupement des lignes dans la vue Tableau ([#479](https://github.com/MrBiggleux/inkoi/issues/479)) ([91c382f](https://github.com/MrBiggleux/inkoi/commit/91c382f50862a3232fb42dbd749da221b402f4e5))
* **database:** relations entre bases et cumuls ([#423](https://github.com/MrBiggleux/inkoi/issues/423)) ([beff38a](https://github.com/MrBiggleux/inkoi/commit/beff38ab7e987d9b75f9e1c25c6f19616c19d638)), closes [#128](https://github.com/MrBiggleux/inkoi/issues/128)
* **database:** vue Chronologie (frise et Gantt) ([fd612b1](https://github.com/MrBiggleux/inkoi/commit/fd612b1bfe94ea1b21eb60da71cfc6c666a6f4ed)), closes [#127](https://github.com/MrBiggleux/inkoi/issues/127)
* **database:** vues Galerie, Liste et Blog, image des cartes ([c78b3ca](https://github.com/MrBiggleux/inkoi/commit/c78b3caea5c488c3356f5d5cb3b5dbeaf0d7c3d1)), closes [#288](https://github.com/MrBiggleux/inkoi/issues/288)
* **diagram:** bibliothèque de formes par catégories ([59e3605](https://github.com/MrBiggleux/inkoi/commit/59e36059cf044e32ee21d8faebd7a98a73a35149)), closes [#230](https://github.com/MrBiggleux/inkoi/issues/230)
* **diagram:** cartes mentales au clavier ([#417](https://github.com/MrBiggleux/inkoi/issues/417)) ([22347cc](https://github.com/MrBiggleux/inkoi/commit/22347cc00855f3aaaf713b432ebb9f984265d18e))
* **diagram:** exports SVG, PNG et PDF, synchronisation ([#420](https://github.com/MrBiggleux/inkoi/issues/420)) ([f8f5d4d](https://github.com/MrBiggleux/inkoi/commit/f8f5d4d503cdf70bbd32b3aab7c0343b39f7acaf))
* **diagram:** import de diagrammes draw.io et Visio ([6058d4c](https://github.com/MrBiggleux/inkoi/commit/6058d4ccded99ab0bcd2fbaf54dd3e9622618ae7)), closes [#234](https://github.com/MrBiggleux/inkoi/issues/234)
* **diagram:** organigrammes et flux ([238237a](https://github.com/MrBiggleux/inkoi/commit/238237a0bbd8d7146ffc069d198893b901d91545)), closes [#121](https://github.com/MrBiggleux/inkoi/issues/121)
* **diagram:** page Diagramme et format versionné ([a90c486](https://github.com/MrBiggleux/inkoi/commit/a90c486da90a580a566989ede25511581ed4d51b)), closes [#119](https://github.com/MrBiggleux/inkoi/issues/119)
* **diagram:** tableau blanc libre avec calque d'encre ([#418](https://github.com/MrBiggleux/inkoi/issues/418)) ([957b235](https://github.com/MrBiggleux/inkoi/commit/957b2356c78e82059c005e20feb29373766fd682))
* **donnees:** export complet « toutes mes données » et retrait d'IndexedDB ([0a5d89f](https://github.com/MrBiggleux/inkoi/commit/0a5d89fb02c75da4ca7138ad740ae2a00ac446e1)), closes [#61](https://github.com/MrBiggleux/inkoi/issues/61)
* **editor:** « Insérer en dessous » dans les actions d'un bloc ([#320](https://github.com/MrBiggleux/inkoi/issues/320)) ([104ba77](https://github.com/MrBiggleux/inkoi/commit/104ba77da5f6f59a28420981772d2bed25124aba)), closes [#319](https://github.com/MrBiggleux/inkoi/issues/319)
* **editor:** barre d'outils complète en haut du document, barre flottante allégée ([#401](https://github.com/MrBiggleux/inkoi/issues/401)) ([bc1f6b0](https://github.com/MrBiggleux/inkoi/commit/bc1f6b0f94b37b7be143cb77ea19e93d36c5ff34))
* **editor:** barre de la sélection façon Word, exposant, indice, casse et caractères spéciaux ([#529](https://github.com/MrBiggleux/inkoi/issues/529)) ([5cffefc](https://github.com/MrBiggleux/inkoi/commit/5cffefc3a8d4e508f71ce4fc8e447538648de6eb))
* **editor:** barre de mise en forme en option et panneau de droite à quatre onglets ([#469](https://github.com/MrBiggleux/inkoi/issues/469)) ([d729163](https://github.com/MrBiggleux/inkoi/commit/d7291630ac7a609cf4cccf93fce5d2603040a83e))
* **editor:** barre du document (mise en forme, compteurs, recherche et remplacement dans la page) ([#399](https://github.com/MrBiggleux/inkoi/issues/399)) ([aa3b5db](https://github.com/MrBiggleux/inkoi/commit/aa3b5dbbcdc5907f7435db9e76439740bbb8014f))
* **editor:** bloc d'issue GitHub et collage d'une adresse ([#428](https://github.com/MrBiggleux/inkoi/issues/428)) ([5d4574c](https://github.com/MrBiggleux/inkoi/commit/5d4574cf7b3b226f15f3ec23bb0ce1accbf96a5f)), closes [#133](https://github.com/MrBiggleux/inkoi/issues/133)
* **editor:** bloc dessin unifié avec les outils des carnets ([#358](https://github.com/MrBiggleux/inkoi/issues/358)) ([b924cd0](https://github.com/MrBiggleux/inkoi/commit/b924cd0f62278f2b3e01ffec9542e9f0d44081f1)), closes [#10](https://github.com/MrBiggleux/inkoi/issues/10)
* **editor:** bloc diagramme et conversion depuis Mermaid ([#419](https://github.com/MrBiggleux/inkoi/issues/419)) ([eb14b40](https://github.com/MrBiggleux/inkoi/commit/eb14b408452d5158bdc9b0b53b0c292f0b216e1e))
* **editor:** bloc Sommaire des pages ([#371](https://github.com/MrBiggleux/inkoi/issues/371)) ([0b472af](https://github.com/MrBiggleux/inkoi/commit/0b472af06c3e4099a66eb880a7dbd143ce4dc3ed))
* **editor:** blocs de commande lancés d'un clic, jamais d'eux-mêmes ([#329](https://github.com/MrBiggleux/inkoi/issues/329)) ([21a5d13](https://github.com/MrBiggleux/inkoi/commit/21a5d138b655314c430df12b8b7789369ff8603f))
* **editor:** blocs Ingrédients (recalcul des portions) et Étapes (minuteurs) ([#411](https://github.com/MrBiggleux/inkoi/issues/411)) ([66a7b1e](https://github.com/MrBiggleux/inkoi/commit/66a7b1e59bef0112f0279aab53fa0a00b85fa405))
* **editor:** citation de bloc et bloc synchronisé ([#461](https://github.com/MrBiggleux/inkoi/issues/461)) ([5fa2b31](https://github.com/MrBiggleux/inkoi/commit/5fa2b316296540c50051f90c7cea7b39a16a0dcd))
* **editor:** commande « / IA » et commandes récentes en tête du menu ([#459](https://github.com/MrBiggleux/inkoi/issues/459)) ([691a59d](https://github.com/MrBiggleux/inkoi/commit/691a59d1df621274c609d2f353df36081ec508bf))
* **editor:** compteur de mots et objectifs d'écriture ([#384](https://github.com/MrBiggleux/inkoi/issues/384)) ([0e33d21](https://github.com/MrBiggleux/inkoi/commit/0e33d21c5dd4353e6f3f00adb798af7b8d0043c2))
* **editor:** documents en Yjs ([#270](https://github.com/MrBiggleux/inkoi/issues/270)) ([9debb4d](https://github.com/MrBiggleux/inkoi/commit/9debb4d256f8155aaeeac547fe105732325efcc5)), closes [#101](https://github.com/MrBiggleux/inkoi/issues/101)
* **editor:** encart de fichiers et encarts vides de Notion ([#311](https://github.com/MrBiggleux/inkoi/issues/311)) ([48a7449](https://github.com/MrBiggleux/inkoi/commit/48a744942bc84d4ba175d5b4ea5e8a9db614ed71)), closes [#295](https://github.com/MrBiggleux/inkoi/issues/295)
* **editor:** format des blocs façon Craft (panneau Format, cartes de pages, décorations Focus et Bloc) ([#345](https://github.com/MrBiggleux/inkoi/issues/345)) ([fb5cfdf](https://github.com/MrBiggleux/inkoi/commit/fb5cfdf19a3053fe3a3f57f8c0e1b630b382bccb)), closes [#317](https://github.com/MrBiggleux/inkoi/issues/317)
* **editor:** images ajoutées à la main en pièces jointes ([#496](https://github.com/MrBiggleux/inkoi/issues/496)) ([a346e16](https://github.com/MrBiggleux/inkoi/commit/a346e16ba79157ee44390ccc882987550957c310))
* **editor:** index manuel du livre ([#380](https://github.com/MrBiggleux/inkoi/issues/380)) ([57e3500](https://github.com/MrBiggleux/inkoi/commit/57e35004899290374a33a58811a639e597fea7e2))
* **editor:** insérer un bloc au-dessus depuis la poignée ([#274](https://github.com/MrBiggleux/inkoi/issues/274)) ([279ead3](https://github.com/MrBiggleux/inkoi/commit/279ead34e020baa5fbd153d9ed4fe74433ed5ab0))
* **editor:** le bloc image cite une pièce jointe ([#488](https://github.com/MrBiggleux/inkoi/issues/488)) ([e9ebf96](https://github.com/MrBiggleux/inkoi/commit/e9ebf9649cd89d42a7ffe4dfeb42d27b839eec09))
* **editor:** logos des connecteurs dans le menu « / » ([#310](https://github.com/MrBiggleux/inkoi/issues/310)) ([d39ab14](https://github.com/MrBiggleux/inkoi/commit/d39ab14bd7bda930f4171a84e82c630e83088ce0)), closes [#296](https://github.com/MrBiggleux/inkoi/issues/296)
* **editor:** mentions, liens et rétroliens vers une ligne ([#508](https://github.com/MrBiggleux/inkoi/issues/508)) ([3d3743c](https://github.com/MrBiggleux/inkoi/commit/3d3743cfff510661d9987718bde9af164deabd92))
* **editor:** menu de la sélection et « Déplacer vers… » ([#440](https://github.com/MrBiggleux/inkoi/issues/440)) ([6e3a110](https://github.com/MrBiggleux/inkoi/commit/6e3a110806ccf61681ca2f9ce94a0745a06edf0a))
* **editor:** menu des images, et image en couverture sur toutes les pages ([#551](https://github.com/MrBiggleux/inkoi/issues/551)) ([00fec16](https://github.com/MrBiggleux/inkoi/commit/00fec168ace9e1b5d87825ae70898b71a48ec211))
* **editor:** notes de bas de page ([#368](https://github.com/MrBiggleux/inkoi/issues/368)) ([c3195ef](https://github.com/MrBiggleux/inkoi/commit/c3195ef036f50a83f7aca46a05ead60841f2dd6c))
* **editor:** notes vocales enregistrées sans perte et import de dictaphone ([#330](https://github.com/MrBiggleux/inkoi/issues/330)) ([a6fd675](https://github.com/MrBiggleux/inkoi/commit/a6fd675bb311a99ec0b038a0dffa342d28f5b623))
* **editor:** page en feuille façon Craft (arrière-plan, style de page) ([#340](https://github.com/MrBiggleux/inkoi/issues/340)) ([3d09a75](https://github.com/MrBiggleux/inkoi/commit/3d09a7590f960f8b57cd6d4b4dfe3f0cf72e955d))
* **editor:** panneau « Insérer », séparateurs décoratifs et saut de page ([#343](https://github.com/MrBiggleux/inkoi/issues/343)) ([6aa3fc8](https://github.com/MrBiggleux/inkoi/commit/6aa3fc892dbdda694ba29b2f267c2d79644e79d6))
* **editor:** styles et modèles d'encadré façon Craft ([#406](https://github.com/MrBiggleux/inkoi/issues/406)) ([dec1c05](https://github.com/MrBiggleux/inkoi/commit/dec1c05ac62ec4e821010d0bf22ed0e7781fad09))
* **editor:** titre et légende d'un bloc de code ([#309](https://github.com/MrBiggleux/inkoi/issues/309)) ([ebc8613](https://github.com/MrBiggleux/inkoi/commit/ebc8613f748b8987ecc628a401da33280bbf36af)), closes [#291](https://github.com/MrBiggleux/inkoi/issues/291)
* **export:** export EPUB 3 du livre ([#379](https://github.com/MrBiggleux/inkoi/issues/379)) ([3421371](https://github.com/MrBiggleux/inkoi/commit/3421371ee10fe1bf7be3b9db9df384d5aff40bf0))
* **export:** export PDF du livre mis en page ([#375](https://github.com/MrBiggleux/inkoi/issues/375)) ([4cc864d](https://github.com/MrBiggleux/inkoi/commit/4cc864d271d429121b8c1eee60376bf3087167bd))
* **export:** les exports lisent une image en pièce jointe ([#492](https://github.com/MrBiggleux/inkoi/issues/492)) ([3bfe1a1](https://github.com/MrBiggleux/inkoi/commit/3bfe1a1695948360ccd6810a1db5a95585856776))
* **export:** livre de recettes en PDF ([#416](https://github.com/MrBiggleux/inkoi/issues/416)) ([7eeca57](https://github.com/MrBiggleux/inkoi/commit/7eeca57df53d4499071346597029ba81914c1028))
* **github:** cache local et file des modifications hors ligne ([#426](https://github.com/MrBiggleux/inkoi/issues/426)) ([0693ac5](https://github.com/MrBiggleux/inkoi/commit/0693ac5871c44d81b1f9884dcfecfbd6725c6e60)), closes [#131](https://github.com/MrBiggleux/inkoi/issues/131)
* **github:** comptes GitHub et connecteur désactivé par défaut ([#425](https://github.com/MrBiggleux/inkoi/issues/425)) ([a1576b3](https://github.com/MrBiggleux/inkoi/commit/a1576b35982e2662508c5d4504b97428f7173fd9)), closes [#130](https://github.com/MrBiggleux/inkoi/issues/130)
* **github:** issues (liste, détail, création, modification, commentaires) ([#427](https://github.com/MrBiggleux/inkoi/issues/427)) ([735bd1e](https://github.com/MrBiggleux/inkoi/commit/735bd1e6d75bebbaf2a097845ef9b4db9bb9619d)), closes [#132](https://github.com/MrBiggleux/inkoi/issues/132)
* **github:** pull requests ouvertes, assignées et à relire ([5212a10](https://github.com/MrBiggleux/inkoi/commit/5212a10f44e5e703c5ff5ee63a90594653942c15))
* **github:** pull requests ouvertes, assignées et à relire ([fb70370](https://github.com/MrBiggleux/inkoi/commit/fb703701ce1c62fefba49a437aa6a9237b1e9fa2)), closes [#173](https://github.com/MrBiggleux/inkoi/issues/173)
* **github:** statistiques d'une personne sur un dépôt ([73bdb2c](https://github.com/MrBiggleux/inkoi/commit/73bdb2cb93edf974347dda2aa47fd510c8aecd96))
* **github:** tableau GitHub Projects v2 ([d375efa](https://github.com/MrBiggleux/inkoi/commit/d375efaf152dca7dfa97fb0b1e75abea8efe8cdf)), closes [#134](https://github.com/MrBiggleux/inkoi/issues/134)
* **github:** tableau GitHub Projects v2 ([#429](https://github.com/MrBiggleux/inkoi/issues/429)) ([8008aed](https://github.com/MrBiggleux/inkoi/commit/8008aed3a56d86e6fca5444377cd2a28a0be2df8)), closes [#134](https://github.com/MrBiggleux/inkoi/issues/134)
* **github:** vue d'ensemble des dépôts ([d0d8f8d](https://github.com/MrBiggleux/inkoi/commit/d0d8f8dfcdb2c6bdf797502f5218be6d670a4d79))
* **github:** vue d'ensemble des dépôts ([c94444e](https://github.com/MrBiggleux/inkoi/commit/c94444e57d936627b84833c486d9d5d9db8dd1d7)), closes [#172](https://github.com/MrBiggleux/inkoi/issues/172)
* **google-agenda:** connecteur Google Agenda, compte et évènements ([#207](https://github.com/MrBiggleux/inkoi/issues/207)) ([d15fdd4](https://github.com/MrBiggleux/inkoi/commit/d15fdd458e422db9841737ea0bfe96b6daaa0ed4))
* **google-agenda:** évènements dans le calendrier et l'agenda, et leurs rappels ([#208](https://github.com/MrBiggleux/inkoi/issues/208)) ([f8b9b0a](https://github.com/MrBiggleux/inkoi/commit/f8b9b0ad2ee040740d564a9fc8691f0b1a6f2e18))
* **google-agenda:** plusieurs comptes Google ([#480](https://github.com/MrBiggleux/inkoi/issues/480)) ([5abeab9](https://github.com/MrBiggleux/inkoi/commit/5abeab9a1bc38816ea7c10259e3f2bdeff3b8c50))
* **home:** widget « Mes tickets Jira » sur l'accueil ([#275](https://github.com/MrBiggleux/inkoi/issues/275)) ([83dd24a](https://github.com/MrBiggleux/inkoi/commit/83dd24a51214a95a405f8bdd1b4d39a06bcac2ed))
* **home:** widgets de l'accueil redimensionnables et sélecteur avec icônes ([#531](https://github.com/MrBiggleux/inkoi/issues/531)) ([5b0c6d5](https://github.com/MrBiggleux/inkoi/commit/5b0c6d53e6fa9d98d5c9208b0eee4f94373b97a8))
* **i18n:** moteur de traduction typé (FR, EN, serbe latin) ([#212](https://github.com/MrBiggleux/inkoi/issues/212)) ([23b333e](https://github.com/MrBiggleux/inkoi/commit/23b333e9a292d674109111b39dea32188c3b3a4b)), closes [#62](https://github.com/MrBiggleux/inkoi/issues/62)
* **i18n:** textes restants, kit et vérification outillée des textes en dur ([#64](https://github.com/MrBiggleux/inkoi/issues/64)) ([19496a8](https://github.com/MrBiggleux/inkoi/commit/19496a802a1bcb9f7a25928c5bd00e49ca1194cf))
* **i18n:** traduire l'éditeur de documents ([#64](https://github.com/MrBiggleux/inkoi/issues/64)) ([5466f04](https://github.com/MrBiggleux/inkoi/commit/5466f04be79a09bbbf7fc893c2a3e84cd9b725f9))
* **i18n:** traduire l'encre, les exports et la couverture ([#64](https://github.com/MrBiggleux/inkoi/issues/64)) ([68d76ab](https://github.com/MrBiggleux/inkoi/commit/68d76ab1092543dc96c8e36260934af18bad95a8))
* **i18n:** traduire la coque et les composants ([#63](https://github.com/MrBiggleux/inkoi/issues/63)) ([00f5a66](https://github.com/MrBiggleux/inkoi/commit/00f5a664f3f7623f7aea7f67b911827414828d69))
* **i18n:** traduire la synchronisation et l'IA ([#63](https://github.com/MrBiggleux/inkoi/issues/63)) ([6133566](https://github.com/MrBiggleux/inkoi/commit/6133566aa05cfccd63b932cc334d9424cdf50c86))
* **i18n:** traduire les bases de données et le tableur ([#64](https://github.com/MrBiggleux/inkoi/issues/64)) ([7b4b842](https://github.com/MrBiggleux/inkoi/commit/7b4b842cd3d0bb7977e3cb24208e684fc5324fa6))
* **i18n:** traduire les connecteurs ([#63](https://github.com/MrBiggleux/inkoi/issues/63)) ([7e6e164](https://github.com/MrBiggleux/inkoi/commit/7e6e164fa9b2bed94642db376bb0e551e9cbfaca))
* **i18n:** traduire les modèles et les pages d'exemple ([#64](https://github.com/MrBiggleux/inkoi/issues/64)) ([05a9265](https://github.com/MrBiggleux/inkoi/commit/05a9265afb69df7150391ff5850b728993eaaa77))
* **i18n:** traduire les réglages et l'apparence ([#63](https://github.com/MrBiggleux/inkoi/issues/63)) ([250b511](https://github.com/MrBiggleux/inkoi/commit/250b5111f756ae102156b16d44e294a7daf81a4d))
* **import:** Apple Notes et Goodnotes par leurs PDF, un carnet par fichier ([#410](https://github.com/MrBiggleux/inkoi/issues/410)) ([fb825b6](https://github.com/MrBiggleux/inkoi/commit/fb825b615246794d4b44f8e7ce9cef2c22a5149e))
* **import:** décorations Focus et Bloc de Craft, grosses images réduites ([#405](https://github.com/MrBiggleux/inkoi/issues/405)) ([b907b3b](https://github.com/MrBiggleux/inkoi/commit/b907b3b77604fdf8bd433ba8a1cfc699e73f216e))
* **import:** icône et liens des lignes à l'import Notion ([#523](https://github.com/MrBiggleux/inkoi/issues/523)) ([39a651c](https://github.com/MrBiggleux/inkoi/commit/39a651c9df133adba7bc41dd0a31f1393a31d954))
* **import:** images importées en pièces jointes ([#502](https://github.com/MrBiggleux/inkoi/issues/502)) ([089876b](https://github.com/MrBiggleux/inkoi/commit/089876b86fac9bb116d9f2dc5eddce3e9eff4fa7))
* **import:** import de documents Google Docs et Word (.docx) ([#409](https://github.com/MrBiggleux/inkoi/issues/409)) ([1c731e2](https://github.com/MrBiggleux/inkoi/commit/1c731e204d83eba336c13b36f698bb76442906ab))
* **import:** import Evernote (.enex) ([#407](https://github.com/MrBiggleux/inkoi/issues/407)) ([538f7ea](https://github.com/MrBiggleux/inkoi/commit/538f7ea4cb374dfe171ae1576ce6c9a9c204549c))
* **import:** import Google Keep (Takeout) ([#408](https://github.com/MrBiggleux/inkoi/issues/408)) ([065ac5b](https://github.com/MrBiggleux/inkoi/commit/065ac5bff096a9493efae0186294d9e9e8db63ef))
* **import:** importer des carnets OneNote par Microsoft Graph ([#323](https://github.com/MrBiggleux/inkoi/issues/323)) ([cc82cb0](https://github.com/MrBiggleux/inkoi/commit/cc82cb0f4827d6564560d4fd758238a76439d709)), closes [#299](https://github.com/MrBiggleux/inkoi/issues/299)
* **import:** importer un espace Craft (export Markdown ou ZIP) ([#325](https://github.com/MrBiggleux/inkoi/issues/325)) ([856b6fb](https://github.com/MrBiggleux/inkoi/commit/856b6fbcda49dcadce92c3d6c22719c03ec9c2a9))
* **import:** importer un export Notion (ZIP Markdown et CSV) ([#209](https://github.com/MrBiggleux/inkoi/issues/209)) ([b25b23a](https://github.com/MrBiggleux/inkoi/commit/b25b23a29b1e85c27cefd2e0814bae8b588b5d11))
* **import:** manuscrit Word découpé en livre ([#377](https://github.com/MrBiggleux/inkoi/issues/377)) ([bcb6a00](https://github.com/MrBiggleux/inkoi/commit/bcb6a008f013a56b175c1295d0bc5a4cd872b30c))
* **import:** réimporter met à jour les pages non modifiées ([#475](https://github.com/MrBiggleux/inkoi/issues/475)) ([770e8f0](https://github.com/MrBiggleux/inkoi/commit/770e8f01b96737baa438af2d7efb6b10319eb61d))
* **import:** section Imports dans les réglages, imports Markdown, texte et Obsidian ([#402](https://github.com/MrBiggleux/inkoi/issues/402)) ([f9a4004](https://github.com/MrBiggleux/inkoi/commit/f9a40043b4f3f3fc957f101286e8d75073ff68b4))
* **ink:** carnets de plusieurs pages, miniatures et zoom fluide ([#280](https://github.com/MrBiggleux/inkoi/issues/280)) ([acbfa30](https://github.com/MrBiggleux/inkoi/commit/acbfa3005c027bca9429b562b87c2cba3ab54c4e)), closes [#2](https://github.com/MrBiggleux/inkoi/issues/2)
* **ink:** images et zones de texte dans les pages des carnets ([#283](https://github.com/MrBiggleux/inkoi/issues/283)) ([fe3953e](https://github.com/MrBiggleux/inkoi/commit/fe3953ee99b239cd1e2f198a376883a500107547)), closes [#107](https://github.com/MrBiggleux/inkoi/issues/107)
* **ink:** importer un PDF pour l'annoter et exporter le carnet annoté ([#347](https://github.com/MrBiggleux/inkoi/issues/347)) ([c18345b](https://github.com/MrBiggleux/inkoi/commit/c18345b2deeb58dbaab37ce8a739773583df35ec)), closes [#108](https://github.com/MrBiggleux/inkoi/issues/108)
* **ink:** outil lasso ([#281](https://github.com/MrBiggleux/inkoi/issues/281)) ([4971a8a](https://github.com/MrBiggleux/inkoi/commit/4971a8ad571b26fc7f551e630e20fc4ab0f76a42)), closes [#3](https://github.com/MrBiggleux/inkoi/issues/3)
* **ink:** surligneur sous l'encre, gomme par zone, formes reconnues, rejet de la paume ([#282](https://github.com/MrBiggleux/inkoi/issues/282)) ([adfa81c](https://github.com/MrBiggleux/inkoi/commit/adfa81ccd34abe3e8257937221bfeea53bb6d673)), closes [#106](https://github.com/MrBiggleux/inkoi/issues/106)
* intégrer la branche oubliée (commandes / de priorité 2, coloration syntaxique, glisser-déposer des blocs, CI) ([#143](https://github.com/MrBiggleux/inkoi/issues/143)) ([4239c81](https://github.com/MrBiggleux/inkoi/commit/4239c8165ac4839c7022c206d8b7b95125269a53))
* **jira:** connecteur Jira étendu (menu, listes, tableaux, suivi, mentions) ([#178](https://github.com/MrBiggleux/inkoi/issues/178)) ([b1d007d](https://github.com/MrBiggleux/inkoi/commit/b1d007d7354a9fbe7b80d750e50e9278296cddfc))
* **jira:** tickets assignés dans les tâches, avec rappel à l'échéance ([#206](https://github.com/MrBiggleux/inkoi/issues/206)) ([74210a0](https://github.com/MrBiggleux/inkoi/commit/74210a081004cc68d142d89a9c2d1ab0044316de)), closes [#202](https://github.com/MrBiggleux/inkoi/issues/202)
* **journal:** cœur du journal verrouillable (clé, entrées scellées, verrou) ([#363](https://github.com/MrBiggleux/inkoi/issues/363)) ([bbda778](https://github.com/MrBiggleux/inkoi/commit/bbda7787499deeb9db8badc4bddb35685bc2e33c))
* **journal:** index, future log, monthly log et daily log reliés ([#389](https://github.com/MrBiggleux/inkoi/issues/389)) ([48c20a4](https://github.com/MrBiggleux/inkoi/commit/48c20a422dd989ccbfacfe4340a5845b876d2b6b)), closes [#114](https://github.com/MrBiggleux/inkoi/issues/114)
* **journal:** les puces alimentent le panneau Tâches ([#391](https://github.com/MrBiggleux/inkoi/issues/391)) ([67ee329](https://github.com/MrBiggleux/inkoi/commit/67ee3293f4d1b7e34e0ba31f5abf477bd4d047f1)), closes [#116](https://github.com/MrBiggleux/inkoi/issues/116)
* **journal:** page du jour, calendrier et « il y a un an » ([#362](https://github.com/MrBiggleux/inkoi/issues/362)) ([e961ec3](https://github.com/MrBiggleux/inkoi/commit/e961ec3e2d9e0cc7c365d4e7649648373de4f8c9))
* **journal:** saisie rapide à puces et signes du bullet journal ([#366](https://github.com/MrBiggleux/inkoi/issues/366)) ([aced28c](https://github.com/MrBiggleux/inkoi/commit/aced28ca0d67cfa7594285f167a7732a4ed9a30f)), closes [#113](https://github.com/MrBiggleux/inkoi/issues/113)
* **journal:** suivis d'habitudes, d'humeur et de lecture ([#390](https://github.com/MrBiggleux/inkoi/issues/390)) ([315f4f2](https://github.com/MrBiggleux/inkoi/commit/315f4f214e3400206e8b6929b187e6cba70cff00)), closes [#115](https://github.com/MrBiggleux/inkoi/issues/115)
* **journal:** verrouillage du journal dans l'interface ([#365](https://github.com/MrBiggleux/inkoi/issues/365)) ([aacceb9](https://github.com/MrBiggleux/inkoi/commit/aacceb95992dcd0e596ff3deb88eabc0ee1e2b6c)), closes [#111](https://github.com/MrBiggleux/inkoi/issues/111)
* **mcp:** serveur MCP d'Inkoi en lecture seule ([#437](https://github.com/MrBiggleux/inkoi/issues/437)) ([8ade5c5](https://github.com/MrBiggleux/inkoi/commit/8ade5c51a92fd2d5fe1a9d3e37990e490b3b3b47)), closes [#137](https://github.com/MrBiggleux/inkoi/issues/137)
* **mises-a-jour:** mises à jour automatiques depuis le site du Bestiaire ([f8d4312](https://github.com/MrBiggleux/inkoi/commit/f8d43125aec328bb9236c0849386abfb0947b95b))
* **mises-a-jour:** mises à jour automatiques depuis le site du Bestiaire ([33246a8](https://github.com/MrBiggleux/inkoi/commit/33246a8e4a3a35ca94ec83f0f97129b597994b6c)), closes [#72](https://github.com/MrBiggleux/inkoi/issues/72)
* moteur de démo pour npm run dev, sans Rust ([#188](https://github.com/MrBiggleux/inkoi/issues/188)) ([95929e0](https://github.com/MrBiggleux/inkoi/commit/95929e0e31aa51c78d720984c4611731679a6fae)), closes [#60](https://github.com/MrBiggleux/inkoi/issues/60)
* **notion:** connecteur Notion, import de pages et de dossiers par l'API ([#210](https://github.com/MrBiggleux/inkoi/issues/210)) ([1df0be8](https://github.com/MrBiggleux/inkoi/commit/1df0be8a1ec8552ef7c5563ab9fa924c995463d8))
* **page:** catalogue complet d'emojis et icônes personnelles ([#308](https://github.com/MrBiggleux/inkoi/issues/308)) ([aa0a9aa](https://github.com/MrBiggleux/inkoi/commit/aa0a9aae6c44ec1eb8d51b40eea7fb1a643f0665)), closes [#290](https://github.com/MrBiggleux/inkoi/issues/290)
* **page:** description de page entre le titre et le contenu ([#307](https://github.com/MrBiggleux/inkoi/issues/307)) ([5c26aba](https://github.com/MrBiggleux/inkoi/commit/5c26aba7c125c2781391e110af463cc1006df520)), closes [#287](https://github.com/MrBiggleux/inkoi/issues/287)
* **portfolio:** page Portfolio de médias et bloc d'intégration ([2ed28d7](https://github.com/MrBiggleux/inkoi/commit/2ed28d79da953d0efb32e9171e4c05405cdf64a6)), closes [#232](https://github.com/MrBiggleux/inkoi/issues/232)
* **projects:** page Projet ([#422](https://github.com/MrBiggleux/inkoi/issues/422)) ([81be3bc](https://github.com/MrBiggleux/inkoi/commit/81be3bcca2685621ef9957aa8313e1e0764f9cfe)), closes [#126](https://github.com/MrBiggleux/inkoi/issues/126)
* **projects:** relier un élément de roadmap ou un bloc à une issue ([9d6a164](https://github.com/MrBiggleux/inkoi/commit/9d6a164136a1bdaeb53b5982f4f0cc6d3cc20b61))
* **projects:** relier un élément de roadmap ou un bloc à une issue ([4795361](https://github.com/MrBiggleux/inkoi/commit/479536170569e0fe74c8348b2d1dff72d7cc08d3)), closes [#135](https://github.com/MrBiggleux/inkoi/issues/135)
* raccourcis nommés, palette à score flou et centre de notifications ([a4c582e](https://github.com/MrBiggleux/inkoi/commit/a4c582e0fc21d63d6ffe1d0f089fc0a379466b21))
* raccourcis nommés, palette à score flou et centre de notifications ([#73](https://github.com/MrBiggleux/inkoi/issues/73)) ([7a026c6](https://github.com/MrBiggleux/inkoi/commit/7a026c6cabba98661534a56a047bfadc531b55cf))
* recherche plein texte avec extraits ([e7d1b67](https://github.com/MrBiggleux/inkoi/commit/e7d1b67234639d57e625b7795b96d9fa0f7da136)), closes [#5](https://github.com/MrBiggleux/inkoi/issues/5)
* **recipes:** import d'une recette depuis une page web ([#415](https://github.com/MrBiggleux/inkoi/issues/415)) ([495b36d](https://github.com/MrBiggleux/inkoi/commit/495b36dc4fe0f97756e1e62043ce1cf82cee0f7d))
* **recipes:** mode « en cuisine » et liste de courses ([#414](https://github.com/MrBiggleux/inkoi/issues/414)) ([c804169](https://github.com/MrBiggleux/inkoi/commit/c8041692ceba100bd2b867b692f0350fa98a8a11))
* **security:** clés d'IA et jetons Jira dans le trousseau du système ([#184](https://github.com/MrBiggleux/inkoi/issues/184)) ([741c944](https://github.com/MrBiggleux/inkoi/commit/741c944c9bc1ab5136a47ee97d1d2c021f673311)), closes [#6](https://github.com/MrBiggleux/inkoi/issues/6)
* **settings:** alléger les pages, images du contenu en pièces jointes ([#503](https://github.com/MrBiggleux/inkoi/issues/503)) ([ea4229d](https://github.com/MrBiggleux/inkoi/commit/ea4229d91f12085df3869d63456392bf6afbbb8b))
* **settings:** les versions d'avant un allègement partent les premières quand le budget est dépassé ([#505](https://github.com/MrBiggleux/inkoi/issues/505)) ([4ba44a7](https://github.com/MrBiggleux/inkoi/commit/4ba44a74fd269d5c19ca08c913596121c53db047))
* **settings:** page Raccourcis clavier à part, avec un filtre ([#400](https://github.com/MrBiggleux/inkoi/issues/400)) ([1b33e51](https://github.com/MrBiggleux/inkoi/commit/1b33e51b2980a3431bce66de31b4b6930e424801))
* **settings:** taille de la base et compactage à la demande ([#509](https://github.com/MrBiggleux/inkoi/issues/509)) ([ae9263c](https://github.com/MrBiggleux/inkoi/commit/ae9263c83e2e5123a423eec581e0b0e86634b811))
* **shell:** fenêtre rouverte à sa taille et à sa place ([#370](https://github.com/MrBiggleux/inkoi/issues/370)) ([9f1ec4d](https://github.com/MrBiggleux/inkoi/commit/9f1ec4d690ab5219ec871b65b090909068460b15))
* **site:** site public d'Inkoi, accueil et règles de confidentialité ([#555](https://github.com/MrBiggleux/inkoi/issues/555)) ([3c843ad](https://github.com/MrBiggleux/inkoi/commit/3c843adf7760da0adf2bdbea3574622da6d37488))
* **spaces:** sélecteur toujours visible, gestion en tableau, sous-menu « Déplacer vers un espace » ([#403](https://github.com/MrBiggleux/inkoi/issues/403)) ([7d1017b](https://github.com/MrBiggleux/inkoi/commit/7d1017b4749d0a31e2118b81dc5150f1d6508bfe))
* **spreadsheet:** classeurs de plusieurs feuilles, lignes et colonnes insérées ou supprimées ([#454](https://github.com/MrBiggleux/inkoi/issues/454)) ([00b166d](https://github.com/MrBiggleux/inkoi/commit/00b166d97c4763f371c3e1607cd70f720ace80ac))
* **spreadsheet:** couleurs des cellules et mise en forme conditionnelle ([#456](https://github.com/MrBiggleux/inkoi/issues/456)) ([83ebc2a](https://github.com/MrBiggleux/inkoi/commit/83ebc2ad598dc336cc4b0587ba8543779d1eae56)), closes [#20](https://github.com/MrBiggleux/inkoi/issues/20)
* **spreadsheet:** graphique d'un tableur dans un document ([#458](https://github.com/MrBiggleux/inkoi/issues/458)) ([01b3e33](https://github.com/MrBiggleux/inkoi/commit/01b3e33a83e6860a6c06aa1d892e89743affe10c)), closes [#20](https://github.com/MrBiggleux/inkoi/issues/20)
* **spreadsheet:** import et export Excel (.xlsx) ([#457](https://github.com/MrBiggleux/inkoi/issues/457)) ([175a0ba](https://github.com/MrBiggleux/inkoi/commit/175a0baed2460d2f5cc7f62ee63ab525c30509a4)), closes [#20](https://github.com/MrBiggleux/inkoi/issues/20)
* **spreadsheet:** recopie, références absolues, plages entières et dates ([#455](https://github.com/MrBiggleux/inkoi/issues/455)) ([f501eb8](https://github.com/MrBiggleux/inkoi/commit/f501eb8c0c100fc50e15da15e5d3208c05bb53dc)), closes [#20](https://github.com/MrBiggleux/inkoi/issues/20)
* **storage:** nettoyer les pièces jointes orphelines ([#543](https://github.com/MrBiggleux/inkoi/issues/543)) ([03daacd](https://github.com/MrBiggleux/inkoi/commit/03daacdbe900ef7d390123c93e069ae94ad8831f))
* **storage:** vue des pièces jointes et de leurs citations ([#530](https://github.com/MrBiggleux/inkoi/issues/530)) ([2bed66a](https://github.com/MrBiggleux/inkoi/commit/2bed66a7516d312d2da30b56c8aaeba4542a541f))
* **sync:** carnets synchronisés tracé par tracé ([#361](https://github.com/MrBiggleux/inkoi/issues/361)) ([6048ca8](https://github.com/MrBiggleux/inkoi/commit/6048ca8427d0670803d043477d63f0fac96c8452))
* **sync:** clé du journal verrouillé dans le coffre, copies en conflit lisibles ([#364](https://github.com/MrBiggleux/inkoi/issues/364)) ([98d7872](https://github.com/MrBiggleux/inkoi/commit/98d78720fe73570949fde3c9a0d3a03a17a1bf36))
* **sync:** déplacer ou copier le coffre, sans en créer un nouveau ([#550](https://github.com/MrBiggleux/inkoi/issues/550)) ([196d3dd](https://github.com/MrBiggleux/inkoi/commit/196d3dd023de597770952ea5286521542492236f)), closes [#514](https://github.com/MrBiggleux/inkoi/issues/514)
* **sync:** espaces dans le coffre ([#388](https://github.com/MrBiggleux/inkoi/issues/388)) ([ad5a55e](https://github.com/MrBiggleux/inkoi/commit/ad5a55ec071ab1f64b869ea6d705605ad179f9b9))
* **sync:** format du coffre v2 et documentation ([#269](https://github.com/MrBiggleux/inkoi/issues/269)) ([0d985d8](https://github.com/MrBiggleux/inkoi/commit/0d985d8074568adde0fd339b5dd4b23a14986ba2)), closes [#100](https://github.com/MrBiggleux/inkoi/issues/100)
* **sync:** migration v1 vers v2 sans perte ([#271](https://github.com/MrBiggleux/inkoi/issues/271)) ([34137f5](https://github.com/MrBiggleux/inkoi/commit/34137f56ae5c847c7d8065737de8b70e00648acc)), closes [#102](https://github.com/MrBiggleux/inkoi/issues/102) [#14](https://github.com/MrBiggleux/inkoi/issues/14)
* **sync:** rejoindre un coffre existant en partant de lui ([#412](https://github.com/MrBiggleux/inkoi/issues/412)) ([28940af](https://github.com/MrBiggleux/inkoi/commit/28940af5e434bec784f307082535a203888efd94))
* **sync:** synchroniser les métadonnées des pages ([b9d5edc](https://github.com/MrBiggleux/inkoi/commit/b9d5edc2bf788decae3a10b5f8017bf6a1fb533c))
* **sync:** versions nommées dans le coffre ([#448](https://github.com/MrBiggleux/inkoi/issues/448)) ([d0cd410](https://github.com/MrBiggleux/inkoi/commit/d0cd4102dbf695f3ec3520b0f41754e9ea08bacb))
* **tags:** étiquettes des pages, panneau Étiquettes ([#395](https://github.com/MrBiggleux/inkoi/issues/395)) ([bdc7155](https://github.com/MrBiggleux/inkoi/commit/bdc7155e670d18b3db6bc32ee9607426d8ce4a3b))
* **tasks:** détails des tâches (échéance, rappel, répétition, priorité, indicateur) ([#397](https://github.com/MrBiggleux/inkoi/issues/397)) ([3cdb72b](https://github.com/MrBiggleux/inkoi/commit/3cdb72befb4d9d5f5f12ff54582ca9aa9a732ea7))
* **tasks:** listes du panneau Tâches (aujourd'hui, à venir, indicateur, priorité, répétées, par page) ([#398](https://github.com/MrBiggleux/inkoi/issues/398)) ([9051c20](https://github.com/MrBiggleux/inkoi/commit/9051c2052b3853b826622c2b866c319b374f7fbf))
* **templates:** carnets de lecture et de voyage, notes de réunion, Cornell avec résumé ([#393](https://github.com/MrBiggleux/inkoi/issues/393)) ([0149066](https://github.com/MrBiggleux/inkoi/commit/01490662ae0a43a4d2394d28a3225aeb1157b475)), closes [#118](https://github.com/MrBiggleux/inkoi/issues/118)
* **templates:** livre de recettes, galerie et fiche mise en page ([#394](https://github.com/MrBiggleux/inkoi/issues/394)) ([9dee7e3](https://github.com/MrBiggleux/inkoi/commit/9dee7e391f0a878eb52326bb4bfcf3c2b8fdab98))
* **templates:** modèle « Projet logiciel » ([#424](https://github.com/MrBiggleux/inkoi/issues/424)) ([a3ee07e](https://github.com/MrBiggleux/inkoi/commit/a3ee07ebd4d96703843f41259ae4acdac3128247)), closes [#129](https://github.com/MrBiggleux/inkoi/issues/129)
* **templates:** modèles Roman et Essai ([#385](https://github.com/MrBiggleux/inkoi/issues/385)) ([caf7edc](https://github.com/MrBiggleux/inkoi/commit/caf7edcd6b9346ef9132345be49cfa5680ed62f4))
* **templates:** refonte visuelle des modèles ([#392](https://github.com/MrBiggleux/inkoi/issues/392)) ([0b23a26](https://github.com/MrBiggleux/inkoi/commit/0b23a26b968154097b4ae78872a5bcb219c83145)), closes [#117](https://github.com/MrBiggleux/inkoi/issues/117)
* **ui:** accueil personnel en widgets ([00e8061](https://github.com/MrBiggleux/inkoi/commit/00e80617e6e1623b272815b2ea54b99f78ef280c))
* **ui:** animation d'ouverture d'un carnet ([3e6072d](https://github.com/MrBiggleux/inkoi/commit/3e6072d42cf64cc6b5ddcafb2435f74525f31de8))
* **ui:** animation d'ouverture d'un carnet ([e0eddca](https://github.com/MrBiggleux/inkoi/commit/e0eddcaf94e499c3c4759754c461a210a30e95e1))
* **ui:** arborescence du livre et panneau de mise en page ([#373](https://github.com/MrBiggleux/inkoi/issues/373)) ([bdbd6a1](https://github.com/MrBiggleux/inkoi/commit/bdbd6a124fc63b41520250acd92ff346bf29aaf3))
* **ui:** autocollants, washi tapes et tampons ([#258](https://github.com/MrBiggleux/inkoi/issues/258)) ([bac218f](https://github.com/MrBiggleux/inkoi/commit/bac218f8020cb3e8f5cf3625b116a9c119bc5a76))
* **ui:** bibliothèque de carnets en étagère ([2ea7559](https://github.com/MrBiggleux/inkoi/commit/2ea75598a7dc397604bed9c43122a37d90401bc6))
* **ui:** bibliothèque de carnets en étagère ([16910fe](https://github.com/MrBiggleux/inkoi/commit/16910fef296e3262c68bd273e96b21ab853f56fa)), closes [#84](https://github.com/MrBiggleux/inkoi/issues/84)
* **ui:** comparer deux versions ([#447](https://github.com/MrBiggleux/inkoi/issues/447)) ([769c85d](https://github.com/MrBiggleux/inkoi/commit/769c85df43adfb8fd4680f9a224d1e986979f4ab))
* **ui:** composants Select, Combobox, Modal et confirmation de la suite ([#162](https://github.com/MrBiggleux/inkoi/issues/162)) ([ed58521](https://github.com/MrBiggleux/inkoi/commit/ed585214372a2dcda536a12551b9db17e21554eb)), closes [#69](https://github.com/MrBiggleux/inkoi/issues/69)
* **ui:** connecteurs groupés (configurés, à configurer) et détail repliable ([#195](https://github.com/MrBiggleux/inkoi/issues/195)) ([3f231ee](https://github.com/MrBiggleux/inkoi/commit/3f231ee9b4794c6d7a46e0f65609bbe739b42689))
* **ui:** coque calme, onglets dans la barre de titre et zones sans traits ([#467](https://github.com/MrBiggleux/inkoi/issues/467)) ([6eb6b31](https://github.com/MrBiggleux/inkoi/commit/6eb6b3135cd929fb13522c86e38a375470f06567))
* **ui:** dossiers intelligents ([615691f](https://github.com/MrBiggleux/inkoi/commit/615691f21cd85085dd98ba41028f351d0ceb7b4a))
* **ui:** dossiers intelligents ([17c0ef5](https://github.com/MrBiggleux/inkoi/commit/17c0ef5aa097e1eefc06a4defc395357ad1cebe2)), closes [#99](https://github.com/MrBiggleux/inkoi/issues/99)
* **ui:** dossiers personnalisables ([2ab3a11](https://github.com/MrBiggleux/inkoi/commit/2ab3a111d0ee83effc5973e808a24794e948514b))
* **ui:** dossiers personnalisables ([0bde30d](https://github.com/MrBiggleux/inkoi/commit/0bde30d1daf6f8f46f06f2c2b8a3456e0ebcf6bb))
* **ui:** éditeur de couverture et miniature de la dernière page ([fdee211](https://github.com/MrBiggleux/inkoi/commit/fdee211a69482ecc266f5fcc95d0e8404878f1e6))
* **ui:** éditeur de couverture et miniature de la dernière page ([c5c915b](https://github.com/MrBiggleux/inkoi/commit/c5c915b0cbc2982c1905f60bcb67010beeab480c)), closes [#85](https://github.com/MrBiggleux/inkoi/issues/85)
* **ui:** galerie de styles de page, familles et styles de saison ([#471](https://github.com/MrBiggleux/inkoi/issues/471)) ([18babc2](https://github.com/MrBiggleux/inkoi/commit/18babc228e64675bcd6bd4f3f105029b154f7b12))
* **ui:** hauteur de la couverture et titre sur la couverture ([6900f1e](https://github.com/MrBiggleux/inkoi/commit/6900f1e3c95c1ac68f784a1774de616d27de2346)), closes [#220](https://github.com/MrBiggleux/inkoi/issues/220)
* **ui:** l'interface suit le style de la page ([#466](https://github.com/MrBiggleux/inkoi/issues/466)) ([7bd25a1](https://github.com/MrBiggleux/inkoi/commit/7bd25a10bb4caa8f37b8bf76ba277c8e6b4a2cbe))
* **ui:** listes déroulantes de la suite à la place des onglets dans les réglages ([#182](https://github.com/MrBiggleux/inkoi/issues/182)) ([bc09752](https://github.com/MrBiggleux/inkoi/commit/bc09752222a3d36f7bee8f9f86053a38f7b2a4d2)), closes [#181](https://github.com/MrBiggleux/inkoi/issues/181)
* **ui:** logos officiels de Google Agenda, Notion et des webhooks ([6b8bae9](https://github.com/MrBiggleux/inkoi/commit/6b8bae985330ceefd110f6b6492304000b449db8)), closes [#219](https://github.com/MrBiggleux/inkoi/issues/219)
* **ui:** logos officiels ou icônes colorées des connecteurs ([#180](https://github.com/MrBiggleux/inkoi/issues/180)) ([8eadf5f](https://github.com/MrBiggleux/inkoi/commit/8eadf5f56d638fa13d26c7db6a21e93e5dcd14dd)), closes [#179](https://github.com/MrBiggleux/inkoi/issues/179)
* **ui:** menu contextuel complet de l'arborescence ([#369](https://github.com/MrBiggleux/inkoi/issues/369)) ([85889ed](https://github.com/MrBiggleux/inkoi/commit/85889edd379f16e35775e02dd495f3c31cfad8d1))
* **ui:** migrer les thèmes personnalisés v0.1 et éditeur de couleurs en mode avancé ([b363792](https://github.com/MrBiggleux/inkoi/commit/b363792d2eba8e5f07fb60fb9289165df1d3197d))
* **ui:** migrer les thèmes personnalisés v0.1 et éditeur de couleurs en mode avancé ([#67](https://github.com/MrBiggleux/inkoi/issues/67)) ([66615b9](https://github.com/MrBiggleux/inkoi/commit/66615b9e3cc796c6757a9133560f11f92993fa15))
* **ui:** note rapide depuis l'icône de la zone de notification ([#314](https://github.com/MrBiggleux/inkoi/issues/314)) ([13b2448](https://github.com/MrBiggleux/inkoi/commit/13b2448bb214e19f5ff39970e2a36a0159c152cb)), closes [#298](https://github.com/MrBiggleux/inkoi/issues/298)
* **ui:** nouvelle icône, la carpe koï en ensō sur encre de Chine ([#158](https://github.com/MrBiggleux/inkoi/issues/158)) ([4ff1b06](https://github.com/MrBiggleux/inkoi/commit/4ff1b0686a495e92baf4004c465623abbc4255cc))
* **ui:** ouvrir une page dans un nouvel onglet depuis un lien, la recherche et l'accueil ([#528](https://github.com/MrBiggleux/inkoi/issues/528)) ([289c374](https://github.com/MrBiggleux/inkoi/commit/289c374e5d6f7541959b83adf7ffc99089f53ce5)), closes [#518](https://github.com/MrBiggleux/inkoi/issues/518)
* **ui:** packs de thèmes et de papiers importables et exportables ([#259](https://github.com/MrBiggleux/inkoi/issues/259)) ([eea236e](https://github.com/MrBiggleux/inkoi/commit/eea236e605695fc8fe20a06f5dcdfc78dd4cfd10))
* **ui:** palettes du Bestiaire et contraste élevé qui suit le système ([#159](https://github.com/MrBiggleux/inkoi/issues/159)) ([4955c04](https://github.com/MrBiggleux/inkoi/commit/4955c046c2b070fc1f95ebb79e3237efd292bf70)), closes [#65](https://github.com/MrBiggleux/inkoi/issues/65)
* **ui:** palettes propres à Inkoi, halos et documentation visuelle ([#472](https://github.com/MrBiggleux/inkoi/issues/472)) ([7717979](https://github.com/MrBiggleux/inkoi/commit/7717979ba0dfabf04331819d587200ba62964873))
* **ui:** panneau Apparence pour un carnet, un dossier ou une page ([#256](https://github.com/MrBiggleux/inkoi/issues/256)) ([48c53d7](https://github.com/MrBiggleux/inkoi/commit/48c53d771037b4e2f069eb0565a3e6ce4b36a8b3))
* **ui:** panneau Versions, aperçu et versions nommées ([#445](https://github.com/MrBiggleux/inkoi/issues/445)) ([b176c28](https://github.com/MrBiggleux/inkoi/commit/b176c28fa0c12595d4aea1bff175cdd837cb8e20))
* **ui:** panneaux ancrables et nouvelle coque allégée ([a925244](https://github.com/MrBiggleux/inkoi/commit/a925244717d604e20f8a1cffa8e349c728305218)), closes [#82](https://github.com/MrBiggleux/inkoi/issues/82)
* **ui:** panneaux ancrables et nouvelle coque allégée ([#249](https://github.com/MrBiggleux/inkoi/issues/249)) ([c08c0b9](https://github.com/MrBiggleux/inkoi/commit/c08c0b9436846c07a3df1a985c180ecda99b4748)), closes [#82](https://github.com/MrBiggleux/inkoi/issues/82)
* **ui:** Papeterie adoucie, règles de cohérence visuelle et corrections de comportement ([#462](https://github.com/MrBiggleux/inkoi/issues/462)) ([8817c16](https://github.com/MrBiggleux/inkoi/commit/8817c16deec9c6b25b6d2c41af3fc39283311128))
* **ui:** plusieurs pages ouvertes en onglets ([#313](https://github.com/MrBiggleux/inkoi/issues/313)) ([349b3d6](https://github.com/MrBiggleux/inkoi/commit/349b3d6650bcb9f91e12eef0738603c676c08791)), closes [#292](https://github.com/MrBiggleux/inkoi/issues/292)
* **ui:** polices manuscrites et de journal embarquées ([#257](https://github.com/MrBiggleux/inkoi/issues/257)) ([912bd54](https://github.com/MrBiggleux/inkoi/commit/912bd544bd36dd03288eb644edab440572bd969a))
* **ui:** réglages dans une fenêtre modale redimensionnable ([#177](https://github.com/MrBiggleux/inkoi/issues/177)) ([95bb3eb](https://github.com/MrBiggleux/inkoi/commit/95bb3eb5d4a9520dc02545a5d32d062eed96c2de))
* **ui:** sélecteur d'espace et filtres par espace ([#387](https://github.com/MrBiggleux/inkoi/issues/387)) ([bb143b8](https://github.com/MrBiggleux/inkoi/commit/bb143b8af8b6ef62d8e6c3e216cc45187ae14eb0))
* **ui:** transitions de page, états vides illustrés et micro-animations ([92ed1b5](https://github.com/MrBiggleux/inkoi/commit/92ed1b5c06056063faad8f7779ba66eff74f1f01))
* **ui:** transitions de page, états vides illustrés et micro-animations ([ca17f83](https://github.com/MrBiggleux/inkoi/commit/ca17f83224d5546e322445105727890ab3471434)), closes [#83](https://github.com/MrBiggleux/inkoi/issues/83)
* **voice:** transcrire une note vocale par le fournisseur d'IA ([#338](https://github.com/MrBiggleux/inkoi/issues/338)) ([5d006b0](https://github.com/MrBiggleux/inkoi/commit/5d006b029508f154c3c1ab64aab9866faa3f7428))


### 🐛 Corrections

* **ai:** activer l'IA d'un interrupteur et la retrouver au démarrage ([#304](https://github.com/MrBiggleux/inkoi/issues/304)) ([d021459](https://github.com/MrBiggleux/inkoi/commit/d02145969702f956e116b0941087384c968e6a5c))
* **app:** relecture de la PR 538, ⌘Q, écritures attendues avant de quitter ([#541](https://github.com/MrBiggleux/inkoi/issues/541)) ([f62d496](https://github.com/MrBiggleux/inkoi/commit/f62d4965f2c8c22b05a8c7f10813dd625f3663e3))
* **app:** sous macOS, fermer la fenêtre la cache même sans icône de barre des menus ([#549](https://github.com/MrBiggleux/inkoi/issues/549)) ([fc8d3d0](https://github.com/MrBiggleux/inkoi/commit/fc8d3d0aecad206ebab3c1bd6623e4ce73b80fb8))
* **build:** compiler whisper.cpp sans libclang (liaisons fournies) ([#332](https://github.com/MrBiggleux/inkoi/issues/332)) ([7eb59c0](https://github.com/MrBiggleux/inkoi/commit/7eb59c03170fd527cbad42971c047e4d8b83bc6d))
* **build:** générer les liaisons de whisper.cpp sur chaque machine ([#335](https://github.com/MrBiggleux/inkoi/issues/335)) ([7a8305d](https://github.com/MrBiggleux/inkoi/commit/7a8305d22fe8df2ce4abce3af717b15d35c85a3f))
* **build:** greffons Tauri alignés et script app:build ([#204](https://github.com/MrBiggleux/inkoi/issues/204)) ([cf09a71](https://github.com/MrBiggleux/inkoi/commit/cf09a714820563270a041cad9db9676d2a6ed434))
* **connectors:** réseau local proposé aussi pour Jira et Confluence Cloud (Zscaler) ([74e813f](https://github.com/MrBiggleux/inkoi/commit/74e813f9b10a035cdb6ab118bbe55444483c3aa0))
* **connectors:** réseau local proposé aussi pour Jira et Confluence Cloud (Zscaler) ([317b6d1](https://github.com/MrBiggleux/inkoi/commit/317b6d12ba66b7321e2b9f814759bac4533eba32))
* **core:** l'état Yjs part avec une page supprimée pour de bon, hors synchronisation ([#499](https://github.com/MrBiggleux/inkoi/issues/499)) ([f5b13a2](https://github.com/MrBiggleux/inkoi/commit/f5b13a253fbe0b6128044b8a6471a623d1a31b61))
* **core:** lecture et écriture des réglages par liste de clés autorisées ([#145](https://github.com/MrBiggleux/inkoi/issues/145)) ([56171f6](https://github.com/MrBiggleux/inkoi/commit/56171f6f4752544b1261be429c7e851137617be5)), closes [#52](https://github.com/MrBiggleux/inkoi/issues/52)
* **core:** ne plus remplacer un contenu illisible par null ([7ea8bc1](https://github.com/MrBiggleux/inkoi/commit/7ea8bc17748c4a6234b8894cf4858704ae225366)), closes [#80](https://github.com/MrBiggleux/inkoi/issues/80)
* **core:** sauvegarde avant le rangement des lignes au lancement ([#497](https://github.com/MrBiggleux/inkoi/issues/497)) ([d87178a](https://github.com/MrBiggleux/inkoi/commit/d87178ad07bcd802cc3e9220ca7c5e9529814d6d))
* **core:** write_file n'écrit qu'au chemin choisi dans le dialogue natif ([#144](https://github.com/MrBiggleux/inkoi/issues/144)) ([580cbaa](https://github.com/MrBiggleux/inkoi/commit/580cbaab81bcb8eebec98162a5abe9e58a67925d)), closes [#51](https://github.com/MrBiggleux/inkoi/issues/51)
* **database:** « Nouvelle carte » garde sa hauteur au bas d'une colonne du kanban ([#526](https://github.com/MrBiggleux/inkoi/issues/526)) ([4558689](https://github.com/MrBiggleux/inkoi/commit/4558689ca20d4e77534157f8f26714f4d1dd2a79))
* **database:** barre d'outils d'une base sur deux rangées quand elle manque de place ([#485](https://github.com/MrBiggleux/inkoi/issues/485)) ([bff94cf](https://github.com/MrBiggleux/inkoi/commit/bff94cfd41de268f4b16d458fc5fa2ad4bd3bdc1))
* **database:** barre de défilement horizontale de la table toujours atteignable ([#521](https://github.com/MrBiggleux/inkoi/issues/521)) ([fa55273](https://github.com/MrBiggleux/inkoi/commit/fa552735accba53b01434a9c5fe098eb18fd16d3))
* **database:** barre de défilement horizontale du kanban toujours atteignable ([#524](https://github.com/MrBiggleux/inkoi/issues/524)) ([6830db3](https://github.com/MrBiggleux/inkoi/commit/6830db30b101f435d7752f422241392868753667))
* **database:** contenu d'une ligne vérifié quand il est écrit avec sa base ([#539](https://github.com/MrBiggleux/inkoi/issues/539)) ([5b77a07](https://github.com/MrBiggleux/inkoi/commit/5b77a0747ebf4f33af422dd9be671904c731c549))
* **database:** déplacement d'une image entre contenu et couverture fait par le cœur ([#537](https://github.com/MrBiggleux/inkoi/issues/537)) ([e4f71d7](https://github.com/MrBiggleux/inkoi/commit/e4f71d741c53a59da92005095240eda0a532066c))
* **database:** galerie intégrée qui clignote en changeant de vue ([#346](https://github.com/MrBiggleux/inkoi/issues/346)) ([408aa7c](https://github.com/MrBiggleux/inkoi/commit/408aa7c9fac9b9a268bef4d2e2ba5e67b60a2ba7))
* **database:** la carte garde son image mise en couverture, et le retour vers le contenu est nommé ([#553](https://github.com/MrBiggleux/inkoi/issues/553)) ([f3f045a](https://github.com/MrBiggleux/inkoi/commit/f3f045a9ac31facffde92c9c8bc12ef515b21890))
* **database:** ne plus perdre une saisie en ouvrant une ligne ou en changeant d'onglet ([#501](https://github.com/MrBiggleux/inkoi/issues/501)) ([e3f2310](https://github.com/MrBiggleux/inkoi/commit/e3f2310bd6e8fa5784a3bc5bbd512978f6ee19f0))
* **database:** pied de tableau des calculs aligné sous ses colonnes ([#293](https://github.com/MrBiggleux/inkoi/issues/293)) ([3198425](https://github.com/MrBiggleux/inkoi/commit/31984258d8778169144e89ddd30360c90ac4ca28))
* **decor:** le texte des tampons tient dans leur cadre ([#350](https://github.com/MrBiggleux/inkoi/issues/350)) ([dd11688](https://github.com/MrBiggleux/inkoi/commit/dd11688be4a60c006ea844680efddf8ba4893e54))
* **decor:** marges du sélecteur de décorations ([#349](https://github.com/MrBiggleux/inkoi/issues/349)) ([c7bf8e0](https://github.com/MrBiggleux/inkoi/commit/c7bf8e06a1a51bc08d48fdd4bfee1087c9c5ab2a))
* **editor:** choix d'un bloc à citer au clavier, source lisible en étroit et barre du document sur une ligne ([#463](https://github.com/MrBiggleux/inkoi/issues/463)) ([2e4868c](https://github.com/MrBiggleux/inkoi/commit/2e4868c9d488f9fa067b4c9959a2ad38c8d906f4))
* **editor:** coller sur une sélection quand la barre de mise en forme est affichée ([#294](https://github.com/MrBiggleux/inkoi/issues/294)) ([f5d03e9](https://github.com/MrBiggleux/inkoi/commit/f5d03e9ff62dbdc09c7855655a0158757bcfbcea)), closes [#285](https://github.com/MrBiggleux/inkoi/issues/285)
* **editor:** document fusionné de deux appareils réparé à la lecture ([#534](https://github.com/MrBiggleux/inkoi/issues/534)) ([3884e96](https://github.com/MrBiggleux/inkoi/commit/3884e9696d6aeff2345b0fcb6bb00436c8a42798))
* **editor:** la vue d'une base intégrée dans un document s'affiche comme dans la page de la base ([#484](https://github.com/MrBiggleux/inkoi/issues/484)) ([cb56a97](https://github.com/MrBiggleux/inkoi/commit/cb56a978d715188923adcd73e7869d562ccdf68e))
* **editor:** personnes mentionnées retenues par le moteur ([#552](https://github.com/MrBiggleux/inkoi/issues/552)) ([80352f5](https://github.com/MrBiggleux/inkoi/commit/80352f5b396043af35c31af30318e4ad0c76597d))
* **editor:** relecture de la PR 551, « Annuler » rend exactement l'état d'avant ([#570](https://github.com/MrBiggleux/inkoi/issues/570)) ([93f91d0](https://github.com/MrBiggleux/inkoi/commit/93f91d02bfc76b1a97f2365c57a597b14f6bede2))
* **editor:** relecture du lot R1.3, lignes citées et proposées par « [[ » ([#510](https://github.com/MrBiggleux/inkoi/issues/510)) ([78c8fcd](https://github.com/MrBiggleux/inkoi/commit/78c8fcd6e2fe463fb41be639419a5825f2c8d72a))
* **editor:** réparations sans déplacement, lien sur code gardé, lecture seule vraiment fermée ([#535](https://github.com/MrBiggleux/inkoi/issues/535)) ([cf01de4](https://github.com/MrBiggleux/inkoi/commit/cf01de4d172d94ead642c531a651e3fcd234a338))
* **editor:** zone du dessin à sa hauteur, même déposée depuis le panneau Insérer ([#359](https://github.com/MrBiggleux/inkoi/issues/359)) ([2b2c774](https://github.com/MrBiggleux/inkoi/commit/2b2c774e36d240f87ceda166548a18d0d51e084a))
* **export:** export PDF bloqué par les images PNG transparentes ([#404](https://github.com/MrBiggleux/inkoi/issues/404)) ([eb3b6f3](https://github.com/MrBiggleux/inkoi/commit/eb3b6f3a80d773e008e424ba0645eb6c44fbc750))
* **google-agenda:** lecteur au meilleur accès et identifiants jamais réattribués ([#487](https://github.com/MrBiggleux/inkoi/issues/487)) ([a4d1e6a](https://github.com/MrBiggleux/inkoi/commit/a4d1e6a252b8b17d02465c779c496cebc40ee71a))
* **google-calendar:** garder le compte connecté au redémarrage ([#337](https://github.com/MrBiggleux/inkoi/issues/337)) ([56d31bb](https://github.com/MrBiggleux/inkoi/commit/56d31bbd4cebd73db5a3a5415916bccdf64820ac))
* **home:** restes de la relecture de la PR 531 ([#536](https://github.com/MrBiggleux/inkoi/issues/536)) ([0dff0c9](https://github.com/MrBiggleux/inkoi/commit/0dff0c9ebe2ecf76cde1cf943d56f6af1ab63aca))
* **import:** fidélité de l'import Craft, TextBundle et listes en blocs dépliants ([#396](https://github.com/MrBiggleux/inkoi/issues/396)) ([88a265e](https://github.com/MrBiggleux/inkoi/commit/88a265ebf1cc7ec35f048c6ea92c54816b367eef))
* **import:** relecture de la PR 523, lignes nouvelles et appariement par titre ([#525](https://github.com/MrBiggleux/inkoi/issues/525)) ([41a1482](https://github.com/MrBiggleux/inkoi/commit/41a1482b9b3838dc3ee1aef74738f62134ba9539))
* **ink:** compilation sous Windows (PageObjects.tsx / pageObjects.ts) ([#324](https://github.com/MrBiggleux/inkoi/issues/324)) ([4142e7c](https://github.com/MrBiggleux/inkoi/commit/4142e7cb52bc1cabd60a4d517277ba0c4876c9cb))
* **ink:** le bouton « Décorations » du carnet ouvre de nouveau le sélecteur ([#348](https://github.com/MrBiggleux/inkoi/issues/348)) ([7d2b989](https://github.com/MrBiggleux/inkoi/commit/7d2b9894aa914d2678b55ddfda8c2f7916a3d7b0))
* **journal:** section « Ajouter au journal » du panneau Journal ([#460](https://github.com/MrBiggleux/inkoi/issues/460)) ([c7e05b8](https://github.com/MrBiggleux/inkoi/commit/c7e05b81a0389942317e47c1aad1afc7b4a10946))
* **links:** refuser localhost et les adresses privées pour les aperçus et le webhook ([#146](https://github.com/MrBiggleux/inkoi/issues/146)) ([cd39146](https://github.com/MrBiggleux/inkoi/commit/cd39146b1d1a560d7f932d02c91b59f10d7a1c4d)), closes [#53](https://github.com/MrBiggleux/inkoi/issues/53)
* **manuscrit:** reconnaître les signatures chinoises et compter les idéogrammes ([#515](https://github.com/MrBiggleux/inkoi/issues/515)) ([47c9eec](https://github.com/MrBiggleux/inkoi/commit/47c9eec571079c082c9e35b66e59527ecba49c6c))
* **notion:** arborescence, ordre, icônes, fichiers et vues à l'import ([8addfb3](https://github.com/MrBiggleux/inkoi/commit/8addfb3bac2c18a8251bd83241326ab0ba61e4d6))
* **notion:** arborescence, ordre, icônes, fichiers et vues à l'import ([587e36b](https://github.com/MrBiggleux/inkoi/commit/587e36be94819a1d93b279c1bd79bac6fcbd01ce)), closes [#286](https://github.com/MrBiggleux/inkoi/issues/286)
* **notion:** bases à leur place dans l'arbre d'import, tout cocher et pied ancré ([#327](https://github.com/MrBiggleux/inkoi/issues/327)) ([b13a761](https://github.com/MrBiggleux/inkoi/commit/b13a7612348251ad82d6b133bb58ac901d771212))
* **notion:** import sans doublon quand pages, bases et lignes sont toutes cochées ([#328](https://github.com/MrBiggleux/inkoi/issues/328)) ([1464730](https://github.com/MrBiggleux/inkoi/commit/14647306e9b4e32c039f6b99c31957fe53028d91))
* relecture des PR 510 et 511, « [[ » borné et coches de la vue Tâches sans perte ([#517](https://github.com/MrBiggleux/inkoi/issues/517)) ([3c8544a](https://github.com/MrBiggleux/inkoi/commit/3c8544aa62fdf9d74acef26b6d2702d30b45ff5a))
* **secrets:** ne plus effacer un secret que la session n'a pas pu lire ([#483](https://github.com/MrBiggleux/inkoi/issues/483)) ([9094822](https://github.com/MrBiggleux/inkoi/commit/90948226fadad6024946d3dc7def0038fc3e5748))
* **secrets:** relecture de la PR 542, aucun secret effacé qui revienne ([#546](https://github.com/MrBiggleux/inkoi/issues/546)) ([f6b37e5](https://github.com/MrBiggleux/inkoi/commit/f6b37e5f99651c38ea9b2a716b9086fbfcc564a2))
* **secrets:** une seule demande d'accès au trousseau sous macOS, et signature stable ([#542](https://github.com/MrBiggleux/inkoi/issues/542)) ([972c0f4](https://github.com/MrBiggleux/inkoi/commit/972c0f4a41707964aa872b21e3479ac0acde789e))
* **security:** pièces jointes trompeuses, imports ZIP bornés, coffre et blocs Commande ([#351](https://github.com/MrBiggleux/inkoi/issues/351)) ([51f5856](https://github.com/MrBiggleux/inkoi/commit/51f5856b4eee359d6416abdc2be2ebbb0b387662))
* **settings:** compactage, anomalie signalée et garanties testées (M2.1) ([#519](https://github.com/MrBiggleux/inkoi/issues/519)) ([0a4b311](https://github.com/MrBiggleux/inkoi/commit/0a4b3116b8e09c28793ac5068cb45796f144be8d))
* **settings:** enregistrer les réglages de l'orthographe dans l'application ([#278](https://github.com/MrBiggleux/inkoi/issues/278)) ([0087c96](https://github.com/MrBiggleux/inkoi/commit/0087c96cd6f53843eaa5161d65baec404afdfd77))
* **settings:** relecture du compactage de la base (M2.1) ([#513](https://github.com/MrBiggleux/inkoi/issues/513)) ([ce7ebc9](https://github.com/MrBiggleux/inkoi/commit/ce7ebc9fd384b821829b9fafba193501c4fc9c4b))
* **shell:** arrêter un bloc de commande sans passer par le programme kill ([#573](https://github.com/MrBiggleux/inkoi/issues/573)) ([49faa21](https://github.com/MrBiggleux/inkoi/commit/49faa215712d4ad25c8654986b62fafecf4ab54a))
* **storage:** relecture de la PR 543, aucune pièce jointe citée retirée ni effacée du coffre ([#547](https://github.com/MrBiggleux/inkoi/issues/547)) ([3ef87e3](https://github.com/MrBiggleux/inkoi/commit/3ef87e3870b25ec44fe227e81285176c66c5debf))
* **sync:** dossier du coffre choisi dans le dialogue natif, jamais fourni par l'interface ([#148](https://github.com/MrBiggleux/inkoi/issues/148)) ([b363700](https://github.com/MrBiggleux/inkoi/commit/b363700b63b4bd62811adff90bf44587bfb1b11c)), closes [#147](https://github.com/MrBiggleux/inkoi/issues/147)
* **sync:** relecture de la PR 550, aucune publication perdue en changeant de dossier ([#554](https://github.com/MrBiggleux/inkoi/issues/554)) ([93fd77a](https://github.com/MrBiggleux/inkoi/commit/93fd77a22f93850d39c0cddd7a87aa555fed11bb))
* **tasks:** relecture de la PR 517, attente bornée et doublons de lignes ([#522](https://github.com/MrBiggleux/inkoi/issues/522)) ([288c34f](https://github.com/MrBiggleux/inkoi/commit/288c34f52b1b19a65982aac9a65484ef3da28532))
* **theme:** le thème du profil n'est plus perdu à chaque lancement ([#548](https://github.com/MrBiggleux/inkoi/issues/548)) ([3254a89](https://github.com/MrBiggleux/inkoi/commit/3254a8988d585019d7ca771b30cfc4f7ec257374))
* **theme:** relecture de la PR 548, suivi du système sans écriture et thèmes personnels gardés ([#568](https://github.com/MrBiggleux/inkoi/issues/568)) ([f63c60c](https://github.com/MrBiggleux/inkoi/commit/f63c60c88c520fe652de0a16f6e3287992dc5c17))
* **theme:** thème personnel affiché avec ses couleurs, et relecture de la liste sans écriture ([#574](https://github.com/MrBiggleux/inkoi/issues/574)) ([3e2de50](https://github.com/MrBiggleux/inkoi/commit/3e2de50d41aadf26960712884a70792a52758899))
* **tree:** émoji de page tenu dans sa case sous macOS ([#413](https://github.com/MrBiggleux/inkoi/issues/413)) ([b92d5b4](https://github.com/MrBiggleux/inkoi/commit/b92d5b4e434631407095c51e9edbddaa44c02d67))
* **ui:** barre de titre au doigt, en-tête de page à l'étroit et coque qui ne défile plus ([#468](https://github.com/MrBiggleux/inkoi/issues/468)) ([8d1e8f9](https://github.com/MrBiggleux/inkoi/commit/8d1e8f9da05a22d9afce2de36d0fad0c27acfa1f))
* **ui:** finitions de la coque immersive (focus, tiroirs, seuil de 720 px, pastilles, halos) ([#486](https://github.com/MrBiggleux/inkoi/issues/486)) ([45198c1](https://github.com/MrBiggleux/inkoi/commit/45198c12faf829faf983bd2d14fdee8cf5e113aa))
* **ui:** la page défile de nouveau dans la coque à panneaux ([#273](https://github.com/MrBiggleux/inkoi/issues/273)) ([cbec29c](https://github.com/MrBiggleux/inkoi/commit/cbec29cb46f92682d5bb2f810add6b691d282853))
* **ui:** page vide du démarrage à la luminosité du thème ([#473](https://github.com/MrBiggleux/inkoi/issues/473)) ([7566176](https://github.com/MrBiggleux/inkoi/commit/7566176cfdab3d2596bd16b8e14b269c8ef63c6b))
* **ui:** relecture de la PR 528, onglet neuf, appui long et clavier ([#532](https://github.com/MrBiggleux/inkoi/issues/532)) ([babef26](https://github.com/MrBiggleux/inkoi/commit/babef26885d635d456362de26e2f6c00bf6dff52))
* **ui:** rendre aux lignes de l'arbre des pages leur hauteur ([c76a5d7](https://github.com/MrBiggleux/inkoi/commit/c76a5d79fe280abacd068b770ce2071b2292d2c9))
* **ui:** rendre aux lignes de l'arbre des pages leur hauteur ([f8e8d30](https://github.com/MrBiggleux/inkoi/commit/f8e8d30affb096b0279895c9e9b08a1702f15d93))
* **ui:** titre de page sur plusieurs lignes et styles de l'onglet Format sur une ligne ([#470](https://github.com/MrBiggleux/inkoi/issues/470)) ([adfac55](https://github.com/MrBiggleux/inkoi/commit/adfac5539c0f7f4ff9ea629b31524ef3f82ee644))
* **ui:** un menu, et une fenêtre ouverte depuis un menu, rendent le focus au bouton du menu ([#493](https://github.com/MrBiggleux/inkoi/issues/493)) ([3b55fbb](https://github.com/MrBiggleux/inkoi/commit/3b55fbb4b551c7a065bf6cb3c0588935ac116a1e))
* **ui:** une fenêtre rend le focus quand on la ferme d'un clic sur son fond ([#490](https://github.com/MrBiggleux/inkoi/issues/490)) ([293ab7b](https://github.com/MrBiggleux/inkoi/commit/293ab7bf1ed01a5f665a781103372c791fd83a9b))
* **ui:** valider ou annuler le repositionnement de la couverture ([#478](https://github.com/MrBiggleux/inkoi/issues/478)) ([1f8834e](https://github.com/MrBiggleux/inkoi/commit/1f8834e7c88358c4b5f61c12e35376e9b5e2f389))


### ⚡ Performances

* **core:** données de référence et exemple cargo perf ([#260](https://github.com/MrBiggleux/inkoi/issues/260)) ([2673fbe](https://github.com/MrBiggleux/inkoi/commit/2673fbe5ca22da20be8bc282717296e986c5632f))
* **core:** pool de connexions SQLite et commandes asynchrones ([#262](https://github.com/MrBiggleux/inkoi/issues/262)) ([5b2cf10](https://github.com/MrBiggleux/inkoi/commit/5b2cf1076eaedd11ab1d00e19e558f55cf53b880)), closes [#95](https://github.com/MrBiggleux/inkoi/issues/95)
* **core:** renommer, déplacer et enregistrer sans relire la page entière ([#353](https://github.com/MrBiggleux/inkoi/issues/353)) ([05ee736](https://github.com/MrBiggleux/inkoi/commit/05ee736e37dd68752e314c143d970ec03f999302))
* kanban et arbre des pages virtualisés ([#356](https://github.com/MrBiggleux/inkoi/issues/356)) ([2f808e0](https://github.com/MrBiggleux/inkoi/commit/2f808e0fc7dade9ca50db4dc14750a03fd001516))
* tableau de base virtualisé, lignes et blocs de recherche appariés ([#354](https://github.com/MrBiggleux/inkoi/issues/354)) ([d522d71](https://github.com/MrBiggleux/inkoi/commit/d522d71d93aeacffcbdd0a9e90f9b482e2513194))
* **ui:** palette et « Déplacer » sans calcul une fois fermées, arbre mémoïsé, démarrage allégé ([#352](https://github.com/MrBiggleux/inkoi/issues/352)) ([6397fe1](https://github.com/MrBiggleux/inkoi/commit/6397fe1b6af6fb568eea8a1a27a630b00fcba6ba))


### ♻️ Refonte du code

* **ai:** couche IA reprise du kit du Bestiaire (bestiaire-ai, @bestiaire/ai) ([1a2817c](https://github.com/MrBiggleux/inkoi/commit/1a2817c86d5c56df1252857899be2ef1ff4cc495)), closes [#218](https://github.com/MrBiggleux/inkoi/issues/218)
* connecteurs et IA repris du kit du Bestiaire ([#221](https://github.com/MrBiggleux/inkoi/issues/221)) ([cad78a6](https://github.com/MrBiggleux/inkoi/commit/cad78a6015d9a9ed7c2230da8b3e19ae20e50da2))
* **connectors:** Jira, Confluence et webhooks repris du kit du Bestiaire ([a7a2fc0](https://github.com/MrBiggleux/inkoi/commit/a7a2fc0ab71842121fad9a91c5e545dc64d89841)), closes [#217](https://github.com/MrBiggleux/inkoi/issues/217)
* contrat src/lib/backend unique et erreurs structurées ([#153](https://github.com/MrBiggleux/inkoi/issues/153)) ([234d50c](https://github.com/MrBiggleux/inkoi/commit/234d50ca2b286e13981a2d95d5a25f1e50767fac))
* respecter les règles React Compiler de react-hooks 7 ([f6ae728](https://github.com/MrBiggleux/inkoi/commit/f6ae7281067d747b21c7688fa561c8819754ea23))
* respecter les règles React Compiler de react-hooks 7 ([#149](https://github.com/MrBiggleux/inkoi/issues/149)) ([2ed3a11](https://github.com/MrBiggleux/inkoi/commit/2ed3a1157fea8f06f664de2c935c603f7d147607))
* **ui:** supprimer les couleurs en dur ([#160](https://github.com/MrBiggleux/inkoi/issues/160)) ([fe382c6](https://github.com/MrBiggleux/inkoi/commit/fe382c6b56d89c774b50b484a557eb900ec42e47)), closes [#66](https://github.com/MrBiggleux/inkoi/issues/66)


### 📚 Documentation

* **adr:** ADR 0017 des espaces proposé, ADR 0016 accepté ([#367](https://github.com/MrBiggleux/inkoi/issues/367)) ([10b5fab](https://github.com/MrBiggleux/inkoi/commit/10b5fabfc7beee314671f4b630be939663c40b65))
* **adr:** ADR 0018 accepté ([#441](https://github.com/MrBiggleux/inkoi/issues/441)) ([a7c6618](https://github.com/MrBiggleux/inkoi/commit/a7c66182f584eb3312de733a1fbcf91f6570c1bd))
* **adr:** ADR 0019 « Coque immersive » accepté et épique I1 au backlog ([#464](https://github.com/MrBiggleux/inkoi/issues/464)) ([bc6093a](https://github.com/MrBiggleux/inkoi/commit/bc6093ade80a350e2ec287b5ef3be858d9e1a5df))
* **adr:** ADR 0020 « Images en pièces jointes » accepté et épique M1 au backlog ([34cfd79](https://github.com/MrBiggleux/inkoi/commit/34cfd7970066d39be4900c4e824151481f4255f7))
* **adr:** ADR 0020 complété, lecture seule sur une ancienne version et lot M1.6 au backlog ([#489](https://github.com/MrBiggleux/inkoi/issues/489)) ([3fb248d](https://github.com/MrBiggleux/inkoi/commit/3fb248d73b3acbb52a4cdf7fc71218fbbcdddf93))
* **adr:** ADR 0021 « Une ligne s'ouvre comme une page » accepté et épique R1 au backlog ([3813404](https://github.com/MrBiggleux/inkoi/commit/3813404ee578ae2b6e1fd8e9384328548b9ac6eb))
* **adr:** ADR 0021 « Une ligne s'ouvre comme une page » accepté et épique R1 au backlog ([e9cd657](https://github.com/MrBiggleux/inkoi/commit/e9cd65736f603b1c6668c14d8e5d13bf58d8e56e))
* **adr:** ADR 0021 complété, la couverture d'une ligne garde `cover` en chaîne ([#494](https://github.com/MrBiggleux/inkoi/issues/494)) ([c039790](https://github.com/MrBiggleux/inkoi/commit/c039790dc103ee9761fb8c7d8618ffbca7d01255))
* **adr:** historique des versions des pages, ADR 0018 proposé et épique V1 ([#439](https://github.com/MrBiggleux/inkoi/issues/439)) ([e685df7](https://github.com/MrBiggleux/inkoi/commit/e685df741b10066e61900b56e0cd291ed8fb01c8))
* **adr:** projets Livre, ADR 0016 proposé et épique L1 ([#355](https://github.com/MrBiggleux/inkoi/issues/355)) ([d2b1fec](https://github.com/MrBiggleux/inkoi/commit/d2b1fec1f89189b087e2869a107849fd1d080951))
* **backlog:** épique Q1 « Capture d'idées » et ses cinq tickets ([#465](https://github.com/MrBiggleux/inkoi/issues/465)) ([7c42581](https://github.com/MrBiggleux/inkoi/commit/7c42581cb36b91e994c63d26a892773d8d3923aa))
* **backlog:** le livre de recettes en PDF dépend de l'export PDF du livre ([#360](https://github.com/MrBiggleux/inkoi/issues/360)) ([b34496b](https://github.com/MrBiggleux/inkoi/commit/b34496b4bc6c50991125e8562f67604e7296e5bf))
* **backlog:** livre de recettes, cinq issues dans l'épique D7 ([#357](https://github.com/MrBiggleux/inkoi/issues/357)) ([afaed3f](https://github.com/MrBiggleux/inkoi/commit/afaed3f725248003616f4404919c184c8a9ac2fe))
* **react:** un essai fait avancer le temps au lieu de parier sur l'horloge ([#571](https://github.com/MrBiggleux/inkoi/issues/571)) ([02a2986](https://github.com/MrBiggleux/inkoi/commit/02a2986cd6fa43fe0da88657c8fdf0bf073319a6))
* squash pour une PR seule, merge commit pour une pile ou une intégration ([56d39ad](https://github.com/MrBiggleux/inkoi/commit/56d39ad0c97754a1aa4607aab5973e7a1b27e3a7))
* **transcription:** CMake 4.2 requis avec Visual Studio 2026 ([#334](https://github.com/MrBiggleux/inkoi/issues/334)) ([e6920bf](https://github.com/MrBiggleux/inkoi/commit/e6920bffff37bb34b50ca5e8f0134e3110887f1e))
* **transcription:** désigner un libclang complet sous Windows ([#341](https://github.com/MrBiggleux/inkoi/issues/341)) ([4d661c3](https://github.com/MrBiggleux/inkoi/commit/4d661c3795e0655ab9962211ee4b2c907f26e167))
* **transcription:** effacer les liaisons de whisper.cpp gardées en cache ([#339](https://github.com/MrBiggleux/inkoi/issues/339)) ([f52b2e9](https://github.com/MrBiggleux/inkoi/commit/f52b2e950b8ead6b039acdffb9af4972587be39d))


### 📦 Build et dépendances

* **kit:** sous-module monté sur main du kit (bestiaire[#24](https://github.com/MrBiggleux/inkoi/issues/24) fusionnée) ([#434](https://github.com/MrBiggleux/inkoi/issues/434)) ([f4251f7](https://github.com/MrBiggleux/inkoi/commit/f4251f70d8daaac46b22c4e3b849ab35d3001675))
* passage à npm, ESLint et Prettier de la suite ([#150](https://github.com/MrBiggleux/inkoi/issues/150)) ([3baa15a](https://github.com/MrBiggleux/inkoi/commit/3baa15af1452184a9aea372a5d17739116d7a2d5))
* publication locale commune à la suite et signature des mises à jour ([#156](https://github.com/MrBiggleux/inkoi/issues/156)) ([48d0c31](https://github.com/MrBiggleux/inkoi/commit/48d0c3125750048adbafb6520e269eda7aede502)), closes [#57](https://github.com/MrBiggleux/inkoi/issues/57)
* **publication:** script de publication commun à toute la suite ([#453](https://github.com/MrBiggleux/inkoi/issues/453)) ([ea53346](https://github.com/MrBiggleux/inkoi/commit/ea53346e78cb6fd2001fdd5785f882458714045b))
* release-please et CHANGELOG en français ([#152](https://github.com/MrBiggleux/inkoi/issues/152)) ([b18e065](https://github.com/MrBiggleux/inkoi/commit/b18e06566c1360fac54e800c1124b1530e16af90)), closes [#56](https://github.com/MrBiggleux/inkoi/issues/56)
* **windows:** script de compilation avec la transcription locale ([#381](https://github.com/MrBiggleux/inkoi/issues/381)) ([31408aa](https://github.com/MrBiggleux/inkoi/commit/31408aa4d5add15fc4a5b7c3a5e5f1dd806ff499))
