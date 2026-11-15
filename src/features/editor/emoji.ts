import { Extension, InputRule } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import { t } from '@/i18n';
import { floatingMenu, normalize, type MenuChoice } from './floatingMenu';

export interface EmojiEntry {
  emoji: string;
  label: string;
  /** Codes courts (« fusee », « rocket ») sans accents ni casse. */
  shortcodes: string[];
  /** Mots associés (« décollage », « espace »…), normalisés. */
  tags: string[];
}

let loading: Promise<EmojiEntry[]> | null = null;
let loaded: EmojiEntry[] | null = null;

type Compact = { unicode: string; hexcode: string; label: string; tags?: string[] }[];
type Shortcodes = Record<string, string | string[]>;

/** Emojis avec leurs noms français et anglais, chargés à la première utilisation (≈ 300 Ko). */
export function loadEmojis(): Promise<EmojiEntry[]> {
  loading ??= Promise.all([
    import('emojibase-data/fr/compact.json'),
    import('emojibase-data/fr/shortcodes/cldr.json'),
    import('emojibase-data/en/shortcodes/github.json'),
  ]).then(([{ default: data }, { default: fr }, { default: en }]) => {
    const list = buildEmojis(data as Compact, [fr as Shortcodes, en as Shortcodes]);
    loaded = list;
    return list;
  });
  return loading;
}

export function buildEmojis(data: Compact, shortcodeSets: Shortcodes[]): EmojiEntry[] {
  return data
    .filter((e) => e.unicode && e.label)
    .map((e) => ({
      emoji: e.unicode,
      label: e.label,
      shortcodes: [
        ...new Set(shortcodeSets.flatMap((set) => [set[e.hexcode] ?? []].flat()).map(normalize)),
      ],
      tags: (e.tags ?? []).map(normalize),
    }));
}

/**
 * Recherche par nom, code court ou mot associé : le code exact d'abord, puis les débuts de
 * mot, puis le reste.
 */
export function searchEmojis(list: EmojiEntry[], query: string, limit = 40): EmojiEntry[] {
  const q = normalize(query.replace(/:$/, '')).replace(/\s+/g, '_');
  if (!q) return [];
  const score = (e: EmojiEntry) => {
    const label = normalize(e.label).replace(/\s+/g, '_');
    if (e.shortcodes.includes(q) || label === q) return 0;
    if (e.shortcodes.some((s) => s.startsWith(q)) || label.startsWith(q)) return 1;
    if (e.tags.some((t) => t.startsWith(q.replace(/_/g, ' ')))) return 2;
    if (label.includes(q) || e.shortcodes.some((s) => s.includes(q))) return 3;
    return -1;
  };
  return list
    .map((e) => [e, score(e)] as const)
    .filter(([, s]) => s >= 0)
    .sort((a, b) => a[1] - b[1])
    .slice(0, limit)
    .map(([e]) => e);
}

interface EmojiChoice extends MenuChoice {
  emoji: string;
}

const toChoice = (e: EmojiEntry): EmojiChoice => ({
  key: e.emoji,
  emoji: e.emoji,
  icon: e.emoji,
  title: e.label,
  hint: e.shortcodes[0] ? `:${e.shortcodes[0]}:` : undefined,
});

/** Emojis avec « : » : menu de recherche, et « :fusée: » tapé en entier devient 🚀. */
export const EmojiSuggest = Extension.create({
  name: 'emojiSuggest',

  onCreate() {
    // Préchargement discret : le menu s'ouvre ensuite sans attendre.
    const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 1500));
    idle(() => void loadEmojis());
  },

  addInputRules() {
    return [
      new InputRule({
        find: /(?:^|\s):([\p{L}\p{N}_+-]{2,}):$/u,
        handler: ({ state, range, match }) => {
          const found = loaded && searchEmojis(loaded, match[1], 1)[0];
          if (
            !found ||
            !(
              found.shortcodes.includes(normalize(match[1])) ||
              normalize(found.label) === normalize(match[1])
            )
          )
            return null;
          const start = range.from + match[0].indexOf(':');
          state.tr.insertText(found.emoji, start, range.to);
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [
      Suggestion<EmojiChoice, EmojiChoice>({
        editor: this.editor,
        pluginKey: new PluginKey('emojiSuggest'),
        char: ':',
        // « 12:30 », « https: », « Note : » n'ouvrent pas le menu : il faut une lettre juste après.
        allow: ({ state, range }) =>
          /^:[\p{L}\p{N}_+-]/u.test(state.doc.textBetween(range.from, range.to)),
        items: async ({ query }) => searchEmojis(await loadEmojis(), query, 30).map(toChoice),
        command: ({ editor, range, props }) =>
          editor.chain().focus().insertContentAt(range, props.emoji).run(),
        render: floatingMenu<EmojiChoice>(() => t('editor.emoji.empty')),
      }),
    ];
  },
});
