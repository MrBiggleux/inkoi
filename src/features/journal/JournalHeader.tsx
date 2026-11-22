import { Annoyed, CloudSun, Frown, Image, Laugh, Meh, PenTool, Smile } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { useT } from '@/i18n';
import type { PageKind } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { MOODS, readJournal, WEATHER_MAX, type Mood } from './model';
import './journal.css';

const MOOD_ICONS = { 1: Frown, 2: Annoyed, 3: Meh, 4: Smile, 5: Laugh } as const;

/**
 * En-tête d'une entrée du journal (#110), sous le titre : humeur, météo saisie à la main, et pour
 * un document, une photo ou un dessin au stylet insérés au curseur. Rien ne s'affiche pour une
 * page qui n'est pas une entrée.
 */
export function JournalHeader({ pageId, kind }: { pageId: string; kind: PageKind }) {
  // Astuce React : un sélecteur étroit (les informations du journal de cette page) ; le reste
  // des métadonnées peut changer sans redessiner l'en-tête.
  const appearance = useLibrary((s) => s.metas.get(pageId)?.appearance);
  const info = readJournal(appearance);
  if (!info) return null;
  // `key` : une autre entrée repart de sa propre météo (état local réinitialisé).
  return (
    <JournalFields
      key={`${pageId}:${info.weather ?? ''}`}
      pageId={pageId}
      kind={kind}
      mood={info.mood}
      weather={info.weather ?? ''}
    />
  );
}

function JournalFields({
  pageId,
  kind,
  mood,
  weather,
}: {
  pageId: string;
  kind: PageKind;
  mood?: Mood;
  weather: string;
}) {
  const t = useT();
  const editor = useActiveEditor((s) => s.editor);
  const [draft, setDraft] = useState(weather);
  const { setJournal } = useLibrary.getState();

  const saveWeather = () => {
    if (draft.trim() !== weather) void setJournal(pageId, { weather: draft });
  };
  const insert = (key: 'image' | 'drawing') => {
    if (!editor) return;
    void import('@/features/editor/insertBlocks').then(({ insertById }) => {
      editor.commands.focus();
      insertById(editor, key);
    });
  };
  // Humeurs au clavier comme un groupe de boutons radio : flèches pour passer de l'une à l'autre.
  const onMoodKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = Math.min(5, Math.max(1, (mood ?? 3) + (mood ? step : 0))) as Mood;
    void setJournal(pageId, { mood: next });
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-mood="${next}"]`)?.focus();
  };

  return (
    <div className="journal-header" aria-label={t('journal.entry')} role="group">
      <div
        className="journal-moods"
        role="radiogroup"
        aria-label={t('journal.mood.label')}
        onKeyDown={onMoodKey}
      >
        {MOODS.map((level) => {
          const Icon = MOOD_ICONS[level];
          const checked = mood === level;
          return (
            <button
              key={level}
              type="button"
              role="radio"
              data-mood={level}
              aria-checked={checked}
              tabIndex={checked || (!mood && level === 3) ? 0 : -1}
              className={`journal-mood${checked ? ' on' : ''}`}
              title={t(`journal.mood.m${level}`)}
              aria-label={t(`journal.mood.m${level}`)}
              // Un second clic sur l'humeur choisie la retire.
              onClick={() => void setJournal(pageId, { mood: checked ? null : level })}
            >
              <Icon size={18} aria-hidden />
            </button>
          );
        })}
      </div>
      <label className="journal-weather">
        <CloudSun size={16} aria-hidden />
        <span className="sr-only">{t('journal.weather.label')}</span>
        <input
          className="input"
          value={draft}
          maxLength={WEATHER_MAX}
          placeholder={t('journal.weather.placeholder')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={saveWeather}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              saveWeather();
              editor?.commands.focus();
            }
          }}
        />
      </label>
      {kind === 'document' && (
        <div className="journal-inserts">
          <button
            type="button"
            className="btn small ghost"
            disabled={!editor}
            onClick={() => insert('image')}
          >
            <Image size={15} aria-hidden /> {t('journal.photo')}
          </button>
          <button
            type="button"
            className="btn small ghost"
            disabled={!editor}
            onClick={() => insert('drawing')}
          >
            <PenTool size={15} aria-hidden /> {t('journal.drawing')}
          </button>
        </div>
      )}
    </div>
  );
}
