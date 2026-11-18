import { ImagePlus } from 'lucide-react';
import { useRef, useState, type CSSProperties } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Segmented } from '@/components/ui';
import { useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { toast } from '@/store/toasts';
import { useDecor, type DecorChoice } from '@/store/decor';
import { BuiltinArt } from './library';
import { STAMPS, STICKER_IDS, TONE_VAR, WASHI, type StampId, type StickerId } from './motifs';
import { TONES, type Tone } from './model';
import { sanitizeSvg, UnsafeSvgError } from './sanitizeSvg';
import './decor.css';

type Tab = 'sticker' | 'washi' | 'stamp' | 'image';

/** Largeur maximale d'une image importée (px) : assez pour une page, sans alourdir le carnet. */
const IMAGE_WIDTH = 800;
/** Taille maximale d'un fichier importé avant réduction. */
const MAX_FILE = 10 * 1024 * 1024;

/** Date du jour au format `AAAA-MM-JJ`, à l'heure locale. */
const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Image matricielle réduite, en PNG (la transparence d'un autocollant est gardée). */
async function shrinkToPng(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, IMAGE_WIDTH / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('png'))), 'image/png'),
  );
}

/**
 * Sélecteur de décorations (#91) : autocollants, washi tapes et tampons de la bibliothèque, dans
 * une teinte du thème, ou image importée (PNG, JPEG, WebP ou SVG assaini). Le choix est posé au
 * milieu de la partie visible de la page ouverte.
 */
export default function DecorPicker() {
  const t = useT();
  const [tab, setTab] = useState<Tab>('sticker');
  const [tone, setTone] = useState<Tone>('accent');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { place, closePicker } = useDecor.getState();

  const choose = (choice: Omit<DecorChoice, 'tone'>) => place({ ...choice, tone });

  const importFile = async (file: File) => {
    setBusy(true);
    try {
      if (file.size > MAX_FILE) throw new UnsafeSvgError('tooLarge');
      const svg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
      const data = svg
        ? new Blob([sanitizeSvg(await file.text())], { type: 'image/svg+xml' })
        : await shrinkToPng(file);
      const id = await backend.saveAttachment(data, svg ? 'decoration.svg' : 'decoration.png');
      choose({ type: 'image', ref: id });
    } catch {
      toast(t('decor.importFailed'), 'error');
    } finally {
      setBusy(false);
    }
  };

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
    <Modal open onClose={closePicker} title={t('decor.title')} width={620}>
      <div className="decor-picker" style={{ '--decor-tone': TONE_VAR[tone] } as CSSProperties}>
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
          <div className="decor-import">
            <p className="hint">{t('decor.importHint')}</p>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              <ImagePlus size={15} aria-hidden /> {t('decor.import')}
            </button>
            <input
              ref={input}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importFile(file);
              }}
            />
          </div>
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
