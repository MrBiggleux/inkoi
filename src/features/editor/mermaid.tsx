import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { Code2, Eye, Shapes, Workflow } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePageDark } from '@/features/appearance/mood';
import { t as translate, useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import { toast } from '@/store/toasts';

/** Diagramme d'exemple, libellés dans la langue courante (lus à l'appel). */
export const mermaidSample = () => {
  const s = (key: 'idea' | 'kept' | 'yes' | 'no' | 'project' | 'archive') =>
    translate(`editor.mermaid.sample.${key}`);
  return `flowchart LR
  idee[${s('idea')}] --> choix{${s('kept')}}
  choix -->|${s('yes')}| projet[${s('project')}]
  choix -->|${s('no')}| archive[${s('archive')}]`;
};

let counter = 0;
let queue: Promise<unknown> = Promise.resolve();

/**
 * Diagramme Mermaid en SVG. La bibliothèque (lourde) est chargée à la première utilisation ;
 * les rendus passent l'un après l'autre (Mermaid n'aime pas les rendus simultanés).
 */
export function renderMermaid(code: string, dark: boolean): Promise<string> {
  const run = async () => {
    const { default: mermaid } = await import('mermaid');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'default',
      fontFamily: 'Inter, system-ui, sans-serif',
    });
    const id = `mermaid-${++counter}`;
    try {
      const { svg } = await mermaid.render(id, code);
      return svg;
    } finally {
      // En cas d'erreur, Mermaid laisse son SVG de diagnostic dans la page.
      document.getElementById(`d${id}`)?.remove();
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

function MermaidView({ node, updateAttributes, selected, editor, getPos }: ReactNodeViewProps) {
  const code = String(node.attrs.code ?? '');
  // Thème sombre, ou page au style toujours sombre sous un thème clair (ADR 0019 §4).
  const dark = usePageDark();
  const [editing, setEditing] = useState(!code);
  const t = useT();
  const [draft, setDraft] = useState(() => code || mermaidSample());
  const [svg, setSvg] = useState('');
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const source = editing ? draft : code;

  // Aperçu en direct, un instant après la dernière frappe.
  useEffect(() => {
    if (!source.trim()) return;
    let cancelled = false;
    const timer = setTimeout(
      () => {
        renderMermaid(source, dark).then(
          (out) => {
            if (cancelled) return;
            setSvg(out);
            setError(null);
          },
          (e: unknown) =>
            !cancelled &&
            setError(e instanceof Error ? e.message.split('\n').slice(0, 3).join('\n') : String(e)),
        );
      },
      editing ? 300 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [source, dark, editing]);

  useEffect(() => {
    if (editing) area.current?.focus();
  }, [editing]);

  const save = () => {
    updateAttributes({ code: draft });
    setEditing(false);
  };

  /** Organigramme Mermaid → bloc diagramme modifiable, à la place de ce bloc (Ctrl+Z l'annule). */
  const convert = async () => {
    const { mermaidToDiagram } = await import('@/features/diagram/mermaidImport');
    const diagram = mermaidToDiagram(editing ? draft : code);
    const at = getPos();
    if (!diagram || typeof at !== 'number') {
      toast(t('editor.mermaid.convertUnsupported'), 'info');
      return;
    }
    editor
      .chain()
      .focus()
      .insertContentAt(
        { from: at, to: at + node.nodeSize },
        { type: 'diagram', attrs: { diagram } },
      )
      .run();
  };

  return (
    <NodeViewWrapper
      className={`mermaid-block${selected ? ' is-selected' : ''}${editing ? ' editing' : ''}`}
      contentEditable={false}
    >
      <div className="mermaid-bar">
        <span>
          <Workflow size={14} /> {t('editor.mermaid.diagram')}
        </span>
        {editor.isEditable && (
          <button
            type="button"
            className="btn small ghost"
            title={t('editor.mermaid.convertHint')}
            onClick={() => void convert()}
          >
            <Shapes size={13} /> {t('editor.mermaid.convert')}
          </button>
        )}
        {editor.isEditable &&
          (editing ? (
            <button type="button" className="btn small" onClick={save}>
              <Eye size={13} /> {t('editor.actions.done')}
            </button>
          ) : (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => {
                setDraft(code);
                setEditing(true);
              }}
            >
              <Code2 size={13} /> {t('editor.actions.edit')}
            </button>
          ))}
      </div>
      <div className="mermaid-body">
        {editing && (
          <textarea
            ref={area}
            className="mermaid-code"
            value={draft}
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                e.preventDefault();
                save();
              }
              if (e.key === 'Tab') {
                e.preventDefault();
                const el = e.currentTarget;
                const at = el.selectionStart;
                setDraft(`${draft.slice(0, at)}  ${draft.slice(el.selectionEnd)}`);
                requestAnimationFrame(() => el.setSelectionRange(at + 2, at + 2));
              }
            }}
          />
        )}
        <div
          className="mermaid-preview"
          onDoubleClick={() => editor.isEditable && !editing && (setDraft(code), setEditing(true))}
        >
          {error ? (
            <pre className="mermaid-error">{error}</pre>
          ) : svg ? (
            <div dangerouslySetInnerHTML={{ __html: svg }} />
          ) : (
            <div className="loading-bar" />
          )}
        </div>
      </div>
      {editing && (
        <p className="mermaid-hint">
          {t('editor.mermaid.hint', { keys: shortcutText('submit', t) })}
        </p>
      )}
    </NodeViewWrapper>
  );
}

/** Diagramme Mermaid (organigramme, séquence, Gantt…) avec aperçu en direct. */
export const MermaidBlock = Node.create({
  name: 'mermaid',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return { code: { default: '', parseHTML: (el) => el.textContent ?? '' } };
  },

  parseHTML() {
    return [{ tag: 'pre[data-type="mermaid"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['pre', mergeAttributes(HTMLAttributes, { 'data-type': 'mermaid' }), node.attrs.code];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MermaidView);
  },
});
