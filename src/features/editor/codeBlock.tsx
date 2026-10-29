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
import { Select } from '@/bestiaire/Select';

/** Langages du bloc de code, « détection automatique » en tête. */
const LANGUAGE_OPTIONS = [
  { value: '', label: 'Détection automatique' },
  ...LANGUAGES.map(([value, label]) => ({ value, label })),
];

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
        <Select
          className="code-language"
          value={language ?? ''}
          disabled={!editor.isEditable}
          aria-label="Langage"
          options={LANGUAGE_OPTIONS}
          onChange={(v) => updateAttributes({ language: v || null })}
        />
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
