import { Eraser, ImageUp, Undo2 } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Segmented } from '@/components/ui';
import { BOOK_COVERS } from '@/features/theme/contentColors';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { imageToDataUrl } from '@/lib/files';
import { useLibrary } from '@/store/library';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { CoverFace } from './CoverFace';
import {
  BOOK_PATTERNS,
  bookCover,
  COVER_HEIGHT,
  COVER_STYLES,
  COVER_WIDTH,
  MAX_POINTS,
  MAX_STROKES,
  strokeD,
  type BookCover,
  type CoverStroke,
} from './model';
import './library.css';

/** Largeur maximale d'une image de couverture (px) : assez pour un livre agrandi, pas plus. */
const IMAGE_WIDTH = 480;

/**
 * Éditeur de couverture d'un carnet (#85) : teinte de la palette et motif, image importée,
 * couverture dessinée au stylet ou miniature de la dernière page. Aperçu en direct ;
 * « Couverture par défaut » revient à celle tirée de la page. Chargé à la demande (`App.tsx`).
 */
export default function CoverEditor({ pageId }: { pageId: string }) {
  const t = useT();
  const page = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const appearance = useLibrary((s) => s.metas.get(pageId)?.appearance);
  const [draft, setDraft] = useState<BookCover>(() => bookCover(pageId, appearance));
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const close = () => useUiStore.getState().setDialog(null);
  if (!page) return null;

  const patch = (next: Partial<BookCover>) => setDraft((d) => ({ ...d, ...next }));
  const save = async (cover: BookCover | null) => {
    setBusy(true);
    try {
      await useLibrary.getState().setCover(pageId, cover);
      close();
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const importImage = async (blob: Blob | undefined) => {
    if (!blob) return;
    if (!blob.type.startsWith('image/')) return toast(t('cover.notAnImage'), 'error');
    setBusy(true);
    try {
      // Réduite avant d'être gardée en pièce jointe (comme les images des pages).
      const data = await (await fetch(await imageToDataUrl(blob, IMAGE_WIDTH))).blob();
      const id = await backend.saveAttachment(data, `couverture-${pageId}.jpg`);
      patch({ style: 'image', image: id });
    } catch {
      toast(t('cover.unreadable'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const title = page.title || t('common.untitled');

  return (
    <Modal
      open
      onClose={close}
      title={t('library.cover.title', { title })}
      width={680}
      className="cover-editor"
      footer={
        <>
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void save(null)}
          >
            {t('library.cover.reset')}
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={close}>
            {t('common.kit.cancel')}
          </button>
          <button
            type="button"
            className="btn primary"
            data-autofocus
            disabled={busy}
            onClick={() => void save(draft)}
          >
            {t('library.cover.save')}
          </button>
        </>
      }
    >
      <div className="modal-body cover-editor-body">
        <div className="cover-preview">
          {draft.style === 'drawing' ? (
            <DrawingPad
              cover={draft}
              title={title}
              kind={page.kind}
              pageId={pageId}
              updatedAt={page.updatedAt}
              onChange={(drawing) => patch({ drawing })}
            />
          ) : (
            <span className={`book kind-${page.kind} large`}>
              <CoverFace
                cover={draft}
                title={title}
                kind={page.kind}
                icon={page.icon}
                pageId={pageId}
                updatedAt={page.updatedAt}
              />
            </span>
          )}
        </div>
        <div className="cover-controls">
          <Segmented
            value={draft.style}
            onChange={(style) => patch({ style })}
            options={COVER_STYLES.map((style) => ({
              value: style,
              label: t(`library.cover.styles.${style}`),
            }))}
          />

          <fieldset className="cover-field">
            <legend>{t('library.cover.color')}</legend>
            <div className="cover-swatches">
              {BOOK_COVERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`cover-swatch${draft.base === c.base ? ' on' : ''}`}
                  style={{ ['--book' as string]: c.base, ['--book-shade' as string]: c.shade }}
                  aria-pressed={draft.base === c.base}
                  aria-label={t(`library.cover.colors.${c.id}`)}
                  title={t(`library.cover.colors.${c.id}`)}
                  onClick={() =>
                    patch({ base: c.base, shade: c.shade, label: c.label, ink: c.ink })
                  }
                />
              ))}
            </div>
          </fieldset>

          {draft.style === 'color' && (
            <fieldset className="cover-field">
              <legend>{t('library.cover.pattern')}</legend>
              <div className="cover-patterns">
                {BOOK_PATTERNS.map((pattern) => (
                  <button
                    key={pattern}
                    type="button"
                    className={`chip${draft.pattern === pattern ? ' on' : ''}`}
                    aria-pressed={draft.pattern === pattern}
                    onClick={() => patch({ pattern })}
                  >
                    {t(`library.cover.patterns.${pattern}`)}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {draft.style === 'image' && (
            <div className="cover-field">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => file.current?.click()}
              >
                <ImageUp size={15} aria-hidden /> {t('library.cover.import')}
              </button>
              <input
                ref={file}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => void importImage(e.target.files?.[0])}
              />
              <p className="hint">{t('library.cover.imageHint')}</p>
            </div>
          )}

          {draft.style === 'drawing' && <p className="hint">{t('library.cover.drawingHint')}</p>}
          {draft.style === 'page' && <p className="hint">{t('library.cover.pageHint')}</p>}
        </div>
      </div>
    </Modal>
  );
}

/**
 * Bloc à dessin de la couverture : au stylet, au doigt ou à la souris (évènements pointeur,
 * pression ignorée : un trait régulier, lisible à petite taille). L'encre est celle de
 * l'étiquette, claire sur une couverture sombre.
 */
function DrawingPad({
  cover,
  title,
  kind,
  pageId,
  updatedAt,
  onChange,
}: {
  cover: BookCover;
  title: string;
  kind: Parameters<typeof CoverFace>[0]['kind'];
  pageId: string;
  updatedAt: string;
  onChange: (drawing: CoverStroke[]) => void;
}) {
  const t = useT();
  const strokes = cover.drawing ?? [];
  const svg = useRef<SVGSVGElement>(null);
  // Astuce React : le trait en cours vit dans un état local ; seul lui est redessiné pendant
  // le geste, la couverture n'est mise à jour qu'au lever du stylet.
  const [current, setCurrent] = useState<[number, number][] | null>(null);

  const point = (e: PointerEvent): [number, number] => {
    const rect = svg.current!.getBoundingClientRect();
    return [
      Math.round(((e.clientX - rect.left) / rect.width) * COVER_WIDTH * 10) / 10,
      Math.round(((e.clientY - rect.top) / rect.height) * COVER_HEIGHT * 10) / 10,
    ];
  };
  const end = () => {
    if (current && strokes.length < MAX_STROKES)
      onChange([...strokes, { color: cover.label, width: 2.4, points: current }]);
    setCurrent(null);
  };

  return (
    <div className="drawing-pad">
      <span className={`book kind-${kind} large`}>
        <CoverFace
          cover={{ ...cover, style: 'color', pattern: 'plain' }}
          title={title}
          kind={kind}
          icon={null}
          pageId={pageId}
          updatedAt={updatedAt}
        />
        <svg
          ref={svg}
          className="drawing-surface"
          viewBox={`0 0 ${COVER_WIDTH} ${COVER_HEIGHT}`}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          role="img"
          aria-label={t('library.cover.drawingLabel')}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setCurrent([point(e)]);
          }}
          onPointerMove={(e) => {
            if (!current || current.length >= MAX_POINTS) return;
            setCurrent([...current, point(e)]);
          }}
          onPointerUp={end}
          onPointerCancel={() => setCurrent(null)}
        >
          {strokes.map((stroke, i) => (
            <path
              key={i}
              d={strokeD(stroke.points)}
              stroke={stroke.color}
              strokeWidth={stroke.width}
            />
          ))}
          {current && <path d={strokeD(current)} stroke={cover.label} strokeWidth={2.4} />}
        </svg>
      </span>
      <div className="drawing-tools">
        <button
          type="button"
          className="btn small ghost"
          disabled={!strokes.length}
          onClick={() => onChange(strokes.slice(0, -1))}
        >
          <Undo2 size={13} aria-hidden /> {t('library.cover.undo')}
        </button>
        <button
          type="button"
          className="btn small ghost"
          disabled={!strokes.length}
          onClick={() => onChange([])}
        >
          <Eraser size={13} aria-hidden /> {t('library.cover.clear')}
        </button>
      </div>
    </div>
  );
}
