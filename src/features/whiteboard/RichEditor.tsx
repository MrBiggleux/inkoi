import { EditorView } from '@tiptap/pm/view';
import type { Command } from '@tiptap/pm/state';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { isMac } from '@/lib/platform';
import { matchesShortcut, type ShortcutName } from '@/lib/shortcuts';
import { useObjectDraft } from './objectDraft';
import { mergeText } from './objects';
import {
  docText,
  redo,
  replaceDoc,
  richDoc,
  richState,
  setLink,
  textState,
  toggleCheckAt,
  toggleList,
  toggleMark,
  undo,
} from './richEditing';
import { mergeRich, plainRich, sameRich, type RichLink, type RichText } from './richText';
import { inTextTools, NO_STATE, useTextTools, type TextHandle } from './textSession';

/** Le texte d'un objet et sa mise en forme (`null` : aucune). */
export interface RichValue {
  text: string;
  rich: RichText | null;
}

interface Props extends RichValue {
  /** L'objet entier est en gras. */
  bold: boolean;
  label: string;
  onText: (value: RichValue) => unknown;
  /** Fin de l'écriture, au clavier (`byKey`) ou en quittant le texte (`useObjectDraft`). */
  onDone: (value: RichValue, byKey: boolean) => void;
  /** Ouvre un lien (⌘/Ctrl + clic). */
  onOpenLink: (link: RichLink) => void;
}

const linesOf = ({ text, rich }: RichValue) => rich ?? plainRich(text);
const same = (a: RichValue, b: RichValue) => a.text === b.text && sameRich(a.rich, b.rich);

const MARKS = ['bold', 'italic', 'strike'] as const;
const LISTS: readonly [ShortcutName, 'bullet' | 'number' | 'check'][] = [
  ['bulletList', 'bullet'],
  ['orderedList', 'number'],
  ['taskList', 'check'],
];

/**
 * Texte d'un post-it, d'une forme ou d'un texte en cours d'écriture, sur place (issue 703) : gras,
 * italique, barré, liens et listes, par les raccourcis des documents ou par la barre de la
 * sélection (`TextTools`). Ce qu'il écrit : le texte en clair, que le cœur fusionne lettre par
 * lettre, et sa mise en forme à côté (`rich`).
 *
 * Astuce React : ProseMirror tient lui-même son DOM. React ne monte qu'un `div` vide, une fois ;
 * la vue vit dans une référence, créée et détruite par un effet, et lit les dernières props par
 * une autre référence. Le rendu de React ne passe donc jamais sur le texte tapé.
 */
export function RichEditor({ text, rich, bold, label, onText, onDone, onOpenLink }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const { draft, type, finish } = useObjectDraft<RichValue>({
    value: { text, rich },
    same,
    merge: (known, typed, remote) => {
      const merged = mergeText(known.text, typed.text, remote.text).text;
      const lines = mergeRich(linesOf(known), linesOf(typed), linesOf(remote), merged);
      const editor = view.current;
      const tr = editor && replaceDoc(editor.state, richDoc(lines));
      if (tr) editor.dispatch(tr.setMeta('remote', true));
      return docText(richDoc(lines));
    },
    onWrite: onText,
    onDone,
  });

  const latest = useRef({ bold, type, finish, onOpenLink });
  useLayoutEffect(() => {
    latest.current = { bold, type, finish, onOpenLink };
  });

  useLayoutEffect(() => {
    const { setState, getState } = useTextTools;
    const editor = new EditorView(host.current, {
      state: richState(linesOf(draft.current)),
      attributes: {
        class: 'wb-editor wb-rich',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        spellcheck: 'true',
      },
      dispatchTransaction(tr) {
        const next = editor.state.apply(tr);
        editor.updateState(next);
        if (tr.docChanged && !tr.getMeta('remote')) latest.current.type(docText(next.doc));
        report();
      },
      // Le tableau ne défile pas : ProseMirror décalerait son canevas, qui ne revient pas.
      handleScrollToSelection: () => true,
      handleKeyDown(_view, event) {
        const mod = isMac ? event.metaKey : event.ctrlKey;
        if (event.isComposing) return false;
        // Échap ne ferme que le texte : la vue ne lit pas ce qui part d'un champ (`inField`).
        if (event.key === 'Escape' || (event.key === 'Enter' && mod && !event.shiftKey)) {
          latest.current.finish(true);
          return true;
        }
        if (matchesShortcut(event, 'whiteboardBar')) {
          document.querySelector<HTMLElement>('.wb-bar button:not(:disabled)')?.focus();
          return true;
        }
        const command = commandOf(event, latest.current.bold);
        if (!command) return false;
        command(editor.state, editor.dispatch);
        // Pas plus loin : l'application a d'autres usages pour certaines de ces touches.
        event.stopPropagation();
        return true;
      },
      handleClickOn(_view, _pos, _node, _at, event) {
        const anchor = (event.target as HTMLElement).closest<HTMLElement>('.wb-link');
        if (!anchor || !(isMac ? event.metaKey : event.ctrlKey)) return false;
        const url = anchor.getAttribute('href');
        latest.current.onOpenLink(url ? { url } : { page: anchor.dataset.page! });
        return true;
      },
      handleDOMEvents: {
        mousedown(_view, event) {
          // La case est dessinée par le CSS, dans le retrait de sa ligne. `offsetX` se lit dans le
          // repère de la ligne : ni le zoom ni la rotation de l'objet n'y changent rien.
          const line = event.target as HTMLElement;
          if (event.button || line.dataset.list !== 'check') return false;
          if (event.offsetX >= parseFloat(getComputedStyle(line).paddingInlineStart)) return false;
          event.preventDefault();
          toggleCheckAt(editor.posAtDOM(line, 0) - 1)(editor.state, editor.dispatch);
          return true;
        },
        blur(_view, event) {
          if (inTextTools(event.relatedTarget))
            editor.dispatch(editor.state.tr.setMeta('held', true));
          else latest.current.finish();
          return false;
        },
        focus() {
          editor.dispatch(editor.state.tr.setMeta('held', false));
          return false;
        },
      },
    });
    view.current = editor;

    const run = (command: Command) => {
      command(editor.state, editor.dispatch);
      editor.focus();
    };
    const handle: TextHandle = {
      mark: (mark) => run(toggleMark(mark, latest.current.bold)),
      list: (list) => run(toggleList(list)),
      link: (link, title) => run(setLink(link, title)),
      focus: () => editor.focus(),
    };
    function report() {
      const next = textState(editor.state, latest.current.bold);
      if (JSON.stringify(next) !== JSON.stringify(getState().state)) setState({ state: next });
    }
    setState({ handle });
    report();
    // Le focus passé de la barre à autre chose (un panneau, une page) finit aussi l'écriture.
    const onFocus = ({ target }: FocusEvent) => {
      if (!editor.dom.contains(target as Node) && !inTextTools(target)) latest.current.finish();
    };
    document.addEventListener('focusin', onFocus);
    // Sans faire défiler : le texte est déjà à l'écran, et le tableau ne défile pas.
    editor.dom.focus({ preventScroll: true });
    editor.focus();
    return () => {
      document.removeEventListener('focusin', onFocus);
      if (getState().handle === handle) setState({ handle: null, state: NO_STATE });
      view.current = null;
      editor.destroy();
    };
    // Astuce React : l'effet ne dépend que du montage. Le reste passe par `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gras de l'objet réglé pendant l'écriture : l'état de la barre suit.
  useEffect(() => {
    const editor = view.current;
    if (editor) useTextTools.setState({ state: textState(editor.state, bold) });
  }, [bold]);

  return <div ref={host} className="wb-rich-host" onPointerDown={(e) => e.stopPropagation()} />;
}

function commandOf(event: KeyboardEvent, bold: boolean): Command | null {
  const mark = MARKS.find((name) => matchesShortcut(event, name));
  if (mark) return toggleMark(mark, bold);
  const list = LISTS.find(([name]) => matchesShortcut(event, name));
  if (list) return toggleList(list[1]);
  if (matchesShortcut(event, 'boardCheck')) return toggleCheckAt();
  if (matchesShortcut(event, 'undo')) return undo;
  if (matchesShortcut(event, 'redo')) return redo;
  return null;
}
