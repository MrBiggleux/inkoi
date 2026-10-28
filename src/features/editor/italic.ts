import { markInputRule, markPasteRule } from '@tiptap/core';
import {
  Italic as BaseItalic,
  underscoreInputRegex,
  underscorePasteRegex,
} from '@tiptap/extension-italic';

// Comme en Markdown, pas d'espace juste à l'intérieur des étoiles : « *mot* » passe en italique,
// mais « 2 * 3 * 4 » reste un calcul au lieu d'avaler ses signes de multiplication.
const starInputRegex = /(?:^|\s)(\*(?!\s)([^*]*[^*\s])\*)$/;
const starPasteRegex = /(?:^|\s)(\*(?!\s)([^*]*[^*\s])\*)/g;

export const Italic = BaseItalic.extend({
  addInputRules() {
    return [
      markInputRule({ find: starInputRegex, type: this.type }),
      markInputRule({ find: underscoreInputRegex, type: this.type }),
    ];
  },
  addPasteRules() {
    return [
      markPasteRule({ find: starPasteRegex, type: this.type }),
      markPasteRule({ find: underscorePasteRegex, type: this.type }),
    ];
  },
});
