# 0010. Thèmes : palettes du Bestiaire, apparence par objet, migration

- Statut : **accepté** (28 octobre 2026)
- Décision soumise : n° 7 (direction visuelle), pour la partie technique
- Modifié par l'ADR [0019](0019-coque-immersive.md) (29 novembre 2026) : les palettes ne sont plus tenues à
  la famille du Bestiaire, et l'apparence d'une page peut teinter la coque. Les jetons, les tests de
  contraste et la règle du contraste élevé restent ceux d'ici.

## Contexte

**Notylus** a un moteur de thème riche (`src/features/theme/tokens.ts`) :

- 15 couleurs ;
- 3 polices au choix parmi 7 ;
- taille, interlignage et graisse des titres ;
- arrondis, bordures et ombres ;
- densité ;
- animations ;
- disposition ;
- CSS libre.

Ces réglages sont appliqués en variables `--color-*` sur `:root` avec `data-theme`. Les thèmes
s'exportent en JSON. Il n'y a ni contraste élevé, ni test de contraste.

**La suite** (Gitsune, `themes.css`) fonctionne autrement :

- `data-kind` et `data-palette` sur `<html>` ;
- palettes dans un seul fichier CSS ;
- couleurs dérivées par `color-mix` ;
- thèmes à contraste élevé par famille, imposés si le système le demande (`systemContrast`) ;
- `forced-colors` ;
- tests WCAG sur le CSS.

## Choix proposé : trois couches

1. **Palette du Bestiaire** (`src/styles/themes.css`). Elle définit `data-kind` et
   `data-palette` et nomme les jetons comme la suite (`--bg`, `--surface`, `--text`, `--accent`…).
   - Les palettes fournies : Papeterie (clair, sombre) et Lanterne (sombre, clair), plus
     quelques variantes dans le même esprit grand public (DESIGN §2). Les six thèmes actuels
     (Nuit, Jour, Papier, Graphite, Fjord, Encre de nuit) servent de cibles de migration. On ne
     garde que ceux qui tiennent la direction visuelle.
   - **Pas de thèmes d'éditeurs de code** (Darcula, One Dark, Nord, Solarized, GitHub, IntelliJ)
     dans la galerie de l'application. Ils font « outil de développement », alors que Notylus
     vise une application grand public, élégante et puissante (décision de l'auteur, 28 octobre
     2026). Leurs palettes syntaxiques restent proposées **seulement pour colorer les blocs de
     code** : réglage « Coloration du code », automatique par défaut et suivant le thème. Les
     thèmes personnels qui les utilisent sont migrés vers la palette la plus proche, en gardant
     leur coloration du code.
   - Deux thèmes à contraste élevé.
   - Tests WCAG repris de `gitsune/src/lib/themes.test.ts`.
2. **Réglages de l'utilisateur**, appliqués par-dessus :
   - police de l'interface et police du contenu ;
   - **taille du texte de l'interface** (échelle en `rem`, ce qui suppose de convertir les 123
     tailles en px) ;
   - densité, arrondis, ombres, largeur de page, animations ;
   - CSS libre.

   Ils sont sauvegardés sous forme de « thème personnel » et restent exportables en JSON.
   L'éditeur de couleurs reste disponible en mode avancé : il produit une palette personnalisée
   dont le contraste est vérifié en direct.

3. **Apparence par objet** (`page_meta.appearance`, ADR 0003) : couverture, papier, police,
   accent, fond et largeur pour un carnet, un dossier ou une page. Elle est appliquée en variables
   CSS **locales** sur le conteneur de l'objet, jamais sur `:root`. **Si le contraste élevé est
   actif, l'apparence par objet est ignorée** pour les couleurs (pas pour la police ni le papier).

## Migration des thèmes personnalisés existants

- `parseTheme` (v0.1) lit l'ancien format.
- Une fonction pure `migrateTheme(v1) -> { palette, userSettings }` fait correspondre les 15
  couleurs aux jetons de la suite. Les couleurs dérivées sont recalculées.
- La correspondance est testée sur les 6 thèmes intégrés et sur un thème personnel exporté de la
  v0.1.
- Un thème importé dont le contraste du texte est inférieur à 4,5:1 est accepté, mais l'éditeur
  le signale.

## Conséquences

- Les 270 couleurs en dur sont migrées vers des jetons. On commence par les surfaces de
  l'interface, puis les papiers (`paper.ts`), les couvertures, le surligneur et le tableur.
- Une règle de revue l'interdit à l'avenir (`CLAUDE.md`), et un test vérifie qu'aucun `#hex`
  n'apparaît dans `src/**/*.css` hors de `themes.css`.
- La direction visuelle validée (DESIGN §2) devient la palette par défaut.
