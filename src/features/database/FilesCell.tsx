import { ExternalLink, Paperclip, Plus, Trash2, Upload } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { pickFiles } from '@/features/portfolio/media';
import { useT } from '@/i18n';
import { openAttachment, saveAttachment } from '@/lib/attachments';
import { openExternal } from '@/lib/links';
import { droppedFiles } from '@/lib/dragOrigin';
import { toast } from '@/store/toasts';
import { describeError } from '@/i18n/errors';
import { fileRefs, isImageFile, isUrlRef, useImageUrl } from './files';
import type { FileRef } from './model';

/** Vignette d'un fichier : l'image elle-même, sinon un trombone. */
export function FileThumb({ file, size = 20 }: { file: FileRef; size?: number }) {
  const url = useImageUrl(isImageFile(file) ? file.ref : null);
  return url ? (
    <img className="file-thumb" src={url} alt="" width={size} height={size} draggable={false} />
  ) : (
    <Paperclip size={Math.round(size * 0.7)} className="file-thumb-icon" aria-hidden />
  );
}

const open = (file: FileRef) =>
  isUrlRef(file.ref)
    ? openExternal(file.ref)
    : openAttachment({ id: file.ref, name: file.name, mime: file.mime ?? '', size: 0 });

/**
 * Cellule « Fichiers et médias » (#288) : vignettes et noms ; au clic, la liste des fichiers
 * (ouvrir, retirer), l'ajout par le sélecteur du système (plusieurs à la fois) ou par dépôt.
 */
export function FilesCell({
  value,
  readOnly,
  compact,
  label,
  onChange,
}: {
  value: unknown;
  readOnly: boolean;
  compact: boolean;
  label: string;
  onChange: (next: FileRef[]) => void;
}) {
  const t = useT();
  const menu = useAnchor();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const files = fileRefs(value as FileRef[]);

  const add = async (list: File[]) => {
    if (!list.length) return;
    setBusy(true);
    try {
      const added: FileRef[] = [];
      for (const file of list) {
        const ref = await saveAttachment(file);
        added.push({ ref: ref.id, name: ref.name, ...(ref.mime && { mime: ref.mime }) });
      }
      onChange([...files, ...added]);
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(false);
    }
  };
  const onDrop = (e: DragEvent) => {
    // Fichiers venus d'ailleurs seulement : une image tirée dans la fenêtre n'en est pas un.
    const dropped = droppedFiles(e.dataTransfer);
    if (readOnly || !dropped.length) return;
    e.preventDefault();
    setOver(false);
    void add(dropped);
  };

  return (
    <>
      <button
        className={`cell-files${over ? ' over' : ''}`}
        disabled={readOnly && !files.length}
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          menu.toggle(e);
        }}
        onDragOver={(e) => {
          if (readOnly) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        {files.map((f, i) => (
          <span key={`${f.ref}-${i}`} className="cell-file">
            <FileThumb file={f} />
            {!compact && <span className="cell-file-name">{f.name}</span>}
          </span>
        ))}
        {!files.length && !compact && (
          <span className="cell-placeholder">{t('database.empty')}</span>
        )}
      </button>
      <Popover anchor={menu.anchor} onClose={menu.close} className="padded files-popover">
        {files.length > 0 && (
          <ul className="files-list">
            {files.map((f, i) => (
              <li key={`${f.ref}-${i}`}>
                <button className="files-open" onClick={() => void open(f)}>
                  <FileThumb file={f} size={28} />
                  <span>{f.name}</span>
                  <ExternalLink size={12} aria-hidden />
                </button>
                {!readOnly && (
                  <button
                    className="icon-btn small"
                    title={t('database.files.remove')}
                    aria-label={t('database.files.remove')}
                    onClick={() => onChange(files.filter((_, j) => j !== i))}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {!readOnly && (
          <div
            className={`files-drop${over ? ' over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
          >
            <button
              className="btn small"
              disabled={busy}
              onClick={() => void pickFiles().then(add)}
            >
              {busy ? <Upload size={13} /> : <Plus size={13} />} {t('database.files.add')}
            </button>
            <span className="faint">{t('database.files.dropHint')}</span>
          </div>
        )}
      </Popover>
    </>
  );
}
