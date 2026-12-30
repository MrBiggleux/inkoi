# Règles d'interface : cohérence visuelle

> Complète [DESIGN.md](DESIGN.md) (direction visuelle), l'[ADR 0010](adr/0010-themes-et-apparence.md) (palettes) et
> l'[ADR 0019](adr/0019-coque-immersive.md) (coque immersive). DESIGN dit **à quoi** l'application doit ressembler ;
> ce document dit **avec quelles valeurs** on l'écrit, pour que deux écrans faits à deux moments restent de la même
> famille. Écrit après l'audit du 27 novembre 2026 (§6) ; §3 et §7 réécrits le 29 novembre 2026, la coque immersive
> livrée.

Le thème est un contrat avec l'utilisateur : il règle les arrondis, l'épaisseur des bordures, la densité, la vitesse
des animations et la taille du texte. **Une valeur écrite en dur dans une feuille de style casse ce contrat** : la
carte ne suit plus le réglage, et l'écran dérive de ses voisins. D'où une règle unique : _une valeur vient du système,
ou elle a une raison écrite à côté d'elle_.

## 1. Les valeurs du système

| Quoi              | Valeurs permises                                                                                                                              | Jamais                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Couleur           | jetons de `styles/themes.css` (CLAUDE.md, « Couleurs »)                                                                                       | couleur en dur                                  |
| Taille de texte   | `0.6875` · `0.75` · `0.8125` · `0.875` · `0.9375` · `1` · `1.125` · `1.25` · `1.5` · `1.875` · `2.25` rem                                     | `0.8rem`, `0.85rem`, `0.72rem`… ; `px`          |
| Graisse           | `400` · `500` · `600` · `700` · `var(--heading-weight)`                                                                                       | `550`, `650`                                    |
| Arrondi           | `var(--radius)` · `var(--radius-sm)` · `calc(var(--radius) * n)` · `999px` (pastille) · `50%` (rond) · 2 px au plus (trait, barre de progrès) | `6px`, `8px`, `10px`, `14px`…                   |
| Bordure           | `var(--border-line)` · `var(--border-width) solid var(--border-strong)`                                                                       | `1px solid var(--border)`                       |
| Ombre             | `var(--shadow-sm)` · `var(--shadow-md)` · `var(--shadow-lg)` · `var(--shadow)` ; anneau de focus `0 0 0 3px var(--accent-soft)`               | ombre composée à la main                        |
| Durée             | `var(--motion-duration)` (et `calc(var(--motion-duration) * n)`) avec `var(--ease)`                                                           | `0.15s`, `150ms`, `0.2s ease`                   |
| Espacement        | `2` · `4` · `6` · `8` · `10` · `12` · `16` · `20` · `24` · `32` · `40` · `48` px                                                              | `5`, `7`, `9`, `14`, `18` px                    |
| Gouttière de page | multiples de `var(--space)` (réglage « Densité ») : `calc(var(--space) * 4)` sur les côtés                                                    | `28px clamp(16px, 4vw, 56px)` propre à un écran |

Ordre d'empilement (`z-index`), sans variable mais à garder : dans la page, la poignée de bloc à `3`, la barre de
la sélection et les panneaux flottants de l'éditeur (relecture) à `5` ; le volet à `34` et `35`, les fenêtres à `60`,
les menus et popovers à `80`, les messages à `90`. Un nouvel élément prend le rang de ses voisins, pas un nombre à lui.

Repères de taille : `0.6875` compteurs et sur-titres · `0.75` texte secondaire · `0.8125` texte de l'interface (celui
de `body`) · `0.875` titre d'une carte ou d'un widget · `1` titre d'une section · `2.25` titre d'un écran. Le contenu
des pages (éditeur, lecteur) a sa propre échelle, en `em` et `var(--font-size-base)`.

Exceptions admises, à commenter sur place : le dessin d'un **objet** (tranche d'un livre, onglet d'une pochette,
washi) et une animation **infinie** (attente, pulsation), qui ne suit pas le réglage de vitesse.

## 2. Les composants existants d'abord

Avant d'écrire une classe, chercher la sienne dans `styles/base.css` et `src/bestiaire/` :

| Besoin                | À utiliser                                                              | Hauteur |
| --------------------- | ----------------------------------------------------------------------- | ------: |
| Bouton avec texte     | `.btn` (`.primary`, `.ghost`, `.danger`) ; `.btn.small` en barre dense  | 32 / 28 |
| Bouton d'icône        | `.icon-btn` ; `.icon-btn.small` dans une ligne de liste                 | 32 / 24 |
| Champ, liste          | `.input`, `Select` / `Combobox` (`src/bestiaire/Select.tsx`)            |      32 |
| Choix exclusif        | `.segmented`                                                            |      32 |
| Filtre, bascule       | `.chip` (`.on`)                                                         |      26 |
| Étiquette de donnée   | `.tag[data-color]`                                                      |      22 |
| Interrupteur          | `.switch`                                                               |      18 |
| Menu, popover         | `Menu` (`src/bestiaire/Menu.tsx`), `.popover`, `.menu-item`, `MenuList` |       — |
| Fenêtre, confirmation | `Modal`, `askConfirm`                                                   |       — |
| Réglage en ligne      | `.section`, `.setting`, `.field`                                        |       — |
| Section d'un panneau  | `.panel-heading` (titre), `.panel-action` (icône, titre, précision)     |      44 |

- **Pas de nouvelle hauteur de commande.** L'audit relevait des barres mêlant 22, 23, 26, 28, 30, 32, 34, 35 et 36 px
  selon l'écran : c'est ce qui donne l'impression de commandes mal alignées. Une commande prend `var(--control-h)`
  (32 px), `var(--control-h-sm)` (28 px) en barre dense, et 44 px au doigt (`@media (pointer: coarse)`). Ces deux
  jetons sont dans `styles/base.css` : une hauteur écrite en `px` sur un bouton ou un champ est un écart.
- **Une variante est une classe modificatrice**, pas une copie : `.btn.small`, pas `.project-status-btn` avec ses
  propres hauteur, arrondi et anneau de focus.
- **Un seul bouton `.primary` par zone** ; les autres actions sont `.ghost` ou neutres.
- **Un champ natif garde l'apparence du système** : `<select>` est déjà interdit ; `<input type="date">` reste
  toléré faute de sélecteur de date commun, avec la classe `.input` et sans style propre à l'écran.

## 3. Les motifs d'écran

### La coque

La fenêtre est un fond (`.app`) sur lequel sont posées des **zones** (barre de titre, panneaux, barre du document) et
une **surface de contenu** (`.main`). Tout est dans `styles/shell.css`.

- **Zone de la coque.** Pas de fond à elle, pas de trait : `background: transparent`, `border: var(--zone-line)`
  (transparent, il garde sa place et redevient `--border-line` en contraste élevé). Jamais `--border-line` ni
  `background: var(--bg-elev)` sur une zone : le premier ramène les traits, le second recouvre les halos et la teinte
  de la page. Seule exception : un panneau ouvert en tiroir par-dessus la page (écran étroit) garde son fond.
- **Fond de la fenêtre.** `var(--shell-elev, var(--bg-elev))` sous `var(--halos)`. Rien d'autre ne peint ce fond.
- **Surface de contenu.** `background: var(--bg)`, `border-radius: calc(var(--radius) * 1.5)`, gouttière
  `var(--shell-gutter)` (un multiple de `--space`). Une vue plein écran (accueil, bibliothèque, GitHub) est rendue
  dedans, sans arrondi ni gouttière à elle.
- **Une seule barre.** La barre de titre porte les onglets des pages. Une page n'ajoute pas de barre au-dessus de
  son contenu : ses commandes vont dans son en-tête, dans le menu de la page, dans un onglet du panneau de droite ou
  dans la palette. La barre de mise en forme du document est une option, masquée par défaut.
- **Panneau de droite.** Quatre onglets par défaut (Insérer, Format, Style, Infos), en sélecteur segmenté : piste
  `--bg-elev-2`, onglet affiché `--bg`, réglés par les variables du kit (`--dock-tab-*`, `--dock-tabs-*`) sur
  `.app .dock-right`. Aucune règle propre à Inkoi dans `src/bestiaire/dock.css`. Un nouveau panneau s'ajoute au menu
  Panneaux, fermé par défaut, pas aux quatre onglets.
- **Teinte de la page.** Quand la page ouverte teinte la coque, les zones redéfinissent les jetons de la palette
  (`--bg`, `--text`, `--accent`…) : une zone écrite avec les jetons suit sans règle de plus. `.app` ne porte que les
  variables `--shell-*` ; un jeton composé à partir d'un autre (`--border-line`, `--accent-soft`) se recompose dans la
  zone. Une nouvelle zone s'ajoute à la liste `:is(.titlebar, .dock, .doc-toolbar-slot)`.
- **Halos.** Déclarés dans `themes.css`, jamais redessinés ailleurs. Un élément de la coque qui a besoin d'un fond
  opaque (champ, onglet affiché, ligne survolée) prend un jeton de fond ; il ne « perce » pas le halo par un dégradé
  à lui.
- **Hauteurs.** Lignes de l'arbre et commandes de la coque à `var(--control-h)` au moins, 44 px au doigt.
- **Volet.** Un volet ouvert par-dessus la page (ligne d'une base, `.drawer`) se pose sur la surface de contenu,
  pas sur la fenêtre : il est rendu dans `.main`, son voile ne couvre que la page, et la barre de titre, les onglets
  et le panneau de droite restent utilisables. Il passe sous les fenêtres et les menus (ordre d'empilement 34 et
  35). Seul l'écran étroit, où les panneaux sont eux-mêmes des tiroirs, lui donne toute la fenêtre.

### Dans la page

- **Carte.** `border: var(--border-line)`, `border-radius: var(--radius)`, `background: var(--bg-elev)`. Trois
  niveaux, pas plus : à plat (contenu posé dans la page), `--shadow-sm` (carte que l'on déplace ou que l'on ouvre :
  kanban, widget, galerie), `--shadow` (flottant : popover, fenêtre). Marge intérieure `12px 16px` ; `10px 12px` pour
  une carte compacte dans une liste. Dans les palettes claires d'Inkoi et dans Papeterie, la bordure est pâle : c'est
  l'ombre qui porte la carte.
- **Barre d'outils d'une vue.** Reprendre celle d'un écran du même genre (`.db-toolbar` pour une vue de données,
  `.doc-bar` pour un éditeur) : vues ou outils à gauche, actions à droite, une ligne. Pas de sixième modèle. Ce qui ne
  tient pas sur une ligne à 1 100 px passe dans un menu « … », il ne passe pas à la ligne. Seule exception, la barre
  d'une base (`.db-toolbar`), qui a des onglets en nombre libre : réglée sur sa propre largeur (requête de conteneur),
  elle met ses onglets au-dessus et ses actions dessous quand ils ne tiennent pas côte à côte, panneaux ouverts ou
  écran étroit.
- **Bloc d'un document qui montre une autre page** (tableau blanc cité, `.wb-view`, ADR 0023 § 8). Une carte à
  l'arrondi du système, une ligne d'en-tête (titre de la page citée, qui l'ouvre ; à droite, ce que l'on montre
  dans un `Select`, puis « Changer » en `.icon-btn`), l'aperçu dessous. Quand rien ne peut être montré, une
  phrase prend la place de l'aperçu : le bloc ne disparaît pas et ne change pas de forme. La place de l'aperçu
  est réservée par ses proportions avant qu'il soit lu, et bornée en hauteur (`min(70vh, 30rem)`). La carte écrit
  dans la police de l'interface, pas dans celle du document. Modèle : `whiteboardBlock.css`.
- **Commandes posées sur un canevas.** Un canevas qui occupe la page (tableau blanc, ADR 0023 § 7) porte ses
  commandes sur lui, pas dans une barre au-dessus : outils en bas au centre, zoom en bas à droite, à 16 px du bord,
  en `.icon-btn` et `.segmented`, portés par `--shadow-md`. Les réglages d'un outil s'ouvrent en popover depuis
  l'outil. Les replis (outils à gauche, zoom au-dessus) se règlent sur la largeur du canevas, pas sur celle de
  la fenêtre (un panneau ouvert le réduit autant), et sur les largeurs mesurées des commandes : pas de seuil écrit
  dans la feuille, qu'un outil de plus ou les 44 px au doigt rendraient faux (`controlsLayout`, `geometry.ts`). Une palette plus large que le
  canevas défile sur une ligne (§ 8), sans se replier en rangées. Une **barre flottante** près de ce qui est
  choisi (`.wb-bar`) reprend la carte de la palette, n'existe que pendant une sélection, ne montre que les
  commandes que la sélection accepte, se pose au-dessus de la sélection, sinon dessous, sinon en haut du canevas,
  **jamais sur les commandes du bas**, et défile elle aussi sur une ligne. Modèle :
  `features/whiteboard/whiteboard.css`, `placeBar` (`geometry.ts`). Une chose choisie qui n'a pas de boîte (un
  connecteur) n'a pas de cadre : son tracé est souligné, chacun de ses bouts a une poignée de 14 px dont la zone
  de toucher (44 px) se réduit quand les deux bouts sont proches à l'écran, pour ne jamais recouvrir l'autre, et
  rien d'autre n'y prend le pointeur. Au doigt, on la prend à 22 px de son tracé, mais seulement là où il n'y a
  pas d'objet : elle ne prend jamais la place de l'objet qu'elle traverse.
- **En-tête posé sur un canevas.** Le tableau blanc occupe **toute la surface arrondie** (`.main`), sans gouttière
  ni cadre, et la page ne défile pas (ADR 0023 § 7, amendement du 29 décembre 2026). Son en-tête est posé sur le
  canevas, réduit à ce qui sert en dessinant : fil d'Ariane, icône, titre sur une ligne (points de suspension,
  modifiable sur place), menu « … ». Le type, la date, les étiquettes et la description sont dans l'onglet Infos ;
  ce type de page n'a pas de couverture.
  - **Ni fond de zone, ni trait.** La bande de l'en-tête ne prend pas le pointeur (`pointer-events: none`) ; seules
    ses pièces le prennent, et l'on dessine entre elles et sous elles. Chaque pièce porte un **voile du fond de la
    page** (`color-mix` de `--look-bg-now`, jamais une couleur à elle) qui tient le texte lisible quoi qui passe
    dessous ; le texte y est en `--text`, pas en `--text-muted`. En contraste élevé : fond plein et
    `var(--border-line)`. `whiteboard.css.test.ts` tient le rapport de contraste dans chaque palette.
  - **Il s'efface pendant un geste** sur le canevas (tracé, déplacement, pincement, molette) et quand ce que l'on a
    choisi passe sous lui, puis revient. Par l'opacité seule : il reste dans l'ordre de tabulation, et ne s'efface
    jamais tant que le focus du clavier est dedans. Le fondu suit `--motion-duration` ; « réduire les animations »
    le coupe. L'effacement est un attribut posé sur l'élément, hors de React : aucun rendu pendant un tracé.
  - **Rien ne se pose dessous.** La vue mesure sa hauteur et la garde libre : « tout afficher », le zoom sur la
    sélection et l'ouverture sur un cadre cadrent sous lui (`fitRect`, `centredOn`, paramètre `top`), la barre
    flottante ne monte pas plus haut (`placeBar`, `ceiling`), l'avis de lecture seule, l'état vide et la mini-carte
    se placent sous lui (`--wb-head`, `--wb-top`).
  - **Ordre de tabulation** : en-tête, canevas, palette ; l'en-tête est donc avant le canevas dans le document.

  Modèle : `.wb-head` dans `features/whiteboard/whiteboard.css`, `PageHeader` (`onCanvas`). Le diagramme et les
  autres types gardent l'en-tête ordinaire au-dessus de leur contenu.

- **En-tête de section.** Bas de casse, `0.75rem` / `600`, `var(--text-muted)`. **Jamais de capitales**
  (`text-transform: uppercase`) : DESIGN §3 proscrit les en-têtes d'outil de développeur. Dans un panneau,
  `.panel-heading` ; une section repliable reprend `.info-heading` / `.info-toggle` (`panels.css`).
- **Vignette d'un style ou d'un thème.** Un aperçu qui porte les attributs ou les variables de ce qu'il montre
  (`data-palette` et `data-kind` pour un thème, l'apparence pour un style de page) : ses couleurs viennent de
  `themes.css` ou de `contentColors.ts`, jamais d'une copie.
- **Choix d'une couleur.** Les teintes proposées d'abord, puis la rangée `PaintRow` (`editor/PaintPicker.tsx`) : « Personnalisée »
  et « Dégradé », qui ouvrent leur réglage sur place. Un seul sélecteur dans l'application, `ColorPicker`. Un réglage
  continu (teinte, angle) s'écrit en direct et ne fait qu'un « Annuler » (`undoGroup.ts`). Une couleur choisie librement
  est une valeur validée, jamais du CSS, et s'efface en contraste élevé (`data-free`).
- **Aide.** Pas de phrase d'aide ni de liste de raccourcis affichée en permanence dans la page : `title`, infobulle,
  état vide ou aide (F1).
- **Vue de l'interface dans un document.** Un bloc qui rend une vue de l'interface au milieu d'un document (la vue
  d'une base) lui donne le texte de l'interface : `font: var(--ui-font-size) / var(--ui-line-height) var(--font-ui)`,
  les deux jetons de `styles/base.css` dont `body` tient sa taille et son interligne. Sans cela, tout ce qui n'a pas
  sa propre taille hérite de celle du document. Le titre du bloc, lui, reste à l'échelle du texte de la page.
- **Alignement.** Le bord gauche du contenu est le même d'un écran à l'autre : celui de `.page-scroll`. Une vue plein
  écran (accueil, bibliothèque) reprend cette gouttière au lieu de définir la sienne.
- **Ce qui s'ouvre comme une page a l'en-tête d'une page.** Une ligne de base en pleine page reprend les classes et
  les pièces de l'en-tête d'une page (`.page`, `.page-header`, `PageBreadcrumb`, `IconTile`, `PageTitleField`,
  `.page-meta`) : mêmes marges, même titre à la même hauteur, mêmes boutons « Ajouter… » repris par le menu quand
  la rangée est étroite. Ce qu'elle ajoute (sa place dans la vue, ses voisines) tient dans la rangée du fil
  d'Ariane, à la hauteur de ses maillons.
- **État vide.** Illustration, une phrase, une action principale (DESIGN §3.5).
- **Choix dans une fenêtre existante plutôt qu'un bouton de plus.** Ce qui précise une action déjà ouverte en
  fenêtre (ce qu'exporte un tableau blanc : tout, la sélection, un cadre) est un `Select` en `.field` en tête de
  la fenêtre (`WhiteboardScope.tsx`), jamais une barre ou un bouton de plus au-dessus de la page. Il n'apparaît
  que s'il y a un choix à faire (la sélection seulement s'il y en a une, les cadres seulement s'il y en a) ; les
  avis qui en dépendent (image réduite, tableau en attente, tableau vide) sont des `.page-notice` sous lui, qui
  changent avec le choix et ne s'empilent pas.
- **Avis au-dessus du contenu d'une page.** `.page-notice` (`base.css`) : page en attente de son journal, document
  illisible, page lourde. Le même pour le document, le carnet et le diagramme. Une action au plus, un
  `.btn.small` (`.page-notice-action`), 44 px au doigt ; pas de barre de plus au-dessus de la page.

## 4. Comportements attendus

Relevés par la chasse aux défauts du 27 novembre 2026 ; à vérifier sur tout nouvel écran.

- **Le focus ne se perd pas.** Après une création, il est dans le champ à remplir (titre d'une page vierge) ; après la
  fermeture d'un menu ou d'une fenêtre, il revient d'où il vient. Il ne retombe jamais sur `<body>`. `Modal`, `Menu`
  et `Popover` le rendent d'eux-mêmes, `Modal` aussi après un clic sur son fond ; ce qui se ferme autrement passe par
  `returnFocus` ou `holdFocus` (`app/focus.ts`, comme la palette de commandes) : à l'élément d'origine, sinon à la
  page (`focusPage` : le texte du document, sinon le conteneur défilant de la surface de contenu). Le dock fait de
  même quand une zone disparaît avec le focus. L'élément d'origine se lit par `focusOrigin` (`bestiaire/focus.ts`), au
  moment de l'ouverture et avant que le contenu ne prenne le focus : c'est celui qui a le focus, sinon le bouton
  pressé à l'instant (WebKit, sous macOS, ne donne pas le focus à un bouton cliqué), et depuis une entrée de menu, le
  bouton du menu (pour un menu sans bouton, ouvert par un clic droit dans le vide, l'élément qui avait le focus). Un
  bouton masqué entre-temps (actions d'une ligne, visibles au survol) le laisse à ce qui le porte (`refocus`).
- **Échap ferme ce qui est ouvert, où que soit le focus** : un panneau à voile (fiche, tiroir) écoute le document,
  pas seulement ses propres touches ; une liste ou un menu ouvert par-dessus se ferme d'abord. Un tiroir de panneaux
  (écran étroit) se ferme ainsi, même depuis la page restée sous son voile. Ce qui se ferme au clavier ne se
  rouvre pas sous un pointeur immobile : un sous-menu (`SubMenu`) qui recouvre son entrée, faute de place dans une
  fenêtre étroite, attend un vrai mouvement du pointeur après Échap ou ←, sinon le survol de l'entrée retrouvée
  le rouvrait et le menu ne se fermait plus.
- **Un volet prend le focus en s'ouvrant, et le rend en se fermant.** Tab mène alors à ses commandes, pas à celles
  de la page restée dessous. Le focus va au volet lui-même (`tabIndex={-1}`, sans anneau), pas en attente
  (`restFocus`) : `holdFocus` le reprendrait pour la page. Quand son contenu change (ligne suivante), le focus reste
  sur le bouton pressé, ou passe à son voisin s'il s'éteint : un bouton éteint qui garde le focus ne reçoit plus les
  touches.
- **Une saisie ne se perd pas en changeant de page.** Un champ qui ne s'écrit qu'en le quittant (titre d'une
  ligne, cellule) se déclare par `usePendingEdit` (`lib/hooks.ts`) : changer d'onglet ou le fermer au clavier, ouvrir
  une ligne par le clic du milieu, ne lui font pas perdre le focus avant de le démonter, et le navigateur n'envoie
  pas de `blur` à un champ que l'on retire. Tout changement de page écrit d'abord ce qui attendait
  (`useWorkspace.open`). Le champ écrit aussi quand il disparaît autrement : ligne sortie de l'écran en défilant,
  accueil, bibliothèque, page rechargée. Échap abandonne la saisie : la valeur d'avant revient, même si elle avait
  déjà été écrite en cours de route. Un champ que l'on quitte garde à l'écran ce qui vient d'y être tapé, jamais
  l'ancienne valeur le temps d'une animation.
- **Un lien vers ce qui n'existe plus reste lisible.** La mention d'une page ou d'une ligne supprimée garde le
  titre qu'elle portait (recopié dans le document tant que la cible existe), en plus pâle, avec une infobulle qui
  le dit ; elle ne mène nulle part et ne signale aucune erreur. Une ligne citée s'affiche comme une page : son
  icône, sinon celle de sa base, puis son titre.
- **Un menu se parcourt au clavier.** Ouvert dans un `Popover`, ses entrées vont dans une `MenuList`
  (`components/ui.tsx`) : la première prend le focus, les flèches passent de l'une à l'autre, Tab et Échap
  referment et rendent le focus au bouton. Sans elle, le popover, rendu au bout du document, est hors d'atteinte.
- **Un panneau ancré ne devient pas un tiroir ouvert.** Quand la fenêtre passe sous 720 px, les zones latérales se
  replient ; elles reviennent quand elle repasse au-dessus (`keepRoomForPage`, `store/layout.ts`).
- **Une carte cliquable s'ouvre où que l'on clique.** Un `<button disabled>` avale le clic sans le transmettre à son
  parent : dans une carte, un contenu en lecture seule laisse passer le pointeur (`pointer-events: none`).
- **Une carte s'ouvre aussi au clavier** (Entrée), même quand elle se déplace (Espace saisit et dépose).
- **Ce qui ouvre une page l'ouvre aussi dans un nouvel onglet, du même geste partout** (#518) : clic ici,
  Ctrl / ⌘ + clic, clic du milieu ou Ctrl / ⌘ + Entrée dans un nouvel onglet, montré aussitôt ; clic droit, appui long
  au doigt ou touche Menu, un menu « Ouvrir », « Ouvrir dans un nouvel onglet » (ou l'entrée ajoutée au menu que
  l'élément a déjà). Un écran ne refait pas ces tests : il pose `pageOpener(id)` ou `opener(ouvrir)`
  (`app/pageOpener.tsx`), qui gardent aussi le focus et empêchent le clic du milieu de coller ou de lancer le
  défilement automatique. Une page déjà ouverte dans un onglet y est montrée, sans doublon. Le nouvel onglet est
  toujours montré ; **le focus reste sur l'élément d'où part le geste s'il est encore à l'écran** (arbre, panneau,
  flèche d'une fiche), comme dans l'arbre depuis #292 : au clavier, on ouvre plusieurs pages à la suite sans revenir
  le chercher. Sinon (lien d'un document, carte, résultat de la palette, accueil), il va à la page ouverte. Un geste
  pris par un élément ne remonte pas à celui qui le contient (pastille dans une carte). Sur un élément qui se
  déplace (carte du kanban, évènement du calendrier), l'appui long cède au glisser-déposer.
- **Un texte trop long se termine par des points de suspension** (`text-overflow: ellipsis`), jamais par une coupe
  nette.
- **Une barre de défilement reste atteignable.** Un contenu qui défile en largeur dans une page qui défile en
  hauteur (vues Tableau et Kanban d'une base) a sa barre native sous sa dernière ligne, hors de l'écran : à la
  souris, une barre relais collée au bas de la zone visible la remplace (`HScrollRelay` et `useStickyScrollbar`,
  `features/database/`, règles `.hscroll-relay` et `.hscroll-relayed` de `database.css`) ; au doigt, le contenu
  défile seul. Aucun cadre entre elle et la page ne prend `overflow: auto` ni `hidden` (`clip` pour rogner des
  coins arrondis) : `position: sticky` s'y arrêterait.
- **Un choix en ligne se parcourt au clavier** (choix d'une page, d'un bloc) : le focus arrive dans son champ, les
  flèches passent du champ à la liste, Entrée prend le premier choix, Échap revient d'un pas ou retire le bloc vide.
  Une fois le choix fait, le focus revient au texte.
- **Une animation ne retarde pas le contenu.** Pas de sortie animée avant de monter la suite
  (`AnimatePresence mode="wait"` avec `exit` animé) : l'entrée s'anime, la sortie est immédiate.
- **Imbrications** : insérer, déposer, coller ou transformer agit dans le conteneur du curseur (encadré, bloc
  dépliant, citation, élément de liste, colonne, cellule), à toute profondeur, jamais « après le bloc de premier
  niveau ». **Tab** fait entrer le bloc dans le conteneur qui le précède, **Maj + Tab** l'en sort ; Entrée sur une
  ligne vide en fin de conteneur en sort d'un niveau. Un bloc retiré ou déplacé n'emporte jamais son conteneur.
  Tab ne déplace que le bloc de texte où est le curseur, sélection vide : il rend la main à un menu ouvert au
  curseur (« / », « @ », « [[ », « : », où il choisit l'entrée), à du texte sélectionné (il passe au contrôle
  suivant : une case, une carte, la barre de la sélection) et à un bloc sélectionné (image, carte : il mène à ses
  boutons). Conséquence assumée : dans un bloc de
  texte qui suit un encadré, un bloc dépliant, une citation ou une liste, Tab modifie le document au lieu de
  quitter l'éditeur (comme dans Notion, et comme Tab dans une liste) ; on quitte l'éditeur par Tab depuis un bloc
  sans conteneur avant lui, ou par Maj + Tab depuis un bloc de la page.
  Une carte de lien prend la place de son lien, dans son conteneur ; dans un élément de liste, la première ligne
  reste (le schéma la veut), vide et repliée au pointeur fin, et la carte la suit (docs/ARCHITECTURE.md,
  « Imbrications »).
- **Avancement des tâches** : `.task-progress` (`base.css`), un petit disque qui se remplit suivi du compte
  (« 10/39 »), le pourcentage en infobulle et pour les lecteurs d'écran. À droite de la ligne de titre d'un bloc
  dépliant qui contient des cases, ouvert ou fermé, et dans l'en-tête de la page à côté de la pastille du type.
  Rien quand il n'y a aucune case. Les nombres sont écrits dans la langue de l'interface (« 1 000/2 500 ») et le
  libellé suit un changement de langue. C'est le seul motif pour un avancement de cases : ne pas en dessiner un autre.

## 5. Avant de rendre un écran

1. `npm run dev`, puis une capture à **1 280 px** et une à **390 px**, en clair **et** en sombre.
2. La poser à côté d'un écran voisin du même genre : mêmes hauteurs de commandes, même bord gauche, mêmes cartes ?
3. Passer le réglage « Arrondis » du thème de 0 à 16 et « Densité » de compact à aéré : tout l'écran doit suivre.
4. Parcourir l'écran au clavier seul : Tab, Entrée, Échap.
5. `npm test` : `src/styles/consistency.test.ts` refuse toute nouvelle valeur hors système.

Les captures de travail restent hors du dépôt (dossier temporaire) ; seules celles d'un document vont dans
`docs/design/`.

## 6. État des lieux et garde-fou

Audit du 27 novembre 2026, sur les 66 feuilles de style (24 754 lignes) et 32 écrans du moteur de démonstration :

| Mesure                          | Constat                                                              |
| ------------------------------- | -------------------------------------------------------------------- |
| Tailles de texte                | 62 valeurs distinctes ; 152 déclarations sur 590 hors de l'échelle   |
| Arrondis                        | 38 valeurs distinctes ; 126 déclarations en dur                      |
| Durées                          | 24 valeurs distinctes ; 67 déclarations ignorent `--motion-duration` |
| Bordures                        | 83 `1px solid var(--border…)` ignorent `--border-width`              |
| Marges intérieures              | 177 combinaisons distinctes de `padding`                             |
| Hauteurs de commandes à l'écran | 22, 23, 26, 27, 28, 29, 30, 32, 34, 35 et 36 px                      |
| Densité (`--space`)             | utilisée dans 12 feuilles sur 66 : le réglage n'agit presque pas     |
| En-têtes en capitales           | 36, alors que DESIGN §3 les proscrit                                 |
| Bord gauche du contenu          | 296, 312 et 320 px selon l'écran (pages, bibliothèque, accueil)      |
| Barres d'outils                 | cinq modèles (document, base, tableur, carnet, tableau de bord)      |

L'écart est partout, socle compris (`editor.css` 50, `shell.css` 28, `help.css` 28) : ces valeurs n'avaient pas de
règle écrite. Il s'accélère : les feuilles créées du 25 au 27 novembre en ajoutent 81 en trois jours, dont GitHub
(40 tailles de texte sur 47 hors échelle, dans une autre convention : `0.8rem`, `0.85rem`, `0.72rem`), projet
(9 arrondis en dur, cartes à `14px`), tableau de bord et versions.

`src/styles/consistency.test.ts` fige ces comptes par fichier dans `consistency.baseline.json` : **ils ne peuvent
que baisser**. Corriger un fichier abaisse sa référence :

```bash
UI_BASELINE=write npx vitest run src/styles/consistency.test.ts
```

Relever une référence à la main demande une raison dans la PR. Le rattrapage se fait écran par écran, quand on y
touche : pas de grande passe qui changerait l'apparence d'un coup.

Première reprise (27 novembre 2026) : **481 → 387 écarts**. Projet et GitHub suivent le système (le sélecteur d'état
du projet est un `.segmented`, ses pastilles et celles de GitHub des `.chip`) ; les 34 en-têtes en capitales sont en
bas de casse (il reste deux `::first-letter`, légitimes) ; pages, accueil, bibliothèque et GitHub partagent le même
bord gauche. Restent surtout `editor.css`, `shell.css` et `help.css`.

## 7. Palettes, préréglages et halos

Ce sont des réglages de thème et de palette, pas des règles d'écran : un écran qui suit les §1 à §3 en hérite sans
rien faire. Les palettes et leur caractère sont décrits dans [DESIGN](DESIGN.md) §2.

### Ce que règle un préréglage

Un thème de la galerie (`PRESETS`, `features/theme/tokens.ts`) est une palette avec la typographie et les formes qui
lui vont.

| Préréglage                       | Arrondis | Texte des pages             | Ombres                   |
| -------------------------------- | -------- | --------------------------- | ------------------------ |
| Koï, Koï de nuit                 | 14 px    | Literata, titres en 600     | douces                   |
| Pivoine, Figue                   | 14 px    | Fraunces, titres en 600     | douces                   |
| Nénuphar, Étang                  | 14 px    | sans sérif humaniste        | douces                   |
| Papeterie, Papeterie de nuit     | 12 px    | Literata, titres en 600     | douces                   |
| Lanterne, Lanterne de jour       | 10 px    | sérif du système            | marquées, douces de jour |
| Brume, Ardoise                   | 12, 8 px | sans sérif humaniste, Inter | douces                   |
| Contraste élevé, clair et sombre | 6 px     | Inter, bordures de 2 px     | aucune                   |

Les palettes claires d'Inkoi et Papeterie claire ont des bordures pâles et des ombres en deux couches, plus larges
et plus pâles que celles de leur famille (fin de `themes.css`) : la carte est portée par son ombre, pas par un trait.
Commandes à 32 px (`--control-h`) et sur-titres en bas de casse valent pour tous les thèmes.

### Palette par défaut

- **Koï** (`DEFAULT_PALETTE`, `features/theme/palettes.ts`) est le thème d'un **profil neuf** ; sa palette associée,
  Koï de nuit, est prise si le système est en sombre.
- **Une mise à jour ne change les couleurs de personne.** Un thème enregistré est gardé tel quel. Un profil qui a
  déjà servi sans jamais enregistrer de thème avait Papeterie, le thème par défaut d'alors, sans l'avoir choisie : il
  la garde (`startingTheme`). Le profil qui a servi se reconnaît aux réglages `ui.onboarding` ou `ui.lastPage`,
  lus avec le thème (`store/theme.ts`) ; le choix est noté au premier lancement, palette seule, pour que le reste du
  préréglage continue de suivre l'application.
- **Le thème est là dès la première image** : une copie de l'apparence, lue avant le premier rendu, évite d'ouvrir
  la fenêtre sur le thème par défaut ([ARCHITECTURE](ARCHITECTURE.md), « Première image »). Un réglage qui change
  l'allure de la coque au démarrage se pose par ce chemin, pas dans un effet de `App`.
- Un thème déjà enregistré en entier garde sa copie du préréglage : seul le thème choisi de nouveau dans Réglages ›
  Apparence prend les arrondis et la police du jour.
- Revenir à Papeterie par défaut : `DEFAULT_PALETTE = 'papeterie-clair'`, le sélecteur `:root` remis sur son bloc
  dans `themes.css`, et les deux tests qui figent ce choix (`themes.test.ts`, `tokens.test.ts`).

### Ajouter ou retoucher une palette

1. Un bloc `[data-palette='…']` dans `themes.css`, avec **tous** les jetons d'une palette, et rien ailleurs.
2. Une entrée dans `PALETTES` (`palettes.ts`) avec sa famille et sa **palette associée** de l'autre famille, elle
   aussi ordinaire : le style « toujours sombre » d'une page la pose localement.
3. Un préréglage dans `PRESETS` et son nom dans les trois langues (`appearance.presets.<id>`).
4. Les tests disent le reste : `themes.test.ts` (texte à 4,5:1 sur `--bg`, `--bg-elev` et `--bg-elev-2`, états et
   code compris, teintes des étiquettes à 3:1), `contentColors.test.ts` (couleurs de contenu et teintes de coque
   lisibles avec elle), `halos.test.ts` (mêmes seuils sous le halo). Une palette claire dont un jeton de code est
   trop clair, ou une palette sombre dont un jeton est trop foncé, échoue sur les teintes de coque : corriger la
   palette, pas le test.
5. Captures à 1 280 px et à 390 px sur l'Accueil, un document et les Réglages, halos affichés puis coupés.

### Halos

| Levier        | Valeur                                                                  | Où                               |
| ------------- | ----------------------------------------------------------------------- | -------------------------------- |
| Dessin        | deux `radial-gradient`, coins haut gauche et bas droit, sans se toucher | `--halos`, `themes.css`          |
| Couleur       | l'accent, fondu dans un voile blanc (clair) ou noir (sombre)            | `--halo-veil`, `--halo-tone`     |
| Force         | une opacité par halo et par famille                                     | `--halo-a`, `--halo-b`           |
| Coque teintée | l'accent de la teinte, en plus pâle                                     | `--halo-accent`, `--halo-tint-*` |
| Coupés        | réglage « Halos » (`shape.halos`), contraste élevé, couleurs forcées    | `data-halos`, `--halos: none`    |
| Fondu         | avec la teinte de la coque, à la vitesse du thème                       | `@property`, `[data-shell]`      |
| Garde-fou     | seuils de contraste tenus là où le halo est entier                      | `features/theme/halos.test.ts`   |

Renforcer un halo se fait par ces jetons, et le test dit jusqu'où : une coque teintée par sa page a des fonds déjà au
plus près des seuils, d'où ses réglages à part.

Les deux couleurs des halos sont déclarées comme des couleurs (`@property`), pour passer de l'une à l'autre avec le
fond de la coque. Ni elles ni `--halos` ne sont héritées : un élément qui peint des halos les compose lui-même, par
la règle de `themes.css` (la coque porte `data-shell` pour cela). Hérités, ils feraient recalculer le style de toute
la page à chaque image du fondu.

## 8. Au doigt

Sur une tablette ou un téléphone, le pointeur principal est grossier : `@media (pointer: coarse)`. Avec une souris
ou un étui-clavier branché, il redevient fin et l'interface reprend sa taille de bureau.

- **Le socle s'en charge.** Dans `styles/base.css`, `--control-h` et `--control-h-sm` passent à 44 px, et avec eux
  boutons, champs, listes, choix exclusifs et onglets de vue ; menus, pastilles, cases et petits boutons à icône
  suivent. Une fonctionnalité n'écrit de règle tactile que pour ses éléments à elle (une poignée, une pastille de
  couleur, une barre).
- **Petit à l'œil, large au toucher.** Une case ou un interrupteur garde sa taille ; sa zone de toucher déborde par un
  pseudo-élément (`.switch::before`, `.home-task-check::after`).
- **Une barre trop large défile sur une ligne**, elle ne se replie pas en rangées qui mangent la page (carnet,
  tableur). L'action la plus utile reste en vue par `position: sticky` (« Annuler » du carnet).
- **Rien n'est réservé au survol** : ce qui apparaît au survol est affiché d'emblée avec `@media (hover: none)`, et
  toute action d'un menu contextuel existe aussi dans un menu « … ».
- **Clavier à l'écran** : `interactive-widget=resizes-content` (`index.html`) réduit la page au lieu de la recouvrir,
  là où le moteur web le gère (Chromium ; Safari l'ignore).

Avant de rendre un écran, l'ouvrir aussi en émulation tactile (1 180 × 820, 820 × 1 180 et 390 × 844) : aucune
commande sous 44 px, rien de caché sans survol. Garde-fou : `src/styles/touch.test.ts`.
