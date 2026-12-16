import { useEffect, useState, type CSSProperties } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Segmented } from '@/components/ui';
import { useT } from '@/i18n';
import { useDecor, type DecorChoice } from '@/store/decor';
import { useDecorLibrary } from '@/store/decorLibrary';
import { BuiltinArt } from './library';
import { STAMPS, STICKER_IDS, TONE_VAR, WASHI, type StampId, type StickerId } from './motifs';
import { TONES, type Tone } from './model';
import { ImageLibrary } from './ImageLibrary';
import './decor.css';

type Tab = 'sticker' | 'washi' | 'stamp' | 'image';

/** Date du jour au format `AAAA-MM-JJ`, à l'heure locale. */
const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * Sélecteur de décorations (#91) : autocollants, washi tapes et tampons de la bibliothèque, dans
 * une teinte du thème, ou image de « Mes images » (`ImageLibrary.tsx` : PNG, JPEG, WebP ou SVG
 * assaini, importés un à un ou par collections entières). Le choix est posé au milieu de la partie
 * visible de la page ouverte.
 */
export default function DecorPicker() {
  const t = useT();
  const [tab, setTab] = useState<Tab>('sticker');
  const [tone, setTone] = useState<Tone>('accent');
  const { place, closePicker } = useDecor.getState();
  const libraryLoaded = useDecorLibrary((s) => s.loaded);
  useEffect(() => {
    if (!libraryLoaded) void useDecorLibrary.getState().load();
  }, [libraryLoaded]);

  const choose = (choice: Omit<DecorChoice, 'tone'>) => place({ ...choice, tone });

  const options: Record<Exclude<Tab, 'image'>, string[]> = {
    sticker: [...STICKER_IDS],
    washi: [...WASHI],
    stamp: STAMPS.map((s) => (s === 'date' ? `date:${today()}` : s)),
  };
  const name = (type: Exclude<Tab, 'image'>, id: string) =>
    type === 'sticker'
      ? t(`decor.stickers.${id as StickerId}`)
      : type === 'washi'
        ? t(`decor.washi.${id as (typeof WASHI)[number]}`)
        : id.startsWith('date:')
          ? t('decor.stampDate')
          : t(`decor.stamps.${id as Exclude<StampId, 'date'>}`);

  return (
    <Modal open onClose={closePicker} title={t('decor.title')} width={680}>
      <div
        className="decor-picker modal-body"
        style={{ '--decor-tone': TONE_VAR[tone] } as CSSProperties}
      >
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={(['sticker', 'washi', 'stamp', 'image'] as const).map((value) => ({
            value,
            label: t(`decor.tabs.${value}`),
          }))}
        />
        {tab !== 'image' && (
          <div className="decor-tones" role="radiogroup" aria-label={t('decor.tone')}>
            {TONES.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={tone === id}
                aria-label={t(`decor.tones.${id}`)}
                title={t(`decor.tones.${id}`)}
                className="decor-tone"
                style={{ '--decor-tone': TONE_VAR[id] } as CSSProperties}
                onClick={() => setTone(id)}
              />
            ))}
          </div>
        )}
        {tab === 'image' ? (
          <ImageLibrary onChoose={(id) => choose({ type: 'image', ref: id })} />
        ) : (
          <div className="decor-grid">
            {options[tab].map((id) => (
              <button
                key={id}
                type="button"
                className={`decor-choice ${tab}`}
                onClick={() => choose({ type: tab, ref: id })}
              >
                <BuiltinArt type={tab} motif={id} />
                <span>{name(tab, id)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
