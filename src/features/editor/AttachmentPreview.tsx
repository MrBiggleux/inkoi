import { Download, ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { focusPage } from '@/app/focus';
import { focusLost, restFocus } from '@/bestiaire/focus';
import { Modal } from '@/bestiaire/Modal';
import { AudioPlayer } from '@/features/voice/AudioPlayer';
import { describeError, useT } from '@/i18n';
import { previewKindOf } from '@/lib/attachmentLayout';
import { formatSize, openAttachment, type AttachmentRef } from '@/lib/attachments';
import { attachmentText, NotText, TEXT_PREVIEW_LIMIT } from '@/lib/attachmentText';
import { useAttachmentAddress } from '@/lib/useAttachmentUrl';
import { toast } from '@/store/toasts';
import { saveAttachmentAs } from './attachmentFile';

/** Texte brut, CSV, code… : le début du fichier, tel quel, jamais interprété. */
function TextPreview({ file }: { file: AttachmentRef }) {
  const t = useT();
  const [read, setRead] = useState<
    Awaited<ReturnType<typeof attachmentText>> | 'missing' | 'binary' | null
  >(null);
  useEffect(() => {
    let cancelled = false;
    attachmentText(file.id)
      .then((found) => !cancelled && setRead(found))
      .catch((e) => !cancelled && setRead(e instanceof NotText ? 'binary' : 'missing'));
    return () => {
      cancelled = true;
    };
  }, [file.id]);
  if (read === 'missing' || read === 'binary')
    return (
      <p className="attachment-preview-note" role="status">
        {t(read === 'missing' ? 'editor.media.fileMissing' : 'editor.media.previewFailed')}
      </p>
    );
  return (
    <>
      {/* Prend le focus à l'ouverture : les flèches font défiler le texte. */}
      <pre className="attachment-preview-text" tabIndex={0} data-autofocus aria-busy={!read}>
        {read?.text}
      </pre>
      {read?.cut && (
        <p className="attachment-preview-note">
          {t('editor.media.previewCut', {
            shown: formatSize(TEXT_PREVIEW_LIMIT),
            total: formatSize(read.total || file.size),
          })}
        </p>
      )}
    </>
  );
}

function Content({ file }: { file: AttachmentRef }) {
  const t = useT();
  const kind = previewKindOf(file);
  const { url, failed } = useAttachmentAddress(kind === 'text' ? null : file.id);
  const [unreadable, setUnreadable] = useState(false);
  if (kind === 'text') return <TextPreview file={file} />;
  if (failed || unreadable)
    return (
      <p className="attachment-preview-note" role="status">
        {t(failed ? 'editor.media.fileMissing' : 'editor.media.previewFailed')}
      </p>
    );
  if (!url) return null;
  const fail = () => setUnreadable(true);
  switch (kind) {
    case 'pdf':
      return <iframe className="attachment-pdf" src={url} title={file.name} />;
    case 'audio':
      return <AudioPlayer id={file.id} url={url} name={file.name} />;
    case 'video':
      return <video className="attachment-video" src={url} controls onError={fail} />;
    default:
      return <img src={url} alt={file.name} draggable={false} onError={fail} />;
  }
}

/**
 * Aperçu d'une pièce jointe en fenêtre : PDF, son, vidéo, image ou texte, ce que la WebView sait
 * montrer. Rendue hors de la page, pour garder la typographie de l'application.
 */
export function AttachmentPreview({
  file,
  editor,
  onClose,
}: {
  file: AttachmentRef;
  editor: Editor;
  onClose: () => void;
}) {
  const t = useT();
  const fail = (e: unknown) => toast(describeError(e), 'error');
  // Bloc disparu pendant l'aperçu (autre appareil, Annuler) : la fenêtre n'a plus à qui rendre le
  // focus. Il revient au document, après elle.
  useEffect(() => {
    return () => {
      setTimeout(() => {
        if (!focusLost()) return;
        if (editor.isDestroyed) focusPage();
        else if (editor.isEditable) editor.view.focus();
        else restFocus(editor.view.dom);
      });
    };
  }, [editor]);
  return createPortal(
    <Modal
      open
      onClose={onClose}
      title={file.name}
      className={`attachment-preview preview-${previewKindOf(file)}`}
      footer={
        <>
          <button className="btn ghost" onClick={() => void saveAttachmentAs(file).catch(fail)}>
            <Download size={15} aria-hidden /> {t('editor.media.menu.saveAs')}
          </button>
          <button className="btn" onClick={() => void openAttachment(file).catch(fail)}>
            <ExternalLink size={15} aria-hidden /> {t('editor.actions.open')}
          </button>
        </>
      }
    >
      <div className="attachment-preview-body">
        <Content file={file} />
      </div>
    </Modal>,
    document.body,
  );
}
