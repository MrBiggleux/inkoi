import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UpdateNotes } from './UpdateNotes';

/** Texte de la release v0.2.0-beta.18, tel que release-please l'a écrit. */
const NOTES = `## [0.2.0-beta.18](https://github.com/MrBiggleux/inkoi/compare/v0.2.0-beta.17...v0.2.0-beta.18) (2026-12-17)


### ✨ Nouveautés

* **whiteboard:** connecteurs et \`formes\` ([#687](https://github.com/MrBiggleux/inkoi/issues/687)) ([51510af](https://github.com/MrBiggleux/inkoi/commit/51510af))
* **tree:** icône et titre alignés ([c2c8764](https://github.com/MrBiggleux/inkoi/commit/c2c8764))
`;

describe('notes d’une release GitHub', () => {
  it('sans le titre de version ni les liens de release-please', () => {
    expect(renderToStaticMarkup(<UpdateNotes source={NOTES} />)).toBe(
      '<h4>✨ Nouveautés</h4><ul><li>whiteboard : connecteurs et <code>formes</code></li>' +
        '<li>tree : icône et titre alignés</li></ul>',
    );
  });

  it('un titre qui n’annonce pas de version et un paragraphe restent', () => {
    expect(renderToStaticMarkup(<UpdateNotes source={'## À savoir\n\nUne **pause**.'} />)).toBe(
      '<h4>À savoir</h4><p>Une <strong>pause</strong>.</p>',
    );
  });
});
