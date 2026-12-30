# Design : critique de l'interface d'origine et direction visuelle

> Statut : **validé le 28 octobre 2026**, puis **modifié par l'[ADR 0019](adr/0019-coque-immersive.md) « Coque
> immersive »** (29 novembre 2026, cinq lots livrés). Le §1 est la critique de la v0.1, gardée telle quelle. Les §2
> et §3 décrivent l'interface d'aujourd'hui : coque immersive, une seule barre, zones sans traits, panneau de droite
> à quatre onglets, galerie de styles, palettes propres à Inkoi.
> Les maquettes des trois pistes d'origine sont dans [`design/maquettes/`](design/maquettes/) : un seul gabarit HTML
> piloté par des jetons, ouvert avec `index.html?piste=a|b|c&kind=light|dark#bibliotheque`, captures dans
> `design/maquettes/captures/`. La maquette de la coque immersive est citée en tête de l'ADR 0019.

## 1. Critique de l'interface actuelle (v0.1)

Captures prises dans la version navigateur (`pnpm dev`, données d'exemple du premier lancement),
en 1440 × 900 : [`design/captures/`](design/captures/).

| Accueil (page « Bienvenue »)                   | Dossier                               | Carnet                                      |
| ---------------------------------------------- | ------------------------------------- | ------------------------------------------- |
| ![](design/captures/01-accueil-bienvenue.webp) | ![](design/captures/02-dossier.webp)  | ![](design/captures/06-carnet.webp)         |
| **Base de données (kanban)**                   | **Réglages**                          | **Dossier, thème sombre**                   |
| ![](design/captures/03-base-taches.webp)       | ![](design/captures/11-reglages.webp) | ![](design/captures/13-dossier-sombre.webp) |

Autres captures : tableur (`04`), document de projet (`05`), menu Nouveau (`07`), modèles (`08`),
agenda (`09`), palette (`10`), carnet sombre (`12`).

### Ce qui marche

- **C'est propre et cohérent** : typographie Inter, icônes Lucide, palette sobre, rien ne jure.
- **Le kanban et les modèles sont les écrans les plus réussis** : couleurs d'étiquettes, cartes
  lisibles, aperçus illustrés dans le navigateur de modèles.
- **Les couvertures de page façon Notion** apportent de la couleur à un document.
- **Le moteur de thèmes est riche** : 6 préréglages, couleurs, polices, densité, arrondis, CSS libre.

### Pourquoi c'est froid

1. **Tout a la même forme : un rectangle blanc à bord gris.** Dossier, carnet, base et tableur
   apparaissent comme des cartes identiques, distinguées par un emoji et un sous-titre
   (`02-dossier`). Un carnet n'a ni couverture, ni tranche, ni miniature de sa dernière page. Rien
   ne donne envie de l'ouvrir.
2. **Il n'y a pas d'accueil.** L'application s'ouvre sur la dernière page ou sur un document
   « Bienvenue ». Il n'y a pas d'endroit à soi : récents, épinglés, page du jour, humeur du jour.
3. **La coque est celle d'un outil de développeur** : barre d'activité à la VS Code, panneaux
   gris, en-têtes en capitales (« PAGES »), phrase d'aide affichée en permanence sous
   l'arborescence. La recherche et les réglages apparaissent deux fois (barre de titre et barre
   d'activité), et le choix du panneau aussi (barre d'activité et onglets).
4. **Le carnet ressemble à un formulaire** (`06-carnet`) : barre d'outils rectangulaire au-dessus
   d'un rectangle de papier pleine largeur, sans marge, sans page, sans objet. Une seule page, pas
   de zoom. C'est l'écran le plus éloigné de GoodNotes, alors que c'est celui qui devrait être le
   plus chaleureux.
5. **La hiérarchie est plate.** Le titre de page, en très grand gras, écrase le reste. Les métadonnées
   (« Modifié à l'instant », badge de type) sont minuscules et grises. Il n'y a ni sur-titre, ni
   date mise en valeur, ni respiration entre les zones.
6. **Peu d'images et de matières** : en dehors de la couverture dégradée, tout est aplat. Pas de
   texture de papier, de tissu ou de carton, pas d'illustration dans les états vides, pas de
   photos mises en avant.
7. **Une personnalisation globale seulement** : l'éditeur de thème est puissant, mais il habille
   toute l'application de la même façon. Impossible d'avoir un journal crème en écriture
   manuscrite et un carnet de projet graphite. Les réglages (`11-reglages`) exposent des
   variables (« Surfaces secondaires #f0f2f7 ») plutôt que des intentions (« papier chaud »,
   « encre bleue »).
8. **Les transitions sont discrètes au point d'être absentes** : les pages se remplacent, les
   dossiers ne s'ouvrent pas et les carnets ne se feuillettent pas. Le glisser-déposer de
   l'arborescence est le glisser-déposer HTML natif, sans retour visuel et inopérant au doigt.
9. **Des composants natifs cassent le thème** : 14 `<select>` natifs et 6 `confirm()` du navigateur
   s'affichent avec l'apparence du système.

### Ce qu'il faut garder

La sobriété des listes et des bases, le kanban, le navigateur de modèles et la richesse de
l'éditeur de thème. Il faut les réorganiser : l'éditeur de thème devient un mode avancé
par-dessus les palettes du Bestiaire (ADR 0010).

## 2. Direction visuelle

### D'où l'on vient : trois pistes (28 octobre 2026)

Trois pistes ont été dessinées sur les mêmes écrans (bibliothèque de carnets, dossier, accueil, page de journal), en
clair et en sombre, avec le même HTML : seules les variables CSS changeaient. Une direction visuelle est donc un
**thème** (`data-kind` + palette), pas une refonte du code, et c'est encore vrai.

| Piste           | Inspiration                                 | Ce qu'il en reste                                                         | Capture                                                  |
| --------------- | ------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------- |
| A « Papeterie » | papeterie japonaise, Moleskine              | palettes Papeterie, titres en sérif, matières (lin, pointillé), étagère   | ![](design/maquettes/captures/a-light-bibliotheque.webp) |
| B « Studio »    | Craft, Things, Arc                          | accueil en bento, grands arrondis, sobriété des écrans projet et tableaux | ![](design/maquettes/captures/b-light-accueil.webp)      |
| C « Lanterne »  | le site du Bestiaire (`#0c0e14`, or, halos) | palettes Lanterne, variante sombre de la suite                            | ![](design/maquettes/captures/c-dark-bibliotheque.webp)  |

Retenu alors : **A par défaut, C en thème identitaire, la structure en bento de B**. Les éléments communs aux trois
pistes sont livrés et restent la base des écrans :

- **bibliothèque en étagère** : carnets en couverture (couleur, motif, image, dessin au stylet), tranche, élastique,
  cadenas du journal verrouillé ; pages et documents récents en miniatures ;
- **dossiers en pochettes de couleur**, dossiers intelligents dans la barre latérale ;
- **accueil en « bento »** de widgets choisis : page du jour, citation, tâches du jour, récents, habitudes, souvenir ;
- **page de journal** : date en grand, humeur, météo, photos, texte et encre sur la même page, washi, verrou visible.

### Où l'on en est : la coque immersive (29 novembre 2026)

Constat de l'auteur après usage : l'interface donnait « l'impression d'avoir un Visual Studio pour écrire des notes ».
L'ADR 0019 y répond sans changer d'ossature technique : Inkoi garde les jetons et le kit de la suite, mais **s'éloigne
de son thème commun**. Cinq choses font l'interface d'aujourd'hui.

1. **La page d'abord, une seule barre.** La barre de titre porte la marque, les onglets des pages, la recherche,
   « Nouveau » et les boutons. Il n'y a ni barre d'onglets à part, ni barre de mise en forme permanente : la barre
   flottante de la sélection, le menu « / », l'onglet Format et les raccourcis la remplacent, et une option la
   rétablit. Le fil d'Ariane est dans l'en-tête de la page.
2. **Des zones sans traits.** Barre de titre, barre latérale et panneaux sont posés sur le fond de la fenêtre, sans
   bordure entre eux : ils se distinguent par leur teinte. Le contenu (page, accueil, bibliothèque) est une **surface
   arrondie** posée dans la fenêtre, avec une gouttière autour. Les traits reviennent en contraste élevé. Le
   **tableau blanc** remplit cette surface d'un bord à l'autre : son canevas n'a ni gouttière ni cadre, et l'en-tête
   de la page est posé dessus, sans fond, réduit au fil d'Ariane, à l'icône, au titre et au menu ; il s'efface
   pendant que l'on dessine (ADR 0023 § 7, amendement du 29 décembre 2026 ; docs/UI.md § 3).
3. **Un panneau de droite à quatre onglets** : Insérer, Format, Style, Infos, en sélecteur segmenté. Les autres
   panneaux (tâches, journal, assistant…) restent ancrables et se rouvrent par le menu Panneaux : la puissance est
   là, elle ne s'impose pas.
4. **L'interface suit la page.** Une page qui a un fond ou un arrière-plan teinte la coque : barre de titre, onglets
   et panneaux en prennent la couleur, en clair comme en sombre. Une **galerie de 23 styles** (saisons et fêtes,
   clairs, sombres, matières) habille une page d'un clic, les styles de saison en tête à leur période ; un style
   « toujours sombre » garde la page, et la coque avec elle, sombres sous un thème clair. L'Accueil, la Bibliothèque,
   les fenêtres et les réglages gardent la palette de l'application.
5. **Des palettes propres à Inkoi et des halos.** Trois paires claire et sombre, plus chaleureuses et plus
   lumineuses que le bleu ardoise de la suite ; deux lueurs discrètes de l'accent aux coins du fond de la fenêtre.

### Palettes

Toutes dans `src/styles/themes.css`, seule source des couleurs de l'interface ; la liste, les familles et les paires
sont dans `src/features/theme/palettes.ts`. Chaque palette claire a sa palette sombre associée : la bascule clair /
sombre, le suivi du système et le style « toujours sombre » d'une page passent de l'une à l'autre.

| Paire                     | Claire (accent)                | Sombre (accent)               | Caractère                                                 | Texte des pages      |
| ------------------------- | ------------------------------ | ----------------------------- | --------------------------------------------------------- | -------------------- |
| **Koï**, par défaut       | Koï (`#b0401d`, vermillon)     | Koï de nuit (`#f3a56f`)       | ivoire chaud, encre brune, la couleur de la carpe         | Literata             |
| **Pivoine** et **Figue**  | Pivoine (`#a8325a`, framboise) | Figue (`#eea5bd`)             | rose poudré, aubergine le soir                            | Fraunces             |
| **Nénuphar** et **Étang** | Nénuphar (`#1b6a5c`)           | Étang (`#8fd6c0`)             | vert d'eau très clair, eau profonde le soir               | sans sérif humaniste |
| Papeterie                 | Papeterie (`#3f5170`)          | Papeterie de nuit (`#b7c4de`) | crème et encre bleu nuit (piste A)                        | Literata             |
| Lanterne                  | Lanterne de jour (`#34466a`)   | Lanterne (`#a9b8d4`)          | la nuit du site du Bestiaire (piste C)                    | sérif du système     |
| Brume et Ardoise          | Brume (`#2e5d7d`)              | Ardoise (`#9db8d6`)           | gris-bleu aéré, graphite neutre                           | sans sérif           |
| Contraste élevé           | clair                          | sombre                        | texte à 7:1 ; prises d'office quand le système le demande | celui du thème       |

- **Koï est la palette d'un profil neuf.** Un profil qui a déjà servi garde le thème qu'il avait, Papeterie
  comprise : une mise à jour ne change jamais les couleurs de quelqu'un ([UI](UI.md) §7).
- Dans les palettes d'Inkoi, les barres et les cartes sont presque blanches (`--bg-elev`), la surface de contenu à
  peine teintée (`--bg`), l'accent franc, les angles plus ronds (14 px). Les palettes de la suite sont gardées
  telles quelles.
- **Pas de thèmes d'éditeurs de code** dans la galerie (ADR 0010) : leurs palettes ne servent qu'à colorer les blocs
  de code.
- Chaque palette passe les tests de contraste (`themes.test.ts`) : texte à 4,5:1 sur ses trois fonds, états et
  coloration du code compris, et les couleurs de contenu se lisent sur chacune (`contentColors.test.ts`).

### Halos

Deux dégradés radiaux, dérivés de l'accent, aux coins opposés du fond de la fenêtre (en haut à gauche, en bas à
droite). Ils donnent de la profondeur à la coque sans rien ajouter à lire.

- Déclarés dans `themes.css` (`--halos`), peints par la coque ; la surface de contenu, opaque, les recouvre.
- Autour d'une page qui teinte la coque, ils prennent **l'accent de cette teinte**, en plus pâle.
- **Absents en contraste élevé et en couleurs forcées** ; coupés par le réglage « Halos » (Réglages › Apparence ›
  Formes et densité).
- Jamais au détriment de la lecture : l'accent est fondu dans un voile (blanc en clair, noir en sombre) avant
  d'être posé, et `halos.test.ts` vérifie que, là où le halo est le plus fort, texte, accent, états et code gardent
  leurs seuils sur chaque palette et sur chaque teinte de coque.

## 3. Principes de design

0. **Grand public d'abord, puissant ensuite.** Inkoi doit ressembler à une belle application d'écriture, pas à un
   IDE. Les codes visuels des outils de développement (thèmes Darcula ou One Dark, barre d'activité, panneaux gris
   séparés par des traits, barres d'outils empilées, en-têtes en capitales) sont proscrits de l'interface par
   défaut. La puissance (panneaux ancrables, raccourcis, CSS libre, coloration du code, barre de mise en forme)
   reste accessible, sans s'imposer.

1. **Un objet a l'air de ce qu'il est.** Un carnet a une couverture et des pages. Un dossier est une pochette. Un
   diagramme montre un aperçu de ses nœuds. Un tableau de bord montre ses indicateurs.
2. **Une intention avant une valeur.** Les réglages proposent un thème, un style de page, « Papier chaud » ou
   « Couverture en lin » ; l'éditeur de jetons reste accessible en mode avancé.
3. **Personnaliser au bon niveau.** On choisit le thème de l'application une fois. Le style d'un carnet, d'un
   dossier ou d'une page se règle depuis l'objet lui-même (onglet Style), et c'est lui qui teinte la coque quand on
   l'ouvre.
4. **Le mouvement explique.** L'ouverture d'un carnet se fait depuis sa couverture. Le feuilletage suit le geste.
   Glisser une page affiche une ombre et un emplacement de dépôt. Le changement de teinte de la coque est un fondu
   court. Tout est coupé par « réduire les animations », et une animation ne retarde jamais le contenu.
5. **Des états vides illustrés** avec une action principale, jamais une page blanche.
6. **Aucune couleur en dur.** Tout passe par les jetons des palettes, y compris les halos ; les couleurs de contenu
   (encres, papiers, couvertures, styles de page, teintes de coque) sont réunies dans `contentColors.ts`, avec leurs
   contrastes testés.
7. **Le clavier et le stylet sont des citoyens de première classe** : chaque action a un raccourci nommé
   (`shortcuts.ts`), et chaque outil d'encre est accessible au stylet sans passer par une barre d'outils lointaine.
8. **Des sons discrets, facultatifs et désactivés par défaut** : page tournée, case cochée.
9. **La teinte sépare, pas le trait.** Entre deux zones de la coque, pas de bordure : un écart de teinte, un
   arrondi, une ombre légère sous ce qui se soulève. Un trait ne revient que pour une raison de lecture (tableau,
   champ, contraste élevé).
10. **La coque s'efface devant la page.** Elle en prend la teinte, n'empile pas de barres au-dessus du texte et
    ne garde ouverts que quatre onglets à droite. Ce que l'on écrit reste la surface la plus calme de la fenêtre.
11. **Le décor ne coûte rien à la lecture.** Halos, motifs et arrière-plans sont des dégradés CSS sans image ; aucun
    ne passe derrière un texte au point d'en baisser le contraste sous les seuils, et tous disparaissent en
    contraste élevé.

## 4. Écrans à concevoir en phase 2 (après validation de la piste)

| Écran                 | Points clés                                                                              | Captures de référence |
| --------------------- | ---------------------------------------------------------------------------------------- | --------------------- |
| Bibliothèque          | Étagère, grille ou liste, tri, épinglés, filtres par type, miniature de la dernière page | `*-bibliotheque`      |
| Dossier               | Couleur, icône ou emoji, image, pochettes, dossiers intelligents                         | `*-dossier`           |
| Accueil               | Widgets choisis, réorganisables (dnd-kit), page du jour en un clic                       | `*-accueil`           |
| Ouverture d'un carnet | Transition couverture vers page, feuilletage, miniatures des pages                       | —                     |
| Apparence d'un objet  | Panneau « Apparence » : couverture, papier, police, accent, largeur, fond                | —                     |
| Autocollants et washi | Bibliothèque de base, import PNG ou SVG, recoloration par les jetons                     | —                     |
| Journal               | Page du jour, calendrier, humeur, météo, photos, verrou                                  | `*-journal`           |
| États vides           | Une illustration par type d'objet (SVG recolorable)                                      | —                     |

Les **polices manuscrites et de journal** seront embarquées hors ligne, sous licence libre
(OFL), par exemple Caveat, Kalam, Patrick Hand, Literata ou Fraunces. Choix final
et vérification des licences dans l'issue dédiée. Les maquettes utilisent les polices du système
pour rester sans ressource extérieure.
