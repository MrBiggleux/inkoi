import type { HelpContent } from './types';

/** Aide en français (langue de référence). */
export const fr: HelpContent = {
  title: 'Aide',
  search: 'Rechercher dans l’aide…',
  noResults: 'Aucun sujet ne correspond.',
  groups: {
    use: 'Écrire et ranger',
    connect: 'Relier',
    configure: 'Régler',
    reference: 'Repères',
  },
  copy: 'Copier',
  copied: 'Copié',
  shortcuts: {
    head: ['Action', 'Raccourci'],
    extra: [
      ['Menu des blocs, dans une ligne vide', '`/`'],
      ['Mentionner une page (ou la créer)', '`[[`'],
      ['Date, rappel, page ou personne', '`@`'],
      ['Emoji par son nom (`:fusée:`)', '`:`'],
      ['Calcul dans le texte (`12 * 3 =`)', '`=` puis espace'],
      ['Menu d’une page, d’un bloc ou d’une carte', 'clic droit'],
      ['Renommer une page de l’arbre', 'double-clic'],
      ['Saisir une page de l’arbre au doigt', 'appui long'],
      ['Ouvrir une page dans un nouvel onglet', 'clic du milieu'],
      ['Menu d’un lien, d’une carte ou d’un résultat au doigt', 'appui long'],
      ['Fermer une fenêtre, l’aide, un menu ou la palette', 'Échap'],
    ],
  },
  topics: {
    start: {
      title: 'Premiers pas',
      summary: 'Créer ses premières pages, se repérer dans la fenêtre et trouver une commande.',
      keywords:
        'nouveau créer modèle palette commande recherche barre latérale panneau onglet sommaire rétroliens focus fil d ariane accueil',
      blocks: [
        {
          type: 'p',
          text: 'Inkoi réunit des **documents** à blocs, des **bases de données**, un **tableur**, des **carnets** manuscrits, des **diagrammes** et des **portfolios**. Tout reste sur votre appareil, sans compte ni abonnement.',
        },
        {
          type: 'steps',
          items: [
            'Créez une page avec le bouton **Nouveau** de la barre de titre : choisissez son type, ou partez d’un **modèle** (tâches, projet, budget, réunion, voyage…).',
            'Rangez vos pages dans l’**arbre** de la barre latérale ({key:sidebar} pour l’afficher ou la masquer) : voir [Pages et dossiers](#pages).',
            'Cherchez une page ou une commande dans la **palette** ({key:palette}) : quelques lettres suffisent, dans l’ordre (« bdgt » trouve « Budget »). Les dernières commandes lancées viennent en tête. La palette cherche aussi **dans le contenu** des documents et des bases, sans tenir compte des accents : un extrait montre le passage, et l’ouvrir mène au bon bloc ou à la bonne ligne.',
          ],
        },
        {
          type: 'list',
          items: [
            'Le **fil d’Ariane**, au-dessus du titre d’une page, montre où elle se trouve ; les **onglets** des pages ouvertes sont dans la barre de titre.',
            'La **cloche** garde les notifications de la séance (pages déplacées, rappels, suivis Jira et Confluence) : relisez-les à votre rythme.',
            'Le **panneau de droite** a quatre onglets : **Insérer**, **Format**, **Style** (l’apparence de la page) et **Infos** (mots, signes et temps de lecture du document, sommaire, rétroliens, étiquettes, versions). Les autres **panneaux** (Tâches, Journal, Sommaire, Index, Rétroliens, Versions, Étiquettes, Assistant) s’affichent depuis le bouton Panneaux de la barre de titre. Sous 1 100 px de large, le panneau de droite se replie de lui-même. Glissez un onglet pour l’ancrer ailleurs (à gauche, à droite, sous la page) ; au clavier, {key:pageMenu} sur un onglet ouvre son menu. Le **mode focus** ({key:focus}) ne laisse que la page.',
            'Les **réglages** ({key:settings}) règlent la langue, l’apparence, l’IA, les connecteurs, la synchronisation et vos données.',
            'Une **nouvelle version** s’annonce par une pastille dans la barre de titre : ses notes, puis « Installer et redémarrer ». L’installateur est vérifié (empreinte et signature) avant d’être lancé ; la recherche automatique se règle dans Réglages › Général.',
          ],
        },
        {
          type: 'tip',
          text: 'Cette aide s’ouvre avec {key:help}, depuis le bouton **?** de la barre de titre ou depuis la palette. La recherche ignore les accents : « reglages » trouve « Réglages ».',
        },
      ],
    },
    pages: {
      title: 'Pages et dossiers',
      summary:
        'Ranger ses pages dans l’arbre, au clavier ou à la souris, et retrouver une page supprimée.',
      keywords:
        'arbre dossier sous-page déplacer glisser renommer dupliquer corbeille restaurer supprimer clavier onglet nouvel onglet clic du milieu',
      blocks: [
        {
          type: 'list',
          items: [
            '**Glisser-déposer** : en haut ou en bas d’une ligne pour placer la page avant ou après, au milieu pour la ranger dedans. Au doigt, un **appui long** saisit la page ; Échap annule.',
            '**Au clavier** : les flèches parcourent l’arbre (→ déplie, ← replie), Entrée ouvre, {key:rename} renomme, {key:pageMenu} ouvre les actions de la page.',
            '**Déplacer au clavier** : {key:movePage} monte ou descend la page parmi ses voisines, {key:nestPage} la range dans la page précédente ou l’en sort.',
            'Des **onglets** gardent plusieurs pages ouvertes. Partout où une page s’ouvre (arbre, lien ou mention d’un document, carte, rétrolien, résultat de la palette, accueil, bibliothèque, dossier, ligne d’une base, tâche), {key:openInNewTab} ou le **clic du milieu** l’ouvrent dans un **nouvel onglet** ; clic droit, ou **appui long** au doigt : « Ouvrir dans un nouvel onglet ». Une page déjà ouverte dans un onglet y est montrée, sans doublon. Le bouton **+** au bout des onglets ({key:newTab}) ouvre un onglet neuf sur l’accueil, que remplit la première page ouverte. Un clic simple remplace l’onglet courant (sauf épinglé). Clic droit sur un onglet : épingler, fermer, fermer les autres. {key:nextTab}, {key:closeTab} et {key:reopenTab} ; dans la barre, flèches, Suppr pour fermer et Maj + flèche pour déplacer. Les onglets reviennent au redémarrage, chacun à sa place dans la page.',
            '**Déplacer vers…** (clic droit sur une sélection, ou touche Menu) : le texte sélectionné part à la fin d’un document existant, choisi par espace et par recherche, ou dans une **nouvelle page**, placée juste après la page ouverte si vous le cochez. Il n’est retiré de la page d’origine qu’une fois écrit ailleurs ; s’il a changé entre-temps, il est copié et reste aussi à sa place. Le même menu propose Couper et Copier.',
            'Une **note rapide** sans quitter ce que vous faites : double-clic sur l’icône d’Inkoi dans la zone de notification (ou « Note rapide » dans son menu), {key:quickNote} dans Inkoi, ou partout avec le raccourci global (Réglages › Général, désactivé par défaut). Titre facultatif, Markdown léger, destination au choix (« Notes rapides » par défaut) ; {key:submit} enregistre, Échap ferme en gardant le brouillon.',
            '**Caractères spéciaux** (« / Caractère spécial », onglet Insérer, palette ou barre de mise en forme) : guillemets, tirets, espaces insécables, lettres accentuées et serbes, monnaies, mathématiques, grec, flèches, symboles et fractions. Une recherche par nom, dans n’importe laquelle des trois langues, ou par code (« U+00A0 ») ; les derniers employés en tête ; flèches pour parcourir la grille, Entrée pour insérer au curseur, Échap pour revenir au texte. L’**espace insécable** se tape aussi directement : {key:nbsp}.',
            'L’**icône** d’une page se choisit d’un clic : tous les emojis par catégorie, une recherche (« fusée », « cœur »…), les récents et la teinte de peau ; ou **Mes icônes**, vos propres images (PNG, JPEG, SVG) réduites et gardées pour toutes vos pages. Flèches pour se déplacer dans la grille.',
            'Une **description** se place sous le titre : « Ajouter une description » (au survol de l’en-tête, ou menu de la page), en Markdown léger (**gras**, *italique*, `code`, liens). Un clic la modifie, {key:submit} ou un clic ailleurs l’enregistre, Échap annule ; le menu de la page la **masque** ou l’affiche. Titre sur la couverture : elle ouvre la page, sous la bannière.',
            '**Style…** (menu de la page, ou onglet Style du panneau de droite) donne à une page, un carnet ou un dossier sa propre police (dont des polices de journal et manuscrites, embarquées : aucune connexion nécessaire), son papier (lignes, points, quadrillage : le texte d’un document s’aligne sur ses lignes, comme dans un cahier), son accent, sa largeur et son fond ; « Thème » rend chaque réglage au thème. En contraste élevé, l’accent et le fond suivent le thème.',
            '**Page en feuille** (onglet Style, document) : « Tous les styles » applique un style complet en un clic ; « Feuille » pose la page, délimitée et arrondie, sur un arrière-plan (teinte, dégradé ou votre image), en défilement continu. Réglez aussi la couleur du document et du texte, les séparateurs (trait, motif ou tracé à la main), la couverture et « Page large ». Les exports HTML et PDF reprennent la feuille ; en contraste élevé, elle s’efface.',
            '**Onglet Format** (panneau de droite, menu Panneaux ou palette) : le format du bloc au curseur, ou de tous les blocs sélectionnés. **Style du texte** : Titre, Sous-titre, En-tête, Fort, Corps, Légende ; gras, italique, souligné, barré, code, surligner, lien ; case à cocher, bloc dépliant, listes, citation ; retrait ; alignement à gauche, centré ({key:alignCenter}), à droite ({key:alignRight}) ou justifié ({key:alignJustify}), la même touche une seconde fois revient à gauche. **Décorations** : Focus (barre à gauche) ou Bloc (fond arrondi) ; des blocs voisins décorés pareil forment un seul ensemble. Fond, couleur du texte, surlignage et police par bloc. Sous les teintes proposées, **Personnalisée** ouvre un sélecteur (teinte, code, couleurs récentes) et **Dégradé** propose dix dégradés, ou le vôtre : deux ou trois couleurs et un angle. La page suit le réglage, qu’un seul Annuler défait ; les mêmes choix sont dans le menu de couleur de la barre flottante. En contraste élevé, couleurs libres et dégradés s’effacent. Sur une sous-page : **Lien** ou **Carte** (couverture, icône, titre et début du texte), en grille de 1 à 3 colonnes. Les exports gardent styles, décorations et cartes (en Markdown, la carte reste un lien).',
            '**Onglet Insérer** (panneau de droite, menu Panneaux ou palette) : tous les blocs de la commande « / », par groupes. Un clic ou Entrée insère au curseur, dans une nouvelle ligne ; on peut aussi glisser un élément entre deux blocs. Flèches haut et bas pour parcourir. **Tableau** ouvre une grille : survolez (ou flèches) pour choisir lignes et colonnes. **Séparateurs** : ligne fine, épaisse, pointillée ou points espacés, et un style par défaut dans l’onglet Style. **Saut de page** : un espace marqué à l’écran, une nouvelle page à l’impression, en PDF et en Word.',
            'Des **décorations** (« / Décoration », menu de la page ou bouton Décorations du carnet) : autocollants, washi tapes, tampons dans une teinte du thème, ou votre propre image (PNG, JPEG, WebP, SVG ; un SVG est nettoyé de tout script). Glissez-les, tournez-les et changez leur taille par leurs poignées ; au clavier, Tab pour les atteindre, flèches pour déplacer, [ et ] pour pivoter, + et − pour la taille, Suppr pour retirer.',
            'L’**accueil** ({key:home}, affiché au démarrage, réglable dans Réglages › Général) rassemble la **page du jour**, une citation, les tâches du jour, les pages récentes et les épinglées ; le widget **Mes tickets Jira** (à ajouter) liste les tickets qui vous sont assignés et pas terminés, échéances en tête, d’après la surveillance de Jira. **Personnaliser l’accueil** retire, ajoute (le choix montre chaque widget avec son icône et ce qu’il affiche), réorganise ou **redimensionne** les widgets : glissez la poignée du titre pour déplacer, celle du coin inférieur droit pour agrandir ou réduire sur la grille (Échap annule) ; au clavier, sur la poignée de déplacement, Espace puis les flèches pour déplacer, Maj + flèches pour la taille (comme sur une page Tableau de bord). Sur un écran étroit, les widgets passent les uns sous les autres et gardent la taille choisie pour les écrans larges.',
            'Le **journal** ({key:journal}, ou le panneau Journal) : une entrée par jour, créée avec le modèle Journal et retrouvée sur chaque appareil. Le calendrier du panneau marque d’un point les jours écrits ; un clic ou Entrée ouvre l’entrée d’un jour, ou la crée ; **Entrée du jour** (section « Ajouter au journal ») ouvre celle d’aujourd’hui. Au clavier : flèches (jour, semaine), Page préc./suiv. (mois), Début et Fin (semaine). **Ce jour-là** liste les entrées des années passées au même jour, et le widget **Il y a un an** de l’accueil les reprend. Sous le titre d’une entrée : l’**humeur** (cinq niveaux, flèches au clavier, un second clic la retire), la **météo** saisie à la main, et **Photo** ou **Dessin** au stylet insérés au curseur.',
            '**Bullet journal** (« / Tâche (bullet journal) », « Événement », « Note ») : des entrées à puces signifiantes, tout au clavier. Tâche • ({key:bulletTask}), événement ○ ({key:bulletEvent}), note – ({key:bulletNote}) ; une tâche faite × ({key:bulletDone}, ou un clic sur le signe), migrée > ({key:bulletMigrate}) ou planifiée < ({key:bulletSchedule}) ; une entrée abandonnée est barrée ({key:bulletCancel}). Dans la marge : priorité ✱ ({key:bulletPriority}) et inspiration ! ({key:bulletInspiration}). Le même raccourci une seconde fois annule ; Entrée ajoute une entrée de la même sorte, Tab l’imbrique. Les **tâches du bullet journal** rejoignent le panneau Tâches : une puce de tâche avec une date, et dans le registre d’un jour, toute puce de tâche (elle prend le jour du registre). La cocher dans le panneau la fait (×) ; la décocher la rouvre. Une tâche migrée, planifiée ou abandonnée n’y figure pas.',
            'Les **logs du bullet journal** (panneau Journal, section « Ajouter au journal », ou la palette) se créent au premier clic, rangés dans l’arbre : l’**index** à la racine, le **registre futur** de l’année (une section par mois) et le **registre du mois** (un calendrier d’un jour par ligne, puis ses tâches) sous l’index, le **registre du jour** sous son mois. Sous le titre de chaque log, une barre mène en un clic à l’index, au registre futur, au mois ou au jour, au log précédent ou suivant de même sorte (les jours sans log sont sautés) et au registre d’aujourd’hui. L’index se tient à jour tout seul : années, mois et jours, puis les **collections**, ces autres pages que vous rangez sous l’index. Renommer ou déplacer un log ne casse aucun lien.',
            'Les **suivis** (« / Suivi d’habitudes », « Suivi d’humeur », « Suivi de lecture », ou le modèle « Suivis du mois ») sont des grilles du mois : une ligne par habitude ou par livre, une colonne par jour, le total à droite (la moyenne pour l’humeur). Un clic, le doigt ou le stylet coche une case ; glisser en remplit plusieurs d’un geste. Au clavier : flèches, Début et Fin pour aller d’un jour à l’autre, Espace ou Entrée pour cocher, Suppr pour vider, et 1 à 5 pour noter l’humeur. Les flèches du titre changent de mois sans rien perdre. Pour tout faire à la main, le modèle **Suivis manuscrits** ouvre un carnet sur papier pointillé : habitudes du mois, humeur de l’année (une case par jour) et lectures, des traits ordinaires que l’on peut gommer.',
            '**Notes de bas de page** (« / Note de bas de page », panneau Insérer ou {key:footnote}) : un appel numéroté s’insère au curseur et sa petite fenêtre s’ouvre ; écrivez la note (gras, italique, liens, mentions @ et [[), puis Entrée ou Échap pour valider, Maj+Entrée pour aller à la ligne. Les numéros se suivent seuls : ajouter, déplacer ou supprimer une note renumérote les autres. Un clic sur l’appel (ou Entrée quand il est sélectionné) rouvre la note ; la liste **Notes**, sous le document, ramène à chaque appel. Une note vidée est retirée. Le texte des notes est cherché avec la page ; en PDF les notes vont en bas de la page de leur appel, en Word ce sont de vraies notes de bas de page, en HTML et en Markdown (`[^1]`) elles suivent le document.',
            'Un **livre** (« Nouveau › Livre ») rassemble ses parties dans l’arbre : couverture, page de titre, dédicace, introduction, table des matières, parties, chapitres, annexes, index, remerciements, quatrième de couverture. Clic droit sur le livre (ou une de ses parties) : **Ajouter un chapitre**, **Ajouter au livre…** (chaque partie se range à sa place : pages de début en tête, index et pages de fin à la fin) et **Rôle dans le livre…** ; une page sans rôle est un chapitre. La page du livre montre son plan avec les mots de chaque partie ; Alt + flèches (ou les flèches de la ligne) monte ou descend une partie, comme dans l’arbre. Son panneau **Mise en page** règle l’auteur, la langue, l’ISBN, le format, les marges, les polices, la numérotation des notes et les options, avec un aperçu de deux pages en vis-à-vis.',
            'Pour démarrer sans page blanche, « Nouveau » propose aussi deux livres prêts à écrire, également dans la galerie de modèles (catégorie Créatif) : **Roman** (couverture, page de titre, table des matières et trois chapitres) et **Essai** (en plus une introduction, une note de bas de page d’exemple, quelques termes marqués pour l’index et la page Index). Remplacez les textes en italique : le livre s’exporte tel quel en PDF et en EPUB.',
            'Les **modèles par usage** : la **liste de lecture** a l’avancement de chaque livre (pages lues sur le total, en %) et une fiche par livre pour les citations et les notes (ouvrez la ligne) ; le **voyage** ajoute une page **Photos** et une **carte simplifiée** du séjour, sans connexion (les lieux reliés par le trajet, à déplacer ou compléter au stylet) ; dans le **compte rendu de réunion**, chaque action qui porte une date (« @ ») rejoint le panneau Tâches ; **Notes Cornell** met les mots-clés et les notes en colonnes, avec un résumé encadré en bas, et le carnet Cornell nomme ses trois zones.',
            'Le **livre de recettes** (catégorie Personnel) est une base : la **galerie** montre la photo de chaque plat, **Rapides** garde les recettes de 30 minutes au plus, **Par catégorie** les range en colonnes. Ouvrez une recette : sa **fiche** commence par la photo (la couverture de la ligne), le titre et des pastilles (personnes, temps total, difficulté, régime), puis les ingrédients et les étapes en deux colonnes ; les autres propriétés restent sous **Toutes les propriétés**. Le bouton **Imprimer la fiche** l’imprime en A4 ou en A5.',
            '**Réorganiser un long plan** (un manuscrit importé, par exemple) : la flèche devant une partie la replie ou la déplie, avec **Tout replier** et **Tout déplier** en tête du plan (l’état reste mémorisé pour chaque livre) ; le champ **Filtrer** ne garde que les titres qui contiennent le texte, avec leurs parties. Cochez des lignes (Maj + clic : toute la plage, Ctrl + clic sur un titre : une ligne de plus), puis **Regrouper…** crée une partie ou un chapitre à la place de la première ligne cochée et y range la sélection ; **Déplacer vers…** l’envoie ailleurs ; **Monter d’un niveau** la sort de sa partie. Sur une ligne, Alt + → la range dans la partie qui précède et Alt + ← la remonte d’un niveau (ou les boutons de retrait de la ligne).',
            '**Relire le livre** : chaque page d’un livre montre en tête le livre, sa place dans le plan et des flèches vers la partie précédente et la suivante ({key:bookPrevPart} et {key:bookNextPart}) ; en bas, les titres de la précédente et de la suivante. **Lire** (ou **Lire le livre** sur la page du livre) ouvre le **mode lecture** : tout le texte à la suite, en lecture seule, avec la table des matières à côté, la taille du texte réglable et Alt + ↑ / ↓ pour changer de partie. **Modifier cette partie** ouvre la partie lue ; la lecture reprend ensuite là où elle s’était arrêtée (**Reprendre la lecture**).',
            '**Mise en forme** : le texte sélectionné se met en forme par la **barre flottante** : gras ({key:bold}), italique ({key:italic}), souligné ({key:underline}), barré ({key:strike}), exposant ({key:superscript}), indice ({key:subscript}), code ({key:inlineCode}), surligner, couleur, lien, **effacer la mise en forme** ({key:clearFormatting} : retire tout sauf le lien), **changer la casse** (bouton « Aa » : comme une phrase, minuscules, MAJUSCULES, Chaque Mot En Capitale ; {key:changeCase} passe de l’une à l’autre, comme dans Word) et IA ; sur un écran étroit, elle passe sur deux rangées, et au clavier, les flèches vont d’un bouton à l’autre, Échap rend le texte. Un bloc se choisit par le menu « / », et tout le reste par l’onglet **Format** du panneau de droite : style du texte et police, les mêmes marques, listes ({key:bulletList}, {key:orderedList}, {key:taskList}), bloc dépliant, citation, retrait, alignement. Titres : {key:heading1}, {key:heading2}, {key:heading3} ; retour au texte : {key:paragraph}. Annuler ({key:undo}), rétablir ({key:redo}) et « Interpréter le Markdown » sont aussi dans la palette ({key:palette}). La **barre de mise en forme**, au-dessus du document, est masquée par défaut : Réglages › Apparence › « Afficher la barre de mise en forme », ou la même commande dans la palette, la rétablit. **Rechercher dans la page** ({key:findInPage}, ou la palette) : sans tenir compte de la casse ni des accents ; Entrée et Maj+Entrée passent d’un résultat à l’autre, **Remplacer** remplace le résultat courant ou tous (une seule annulation), Échap ferme et sélectionne le résultat.',
            '**Compteur de mots et objectifs** : dans la barre d’outils du document, ses mots, ses signes (espaces compris) et son temps de lecture, recomptés peu après la frappe. Sur la page du livre, le panneau **Écriture** fixe un objectif pour le livre entier et un objectif du jour, et montre les mots écrits ces 30 derniers jours, la série de jours d’écriture et la meilleure journée. Seul ce que vous écrivez dans l’éditeur compte : un import ou une synchronisation n’ajoute rien, une entrée verrouillée du journal n’est jamais comptée, et l’historique reste sur cet appareil. Le widget d’accueil **Écriture du jour** reprend les mots du jour, la série et l’objectif du jour de chaque livre.',
            '**Exporter en PDF…** (bouton de la page du livre, ou « Exporter… » dans son menu) compose le livre entier hors ligne : couverture, page de titre et mentions (éditeur, ISBN), dédicace, table des matières paginée et cliquable, parties et chapitres sur une page de droite, en-têtes courants, notes en bas de page (numérotées par chapitre ou sur tout le livre), césure selon la langue du livre. La fenêtre reprend les réglages de page, de texte et d’options, et montre les premières pages telles qu’elles seront imprimées ; l’export indique son avancement et peut être annulé. Les images incorporées aux parties sont reprises ; une image venue d’Internet n’est pas téléchargée.',
            '**Exporter en EPUB** (même fenêtre) produit un EPUB 3 pour les liseuses et les librairies en ligne : un fichier par partie, table des matières de la liseuse, couverture, notes en fin de chapitre avec un lien retour vers leur appel, métadonnées (auteur, langue, éditeur, ISBN). La police et la taille du texte restent celles que choisit le lecteur.',
            '**Tableaux blancs, diagrammes et dessins** : ceux des parties du livre sortent en images dans le PDF et l’EPUB. Une citation de bloc ou un bloc synchronisé y montre le bloc cité, comme dans la liseuse. Si l’un d’eux ne peut pas être montré (tableau ou page supprimés, passage d’un journal verrouillé), une phrase le remplace dans le livre et la fenêtre d’export dit dans quelle partie.',
            '**Dates, recettes, fichiers et liens** : une date mentionnée est écrite dans la langue du livre ; ingrédients, étapes, transcriptions, calculs et suivis sont repris en entier, les jours d’un suivi en toutes lettres (« 1–3, 5 »). Un fichier donne son nom et sa taille, un lien ou une carte Jira, GitHub ou Confluence son titre et son adresse, tels qu’enregistrés dans la page : rien n’est relu sur Internet. Une vue de base ou un portfolio n’y est pas : une phrase le remplace et la fenêtre d’export le dit. Un bloc de code garde son titre et sa légende, une tâche son échéance.',
            '**Index du livre** : sélectionnez un mot ou une expression dans une partie du livre, puis le bouton **Index** de la barre flottante (ou {key:indexTerm}). Donnez l’entrée (le texte marqué si vous la laissez vide) et, au besoin, une sous-entrée ; le terme est souligné en pointillé. Le panneau **Index** (menu Panneaux) liste les termes du document, et un numéro mène à chaque occurrence. À l’export, la partie au rôle « Index » liste toutes les entrées du livre par ordre alphabétique selon sa langue, avec leurs numéros de page en PDF et des liens vers les chapitres en EPUB.',
            '**Livre depuis un manuscrit Word…** (« Nouveau », palette ou Réglages › Imports) : choisissez un .docx ; Inkoi repère les titres par le style (« Titre 1 »…), le niveau hiérarchique, la signature qui suit un article (« date, lieu, auteur », même collée au titre) ou la mise en forme (gras d’un corps plus grand). La fenêtre montre le découpage proposé : changez le rôle d’un niveau entier ou de chaque titre (partie, chapitre ou article, intertitre, texte ordinaire), puis **Créer le livre**. Rien n’est créé avant ; le texte, le gras, l’italique, les liens, les notes, les listes, les tableaux et les images sont repris.',
            '**Relire avec l’IA…** (page du livre, IA activée) : cochez un article, quelques chapitres ou tout le texte ; la fenêtre estime les mots et les demandes. Chaque partie s’ouvre à son tour et sa relecture part d’elle-même, avec les propositions de **Relire et corriger** à accepter ou refuser dans la page ; **Partie suivante** passe à la suite, **Interrompre** garde la séance sur l’appareil, et **Reprendre la relecture** la continue où elle s’était arrêtée. Seul le texte des parties choisies est envoyé, une partie à la fois.',
            'Le bloc **Sommaire des pages** (« / Sommaire des pages ») liste les sous-pages de la page, ou tout l’espace, ou une autre page choisie, sur 1 à 3 niveaux ou tous. Il suit seul l’arbre (création, renommage, déplacement, suppression) ; un clic ouvre une page. Au clavier : flèches haut et bas pour parcourir, droite et gauche pour déplier ou replier une section. Dans les exports, il devient une liste des titres.',
            'Le **journal peut se verrouiller** (panneau Journal, « Verrouiller le journal… ») : choisissez une phrase secrète, puis notez la **clé de secours** de 24 mots, montrée une seule fois. Les entrées sont alors chiffrées sur l’appareil et dans la synchronisation, jamais cherchées ni indexées ; fermé, l’arbre ne montre que leur date. **Verrouiller** le referme ; il se referme aussi seul après quelques minutes sans activité (menu ⋯ du panneau). Ouvrez-le avec la phrase, ou avec la clé de secours si vous l’avez oubliée. Une phrase oubliée sans clé de secours fait perdre le journal. Depuis une entrée, toute demande à l’IA montre d’abord le texte envoyé et attend votre accord.',
            'La **bibliothèque** ({key:library}, ou le bouton à côté de « + » dans Pages) range vos carnets en étagère : couvertures ou liste, tri, filtres par type, miniatures des pages récentes. Épinglez une page (menu de la page ou clic droit sur un livre) pour la garder en tête. **Couverture du carnet…** (même menu) : teinte et motif, image importée, dessin au stylet ou dernière page. Un carnet ouvert depuis la bibliothèque s’ouvre comme un livre, et s’y range au retour (sauf animations coupées). Un **dossier intelligent** (« + Dossier intelligent ») garde un filtre : texte cherché dans le contenu, types, étiquettes, date de modification ; il apparaît aussi dans la barre latérale et se met à jour dès qu’une page change.',
            'Un **dossier** montre ses sous-dossiers en pochettes de couleur et ses carnets en couvertures, ou tout en liste. Sa barre d’outils choisit la **couleur**, la vue, le **tri** (ordre manuel, récents, titre, type) et « **Épinglés d’abord** ». L’icône (ou un emoji) et la bannière se choisissent comme pour toute page. Ces réglages suivent le dossier sur vos autres appareils.',
            '**Espaces** : plusieurs arborescences dans la même base (travail, livre, maison…). Le sélecteur en tête du panneau Pages (« Mon espace » au départ, ou {key:switchSpace}) choisit l’espace affiché, retenu par appareil, en crée un ou ouvre leur gestion (un tableau : nom, pages, teinte, ordre) ; clic droit sous les pages ou palette en créent aussi. Une page racine naît dans l’espace affiché, une sous-page dans celui de son parent ; le sous-menu « Déplacer vers un espace » d’une page la range avec sa branche dans un autre espace, ou dans un nouvel espace créé sur place. Liens, rétroliens et tâches restent communs ; la recherche montre l’espace affiché d’abord, puis les autres. La bibliothèque, les dossiers intelligents et le panneau Tâches ont un filtre « Espace » (l’espace affiché ou tous) ; l’accueil montre l’espace de chaque tâche et le panneau Journal choisit l’espace de la page du jour. « Gérer les espaces… » les renomme, leur donne une teinte, les réordonne ou supprime un espace vide (jamais le dernier). Les espaces voyagent avec la synchronisation ; un espace qui contient des pages n’est jamais supprimé par un autre appareil. Avec un seul espace, seuls le sélecteur et le menu des pages en parlent : ni filtre ni étiquette d’espace.',
            '**Étiquettes** : « Étiquette » au survol de l’en-tête (ou menu ⋯ de la page › Ajouter une étiquette) ouvre un champ sous le titre ; Entrée ajoute l’étiquette et laisse le champ ouvert pour la suivante, les étiquettes déjà en usage sont proposées, Retour arrière dans le champ vide retire la dernière. Une pastille mène aux pages qui la portent, sa croix la retire. Le panneau **Étiquettes** (menu Panneaux ou palette) liste celles de l’espace affiché avec leur nombre de pages : Ctrl + clic en choisit plusieurs (pages qui les portent toutes), le crayon renomme une étiquette sur toutes ses pages (vers un nom existant, les deux sont fusionnées) et la corbeille la retire partout. Les étiquettes voyagent avec la page (synchronisation) et servent aux dossiers intelligents.',
            '**Déplacer vers…**, **Dupliquer** et **Exporter** sont dans le menu de la page (bouton ⋯ ou clic droit). Dans l’arborescence, ce menu ajoute **Nouvelle sous-page**, **Tout déplier** ou **Tout replier** une branche, et **Copier le lien** (collé dans un document, il devient un lien vers la page). Clic droit sous les pages : nouvelle page, nouveau dossier, tout déplier ou replier. **Plusieurs pages** : Maj + clic (ou Maj + flèches) choisit une plage, Ctrl + Maj + clic ajoute ou retire une page ; leur menu (clic droit, touche Menu ou Maj + F10) les déplace, les épingle ou les met à la corbeille d’un coup, avec « Annuler ». Échap vide la sélection.',
          ],
        },
        { type: 'h', text: 'Corbeille' },
        {
          type: 'p',
          text: 'Une page supprimée part dans la **corbeille** avec ses sous-pages. Elle s’y garde 30 jours par défaut (délai réglable, ou jamais vidée) ; « Restaurer » la remet à sa place, avec tout son contenu et son historique des versions.',
        },
        {
          type: 'p',
          text: '**Historique des versions** : Inkoi garde l’état d’avant de vos pages à la première modification d’une séance, puis au plus toutes les 10 minutes, et avant une opération risquée (« Mettre en forme », « Traduire la page », relecture acceptée en bloc, import par-dessus une page, synchronisation qui retire beaucoup). Réglages › Données règle combien de temps garder ces versions et la place qu’elles peuvent prendre.',
        },
        {
          type: 'p',
          text: 'Le panneau **Versions** (menu de la page › « Historique des versions ») les liste par jour, avec leur origine et leur taille ; ↑ ↓ passent de l’une à l’autre. Une version s’ouvre en **aperçu**, en lecture seule, à la place de la page ; Échap le ferme. « Enregistrer une version… » ({key:saveVersion}) en garde une tout de suite, avec un nom si vous voulez : une version nommée n’est jamais retirée seule. Journal verrouillé : seules les dates de ses versions sont visibles. Avec la synchronisation, une version nommée apparaît aussi sur vos autres appareils (sauf celles du journal) ; les versions automatiques restent sur l’appareil.',
        },
        {
          type: 'p',
          text: '**Restaurer** remet la page dans l’état de la version : l’état d’avant est d’abord gardé dans l’historique, et « Annuler » dans la notification le remet aussitôt ; sur vos autres appareils, la restauration arrive comme une modification ordinaire. « Restaurer comme copie » crée une nouvelle page juste après l’originale, sans la toucher (pas pour une entrée du journal).',
        },
        {
          type: 'p',
          text: '**Comparer avec la page** montre ce qui a changé depuis la version : blocs ajoutés, retirés ou modifiés (mots changés surlignés), lignes et colonnes d’une base, pages d’un carnet avec leurs miniatures côte à côte, formes d’un diagramme. Chaque changement est écrit (« Ajouté », « Retiré », « Modifié ») et pas seulement coloré ; le lecteur d’écran annonce le texte ajouté ou retiré.',
        },
      ],
    },
    documents: {
      title: 'Documents et blocs',
      summary:
        'Écrire avec des blocs : titres, listes, tâches, tableaux, colonnes, médias, calculs et liens.',
      keywords:
        'bloc slash titre liste tâche citation code tableau colonne encadré dépliant image fichier pdf lien aperçu mention rétrolien calcul formule équation latex mermaid commande terminal shell vocal voix audio dictaphone micro transcription transcrire whisper intégration youtube markdown poignée couleur',
      blocks: [
        {
          type: 'p',
          text: 'Tapez `/` dans une ligne vide pour choisir un bloc, classés par groupes : texte, listes, médias, avancés, connecteurs. Le texte sélectionné se met en forme par la barre flottante ({key:bold}, {key:italic}) ; `#`, `-` ou `1.` en début de ligne créent un titre ou une liste.',
        },
        {
          type: 'list',
          items: [
            '**Recettes** : `/ingrédients` et `/étapes`. Les ingrédients se saisissent librement, un par ligne (« 200 g de farine », « 1/2 citron », « sel ») ; avec le nombre de personnes de la recette, − et + recalculent les quantités (fractions lisibles, ½ ou ¾), et on coche les ingrédients en cuisinant (sans rien enregistrer). Une durée écrite dans une étape (« Cuire 12 min ») ajoute un minuteur ; plusieurs peuvent tourner à la fois, une notification annonce la fin. **En cuisine** (en tête du bloc Étapes) ouvre la recette en plein écran : les ingrédients d’abord, puis une étape à la fois en gros caractères, avec les ingrédients qu’elle cite et son minuteur ; flèches, Espace, Début et Fin, boutons ou balayage au doigt, et l’écran reste allumé. Dans un livre de recettes, **Liste de courses** (barre de la base) additionne les ingrédients des recettes cochées, chacune pour son nombre de personnes (« 3 œufs » et « 2 œufs » font « 5 œufs », des unités différentes restent sur deux lignes), les range par rayon (proposé pour les ingrédients courants, modifiable et retenu sur cet appareil) et en fait une liste à cocher, dans une nouvelle page ou à la fin d’une page existante. Le globe de la même barre **importe une recette depuis son adresse** : après avoir permis la lecture des pages web (désactivée par défaut, sur chaque appareil), Inkoi lit la recette que le site publie au format schema.org, montre un aperçu et ce qui manque, puis l’ajoute au livre avec sa photo et un lien vers la source. Une page sans recette structurée est refusée : rien n’est deviné. Le livre de la même barre fait un **livre de recettes en PDF** : toutes les recettes, la vue affichée ou une sélection, en A4 ou A5 (une par page) ou en A4 paysage (deux par page), avec une photo en couverture et un sommaire classé par catégorie ; chaque fiche garde sa photo, ses pastilles, ses ingrédients et ses étapes côte à côte.',
            '**Encadrés** : `/info`, `/astuce`, `/avertissement`, `/danger`, `/succès` ou `/encadré`. Un clic sur l’icône ouvre les modèles (Info, Astuce, Note, Avertissement, Danger, Succès, Question), le style (fond et cadre, cadre seul, bordure gauche avec ou sans fond), l’icône (ou aucune) et la couleur.',
            '**Poignée de bloc** : `+` insère un bloc dessous (Alt + clic : au-dessus) ; glisser ⋮⋮ déplace le bloc ({key:copyBlock} le copie) ; un clic ouvre ses actions (insérer au-dessus ou en dessous, utile autour d’un bloc sans texte comme un ticket ou un connecteur ; transformer, couleur, dupliquer, monter, supprimer).',
            '**Orthographe** (sur l’appareil, sans IA) : les fautes sont soulignées ; clic droit, touche Menu ou {key:spelling} pour les suggestions, Ignorer ou Ajouter au dictionnaire. Langues et dictionnaire personnel : Réglages › Général.',
            '**Relire et corriger** (IA activée ; menu de la page ou de la sélection) : chaque proposition est barrée dans la page avec sa correction ; Accepter, Refuser, ou Tout accepter (un seul Annuler les retire). Seul le texte relu est envoyé, au clic.',
            '**Définir** (IA activée ; menu d’un mot souligné, menu IA de la sélection, ou {key:define} sur un mot ou une sélection) : une bulle donne le sens de l’expression dans sa phrase, sa nature, son registre et des synonymes ; un clic sur un synonyme remplace l’expression, **Insérer en note** ajoute la définition en note de bas de page. Seuls l’expression et sa phrase sont envoyés ; une même question n’est pas reposée pendant la session.',
            '**Écrire avec l’IA** (IA activée) : sélectionnez du texte ou, depuis la poignée d’un bloc, « Demander à l’IA » : améliorer, reformuler, résumer, continuer, traduire, extraire les tâches (ajoutées à une base d’un clic) ou consigne libre. La réponse arrive au fil de l’eau (Arrêter) ; Remplacer ou Insérer après la pose en vrais blocs.',
            '**Commande « / IA »** (IA activée) : tapez « / » puis « ia » sur une ligne vide ; écrivez une consigne (ou partez d’un début proposé : un plan, des idées, un tableau, un courriel), et la réponse remplace la ligne. Rien de la page ne part, sauf si vous cochez « Avec le contenu de la page » ou choisissez **Résumer la page** ou **Poursuivre la page**. Les cinq dernières commandes « / » utilisées s’affichent en tête du menu, sous « Récents ».',
            '**Traduire la page** et **Mettre en forme** (menu de la page) : la structure est gardée ; les blocs enrichis (couleur, mention, formule, code, ticket) restent tels quels. Un seul Annuler revient à la page d’avant.',
            '**Assistant** (menu Panneaux ou palette, IA activée) : posez vos questions ; cochez « Joindre la page » pour que l’IA lise la page ouverte (un journal verrouillé n’est jamais envoyé). Chaque réponse s’insère en blocs dans la page d’un clic. **Mes actions** (Réglages › IA) : vos consignes enregistrées, proposées dans l’Assistant et dans le menu IA de la sélection.',
            '**Outils des connecteurs** (interrupteur de l’Assistant, désactivé par défaut) : l’assistant peut alors utiliser les connecteurs activés (GitHub, Jira, Confluence…). Les **lectures** (issues, pull requests, journaux d’exécution et alertes de sécurité de GitHub, tickets, pages…) partent d’elles-mêmes, et leur résultat va au fournisseur d’IA ; chaque **écriture** (commenter, créer, déplacer…) affiche une carte avec ses paramètres et n’est faite qu’après **Autoriser** (Échap ou « Refuser » la refusent). Chaque appel est noté dans le **journal des actions** (Réglages › IA). Non disponible avec GitHub Copilot CLI.',
            '**Serveurs MCP** (Réglages › Connecteurs › MCP) : branchez n’importe quel serveur MCP — un **programme local** (stdio : commande et arguments, un par ligne, jamais interprétés par un shell ; variables d’environnement rangées au trousseau) ou un **serveur distant** (HTTP : adresse et jeton facultatif, au trousseau). « Tester » liste ses outils. Avec « Outils des connecteurs » coché, l’Assistant peut les utiliser : chaque appel d’un outil MCP demande **toujours** votre accord, et il est noté dans le journal des actions. N’ajoutez que des serveurs en qui vous avez confiance : un programme stdio s’exécute sur votre appareil.',
            '**Serveur MCP d’Inkoi** (Réglages › IA, désactivé par défaut) : l’inverse — Claude Code, GitHub Copilot, VS Code… consultent vos notes, **en lecture seule** : recherche, lecture d’une page, liste des pages, des espaces et des tâches. Choisissez les espaces exposés, puis copiez la configuration de votre assistant. Le journal verrouillé n’est jamais exposé ; coupé, le serveur refuse de démarrer.',
            '**Liens entre pages** : `/Page` crée une sous-page, `[[` mentionne une page ; en bas de page, « Mentionnée dans… » liste les rétroliens.',
            '**Citation de bloc** et **bloc synchronisé** (commande « / ») : choisissez une page, puis l’un de ses blocs (paragraphe, titre, élément de liste, encadré, image…). La citation montre le bloc avec sa source ; le bloc synchronisé le montre en entier, tenu à jour : il se modifie dans sa page (un clic sur la source l’ouvre à cet endroit). Le bouton du bloc passe d’un affichage à l’autre. La page citée liste la vôtre dans ses rétroliens ; à l’export, le bloc cité est recopié. Une entrée de journal verrouillé ne se cite pas.',
            '**Liens web** : survolez un lien pour sa carte d’aperçu, {key:openLink} pour l’ouvrir. Une adresse collée seule sur une ligne devient une carte enrichie.',
            '**Calculs** : `12 * 3 =` puis espace écrit le résultat ; le bloc **Calcul** se met à jour en direct, avec la liste des fonctions.',
            '**Médias** : images importées, collées ({key:paste}) ou glissées, fichiers joints avec lecteur pour les PDF, l’audio et la vidéo, intégrations (YouTube, Figma, Google Maps…). Le menu d’un fichier joint (au survol, à la place de sa taille) ou l’onglet Format choisit sa **disposition** : ligne, carte avec vignette, ou lecteur dans la page. Un clic sur une ligne ou une carte ouvre l’**aperçu** (PDF, son, vidéo, image, texte, CSV, code) ; Échap le ferme. Au clavier : Tab depuis le fichier sélectionné, puis Entrée. Les autres types s’ouvrent avec leur application.',
            '**Encart de fichiers** (« /Fichiers ») : un titre facultatif et une zone toujours visible où glisser plusieurs fichiers, ou « Choisir des fichiers » (sélection multiple). Chaque fichier s’ouvre, s’enregistre sous un autre nom, monte, descend ou se retire.',
            '**Blocs de code** : choisissez le langage, donnez un titre (nom du fichier) en haut à gauche et ajoutez une légende sous le bloc ; titre et légende suivent dans les exports.',
            '**Notes vocales** (`/Note vocale`, ou le micro de la note rapide) : enregistrer, mettre en pause, terminer, avec la durée et le niveau du micro ; choix du micro. Le son est écrit au fil de l’eau : après une fermeture ou un plantage, il est proposé au lancement suivant. Lecture à 1×, 1,5× ou 2×, reprise là où vous vous étiez arrêté. **Dictaphone** : Réglages › Imports › Importer des enregistrements, une note par fichier. Aucun son ne quitte l’appareil.',
            '**Transcrire** (bouton du lecteur d’une note vocale) : sur l’appareil, par Whisper ; le modèle (Rapide, Équilibré ou Précis) est téléchargé une seule fois, puis rien n’est envoyé. Langue détectée ou choisie (français, anglais, serbe). Ou, en second choix, par le fournisseur d’IA des réglages s’il transcrit (OpenAI, modèle local, point d’accès compatible) : son nom est affiché avant l’envoi, et seul le son de cette note part, au clic sur « Envoyer » (25 Mo au plus). Les phrases horodatées s’ajoutent sous le son : un clic sur une phrase lit le son à cet endroit, et la phrase en cours est surlignée. **Corriger** rend le texte modifiable, phrase par phrase : l’horodatage fait réécouter le passage, Entrée passe à la phrase suivante, Maj + Entrée à la précédente, Échap abandonne la correction en cours et termine. Une phrase laissée vide est retirée à la fin, sauf si c’est la dernière.',
            '**Transcrire automatiquement** (Réglages › Général › Notes vocales, désactivé par défaut) : à la fin d’un enregistrement et à l’import d’un dictaphone, la transcription part d’elle-même, **sur l’appareil seulement**, jamais par un fournisseur d’IA. Le modèle et la langue se choisissent là ; un modèle absent n’est téléchargé qu’avec votre accord. Une note à la fois : l’avancement se voit dans son bloc, avec un bouton **Annuler**, et vous continuez d’écrire ou de changer de page. Coupée par une fermeture, elle reprend au lancement suivant ; en cas d’échec, la note reste intacte et son bloc dit pourquoi.',
            '**Mettre en forme** (bouton d’une transcription, IA activée) : le texte seul, jamais le son, part au fournisseur affiché avant l’envoi ; il revient avec un titre, un résumé, des sections, les actions en cases à cocher et les dates en mentions, inséré sous la transcription ou à sa place. Un seul Annuler rend la page d’avant.',
            '**Blocs de commande** (`/Commande`, ou « Commande » sur un bloc de code) : une commande comme `npm run build`, lancée seulement quand vous appuyez sur **Exécuter**, jamais d’elle-même. À activer dans Réglages › Général. Choisissez le dossier de travail (gardé sur cet appareil) ; la première fois, la commande exacte et son dossier sont montrés pour confirmation. La sortie s’affiche en couleurs sous le bloc, avec le code de retour et un bouton **Arrêter** ; elle n’est pas enregistrée dans la page.',
            '**Bouton** (commande « / » › « Bouton ») : un bouton dans la page, qui insère un modèle (le vôtre ou un du catalogue) sous lui ou dans une sous-page, ou qui lance une action d’un connecteur activé (commenter une issue, créer un ticket…). Avant l’envoi, une fenêtre montre tout ce qui va partir ; rien ne part sans **Envoyer**. Au clavier, choisissez le bouton avec les flèches et appuyez sur Entrée. Un champ obligatoire laissé vide dans le réglage est demandé à chaque clic. Les actions lancées sont notées dans Réglages › IA, avec celles de l’assistant.',
            '**Blocs avancés** : table des matières, équations LaTeX, diagrammes Mermaid, **bloc diagramme** (formes ou carte mentale, modifié dans une fenêtre ; « Convertir en diagramme » transforme un organigramme Mermaid), dessin au stylet, vue d’une base de données, portfolio.',
          ],
        },
        {
          type: 'tip',
          text: 'Collez du Markdown (`# Titre`, listes, tableaux) : il est mis en forme. Pour un bloc ou une formule, {key:submit} valide.',
        },
      ],
    },
    databases: {
      title: 'Bases de données',
      summary:
        'Des lignes typées, vues en tableau, kanban, calendrier, chronologie, galerie, liste ou blog.',
      keywords:
        'base propriété colonne vue tableau kanban calendrier chronologie galerie liste blog formulaire groupe ou relative fichier image carte groupe gantt jalon filtre tri formule csv fiche ligne',
      blocks: [
        {
          type: 'p',
          text: 'Chaque colonne a un **type** : texte, nombre, sélection, étiquettes, date, case, lien, e-mail, téléphone, **fichiers et médias**, **formule**, **relation** ou **cumul**. Une base se montre de plusieurs façons, chacune avec ses filtres et ses tris. Les **filtres** se combinent par « et » ou par « ou », se rangent en **groupes**, et une date peut être relative (« aujourd’hui », « il y a une semaine ») ou une période (« cette semaine », « le mois écoulé »). La vue **Formulaire** présente les propriétés à remplir : « Envoyer » ajoute une ligne. Le kanban, la galerie et la liste se **groupent** sur toute propriété : sélection, étiquettes (une carte dans chacun de ses groupes), case à cocher, texte, lien, nombre ; « Masquer les groupes vides » dans **Champs**. Les **onglets des vues** se glissent pour changer d’ordre ; clic droit (ou « … ») pour renommer, dupliquer, déplacer ou supprimer une vue.',
        },
        {
          type: 'table',
          head: ['Vue', 'Pour'],
          rows: [
            ['Tableau', 'saisir et comparer ; agrégats en pied de colonne'],
            ['Kanban', 'suivre un état : glissez les cartes d’une colonne à l’autre'],
            ['Calendrier', 'voir les dates ; aussi les évènements Google Agenda'],
            ['Chronologie', 'planifier : barres à glisser et étirer, jalons, avancement, phases'],
            ['Galerie', 'des cartes illustrées en grille, regroupées et repliables'],
            ['Liste', 'une ligne par page, propriétés choisies à droite'],
            ['Blog', 'des billets : image, titre, date, résumé et premières lignes'],
          ],
        },
        {
          type: 'list',
          items: [
            'Une ligne s’ouvre dans sa **fiche** : son contenu s’écrit comme un document, avec toute la commande « / » (cases à cocher, ticket Jira…), et la fiche peut s’ouvrir en pleine page (Échap revient au tableau). La carte du kanban montre l’avancement des cases et les tickets liés ; {key:submit} enchaîne sur une nouvelle ligne.',
            'Une **image du contenu** d’une fiche devient sa **couverture** par son bouton « Mettre en couverture » (au survol de l’image, ou Tab quand elle est sélectionnée) : elle quitte le contenu, et une couverture image déjà en place prend sa place. Le bouton « Déplacer dans le contenu » de la couverture fait l’inverse, l’image en tête du contenu. La légende et la largeur suivent l’image ; « Annuler », dans le message, remet tout comme avant ({key:undo} n’y touche pas). Seule la référence bouge : aucun fichier n’est copié ni supprimé.',
            'Galerie, liste, blog et kanban montrent une **image** par carte (menu Champs) : couverture de la ligne, première image d’une propriété Fichiers ou du contenu. Galerie, liste et blog se **regroupent** par une sélection, en groupes repliables.',
            'Le **kanban** se divise aussi en **groupes** (menu Champs › Groupes) : une section repliable par option d’une seconde sélection, qui traverse toutes les colonnes. « Nouvelle carte » dans une case reçoit sa colonne et son groupe ; une carte glissée d’une case à l’autre change les deux.',
            'Une **relation** lie chaque ligne à des lignes d’une autre base (ou de la même) : pastilles cliquables, sélecteur avec recherche. Un **cumul** compte les lignes liées, ou fait la somme, la moyenne, le min ou le max d’une de leurs propriétés.',
            'Dans la **chronologie**, une relation de la base vers elle-même devient « **Dépend de** » : des flèches relient les tâches, en pointillés rouges si la suivante commence trop tôt, et allonger ou repousser une tâche décale d’autant celles qui en dépendent.',
            '**Import et export CSV** depuis la barre d’outils.',
            'Une base existante peut aussi s’afficher **dans un document** (`/Vue de base`).',
          ],
        },
      ],
    },
    spreadsheet: {
      title: 'Tableur',
      summary:
        'Des cellules, des formules en français ou en anglais, des formats et des graphiques.',
      keywords:
        'tableur cellule formule somme moyenne si fonction graphique format excel copier coller feuille classeur onglet ligne colonne insérer supprimer',
      blocks: [
        {
          type: 'p',
          text: 'Une formule commence par `=` : `=SOMME(B2:B7)`, `=SI(A1>0; "oui"; "non")`. Les fonctions s’écrivent en français ou en anglais (`SOMME` ou `SUM`), avec `;` ou `,` entre les arguments.',
        },
        {
          type: 'list',
          items: [
            'Flèches et Tab pour se déplacer, Entrée ou {key:rename} pour modifier une cellule, taper directement remplace son contenu.',
            '{key:undo} annule, {key:redo} rétablit ; {key:bold} et {key:italic} mettent en forme.',
            'Formats monétaire et pourcentage ; copier-coller avec Excel.',
            '**Graphiques** : barres, courbes, aires ou anneau, à partir d’une plage.',
            "**Feuilles** : le bouton + sous la grille ajoute une feuille ; un double-clic ou {key:rename} sur son onglet la renomme, le clic droit la déplace ou la supprime, {key:sheetPrev} et {key:sheetNext} passent de l’une à l’autre. Une formule lit une autre feuille : `=Ventes!B3`, `=SOMME('Ventes 2026'!B2:B13)`.",
            '**Recopie** : glisser le petit carré au coin de la sélection prolonge une suite (1, 2, 3… ; Semaine 1, Semaine 2… ; une date jour après jour) ou recopie le reste ; {key:fillDown} et {key:fillRight} recopient la première ligne ou colonne de la sélection. Les références d’une formule recopiée ou collée suivent, sauf celles marquées `$` (`$B$1` reste fixe).',
            '**Graphique dans un document** : la commande « / » › « Graphique de tableur » d’un document affiche un graphique d’un tableur, toujours à jour avec ses données ; son titre ouvre le tableur, la liste choisit un autre graphique. Les exports et l’impression du document en donnent les données sous forme de tableau.',
            '**Graphique d’une base dans un document** : la commande « / » › « Graphique de base » compte les lignes d’une base, ou en donne la somme, la moyenne, le minimum ou le maximum, regroupées par une propriété. Choisissez la base : un premier graphique s’affiche ; le bouton de réglage change la vue (ses filtres), le calcul, le regroupement, la forme et le titre. Il suit la base, et son titre l’ouvre. Les exports en donnent les chiffres en tableau.',
            '**Excel** : « Exporter › Excel (.xlsx) » écrit le classeur entier (feuilles, formules en anglais comme Excel les attend, formats, couleurs, largeurs de colonnes, mise en forme conditionnelle) ; Réglages › Imports › « Excel, LibreOffice, Numbers » crée un tableur par fichier .xlsx, formules traduites. Les graphiques restent dans Inkoi.',
            '**Couleurs** : les boutons de couleur du texte et du fond colorent la sélection ; un fond sans couleur de texte reçoit l’encre la plus lisible. **Mise en forme conditionnelle** : la fenêtre du même nom colore les cellules d’une plage selon leur valeur (supérieur à, entre, égal, contient, vide, formule comme `=B2>C2`), en échelle de couleurs ou en barres de données. La première règle de la liste l’emporte ; les plages suivent les lignes et colonnes insérées ; les couleurs sont reprises par les exports et s’effacent en contraste élevé.',
            '**Dates** : une date écrite (`27/11/2026`, `2026-11-27`) se calcule : `=A1+7`, `=AUJOURDHUI()+30`, `DATE`, `ANNEE`, `MOIS`, `JOUR`, `JOURSEM`, `FIN.MOIS`, `MOIS.DECALER`. Le format « Date » affiche un résultat en date. **Plages entières** : `=SOMME(B:B)`, `=MOYENNE(2:2)`.',
            '**Lignes et colonnes** : menu « Lignes et colonnes », clic droit sur un en-tête ou touche Menu dans la grille pour insérer au-dessus, en dessous, à gauche ou à droite, ou supprimer. Les formules suivent, comme dans Excel : une cellule supprimée devient `#REF!`, une plage rétrécit.',
          ],
        },
      ],
    },
    notebooks: {
      title: 'Carnets manuscrits',
      summary: 'Écrire et dessiner au stylet, sur le papier de son choix.',
      keywords:
        'carnet stylet encre pression gomme papier ligné seyès cornell partition millimétré dessin',
      blocks: [
        {
          type: 'p',
          text: 'Un carnet suit la **pression** du stylet. Choisissez son **papier** parmi 16 modèles (ligné, Seyès, Cornell, partition, tablature, millimétré, isométrique, storyboard…), en 4 teintes dont l’ardoise.',
        },
        {
          type: 'list',
          items: [
            'Le bouton **gomme** du stylet efface. La gomme efface un **tracé** entier ou seulement la **zone** touchée (le tracé est coupé). Le mode **stylet seul** ignore le doigt et la paume ; il s’active de lui-même au premier stylet (rejet de la paume).',
            'Le **surligneur** (jaune, vert, rose ou bleu) passe sous l’encre. **Formes** : tenez le stylet immobile en fin de tracé, un trait, une flèche, un rectangle, un cercle, une ellipse, un triangle ou un losange devient net.',
            '{key:undo} annule le dernier tracé, {key:redo} le rétablit.',
            'Un carnet a **plusieurs pages**, l’une sous l’autre : « Ajouter une page » en bas ou + dans la barre (après la page en cours, au même papier et à la même taille). Le bouton **Miniatures** affiche les pages : un clic y va ; glissez une miniature, ou Alt+↑ / Alt+↓, pour la déplacer ; clic droit ou touche Menu pour insérer après, monter, descendre ou supprimer. Le **papier** se choisit par page, sauf sur une page que son PDF remplit : il ne s’y voit pas.',
            '**Zoom** : {key:notebookZoom}, pincer à deux doigts ou les boutons − et + ; le pourcentage revient à la largeur de la page.',
            'Le **lasso** entoure des tracés pour les modifier : glisser pour déplacer, poignée d’angle pour la taille, poignée du haut pour pivoter ; les encres et épaisseurs de la barre s’appliquent à la sélection ; Copier, Dupliquer, Redresser (un tracé choisi qui ressemble à une forme devient net), Supprimer, puis Coller sur n’importe quelle page ({key:paste}). Au clavier, une fois la sélection faite : flèches, + et −, [ et ], Suppr, Échap. Tout s’annule.',
            '**Annoter un PDF** : le bouton **PDF** (ou un PDF glissé sur le carnet) importe un PDF, une page du carnet par page du PDF ; un carnet neuf et vierge prend directement ses pages. Chaque page prend la taille de sa page de PDF : une diapositive ou un planificateur en paysage remplit sa page, et la page vierge ajoutée ensuite a la même taille. Écrivez, surlignez, posez images et textes par-dessus. **Exporter › PDF** rend le PDF annoté : les pages d’origine restent nettes et leur texte sélectionnable, l’encre par-dessus. Un PDF protégé par un mot de passe n’est pas lu.',
            '**Liens d’un PDF** : l’outil **Liens** de la barre (affiché dès que le carnet porte un PDF) rend cliquables les onglets, le calendrier et le sommaire du PDF : un appui mène à la page du carnet qui porte la page visée, même si les pages ont été déplacées. Dans ce mode, rien ne s’écrit et le doigt fait défiler ; avec les autres outils, écrire sur un lien n’ouvre rien. Le bouton **Revenir** de la barre ({key:notebookBack}) ramène à la page d’où l’on vient. Un lien vers le Web ou un courriel ne s’ouvre qu’après confirmation, le site (ou le destinataire) affiché en entier. Au clavier : Tab mène aux liens de la page, les flèches passent de l’un à l’autre, Entrée suit le lien.',
            '**Images et textes** : le bouton **Image** pose une photo (aussi par collage ou glisser-déposer) ; l’outil **Texte** écrit au clavier là où l’on clique, dans la police du carnet (choisie dans la barre). Tous deux restent sous l’encre, se sélectionnent au lasso avec les tracés (un toucher au lasso prend l’objet dessous) et sortent dans les exports PDF et SVG. Au clavier : Tab pour atteindre un objet, puis flèches, + et −, [ et ], Suppr ; Entrée pour écrire dans un texte, Échap pour terminer.',
            'Pour un croquis au milieu d’un texte, utilisez le bloc **Dessin** d’un document : mêmes outils que les carnets (stylo, surligneur, gomme par tracé ou par zone, formes, lasso pour déplacer, recolorer, dupliquer, redresser ou supprimer, papier uni, ligné, à carreaux ou à points). **Posez le stylet** sur un paragraphe vide ou sous le dernier bloc : un dessin s’y crée et le tracé commence. Le dessin sort dans tous les exports, Word compris.',
          ],
        },
      ],
    },
    diagrams: {
      title: 'Diagrammes',
      summary:
        'Cartes mentales au clavier, organigrammes et logigrammes à la façon de Visio ou de draw.io, imports compris.',
      keywords:
        'diagramme assistant ia générer compléter plan tâches tableau blanc encre stylo lasso cadre carte mentale branche replier forme connecteur flèche organigramme logigramme bpmn uml réseau maquette visio drawio importer aligner grille',
      blocks: [
        {
          type: 'p',
          text: 'Glissez une forme depuis la **bibliothèque** (148 formes en 10 catégories, avec recherche et formes récentes), puis reliez-la par ses points d’accroche. Un connecteur se trace droit, à angles droits ou en courbe.',
        },
        {
          type: 'list',
          items: [
            '**Au clavier** : Tab passe d’une forme à l’autre, les flèches la déplacent (Maj : 1 px), Entrée modifie son texte, `C` la relie, Suppr la retire.',
            '{key:duplicate} duplique la sélection ; {key:undo} et {key:redo} annulent et rétablissent.',
            'Aligner, répartir, aimantation à la grille et vue d’ensemble sont dans la barre d’outils.',
            '**Importer** un diagramme draw.io (`.drawio`, `.xml`, `.drawio.svg`) ou Visio (`.vsdx`) : bouton d’import, ou glissez le fichier sur le canevas.',
          ],
        },
        {
          type: 'p',
          text: '**Carte mentale** : sur un diagramme vide, choisissez « Commencer une carte mentale ». Tout se fait au clavier, et la carte se range toute seule, branches à droite et à gauche du sujet central.',
        },
        {
          type: 'list',
          items: [
            '{key:mindChild} ajoute un enfant, {key:mindSibling} un frère ; pendant la saisie, Entrée valide et Tab enchaîne sur un enfant.',
            '{key:mindOutdent} remonte un nœud d’un niveau, {key:mindFold} replie ou déplie sa branche (le nombre d’idées cachées s’affiche).',
            '{key:mindReorder} change l’ordre des frères ; {key:mindLevel} fait passer une branche de l’autre côté, ou plus loin descend et remonte un nœud.',
            'Les flèches se déplacent dans la carte ; {key:mindEdit} ou une simple lettre commence à écrire ; Suppr retire la branche.',
            'Chaque branche du premier niveau reçoit sa couleur, que ses idées reprennent ; la barre la change pour toute la branche.',
          ],
        },
        {
          type: 'p',
          text: '**Assistant** (bouton de la barre du diagramme) : **Générer** une carte mentale ou un logigramme depuis un texte, **Compléter** le diagramme (branches, étapes ou décisions qui manquent, sans rien retirer ni renommer), **Transformer** en plan de document ou en liste de tâches.',
        },
        {
          type: 'list',
          items: [
            'Chaque proposition se dessine d’abord dans la fenêtre : Insérer, Appliquer ou Régénérer ; un seul « Annuler » la retire.',
            'Générer et compléter demandent l’IA (désactivée par défaut) : seul le texte choisi, ou les textes des formes, part au fournisseur affiché.',
            'Transformer se fait sur l’appareil, sans IA : une page document est créée sous le diagramme (ou le contenu s’insère sous un bloc diagramme).',
            'Dans un document, sélectionnez un texte puis IA › « Faire un diagramme… » : le bloc proposé se pose après la sélection.',
          ],
        },
        {
          type: 'p',
          text: '**Mode tableau d’un diagramme** : un diagramme déjà passé en tableau blanc s’ouvre et se modifie comme avant, avec les outils des carnets posés sur le canevas : stylo, surligneur, gomme (par tracé ou par zone), formes reconnues après un maintien, lasso. Ce mode ne se crée plus : pour un nouveau tableau, créez une page [Tableau blanc](#whiteboard). Le menu de la page propose « Convertir en tableau blanc » : une copie est créée juste après le diagramme, qui ne change pas, et un compte rendu dit ce qui a été converti.',
        },
        {
          type: 'list',
          items: [
            'Un outil par lettre : {key:boardSelect} sélectionner, {key:boardPen} stylo, {key:boardHighlighter} surligneur, {key:boardEraser} gomme, {key:boardLasso} lasso.',
            'La barre ajoute une **note**, un **cadre** ou un **texte** ; toute la bibliothèque de formes reste disponible.',
            'Déplacer un **cadre** emporte les formes et les traits qu’il contient entièrement.',
            'Le **lasso** prend l’encre et les formes : glissez la sélection, recolorez l’encre, Suppr l’efface, les flèches la déplacent.',
          ],
        },
      ],
    },
    whiteboard: {
      title: 'Tableaux blancs',
      summary:
        'Un plan sans bord pour dessiner au stylet, à la souris ou au doigt : déplacement, zoom, encre, gomme et lasso.',
      keywords:
        'exporter export png svg pdf imprimer impression tableau blanc whiteboard modèle rétrospective swot carte d empathie semaine canevas infini plan sans bord dessiner stylet encre stylo surligneur gomme lasso zoom déplacer main mini-carte cadre post-it note forme texte image coller teinte aligner devant derrière connecteur flèche relier lien étiquette bibliothèque de formes fond points quadrillage lignes tout afficher paume bloc aperçu document citer',
      blocks: [
        {
          type: 'p',
          text: 'Créez une page **Tableau blanc** depuis « Nouveau » ou la palette de commandes ({key:palette}). Le canevas occupe toute la page et n’a pas de bord : on y dessine où l’on veut. Les outils sont posés en bas du canevas, le zoom en bas à droite.',
        },
        {
          type: 'list',
          items: [
            '**Se déplacer** : molette (Maj pour l’horizontale), deux doigts sur le pavé tactile ou sur l’écran, {key:whiteboardPan} tenue en glissant, ou l’outil Main ({key:whiteboardHand}). Les flèches déplacent aussi la vue (Maj : grand pas).',
            '**Zoomer**, de 2 % à 800 % : {key:mod} + molette ou pincement, sous le pointeur ; {key:whiteboardZoom} au clavier. {key:whiteboardZoomReset} revient à 100 %, {key:whiteboardFit} montre tout le tableau, {key:whiteboardFitSelection} la sélection. La **mini-carte** s’ouvre à côté du zoom.',
            '**Dessiner** : {key:boardPen} stylo, {key:boardHighlighter} surligneur, {key:boardEraser} gomme (par tracé ou par zone), {key:boardLasso} lasso, {key:boardSelect} sélection par un rectangle. Cliquez de nouveau sur le stylo ou le surligneur pour sa couleur et son épaisseur. Tenu immobile, un trait devient une ligne, une flèche, un rectangle, un cercle, un triangle ou un losange nets ; « Redresser », dans la barre de la sélection, en fait autant des tracés déjà posés.',
            '**Au stylet** : dès le premier stylet, « Stylet seul » s’active ; la paume est ignorée et le doigt déplace la vue.',
            '**Objets** : {key:whiteboardNote} post-it, {key:whiteboardShape} forme (cliquez de nouveau sur l’outil pour choisir laquelle), {key:whiteboardFrame} cadre, {key:whiteboardText} texte. Un clic pose l’objet, un glisser lui donne sa taille ; le curseur est aussitôt dans son texte. L’onglet **Insérer** propose les mêmes, les **images**, et toute la **bibliothèque de formes** des diagrammes (logigramme, UML, réseau, pictogrammes…) : un clic pose la forme au milieu de la vue, un glisser là où on la lâche. L’encre se dessine toujours au-dessus des objets.',
            '**Décorations** : le bouton du même nom, dans la palette, l’onglet **Insérer** ou le menu de la page, ouvre les autocollants, washi tapes, tampons et « Mes images » des carnets. Le motif se pose au milieu de la vue, déjà choisi : on le déplace, le redimensionne (proportions gardées), le tourne et l’empile comme les autres objets ; sa barre change sa **teinte**, prise au thème.',
            '**Modèles** : rétrospective, analyse SWOT, carte d’empathie et semaine. Depuis la galerie de modèles, chacun crée une page Tableau blanc ; depuis l’onglet **Insérer**, il se pose au milieu de la vue, ou juste à côté si la place est prise, déjà choisi pour être déplacé ; {key:undo} le retire en entier. Ce sont des cadres, des post-its et des textes ordinaires, dans la langue de l’interface au moment de la pose. **Enregistrer comme modèle**, dans le menu de la page, garde votre propre tableau (objets, images, encre et connecteurs) dans « Mes modèles », sur cet appareil.',
            '**Connecteurs** : avec l’outil {key:whiteboardConnector}, glissez d’un objet à un autre, ou touchez l’un puis l’autre. Le connecteur suit ses objets quand ils bougent. Choisi, il a une poignée à chaque bout, que l’on tire vers un autre objet (lâchée sur une des quatre accroches, elle choisit ce côté) ; sa barre règle le tracé (droit, à angles droits, courbe), la flèche, les pointillés et la teinte, et Entrée ouvre son étiquette. Au clavier : choisissez un objet, {key:whiteboardConnector}, Tab jusqu’à l’autre, Entrée. Si l’un de ses objets est supprimé, ici ou sur un autre appareil, le connecteur reste, en pointillés jusqu’à l’endroit où était l’objet.',
            '**Coller** ({key:paste}) : une image devient une image, un texte un post-it (un texte long, un texte libre), des objets copiés d’un tableau restent des objets. Un fichier d’image se dépose aussi sur le tableau.',
            '**Sélection** : l’outil {key:boardSelect} prend ce que l’on touche, ou encadre plusieurs choses en partant du vide ; le lasso entoure tracés et objets. Glissez-la pour la déplacer, ses poignées pour la redimensionner ou la faire pivoter ; Suppr l’efface, {key:duplicate} la duplique. Les flèches déplacent l’objet choisi ({key:whiteboardMove}), {key:whiteboardEdit} ouvre son texte. {key:undo} et {key:redo} annulent et rétablissent.',
            '**Texte mis en forme** : en écrivant dans un post-it, une forme ou un texte, {key:bold}, {key:italic} et {key:strike} pour le gras, l’italique et le barré, {key:bulletList}, {key:orderedList} et {key:taskList} pour les listes (ou « - », « 1. » et « [] » suivis d’une espace). La barre a les mêmes commandes, et le **lien** vers une page ou une adresse ; la page citée affiche le tableau dans ses rétroliens. Une case se coche d’un toucher sur l’objet choisi, ou avec {key:boardCheck} dans le texte. {key:openLink} ouvre un lien, comme le bouton de la barre.',
            '**Barre de la sélection** : teinte, contour ou remplissage, police, taille du texte, gras, aligner, devant ou derrière les autres objets, supprimer. {key:whiteboardBar} y amène le clavier.',
            '**Exporter** (menu de la page, « Exporter… ») : en **PNG**, **SVG** ou **PDF**, tout le tableau, un cadre ou la sélection en cours. Le PDF a une page par cadre, à sa taille, dans l’ordre du plan ; ce qui sort des cadres a sa page en plus. Les couleurs sont celles de l’impression, sur fond blanc, quel que soit le thème ; un tableau trop grand pour une seule image est réduit, et la fenêtre le dit. **Imprimer** met chaque cadre sur sa feuille.',
            '**Dans un document** : le bloc **Tableau blanc** (« / » ou onglet **Insérer**) montre un cadre d’un tableau, tel qu’il est aujourd’hui, sans le copier. Choisissez un tableau ou créez-en un (il se range sous le document), puis le cadre. Un clic sur l’aperçu, ou Entrée quand le bloc est choisi, ouvre le tableau sur ce cadre ; avec {key:mod} ou le clic du milieu, dans un nouvel onglet. L’aperçu suit le tableau et sort dans les exports du document. Si le tableau ou le cadre disparaît, le bloc le dit et reste.',
            '**Fond** (aucun, points, quadrillage, lignes) : onglet **Style**. **Plan** des cadres et nombre d’objets : onglet **Infos** ; un clic sur un cadre y amène la vue. {key:whiteboardNext} passe d’un objet à l’autre, cadres d’abord.',
          ],
        },
        {
          type: 'p',
          text: 'La dernière vue (position et zoom) est gardée sur cet appareil seulement : se déplacer ne modifie pas le tableau. Les tableaux blancs déjà créés dans un [diagramme](#diagrams) restent modifiables comme avant.',
        },
      ],
    },
    portfolio: {
      title: 'Portfolios',
      summary: 'Rassembler images, vidéos, liens, fichiers et notes en mosaïque, grille ou liste.',
      keywords:
        'portfolio image vidéo youtube lien fichier note mosaïque grille étiquette visionneuse',
      blocks: [
        {
          type: 'list',
          items: [
            'Ajoutez un élément en le **glissant**, en le **collant** ({key:paste}) ou par **Ajouter** : image, vidéo (YouTube, Vimeo… ou fichier), lien avec aperçu, fichier ou note.',
            'Classez avec des **étiquettes**, filtrez, cherchez ; changez d’affichage (mosaïque, grille, liste).',
            'La **visionneuse** s’ouvre sur un élément et se parcourt avec les flèches.',
            'Le bloc `/Portfolio` montre un portfolio au milieu d’un document.',
          ],
        },
      ],
    },
    dashboards: {
      title: 'Tableaux de bord',
      summary:
        'Des widgets sur une grille : indicateurs, graphiques, listes et frises tirés de vos bases, des notes.',
      keywords:
        'graphique chart somme moyenne frise tableau de bord widget grille indicateur compter lignes base vue note déplacer redimensionner',
      blocks: [
        {
          type: 'list',
          items: [
            'Une page **Tableau de bord** range des **widgets** sur une grille de 12 colonnes. **Nombre de lignes** compte les lignes d’une base, ou d’une de ses **vues** (ses filtres s’appliquent) ; **Note** affiche un texte.',
            '**Indicateur** : nombre de lignes, somme, moyenne, minimum ou maximum d’une propriété numérique. **Graphique** : barres, courbes, aires ou anneau, regroupés par une propriété (statut, étiquettes, case à cocher, texte) ou par période pour une date (jour, semaine, mois, année). **Liste** : les premières lignes, triées, avec les colonnes choisies. **Frise** : les lignes datées sur une ligne du temps, avec le repère d’aujourd’hui.',
            'Les chiffres sont calculés par le cœur, les lignes de chaque base lues une seule fois pour tous les widgets ; **Actualiser** les recalcule après des changements dans vos bases.',
            '**Souris, doigt ou stylet** : la poignée du titre déplace un widget, le coin inférieur droit le redimensionne ; les autres widgets s’écartent, puis tout remonte.',
            '**Clavier** : Tab sélectionne un widget ; flèches pour le déplacer, Maj + flèches pour le redimensionner, Entrée pour le modifier, Suppr pour le retirer. La position est annoncée aux lecteurs d’écran.',
            '**GitHub** : vos dépôts, une liste de pull requests (les vôtres, relectures demandées, assignées), les issues ouvertes d’un dépôt avec l’avancement d’un **jalon**, les statistiques d’une personne (commits par semaine, PR fusionnées et relues) ou un **projet** en liste ou en Kanban. Il faut un compte GitHub connecté (Réglages › Connecteurs). Les données passent par le cache GitHub : hors ligne, le widget montre le dernier résultat et sa date. **Actualiser** relit GitHub ; chaque élément s’ouvre sur GitHub, et **Ouvrir dans GitHub** mène à l’onglet complet.',
            '**Jira** : vos tickets en cours, un filtre enregistré, une requête JQL ou le tableau d’un projet (avec ses colonnes et son sprint), en liste ou en graphique par statut, priorité, personne assignée ou type. Le dernier résultat est gardé dans le widget : il s’affiche hors ligne, avec son âge, et Jira est relu au bout de dix minutes ou sur **Actualiser**. Il faut un site Jira configuré (Réglages › Connecteurs).',
            '**Proposer avec l’IA** (quand l’IA est activée) : choisissez une base, et sa vue si besoin, dites ce que vous voulez suivre, et l’IA propose des widgets. Seuls le nom de la base, celui de la vue et ses propriétés sont envoyés ; des lignes d’exemple seulement si vous en demandez (5 ou 20), jamais toute la base. Le texte envoyé se lit avant l’envoi. Les widgets proposés s’affichent calculés sur votre base, chacun avec sa raison : rien n’est ajouté avant que vous cochiez ceux à garder.',
            'Une base supprimée, une vue disparue ou un filtre impossible à calculer (formule, relation) s’affiche dans le widget, sans bloquer les autres.',
            'En contraste élevé, les graphiques prennent des contours et des traits plus épais ; leurs valeurs sont aussi lues aux lecteurs d’écran sous forme de tableau.',
          ],
        },
      ],
    },
    projects: {
      title: 'Projets',
      summary: 'Rassembler idées, documents, diagrammes, roadmap, jalons et tâches d’un projet.',
      keywords: 'projet jalon échéance état roadmap rattacher pages tâches avancement retard',
      blocks: [
        {
          type: 'list',
          items: [
            'Une page **Projet** montre l’**état** (idée, en cours, en pause, terminé), le **début** et l’**échéance** (avec les jours restants) et une **description**.',
            'Les **jalons** forment une frise : cochez-les une fois atteints, datez-les ; un jalon dépassé est signalé **En retard**. Alt + ↑ / ↓ les réordonne. La barre d’avancement compte les jalons atteints.',
            '**Pages du projet** : **Rattacher une page** cherche n’importe quelle page et la range par rôle (idées, documents, diagrammes, roadmap, tâches) ; le rôle se change sur sa carte. Les pages créées par **Nouvelle page** se rangent sous le projet et y apparaissent d’elles-mêmes. Une page rattachée voit le projet dans ses rétroliens.',
            'Le modèle **Projet logiciel** crée une page Projet complète : carte mentale des idées, roadmap avec dépendances fléchées, tableau des tâches en kanban et notes de version, déjà rangées par rôle, avec trois jalons.',
            '**Tâches datées** : les échéances de toutes les pages du projet, à cocher sans quitter la page. **Mentionné dans** liste les pages qui citent le projet.',
          ],
        },
      ],
    },
    tasks: {
      title: 'Tâches et rappels',
      summary: 'Des échéances, des rappels et le panneau qui les rassemble.',
      keywords: 'tâche échéance rappel notification panneau date demain retard agenda',
      blocks: [
        {
          type: 'list',
          items: [
            'Dans un document, `@` propose une date : « demain 9h » crée un rappel. `/Rappel` en ajoute un directement.',
            'Dans une base, une colonne **date** donne une échéance, avec heure et rappel (à l’heure, 5 minutes… 1 jour avant).',
            'Le **panneau Tâches** (onglet à côté de Pages) rassemble les échéances : en retard, aujourd’hui, demain… avec une coche rapide. Ses **listes** les montrent sous plusieurs angles : Toutes, Aujourd’hui (en retard compris), À venir, Avec indicateur, Prioritaires (par priorité), Répétées et Par page ; la liste choisie est retenue.',
            '**Détails d’une tâche** : sous une case à cocher, une ligne discrète montre son échéance, sa répétition, son rappel, sa priorité et son indicateur. Un clic dessus, le bouton calendrier qui apparaît au survol ou {key:taskDetails} ouvrent la fenêtre de détails : échéance (Aujourd’hui, Demain ou une date, avec une heure), **Répéter** (chaque jour, jours ouvrés, chaque semaine, chaque mois, chaque année), **Rappel** (avant l’échéance, dans 1 heure, dans 4 heures ou à un moment choisi), **Priorité** (faible, moyenne, élevée) et **Indicateur**. Une tâche datée rejoint le panneau Tâches ; cochée alors qu’elle se répète, elle reste ouverte et passe à l’échéance suivante. À l’export et à l’impression, l’échéance suit le texte de la tâche : « Appeler le port (jeudi 12 mars 2026) ».',
          ],
        },
        {
          type: 'tip',
          text: 'Les rappels déclenchent une **notification du système** et restent dans la cloche. Fenêtre fermée, Inkoi reste dans la **zone de notification** et les rappels sonnent toujours ; Réglages › Général › Arrière-plan règle cette icône et le lancement avec la session.',
        },
      ],
    },
    connectors: {
      title: 'Connecteurs',
      summary:
        'Jira, Confluence, GitHub, Google Agenda, Notion, Craft, OneNote et webhooks, désactivés par défaut.',
      keywords:
        'connecteur jira ticket confluence page github compte portée enterprise hors ligne conflit attente issue étiquette jalon google agenda notion onenote microsoft webhook jeton cloud data center réseau local zscaler suivi',
      blocks: [
        {
          type: 'p',
          text: 'Activez un connecteur dans Réglages › Connecteurs. Ses commandes `/` n’apparaissent qu’une fois activé ; jetons et clés restent dans le **trousseau du système**.',
        },
        {
          type: 'list',
          items: [
            '**Jira** (Cloud ou auto-hébergé) : `/Ticket Jira`, ou collez une clé (`PROJ-123`) ou une adresse ; `/Liste Jira`, `/Mes tickets Jira`, `/Tableau Jira` ; notification des nouvelles assignations.',
            '**Confluence** : pages favorites et suivies, carte d’une page collée, notification quand quelqu’un d’autre la modifie.',
            '**GitHub** (github.com ou GitHub Enterprise Server, plusieurs comptes) : **Se connecter avec GitHub** par un code à entrer sur la page de GitHub quand l’application le propose, ou un **jeton d’accès personnel** (le lien **Créer un jeton** pré-remplit les portées `repo`, `read:org` et `project`). **Tester** affiche le compte, la limite de requêtes et les **portées manquantes** ; un jeton à granularité fine ne dit pas ses droits. Les tableaux et les pull requests suivront.',
            '**Issues GitHub** (bouton du panneau Pages ou palette de commandes) : choisissez un dépôt, puis filtrez par état, étiquettes, personne, jalon ou texte ; jusqu’à 1 000 issues défilent dans une liste fluide (↑ / ↓ pour passer de l’une à l’autre). L’issue ouverte se modifie à côté : titre et description, fermeture (terminée ou non prévue) et réouverture, étiquettes, personnes assignées, commentaires ({key:submit}). **Nouvelle issue** en crée une. Sans réseau, tout reste lisible et chaque modification attend, marquée « en attente ».',
            '**Bloc Issue GitHub** : tapez « / Issue GitHub » puis `owner/dépôt#123` ou l’adresse de l’issue, ou collez-les simplement dans une ligne vide. La carte montre l’état, le titre, les étiquettes et les personnes ; un clic ouvre l’issue dans la vue Issues. Sans réseau, la dernière version connue reste affichée, avec sa date.',
            '**Projets GitHub** (onglet « Projets » de la vue GitHub, ou palette de commandes) : projets de votre compte, de vos organisations et du dépôt ouvert dans les issues. Les **vues enregistrées** du projet s’appliquent d’un clic (disposition, colonnes, filtre). En **Colonnes**, glissez une carte d’une colonne à l’autre (au clavier : Espace pour la prendre, flèches, Espace pour la poser) ou utilisez son menu « Déplacer vers » ; les colonnes suivent le champ choisi (statut, priorité, itération…). La **Liste** montre tous les champs. Le filtre comprend `label:`, `assignee:`, `is:open`, `no:status`, `<champ>:valeur`. **Ajouter une issue** la place dans le projet. Sans réseau, le dernier tableau lu reste affiché et un déplacement attend. Il faut la portée `read:project` (`project` pour modifier).',
            '**Relier une page ou un élément de roadmap à une issue** : dans une page, ou dans le contenu d’une ligne de base (ouvrez la ligne d’une chronologie), ajoutez un bloc « / Issue GitHub » ou collez l’adresse de l’issue. L’état de l’issue (ouverte, terminée, non prévue) s’affiche alors sur la carte et sur la ligne de la chronologie, même hors ligne ; dans la vue Issues, la section **Dans Inkoi** de l’issue liste les pages et les roadmaps qui la citent.',
            '**Dépôts GitHub** (onglet « Dépôts » de la vue GitHub, ou palette de commandes) : vos dépôts et ceux de vos organisations, avec description, langage, étoiles, issues et pull requests ouvertes et dernier envoi. Filtrez par propriétaire, montrez ou masquez les forks et les dépôts archivés, cherchez dans les noms et descriptions, triez par activité, nom, issues ou étoiles. Un clic ouvre les issues du dépôt. La liste reste consultable hors ligne.',
            '**Pull requests GitHub** (onglet « Pull requests » de la vue GitHub, ou palette de commandes) : celles qui attendent votre relecture, les vôtres, celles qui vous sont assignées et celles des dépôts suivis (jusqu’à cinq comptes ou organisations), avec vérifications, relecture, conflits et étiquettes. Un clic ouvre la PR sur GitHub. Dans un document, la commande / « Pull requests GitHub » insère l’une de ces listes ; ses premières PR sont gardées dans la page, lisibles hors ligne et dans les exports.',
            '**Statistiques GitHub** (onglet « Statistiques » de la vue GitHub, ou palette de commandes) : pour un dépôt et une personne (vous par défaut, ou l’une des personnes actives), commits, lignes ajoutées et supprimées par semaine, PR ouvertes, fusionnées et relues, issues ouvertes et fermées, sur 4 semaines, 3 mois, 6 mois ou un an. Survolez une barre, ou parcourez les semaines aux flèches, pour lire sa valeur ; « Voir les données » les montre en tableau. Les statistiques sont gardées et relues au plus une fois par heure ; la première fois, GitHub peut demander quelques instants pour les calculer.',
            '**GitHub hors ligne** : ce qui a été lu reste consultable sans réseau (avec sa date). Les modifications faites sans réseau attendent dans **Modifications hors ligne** (Réglages › Connecteurs › GitHub) et partent d’elles-mêmes au retour du réseau. Si quelqu’un a changé les mêmes champs sur GitHub entre-temps, GitHub garde sa version et la vôtre vous est **proposée de nouveau** : l’appliquer quand même, la publier en commentaire ou l’abandonner.',
            '**Google Agenda** (lecture seule) : évènements dans le calendrier des bases et le panneau Tâches, avec leurs rappels.',
            '**Notion** : import des pages et des bases partagées avec votre intégration.',
            '**Craft** : import direct d’un espace par l’API Craft Connect, sans export. Dans Craft, ouvrez « Connexions » dans la barre latérale et cliquez sur « Ajoutez votre première connexion API », puis collez son adresse (et son jeton s’il y en a un) dans le connecteur ; ils restent dans le trousseau du système. Cochez les documents : leurs sous-pages restent des pages, alors qu’un export Markdown les recopie en texte dans la page parente. Lecture seule, au débit permis par Craft, interruptible. Un document déjà importé n’est pas réécrit, sauf avec « Mettre à jour les pages déjà importées » : une page que vous n’avez pas modifiée dans Inkoi prend alors sa version de Craft (sa place, ses étiquettes, son apparence et les liens vers elle restent, sa version d’avant est gardée dans l’historique) ; une page modifiée dans Inkoi est gardée et nommée dans le rapport, à moins de cocher « Remplacer aussi les pages modifiées dans Inkoi ». Rien n’est jamais supprimé : une sous-page disparue de Craft reste dans Inkoi.',
            '**OneNote** : import de sections de vos carnets (carnet → dossier, sections et pages dans leur ordre, sous-pages, cases « À faire », tableaux, images, pièces jointes, encre en dessin). Inscrivez une application dans Microsoft Entra (guide dans le connecteur), collez son identifiant, connectez-vous dans le navigateur puis cochez les sections. Lecture seule ; une page déjà importée est laissée telle quelle.',
            '**Webhook** : envoie une requête vers n8n, Zapier, Make…',
          ],
        },
        {
          type: 'tip',
          text: 'Derrière un proxy d’entreprise comme Zscaler, ou pour un serveur interne, activez **Serveur du réseau local** sur le site : sans cette option, Inkoi refuse les adresses privées par sécurité.',
        },
      ],
    },
    sync: {
      title: 'Synchronisation',
      summary: 'Retrouver ses pages sur plusieurs appareils, chiffrées de bout en bout.',
      keywords:
        'synchronisation appareil dossier onedrive drive nas syncthing qsync phrase secrète chiffrement conflit copie fusion miroir rejoindre reprendre déplacer changer de dossier clé usb disque externe yjs',
      blocks: [
        {
          type: 'p',
          text: 'Inkoi synchronise par un **dossier** que vous synchronisez déjà (OneDrive, Google Drive, partage du NAS, Syncthing…), sans serveur ni compte. Tout y est **chiffré** : fichiers illisibles et noms opaques.',
        },
        {
          type: 'steps',
          items: [
            'Sur le premier appareil, celui qui fait référence : Réglages › Synchronisation, **Créer un coffre**, puis choisissez le dossier et une **phrase secrète**. Laissez-le synchroniser une fois.',
            'Sur l’autre appareil, attendez que votre outil (QSync, OneDrive…) ait copié le dossier « Inkoi », puis **Rejoindre un coffre** : choisissez le même dossier et saisissez la même phrase. Si le coffre n’est pas encore arrivé, Inkoi le dit et attend (« Vérifier à nouveau ») au lieu d’en créer un second.',
            'Pour partir du premier appareil (une copie miroir), choisissez **Reprendre le coffre** : cet appareil prend les pages et les espaces du coffre, sans lui envoyer les siens. Une copie de sa base est faite avant, et ses pages vont à la corbeille. **Fusionner** ajoute au contraire ses pages à celles du coffre.',
          ],
        },
        {
          type: 'p',
          text: 'Chaque appareil n’écrit que dans son propre dossier du coffre : votre outil de synchronisation ne devrait jamais créer de copie en conflit. S’il en laisse (« (1) », « conflicted copy », « sync-conflict »…), le tableau de bord les liste : Inkoi les ignore et vous pouvez les supprimer ; s’il en revient, vérifiez que l’outil ne synchronise le dossier qu’une fois.',
        },
        {
          type: 'p',
          text: 'Pour **changer le dossier du coffre** sans en créer un nouveau, utilisez **Déplacer le coffre…** (Réglages › Synchronisation) : le coffre est copié dans le dossier choisi, la copie est contrôlée, puis cet appareil y est relié sans rien renvoyer. L’ancien dossier reste en place ; sa suppression vous est proposée à part. Sur les autres appareils, **Changer de dossier…** les relie au nouveau dossier. Pour rejoindre un **autre** coffre, déconnectez d’abord l’appareil. **Copier le coffre…** en fait une copie sur une clé USB, un disque externe ou un partage réseau : elle se reprend sur n’importe quel ordinateur par **Rejoindre un coffre** puis **Reprendre le coffre**, avec la phrase secrète.',
        },
        {
          type: 'tip',
          text: 'La phrase secrète n’est jamais écrite dans le dossier : sans elle, les données ne se relisent pas. Un **document** modifié sur deux appareils réunit les deux saisies, bloc par bloc, sans copie ; les autres pages gardent la version la plus récente, l’autre reste dans une copie. Les épinglés, couvertures et réglages des dossiers voyagent avec leur page. Une page créée par une version plus récente d’Inkoi est gardée telle quelle : renommable et déplaçable, son contenu s’ouvre après la mise à jour. Après une mise à jour, le coffre peut passer à un nouveau format : mettez aussi Inkoi à jour sur vos autres appareils pour qu’ils continuent à se synchroniser.',
        },
      ],
    },
    ai: {
      title: 'Intelligence artificielle',
      summary: 'Améliorer, résumer ou traduire un texte choisi, avec votre propre clé.',
      keywords:
        'ia intelligence artificielle claude openai gemini copilot modèle local ollama lm studio clé résumer traduire',
      blocks: [
        {
          type: 'p',
          text: 'L’IA est **désactivée** par défaut : rien n’apparaît tant que vous ne l’avez pas choisie dans Réglages › Intelligence artificielle. Elle fonctionne avec votre clé (Claude, OpenAI, Gemini), votre abonnement GitHub Copilot ou un modèle local (LM Studio, Ollama…). Avec **GitHub Copilot CLI** installée et connectée sur le poste, choisissez « GitHub Copilot » : aucune clé n’est demandée. Le bouton **Assistant** (étincelles) de la barre de titre ouvre la discussion.',
        },
        {
          type: 'list',
          items: [
            'Sélectionnez un texte : **améliorer**, **résumer**, **continuer**, **traduire**, **extraire les tâches**, ou une consigne libre.',
            'La réponse s’affiche au fil de l’eau ; **Arrêter** l’interrompt.',
            'Seul le texte choisi est envoyé ; la clé reste dans le trousseau du système.',
          ],
        },
      ],
    },
    appearance: {
      title: 'Apparence et accessibilité',
      summary: 'Thèmes, contraste, taille du texte, animations et polices.',
      keywords:
        'thème couleur sombre clair contraste taille texte police animation réduire accessibilité clavier focus css',
      blocks: [
        {
          type: 'list',
          items: [
            '**Thèmes** Papeterie, Lanterne, Brume et Ardoise, en clair et en sombre ; le thème suit le système si vous le souhaitez.',
            '**Contraste élevé** : deux thèmes, pris d’eux-mêmes quand le système le demande.',
            '**Taille du texte de l’interface** de 90 % à 150 % : {key:uiLarger}, {key:uiSmaller}, {key:uiReset}. Le contenu des pages garde sa propre taille.',
            '**Animations** : coupées par le réglage ou par « réduire les animations » du système. Les **sons discrets** (case cochée, page ouverte, page déposée) s’activent au même endroit ; ils sont coupés par défaut.',
            '**Mode avancé** : chaque couleur s’ajuste, et le contraste se vérifie en direct.',
            'Polices, densité, arrondis, ombres, disposition et CSS libre ; un thème s’exporte et s’importe en JSON (ceux de l’ancienne version aussi).',
            '**Mes thèmes** : enregistrez le thème actuel, puis appliquez, renommez, dupliquez ou supprimez vos thèmes ; les retouches d’un thème appliqué s’y enregistrent.',
            'Un **pack** (`.inkoi-pack`) réunit le thème actuel, vos thèmes, vos styles de page (onglet Style) et vos images de décoration : importé ailleurs, il redonne le même rendu. Les SVG d’un pack sont nettoyés comme à l’import.',
          ],
        },
      ],
    },
    data: {
      title: 'Vos données',
      summary: 'Sauvegardes, archive « Toutes mes données », import Notion et contenus illisibles.',
      keywords:
        'données archive zip export import sauvegarde backup notion corbeille illisible quarantaine pdf word markdown',
      blocks: [
        {
          type: 'list',
          items: [
            '**Toutes mes données** (Réglages › Données) : une archive ZIP lisible sans Inkoi, et son import, qui n’écrase rien.',
            '**Import Notion** : un export « Markdown & CSV » (ZIP), sans compte ni réseau ; un rapport liste ce qui n’a pas pu être converti tel quel.',
            '**Réglages › Imports** réunit toutes les origines : Notion, Craft, Obsidian, Evernote, Google Keep, Google Docs, Apple Notes, Goodnotes, OneNote (par son connecteur), Word, Markdown et texte, notes vocales. **Obsidian** : le dossier du coffre ou un ZIP ; les liens [[Note]], [[Note|texte]] et ![[image.png]] deviennent des liens de page et des images, l’en-tête YAML est retiré, les réglages et la corbeille d’Obsidian sont ignorés. **Evernote** : un ou plusieurs carnets exportés en `.enex` (un dossier par carnet) ; cases à cocher, images, pièces jointes, étiquettes et dates sont repris, le texte chiffré reste chiffré (🔒). **Google Keep** : l’export Takeout (ZIP ou dossier décompressé) ; texte, listes à cocher, images, notes vocales, liens, libellés (en étiquettes) et épingles sont repris, les notes archivées vont dans un sous-dossier, la corbeille est ignorée. **Google Docs** : des `.docx` (Fichier › Télécharger) ou le ZIP Takeout de Drive, dossiers gardés ; un document par fichier, titres, listes, tableaux, images et notes de bas de page repris. **Goodnotes** : la sauvegarde entière (Réglages › Sauvegarde dans Goodnotes, un fichier ZIP) ; dossiers et leur icône, carnets, pages dans l’ordre et à la taille de leur fond PDF, chaque PDF gardé une seule fois. Les tracés, zones de texte et images ne sont pas encore repris : le bilan les compte, carnet par carnet, et une prochaine version les ajoutera aux carnets déjà importés. L’import se suit carnet par carnet et s’interrompt : les carnets arrivés restent, complets, et un second import reprend les autres sans doublon ; « Mettre à jour les carnets déjà importés » y ajoute les pages nouvelles sans toucher à celles que vous avez annotées. **Apple Notes**, ou un cahier Goodnotes exporté seul : ces exports sont des PDF ; chaque PDF devient un carnet dont les pages sont en fond, à annoter au stylet. **Markdown et texte** : des fichiers `.md` ou `.txt`, un ZIP ou un dossier ; un document par fichier, les dossiers gardés, le texte brut ligne à ligne. Mêmes règles que les autres imports : rien n’est écrasé, pas de doublon au second import, un rapport.',
            '**Import Craft** : pour un espace entier, passez plutôt par l’API Craft Connect (connecteur Craft), qui garde les sous-pages. Sinon, un export Markdown ou TextBundle d’un espace, d’un dossier ou d’un document (ZIP, `.textpack` ou `.md`), avec les mêmes règles, et la même option « Mettre à jour les pages déjà importées » pour un second import ; dossiers, sous-pages, images (les plus lourdes réduites pour rester dans la page), décorations Focus et Bloc (que l’export Markdown de Craft écrit en citations), surlignage, encadrés, blocs dépliants et vidéos YouTube sont repris. Une liste dont les éléments ont des sous-éléments devient une suite de blocs dépliants par le menu du bloc › Transformer en… › Bloc dépliant.',
            '**Export d’une page** : PDF, Word, Markdown, HTML, CSV ou SVG selon son type, depuis son menu ; un diagramme sort en SVG, en image PNG ou en PDF.',
            '**Sauvegarde automatique** avant chaque mise à jour du format de la base (dossier `backups`, 5 gardées).',
            'Un **contenu illisible** est mis de côté tel quel, jamais effacé : la page l’indique et propose de repartir d’une page vide.',
          ],
        },
      ],
    },
    shortcuts: {
      title: 'Raccourcis clavier',
      summary: 'Tous les raccourcis, avec les touches de votre système.',
      keywords: 'raccourci clavier touche ctrl cmd commande',
      blocks: [
        {
          type: 'p',
          text: 'Sur macOS, ⌘ remplace Ctrl et ⌥ remplace Alt. La même liste se trouve dans Réglages › Raccourcis clavier, avec un filtre.',
        },
        { type: 'shortcuts' },
      ],
    },
    releases: {
      title: 'Notes de version',
      summary: 'Les nouveautés et corrections de chaque version.',
      keywords: 'version nouveautés changelog mise à jour corrections',
      blocks: [{ type: 'releases' }],
    },
  },
  releases: {
    installed: 'Installée',
    isNew: 'Nouveau',
    note: '',
    untranslated: '',
    empty:
      'Aucune note de version pour l’instant : elles apparaîtront avec la première version publiée.',
    sections: {
      '✨': 'Nouveautés',
      '🐛': 'Corrections',
      '⚡': 'Performances',
      '♻️': 'Refonte du code',
      '📚': 'Documentation',
    },
  },
  whatsNew: {
    title: 'Nouveautés d’Inkoi {version}',
    hint: 'Retrouvez ces notes à tout moment dans l’aide ({key:help}).',
    close: 'Fermer',
    closeForever: 'Fermer et ne plus montrer',
    closeTitle: 'Ces notes reviendront à la prochaine mise à jour',
    closeForeverTitle: 'Ne plus montrer les nouveautés après une mise à jour',
  },
};
