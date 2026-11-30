# Métadonnées des images : fichiers d'essai partagés

Suite de cas du nettoyage des métadonnées (ADR 0020 § 2, décisions prises après le lot M1.3). Deux
implémentations la lisent et doivent rendre **les mêmes octets** :

- l'interface, `src/lib/imageMetadata.ts` (images ajoutées à la main), test `src/lib/imageMetadata.test.ts` ;
- le cœur, `crates/inkoi-core/src/import/metadata.rs` (images importées, lot M1.4).

`cases.json` liste les fichiers, dit lesquels se nettoient (`clean`), l'orientation et le profil de couleur
qui doivent rester, et les textes (`absent`) qu'aucune sortie ne doit plus contenir. `attendu/` porte la
sortie de chaque fichier nettoyé.

## D'où viennent les fichiers

Ce sont de vraies images, pas des structures écrites à la main :

- `generate.swift` (macOS, ImageIO) écrit les JPEG, PNG, GIF, BMP et HEIC avec une position GPS
  (48,8584 N, 2,2945 E), un appareil, un auteur, des dates, une légende IPTC, un paquet XMP, une miniature,
  une orientation et un profil de couleur ;
- `variantes.sh` en tire les WebP (`cwebp`, `webpmux` de libwebp) et les cas retouchés à la main : commentaire
  et suite après la fin d'un JPEG (« photo animée »), blocs de texte et bloc privé d'un PNG, commentaire et
  XMP d'un GIF, fichier coupé, SVG.

- `sensibles.sh` ajoute les cas qui tiennent les règles sensibles : JPEG CMJN écrit par `sips` (segment
  « Adobe », sans lequel les couleurs sont lues à l'envers), profil de couleur en deux morceaux, MPF et sa
  seconde image, octets de remplissage devant un marqueur, PNG à palette (tRNS, gAMA, cHRM, sBIT, bKGD, pHYs),
  GIF avec XMP au format réel, texte brut et extension inconnue. Chacun fait échouer la suite si la règle
  correspondante est retirée.

```bash
swift generate.swift . && sh variantes.sh . && sh sensibles.sh .
```

Les fichiers du dépôt font foi : les régénérer peut changer quelques octets (version d'ImageIO ou de libwebp).

## Changer la règle

1. Modifier les deux implémentations ensemble.
2. `IMAGE_METADATA_BLESS=1 npx vitest run src/lib/imageMetadata.test.ts` réécrit `attendu/`.
3. Vérifier dans de vrais décodeurs que l'image n'a pas changé, avant de committer : pixels, orientation et
   profil comparés par ImageIO (`swift verifie.swift .`), affichage comparé dans Chromium et WebKit (script
   `navigateurs.mjs`, gardé dans les notes de la session du lot : il dépend des navigateurs installés).

## Écart connu

`capture-gps.png` et `capture-gps-textes.png` portent à la fois une orientation (eXIf) et un paquet XMP.
WebKit (ImageIO) n'applique pas l'orientation d'un PNG tant qu'il porte un paquet XMP, alors que Chromium
l'applique toujours : les deux moteurs n'affichent déjà pas le fichier d'origine de la même façon. Nettoyé, le
PNG garde son orientation et perd son XMP : Chromium l'affiche comme avant, WebKit le tourne. Un PNG tourné
est rare (une capture d'écran ne l'est pas) ; tous les autres fichiers s'affichent de la même façon avant et
après, dans les deux moteurs.
