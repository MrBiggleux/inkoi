<p align="center">
  <img src="public/icon.svg" width="96" alt="Inkoi" />
</p>

<h1 align="center">Inkoi</h1>

<p align="center">
  Documents à blocs, carnets manuscrits et IA — <strong>local-first, sans abonnement</strong>.<br/>
  Windows · macOS · Linux · Android · iOS (démonstration dans le navigateur)
</p>

> **Anciennement Notylus** (renommée en novembre 2026, ADR 0015) : une installation existante retrouve ses pages,
> ses clés et son coffre de synchronisation après la mise à jour.

---

Inkoi réunit dans une seule application ce qu'on trouve d'habitude dans plusieurs :

| Inspiration           | Dans Inkoi                                                                              |
| --------------------- | --------------------------------------------------------------------------------------- |
| **Notion**            | pages et dossiers, blocs, menu `/`, bases de données (tableau, kanban, calendrier)      |
| **Craft**             | rendu soigné, typographie, thèmes très personnalisables, animations                     |
| **GoodNotes**         | carnets manuscrits : stylet avec pression, 16 papiers (partition, Cornell, millimétré…) |
| **Excel / Numbers**   | tableur avec formules (noms français), graphiques                                       |
| **Todoist / Rappels** | tâches avec échéances, rappels et notifications système                                 |

Vos données restent sur votre appareil (SQLite), et s'emportent en une seule archive quand vous le voulez. Avant
chaque mise à jour du format de la base, une copie est faite automatiquement (dossier `backups/`, 5 gardées).
L'IA, désactivée par défaut, fonctionne avec **votre** clé (Claude, OpenAI, Gemini), votre abonnement
**GitHub Copilot** ou un **modèle local** (LM Studio, Ollama…) ; les clés restent dans le trousseau du système.

## Fonctionnalités

- 🗂️ **Pages et dossiers** : arborescence, glisser-déposer pour ranger, « Déplacer vers… », menu contextuel complet
  (sous-page, tout déplier ou replier, copier le lien, zone vide), sélection de plusieurs pages (déplacer, épingler,
  supprimer d'un coup), fil d'Ariane, duplication,
  **corbeille** (une page supprimée part avec ses sous-pages, « Annuler » la ramène, restaurable 30 jours par défaut)
- 📄 **Documents** : titres, listes, tâches, citations, code, **couleur du texte, surlignage et fond de bloc** (teintes,
  couleur libre avec sélecteur et couleurs récentes, **dégradés** prêts à l'emploi ou personnalisés),
  menu `/` classé par groupes, **blocs de calcul** avec aide et autocomplétion des fonctions, **calcul dans le texte**
  (`12 × 3 =` puis espace)
- 🔤 **Barre de la sélection** façon Word : gras, italique, souligné, barré, **exposant**, **indice**, code,
  surlignage, couleurs, **changement de casse** (Maj + F3 comme dans Word), lien, **effacer la mise en forme** (le
  lien reste), sur deux rangées sur un écran étroit ;
  **caractères spéciaux** (`/Caractère spécial`, onglet Insérer, palette) : typographie et espaces insécables,
  lettres accentuées et serbes, monnaies, mathématiques, grec, flèches, symboles, fractions, recherche dans les trois
  langues et récents. Exposant et indice suivent dans les exports (PDF, Word, Markdown, HTML), le livre et les imports
  Word, OneNote et Markdown
- 🧱 **Blocs** : blocs et titres **dépliants** (avec l'**avancement** de leurs cases, rappelé pour la page dans son
  en-tête), **encadrés** (emoji et teinte), **tableaux** (en-tête, ajout/suppression
  de lignes et colonnes, largeurs ajustables), **2 à 4 colonnes** redimensionnables
- 🖼️ **Médias** : **images** importées, collées ou glissées (taille réglable, légende, **menu** au clic droit ou par le
  bouton « … » : enregistrer sous, copier, ouvrir en grand, remplacer, mettre en couverture, supprimer), **fichiers joints** avec lecteur
  intégré pour les PDF, l'audio et la vidéo
- 📑 **Liens entre pages** : `/Page` crée une sous-page, `[[` mentionne une page (ou la crée), titres toujours à jour,
  **rétroliens** (« Mentionnée dans… ») en bas de page ; `[[` propose aussi les **lignes des bases** : la mention
  porte l'icône et le titre de la ligne, l'ouvre, et la ligne a ses propres rétroliens
- ❝ **Citation de bloc** et **bloc synchronisé** (commande « / ») : un bloc d'une autre page, cité avec sa source ou
  montré en entier et tenu à jour (modifié dans sa page) ; rétroliens, ouverture au bloc, recopié à l'export
- 🧮 **Blocs avancés** : **table des matières** à jour en direct, **équations** LaTeX (KaTeX) en bloc ou en ligne
  (`$E = mc^2$`), **diagrammes Mermaid** avec aperçu en direct, **bloc diagramme** (formes, carte mentale ou tableau
  blanc, modifié dans une fenêtre, exporté en image dans tous les formats ; un organigramme Mermaid s'y convertit), **assistant du diagramme** (générer une carte mentale ou un logigramme depuis un texte, compléter un diagramme, le transformer en plan ou en tâches, toujours avec un aperçu), **intégrations** (YouTube, Vimeo, Figma, Google Maps,
  CodePen, Spotify, Google Docs…), **dessin** au stylet au milieu d'un document (outils des carnets : gommes, formes, lasso, papier ; le stylet posé
  sur un paragraphe vide crée le dessin), **vue d'une base de données**
  (tableau, kanban, calendrier) dans une page
- 💻 **Code** : coloration syntaxique (30 langages, détection automatique), choix du langage, bouton Copier
- 🎙️ **Notes vocales** (`/Note vocale`, micro de la note rapide) : enregistrer, pause, terminer, durée et niveau du
  micro, choix du micro ; son écrit au fil de l'eau et retrouvé après une fermeture ou un plantage ; lecture à 1×,
  1,5× ou 2× avec la position gardée ; **import de dictaphone** (MP3, M4A, WAV, OGG, FLAC…, une note datée par
  fichier) ; **transcription sur l'appareil** (Whisper, modèle téléchargé une fois et vérifié) ou, au choix, par le
  fournisseur d'IA s'il transcrit (OpenAI, modèle local, compatible : seul ce son part, au clic) en phrases
  horodatées : un clic lit le son à cet endroit, « Corriger » modifie le texte ; **transcription automatique** en option (Réglages › Général, désactivée
  par défaut), à la fin d'un enregistrement et à l'import, sur l'appareil seulement ; **mise en forme par l'IA** (texte seul : titre, résumé, sections,
  tâches, dates en mentions). Sans ce choix, aucun son ne quitte l'appareil
- ▶️ **Blocs de commande** (`/Commande`, ou « Commande » sur un bloc de code) : une commande (`npm run build`…) à
  lancer d'un clic dans un dossier choisi sur l'appareil, sortie colorée en direct, code de retour, durée, bouton
  Arrêter ; **jamais d'exécution automatique** (ni à l'ouverture, ni à la synchronisation, ni à l'import, ni par
  l'IA), confirmation de la commande exacte la première fois, réglage désactivé par défaut
- 🔘 **Bouton** (`/Bouton`) : insère un modèle sous lui ou dans une sous-page, ou lance une action d'un connecteur
  (commenter une issue, créer un ticket) après une fenêtre qui montre tout ce qui va partir
- 📅 **Dates, rappels et mentions** : `@` propose dates (« demain 9h » crée un rappel), pages et personnes ;
  `/Rappel` ; les rappels et les dates écrites dans une tâche apparaissent dans le panneau Tâches ; emojis avec `:`
  (`:fusée:` donne 🚀, noms français et anglais)
- ⠿ **Poignée de bloc** : `+` pour insérer, glisser pour déplacer un bloc ou une ligne de liste (repère d'insertion,
  `Ctrl` / `⌥` pour copier), menu Transformer en, Couleur (texte ou fond), Dupliquer, Monter / Descendre, Supprimer
- Ⓜ️ **Markdown interprété** : coller `# Titre`, des listes, un tableau… donne la mise en forme correspondante ;
  commande « Interpréter le Markdown » pour un texte déjà saisi
- 😀 **Icônes de page** : tous les emojis (catégories, recherche, récents, teinte de peau) ou vos propres images
- 📝 **Description de page** sous le titre, en Markdown léger, affichée ou masquée, synchronisée avec la page
- 🖼️ **Couvertures** façon Notion : dégradés, couleurs, image importée (réduite, stockée hors ligne) ou lien, repositionnable ;
  une **image du contenu** devient la couverture (menu de l'image), et la couverture repasse dans le contenu, sur une page
  comme sur la fiche d'une ligne
- ⚡ **Note rapide** : double-clic sur l'icône de la zone de notification (ou son menu, la palette, un raccourci
  global facultatif) ; petite fenêtre toujours au premier plan, Markdown léger, rangée dans « Notes rapides »
- 🪟 **Fenêtre** rouverte à la taille et à la place où on l'a laissée (agrandie ou plein écran compris)
- 🗂️ **Onglets** : plusieurs pages ouvertes, épinglables, réordonnables, gardés au redémarrage avec le défilement
  de chaque page ; ils sont dans la barre de titre, seule barre du haut. Partout où une page s'ouvre (arbre, lien ou
  mention, carte, rétrolien, palette, accueil, bibliothèque, dossier, ligne d'une base, tâche) : Ctrl + clic, clic du
  milieu ou Ctrl + Entrée l'ouvrent dans un nouvel onglet, comme « Ouvrir dans un nouvel onglet » du clic droit (appui
  long au doigt) ; bouton « + » (`Ctrl + T`) pour un onglet neuf sur l'accueil
- 🗂️ **Encart de fichiers** (`/Fichiers`) : zone de dépôt toujours visible, sélection multiple, fichiers rattachés à
  ouvrir, enregistrer sous, réordonner ou retirer ; les encarts vides de Notion sont gardés à l'import
- 📎 **Pièces jointes** : **disposition** au choix (ligne, carte avec vignette, ou lecteur dans la page pour les PDF,
  sons, vidéos et images), par le menu du fichier ou l'onglet Format ; **aperçu en fenêtre** d'un clic sur une ligne
  ou une carte : PDF, son, vidéo, image, texte, CSV et code (les 256 premiers Ko)
- 🔗 **Aperçus de liens** : coller une adresse dans une ligne vide crée une carte enrichie (titre, description, image,
  vignette vidéo — Open Graph, Twitter Cards, oEmbed YouTube / Vimeo / Spotify…), commande `/Aperçu de lien`,
  carte au survol des liens du texte (ouvrir, copier, modifier, convertir en aperçu, ou transformer en carte un
  paragraphe fait d'un seul lien), **disposition** au choix dans l'onglet Format (ligne, petite carte, carte, ou
  lecteur pour une vidéo, chargé au clic), **titre et description modifiables** (jamais écrasés par une
  actualisation, « Rétablir » rend ceux du site), `Ctrl/⌘ + clic` pour ouvrir
- 🗃️ **Bases de données** : propriétés typées (texte, nombre, **monnaie**, sélection, étiquettes, date, case, lien, e-mail, téléphone, **fichiers et médias**, **formule**, **relation** vers une autre base ou la même, **cumul** : nombre, somme, moyenne, min, max des lignes liées),
  vues **tableau** (agrégats en pied de colonne, lignes regroupées en sections repliables par « Grouper »), **kanban** (colonnes, couleurs, glisser-déposer au doigt ou à la souris, groupes repliables qui traversent les
  colonnes),
  **calendrier**, **chronologie** (Gantt façon Microsoft Project : barres à glisser et étirer, jalons, avancement,
  regroupement par phase, **dépendances** fléchées qui décalent les tâches suivantes ; modèle « Planning de projet »), **galerie**, **liste** et **blog** (image de carte tirée de la
  couverture, d'une propriété Fichiers ou du contenu ; groupes repliables) et **formulaire** (une ligne ajoutée par envoi) ; groupes sur toute propriété (sélection, étiquettes, case, texte, lien, nombre ; groupes vides masquables), **lignes ouvertes comme des pages** (icône devant le titre dans chaque vue, couverture en dégradé, couleur ou image, une image du contenu mise en couverture et la couverture déplacée dans le contenu, fiche avec l'en-tête d'une page ; une ligne s'ouvre en volet, en pleine page dans la coque ou dans un onglet, par le menu de sa fiche, `Ctrl + clic` ou le clic du milieu ; Insérer, Format et le sommaire d'Infos agissent sur son contenu), onglets des vues à glisser, avec un menu contextuel (renommer, dupliquer, déplacer) ; filtres « et » / « ou » en groupes, dates relatives (« aujourd'hui », « il y a une semaine ») et périodes, tris, recherche, fiche détaillée avec un contenu riche comme un document (commande « / », cases à cocher, ticket Jira ; aperçu sur la carte du kanban ; navigation, « Nouvelle ligne » / `Ctrl + Entrée`),
  import/export CSV
- ⏰ **Tâches et rappels** : échéances avec heure, rappels (à l'heure, 5 min… 1 jour avant), notification système, panneau des échéances
  (en retard, aujourd'hui, demain…) avec coche rapide ; les cases à cocher datées écrites dans la fiche d'une ligne de
  base y entrent aussi, avec leur base et leur ligne, et s'ouvrent sur la case
- 🖼️ **Portfolios** : images, vidéos (YouTube, Vimeo… ou fichiers), liens avec aperçu, fichiers et notes rassemblés en
  mosaïque, grille ou liste ; ajout par glisser-déposer ou collage, étiquettes, filtres, recherche, visionneuse au
  clavier ; bloc `/Portfolio` pour les montrer dans un document
- 🚀 **Projets** : une page qui réunit l'état, le début et l'échéance, une description, des **jalons** en frise (retards
  signalés, avancement) et toutes les pages du projet par rôle (idées, documents, diagrammes, roadmap, tâches) ; les
  pages rattachées voient le projet dans leurs rétroliens, et les tâches datées des pages du projet se cochent sur place
- 📊 **Tableaux de bord** : des widgets sur une grille de 12 colonnes, déplacés et redimensionnés à la souris, au doigt
  ou au clavier ; **nombre de lignes** d'une base ou d'une de ses vues (calculé par le cœur, les lignes de chaque base lues
  une fois pour tous les widgets) et **notes**
- 🗺️ **Diagrammes** : organigrammes et logigrammes façon Visio / draw.io, **bibliothèque de 148 formes** en 10 catégories
  (général, flèches, logigramme, BPMN, UML, entité-relation, organigramme, réseau et infrastructure, maquettes,
  pictogrammes) avec recherche, formes récentes et glisser-déposer, **import draw.io et Visio** (`.drawio`, `.xml`,
  `.drawio.svg`, `.vsdx`), connecteurs entre leurs points d'accroche avec texte, tracé droit, à angles droits ou courbe, flèches et
  pointillés, couleurs, poignées de taille, guides d'alignement, aligner et répartir, dupliquer, annuler / rétablir,
  aimantation à la grille, vue d'ensemble, entièrement au clavier (Tab, flèches, C pour relier) ; **cartes mentales au
  clavier** (Tab : enfant, Entrée : frère, Maj+Tab : remonter, Espace : replier, Alt+flèches : réorganiser), rangées
  toutes seules de part et d'autre du sujet central, une couleur par branche, fluides à 500 nœuds ; un diagramme déjà passé
  en **mode tableau** garde l'encre des carnets (stylo, surligneur, gomme, formes reconnues, lasso sur l'encre et les
  formes), ses notes et ses cadres qui emportent leur contenu, et se modifie comme avant ; ce mode ne se crée plus (les
  nouveaux tableaux sont des pages Tableau blanc), et « Convertir en tableau blanc », dans le menu de la page, en tire
  une copie en page Tableau blanc, avec un compte rendu, sans toucher au diagramme
- 🧭 **Tableaux blancs** : un type de page à part, sur un **plan sans bord** qui occupe **toute la surface de la
  page** (le titre est posé sur le canevas, s'efface pendant que l'on dessine, et l'on dessine dessous) : déplacement (molette, deux doigts,
  barre d'espace, outil Main) et zoom de 2 % à 800 % sous le pointeur, encre des carnets (stylo, surligneur, gomme
  par tracé ou par zone, formes reconnues à la tenue immobile ou redressées après coup, lasso et sélection),
  stylet seul avec rejet de la paume, annuler /
  rétablir, fond uni, à points, quadrillé ou ligné, mini-carte, plan des cadres, tout au clavier ; **post-its,
  textes, formes de base, cadres, images** (en pièces jointes) **et décorations** (celles des carnets) à poser, déplacer, redimensionner, faire pivoter
  et empiler, teintes du thème, taille du texte, **texte riche** sur place (gras, italique,
  barré, listes à puces, numérotées et à cocher, liens vers une page ou le web), **barre flottante** de la sélection (teinte, contour ou
  remplissage, police, aligner, devant ou derrière, supprimer), **collage** d'une image, d'un texte ou d'objets
  copiés d'un tableau, dépôt d'un fichier d'image, onglet Insérer avec **toute la bibliothèque de formes** des
  diagrammes (clic ou glisser) et les **modèles** (rétrospective, analyse SWOT, carte d'empathie, semaine), posés en
  un groupe d'objets ordinaires à côté de ce qui est déjà là et annulés d'un geste ; **connecteurs** entre objets (droits, à angles droits ou courbes, flèches,
  pointillés, teinte, étiquette écrite sur place), qui suivent leurs objets, se rattachent par leurs bouts, se
  créent au clavier, et restent, en pointillés, quand un objet relié est supprimé ; la dernière vue est gardée
  sur l'appareil, le tableau est rangé par régions et synchronisé région par région, le texte d'un objet fusionné
  comme celui d'un document ; **exports PNG, SVG et PDF** du tableau entier, d'un cadre ou de la sélection (PDF
  d'une page par cadre, à sa taille, en vectoriel ; image réduite, et dit, au-delà de ce que l'appareil sait
  peindre), aux couleurs d'impression quel que soit le thème, et **impression** (une feuille par cadre) ; **bloc
  « Tableau blanc » dans un document** : l'aperçu d'un cadre, par référence et toujours à jour, qui ouvre le
  tableau à cet endroit, compte dans les rétroliens et sort dans les exports du document
- 📊 **Tableur** : formules type Excel (`=SOMME(B2:B7)`, `SI`, `NB.SI`, `ARRONDI`… en français ou en anglais, séparateur `;` ou `,`),
  formats monétaire / pourcentage, copier-coller avec Excel, annulation, graphiques (barres, courbes, aires, anneau),
  **classeurs de plusieurs feuilles** (onglets à renommer, déplacer, supprimer ; formules entre feuilles `=Ventes!B3`),
  **insertion et suppression de lignes et de colonnes** avec les références mises à jour comme dans Excel (`#REF!`
  pour une cellule supprimée, plage rétrécie), **poignée de recopie** (suites de nombres, de dates, « Semaine 1, 2… »,
  formules aux références relatives ; `$` pour figer), Ctrl+D / Ctrl+R, collage qui décale les références,
  **dates** calculables (`=A1+7`, `DATE`, `ANNEE`, `MOIS`, `JOUR`, `JOURSEM`, `FIN.MOIS`, `MOIS.DECALER`, format
  « Date ») et **plages entières** (`=SOMME(B:B)`), **couleurs de texte et de fond** et **mise en forme conditionnelle**
  (comparaisons, texte, formule, échelle de couleurs, barres de données ; reprise par les exports), **import et
  export Excel (.xlsx)** : feuilles, formules, formats, couleurs, largeurs et règles conditionnelles, relu par
  LibreOffice, **graphique d’un tableur dans un document** (bloc « / », à jour avec
  ses données), comme le **graphique d’une base** (calcul, regroupement, forme et vue au choix)
- ✍️ **Carnets manuscrits** de plusieurs pages (miniatures pour aller, insérer, **dupliquer une page entière ou vierge**
  (son papier, sa taille et son fond PDF : la page d'un planificateur se réutilise sans réimporter le PDF), réordonner, supprimer ; zoom Ctrl +
  molette, pincer ou boutons ; papier par page) ; **lasso** pour déplacer, redimensionner, pivoter, recolorer, dupliquer
  et copier des tracés d'une page à l'autre : pression du stylet, événements regroupés, bouton gomme, gomme par tracé ou par zone, surligneur sous l'encre (4 couleurs),
  formes reconnues après un maintien ou redressées après coup au lasso (trait, flèche, rectangle, cercle, ellipse,
  triangle, losange), rejet de la paume dès qu'un stylet est détecté,
  images (import, collage, glisser-déposer) et zones de texte dans la police du carnet, sous l'encre, prises au lasso et
  exportées en PDF et SVG, **PDF à annoter** (une page du carnet par page du PDF, à sa taille : un planificateur en
  paysage remplit ses pages, et une page vierge ajoutée ensuite a la taille de sa voisine ; rendu à la demande par pdf.js ; export
  du PDF annoté avec les pages d'origine vectorielles sous l'encre, au poids de l'original ; impression avec les
  pages du PDF sous l'encre, rendues à 300 ppp pour la feuille, l'attente montrée sur un gros carnet ; un PDF
  introuvable ou une page illisible n'arrête ni l'export ni l'impression, et c'est dit ; **liens du PDF** suivis avec l'outil Liens, au
  clavier aussi, avec retour à la page quittée et confirmation avant un lien sortant), 16 papiers
  (lignée, Seyès, Cornell, partition, tablature, millimétré, isométrique, storyboard, liste de tâches…) en 4 teintes dont ardoise
- 🗃️ **Espaces** : plusieurs arborescences dans la même base (travail, livre, maison…), sélecteur en tête du panneau
  Pages et raccourci, page rangée avec sa branche dans un autre espace, recherche dans l'espace puis partout, filtre
  « espace » de la bibliothèque, des dossiers intelligents et des tâches ; liens et tâches restent communs. Avec un seul
  espace, rien ne change
- 🏷️ **Étiquettes** : posées sous le titre de chaque page (suggestions des étiquettes existantes), panneau Étiquettes
  de l'espace affiché (nombre de pages, plusieurs étiquettes à la fois, renommer ou fusionner, retirer partout),
  synchronisées avec la page et reprises par les dossiers intelligents
- 🧩 **Modèles** : 30 modèles dans la direction « Papeterie », chacun avec son apparence et sa couverture (**tableaux
  blancs** prêts à remplir : rétrospective, analyse SWOT, carte d'empathie, semaine ; tâches, gestion
  de projet, **projet logiciel** (page Projet avec carte d'idées, roadmap fléchée, tableau des tâches et notes de
  version, déjà rangées par rôle), CRM, budget, devis, habitudes, suivis, réunion avec actions datées envoyées au panneau Tâches, liste de
  lecture avec avancement et fiches de citations, voyage avec photos et carte simplifiée hors ligne, notes Cornell,
  livre de recettes en galerie avec fiche mise en page (photo, pastilles, ingrédients et étapes) imprimable en A4 ou A5,
  mode « en cuisine » plein écran étape par étape, liste de courses par rayon et import d'une recette depuis une page
  web (format schema.org, désactivé par défaut), livre de recettes en PDF (sommaire par catégorie, une ou deux
  recettes par page),
  partition, livres **Roman** et **Essai** prêts à écrire et à exporter…) et modèles personnels
- 📤 **Export et impression** : PDF, Word (.docx), Markdown, HTML, CSV, SVG selon le type de page ; diagrammes en SVG,
  PNG ou PDF, et synchronisés forme par forme (deux appareils qui modifient le même diagramme gardent tout)
- 📦 **Toutes mes données** (Réglages › Données) : une archive ZIP lisible (pages en JSON, pièces jointes, réglages,
  aucun secret) et son import sans rien écraser, dans un dossier à part ; récupération des données de l'ancienne
  version web
- 🪶 **Alléger les pages** (Réglages › Données) : les images restées dans le contenu des pages deviennent des pièces
  jointes, une page à la fois, après une version de chacune ; une page de plus de 2 Mo le propose d'elle-même. Les
  entrées du journal ne sont pas touchées
- 🧹 **Place sur le disque** (Réglages › Données) : taille de la base, de ses versions et des pièces jointes ;
  « Compacter la base » rend au disque la place libérée (pages supprimées ou allégées, versions retirées) et dit la
  taille avant et après. La base est contrôlée avant et après, et reste comme elle était en cas d'échec
- 📎 **Pièces jointes** (Réglages › Données) : chaque fichier joint, son aperçu, son poids, sa date et ce qui le cite
  (pages, lignes, versions, corbeille), avec un lien qui ouvre la page ou la ligne ; tri, recherche, filtre des
  orphelines. Une pièce jointe que seule une version ou la corbeille cite n'est pas dite orpheline, ni un fichier de
  moins de 7 jours, ni celui d'une entrée du journal verrouillé (« inconnue »). Les orphelines se mettent de côté
  (choix, confirmation qui dit leur nombre et la place rendue), restent lisibles et se remettent pendant 30 jours,
  puis sont retirées de l'appareil et du coffre de synchronisation si rien ne les cite d'ici là ; un autre appareil
  où une page les cite encore les garde
- 📥 **Import depuis Notion** (Réglages › Données) : un export « Markdown & CSV » (ZIP, exports découpés compris),
  sans compte ni réseau : arborescence, titres, icônes, listes, cases à cocher, encadrés, dépliants, code, équations,
  tableaux, images, pièces jointes, bases typées dont chaque ligne garde son contenu et son icône, liens entre pages
  réécrits (un lien vers une ligne mène à la ligne) ; rien n'est écrasé, pas de doublon au
  second import, et un rapport liste ce qui n'a pas pu être converti tel quel ; ou directement depuis l'API avec le
  **connecteur Notion** (Réglages › Connecteurs) : jeton d'intégration au trousseau, choix des pages et bases dans un
  arbre, lecture seule, débit de Notion respecté, import annulable, mise à jour d'une page déjà importée seulement
  après confirmation ; arborescence et ordre des pages gardés (même en cochant une page et ses sous-pages), icônes et
  couvertures (images de Notion téléchargées), lignes des bases avec leur contenu, leur couverture et leur icône,
  liens vers une ligne qui y mènent, propriétés
  Fichiers, formats monétaires, vues des bases (tableau, kanban, calendrier, chronologie, galerie, liste : filtres,
  tris, regroupements, image des cartes), signets en aperçus de liens
- ✏️ **Import depuis Craft** (Réglages › Données) : un export Markdown d'un dossier ou d'un document (ZIP ou `.md`),
  sans compte ni réseau : dossiers et sous-pages à leur place (ordre des liens du document parent), images et
  fichiers, surlignage `==…==`, encadrés, liens entre documents réécrits, blocs lien et vidéo en aperçus de lien ;
  mêmes règles que Notion (rien n'est
  écrasé, pas de doublon au second import, rapport) ; ou directement depuis l'API Craft Connect avec le
  **connecteur Craft** (Réglages › Connecteurs, sans export, à préférer pour un espace entier : les sous-pages
  restent des pages) : adresse de la connexion API (et jeton éventuel) au trousseau, choix des documents, lecture
  seule au débit de Craft, import annulable. **Réimport** : avec « Mettre à jour les pages déjà importées », une
  page non modifiée dans Inkoi prend sa version de Craft (place, étiquettes, apparence et liens gardés, version
  d'avant dans l'historique), une page modifiée est gardée et nommée dans le rapport, rien n'est supprimé
- ✍️ **Import d'une sauvegarde Goodnotes** (Réglages › Imports, le ZIP de la sauvegarde) : dossiers et leur icône,
  un carnet par carnet, pages dans l'ordre et à la taille de leur fond PDF (planificateurs en paysage compris),
  chaque PDF gardé une seule fois en pièce jointe ; lecture carnet par carnet hors du fil de l'interface, avancement
  et annulation (les carnets arrivés restent complets) ; rien n'est écrasé (dossier daté), pas de doublon au second
  import, « Mettre à jour les carnets déjà importés » ajoute les pages nouvelles sans toucher aux pages annotées ;
  tracés, zones de texte et images pas encore repris, comptés au bilan carnet par carnet
- 📓 **Import depuis OneNote** (connecteur OneNote, Réglages › Connecteurs) : connexion Microsoft dans le navigateur
  (application à inscrire dans Microsoft Entra, [guide](docs/ONENOTE.md)), choix des sections dans l'arbre des
  carnets, lecture seule ; carnet → dossier, sections et pages dans leur ordre avec leurs sous-pages, mise en page
  libre ramenée au flux, cases « À faire », tableaux, images, pièces jointes, encre en bloc dessin ; rien n'est écrasé
- 🌍 **Langues** : français, anglais et serbe (latin), au choix dans Réglages › Général (celle du système au
  premier lancement) ; dates et nombres suivent la langue, tous les écrans sont traduits
- ❓ **Aide intégrée** (F1, bouton ? de la barre de titre, palette) : un guide par fonction, recherche sans accents,
  liste des raccourcis avec les touches du système, et **notes de version** ouvertes une fois après une mise à jour
  (« Fermer et ne plus montrer », réglage dans Réglages › Général)
- ⬆️ **Mises à jour automatiques** depuis les releases GitHub : recherche au lancement puis toutes les 6 heures
  (désactivable, préversions au choix), pastille dans la barre de titre, notes de la version, installateur vérifié
  par son empreinte SHA-256 et sa signature avant d'être lancé (une signature absente ou invalide est refusée),
  « Ignorer cette version »
- 🎨 **Interface** : thèmes propres à Inkoi (**Koï**, par défaut, **Pivoine** et **Nénuphar**, chacun avec sa nuit :
  Koï de nuit, Figue, Étang) et thèmes Papeterie, Lanterne, Brume et Ardoise, en clair et en sombre ; un profil déjà
  en service garde le thème qu'il avait ; deux thèmes à contraste élevé (pris automatiquement quand le système le
  demande), **halos** de la couleur d'accent sur le fond de la fenêtre (réglage « Halos », absents en contraste
  élevé), suivi du thème système, coloration du code au choix
  (automatique ou celle de Darcula / IntelliJ, GitHub, Solarized, One Dark, Nord), couleurs ajustables
  (sélecteur avec transparence et pipette), polices,
  densité, arrondis, ombres, disposition, vitesse des animations, CSS libre — export/import en JSON ; **mes thèmes**
  (enregistrer, renommer, dupliquer) et **packs** `.inkoi-pack` (thèmes, styles de page, images de décoration et leurs
  collections au choix ; un pack sans thème garde le thème en place) ; états vides
  illustrés (dessins aux couleurs du thème), transitions et petites animations coupées par « réduire les animations »,
  sons discrets facultatifs (désactivés par défaut)
- ✦ **IA** sur la sélection ou un bloc (poignée › Demander à l'IA) : améliorer, reformuler, résumer, continuer,
  traduire (8 langues), extraire les tâches (ajoutées à une base en un clic), ou consigne libre (« Demander à
  l'IA ») ; texte envoyé en Markdown, réponse au fil de l'eau (bouton Arrêter) insérée en vrais blocs. Sur toute la
  page (menu de la page) : **Traduire la page** et **Mettre en forme**, structure gardée, blocs enrichis laissés
  tels quels, un seul « Annuler ».
- ✨ **Commande « / IA »** : écrire au curseur sur une consigne (plan, idées, tableau, courriel…), résumer ou poursuivre
  la page ; rien de la page ne part sans le demander. Les cinq dernières commandes « / » s'affichent en tête du menu
  (« Récents »).
- 💬 **Assistant** (panneau ancrable, palette « Discussion avec l'IA ») : discussion en flux, page ouverte jointe
  seulement sur accord (jamais un journal verrouillé), réponse insérée en blocs d'un clic ; **Mes actions** :
  consignes enregistrées (Réglages › IA), proposées dans l'Assistant et dans le menu IA de la sélection ; **Outils des connecteurs**
  (désactivés par défaut) : l'assistant lit GitHub, Jira, Confluence… et n'écrit qu'après votre accord, chaque appel
  noté dans le journal des actions ; **serveurs MCP** (stdio ou HTTP, secrets au trousseau) : leurs outils dans
  l'Assistant, chaque appel sur votre accord ; **serveur MCP d'Inkoi** (désactivé par défaut) : Claude Code, Copilot,
  VS Code… cherchent et lisent vos pages et vos tâches en lecture seule, espaces au choix, jamais le journal
  verrouillé. Rien de l'IA n'apparaît tant
  qu'elle n'est pas activée. **Relire et corriger** (menu de la page ou de la sélection) : propositions barrées
  dans la page, acceptées ou refusées une à une, ou toutes d'un coup (un seul « Annuler »)
- 🔤 **Orthographe** sur l'appareil (Hunspell, sans IA ni envoi) : fautes soulignées, suggestions au clic droit,
  touche Menu ou F7, dictionnaire personnel ; français, anglais (US, UK) et serbe (Réglages › Général)
- 📖 **Définir** (IA activée) : sens d'un mot ou d'une expression dans sa phrase, nature, registre et synonymes,
  depuis le menu du correcteur, le menu IA de la sélection ou Ctrl+Maj+D ; un synonyme remplace l'expression d'un
  clic, la définition peut aller en note de bas de page ; seuls l'expression et sa phrase sont envoyés
- 🔌 **Connecteurs** : système de permissions, connecteur Webhook (n8n, Zapier, Make…) et connecteur **Jira**
  (Cloud ou auto-hébergé Server / Data Center, plusieurs sites) : commande `/Ticket Jira` avec recherche, ou collage
  d'une clé (`PROJ-123`) ou d'une adresse de ticket, pour une carte avec statut, type, personne assignée et priorité,
  et un menu contextuel (rafraîchir le statut, ou tous les tickets de la page en une requête) ; `/Liste Jira` (filtre
  enregistré ou requête JQL, tri et colonnes), `/Mes tickets Jira`, `/Tableau Jira` (Scrum ou Kanban d'un projet),
  notification des nouvelles assignations, tickets assignés dans les tâches (rappel à l'échéance) et tickets en
  cours où vous êtes mentionné ; connecteur **Confluence** (Cloud ou auto-hébergé, sites Jira Cloud repris avec leur
  jeton) : `/Pages Confluence favorites` et `/Pages Confluence suivies`, collage d'une adresse de page pour une carte
  (espace, dernier auteur, date), suivi d'une page (dans Inkoi, ou aussi dans Confluence après confirmation) et
  notification quand quelqu'un d'autre la modifie ; connecteur **Google Agenda** en lecture seule (un ou plusieurs comptes Google
  par OAuth avec votre propre identifiant client, ou adresse iCal secrète), agendas au choix, synchronisation
  incrémentale espacée et cache lisible hors ligne, évènements dans la vue calendrier des bases (bascule « Afficher
  Google Agenda ») et le panneau des tâches, et leurs rappels ; les commandes `/` d'un connecteur n'apparaissent que
  s'il est activé ; connecteur **GitHub** (github.com ou GitHub Enterprise Server, plusieurs comptes) : connexion
  par code quand l'application OAuth d'Inkoi existe, sinon jeton d'accès personnel (lien de création aux portées
  pré-remplies), test du compte avec limite de requêtes et portées manquantes, jetons au trousseau ; consultation
  hors ligne (dernières réponses gardées) et modifications faites sans réseau envoyées à son retour, avec une
  règle de conflit (le serveur gagne, votre version vous est proposée de nouveau) ; vue **Issues GitHub** (panneau Pages
  ou palette) : dépôt, filtres (état, étiquettes, personne, jalon, texte), liste virtualisée de 1 000 issues, issue
  modifiable à côté (titre, description, fermeture et réouverture, étiquettes, personnes, commentaires) et création ;
  bloc **Issue GitHub** dans les documents (« / Issue GitHub », ou adresse et `owner/dépôt#123` collées), affiché
  hors ligne depuis le cache ; **Projets GitHub** (Projects v2) : projets du compte, des organisations et du dépôt,
  vues enregistrées, colonnes par statut, champ à choix unique ou itération avec cartes à glisser (souris, doigt,
  clavier), liste, filtre façon GitHub, ajout d'une issue, consultation et déplacements hors ligne ; un élément de
  roadmap (ligne d'une chronologie) ou une page reliés à une issue en montrent l'état, et l'issue liste les pages qui
  la citent ; **Dépôts GitHub** : vue d'ensemble des dépôts du compte et des organisations (langage, étoiles, issues et
  PR ouvertes, dernier envoi), filtres, recherche et tri, liste virtualisée, consultable hors ligne ; **Pull requests
  GitHub** : à relire, les miennes, assignées et celles des dépôts suivis, avec vérifications, relecture et conflits,
  consultables hors ligne, et un bloc « Pull requests » dans les documents ; **Statistiques GitHub** d'une personne
  sur un dépôt (commits et lignes par semaine, PR et issues, sur 4 semaines à un an), graphiques thémés, relues au plus
  une fois par heure
- 🔄 **Synchronisation entre appareils**, chiffrée de bout en bout : par un dossier que vous synchronisez déjà
  (OneDrive, Google Drive, partage du NAS, Syncthing…), sans serveur ni compte. Phrase secrète (Argon2id) jamais écrite
  dans le dossier, clé gardée dans le trousseau du système, fichiers illisibles et noms opaques pour le stockage ; une page
  modifiée sur deux appareils garde la version la plus récente et conserve l'autre dans une copie ; le coffre se
  **déplace** vers un autre dossier sans en créer un nouveau (copie contrôlée, même appareil, rien n'est renvoyé) et se
  **copie** sur une clé USB, un disque externe ou un partage réseau ; les autres appareils le **rejoignent**, ou
  **changent de dossier** s'il a été déplacé. Le dossier doit rester **en entier sur chaque appareil** : réglez votre
  outil pour le garder toujours sur l'appareil (pas de fichiers « à la demande ») ; un fichier que l'outil n'a pas
  encore téléchargé est signalé dans les réglages et par l'indicateur, et lu dès son arrivée, sans rien perdre ; la
  bibliothèque des décors (**Mes images**) voyage aussi
- 📚 **Bibliothèque** (`Ctrl/⌘ + Maj + L`) : les carnets en étagère, couvertures (teinte, motif, tranche, étiquette,
  élastique ou marque-page) ou liste, épinglés en tête, miniatures du contenu des pages récentes, tri et filtres par
  type ; grille virtualisée et parcourue au clavier ; **éditeur de couverture** : teinte et motif, image importée,
  couverture dessinée au stylet ou dernière page du carnet (couvertures aux couleurs du thème en contraste élevé) ; un
  carnet s'ouvre comme un livre ; **dossiers** en pochettes de couleur, grille ou liste, tri et épinglés d'abord
- 🎨 **Apparence par objet** (onglet Style du panneau de droite, menu de la page) : police (dont Literata, Fraunces et trois
  manuscrites : Caveat, Kalam, Patrick Hand, embarquées hors ligne, licence OFL), papier (lignes, points, quadrillage),
  accent, largeur et fond propres à une page, un carnet ou un dossier, synchronisés avec elle ; couleurs ignorées en
  contraste élevé
- 📄 **Page en feuille** (onglet Style, document) : page délimitée posée sur un arrière-plan (teinte, dégradé, motif
  ou image), couleurs du document et du texte, séparateurs (trait, motif, tracé à la main), couverture et page
  large ; reprise par les exports HTML et PDF, effacée en contraste élevé
- 🖼️ **Galerie de styles** (onglet Style, document) : 23 styles en quatre familles repliables (saisons et fêtes,
  clairs, sombres, matières), chacun montré en vignette (une feuille sur son arrière-plan, avec sa police et son
  séparateur) et appliqué en un clic ; les styles de saison passent en tête à leur période (Noël, Nouvel An,
  printemps, automne, Halloween) ; arrière-plans à motif sans image (guirlande, neige, paillettes, confettis, kraft,
  toile, ardoise, aquarelle). Les styles **toujours sombres** (« Minuit », « Soir de fête »…, ou le réglage
  « Ambiance ») gardent la page sombre sous un thème clair, et l'interface avec elle quand elle suit la page
- 🪟 **Coque calme** : une seule barre en haut, aucun trait entre les zones (elles se distinguent par leur teinte), la
  page sur une surface arrondie ; les séparations restent visibles en contraste élevé
- 🧰 **Panneau de droite à quatre onglets**, ouvert par défaut : **Insérer**, **Format**, **Style** (l'apparence de la
  page) et **Infos** (mots, signes et temps de lecture du document, sommaire, rétroliens, étiquettes, versions, en
  sections repliables) ; il se replie de lui-même sous 1 100 px de large. La **barre de mise en forme** du document est
  masquée par défaut : la barre flottante de la sélection, le menu « / », l'onglet Format, les raccourcis et la palette
  la remplacent, et « Afficher la barre de mise en forme » (Réglages › Apparence, ou la palette) la rétablit
- 🪟 **L'interface suit la page** (Réglages › Apparence et onglet Style, activé par défaut) : la barre de titre,
  les onglets, la barre de mise en forme et les panneaux prennent la teinte du fond ou de l'arrière-plan de la page ouverte,
  en clair comme en sombre ; la page, les fenêtres et les réglages gardent leurs couleurs ; sans effet en contraste
  élevé, sur l'Accueil, dans la Bibliothèque ou derrière une image d'arrière-plan
- ➕ **Onglet Insérer** (panneau de droite, menu Panneaux, palette) : les blocs de la commande « / » par groupes, insérés d'un clic, avec
  Entrée ou glissés entre deux blocs ; **séparateurs décoratifs** (ligne fine, épaisse, pointillée, points espacés,
  style par défaut de la page), **saut de page** (vrai saut en PDF, Word et à l'impression), tableau choisi dans une
  grille
- 🅰️ **Onglet Format** (panneau de droite, menu Panneaux, palette), façon Craft : styles Titre, Sous-titre, En-tête,
  Fort, Corps et Légende, marques (dont souligné et surligner), lien, listes, case à cocher et citation, retrait,
  alignement (raccourcis nommés), décorations **Focus** et **Bloc** sur un ou plusieurs blocs voisins, fond, couleur,
  surlignage et police par bloc ; sous-pages en **lien** ou en
  **carte** (couverture, icône, extrait) en grille de 1 à 3 colonnes ; repris par les exports HTML, PDF et Word
- 🌸 **Décorations** (commande « / Décoration », menu de la page, bouton du carnet ou du tableau blanc) : autocollants, washi tapes et
  tampons aux teintes du thème, ou image importée (PNG, JPEG, WebP, SVG nettoyé de tout script), posés librement sur un
  document, un carnet ou un tableau blanc, déplacés, pivotés et redimensionnés à la souris, au doigt ou au clavier ; reprises à leur
  place par les exports PDF et SVG d'un carnet et par son impression (motifs en vectoriel, image transparente
  gardée transparente, écrite une fois même posée dix fois) et par l'export HTML d'un document ; ce qu'une sortie ne
  reprend pas est dit avant ou après l'export ; **Mes images** en
  **collections** : import de plusieurs images ou de zips entiers (même de plus d'un Go, lus sans être chargés en
  mémoire), aperçu des dossiers à cocher avec la place que prendra l'import, étiquettes tirées des dossiers, filtre par
  collection et par étiquette, recherche sans accents ni casse, jusqu'à 5 000 images, sans doublon au réimport ;
  **synchronisées entre appareils** : une collection importée sur l'un se pose depuis l'autre, retirée sur l'un elle
  disparaît de l'autre (les décorations déjà posées restent), les ajouts faits hors ligne des deux côtés sont tous
  gardés et le même zip importé sur deux appareils ne fait pas de double
- 🏠 **Accueil** (`Ctrl/⌘ + Maj + H`, au démarrage par défaut) : salutation et widgets choisis (sélecteur avec icônes),
  réorganisés et redimensionnés sur la grille (souris, doigt ou clavier) : page du jour (modèle Journal, retrouvée sur chaque appareil), citation du jour, tâches du jour à
  cocher, étagère des récents, épinglés, mes tickets Jira assignés (échéances en tête)
- 📔 **Journal** (`Ctrl/⌘ + Alt + J`, panneau Journal) : une entrée par jour, calendrier du mois (jours écrits marqués,
  navigation au clavier), « ce jour-là » (mêmes jours des années passées, aussi en widget « Il y a un an » de l'accueil),
  humeur, météo saisie à la main, photo et dessin au stylet insérés d'un clic ; **verrouillable** par phrase secrète
  (clé de secours de 24 mots, entrées chiffrées sur l'appareil et dans la synchronisation, jamais indexées, verrouillage
  automatique, confirmation avant tout envoi à l'IA ; voir [SECURITY.md](docs/SECURITY.md))
- • **Bullet journal** (commande « / ») : tâches •, événements ○ et notes –, tâches faites ×, migrées > ou
  planifiées <, entrées abandonnées barrées, priorité ✱ et inspiration ! dans la marge ; tout au clavier, raccourcis
  nommés, exports HTML, Markdown, Word et PDF ; les puces de tâches datées, et celles du registre d'un jour,
  rejoignent le panneau Tâches et s'y cochent
- 📑 **Logs du bullet journal** (panneau Journal ou palette) : index, registre futur de l'année, registre du mois
  (calendrier et tâches) et registre du jour, créés au premier clic et rangés dans l'arbre ; une barre sous le titre
  mène d'un log à l'autre en un clic, et l'index se tient à jour tout seul
- 📊 **Suivis** (commande « / » ou modèle « Suivis du mois ») : habitudes, humeur et lectures en grilles du mois,
  cochées d'un clic, au doigt, au stylet ou au clavier, avec totaux et moyenne ; modèle « Suivis manuscrits » sur papier
  pointillé pour tout remplir à la main
- 📕 **Livres** (« Nouveau › Livre », ou les modèles « Roman » et « Essai ») : parties dans l'arbre avec leur rôle (couverture, page de titre, chapitres,
  index…), « Ajouter un chapitre », plan réordonnable avec les mots de chaque partie (branches repliables, filtre, sélection multiple pour regrouper
  ou déplacer des centaines de parties d'un coup), **compteur de mots et objectifs** (mots, signes et temps de lecture de chaque document ; objectif du livre et du
  jour, mots écrits par jour, série, widget d'accueil), **mode lecture** (tout le livre à la suite, table des
  matières, reprise de la lecture) et navigation d'une partie à l'autre, mise en page (format, marges,
  polices, ISBN vérifié) avec aperçu en vis-à-vis ; **export PDF mis en page** (Typst, hors ligne) : couverture,
  page de titre, table des matières paginée et cliquable, chapitres sur page de droite, en-têtes courants, notes en
  bas de page, césure, polices intégrées, aperçu des premières pages ; **livre depuis un manuscrit Word** (.docx) :
  titres repérés par style, niveau, signature d'article ou mise en forme, découpage corrigé avant l'import ;
  **relecture par l'IA** d'un article ou du livre entier, partie par partie, interruptible et reprise plus tard ;
  **export EPUB 3** pour les liseuses (table des matières, couverture, notes en fin de chapitre, métadonnées),
  tableaux blancs, diagrammes et dessins en images dans les deux, blocs cités d'autres pages repris ;
  **index manuel** : termes marqués dans le texte (entrée, sous-entrée), panneau Index, page Index triée selon la
  langue du livre avec les numéros de page en PDF et des liens en EPUB
- 🗂️ **Sommaire des pages** (commande « / ») : sous-pages d'une page ou tout l'espace, sur 1 à 3 niveaux ou tous,
  à jour en direct, sections repliables, navigation au clavier ; liste des titres dans les exports
- ¹ **Notes de bas de page** (commande « / », panneau Insérer ou raccourci) : numérotées seules, éditées dans une petite
  fenêtre (marques, liens, mentions), listées sous le document avec liens aller et retour, cherchées avec la page ;
  en bas de page en PDF, vraies notes en Word, `[^1]` en Markdown (import compris)
- 🔎 **Recherche sans casse, accents ni caractères spéciaux, partout** : « coeur » trouve « Cœur », « strasse »
  « Straße », « dorde » « Đorđe », « aujourd hui » « aujourd’hui », « porte monnaie » « porte-monnaie », et
  l'inverse ; même règle dans la recherche globale, « [[ », « / », l'arbre, les filtres des bases, les sélecteurs et
  la recherche dans la page, où le surlignage couvre le texte trouvé même quand sa longueur diffère de la saisie
- ⌨️ **Palette de commandes** (`Ctrl/⌘ + K`) et **panneaux ancrables** : Pages, Tâches, Journal, Insérer, Format, Style,
  Infos, Sommaire du document, Index, Rétroliens, Versions, Étiquettes et Assistant, en onglets que l'on glisse à gauche,
  à droite ou sous la page (guides de dépôt, ou au clavier par le menu
  de l'onglet), zones redimensionnables, disposition gardée ; barre latérale (`Ctrl/⌘ + \`), **mode focus**
  (`Ctrl/⌘ + Maj + F`, la page seule) et tiroirs sur petit écran

La suite est suivie dans la [roadmap (#1)](../../issues/1), ses sous-issues et le tableau GitHub Projects.

## Suivi du projet

Le backlog est décrit en code dans [`scripts/github/backlog.mjs`](scripts/github/backlog.mjs) et appliqué au dépôt
(étiquettes, jalons, épiques, sous-issues, tableau GitHub Projects) par
`node scripts/github/bootstrap.mjs`, depuis un poste où la [GitHub CLI](https://cli.github.com) est connectée.
Cycle de vie d'une évolution et réglages du tableau : [docs/GITHUB.md](docs/GITHUB.md).

## Démarrer

Prérequis : [Rust](https://rustup.rs), Node 22+ (npm), et les [dépendances système de Tauri](https://v2.tauri.app/start/prerequisites/).

La transcription locale (whisper.cpp) demande aussi [CMake](https://cmake.org/download/), un compilateur C++ et
**libclang** (LLVM), qui génère les liaisons C au moment de la compilation :

- **Windows** : composant « Outils Clang C++ pour Windows » de Visual Studio Installer (trouvé tout seul), ou
  `winget install LLVM.LLVM`. Avec **Visual Studio 2026**, il faut aussi **CMake 4.2 ou plus récent**, le premier à
  connaître le générateur « Visual Studio 18 2026 » (sinon : « Could not create named generator Visual Studio 18
  2026 »). Le CMake fourni avec Visual Studio 2026 convient ; si un ancien CMake reste prioritaire dans le `PATH`, le
  désigner par la variable `CMAKE` (`Professional` : l'édition installée) :

  ```powershell
  $env:CMAKE = "C:\Program Files\Microsoft Visual Studio\18\Professional\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe"
  ```

- **Linux** : `cmake` et `libclang-dev` ; **macOS** : `cmake` (libclang vient des outils Xcode).

Sous macOS, l'application demande **macOS 13.3 ou plus récent** (`bundle.macOS.minimumSystemVersion` de
`src-tauri/tauri.conf.json`). whisper.cpp utilise `std::filesystem` (macOS 10.15) et l'interface LAPACK d'Accelerate
arrivée avec macOS 13.3 ; avec la cible par défaut de Tauri, 10.13, une compilation neuve s'arrête sur « 'path' is
unavailable: introduced in macOS 10.15 ».

**Windows, le plus simple** : `npm run app:build:windows` (installateurs) ou `npm run app:windows` (développement),
depuis n'importe quel PowerShell. Le script `scripts/windows/build.ps1` trouve Visual Studio (`vswhere`) et charge
son environnement C++ (comme le « Developer PowerShell »), prend le CMake de Visual Studio, trouve LLVM et donne à
bindgen tous les dossiers d'en-têtes (clang, Visual Studio, SDK Windows). Il affiche ce qu'il a trouvé avant de
compiler. Options : `-Clean` (efface d'abord les liaisons gardées en cache, à faire une fois après une erreur),
`-Check` (vérifie sans compiler : `npm run windows:check`), `-Persist` (garde les variables par `setx`). Exemple :
`npm run app:build:windows -- -Clean`.

Pour une préversion (`0.2.0-beta.3`), deux formats d'installateur refusent la version telle quelle : le MSI
n'accepte que des nombres, et le paquet RPM pas de tiret. `npm run app:build` lance d'abord
`scripts/tauri-preversion.mjs` (le script que suit aussi la publication), qui écrit un fichier lu par Tauri et non
suivi par git : sous Windows `src-tauri/tauri.windows.conf.json` (le MSI porte la version `0.2.0.3`, l'installateur
NSIS garde la version entière), sous Linux `src-tauri/tauri.linux.conf.json` (paquet deb et AppImage, sans RPM). Un
`tauri build` lancé à la main s'arrête, lui, sur « optional pre-release identifier in app version must be
numeric-only » ou sur « invalid version … contains invalid character ».

Erreurs que le script corrige :

- « attempt to compute `12_usize - 16_usize` » sur `_G_fpos_t` ou `_IO_FILE` : bindgen a échoué et
  `whisper-rs-sys` a repris ses liaisons fournies, faites sous Linux. La cause est dans l'avertissement « Unable to
  generate bindings » qui précède. Une fois la cause réglée, effacer ces liaisons (`-Clean`, ou
  `cargo clean -p whisper-rs-sys --release`, et sans `--release` pour `npm run app`) : le script de `whisper-rs-sys`
  ne se relance pas tout seul.
- « fatal error: 'vcruntime.h' file not found » : clang trouve le SDK Windows mais pas les en-têtes C++ de Visual
  Studio (variable `INCLUDE` absente : terminal ordinaire, ou terminal intégré d'un éditeur).
- « fatal error: 'stdbool.h' file not found » : libclang ne trouve pas ses propres en-têtes (copie isolée de
  `libclang.dll`, ou LLVM incomplet) ; installer LLVM en entier (`winget install LLVM.LLVM`).

```bash
npm install
npm run dev      # interface avec le moteur de démonstration (données simulées) sur http://localhost:1420
npm run app      # application de bureau (tauri dev)
npm run app:build  # installateurs de ce système (vérifie d'abord les versions des paquets Tauri)
npm run app:build:macos  # macOS : installateurs signés par le certificat « Inkoi Signature » (docs/SIGNATURE.md)
```

Après un `git pull`, relancez `npm ci` : `tauri build` refuse de compiler si un greffon installé
dans `node_modules` n'a pas la même version que sa crate Rust.

Mobile (après installation d'Android Studio / Xcode) :

```bash
npx tauri android init && npx tauri android dev
npx tauri ios init && npx tauri ios dev     # macOS uniquement
```

Tests et vérifications :

```bash
npm run format:check && npm run lint && npm run typecheck && npm test
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
```

## Publier une version

Les versions suivent les commits de `main` en Conventional Commits : le titre d'une PR fusionnée
en squash, ou chaque commit d'une pile fusionnée en merge commit (voir [GITHUB.md](docs/GITHUB.md)).
[release-please](https://github.com/googleapis/release-please)
tient à jour une PR « chore(main): release x.y.z » avec le [CHANGELOG](CHANGELOG.md) et les numéros de version
(`package.json`, `Cargo.toml`, `Cargo.lock`). La fusionner crée le tag et la release GitHub. Les installateurs
Windows, macOS (Apple Silicon) et Linux se compilent ensuite sur un poste et sont signés pour les mises à jour :
`npm run publication -- --release` (voir [docs/SIGNATURE.md](docs/SIGNATURE.md)). Les versions sont des
préversions (`0.2.0-beta.1`…) tant que `"prerelease": true` dans [`release-please-config.json`](release-please-config.json).

| Titre de la PR                     | Effet sur la version (avant 1.0) | Section du CHANGELOG |
| ---------------------------------- | -------------------------------- | -------------------- |
| `feat: …`                          | 0.1.0 → 0.2.0                    | ✨ Nouveautés        |
| `fix: …`, `perf: …`                | 0.1.0 → 0.1.1                    | 🐛 / ⚡              |
| `refactor:`, `docs:`, `build:`     | 0.1.0 → 0.1.1                    | ♻️ / 📚 / 📦         |
| `ci:`, `test:`, `style:`, `chore:` | aucune release à elles seules    | masquées             |

## Architecture

Voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). En bref :

```
src/app/             Coque : barre de titre, panneaux ancrables, arborescence, agenda, palette
src/features/        editor · ink · database · spreadsheet · templates · export · theme · ai
src/lib/formula/     Moteur de formules (tableur, bases de données, blocs de calcul)
src/                 Interface React + TypeScript (partagée desktop / mobile / démo)
src-tauri/           Application Tauri 2 : commandes IPC vers le cœur Rust
crates/inkoi-core  Modèle (pages, encre) + stockage SQLite
crates/inkoi-connectors  Connecteurs propres à Inkoi (Notion, OneNote, Google Agenda) et registre
crates/inkoi-links Aperçus de liens (Open Graph, oEmbed)
vendor/bestiaire     Kit du Bestiaire (sous-module) : connecteurs Jira, Confluence et webhooks,
                     fournisseurs IA (Claude, OpenAI, Gemini, Copilot, local, compatible),
                     réseau limité à l'internet public, trousseau du système
```

Après un clone : `git submodule update --init` (ou `git clone --recurse-submodules`).

## Licence

© 2026 MrBiggleux. Le code est soumis à la **Mozilla Public License 2.0** ([MPL-2.0](LICENSE)), comme le
[kit du Bestiaire](https://github.com/MrBiggleux/bestiaire) : on peut l'utiliser, le modifier et le redistribuer, même
dans un produit vendu, à condition de fournir alors, sous la même licence, le code des fichiers qui en viennent,
modifiés ou non. Elle ne donne aucun droit sur le nom ni sur le logo d'Inkoi.

Les versions publiées avant ce changement restent sous licence MIT. Polices et dictionnaires embarqués :
[THIRD_PARTY.md](THIRD_PARTY.md).
