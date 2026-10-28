# Design : critique de l'interface actuelle et pistes visuelles

> Statut : **validé le 28 octobre 2026**. Piste retenue : **A « Papeterie » par défaut + C
> « Lanterne » comme thème identitaire, structure en bento de B** (voir §2, recommandation).
> Les maquettes sont dans [`design/maquettes/`](design/maquettes/) : un seul gabarit HTML piloté
> par des jetons, ouvert avec `index.html?piste=a|b|c&kind=light|dark#bibliotheque`. Les captures
> sont dans `design/maquettes/captures/`.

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

## 2. Trois pistes de direction visuelle

Chaque piste est dessinée sur les **quatre écrans demandés** : bibliothèque de carnets, dossier,
accueil et page de journal. Elle existe **en clair et en sombre**. Les trois partagent le même
HTML : seules les variables CSS changent, plus quelques règles par piste. Cela prouve qu'une
piste reste un **thème** du Bestiaire (`data-kind` + palette), pas une refonte du code.

Éléments communs aux trois pistes :

- **Bibliothèque en étagère** : carnets en couverture (couleur, motif lin, pointillés, vagues,
  carreaux, image importée ou couverture dessinée au stylet), tranche, élastique ou marque-page,
  cadenas pour le journal verrouillé. Les pages et documents récents s'affichent en miniatures de
  leur contenu.
- **Dossiers en pochettes de couleur** avec onglet, bannière d'image, icône, tampon, vue grille
  ou liste, épinglés en premier. Les **dossiers intelligents** (filtres enregistrés) apparaissent
  dans la barre latérale.
- **Accueil en « bento »** de widgets choisis par l'utilisateur : page du jour, citation du jour,
  tâches du jour (avec les signes du bullet journal •, ×, >), récents en tranches de livres,
  grille d'habitudes, souvenir « il y a un an ».
- **Page de journal** : date en grand, humeur, météo saisie à la main, photos en polaroïds, texte
  au clavier et encre au stylet sur la même page, washi tape décoratif, calendrier et « ce
  jour-là » dans la barre latérale, état du verrou visible, rappel de confidentialité.
- **Coque allégée** : une barre étroite à gauche, une barre latérale contextuelle et un contenu
  qui respire. La recherche n'apparaît qu'une fois.

### Piste A : « Papeterie »

| Bibliothèque                                             | Dossier                                             |
| -------------------------------------------------------- | --------------------------------------------------- |
| ![](design/maquettes/captures/a-light-bibliotheque.webp) | ![](design/maquettes/captures/a-light-dossier.webp) |
| **Accueil**                                              | **Journal**                                         |
| ![](design/maquettes/captures/a-light-accueil.webp)      | ![](design/maquettes/captures/a-light-journal.webp) |

Inspiration : papeterie japonaise, carnets Moleskine et Traveler's Notebook.

- **Couleurs** : fond crème, encre bleu nuit, accent terre cuite. En sombre, indigo d'encre (`a-dark-*`).
- **Typographie** : titres en serif à l'ancienne, interface en sans-serif, écriture manuscrite
  pour le journal.
- **Formes** : petits arrondis, étagère en bois, étiquettes collées sur les couvertures,
  matières (lin, papier pointillé).
- **Pour** : la plus chaleureuse ; colle à la demande « carnets et dossiers élégants » ; idéale
  pour le journal, le bullet journal et le stylet.
- **Contre** : moins naturelle pour les écrans « projet », roadmap et tableaux de bord ; risque
  de pastiche si les matières sont trop appuyées.

### Piste B : « Studio »

| Bibliothèque                                             | Dossier                                             |
| -------------------------------------------------------- | --------------------------------------------------- |
| ![](design/maquettes/captures/b-light-bibliotheque.webp) | ![](design/maquettes/captures/b-light-dossier.webp) |
| **Accueil**                                              | **Journal**                                         |
| ![](design/maquettes/captures/b-light-accueil.webp)      | ![](design/maquettes/captures/b-light-journal.webp) |

Inspiration : Craft, Things, Arc. Une application moderne et lumineuse.

- **Couleurs** : gris très clair, couleurs vives en aplat ou en dégradé, accent indigo.
- **Typographie** : sans-serif seul, titres serrés.
- **Formes** : grands arrondis (16 px), surfaces en verre dépoli, ombres douces, aucune étagère.
- **Pour** : la plus polyvalente ; à l'aise pour les projets, les diagrammes et les tableaux de
  bord ; la plus simple à rendre accessible.
- **Contre** : la moins « carnet » ; on retombe vite dans le générique si la personnalisation
  par carnet n'est pas là.

### Piste C : « Lanterne » (l'identité du Bestiaire)

| Bibliothèque                                            | Dossier                                            |
| ------------------------------------------------------- | -------------------------------------------------- |
| ![](design/maquettes/captures/c-dark-bibliotheque.webp) | ![](design/maquettes/captures/c-dark-dossier.webp) |
| **Accueil**                                             | **Journal**                                        |
| ![](design/maquettes/captures/c-dark-accueil.webp)      | ![](design/maquettes/captures/c-dark-journal.webp) |

Inspiration : le site du Bestiaire (fond `#0c0e14`, or `#f6c65b`, halos violet, sarcelle et
braise), lanternes, dorure à chaud.

- **Couleurs** : sombre d'abord, couvertures en tons de pierres précieuses avec un filet doré.
  En clair, parchemin `#f6f3ec` et or brun, comme le site (`c-light-*`).
- **Typographie** : serif italique pour les étiquettes et les titres.
- **Pour** : la plus reconnaissable dans la suite ; continuité directe avec le site et les
  autres applications ; élégante le soir.
- **Contre** : le sombre d'abord convient moins à l'écriture de jour et au papier ; l'or demande
  un contrôle strict des contrastes (texte sur or ≥ 7:1 en contraste élevé).

### Retenu : A + C, avec la structure de B

Retenir la **piste A « Papeterie » comme direction par défaut** pour la bibliothèque, les
carnets, le journal et l'accueil. Livrer la **piste C comme thème « Lanterne »** de la famille
Bestiaire, qui en est la variante sombre identitaire. Reprendre de la piste B la **structure en
bento** de l'accueil et la sobriété des écrans « Projet » et « Tableau de bord ».

Techniquement, c'est un seul système. Les palettes du Bestiaire (`data-kind`, `data-palette`)
s'appliquent à toute l'application, puis une **apparence par carnet, dossier ou page** (police,
papier, accent, couverture) se superpose localement. Voir ADR 0010.

## 3. Principes de design pour la suite

0. **Grand public d'abord, puissant ensuite.** Notylus doit ressembler à une belle application
   d'écriture, pas à un IDE. Les codes visuels des outils de développement (thèmes Darcula ou
   One Dark, barre d'activité, panneaux gris, en-têtes en capitales) sont proscrits de
   l'interface par défaut. La puissance (panneaux, raccourcis, CSS libre, coloration du code)
   reste accessible, sans s'imposer.

1. **Un objet a l'air de ce qu'il est.** Un carnet a une couverture et des pages. Un dossier est
   une pochette. Un diagramme montre un aperçu de ses nœuds. Un tableau de bord montre ses
   indicateurs.
2. **Une intention avant une valeur.** Les réglages proposent « Papier chaud », « Encre bleue »
   ou « Couverture en lin », et l'éditeur de jetons reste accessible en mode avancé.
3. **Personnaliser au bon niveau.** On règle le thème global une fois. L'apparence d'un carnet,
   d'un dossier ou d'une page s'ajuste depuis l'objet lui-même (menu « Apparence »).
4. **Le mouvement explique.** L'ouverture d'un carnet se fait depuis sa couverture (transition
   d'élément partagé Motion `layoutId`). Le feuilletage suit le geste. Glisser une page affiche
   une ombre et un emplacement de dépôt. Tout est coupé par « réduire les animations ».
5. **Des états vides illustrés** avec une action principale, jamais une page blanche.
6. **Aucune couleur en dur.** Tout passe par les jetons, y compris les couvertures, les
   autocollants recolorables et les papiers (`paper.ts` lit les variables du thème).
7. **Le clavier et le stylet sont des citoyens de première classe** : chaque action a un raccourci
   nommé (`shortcuts.ts`), et chaque outil d'encre est accessible au stylet sans passer par une
   barre d'outils lointaine.
8. **Des sons discrets, facultatifs et désactivés par défaut** : page tournée, case cochée.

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
