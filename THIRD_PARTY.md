# Composants tiers embarqués

Ressources livrées avec Inkoi (dans l'installateur et le build web), avec leur licence. Les
dépendances de code (paquets npm et crates Rust) gardent leurs licences dans leurs paquets ; ce
fichier liste ce qui est **redistribué tel quel** dans l'application.

## Polices

Toutes sont sous **SIL Open Font License 1.1** (OFL-1.1), qui permet de les embarquer et de les
redistribuer avec un logiciel, à condition de ne pas les vendre seules et de garder leur licence.
Elles sont chargées depuis l'application, **sans requête réseau** : `woff2` des paquets
[Fontsource](https://fontsource.org), alphabets latin et latin étendu seulement
(`src/styles/fonts.css`, généré par `scripts/fonts.mjs`). Licence vérifiée dans le fichier
`LICENSE` de chaque paquet (version 5.3.0).

| Police       | Usage dans Inkoi             | Paquet                          | Copyright                           | Source                                         |
| ------------ | ---------------------------- | ------------------------------- | ----------------------------------- | ---------------------------------------------- |
| Inter        | Interface (thème par défaut) | `@fontsource-variable/inter`    | © 2016 The Inter Project Authors    | https://github.com/rsms/inter                  |
| Literata     | Contenu : police « livre »   | `@fontsource-variable/literata` | © 2017 The Literata Project Authors | https://github.com/googlefonts/literata        |
| Fraunces     | Contenu : police « journal » | `@fontsource-variable/fraunces` | © 2020 The Fraunces Project Authors | https://github.com/undercasetype/Fraunces      |
| Caveat       | Contenu : manuscrite         | `@fontsource-variable/caveat`   | © 2014 The Caveat Project Authors   | https://github.com/googlefonts/caveat          |
| Kalam        | Contenu : manuscrite         | `@fontsource/kalam`             | © 2014 Indian Type Foundry          | https://fonts.google.com/specimen/Kalam        |
| Patrick Hand | Contenu : manuscrite         | `@fontsource/patrick-hand`      | © 2010-2012 Patrick Wagesreiter     | https://fonts.google.com/specimen/Patrick+Hand |

Texte de la licence : https://openfontlicense.org (et le fichier `LICENSE` de chaque paquet,
dans `node_modules/`).

## Dictionnaires d'orthographe (#103)

Embarqués dans l'application, utilisés par Hunspell (`hunspell-asm`, MIT) sur l'appareil.

| Dictionnaire     | Paquet                 | Licence                                              | Source                                 |
| ---------------- | ---------------------- | ---------------------------------------------------- | -------------------------------------- |
| Français         | `dictionary-fr`        | MPL-2.0 (Grammalecte, Olivier R.)                    | https://github.com/wooorm/dictionaries |
| Anglais (US, UK) | `dictionary-en`, `-gb` | MIT et BSD (SCOWL)                                   | https://github.com/wooorm/dictionaries |
| Serbe (latin)    | `dictionary-sr-latn`   | GPL-2.0, LGPL-2.1, MPL-1.1 ou CC-BY-SA-3.0, au choix | https://github.com/wooorm/dictionaries |
