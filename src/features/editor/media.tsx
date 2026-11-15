import { mergeAttributes, Node, type Editor } from '@tiptap/core';
import { FileHandler } from '@tiptap/extension-file-handler';
import Image from '@tiptap/extension-image';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import {
  ExternalLink,
  FileAudio,
  FileText,
  FileVideo,
  ImagePlus,
  Link2,
  Paperclip,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import {
  attachmentKind,
  attachmentUrl,
  formatSize,
  openAttachment,
  saveAttachment,
  type AttachmentRef,
} from '@/lib/attachments';
import { pickImageFile, prepareImage } from '@/lib/files';
import { toast } from '@/store/toasts';
import './media.css';
import { describeError, t as translate, useT } from '@/i18n';

/**
 * Un fichier glissé sur une zone d'import est pour elle seule : ProseMirror ne doit pas
 * l'insérer une seconde fois à l'emplacement du dépôt.
 */
const stopDropZoneEvents = ({ event }: { event: Event }) =>
  /^(drag|drop)/.test(event.type) &&
  !!(event.target as HTMLElement | null)?.closest?.('.media-drop');

const IMAGE_URL = /^https:\/\/\S+\.(png|jpe?g|gif|webp|avif|svg)(\?\S*)?$/i;

/** Adresse d'image collée seule : elle devient une image plutôt qu'un aperçu de lien. */
export const isImageUrl = (text: string) => IMAGE_URL.test(text.trim());

/** Ouvre le sélecteur de fichiers du système. */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Zone d'import commune aux images et aux fichiers : bouton, glisser-déposer et, pour les images, lien. */
function DropZone({
  kind,
  onFile,
  onUrl,
}: {
  kind: 'image' | 'file';
  onFile: (file: File) => void;
  onUrl?: (url: string) => void;
}) {
  const t = useT();
  const [dragging, setDragging] = useState(false);
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState('');
  const Icon = kind === 'image' ? ImagePlus : Paperclip;

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) onFile(file);
  };

  return (
    <div
      className={`media-drop${dragging ? ' dragging' : ''}`}
      contentEditable={false}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <Icon size={20} />
      {linking && onUrl ? (
        <form
          className="media-link"
          onSubmit={(e) => {
            e.preventDefault();
            if (isImageUrl(url) || /^https:\/\//.test(url.trim())) onUrl(url.trim());
            else toast(t('editor.media.needImageUrl'), 'error');
          }}
        >
          <input
            className="input"
            autoFocus
            placeholder="https://…/image.png"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <button className="btn small primary" type="submit">
            {t('editor.actions.insert')}
          </button>
        </form>
      ) : (
        <>
          <span className="media-drop-text">
            {kind === 'image' ? t('editor.media.dropImage') : t('editor.media.dropFile')}
          </span>
          <button
            className="btn small primary"
            onClick={async () => {
              const file = kind === 'image' ? await pickImageFile() : await pickFile('*/*');
              if (file) onFile(file);
            }}
          >
            <Upload size={13} />{' '}
            {kind === 'image' ? t('editor.media.import') : t('editor.media.chooseFile')}
          </button>
          {onUrl && (
            <button className="btn small ghost" onClick={() => setLinking(true)}>
              <Link2 size={13} /> {t('editor.media.link')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

// --- Images -------------------------------------------------------------------------------------

function ImageView({ node, updateAttributes, selected }: NodeViewProps) {
  const t = useT();
  const src = node.attrs.src as string | null;
  const width = (node.attrs.width as number | null) ?? 100;
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<number | null>(null);

  const load = async (file: File) => {
    if (!file.type.startsWith('image/')) return toast(t('editor.media.notImage'), 'error');
    setBusy(true);
    try {
      const { src, ratio } = await prepareImage(file);
      updateAttributes({ src, ratio, alt: file.name.replace(/\.[^.]+$/, '') });
    } catch {
      toast(t('editor.media.unreadableImage'), 'error');
    } finally {
      setBusy(false);
    }
  };

  /** Poignée d'angle : la largeur suit la souris, en pourcentage de la colonne de texte. */
  const resize = (event: PointerEvent) => {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const container = frame.current?.parentElement?.getBoundingClientRect();
    const start = frame.current?.getBoundingClientRect();
    if (!container || !start) return;
    let latest = width;
    const move = (e: globalThis.PointerEvent) => {
      latest = Math.round(
        Math.min(
          100,
          Math.max(15, ((start.width + e.clientX - event.clientX) / container.width) * 100),
        ),
      );
      setDraft(latest);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      setDraft(null);
      updateAttributes({ width: latest >= 100 ? null : latest });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
  };

  if (!src) {
    return (
      <NodeViewWrapper className="media-block">
        {busy ? (
          <div className="media-drop loading">{t('editor.media.preparingImage')}</div>
        ) : (
          <DropZone kind="image" onFile={load} onUrl={(url) => updateAttributes({ src: url })} />
        )}
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper className={`media-block image-block${selected ? ' selected' : ''}`}>
      {/* Sans largeur choisie, l'image garde sa taille réelle (sans dépasser la colonne). */}
      <figure
        ref={frame}
        className={(draft ?? node.attrs.width) ? 'sized' : ''}
        style={(draft ?? node.attrs.width) ? { width: `${draft ?? width}%` } : undefined}
        data-drag-handle
      >
        <img src={src} alt={node.attrs.alt ?? ''} draggable={false} />
        <span
          className="image-resizer"
          contentEditable={false}
          title={t('editor.media.resize')}
          onPointerDown={resize}
          onDoubleClick={() => updateAttributes({ width: null })}
        />
        {draft !== null && (
          <span className="image-size">{t('editor.media.widthPercent', { value: draft })}</span>
        )}
        <input
          className={`image-caption${node.attrs.caption ? ' filled' : ''}`}
          contentEditable={false}
          value={node.attrs.caption ?? ''}
          placeholder={t('editor.media.caption')}
          onChange={(e) => updateAttributes({ caption: e.target.value || null })}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </figure>
    </NodeViewWrapper>
  );
}

/** Image avec légende et largeur réglable ; stockée dans le document (réduite à l'import). */
export const ImageBlock = Image.extend({
  draggable: true,

  addAttributes() {
    return {
      ...this.parent?.(),
      caption: { default: null, parseHTML: (el) => el.getAttribute('data-caption') },
      width: { default: null, parseHTML: (el) => Number(el.getAttribute('data-width')) || null },
      // Hauteur / largeur de l'image d'origine : sert à la dimensionner dans les exports Word et PDF.
      ratio: { default: null },
    };
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'img',
      mergeAttributes(HTMLAttributes, {
        'data-caption': node.attrs.caption,
        'data-width': node.attrs.width,
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageView, { stopEvent: stopDropZoneEvents });
  },
}).configure({ inline: false, allowBase64: true });

// --- Pièces jointes -----------------------------------------------------------------------------

const KIND_ICON = { pdf: FileText, audio: FileAudio, video: FileVideo, file: Paperclip };

function AttachmentView({ node, updateAttributes, selected }: NodeViewProps) {
  const t = useT();
  const ref = node.attrs as AttachmentRef & { id: string | null };
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const kind = ref.id ? attachmentKind(ref.mime, ref.name) : 'file';
  const Icon = KIND_ICON[kind];

  useEffect(() => {
    if (!ref.id || kind === 'file') return;
    let cancelled = false;
    attachmentUrl(ref.id)
      .then((u) => !cancelled && setUrl(u))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [ref.id, kind]);

  if (!ref.id) {
    return (
      <NodeViewWrapper className="media-block">
        {busy ? (
          <div className="media-drop loading">{t('editor.media.saving')}</div>
        ) : (
          <DropZone
            kind="file"
            onFile={async (file) => {
              setBusy(true);
              try {
                updateAttributes(await saveAttachment(file));
              } catch (e) {
                toast(t('editor.media.saveFailed', { error: describeError(e) }), 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      className={`media-block attachment kind-${kind}${selected ? ' selected' : ''}`}
      data-drag-handle
    >
      <div className="attachment-head" contentEditable={false}>
        <span className="attachment-icon">
          <Icon size={16} />
        </span>
        <span className="attachment-name" title={ref.name}>
          {ref.name}
        </span>
        <span className="attachment-size">{formatSize(ref.size)}</span>
        <button
          className="btn small ghost"
          onClick={() => void openAttachment(ref).catch((e) => toast(describeError(e), 'error'))}
        >
          <ExternalLink size={13} /> {t('editor.actions.open')}
        </button>
      </div>
      {error && <p className="attachment-error">{t('editor.media.fileMissing')}</p>}
      {url && kind === 'pdf' && <iframe className="attachment-pdf" src={url} title={ref.name} />}
      {url && kind === 'audio' && (
        <audio className="attachment-audio" src={url} controls preload="metadata" />
      )}
      {url && kind === 'video' && (
        <video className="attachment-video" src={url} controls preload="metadata" />
      )}
    </NodeViewWrapper>
  );
}

/** Fichier joint : lecteur intégré pour les PDF, sons et vidéos, carte simple pour le reste. */
export const AttachmentBlock = Node.create({
  name: 'attachment',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      id: { default: null },
      name: { default: '' },
      mime: { default: '' },
      size: { default: 0 },
    };
  },

  parseHTML: () => [
    {
      tag: 'div[data-attachment]',
      getAttrs: (el) => ({ id: el.getAttribute('data-attachment'), name: el.textContent ?? '' }),
    },
  ],

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-attachment': node.attrs.id }),
      node.attrs.name,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView, { stopEvent: stopDropZoneEvents });
  },
});

// --- Collage et glisser-déposer de fichiers -----------------------------------------------------

/** Insère des fichiers : images dans le document, le reste en pièces jointes. */
async function insertFiles(editor: Editor, files: File[], pos?: number) {
  for (const file of files) {
    try {
      const node = file.type.startsWith('image/')
        ? {
            type: 'image',
            attrs: { ...(await prepareImage(file)), alt: file.name.replace(/\.[^.]+$/, '') },
          }
        : { type: 'attachment', attrs: await saveAttachment(file) };
      if (pos === undefined) editor.chain().focus().insertContent(node).run();
      else editor.chain().focus().insertContentAt(pos, node).run();
    } catch (e) {
      toast(
        translate('editor.media.insertFailed', { name: file.name, error: describeError(e) }),
        'error',
      );
    }
  }
}

export const FileDrop = FileHandler.configure({
  consumePasteEvent: true,
  onPaste: (editor, files) => void insertFiles(editor, files),
  onDrop: (editor, files, pos) => void insertFiles(editor, files, pos),
});

export const mediaExtensions = [ImageBlock, AttachmentBlock, FileDrop];
