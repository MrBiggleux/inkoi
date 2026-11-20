import { Download, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { describeError, useT } from '@/i18n';
import { formatSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import {
  TRANSCRIBE_LANGUAGES,
  type TranscribeLanguage,
  type TranscribeModel,
  type TranscribeProgress,
  type Transcript,
} from '@/lib/transcribe';
import { toast } from '@/store/toasts';
import { attachmentPcm } from './decode';
import './voice.css';

const PREFS_KEY = 'notylus-transcribe-prefs';

interface Prefs {
  model: TranscribeModel['id'];
  language: TranscribeLanguage;
}

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    return {
      model: raw.model === 'tiny' || raw.model === 'small' ? raw.model : 'base',
      language: TRANSCRIBE_LANGUAGES.includes(raw.language as TranscribeLanguage)
        ? (raw.language as TranscribeLanguage)
        : 'auto',
    };
  } catch {
    return { model: 'base', language: 'auto' };
  }
}

type Step = 'choose' | 'download' | 'decode' | 'transcribe';

/**
 * Transcrire une note vocale sur l'appareil (#322) : choix du modèle (téléchargé une fois, à la
 * demande) et de la langue, puis transcription avec progression et annulation. Rien n'est envoyé.
 */
export function TranscribeDialog({
  attachmentId,
  name,
  onClose,
  onDone,
}: {
  attachmentId: string;
  name: string;
  onClose: () => void;
  onDone: (transcript: Transcript) => void;
}) {
  const t = useT();
  const [models, setModels] = useState<TranscribeModel[]>([]);
  const [prefs, setPrefs] = useState(readPrefs);
  const [step, setStep] = useState<Step>('choose');
  const [progress, setProgress] = useState<TranscribeProgress | null>(null);
  const op = useRef<string | null>(null);

  useEffect(() => {
    void backend.transcribeModels().then(setModels, (e: unknown) => {
      toast(describeError(e), 'error');
      onClose();
    });
  }, [onClose]);

  const save = (next: Partial<Prefs>) => {
    const merged = { ...prefs, ...next };
    setPrefs(merged);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
    } catch {
      // Préférence non gardée : rien d'essentiel.
    }
  };

  const model = models.find((m) => m.id === prefs.model);

  const start = async () => {
    if (!model) return;
    const opId = crypto.randomUUID();
    op.current = opId;
    try {
      if (!model.installed) {
        setStep('download');
        await backend.transcribeDownload(opId, model.id, setProgress);
        setModels((list) => list.map((m) => (m.id === model.id ? { ...m, installed: true } : m)));
      }
      setStep('decode');
      setProgress(null);
      const pcm = await attachmentPcm(attachmentId);
      setStep('transcribe');
      const transcript = await backend.transcribeRun(
        { opId, model: model.id, language: prefs.language, pcm },
        setProgress,
      );
      if (!transcript.segments.length) {
        toast(t('voice.transcribe.empty'), 'info');
        onClose();
        return;
      }
      onDone(transcript);
      onClose();
    } catch (error) {
      if (!(isEngineError(error) && error.code === 'cancelled'))
        toast(describeError(error), 'error');
      setStep('choose');
      setProgress(null);
    } finally {
      op.current = null;
    }
  };

  const cancel = () => {
    if (op.current) void backend.transcribeCancel(op.current);
    else onClose();
  };

  const busy = step !== 'choose';
  const percent =
    progress && progress.total ? Math.round((progress.done / progress.total) * 100) : null;
  return (
    <Modal
      open
      onClose={busy ? cancel : onClose}
      title={t('voice.transcribe.title')}
      closeLabel={t('common.close')}
      className="transcribe-dialog"
      footer={
        busy ? (
          <button className="btn" onClick={cancel}>
            {t('voice.transcribe.cancel')}
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              {t('common.close')}
            </button>
            <button className="btn primary" disabled={!model} onClick={() => void start()}>
              {model && !model.installed && <Download size={14} aria-hidden />}{' '}
              {model && !model.installed
                ? t('voice.transcribe.downloadAndRun', { size: formatSize(model.size) })
                : t('voice.transcribe.run')}
            </button>
          </>
        )
      }
    >
      <div className="modal-body">
        <p className="transcribe-local">
          <ShieldCheck size={15} aria-hidden /> {t('voice.transcribe.local', { name })}
        </p>
        <label className="field">
          <span>{t('voice.transcribe.model')}</span>
          <Select<TranscribeModel['id']>
            value={prefs.model}
            disabled={busy}
            aria-label={t('voice.transcribe.model')}
            options={models.map((m) => ({
              value: m.id,
              label: `${t(`voice.transcribe.models.${m.id}`)} · ${formatSize(m.size)}${
                m.installed ? ` · ${t('voice.transcribe.installed')}` : ''
              }`,
            }))}
            onChange={(value) => save({ model: value })}
          />
        </label>
        <p className="hint">{t('voice.transcribe.modelHint')}</p>
        <label className="field">
          <span>{t('voice.transcribe.language')}</span>
          <Select<TranscribeLanguage>
            value={prefs.language}
            disabled={busy}
            aria-label={t('voice.transcribe.language')}
            options={TRANSCRIBE_LANGUAGES.map((value) => ({
              value,
              label:
                value === 'auto'
                  ? t('voice.transcribe.autoLanguage')
                  : t(`voice.transcribe.languages.${value}`),
            }))}
            onChange={(value) => save({ language: value })}
          />
        </label>
        {busy && (
          <div className="transcribe-progress" role="status" aria-live="polite">
            <span>
              {step === 'download'
                ? t('voice.transcribe.downloading', {
                    done: formatSize(progress?.done ?? 0),
                    total: formatSize(model?.size ?? 0),
                  })
                : step === 'decode'
                  ? t('voice.transcribe.decoding')
                  : t('voice.transcribe.running', { percent: percent ?? 0 })}
            </span>
            <progress max={100} value={percent ?? undefined} />
          </div>
        )}
      </div>
    </Modal>
  );
}
