# 0019. Coque immersive : l'interface suit la page

- Statut : **accepté** (29 novembre 2026 ; proposé le même jour).
- Épique : I1 « Coque immersive » (`scripts/github/backlog.mjs`, [ROADMAP](../ROADMAP.md)).
- Modifie : l'ADR [0010](0010-themes-et-apparence.md) (couche 1, palettes), la disposition par défaut de
  l'ADR [0013](0013-panneaux-ancrables.md), [DESIGN](../DESIGN.md) §2 et §3, [UI](../UI.md) §3 et §7.
- Maquette : canvas « Coque immersive Inkoi », deux planches (coque interactive, galerie de styles) :
  <https://claude.ai/artifact/TVBhNEFov3CaFFXDitVVxw> (lien privé de l'auteur).

## Constat

L'auteur trouve que l'interface donne « l'impression d'avoir un Visual Studio pour écrire des notes »
(29 novembre 2026). Il veut des couleurs élégantes, des rondeurs, des dégradés, une application où l'on
puisse « se perdre », et accepte qu'Inkoi **s'éloigne du thème commun du Bestiaire**.

Ce que le code fait aujourd'hui :

| Élément                   | État actuel                                                                                      | Où                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------- |
| Barres au-dessus du texte | Trois : barre de titre (44 px), onglets, barre du document, qui passe sur deux lignes à 1 280 px | `base.css:13`, `editor.css:2062`       |
| Séparation des zones      | Un trait entre chaque zone du dock et sous chaque barre                                          | `src/bestiaire/dock.css:56-64`, `:110` |
| Panneau de droite         | Un groupe de neuf panneaux, replié ; l'Apparence est le sixième                                  | `src/store/layout.ts:43-67`            |
| Arbre des pages           | Lignes de 30 px                                                                                  | `shell.css:270`                        |
| Apparence d'une page      | Riche (police, papier, accent, fond, feuille, arrière-plan, séparateur), mais limitée à la page  | `src/features/appearance/model.ts`     |
| Styles prêts à l'emploi   | Sept préréglages, dix arrière-plans                                                              | `LOOK_PRESETS`, `PAGE_BACKDROPS`       |

L'apparence par objet de l'ADR 0010 s'arrête donc au conteneur de la page : autour d'une page bleue ou
sombre, la barre latérale, les onglets et les panneaux gardent la palette de l'application.

Deux applications étudiées le 29 novembre 2026 font autrement :

- **Craft** a un réglage « Utiliser le style de document pour l'application » : les couleurs du texte et
  de l'arrière-plan du document ouvert s'appliquent à toute l'interface. Il n'a aucune barre de mise en forme
  permanente : quatre onglets à droite (Insérer, Format, Style, Informations) et les commandes « / ». Sa
  galerie compte plus de cent styles, ceux de saison en tête.
- **PrivacyNotes** apparie un thème clair et un thème sombre, permet un thème par espace et partage un
  thème par un code à coller.

Contraintes qui s'appliquent (CLAUDE.md, ADR 0001, 0007, 0010, 0013, UI §1 à §5) :

- **accessibilité** : texte à 4,5:1 sur ses fonds (7:1 en contraste élevé), tests de `themes.test.ts` et
  de `contentColors.test.ts` ; en contraste élevé ou en couleurs forcées, l'apparence par objet est ignorée ;
- **aucune couleur en dur** hors de `themes.css` et de `contentColors.ts` ;
- **cohérence** : les comptes de `consistency.test.ts` ne peuvent que baisser ;
- **performances** : une animation ne retarde jamais le contenu ;
- **pas de régression** : les panneaux ancrables, le mode focus et le CSS libre du README restent ;
- **kit** : `src/bestiaire/` ne dépend de rien d'autre dans Inkoi.

## Options

|                          | A. Retouches                   | B. Coque immersive                                       | C. Nouvelle coque sans dock          |
| ------------------------ | ------------------------------ | -------------------------------------------------------- | ------------------------------------ |
| L'interface suit la page | Non                            | Oui, par un réglage activé par défaut                    | Oui                                  |
| Barre de mise en forme   | Reste, sur une ligne           | Masquée par défaut, rétablie par une option              | Supprimée                            |
| Panneaux ancrables       | Inchangés                      | Conservés ; seule la disposition par défaut change       | Retirés : régression du README       |
| Écart avec le Bestiaire  | Aucun                          | Palettes et coque propres à Inkoi ; jetons et kit gardés | Fort : le dock partagé est abandonné |
| Risque de régression     | Faible                         | Moyen, limité au CSS de la coque                         | Élevé                                |
| Répond à la demande      | Non : l'ossature reste la même | Oui                                                      | Oui                                  |

## Décision : option B

### 1. L'interface suit la page

- Quand la page ouverte a une apparence, la coque en reprend les couleurs : barre latérale, onglets,
  panneaux et barre de titre.
- Ces couleurs sont des **variables locales posées sur le conteneur de la coque (`.app`), jamais sur
  `:root`**, comme l'apparence par objet de l'ADR 0010. Les fenêtres modales et les réglages gardent la
  palette de l'application.
- Elles ne sont pas calculées à la volée : chaque arrière-plan et chaque fond de page déclare, dans
  `contentColors.ts`, sa **teinte de coque** en clair et en sombre (une couleur unie, même pour un
  dégradé), avec le texte, le texte atténué et l'accent posés dessus. `contentColors.test.ts` vérifie
  chaque paire aux seuils de `themes.test.ts`.
- Un réglage global « L'interface suit la page » (Réglages › Apparence, repris dans l'onglet Style)
  l'active ou la coupe. Coupé, la coque garde la palette de l'application et la page garde son style.
- **Contraste élevé et couleurs forcées** : ignoré, comme le reste de l'apparence par objet.
- Une page sans apparence, l'Accueil et la Bibliothèque gardent la palette de l'application.
- Le changement de teinte dure au plus `var(--motion-duration)` et ne retarde pas le contenu.

### 2. Une coque plus calme

- **Une seule barre** : les onglets montent dans la barre de titre. Le fil d'Ariane passe dans l'en-tête
  de la page.
- **Plus de traits entre les zones** : elles se distinguent par leur teinte. Le contenu est une surface
  arrondie (multiple de `var(--radius)`) posée dans la fenêtre.
- **Barre de mise en forme masquée par défaut.** La barre flottante sur la sélection
  (`floatingMenu.tsx`), les commandes « / » et l'onglet Format la remplacent. Une option « Afficher la
  barre de mise en forme » la rétablit. Les compteurs (mots, signes, temps de lecture) vont dans l'onglet
  Infos.
- **Panneau de droite à quatre onglets par défaut** : Insérer, Format, Style (l'actuel panneau
  Apparence) et Infos (sommaire, rétroliens, étiquettes, versions). Les autres panneaux restent dans le
  menu Panneaux. Le dock de l'ADR 0013 est conservé : seule `DEFAULT_DOCKING` change, et une disposition
  déjà personnalisée n'est pas touchée.
- **Zones de clic** : lignes de l'arbre et commandes de la coque à `var(--control-h)` au moins, 44 px au
  toucher.

### 3. Palettes propres à Inkoi

- Les noms de jetons de la suite (`--bg`, `--bg-elev`, `--text`, `--accent`…), `themes.css` comme source
  unique et le kit `src/bestiaire/` ne changent pas.
- La liste des palettes n'est plus tenue à la famille du Bestiaire : Inkoi peut livrer ses propres
  paires claire et sombre, plus chaleureuses. Le test qui fige les accents (`themes.test.ts`) est mis à
  jour dans la même PR que la palette par défaut.
- **Halos** : deux dégradés radiaux discrets, dérivés de l'accent, sur le fond de l'application. Ils
  sont déclarés dans `themes.css`, absents en contraste élevé, et un réglage de « Formes » les coupe.

### 4. Galerie de styles

- `LOOK_PRESETS` passe de sept à une vingtaine de styles, en quatre familles : saisons et fêtes, clairs,
  sombres, matières.
- Les styles de saison passent en tête selon la date, par une fonction pure et testée.
- Les arrière-plans à motif (lumières, neige, confettis, kraft, lin) sont des dégradés CSS, sans image.
  Ils sont déclarés dans `contentColors.ts` avec leurs variantes claire et sombre.
- Chaque vignette montre une petite feuille sur son arrière-plan, avec la police et le séparateur du
  style.
- Les noms sont traduits dans les trois langues. Aucune migration : une apparence enregistrée reste
  valide.

### 5. Ce qui ne change pas

Le contraste élevé, les thèmes personnels et les packs, le CSS libre, le mode focus, les panneaux
ancrables, les raccourcis, les règles de performance et toutes les fonctions du README.

## Conséquences

- L'ADR 0010 et l'ADR 0013 portent une note « modifié par 0019 ». DESIGN §2 et §3, UI §3 et §7 et la
  section « Cohérence visuelle » de CLAUDE.md sont réécrits avec le lot 5, quand la coque est livrée :
  d'ici là, ils décrivent l'interface en place. **Fait au lot 5.**
- `src/bestiaire/dock.css` reste générique : ses traits passent par une variable que la coque d'Inkoi
  règle, sans règle propre à Inkoi dans le kit.
- Les feuilles touchées (`shell.css`, `editor.css`, `dock.css`) voient leur compte baisser dans
  `consistency.baseline.json`.
- Chaque lot est rendu avec ses captures à 1 280 px et à 390 px, en clair et en sombre (UI §5).
- Hors périmètre : la mise en page façon Publisher (vue paginée, habillage d'image, zones de texte) et
  la fidélité de l'import Craft, qui feront l'objet de décisions ou de tickets à part.

## Découpage

Une PR par lot, réunies dans une branche d'intégration. Les tickets sont dans
`scripts/github/backlog.mjs` et dans la ROADMAP (épique I1).

1. **I1.1** Teintes de coque locales et réglage « L'interface suit la page », sans changer la disposition.
2. **I1.2** Coque calme : barre de titre et onglets fusionnés, traits remplacés par des teintes, surface
   de contenu arrondie.
3. **I1.3** Barre de mise en forme en option et panneau de droite à quatre onglets.
4. **I1.4** Galerie de styles : préréglages, familles, ordre de saison, vignettes.
5. **I1.5** Palettes propres à Inkoi, halos, mise à jour de DESIGN et de UI.

## Décisions prises à l'acceptation

L'auteur a accepté l'ADR le 29 novembre 2026 avec les réponses proposées aux questions restées ouvertes.

1. « L'interface suit la page » est **activé par défaut**.
2. La barre de mise en forme est **masquée pour tous**, avec une option pour la rétablir.
3. **Papeterie reste la palette par défaut** pendant les lots 1 à 4.
   - **Tranché au lot 5**, à la relecture de sa PR : **Koï**, l'une des trois paires propres à Inkoi (Koï et Koï de
     nuit, Pivoine et Figue, Nénuphar et Étang), devient la palette d'un **profil neuf**. Un profil qui a déjà servi
     garde son thème, Papeterie comprise s'il ne l'avait jamais changée : une mise à jour ne change pas ses couleurs.
     Détail dans [ARCHITECTURE](../ARCHITECTURE.md), « Personnalisation de l'interface », et dans [UI](../UI.md) §7.
   - **Halos** (§3), précisé au même lot : l'accent est fondu dans un voile avant d'être posé, et une coque teintée
     par sa page a des halos plus pâles, pour tenir les seuils de contraste là où le halo est entier
     (`halos.test.ts`).
4. Styles toujours sombres (« Minuit », « Soir de fête ») sous un thème clair : la coque doit porter un
   `data-kind` local pour que les jetons dérivés suivent. Les règles de `themes.css` ciblent l'attribut
   sans le lier à `<html>`, ce qui devrait le permettre. **Reste à vérifier au lot 1** ; si ce n'est pas
   possible, ces styles ne teintent la coque que sous un thème sombre.
   - **Vérifié au lot 1** : `data-kind` seul ne suffit pas, les états et la coloration du code venant de
     `data-palette`.
   - **Tranché au lot 4** : un style toujours sombre porte un réglage `mood` ; sous un thème clair, la page, et
     la coque quand elle la suit, portent localement `data-kind` **et la palette associée** à celle du thème
     (`pair`). Tous les jetons suivent, aux contrastes déjà testés. Rien en contraste élevé. Limite acceptée :
     les couleurs personnalisées d'un thème ne valent que pour sa famille, la page assombrie prend la palette
     associée telle quelle. Détail dans [ARCHITECTURE](../ARCHITECTURE.md), « Style toujours sombre ».
5. Avec une image en arrière-plan, **la coque garde la palette de l'application**.
