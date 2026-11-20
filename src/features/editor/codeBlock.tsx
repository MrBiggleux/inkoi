import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from '@tiptap/react';
import { Captions, Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { LANGUAGES, lowlight, resolveLanguage } from '@/lib/highlight';
import { Select } from '@/bestiaire/Select';
import { useT } from '@/i18n';

/** Langages du bloc de code ; « détection automatique » est ajoutée en tête, dans la langue courante. */
const LANGUAGE_OPTIONS = LANGUAGES.map(([value, label]) => ({ value, label }));

/** Les champs du bloc (titre, légende) gardent leurs touches : l'éditeur ne les voit pas. */
const keepKeys = (e: KeyboardEvent<HTMLInputElement>) => {
  e.stopPropagation();
  if (e.key === 'Enter' || e.key === 'Escape') {
    e.preventDefault();
    e.currentTarget.blur();
  }
};

/**
 * Bloc de code coloré : titre (nom de fichier) et légende facultatifs (#291), langage au choix
 * (ou détecté), copie en un clic.
 */
function CodeBlockView({ node, updateAttributes, editor }: ReactNodeViewProps) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const language = resolveLanguage(node.attrs.language);
  const title = typeof node.attrs.title === 'string' ? node.attrs.title : '';
  const caption = typeof node.attrs.caption === 'string' ? node.attrs.caption : null;
  const editable = editor.isEditable;
  // Légende ajoutée depuis la barre : son champ prend le focus.
  const captionRef = useRef<HTMLInputElement>(null);
  const [focusCaption, setFocusCaption] = useState(false);
  useEffect(() => {
    if (focusCaption) captionRef.current?.focus();
  }, [focusCaption]);

  const copy = async () => {
    await navigator.clipboard.writeText(node.textContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <NodeViewWrapper
      className={`code-block${title ? ' has-title' : ''}`}
      data-language={language ?? undefined}
    >
      <div className="code-title" contentEditable={false}>
        <input
          value={title}
          readOnly={!editable}
          placeholder={editable ? t('editor.code.titlePlaceholder') : undefined}
          aria-label={t('editor.code.title')}
          spellCheck={false}
          onChange={(e) => updateAttributes({ title: e.target.value || null })}
          onKeyDown={keepKeys}
        />
      </div>
      <div className="code-block-bar" contentEditable={false}>
        <Select
          className="code-language"
          value={language ?? ''}
          disabled={!editor.isEditable}
          aria-label={t('editor.code.language')}
          options={[{ value: '', label: t('editor.code.autoDetect') }, ...LANGUAGE_OPTIONS]}
          onChange={(v) => updateAttributes({ language: v || null })}
        />
        {editable && caption === null && (
          <button
            type="button"
            className="code-copy"
            title={t('editor.code.addCaption')}
            onClick={() => {
              updateAttributes({ caption: '' });
              setFocusCaption(true);
            }}
          >
            <Captions size={13} /> {t('editor.code.caption')}
          </button>
        )}
        <button
          type="button"
          className="code-copy"
          onClick={copy}
          title={t('editor.code.copyCode')}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? t('editor.code.copied') : t('editor.code.copy')}
        </button>
      </div>
      <pre>
        <NodeViewContent<'code'> as="code" className="hljs" spellCheck={false} />
      </pre>
      {caption !== null && (
        <div className="code-caption" contentEditable={false}>
          <input
            ref={captionRef}
            value={caption}
            readOnly={!editable}
            placeholder={t('editor.code.captionPlaceholder')}
            aria-label={t('editor.code.caption')}
            onChange={(e) => updateAttributes({ caption: e.target.value })}
            onKeyDown={keepKeys}
            onBlur={(e) => {
              setFocusCaption(false);
              // Une légende laissée vide disparaît.
              if (!e.target.value.trim()) updateAttributes({ caption: null });
            }}
          />
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const CodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      title: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-title'),
        renderHTML: (attrs) => (attrs.title ? { 'data-title': attrs.title } : {}),
      },
      caption: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-caption'),
        renderHTML: (attrs) => (attrs.caption ? { 'data-caption': attrs.caption } : {}),
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
}).configure({ lowlight, defaultLanguage: null, enableTabIndentation: true });
