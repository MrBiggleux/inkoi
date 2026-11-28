# Règles d'interface : cohérence visuelle

> Complète [DESIGN.md](DESIGN.md) (direction visuelle) et l'[ADR 0010](adr/0010-themes-et-apparence.md) (palettes).
> DESIGN dit **à quoi** l'application doit ressembler ; ce document dit **avec quelles valeurs** on l'écrit, pour que
> deux écrans faits à deux moments restent de la même famille. Écrit après l'audit du 27 novembre 2026 (§6).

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

Repères de taille : `0.6875` compteurs et sur-titres · `0.75` texte secondaire · `0.8125` texte de l'interface (celui
de `body`) · `0.875` titre d'une carte ou d'un widget · `1` titre d'une section · `2.25` titre d'un écran. Le contenu
des pages (éditeur, lecteur) a sa propre échelle, en `em` et `var(--font-size-base)`.

Exceptions admises, à commenter sur place : le dessin d'un **objet** (tranche d'un livre, onglet d'une pochette,
washi) et une animation **infinie** (attente, pulsation), qui ne suit pas le réglage de vitesse.

## 2. Les composants existants d'abord

Avant d'écrire une classe, chercher la sienne dans `styles/base.css` et `src/bestiaire/` :

| Besoin                | À utiliser                                                             | Hauteur |
| --------------------- | ---------------------------------------------------------------------- | ------: |
| Bouton avec texte     | `.btn` (`.primary`, `.ghost`, `.danger`) ; `.btn.small` en barre dense | 32 / 28 |
| Bouton d'icône        | `.icon-btn` ; `.icon-btn.small` dans une ligne de liste                | 32 / 24 |
| Champ, liste          | `.input`, `Select` / `Combobox` (`src/bestiaire/Select.tsx`)           |      32 |
| Choix exclusif        | `.segmented`                                                           |      32 |
| Filtre, bascule       | `.chip` (`.on`)                                                        |      26 |
| Étiquette de donnée   | `.tag[data-color]`                                                     |      22 |
| Interrupteur          | `.switch`                                                              |      18 |
| Menu, popover         | `Menu` (`src/bestiaire/Menu.tsx`), `.popover`, `.menu-item`            |       — |
| Fenêtre, confirmation | `Modal`, `askConfirm`                                                  |       — |
| Réglage en ligne      | `.section`, `.setting`, `.field`                                       |       — |
| Section d'un panneau  | `.panel-heading` (titre), `.panel-action` (icône, titre, précision)    |      44 |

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

- **Carte.** `border: var(--border-line)`, `border-radius: var(--radius)`, `background: var(--bg-elev)`. Trois
  niveaux, pas plus : à plat (contenu posé dans la page), `--shadow-sm` (carte que l'on déplace ou que l'on ouvre :
  kanban, widget, galerie), `--shadow` (flottant : popover, fenêtre). Marge intérieure `12px 16px` ; `10px 12px` pour
  une carte compacte dans une liste.
- **Barre d'outils d'une page.** Reprendre celle d'un écran du même genre (`.db-toolbar` pour une vue de données,
  `.doc-bar` pour un éditeur) : vues ou outils à gauche, actions à droite, une ligne. Pas de sixième modèle. Ce qui ne
  tient pas sur une ligne à 1 100 px passe dans un menu « … », il ne passe pas à la ligne.
- **En-tête de section.** Bas de casse, `0.75rem` / `600`, `var(--text-muted)`. **Jamais de capitales**
  (`text-transform: uppercase`) : DESIGN §3 proscrit les en-têtes d'outil de développeur.
- **Aide.** Pas de phrase d'aide ni de liste de raccourcis affichée en permanence dans la page : `title`, infobulle,
  état vide ou aide (F1).
- **Alignement.** Le bord gauche du contenu est le même d'un écran à l'autre : celui de `.page-scroll`. Une vue plein
  écran (accueil, bibliothèque) reprend cette gouttière au lieu de définir la sienne.
- **État vide.** Illustration, une phrase, une action principale (DESIGN §3.5).

## 4. Comportements attendus

Relevés par la chasse aux défauts du 27 novembre 2026 ; à vérifier sur tout nouvel écran.

- **Le focus ne se perd pas.** Après une création, il est dans le champ à remplir (titre d'une page vierge) ; après la
  fermeture d'un menu ou d'une fenêtre, il revient d'où il vient. Il ne retombe jamais sur `<body>`.
- **Échap ferme ce qui est ouvert, où que soit le focus** : un panneau à voile (fiche, tiroir) écoute le document,
  pas seulement ses propres touches ; une liste ou un menu ouvert par-dessus se ferme d'abord.
- **Une carte cliquable s'ouvre où que l'on clique.** Un `<button disabled>` avale le clic sans le transmettre à son
  parent : dans une carte, un contenu en lecture seule laisse passer le pointeur (`pointer-events: none`).
- **Une carte s'ouvre aussi au clavier** (Entrée), même quand elle se déplace (Espace saisit et dépose).
- **Un texte trop long se termine par des points de suspension** (`text-overflow: ellipsis`), jamais par une coupe
  nette.
- **Un choix en ligne se parcourt au clavier** (choix d'une page, d'un bloc) : le focus arrive dans son champ, les
  flèches passent du champ à la liste, Entrée prend le premier choix, Échap revient d'un pas ou retire le bloc vide.
  Une fois le choix fait, le focus revient au texte.
- **Une animation ne retarde pas le contenu.** Pas de sortie animée avant de monter la suite
  (`AnimatePresence mode="wait"` avec `exit` animé) : l'entrée s'anime, la sortie est immédiate.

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

## 7. Papeterie adoucie

Le préréglage par défaut a été adouci le 27 novembre 2026, à la demande de l'auteur. Ce sont des réglages de thème
et de palette, pas des règles d'écran : un écran qui suit les §1 à §3 en hérite sans rien faire.

| Levier               | Avant                                  | Maintenant                                                          | Où                                      |
| -------------------- | -------------------------------------- | ------------------------------------------------------------------- | --------------------------------------- |
| Arrondis             | 6 px (commandes 4 px)                  | 12 px (commandes 7 px)                                              | `PRESETS`, `features/theme/tokens.ts`   |
| Titres et texte      | pile `serif` du système, graisse 650   | Literata embarquée, graisse 600 : même rendu sur les trois systèmes | `PAPETERIE`, même fichier               |
| Bordures et surfaces | `--border`, `--border-strong` soutenus | plus pâles, comme `--bg-elev-2` et `--bg-hover`                     | palette `papeterie-clair`, `themes.css` |
| Ombres               | une couche                             | deux couches, plus larges et plus pâles                             | fin de `themes.css`                     |
| Commandes            | 30 px                                  | 32 px (`--control-h`), tous thèmes                                  | `styles/base.css`                       |
| Sur-titres           | capitales espacées                     | bas de casse, tous thèmes                                           | 19 feuilles                             |

Un thème déjà choisi garde sa copie du préréglage : seuls un nouveau profil, ou le thème « Papeterie » choisi de
nouveau dans Réglages › Apparence, prennent les arrondis et la police.
