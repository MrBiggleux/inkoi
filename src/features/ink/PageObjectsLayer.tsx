import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useAttachmentUrl } from '@/features/portfolio/media';
import { useT } from '@/i18n';
import { isMac } from '@/lib/platform';
import { IDENTITY, type Point, type Transform } from './lasso';
import { LINE_HEIGHT, type PageImage, type TextBox } from './pageObjects';

interface Props {
  images: readonly PageImage[];
  texts: readonly TextBox[];
  /** Pixels à l'écran par unité de page. */
  scale: number;
  /** Pile de polices du carnet (`FONT_STACKS`). */
  fontFamily: string;
  /** Outil texte actif : un clic sur la page pose une zone, un clic sur une zone l'édite. */
  textTool: boolean;
  /** Zone en cours d'écriture (nouvelle ou existante), `null` sinon. */
  editing: TextBox | null;
  /**
   * Outil « Liens » (#562) : rien ne s'écrit. Les objets ne prennent plus le focus et ne
   * répondent plus au clavier (Suppr, flèches, +, −, [, ], Entrée).
   */
  locked?: boolean;
  onCreate: (at: Point) => void;
  onEdit: (box: TextBox) => void;
  onTextDone: (box: TextBox, text: string) => void;
  /** Geste au clavier sur un objet : transformation autour de son centre. */
  onTransform: (id: string, transform: Transform) => void;
  onRemove: (id: string) => void;
}

/** Pas du clavier : déplacement (unités de page), échelle, rotation (15°). */
const STEP = 5;
const BIG_STEP = 20;
const SCALE_STEP = 1.1;
const TURN = Math.PI / 12;

/**
 * Images et zones de texte d'une page de carnet (#107), sous l'encre : on écrit par-dessus. Le
 * calque ne capte les clics que pour l'outil texte ; le lasso les sélectionne avec les tracés.
 * Au clavier, chaque objet s'atteint par Tab : flèches (Maj : plus loin), + et −, [ et ], Suppr ;
 * Entrée édite un texte, Échap ou ⌘/Ctrl + Entrée termine l'écriture.
 */
export const PageObjects = memo(function PageObjects({
  images,
  texts,
  scale,
  fontFamily,
  textTool,
  editing,
  locked = false,
  onCreate,
  onEdit,
  onTextDone,
  onTransform,
  onRemove,
}: Props) {
  const t = useT();
  const hint = useId();

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, id: string, center: Point) => {
    // Un objet qui avait le focus avant le passage à l'outil Liens le garde : il ne bouge pas.
    if (locked || event.target !== event.currentTarget) return;
    const step = event.shiftKey ? BIG_STEP : STEP;
    const at = { ...IDENTITY, origin: center };
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    let handled = true;
    if (moves[event.key])
      onTransform(id, { ...at, dx: moves[event.key][0], dy: moves[event.key][1] });
    else if (event.key === '+' || event.key === '=') onTransform(id, { ...at, scale: SCALE_STEP });
    else if (event.key === '-') onTransform(id, { ...at, scale: 1 / SCALE_STEP });
    else if (event.key === ']') onTransform(id, { ...at, angle: TURN });
    else if (event.key === '[') onTransform(id, { ...at, angle: -TURN });
    else if (event.key === 'Delete' || event.key === 'Backspace') onRemove(id);
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const onBackground = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!textTool || event.target !== event.currentTarget || event.button !== 0) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    onCreate({ x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale });
  };

  const shown = editing && !texts.some((b) => b.id === editing.id) ? [...texts, editing] : texts;

  return (
    <div
      className={`page-objects${textTool ? ' text-tool' : ''}`}
      onPointerDown={onBackground}
      style={{ fontFamily }}
    >
      <p id={hint} className="sr-only">
        {t('ink.objects.keyboard')}
      </p>
      {images.map((image) => (
        <PageImageView
          key={image.id}
          image={image}
          scale={scale}
          hint={hint}
          focusable={!locked}
          onKeyDown={(e) => onKeyDown(e, image.id, { x: image.x, y: image.y })}
        />
      ))}
      {shown.map((box) => {
        const style = {
          left: box.x * scale,
          top: box.y * scale,
          width: box.width * scale,
          fontSize: box.size * scale,
          lineHeight: LINE_HEIGHT,
          color: box.color,
          transform: box.rotate ? `rotate(${box.rotate}deg)` : undefined,
        } as CSSProperties;
        if (editing?.id === box.id)
          return (
            <TextEditor
              key={box.id}
              box={editing}
              style={style}
              label={t('ink.objects.textEditor')}
              onDone={(text) => onTextDone(editing, text)}
            />
          );
        return (
          <div
            key={box.id}
            className="page-text"
            style={style}
            tabIndex={locked ? undefined : 0}
            role="button"
            aria-roledescription={t('ink.objects.text')}
            aria-label={box.text}
            aria-describedby={hint}
            onPointerDown={(e) => {
              if (!textTool) return;
              e.stopPropagation();
              e.preventDefault();
              onEdit(box);
            }}
            onKeyDown={(e) => {
              if (locked) return;
              if (e.key === 'Enter' && e.target === e.currentTarget) {
                e.preventDefault();
                onEdit(box);
                return;
              }
              // Centre approché : le coin et la largeur suffisent pour pivoter au clavier.
              const rect = e.currentTarget.getBoundingClientRect();
              onKeyDown(e, box.id, {
                x: box.x + box.width / 2,
                y: box.y + rect.height / scale / 2,
              });
            }}
          >
            {box.text}
          </div>
        );
      })}
    </div>
  );
});

function PageImageView({
  image,
  scale,
  hint,
  focusable,
  onKeyDown,
}: {
  image: PageImage;
  scale: number;
  hint: string;
  focusable: boolean;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  const t = useT();
  const url = useAttachmentUrl(image.ref);
  const width = image.width * scale;
  const height = width * image.ratio;
  return (
    <div
      className="page-image"
      style={{
        left: image.x * scale - width / 2,
        top: image.y * scale - height / 2,
        width,
        height,
        transform: image.rotate ? `rotate(${image.rotate}deg)` : undefined,
      }}
      tabIndex={focusable ? 0 : undefined}
      role="img"
      aria-label={t('ink.objects.image')}
      aria-describedby={hint}
      onKeyDown={onKeyDown}
    >
      {url ? <img src={url} alt="" draggable={false} /> : <span className="page-image-missing" />}
    </div>
  );
}

/** Zone en cours d'écriture : un champ qui grandit avec le texte. */
function TextEditor({
  box,
  style,
  label,
  onDone,
}: {
  box: TextBox;
  style: CSSProperties;
  label: string;
  onDone: (text: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  // Texte tapé, gardé hors du DOM : lu encore quand le champ disparaît (changement d'outil).
  const value = useRef(box.text);
  const grow = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(grow, []);
  useEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(value.current);
  };
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  // Astuce React : en développement, StrictMode démonte et remonte chaque effet une fois. La
  // fin est donc différée ; un remontage immédiat l'annule, un vrai départ l'exécute.
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => {
    window.clearTimeout(pending.current);
    const latest = finishRef;
    const timer = pending;
    return () => {
      timer.current = window.setTimeout(() => latest.current(), 0);
    };
  }, []);
  return (
    <textarea
      ref={ref}
      className="page-text page-text-editor"
      style={style}
      defaultValue={box.text}
      aria-label={label}
      rows={1}
      spellCheck
      onInput={(e) => {
        value.current = e.currentTarget.value;
        grow();
      }}
      onBlur={finish}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        const mod = isMac ? e.metaKey : e.ctrlKey;
        if (e.key === 'Escape' || (e.key === 'Enter' && mod)) {
          e.preventDefault();
          finish();
        }
      }}
    />
  );
}
