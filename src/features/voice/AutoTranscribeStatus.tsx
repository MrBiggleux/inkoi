import { X } from 'lucide-react';
import { useT } from '@/i18n';
import {
  failureText,
  forgetTranscription,
  useTranscribeJob,
  type TranscribeJob,
} from './autoTranscribe';
import { LeavingButton } from './LeavingButton';
import './voice.css';

/**
 * Où en est la transcription automatique d'une note vocale, dans son bloc. `onClose` : la ligne
 * disparaît d'un clic, le focus est à rendre au texte (WebKit ne le donne pas à un bouton cliqué).
 *
 * La région annoncée est toujours là, vide : un lecteur d'écran ne lit pas le contenu de départ
 * d'une région ajoutée. Elle dit chaque étape une fois, pas chaque pour cent.
 */
export function AutoTranscribeStatus({
  attachmentId,
  onClose,
}: {
  attachmentId: string;
  onClose: () => void;
}) {
  const t = useT();
  const job = useTranscribeJob(attachmentId);
  const close = () => {
    forgetTranscription(attachmentId);
    onClose();
  };
  const failed = job?.state === 'failed';
  const failure = failed ? t('voice.auto.failed', { reason: failureText(job.failure) }) : '';
  const step = !job
    ? ''
    : failed
      ? failure
      : t(job.state === 'waiting' ? 'voice.auto.waiting' : 'voice.auto.running');
  return (
    <div className="auto-transcribe-slot" contentEditable={false}>
      <span className="sr-only" role="status">
        {step}
      </span>
      {failed && (
        <div className="auto-transcribe failed">
          <span aria-hidden>{failure}</span>
          <button
            type="button"
            className="icon-btn small"
            aria-label={t('voice.auto.dismiss')}
            title={t('voice.auto.dismiss')}
            onClick={close}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
      {job && !failed && <Progress job={job} onCancel={close} />}
    </div>
  );
}

function Progress({ job, onCancel }: { job: TranscribeJob; onCancel: () => void }) {
  const t = useT();
  const waiting = job.state === 'waiting';
  return (
    <div className="auto-transcribe">
      <span aria-hidden>
        {waiting
          ? t('voice.auto.waiting')
          : job.percent === null
            ? t('voice.transcribe.decoding')
            : t('voice.transcribe.running', { percent: job.percent })}
      </span>
      {!waiting && (
        <progress
          max={100}
          value={job.percent ?? undefined}
          aria-label={t('voice.transcript.title')}
        />
      )}
      {job.state !== 'writing' && (
        <LeavingButton onClick={onCancel}>{t('voice.transcribe.cancel')}</LeavingButton>
      )}
    </div>
  );
}
