import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from '@tiptap/react';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { LANGUAGES, lowlight, resolveLanguage } from '@/lib/highlight';

/** Bloc de code coloré : langage au choix (ou détecté), copie en un clic. */
function CodeBlockView({ node, updateAttributes, editor }: ReactNodeViewProps) {
  const [copied, setCopied] = useState(false);
  const language = resolveLanguage(node.attrs.language);

  const copy = async () => {
    await navigator.clipboard.writeText(node.textContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <NodeViewWrapper className="code-block" data-language={language ?? undefined}>
      <div className="code-block-bar" contentEditable={false}>
        {/* eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69) */}
        <select
          className="code-language"
          value={language ?? ''}
          disabled={!editor.isEditable}
          aria-label="Langage"
          onChange={(e) => updateAttributes({ language: e.target.value || null })}
        >
          <option value="">Détection automatique</option>
          {LANGUAGES.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <button type="button" className="code-copy" onClick={copy} title="Copier le code">
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copié' : 'Copier'}
        </button>
      </div>
      <pre>
        <NodeViewContent<'code'> as="code" className="hljs" spellCheck={false} />
      </pre>
    </NodeViewWrapper>
  );
}

export const CodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
}).configure({ lowlight, defaultLanguage: null, enableTabIndentation: true });
