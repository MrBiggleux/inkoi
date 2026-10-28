# 0009. Priorité des plateformes

- Statut : **accepté** (28 octobre 2026)
- Décision soumise : n° 5 (desktop seul d'abord, ou iPad dès la phase des carnets)

## Contexte

Tauri 2 cible Windows, macOS, Linux, Android et iOS. La release actuelle produit un APK Android
non signé, mais aucun build iOS (issue n° 16). La règle de la suite exclut les installateurs
macOS Intel.

Les carnets façon GoodNotes (phase 4) n'ont tout leur sens qu'avec un stylet : tablette Windows
(Surface) ou iPad avec Apple Pencil. Un build iOS demande macOS, Xcode et un compte développeur
Apple. Sur Actions, macOS compte ×10.

## Options

|        | Bureau seul jusqu'à la 1.0                                | **Bureau d'abord, iPad dès la phase 4**                                                                            | Mobile en même temps que le bureau partout         |
| ------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Stylet | Tablettes Windows seulement                               | Tablettes Windows et iPad                                                                                          | Idem, plus téléphones                              |
| Coût   | Minimal                                                   | Un prototype iPad (latence du trait, Pencil, palm rejection en WKWebView) au début de la phase 4, puis la finition | Chaque écran à concevoir en tactile dès la phase 1 |
| Risque | Découvrir trop tard que WKWebView ne tient pas la latence | Maîtrisé : prototype mesuré avant d'investir                                                                       | Dispersion                                         |

## Choix proposé : bureau d'abord, iPad dès la phase 4

- **Phases 1 à 3 : bureau seul** (Windows, macOS Apple Silicon, Linux). Les écrans restent
  utilisables au doigt (zones ≥ 44 px, pas d'action réservée au survol), sans viser le mobile.
- **Début de la phase 4 : prototype iPad** (Tauri iOS) avec mesure de la latence du trait
  (ADR 0007), de la pression et de l'inclinaison du Pencil, du rejet de la paume et du double
  toucher. Le build se fait **en local** sur Mac, sans CI macOS sauf l'étiquette `ci:macos`.
- **Ensuite** : finition iPad pour les carnets, le journal et le bullet journal. Android reste en
  « best effort » (APK de test) jusqu'à la 1.0. Le téléphone n'est pas une cible avant la 1.0.
- **Plan B** si le prototype échoue (latence > 16 ms) : rendu de l'encre en natif (PencilKit) dans
  un plugin Tauri. Cela demande une décision et un ADR à part.

## Conséquences

- Plus de build macOS Intel ni d'APK dans la release automatique (ADR 0011).
- L'issue n° 16 est découpée : iPad en phase 4, Android plus tard.
- La synchronisation bloc par bloc (ADR 0005) devient importante dès la phase 4 : l'iPad et le
  PC écrivent dans les mêmes carnets.
