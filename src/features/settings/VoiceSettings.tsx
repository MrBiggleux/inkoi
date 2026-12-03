import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Setting, Switch } from '@/components/ui';
import { useT } from '@/i18n';
import {
  cancelModelDownload,
  setAutoPrefs,
  useAutoTranscribe,
} from '@/features/voice/autoTranscribe';
import { LeavingButton } from '@/features/voice/LeavingButton';
import { TranscribeLanguageField, TranscribeModelField } from '@/features/voice/TranscribeSelects';
import { formatSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import type { TranscribeModel } from '@/lib/transcribe';
import '@/features/voice/voice.css';

/**
 * Transcription automatique des notes vocales : désactivée par défaut, sur cet appareil seulement.
 * L'activer avec un modèle absent propose de le télécharger ; rien ne se télécharge sans accord.
 */
export function VoiceSettings() {
  const t = useT();
  const prefs = useAutoTranscribe((s) => s.prefs);
  const download = useAutoTranscribe((s) => s.download);
  const [models, setModels] = useState<TranscribeModel[]>([]);
  const section = useRef<HTMLDivElement>(null);
  const downloading = download !== null;
  // Relue à la fin d'un téléchargement : le modèle est alors marqué installé.
  useEffect(() => {
    let cancelled = false;
    void backend.transcribeModels().then(
      (list) => !cancelled && setModels(list),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [downloading]);
  // Modèle effacé depuis l'activation : chaque note échouerait sans que le réglage en dise rien.
  const missing =
    prefs.enabled && !downloading && models.find((m) => m.id === prefs.model && !m.installed);
  const toggle = () => section.current?.querySelector('[role=switch]') ?? null;
  return (
    <div ref={section}>
      <h3>{t('voice.auto.title')}</h3>
      <Setting title={t('voice.auto.enabled')} desc={t('voice.auto.enabledHint')}>
        <Switch
          on={prefs.enabled}
          busy={downloading && !prefs.enabled}
          label={t('voice.auto.enabled')}
          onChange={(enabled) => void setAutoPrefs({ enabled })}
        />
      </Setting>
      {missing && (
        <div className="auto-transcribe">
          <span role="status">{t('voice.auto.missing')}</span>
          <LeavingButton
            className="btn small"
            onClick={() => void setAutoPrefs({ model: missing.id })}
            to={toggle}
          >
            <Download size={14} aria-hidden />{' '}
            {t('voice.auto.download.confirm', { size: formatSize(missing.size) })}
          </LeavingButton>
        </div>
      )}
      <TranscribeModelField
        className="setting-select wide"
        models={models}
        value={download?.model.id ?? prefs.model}
        locked={downloading}
        onChange={(model) => void setAutoPrefs({ model })}
      />
      <TranscribeLanguageField
        className="setting-select wide"
        value={prefs.language}
        onChange={(language) => void setAutoPrefs({ language })}
      />
      {download && (
        <div className="auto-transcribe">
          <span>
            {t('voice.transcribe.downloading', {
              done: formatSize(download.done),
              total: formatSize(download.model.size),
            })}
          </span>
          <progress
            max={download.model.size}
            value={download.done}
            aria-label={t('voice.transcribe.model')}
          />
          <LeavingButton onClick={cancelModelDownload} to={toggle}>
            {t('voice.transcribe.cancel')}
          </LeavingButton>
        </div>
      )}
    </div>
  );
}
