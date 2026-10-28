# Vision de Notylus

> Statut : **validé** (28 octobre 2026). L'application sera renommée **Inkoi** en phase 1
> (ADR 0015) ; ce document parle encore de Notylus jusque-là. Documents liés : [ROADMAP.md](ROADMAP.md),
> [DESIGN.md](DESIGN.md), [AUDIT.md](AUDIT.md), [adr/](adr/).

## En une phrase

**Notylus est le carnet où vit un projet, de l'idée au suivi, et l'endroit où l'on a envie
d'écrire tous les jours.** Il est local d'abord, sans compte, sans serveur et sans abonnement.

Notylus était d'abord un clone gratuit et hors ligne de Notion et de Craft. Il garde cet héritage
(documents à blocs, bases de données, carnets au stylet) mais change d'ambition sur deux points :

1. **Piloter un projet sans changer d'outil.** L'idée griffonnée devient une carte mentale, puis
   un document, puis une roadmap, puis des issues GitHub, et l'on suit le tout dans un tableau de
   bord.
2. **Donner envie d'écrire.** Un journal, un bullet journal ou un carnet de voyage doivent avoir
   l'allure d'objets personnels, pas de formulaires.

## Les huit piliers

| #   | Pilier                                     | Ce que cela veut dire concrètement                                                                                                                |
| --- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Écrire**                                 | Les documents à blocs actuels, en mieux : recherche plein texte, relations indexées, fusion bloc par bloc entre appareils.                        |
| 2   | **Penser en schémas**                      | Cartes mentales (clavier d'abord), organigrammes et flux, tableau blanc libre. Un diagramme est une page **et** un bloc insérable.                |
| 3   | **Piloter**                                | Une page « Projet » qui rassemble idées, documents, diagrammes, roadmap (frise / Gantt), jalons et tâches.                                        |
| 4   | **Se connecter à GitHub**                  | Issues et GitHub Projects consultables hors ligne, modifiables, reliés aux éléments de roadmap et aux blocs.                                      |
| 5   | **Écrire à la main**                       | De vrais carnets au stylet, façon GoodNotes : pages multiples, lasso, PDF annotés, iPad et tablettes Windows.                                     |
| 6   | **L'IA partout, avec votre clé**           | Relecture, rédaction, reformulation, génération de diagrammes, de bases et de tableaux de bord. Aucun contenu n'est envoyé sans action explicite. |
| 7   | **Des tableaux de bord**                   | Indicateurs, graphiques, listes filtrées et frises, branchés sur les bases de données puis sur GitHub.                                            |
| 8   | **Toutes les façons de prendre des notes** | Journal intime, bullet journal, réunion, lecture, voyage, recettes, Cornell… Chacune a sa mise en page et ses outils.                             |

Un neuvième pilier les traverse tous : **la personnalisation et le plaisir d'usage** (chantier D).
Bibliothèque de carnets avec couvertures, dossiers personnalisables, accueil personnel,
autocollants et washi tapes, polices manuscrites. Tout passe par les jetons de thème du Bestiaire
et respecte les réglages d'accessibilité.

## Pour qui

| Profil                                                                   | Ce qu'il attend                                                                                                        | Piliers clés  |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------- |
| **Le développeur indépendant ou en petite équipe** (l'auteur en premier) | Passer de l'idée aux issues sans quitter son outil de notes, travailler hors ligne.                                    | 2, 3, 4, 6, 7 |
| **L'étudiant ou l'apprenant**                                            | Annoter des PDF de cours au stylet, faire des fiches Cornell, réviser, retrouver une note manuscrite par la recherche. | 1, 5, 8       |
| **Le journaliste du quotidien** (journal, bullet journal)                | Un carnet beau et intime, verrouillable, qui donne envie d'y revenir chaque jour.                                      | 5, 8, D       |
| **Le « gestionnaire de sa vie »** (budget, voyages, recettes, habitudes) | Des modèles soignés, des bases et des tableaux de bord sans formule compliquée.                                        | 1, 7, 8       |

Ce n'est **pas** un outil d'équipe en temps réel : la collaboration passe par GitHub, ou par le
partage d'un coffre synchronisé entre ses propres appareils.

## Principes (inchangés et renforcés)

- **Local d'abord** : les données vivent sur l'appareil (SQLite). La synchronisation passe par un
  dossier que l'utilisateur synchronise déjà, chiffré de bout en bout. Il n'y a aucun serveur
  Notylus.
- **Sans compte ni abonnement** : l'IA fonctionne avec la clé de l'utilisateur ou un modèle
  local. GitHub fonctionne avec son propre jeton.
- **Les secrets restent dans le trousseau du système**, jamais en base ni dans l'interface.
- **Rapide et léger** : des cibles de performance mesurées (voir ADR 0003) et des vues lourdes
  chargées à la demande.
- **Élégant et vivant** : animations soignées, désactivables, et respect de « réduire les
  animations ».
- **Accessible** : contraste élevé qui suit le système, navigation complète au clavier, taille du
  texte réglable, trois langues (FR, EN, serbe latin).
- **Membre du Bestiaire** : mêmes fondations, conventions et pipeline de publication que les
  autres applications de la suite (Gitsune est la référence).
- **Pas de régression** : chaque fonction du README continue de marcher à chaque PR. Les données
  v0.1 sont migrées sans perte, avec une sauvegarde automatique avant chaque migration.

## Ce que Notylus ne fera pas

- **Pas de service en ligne** : ni compte Notylus, ni serveur de synchronisation, ni
  collaboration en temps réel avec d'autres personnes, ni publication de pages sur le web.
- **Pas de modèle commercial** : ni abonnement, ni fonction « pro », ni télémétrie. Aucune
  requête réseau sans action ou réglage explicite, en dehors de la vérification des mises à jour,
  désactivable.
- **Pas d'IA imposée** : l'IA est désactivée par défaut et aucun contenu ne part sans action de
  l'utilisateur. Le journal verrouillé n'est jamais envoyé.
- **Pas de clone de GitHub ni de Jira** : Notylus affiche, relie et modifie les issues, mais
  n'implémente ni la revue de code ni les PR. Ce rôle revient à Gitsune.
- **Pas de tableur complet façon Excel** : le tableur reste un outil de calcul et de graphiques,
  sans macros ni tableaux croisés dynamiques.
- **Pas d'éditeur de diagrammes techniques complet** (UML exhaustif, BPMN, plans réseau) : on
  vise les cartes mentales, les organigrammes, les flux et le tableau blanc. Mermaid reste
  disponible pour le reste.
- **Pas de version navigateur complète** si l'ADR 0002 est validé : le navigateur sert de démo et
  d'outil de développement, les données réelles vivent dans l'application.

## Comment on saura que c'est réussi

- L'auteur pilote Notylus lui-même dans Notylus : idées, roadmap, issues GitHub et tableau de
  bord.
- L'auteur ouvre son journal ou son bullet journal tous les jours, de préférence au stylet.
- Les cibles de performance (ADR 0003) sont tenues sur la machine de référence et mesurées dans
  la CI locale.
- Aucune perte de données lors des migrations (tests sur une base v0.1 réelle).
- Notylus figure sur le site du Bestiaire et se met à jour tout seul.
