# Jeux de test

`notion-export/` : un export Notion « Markdown & CSV » **fictif**, écrit à la main (aucune
donnée réelle). Les tests du module `notion` en font un ZIP, puis un export découpé en deux
ZIP imbriqués, comme Notion le fait pour un gros espace.

`v0.1.db` : base **réelle** écrite par le cœur de la v0.1 (commit `77c91f0`) avec
`generer_v0_1.rs` : les cinq types de page, couvertures, pièce jointe, encre, base de données,
tableur, réglages et état de synchronisation. Données fictives. `tests/migrations.rs` la migre et
compare chaque champ. Ne jamais la régénérer avec une version plus récente : elle représente les
bases des utilisateurs de la v0.1. Commande de génération en tête de `generer_v0_1.rs`.

`avant-r1.3.db` : base **réelle** écrite par le cœur d'avant le lot R1.3 (commit `4ba44a7`, schéma 22)
avec `generer_avant_r1_3.rs` : documents, bases et projet qui citent des pages de toutes les façons
connues, dont deux bases où des lignes citent des pages dans leur contenu. Sa table `links` ne connaît
que des pages. `tests/migrations.rs` la migre et vérifie que chaque lien est gardé et que les lignes
sont nommées (ADR 0021 §5). Ne jamais la régénérer avec une version plus récente, ni l'ouvrir avec
`sqlite3` sans `-readonly` (la base est en mode WAL : des fichiers `-shm` et `-wal` apparaîtraient).

`links_cases.json` : rétroliens d'une page et d'une ligne (ADR 0021 §5), suite partagée entre le cœur
(`links.rs`) et le moteur de démonstration (`src/lib/pageLinks.test.ts`).

`row_search_cases.json` : lignes proposées par « [[ » (ADR 0021 §5), celles dont le titre porte chaque mot tapé,
suite partagée entre le cœur (`search_rows`) et le moteur de démonstration (`src/lib/backend/rowSearch.test.ts`).

`page_image_cases.json` : image déplacée entre le contenu d'une page ordinaire et sa couverture, suite
partagée entre le cœur (`page_image::apply`, qui applique aussi chaque changement de blocs à l'état Yjs) et
le moteur de démonstration (`src/lib/backend/demoRowImage.test.ts`, `applyPageImageMove`).

`content_schema_cases.json` : schéma d'une page après l'écriture d'un contenu (ADR 0020 §7), suite
partagée entre le cœur (`content::schema_after`) et le moteur de démonstration
(`src/lib/backend/demoSchema.ts`).

`whiteboard_rules.json` : règles du tableau blanc que le cœur tient (ADR 0023 §3) : région et bornes de chaque
sorte d'objet, bornes du plan, clés d'empilement. **Écrit par le cœur** (`INKOI_BLESS=1 cargo test -p inkoi-core
--lib -- the_rules_shared_with_the_demo_engine_are_up_to_date`), qui refuse ensuite tout écart ; le moteur de
démonstration doit donner les mêmes réponses (`src/lib/backend/demoWhiteboard.test.ts`).

`search_cases.json` : texte cherché d'une page selon son type, suite partagée entre le cœur (`search.rs`) et le
moteur de démonstration (`src/lib/searchText.test.ts`) ; le cas `whiteboard` y tient que l'encre ne se cherche pas.
