import { Select } from '@/bestiaire/Select';
import { useT } from '@/i18n';
import { formatSize } from '@/lib/attachments';
import {
  TRANSCRIBE_LANGUAGES,
  type TranscribeLanguage,
  type TranscribeModel,
} from '@/lib/transcribe';

interface FieldProps<T> {
  value: T;
  disabled?: boolean;
  className?: string;
  onChange: (value: T) => void;
}

/** Modèle de transcription sur l'appareil, avec sa taille et ceux déjà installés. */
export function TranscribeModelField({
  models,
  locked = false,
  ...select
}: FieldProps<TranscribeModel['id']> & {
  models: TranscribeModel[];
  /** Les autres modèles ne se choisissent pas pour l'instant ; la liste, elle, garde le focus. */
  locked?: boolean;
}) {
  const t = useT();
  return (
    <label className="field">
      <span>{t('voice.transcribe.model')}</span>
      <Select<TranscribeModel['id']>
        {...select}
        aria-label={t('voice.transcribe.model')}
        options={models.map((m) => ({
          value: m.id,
          disabled: locked && m.id !== select.value,
          label: `${t(`voice.transcribe.models.${m.id}`)} · ${formatSize(m.size)}${
            m.installed ? ` · ${t('voice.transcribe.installed')}` : ''
          }`,
        }))}
      />
    </label>
  );
}

/** Langue parlée : détectée, ou choisie. */
export function TranscribeLanguageField(select: FieldProps<TranscribeLanguage>) {
  const t = useT();
  return (
    <label className="field">
      <span>{t('voice.transcribe.language')}</span>
      <Select<TranscribeLanguage>
        {...select}
        aria-label={t('voice.transcribe.language')}
        options={TRANSCRIBE_LANGUAGES.map((value) => ({
          value,
          label:
            value === 'auto'
              ? t('voice.transcribe.autoLanguage')
              : t(`voice.transcribe.languages.${value}`),
        }))}
      />
    </label>
  );
}
