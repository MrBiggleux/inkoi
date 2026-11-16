# Thèmes exportés par la v0.1

`themes-v0.1.json` : exports réels de la v0.1, produits par son propre code
(`src/features/theme/tokens.ts` au commit `3baa15a`, avant les palettes du Bestiaire) :

- `presets` : les 14 préréglages, tels que « Exporter » les écrivait (`JSON.stringify(theme)`) ;
- `custom` : deux thèmes personnels obtenus comme dans la v0.1, en modifiant un préréglage, qui
  devenait `id: 'custom'` et « <nom> (perso) » :
  - « Papier (perso) » : couleurs, polices, taille, arrondis, densité, animations, disposition
    et CSS libre changés ;
  - « Darcula (perso) » : polices changées sur un thème d'éditeur de code.

Ne pas modifier à la main : ces fichiers servent à vérifier que `migrateTheme` lit les vrais
exports sans perte (`migrate.test.ts`).
