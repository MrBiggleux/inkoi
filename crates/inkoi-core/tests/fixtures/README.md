# Jeux de test

`notion-export/` : un export Notion « Markdown & CSV » **fictif**, écrit à la main (aucune
donnée réelle). Les tests du module `notion` en font un ZIP, puis un export découpé en deux
ZIP imbriqués, comme Notion le fait pour un gros espace.

`v0.1.db` : base **réelle** écrite par le cœur de la v0.1 (commit `77c91f0`) avec
`generer_v0_1.rs` : les cinq types de page, couvertures, pièce jointe, encre, base de données,
tableur, réglages et état de synchronisation. Données fictives. `tests/migrations.rs` la migre et
compare chaque champ. Ne jamais la régénérer avec une version plus récente : elle représente les
bases des utilisateurs de la v0.1. Commande de génération en tête de `generer_v0_1.rs`.

`content_schema_cases.json` : schéma d'une page après l'écriture d'un contenu (ADR 0020 §7), suite
partagée entre le cœur (`content::schema_after`) et le moteur de démonstration
(`src/lib/backend/demoSchema.ts`).
