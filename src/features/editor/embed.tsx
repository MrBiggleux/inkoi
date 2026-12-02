import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { ExternalLink, Frame, Link2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { EMBED_PROVIDERS, toEmbed, type Embed } from '@/lib/embed';
import { PREVIEW_PENDING } from '@/lib/linkLayout';
import { openExternal, toUrl } from '@/lib/links';
import { useT } from '@/i18n';

const MIN_HEIGHT = 120;

/**
 * Cadre d'un service intégré : celui du bloc « Intégration » et du lecteur d'un aperçu de lien.
 * `src` remplace l'adresse du service ; `autoplay` (lecteur lancé d'un clic, qui démarre aussitôt)
 * est la seule permission de lecture automatique accordée, jamais au bloc « Intégration ».
 */
export function EmbedFrame({
  embed,
  src = embed.src,
  autoplay = false,
  style,
  className,
}: {
  embed: Embed;
  src?: string;
  autoplay?: boolean;
  style?: React.CSSProperties;
  className?: string;
}) {
  return (
    <iframe
      className={className}
      src={src}
      title={embed.provider}
      style={style}
      loading="lazy"
      referrerPolicy="strict-origin-when-cross-origin"
      sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms"
      allow={`${autoplay ? 'autoplay; ' : ''}fullscreen; picture-in-picture; encrypted-media; clipboard-write`}
    />
  );
}
const MAX_HEIGHT = 1200;

function EmbedView({
  node,
  updateAttributes,
  deleteNode,
  selected,
  editor,
  getPos,
}: ReactNodeViewProps) {
  const t = useT();
  const url = String(node.attrs.url ?? '');
  const embed = url ? toEmbed(url) : null;
  const height = Number(node.attrs.height) || embed?.height || 400;
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const address = toUrl(value);
    const found = address && toEmbed(address);
    if (!found) {
      setError(t('editor.embed.unrecognized', { providers: EMBED_PROVIDERS.join(', ') }));
      return;
    }
    updateAttributes({ url: address, height: found.height });
  };

  // Hauteur réglable en tirant le bord inférieur.
  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const frame = target.parentElement?.querySelector('iframe');
    const onMove = (e: PointerEvent) => {
      const next = Math.round(
        Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height + e.clientY - startY)),
      );
      if (frame) frame.style.height = `${next}px`;
    };
    const onUp = (e: PointerEvent) => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      updateAttributes({
        height: Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height + e.clientY - startY))),
      });
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
  };

  if (!embed) {
    return (
      <NodeViewWrapper className="embed-block empty" contentEditable={false}>
        <div className="link-empty">
          <Frame size={16} />
          <input
            autoFocus={!url}
            value={value || url}
            placeholder={t('editor.embed.placeholder')}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') submit();
              if (e.key === 'Escape' || (e.key === 'Backspace' && !value)) deleteNode();
            }}
          />
          <button type="button" className="btn small primary" onClick={submit}>
            {t('editor.embed.embed')}
          </button>
        </div>
        {error && <p className="embed-error">{error}</p>}
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      className={`embed-block${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <div className="embed-bar">
        <span>{embed.provider}</span>
        <button
          type="button"
          className="icon-btn small"
          title={t('editor.embed.openInBrowser')}
          onClick={() => void openExternal(url)}
        >
          <ExternalLink size={13} />
        </button>
        {editor.isEditable && (
          <>
            <button
              type="button"
              className="icon-btn small"
              title={t('editor.embed.showAsLink')}
              onClick={() => {
                const pos = getPos();
                if (typeof pos === 'number')
                  editor
                    .chain()
                    .focus()
                    .insertContentAt(
                      { from: pos, to: pos + node.nodeSize },
                      { type: 'linkPreview', attrs: { url, status: PREVIEW_PENDING } },
                    )
                    .run();
              }}
            >
              <Link2 size={13} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              title={t('editor.actions.delete')}
              onClick={deleteNode}
            >
              <Trash2 size={13} />
            </button>
          </>
        )}
      </div>
      <EmbedFrame embed={embed} style={{ height }} />
      {editor.isEditable && (
        <div
          className="embed-resizer"
          title={t('editor.embed.resizeHeight')}
          onPointerDown={startResize}
        />
      )}
    </NodeViewWrapper>
  );
}

/** Contenu d'un service en ligne affiché dans la page (vidéo, maquette Figma, carte…). */
export const EmbedBlock = Node.create({
  name: 'embed',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      url: { default: '' },
      height: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="embed"]',
        getAttrs: (el) => ({ url: el.getAttribute('data-url') ?? '' }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'embed', 'data-url': node.attrs.url }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(EmbedView);
  },
});
