import { mergeAttributes, Node, type Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { ArrowUpRight, Plus, Presentation, Replace } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { opener, openFrom, type Open } from '@/app/pageOpener';
import { Combobox, Select, type SelectItem } from '@/bestiaire/Select';
import { PageIcon } from '@/components/PageIcon';
import type {
  BoardOutline,
  FrameIssue,
  FramePicture,
  OutlineRead,
} from '@/features/export/whiteboardFrame';
import { describeError, useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { openFrame } from '@/store/searchTarget';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { currentPageId } from './pageLinks';
import { useOnScreen } from './useOnScreen';
import './whiteboardBlock.css';

/*
 * Bloc « Tableau blanc » d'un document (ADR 0023 § 8, lot W1.7) : une **référence** à la page
 * d'un tableau et à l'un de ses cadres, jamais une copie. Le nœud ne porte que deux attributs,
 * `pageId` et `frameId` (`null` : le tableau entier) ; ni titre, ni objet, ni image. Tout ce que
 * l'on voit est relu dans le tableau : son titre dans la liste des pages, le cadre et l'aperçu
 * dans sa page légère et ses régions (`export/whiteboardFrame.ts`, la chaîne des exports).
 *
 * L'aperçu n'est lu et peint que lorsque le bloc est à l'écran (`useOnScreen`), et sa mémoire est
 * rendue quand il en sort : un document de 2 000 blocs avec dix aperçus ne lit aucun tableau à
 * l'ouverture. Hors de l'écran, il ne reste que ses proportions, pour garder sa place.
 */

const NAME = 'whiteboardView';

/** Module de l'aperçu, chargé au premier bloc arrivé à l'écran. */
const frameModule = () => import('@/features/export/whiteboardFrame');

/** Bloc qui vient d'être inséré : son champ prend le focus, une fois (docs/UI.md § 4). */
let fresh = false;
export const markFreshWhiteboardBlock = () => {
  fresh = true;
};

type Preview =
  | { state: 'idle' | 'loading' }
  | { state: 'issue'; issue: FrameIssue }
  | { state: 'shown'; missingImages: number };

/** Libellés sans doublon pour la liste des tableaux : un titre porté deux fois dit aussi son parent. */
function boardLabels(
  boards: readonly PageSummary[],
  pages: readonly PageSummary[],
  untitled: string,
): Map<string, string> {
  const title = (page: PageSummary | undefined) => page?.title.trim() || untitled;
  const count = new Map<string, number>();
  for (const board of boards) count.set(title(board), (count.get(title(board)) ?? 0) + 1);
  const labels = new Map<string, string>();
  const used = new Set<string>();
  for (const board of boards) {
    let label = title(board);
    if ((count.get(label) ?? 0) > 1) {
      const parent = pages.find((p) => p.id === board.parentId);
      if (parent) label = `${label} · ${title(parent)}`;
    }
    // Encore un doublon (même titre, même parent) : un rang le distingue.
    let unique = label;
    for (let n = 2; used.has(unique); n++) unique = `${label} (${n})`;
    used.add(unique);
    labels.set(unique, board.id);
  }
  return labels;
}

function Picker({
  current,
  focus,
  onPick,
  onCreate,
  onCancel,
}: {
  /** Tableau déjà choisi (on en change) ; il n'est pas proposé de nouveau. */
  current: string | null;
  focus: boolean;
  onPick: (pageId: string) => void;
  onCreate: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  // Liste entière puis filtre : un sélecteur qui renvoie un nouveau tableau ferait boucler le
  // rendu (Zustand 5).
  const pages = useWorkspace((s) => s.pages);
  const labels = useMemo(
    () =>
      boardLabels(
        pages.filter((p) => p.kind === 'whiteboard' && p.id !== current),
        pages,
        t('editor.whiteboardBlock.untitled'),
      ),
    [pages, current, t],
  );
  const suggestions = useMemo(() => [...labels.keys()], [labels]);

  useEffect(() => {
    if (!focus) return;
    const enter = () => {
      if (!box.current?.contains(document.activeElement))
        box.current?.querySelector<HTMLElement>('input, button')?.focus();
    };
    enter();
    // Inséré depuis l'onglet Insérer, l'éditeur n'avait pas le focus : TipTap le lui rend à l'image
    // suivante (`focus()` diffère), par-dessus ce champ. Une image demandée ici passe après la
    // sienne.
    const frame = requestAnimationFrame(enter);
    return () => cancelAnimationFrame(frame);
  }, [focus]);

  /** Entrée sur un texte qui ne désigne qu'un tableau : c'est lui. */
  const typed = () => {
    const wanted = text.trim().toLowerCase();
    if (!wanted) return null;
    const exact = suggestions.filter((label) => label.toLowerCase() === wanted);
    const near = exact.length ? exact : suggestions.filter((l) => l.toLowerCase().includes(wanted));
    return near.length === 1 ? (labels.get(near[0]) ?? null) : null;
  };
  const keyDown = (e: KeyboardEvent) => {
    // Astuce React : l'évènement remonte du champ avec sa trace. Déjà traité par la liste ouverte
    // (Entrée y prend l'option active, Échap la ferme), il ne l'est pas une seconde fois ici.
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      const id = typed();
      if (id) {
        e.preventDefault();
        onPick(id);
      }
    }
  };

  return (
    // Échap et Entrée remontent du champ et du bouton jusqu'ici.
    <div ref={box} className="wbv-picker" onKeyDown={keyDown}>
      {suggestions.length > 0 && (
        <Combobox
          value={text}
          onChange={setText}
          suggestions={suggestions}
          onPick={(label) => {
            const id = labels.get(label);
            if (id) onPick(id);
          }}
          placeholder={t('editor.whiteboardBlock.search')}
          aria-label={t('editor.whiteboardBlock.search')}
        />
      )}
      <button type="button" className="btn" onClick={onCreate}>
        <Plus size={14} aria-hidden /> {t('editor.whiteboardBlock.create')}
      </button>
    </div>
  );
}

/** Vide un canevas : sa mémoire est rendue. */
function clearCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * L'aperçu d'un cadre sur un canevas, tenu à jour tant que le bloc est à l'écran.
 *
 * Astuce React : deux effets, un par question. Le premier relit la page légère du tableau (« le
 * tableau a-t-il changé ? ») ; le second ne repart que si la réponse change (une autre date de
 * modification, un autre cadre). Une relecture qui ne trouve rien de neuf ne repeint donc rien.
 */
function usePreview(pageId: string | null, frameId: string | null, visible: boolean) {
  // La liste des pages dit quand le tableau change ailleurs : synchronisation reçue (révision,
  // date), mise à la corbeille, restauration. Aucune minuterie.
  const stamp = useWorkspace((s) => s.pages.find((p) => p.id === pageId)?.updatedAt ?? null);
  const revision = useWorkspace((s) => (pageId ? (s.revisions[pageId] ?? 0) : 0));
  const [outline, setOutline] = useState<BoardOutline | null>(null);
  const [preview, setPreview] = useState<Preview>({ state: 'idle' });
  /** Proportions de l'image, gardées hors de l'écran : la place du bloc ne bouge pas. */
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  /** Ce que le canevas montre (tableau et cadre) ; `null` : rien, sa mémoire est rendue. */
  const painted = useRef<string | null>(null);

  /**
   * Rien à montrer : la phrase remplace l'image, et le canevas ne garde rien. L'aperçu suivant
   * repart ainsi de « en cours », qui remet la feuille en page avant de la peindre.
   */
  const fail = useCallback((issue: FrameIssue) => {
    clearCanvas(canvas.current);
    painted.current = null;
    setPreview({ state: 'issue', issue });
  }, []);

  // 1. La page légère, relue à chaque arrivée à l'écran et à chaque changement annoncé.
  useEffect(() => {
    if (!pageId || !visible) return;
    let alive = true;
    void frameModule()
      .then((m) => m.readOutline(pageId))
      .catch((): OutlineRead => ({ issue: 'unreadable' }))
      .then((read) => {
        if (!alive) return;
        if ('issue' in read) {
          // Le plan connu est oublié : la prochaine lecture repeint, même à la même date.
          setOutline(null);
          fail(read.issue);
          return;
        }
        // Même date : même tableau, la même image reste.
        setOutline((known) =>
          known?.pageId === pageId && known.stamp === read.outline.stamp ? known : read.outline,
        );
      });
    return () => {
      alive = false;
    };
  }, [pageId, visible, stamp, revision, fail]);

  // 2. L'image : préparée (ou reprise d'un autre bloc du même cadre), peinte, lâchée en sortant.
  useEffect(() => {
    if (!visible || !outline || outline.pageId !== pageId) return;
    const stop = new AbortController();
    let release = () => {};
    let observer: ResizeObserver | null = null;
    const key = `${pageId}\u0000${frameId ?? ''}`;
    void (async () => {
      const m = await frameModule();
      if (stop.signal.aborted) return;
      // Un autre cadre : son image remplace l'ancienne tout de suite. Le même, changé dans son
      // tableau : l'ancienne image reste jusqu'à la nouvelle.
      if (painted.current !== key) {
        clearCanvas(canvas.current);
        painted.current = null;
        setPreview({ state: 'loading' });
      }
      const known = m.previewSize(outline, frameId);
      if (known) setSize(known);
      const hold = m.holdPicture(outline, frameId);
      release = hold.release;
      if (stop.signal.aborted) return release();
      const result = await hold.read;
      if (stop.signal.aborted) return;
      if ('issue' in result) {
        fail(result.issue);
        return;
      }
      const { picture } = result;
      setSize({ width: picture.width, height: picture.height });
      /** Largeur déjà demandée et peinte, en pixels. */
      let done = 0;
      let painting = false;
      const paint = async () => {
        if (painting) return;
        painting = true;
        try {
          // Une largeur changée pendant la peinture est vue au tour suivant. Chaque tour demande
          // plus que le précédent, sous un plafond (`previewWidth`) : la boucle finit toujours, et
          // ce qui est comparé est la demande, jamais ce que la peinture en a arrondi.
          for (;;) {
            const el = canvas.current;
            const asked = shownPixels(sheet.current, picture);
            const wanted = asked && m.previewWidth(picture, asked);
            // Déjà assez net pour cette largeur : rien à repeindre (une colonne qui rétrécit).
            if (!el || stop.signal.aborted || wanted <= done) return;
            await m.paintPicture(picture, el, wanted, stop.signal);
            done = wanted;
            painted.current = key;
            setPreview({ state: 'shown', missingImages: picture.missingImages });
          }
        } finally {
          painting = false;
        }
      };
      // Astuce React : la feuille n'a sa largeur qu'après le rendu qui pose ses proportions ;
      // l'observateur la donne dès qu'elle existe, puis à chaque élargissement.
      if (typeof ResizeObserver !== 'undefined' && sheet.current) {
        observer = new ResizeObserver(() => void paint().catch(() => undefined));
        observer.observe(sheet.current);
      }
      await paint();
    })().catch(() => {
      if (!stop.signal.aborted) fail('unreadable');
    });
    return () => {
      stop.abort();
      observer?.disconnect();
      release();
    };
  }, [visible, outline, pageId, frameId, fail]);

  // 3. Hors de l'écran, ou remplacé par le choix d'un tableau (le canevas est alors démonté) : sa
  //    mémoire est rendue ; seules ses proportions restent.
  useEffect(() => {
    if (visible) return;
    clearCanvas(canvas.current);
    painted.current = null;
  }, [visible]);
  // Démonté (bloc supprimé, document quitté) : de même.
  useEffect(() => {
    const el = canvas.current;
    return () => clearCanvas(el);
  }, []);

  // Un autre tableau : rien de l'ancien ne reste (ni proportions, ni phrase).
  const [shownFor, setShownFor] = useState(pageId);
  if (shownFor !== pageId) {
    setShownFor(pageId);
    // Le plan déjà lu au moment du choix (`pick`) reste : le choix du cadre paraît aussitôt.
    if (outline && outline.pageId !== pageId) setOutline(null);
    setSize(null);
    setPreview({ state: 'idle' });
  }

  return { outline, preview, size, canvas, sheet, setOutline };
}

/**
 * Largeur de la feuille affichée, en pixels de l'écran, à sa densité. `0` : elle n'est pas encore
 * mise en page (ou elle est cachée), son observateur le dira. Sans `ResizeObserver` (vieux moteur,
 * essais), la largeur de l'image, bornée.
 */
function shownPixels(sheet: HTMLElement | null, picture: FramePicture): number {
  const fallback = typeof ResizeObserver === 'undefined' ? Math.min(picture.width, 640) : 0;
  return (sheet?.clientWidth || fallback) * (window.devicePixelRatio || 1);
}

/** Vue du bloc. Exportée pour ses essais : l'application la monte par `WhiteboardBlock`. */
export function WhiteboardBlockView({
  node,
  updateAttributes,
  editor,
  selected,
  getPos,
}: ReactNodeViewProps) {
  const t = useT();
  const pageId = (node.attrs.pageId as string | null) ?? null;
  const frameId = (node.attrs.frameId as string | null) ?? null;
  const summary = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const editable = editor.isEditable;
  const wrapper = useRef<HTMLDivElement>(null);
  const visible = useOnScreen(wrapper, !!pageId);
  /** On change de tableau : le choix remplace l'aperçu, sans rien effacer avant un nouveau choix. */
  const [changing, setChanging] = useState(false);
  const choosing = !pageId || (changing && editable);
  // Pendant le choix, l'aperçu n'est pas dans la page : il est lâché, puis repeint au retour.
  const { outline, preview, size, canvas, sheet, setOutline } = usePreview(
    pageId,
    frameId,
    visible && !choosing,
  );
  /** Bloc tout juste inséré : son champ prend le focus. */
  const [focusPicker] = useState(() => {
    const now = fresh && !pageId;
    if (now) fresh = false;
    return now;
  });
  /** Après un choix : le focus passe à la commande suivante (le cadre, sinon le titre). */
  const focusNext = useRef(false);
  useEffect(() => {
    if (!focusNext.current || !pageId || changing) return;
    focusNext.current = false;
    const inside = (selector: string) => wrapper.current?.querySelector<HTMLElement>(selector);
    (inside('.wbv-frame') ?? inside('.wbv-title, .icon-btn'))?.focus();
  });

  const isBoard = summary?.kind === 'whiteboard';
  const boardTitle = summary ? summary.title.trim() || t('editor.whiteboardBlock.untitled') : '';
  const frames = outline?.pageId === pageId ? outline.frames : [];
  const frame = frames.find((f) => f.id === frameId) ?? null;

  const open: Open = useCallback(
    (newTab) => {
      if (!pageId) return;
      const from = currentPageId(editor);
      const pos = getPos();
      openFrame(
        { pageId, frameId },
        newTab,
        from && typeof pos === 'number' ? { pageId: from, near: pos } : undefined,
      );
    },
    [pageId, frameId, editor, getPos],
  );

  /**
   * Un choix à la fois : lire ou créer un tableau prend un moment, et un second clic pendant ce
   * temps créerait un second tableau. Pas de bouton désactivé : il perdrait le focus.
   */
  const busy = useRef(false);
  const once = async (choose: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await choose();
    } catch (error) {
      // Rien n'a changé : le choix reste ouvert, on peut réessayer.
      toast(describeError(error), 'error');
    } finally {
      busy.current = false;
    }
  };

  /** Choisit un tableau : son premier cadre (le début de son plan), sinon le tableau entier. */
  const pick = async (id: string) => {
    const m = await frameModule();
    const read = await m.readOutline(id);
    const first = 'outline' in read ? (read.outline.frames[0]?.id ?? null) : null;
    if ('outline' in read) setOutline(read.outline);
    focusNext.current = true;
    setChanging(false);
    updateAttributes({ pageId: id, frameId: first });
  };

  /**
   * Nouveau tableau : une sous-page du document, comme la base ou le portfolio créés depuis leur
   * bloc. Il reste ainsi rangé avec le document qui le montre, et part avec lui à la corbeille.
   */
  const create = async () => {
    const created = await useWorkspace
      .getState()
      .create(
        'whiteboard',
        currentPageId(editor),
        { title: t('editor.whiteboardBlock.newTitle') },
        { open: false },
      );
    focusNext.current = true;
    setChanging(false);
    updateAttributes({ pageId: created.id, frameId: null });
  };

  /** Échap dans le choix : on garde le tableau d'avant, ou l'on rend la main au document. */
  const cancel = () => {
    if (pageId) {
      focusNext.current = true;
      setChanging(false);
      return;
    }
    const pos = getPos();
    if (typeof pos === 'number') editor.chain().focus().setNodeSelection(pos).run();
  };

  const className = `wb-view${selected ? ' is-selected' : ''}`;

  if (choosing) {
    return (
      <NodeViewWrapper ref={wrapper} className={className} contentEditable={false}>
        <div className="wbv-bar">
          <span className="wbv-label">
            <Presentation size={14} aria-hidden /> {t('editor.whiteboardBlock.label')}
          </span>
        </div>
        {editable ? (
          <Picker
            current={pageId}
            focus={focusPicker || changing}
            onPick={(id) => void once(() => pick(id))}
            onCreate={() => void once(create)}
            onCancel={cancel}
          />
        ) : (
          <p className="wbv-note">{t('editor.whiteboardBlock.unset')}</p>
        )}
      </NodeViewWrapper>
    );
  }

  const options: SelectItem<string>[] = [
    { value: '', label: t('editor.whiteboardBlock.wholeBoard') },
    ...(frames.length ? (['-'] as const) : []),
    ...frames.map((f, n) => ({
      value: f.id,
      label: f.text.trim() || t('exporting.whiteboard.untitledFrame', { n: n + 1 }),
    })),
  ];
  const frameLabel = frame
    ? frame.text.trim() || t('exporting.whiteboard.untitledFrame', { n: frames.indexOf(frame) + 1 })
    : frameId === null
      ? t('editor.whiteboardBlock.wholeBoard')
      : '';
  // Le tableau est là, mais pas l'image : ce que le bloc dit à sa place.
  const issue: FrameIssue | null = !summary
    ? preview.state === 'issue'
      ? preview.issue
      : null
    : !isBoard
      ? 'notBoard'
      : preview.state === 'issue'
        ? preview.issue
        : null;
  const canOpen = isBoard;
  const openTip = frame
    ? t('editor.whiteboardBlock.openFrame', { frame: frameLabel })
    : t('editor.whiteboardBlock.open');

  return (
    <NodeViewWrapper ref={wrapper} className={className} contentEditable={false}>
      <div className="wbv-bar">
        {canOpen ? (
          <button type="button" className="wbv-title" title={openTip} {...opener(open)}>
            <PageIcon kind="whiteboard" icon={summary.icon} size={15} />
            <span className="wbv-name">{boardTitle}</span>
            <ArrowUpRight size={13} aria-hidden />
          </button>
        ) : (
          <span className="wbv-label">
            <Presentation size={14} aria-hidden /> {t('editor.whiteboardBlock.label')}
          </span>
        )}
        {editable ? (
          <span className="wbv-actions">
            {canOpen && (frames.length > 0 || frameId !== null) && (
              <Select<string>
                className="wbv-frame"
                aria-label={t('editor.whiteboardBlock.frame')}
                value={frameId ?? ''}
                options={options}
                placeholder={t('editor.whiteboardBlock.frameGone')}
                onChange={(id) => updateAttributes({ frameId: id || null })}
              />
            )}
            <button
              type="button"
              className="icon-btn"
              title={t('editor.whiteboardBlock.change')}
              aria-label={t('editor.whiteboardBlock.change')}
              onClick={() => setChanging(true)}
            >
              <Replace size={16} aria-hidden />
            </button>
          </span>
        ) : (
          canOpen && frameLabel && <span className="wbv-frame-name">{frameLabel}</span>
        )}
      </div>
      {issue && (
        <p className="wbv-note" role="status">
          {t(`editor.whiteboardBlock.issues.${issue}`)}
        </p>
      )}
      {/* Toujours monté, caché quand il n'y a rien à montrer : le canevas garde sa place dans
          l'arbre, et l'aperçu revient seul quand le tableau ou le cadre revient. */}
      <button
        type="button"
        className="wbv-preview"
        hidden={!!issue}
        // Le titre porte déjà l'ouverture au clavier : un seul arrêt de tabulation par bloc.
        tabIndex={-1}
        aria-label={openTip}
        {...opener(open)}
      >
        <span
          ref={sheet}
          className="wbv-sheet"
          style={
            size
              ? {
                  ['--wbv-width' as string]: `${size.width}px`,
                  ['--wbv-ratio' as string]: `${size.width / Math.max(size.height, 1)}`,
                }
              : undefined
          }
        >
          <canvas
            ref={canvas}
            role="img"
            aria-label={
              frame
                ? t('editor.whiteboardBlock.previewFrame', {
                    frame: frameLabel,
                    board: boardTitle,
                  })
                : t('editor.whiteboardBlock.previewBoard', { board: boardTitle })
            }
          />
        </span>
        {preview.state !== 'shown' && visible && <span className="loading-bar" />}
      </button>
      {preview.state === 'shown' && preview.missingImages > 0 && !issue && (
        <p className="wbv-note" role="status">
          {t('editor.whiteboardBlock.missingImages', { count: preview.missingImages })}
        </p>
      )}
    </NodeViewWrapper>
  );
}

/** Le bloc tableau blanc choisi (sélection de nœud), s'il y en a un. */
function selectedBlock(editor: Editor) {
  const { selection } = editor.state;
  return selection instanceof NodeSelection && selection.node.type.name === NAME ? selection : null;
}

/** Ouvre le tableau du bloc choisi sur son cadre ; sans tableau, le focus va à son champ. */
function openSelected(editor: Editor, newTab: boolean): boolean {
  const selection = selectedBlock(editor);
  if (!selection) return false;
  const { pageId, frameId } = selection.node.attrs as {
    pageId: string | null;
    frameId: string | null;
  };
  const board = useWorkspace.getState().pages.find((p) => p.id === pageId);
  if (!pageId || board?.kind !== 'whiteboard') return focusInside(editor);
  const from = currentPageId(editor);
  openFrom(
    (tab) =>
      openFrame(
        { pageId, frameId: frameId ?? null },
        tab,
        from ? { pageId: from, near: selection.from } : undefined,
      ),
    newTab,
  );
  return true;
}

/** Tab sur le bloc choisi : le focus entre dans ses commandes (comme une image, `media.tsx`). */
function focusInside(editor: Editor): boolean {
  const selection = selectedBlock(editor);
  if (!selection) return false;
  const dom = editor.view.nodeDOM(selection.from);
  const first =
    dom instanceof HTMLElement
      ? dom.querySelector<HTMLElement>('input, button:not([tabindex="-1"])')
      : null;
  if (!first) return false;
  // Après l'évènement : l'éditeur reprend le focus à la fin de son traitement de la touche.
  setTimeout(() => first.isConnected && first.focus());
  return true;
}

/**
 * Tableau blanc cité dans un document (ADR 0023 § 8, lot W1.7) : la page du tableau et l'un de
 * ses cadres, par référence. La page citée entre dans les liens et les rétroliens par le cœur
 * (`links.rs`, genre `whiteboardView`).
 */
export const WhiteboardBlock = Node.create({
  name: NAME,
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    // Un seul endroit par attribut : ce que le presse-papiers écrit est ce qu'il relit.
    const reference = (name: string, html: string) => ({
      default: null,
      parseHTML: (el: HTMLElement) => el.getAttribute(html),
      renderHTML: (attrs: Record<string, unknown>) =>
        typeof attrs[name] === 'string' ? { [html]: attrs[name] } : {},
    });
    return {
      pageId: reference('pageId', 'data-page'),
      /** Cadre montré ; `null` : le tableau entier. */
      frameId: reference('frameId', 'data-frame'),
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="whiteboard-view"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'whiteboard-view' })];
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => openSelected(editor, false),
      'Mod-Enter': ({ editor }) => openSelected(editor, true),
      Tab: ({ editor }) => focusInside(editor),
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(WhiteboardBlockView, {
      // Champs, listes et boutons gardent leurs touches et leurs clics ; un clic ailleurs dans
      // le bloc le sélectionne, et le glisser reste à l'éditeur.
      stopEvent: ({ event }) =>
        !(event.type.startsWith('drag') || event.type === 'drop') &&
        event.target instanceof Element &&
        !!event.target.closest('input, button, [role="listbox"]'),
    });
  },
});
