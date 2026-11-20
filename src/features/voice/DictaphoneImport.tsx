import { FileAudio } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { Select } from '@/bestiaire/Select';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { importAudioFiles, isAudioFile } from './notes';
import './voice.css';

/** Dossier « Notes vocales » à créer (valeur de la liste). */
const NEW_FOLDER = '__new__';

/**
 * Import de dictaphone (#321) : plusieurs fichiers audio d'un coup, choisis ou déposés ; une
 * note par fichier, datée d'après le fichier, dans le dossier choisi.
 */
export function DictaphoneImport() {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const [target, setTarget] = useState(NEW_FOLDER);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<{ done: number; count: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const folders = pages
    .filter((p) => p.kind === 'folder')
    .sort((a, b) => a.title.localeCompare(b.title));

  const run = async (files: File[]) => {
    if (progress) return;
    if (!files.some(isAudioFile)) {
      toast(t('voice.import.noAudio'), 'info');
      return;
    }
    setProgress({ done: 0, count: files.length });
    try {
      let parentId = folders.some((f) => f.id === target) ? target : null;
      if (!parentId) {
        const folder = await backend.createPage({
          kind: 'folder',
          parentId: null,
          title: t('voice.import.folderTitle'),
          icon: '🎙️',
        });
        parentId = folder.id;
        setTarget(folder.id);
      }
      const count = await importAudioFiles(files, parentId, (done, total) =>
        setProgress({ done, count: total }),
      );
      await useWorkspace.getState().refresh([]);
      useWorkspace.getState().open(parentId);
      toast(t('voice.import.done', { count }), 'success');
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setProgress(null);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void run([...e.dataTransfer.files]);
  };

  return (
    <>
      <h3>{t('voice.import.title')}</h3>
      <p className="hint">{t('voice.import.hint')}</p>
      <label className="field">
        <span>{t('voice.import.folder')}</span>
        <Select
          className="setting-select wide"
          value={target}
          aria-label={t('voice.import.folder')}
          options={[
            { value: NEW_FOLDER, label: t('voice.import.newFolder') },
            ...folders.map((f) => ({
              value: f.id,
              label: `${f.icon ?? '📁'} ${f.title || t('common.untitled')}`,
            })),
          ]}
          onChange={setTarget}
        />
      </label>
      <div
        className={`voice-import-drop${over ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <button
          type="button"
          className="btn"
          disabled={progress !== null}
          onClick={() => input.current?.click()}
        >
          <FileAudio size={15} aria-hidden />{' '}
          {progress
            ? t('voice.import.importing', { done: progress.done, count: progress.count })
            : t('voice.import.choose')}
        </button>
        <span>{t('voice.import.drop')}</span>
        <input
          ref={input}
          type="file"
          accept="audio/*,.mp3,.m4a,.wav,.ogg,.oga,.opus,.flac,.aac,.webm"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void run(files);
          }}
        />
      </div>
    </>
  );
}
