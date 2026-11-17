import { InputRule, mergeAttributes, Node } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { Sigma } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Popover } from '@/components/Popover';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';

/** Rendu KaTeX ; une formule invalide affiche son erreur plutôt que de casser la page. */
export function renderMath(
  latex: string,
  displayMode: boolean,
): { html: string; error: string | null } {
  try {
    return {
      html: katex.renderToString(latex, {
        displayMode,
        throwOnError: true,
        strict: false,
        output: 'htmlAndMathml',
      }),
      error: null,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message.replace(/^KaTeX parse error: /, '') : String(error);
    return {
      html: katex.renderToString(latex, {
        displayMode,
        throwOnError: false,
        output: 'htmlAndMathml',
      }),
      error: message,
    };
  }
}

/** Saisie LaTeX avec aperçu en direct ; Entrée (Ctrl + Entrée en bloc) valide, Échap annule. */
function MathEditor({
  latex,
  block,
  onDone,
}: {
  latex: string;
  block: boolean;
  onDone: (latex: string | null) => void;
}) {
  const t = useT();
  const [value, setValue] = useState(latex);
  const area = useRef<HTMLTextAreaElement>(null);
  const preview = useMemo(() => renderMath(value || '\\square', block), [value, block]);
  useEffect(() => {
    area.current?.focus();
    area.current?.select();
  }, []);
  return (
    <div className="math-editor" onMouseDown={(e) => e.stopPropagation()}>
      <textarea
        ref={area}
        className="input mono"
        rows={block ? 3 : 1}
        value={value}
        spellCheck={false}
        placeholder={block ? '\\int_0^1 x^2\\,dx = \\frac{1}{3}' : 'E = mc^2'}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onDone(null);
          if (e.key === 'Enter' && (!block || e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onDone(value);
          }
        }}
      />
      <div className="math-preview" dangerouslySetInnerHTML={{ __html: preview.html }} />
      {preview.error && value && <p className="math-error">{preview.error}</p>}
      <div className="row">
        <small className="muted">
          {block
            ? t('editor.math.validateBlock', { keys: shortcutText('submit', t) })
            : t('editor.math.validateInline')}{' '}
          · {t('editor.math.escToCancel')}
        </small>
        <button type="button" className="btn small primary" onClick={() => onDone(value)}>
          {t('editor.math.ok')}
        </button>
      </div>
    </div>
  );
}

function MathView({ node, updateAttributes, deleteNode, selected, editor }: ReactNodeViewProps) {
  const t = useT();
  const block = node.type.name === 'mathBlock';
  const latex = String(node.attrs.latex ?? '');
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const shell = useRef<HTMLElement>(null);
  const rendered = useMemo(() => (latex ? renderMath(latex, block) : null), [latex, block]);

  // Une équation tout juste insérée s'ouvre directement en saisie.
  useEffect(() => {
    if (!latex && editor.isEditable && shell.current) setAnchor(shell.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const done = (value: string | null) => {
    setAnchor(null);
    if (value === null) {
      if (!latex) deleteNode();
      return;
    }
    if (!value.trim()) deleteNode();
    else updateAttributes({ latex: value.trim() });
    editor.commands.focus();
  };

  return (
    <NodeViewWrapper
      as={block ? 'div' : 'span'}
      className={`math-${block ? 'block' : 'inline'}${selected ? ' is-selected' : ''}`}
    >
      <span
        ref={shell}
        className={`math-render${rendered?.error ? ' has-error' : ''}`}
        title={rendered?.error ?? t('editor.math.clickToEdit')}
        onClick={(e) => editor.isEditable && setAnchor(e.currentTarget)}
      >
        {rendered ? (
          <span dangerouslySetInnerHTML={{ __html: rendered.html }} />
        ) : (
          <span className="math-placeholder">
            <Sigma size={14} /> {t('editor.math.equation')}
          </span>
        )}
      </span>
      <Popover
        anchor={anchor}
        onClose={() => done(null)}
        placement="bottom-start"
        className="math-popover"
      >
        <MathEditor latex={latex} block={block} onDone={done} />
      </Popover>
    </NodeViewWrapper>
  );
}

const mathNode = (name: 'mathInline' | 'mathBlock') =>
  Node.create({
    name,
    group: name === 'mathInline' ? 'inline' : 'block',
    inline: name === 'mathInline',
    atom: true,
    selectable: true,
    draggable: name === 'mathBlock',

    addAttributes() {
      return {
        latex: {
          default: '',
          parseHTML: (el) => el.getAttribute('data-latex') ?? el.textContent ?? '',
        },
      };
    },

    parseHTML() {
      return [{ tag: `${name === 'mathInline' ? 'span' : 'div'}[data-type="${name}"]` }];
    },

    renderHTML({ node, HTMLAttributes }) {
      return [
        name === 'mathInline' ? 'span' : 'div',
        mergeAttributes(HTMLAttributes, { 'data-type': name, 'data-latex': node.attrs.latex }),
        node.attrs.latex,
      ];
    },

    renderText({ node }) {
      return name === 'mathInline' ? `$${node.attrs.latex}$` : `$$${node.attrs.latex}$$`;
    },

    addNodeView() {
      return ReactNodeViewRenderer(MathView);
    },
  });

/**
 * Équation en ligne : « $E = mc^2$ » tapé dans le texte (pas d'espace juste après le premier
 * « $ » ni juste avant le second : « 5 $ et 10 $ » reste du texte).
 */
export const MathInline = mathNode('mathInline').extend({
  addInputRules() {
    return [
      new InputRule({
        find: /(?:^|[\s(])\$([^\s$](?:[^$]*[^\s$])?)\$$/,
        handler: ({ state, range, match }) => {
          const start = range.from + match[0].indexOf('$');
          state.tr.replaceWith(start, range.to, this.type.create({ latex: match[1] }));
        },
      }),
    ];
  },
});

/** Équation en bloc, centrée : « $$ » puis espace sur une ligne vide. */
export const MathBlock = mathNode('mathBlock').extend({
  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$\s$/,
        handler: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.textContent !== '$$ ' && $from.parent.textContent !== '$$') return null;
          // Le bloc, puis une ligne vide pour continuer à écrire (le bloc ne reste pas sélectionné).
          const block = this.type.create({ latex: '' });
          const { tr } = state;
          tr.replaceWith($from.before(), $from.after(), [
            block,
            state.schema.nodes.paragraph.create(),
          ]);
          tr.setSelection(TextSelection.create(tr.doc, $from.before() + block.nodeSize + 1));
        },
      }),
    ];
  },
});

export const mathExtensions = [MathInline, MathBlock];
