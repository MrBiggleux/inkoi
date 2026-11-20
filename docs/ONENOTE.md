# Import depuis OneNote (#299)

Inkoi lit vos carnets OneNote par **Microsoft Graph**, en lecture seule (`Notes.Read`). Les
fichiers `.one` / `.onepkg` sont un format binaire fermé : Graph est la voie documentée.

## Inscrire l'application (une fois)

Inkoi est une application de bureau, donc un **client public** : pas de secret, connexion dans le
navigateur du système avec PKCE et retour sur la boucle locale (`http://127.0.0.1:<port libre>`).

1. Portail Microsoft Entra (ou Azure) › **Inscriptions d'applications** › **Nouvelle
   inscription**.
2. **Types de comptes** : « Comptes dans un annuaire organisationnel et comptes Microsoft
   personnels » (point de terminaison `common`, comptes personnels et professionnels).
3. **URI de redirection** : plateforme « Applications mobiles et de bureau », `http://localhost`.
   Microsoft accepte n'importe quel port sur la boucle locale, et Inkoi répond sur `127.0.0.1`.
4. **Autorisations d'API** : Microsoft Graph › Autorisations déléguées › `Notes.Read` et
   `User.Read`. `offline_access` est demandé à la connexion ; aucun secret client n'est
   nécessaire.
5. Copiez l'**ID d'application (client)** dans Réglages › Connecteurs › OneNote.

Un compte professionnel peut exiger le consentement d'un administrateur pour `Notes.Read`.

## Ce qui est importé

| OneNote                                                                 | Inkoi                                                        |
| ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| Carnet                                                                  | Dossier                                                      |
| Groupe de sections, section                                             | Page parente qui liste ses enfants                           |
| Page, sous-page (`level`)                                               | Document, rangé sous sa page parente, dans l'ordre (`order`) |
| Conteneurs placés librement                                             | Remis dans l'ordre de lecture (haut, puis gauche)            |
| Titres, paragraphes, gras, italique, souligné, barré, liens, surlignage | Mêmes blocs et marques                                       |
| Cases « À faire » (`data-tag="to-do"`)                                  | Liste de cases à cocher                                      |
| Autres balises (Important, Question…)                                   | Emoji devant le texte                                        |
| Listes, tableaux                                                        | Listes, tableaux                                             |
| Images                                                                  | Incorporées (2 Mo au plus) ou en pièce jointe                |
| Fichiers joints (`<object>`)                                            | Pièces jointes                                               |
| Vidéos intégrées                                                        | Aperçu de lien vers l'adresse d'origine                      |
| Encre (InkML)                                                           | Bloc dessin                                                  |

- Chaque page reçoit un identifiant stable tiré de celui de OneNote. Un second import ne crée pas
  de doublon : une page déjà importée est laissée telle quelle, et les nouvelles pages retrouvent
  leur carnet.
- Ce qui n'a pas d'équivalent garde son texte et figure au rapport d'import.

## Sécurité et confidentialité

- Le **jeton d'actualisation** est rangé au trousseau du système. L'interface ne reçoit que
  `hasToken`. Microsoft le remplace à chaque renouvellement, et le nouveau est enregistré aussitôt.
- Le jeton d'accès ne part que vers l'hôte de Graph. Une adresse de ressource pointant ailleurs
  n'est jamais téléchargée.
- Au lancement, le compte est relu du trousseau par `OneNoteConnector::restore`. Les réglages
  envoyés par l'interface (`configure`) ne peuvent pas apporter de compte.
- Se déconnecter oublie le compte. Pour retirer aussi l'accès chez Microsoft : compte Microsoft ›
  Confidentialité › Applications et services.

## Code

- Conversion : `crates/inkoi-core/src/onenote/` (`html.rs`, `inkml.rs`), pure et testée sur des
  pages fictives (`tests/fixtures/onenote/`).
- Connecteur : `crates/inkoi-connectors/src/onenote/` (OAuth, client Graph avec débit espacé et
  reprises sur `429` / `Retry-After`, arbre, import). Il est testé sur des réponses Graph
  enregistrées.
- OAuth de bureau commun (PKCE, boucle locale) : `crates/inkoi-connectors/src/oauth.rs`, partagé
  avec Google Agenda.
- Commandes Tauri : `src-tauri/src/onenote.rs`. Interface : `src/lib/onenote.ts`,
  `src/features/connectors/OneNote*.tsx`. Démo : `src/lib/backend/demoOneNote.ts`.
