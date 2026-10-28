# 0012. Verrouillage du journal intime

- Statut : **accepté** (28 octobre 2026)
- Décision soumise : n° 8 (phrase secrète propre, biométrie, ou lien avec Kagiryu)

## Contexte

Le journal doit pouvoir être verrouillé :

- contenu chiffré au repos ;
- exclu des aperçus et de la recherche tant qu'il est verrouillé ;
- jamais envoyé à l'IA sans action explicite.

Notylus dispose déjà d'une cryptographie éprouvée dans `notylus-sync` (Argon2id,
XChaCha20-Poly1305, `zeroize`) et du trousseau du système (`keyring`).

Kagiryu, le gestionnaire de mots de passe de la suite, est **en phase de conception** :

- `kagiryu-crypto` existe (dérivation de clés, chiffrement symétrique, secrets, vecteurs de test) ;
- `kagiryu-platform` est vide (le trait `BiometricKeystore` n'est que décrit dans
  `docs/architecture.md`).

## Options

|                             | Phrase secrète propre                                           | Biométrie du système                                                                                           | Lien avec Kagiryu                                                             |
| --------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Disponibilité               | Immédiate (crypto de `notylus-sync`)                            | Windows Hello, Touch ID, Face ID : du code par plateforme (`windows`, `objc2`, ou un plugin Tauri biométrique) | Dépend d'un produit non livré, et d'une communication entre deux applications |
| Récupération en cas d'oubli | Aucune (choix assumé et expliqué), ou clé de secours imprimable | Toujours adossée à une phrase secrète ou à une clé de secours                                                  | Via Kagiryu                                                                   |
| Complexité                  | Faible                                                          | Moyenne                                                                                                        | Élevée (IPC entre applications, modèle de menace commun)                      |

## Choix proposé : phrase secrète propre d'abord, biométrie ensuite, Kagiryu en option plus tard

- **Clé du journal** : 32 octets aléatoires (la clé de données), **enveloppée** par une clé dérivée
  de la phrase secrète (Argon2id, paramètres de `notylus-sync`). Changer de phrase ne rechiffre
  que l'enveloppe. Une **clé de secours** (24 mots) est proposée à la création.
- **Chiffrement au repos** : le contenu des pages du journal est chiffré colonne par colonne
  (XChaCha20-Poly1305, AAD = id de page + version de schéma). En clair restent l'id, la date, le
  type et `locked = true`. Pas de titre, pas d'aperçu, pas d'humeur.
- **Verrouillé** : aucune entrée dans l'index FTS, aucune miniature, aucun rétrolien, aucune tâche
  extraite. Les commandes refusent la lecture (`ErrorCode::JournalLocked`).
- **Déverrouillé** : la clé ne vit que dans le processus Rust (`Zeroizing`). Verrouillage
  automatique après N minutes d'inactivité, à la mise en veille et à la fermeture. Côté
  interface, l'arbre déverrouillé est remonté avec une nouvelle `key` (même patron que Kagiryu),
  pour ne rien laisser dans l'état React.
- **IA** : toute action IA sur le journal demande une confirmation explicite qui montre le texte
  envoyé. Aucune action automatique.
- **Synchronisation** : le coffre transporte les pages du journal déjà chiffrées par la clé du
  journal, sous le chiffrement du coffre. L'autre appareil doit connaître la phrase du journal.
- **Biométrie** (deuxième temps) : l'enveloppe de la clé du journal est gardée dans le trousseau
  protégé par la biométrie (Windows Hello, Touch ID), via un trait
  `BiometricKeystore { store, unlock }` aligné sur la conception de Kagiryu.
  `kagiryu-platform` est repris quand il existera.
- **Kagiryu** : le jour où Kagiryu exposera un moyen de partager un secret entre applications, la
  phrase du journal pourra y être rangée. Ce sera un ADR séparé, pas un prérequis.

## Conséquences

- Le modèle de menace du journal est documenté dans `docs/SECURITY.md` :
  - ce qui protège : appareil perdu ou éteint, coffre de synchronisation lu par un tiers ;
  - ce qui ne protège pas : un logiciel malveillant actif pendant que le journal est
    déverrouillé.
- La phrase oubliée sans clé de secours signifie un journal perdu. L'interface le dit clairement à
  la création.
