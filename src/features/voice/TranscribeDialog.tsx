import { transcribes } from '@bestiaire/ai';
import { Download, Send, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { AiProviderMark } from '@/features/ai/AiProviderMark';
import { describeError, useT } from '@/i18n';
import { providerName } from '@/lib/ai';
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
import { useAi } from '@/store/ai';
import { toast } from '@/store/toasts';
import { attachmentPcm } from './decode';
import './voice.css';

const PREFS_KEY = 'notylus-transcribe-prefs';

/** `local` : whisper.cpp sur l'appareil (proposé en premier) ; `ai` : fournisseur des réglages. */
type Engine = 'local' | 'ai';

interface Prefs {
  engine: Engine;
  model: TranscribeModel['id'];
  language: TranscribeLanguage;
  /** Modèle de transcription d'un serveur local ou compatible (vide : `whisper-1`). */
  aiModel: string;
}

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    return {
      engine: raw.engine === 'ai' ? 'ai' : 'local',
      aiModel: typeof raw.aiModel === 'string' ? raw.aiModel : '',
      model: raw.model === 'tiny' || raw.model === 'small' ? raw.model : 'base',
      language: TRANSCRIBE_LANGUAGES.includes(raw.language as TranscribeLanguage)
        ? (raw.language as TranscribeLanguage)
        : 'auto',
    };
  } catch {
    return { engine: 'local', model: 'base', language: 'auto', aiModel: '' };
  }
}

type Step = 'choose' | 'download' | 'decode' | 'transcribe' | 'send';

/**
 * Transcrire une note vocale (#322). Sur l'appareil d'abord (proposé en premier, rien n'est
 * envoyé) : choix du modèle (téléchargé une fois, à la demande) et de la langue, progression et
 * annulation. Ou par le fournisseur d'IA des réglages, s'il transcrit : son nom est affiché avant
 * l'envoi, et seul le son de cette note part, au clic sur « Envoyer ».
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
  const aiConfig = useAi((s) => s.config);
  const provider = aiConfig?.provider;
  const canUseAi = !!provider && transcribes(provider);
  // Fournisseur retiré ou changé depuis le dernier choix : retour au moteur de l'appareil.
  const engine: Engine = prefs.engine === 'ai' && canUseAi ? 'ai' : 'local';
  const providerLabel = provider ? providerName(provider, t) : '';

  useEffect(() => {
    if (useAi.getState().config === undefined) void useAi.getState().load();
  }, []);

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

  const finish = (transcript: Transcript) => {
    if (!transcript.segments.length) {
      toast(t('voice.transcribe.empty'), 'info');
      onClose();
      return;
    }
    onDone(transcript);
    onClose();
  };

  const fail = (error: unknown) => {
    if (!(isEngineError(error) && error.code === 'cancelled')) toast(describeError(error), 'error');
    setStep('choose');
    setProgress(null);
  };

  const send = async () => {
    const opId = crypto.randomUUID();
    op.current = opId;
    setStep('send');
    try {
      finish(
        await backend.aiTranscribe({
          opId,
          attachment: attachmentId,
          language: prefs.language,
          model: prefs.aiModel.trim() || undefined,
        }),
      );
    } catch (error) {
      fail(error);
    } finally {
      op.current = null;
    }
  };

  const start = async () => {
    if (engine === 'ai') return send();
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
      finish(transcript);
    } catch (error) {
      fail(error);
    } finally {
      op.current = null;
    }
  };

  const cancel = () => {
    if (!op.current) return onClose();
    void (step === 'send' ? backend.aiCancel(op.current) : backend.transcribeCancel(op.current));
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
            {engine === 'ai' ? (
              <button className="btn primary" onClick={() => void start()}>
                <Send size={14} aria-hidden />{' '}
                {t('voice.transcribe.send', { provider: providerLabel })}
              </button>
            ) : (
              <button className="btn primary" disabled={!model} onClick={() => void start()}>
                {model && !model.installed && <Download size={14} aria-hidden />}{' '}
                {model && !model.installed
                  ? t('voice.transcribe.downloadAndRun', { size: formatSize(model.size) })
                  : t('voice.transcribe.run')}
              </button>
            )}
          </>
        )
      }
    >
      <div className="modal-body">
        <fieldset className="format-modes" disabled={busy}>
          <legend>{t('voice.transcribe.engine')}</legend>
          <label>
            <input
              type="radio"
              name="transcribe-engine"
              checked={engine === 'local'}
              onChange={() => save({ engine: 'local' })}
            />
            <span>
              <strong>{t('voice.transcribe.engines.local')}</strong>
              <span className="hint">{t('voice.transcribe.engines.localHint')}</span>
            </span>
          </label>
          <label className={canUseAi ? undefined : 'disabled'}>
            <input
              type="radio"
              name="transcribe-engine"
              checked={engine === 'ai'}
              disabled={!canUseAi}
              onChange={() => save({ engine: 'ai' })}
            />
            <span>
              <strong>
                {provider
                  ? t('voice.transcribe.engines.ai', { provider: providerLabel })
                  : t('voice.transcribe.engines.aiNone')}
              </strong>
              <span className="hint">
                {!provider
                  ? t('voice.transcribe.engines.aiOff')
                  : canUseAi
                    ? t('voice.transcribe.engines.aiHint')
                    : t('voice.transcribe.engines.aiUnsupported', { provider: providerLabel })}
              </span>
            </span>
          </label>
        </fieldset>
        {engine === 'ai' && provider ? (
          <p className="format-provider">
            <AiProviderMark provider={provider} size={16} />
            <span>{t('voice.transcribe.sent', { provider: providerLabel, name })}</span>
          </p>
        ) : (
          <p className="transcribe-local">
            <ShieldCheck size={15} aria-hidden /> {t('voice.transcribe.local', { name })}
          </p>
        )}
        {engine === 'ai' && (provider === 'local' || provider === 'compatible') && (
          <>
            <label className="field">
              <span>{t('voice.transcribe.aiModel')}</span>
              <input
                className="input"
                value={prefs.aiModel}
                disabled={busy}
                placeholder="whisper-1"
                spellCheck={false}
                onChange={(e) => save({ aiModel: e.target.value })}
              />
            </label>
            <p className="hint">{t('voice.transcribe.aiModelHint')}</p>
          </>
        )}
        {engine === 'local' && (
          <>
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
          </>
        )}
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
              {step === 'send'
                ? t('voice.transcribe.sending', { provider: providerLabel })
                : step === 'download'
                  ? t('voice.transcribe.downloading', {
                      done: formatSize(progress?.done ?? 0),
                      total: formatSize(model?.size ?? 0),
                    })
                  : step === 'decode'
                    ? t('voice.transcribe.decoding')
                    : t('voice.transcribe.running', { percent: percent ?? 0 })}
            </span>
            <progress max={100} value={step === 'send' ? undefined : (percent ?? undefined)} />
          </div>
        )}
      </div>
    </Modal>
  );
}
