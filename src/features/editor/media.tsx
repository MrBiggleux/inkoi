import { Extension, mergeAttributes, Node, type Editor } from '@tiptap/core';
import { FileHandler } from '@tiptap/extension-file-handler';
import Image from '@tiptap/extension-image';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  ExternalLink,
  Eye,
  FileAudio,
  Files,
  FileText,
  FileVideo,
  ImageOff,
  ImagePlus,
  Link2,
  MoreHorizontal,
  Paperclip,
  ScrollText,
  Upload,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  attachmentKind,
  isInlineImage,
  attachmentUrl,
  extensionOf,
  formatSize,
  openAttachment,
  saveAttachment,
  type AttachmentRef,
} from '@/lib/attachments';
import {
  attachmentLayoutOf,
  attachmentLayoutsFor,
  fileOf,
  previewKindOf,
  thumbKindOf,
} from '@/lib/attachmentLayout';
import { isSafeImage } from '@/features/cover/covers';
import { pickImageFile } from '@/lib/files';
import { useAttachmentAddress } from '@/lib/useAttachmentUrl';
import { toast } from '@/store/toasts';
import { AudioPlayer } from '@/features/voice/AudioPlayer';
import { autoTranscribe, useTranscribeJob } from '@/features/voice/autoTranscribe';
import { AutoTranscribeStatus } from '@/features/voice/AutoTranscribeStatus';
import { VoiceRecorder } from '@/features/voice/VoiceRecorder';
import { TranscriptBlock } from '@/features/voice/transcript';
import { TranscribeDialog } from '@/features/voice/TranscribeDialog';
import { useWorkspace } from '@/store/workspace';
import { Modal } from '@/bestiaire/Modal';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';
import { saveAttachmentAs } from './attachmentFile';
import {
  ATTACHMENT_LAYOUT_ICONS,
  attachmentLayoutLabel,
  setAttachmentLayout,
} from './attachmentLayout';
import { AttachmentPreview } from './AttachmentPreview';
import { AttachmentThumb } from './AttachmentThumb';
import { placeOf } from './editorFreeze';
import { useOnScreen } from './useOnScreen';
import { imageClipboardPlugin } from './imageClipboard';
import { imageCoverAction } from './imageCover';
import {
  copyImageOf,
  imageMenuItems,
  openImageMenu,
  saveImageAs,
  type CoverBlock,
} from './imageMenu';
import { holdAnchor, imagePendingPlugin, lostMessage, takeAnchor } from './imagePending';
import { imageAttachment, imageDisplay } from './imageSource';
import { withBlockLook } from './blockLook';
import {
  addImage,
  keepsImagesInline,
  keepsImagesInlineNow,
  rememberAttachment,
} from './imageUpload';
import './media.css';
import { droppedFiles } from '@/lib/dragOrigin';
import { currentPageId } from './pageLinks';
import { describeError, t as translate, useT } from '@/i18n';

/**
 * Un fichier glissé sur une zone d'import est pour elle seule : ProseMirror ne doit pas
 * l'insérer une seconde fois à l'emplacement du dépôt.
 */
const stopDropZoneEvents = ({ event }: { event: Event }) =>
  /^(drag|drop)/.test(event.type) &&
  !!(event.target as HTMLElement | null)?.closest?.('.media-drop');

/**
 * Bloc image : en plus, la souris et le clavier dans un de ses champs (légende, adresse d'une
 * image en ligne) ou sur un de ses boutons (le menu de l'image) sont pour eux. Sans cela,
 * ProseMirror sélectionne le bloc au clic et reprend le focus : la saisie remplace alors le bloc
 * par le texte tapé, et Entrée sur le bouton irait au document.
 *
 * Le clic droit n'a pas de règle ici. React écoute sur le conteneur du portail de chaque bloc,
 * donc avant ProseMirror : le menu de l'image (`ImageView`, `onContextMenu`) annule l'évènement, et
 * ProseMirror ignore un évènement déjà annulé. Les menus de l'éditeur (sélection, orthographe) ne
 * s'ouvrent donc pas à sa place ; quand `ImageView` laisse passer le clic droit (image prise dans
 * une sélection plus large), ils le reçoivent.
 */
const stopImageEvents = ({ event }: { event: Event }) =>
  stopDropZoneEvents({ event }) ||
  (!/^(drag|drop)/.test(event.type) &&
    !!(event.target as HTMLElement | null)?.closest?.('input, textarea, button'));

/**
 * L'image sous `target` est-elle prise dans une sélection qui la dépasse (du texte et des blocs
 * autour d'elle) ? Le clic droit est alors pour la sélection (« Déplacer vers… », et la copie de
 * tout ce qui est sélectionné), pas pour l'image seule. Une image sélectionnée seule (flèches,
 * clic) garde son menu.
 */
function inWiderSelection(editor: Editor, target: Element | null): boolean {
  const { selection, doc } = editor.state;
  if (!target || selection.empty) return false;
  let found = -1;
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (found >= 0) return false;
    if (node.type.name !== 'image') return true;
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement && dom.contains(target)) found = pos;
    return false;
  });
  if (found < 0) return false;
  return !(selection instanceof NodeSelection && selection.from === found);
}

/** Fichiers venus du système (et non un bloc déplacé dans la page) ? */
const carriesFiles = (event: Event) =>
  !!(event as globalThis.DragEvent).dataTransfer?.types.includes('Files');

/**
 * Touches d'un champ du bloc image : elles ne remontent pas à l'application (raccourcis), sauf
 * Échap, qui ferme ce qui est ouvert où que soit le focus (docs/UI.md §4).
 */
const keepKeys = (event: { key: string; stopPropagation: () => void }) => {
  if (event.key !== 'Escape') event.stopPropagation();
};

const IMAGE_URL = /^https:\/\/\S+\.(png|jpe?g|gif|webp|avif|svg)(\?\S*)?$/i;

/** Adresse d'image collée seule : elle devient une image plutôt qu'un aperçu de lien. */
export const isImageUrl = (text: string) => IMAGE_URL.test(text.trim());

/** Ouvre le sélecteur de fichiers du système. */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Sélecteur du système, plusieurs fichiers à la fois (encart de fichiers, #295). */
function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Zone d'import commune aux images et aux fichiers : bouton, glisser-déposer et, pour les images, lien. */
function DropZone({
  kind,
  onFile,
  onUrl,
}: {
  kind: 'image' | 'file';
  onFile: (file: File) => void;
  onUrl?: (url: string) => void;
}) {
  const t = useT();
  const [dragging, setDragging] = useState(false);
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState('');
  const Icon = kind === 'image' ? ImagePlus : Paperclip;

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    // Fichier venu d'ailleurs seulement : une image tirée dans la fenêtre n'en est pas un.
    const [file] = droppedFiles(event.dataTransfer);
    if (file) onFile(file);
  };

  return (
    <div
      className={`media-drop${dragging ? ' dragging' : ''}`}
      contentEditable={false}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <Icon size={20} />
      {linking && onUrl ? (
        <form
          className="media-link"
          onSubmit={(e) => {
            e.preventDefault();
            if (isImageUrl(url) || /^https:\/\//.test(url.trim())) onUrl(url.trim());
            else toast(t('editor.media.needImageUrl'), 'error');
          }}
        >
          <input
            className="input"
            autoFocus
            placeholder="https://…/image.png"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={keepKeys}
          />
          <button className="btn small primary" type="submit">
            {t('editor.actions.insert')}
          </button>
        </form>
      ) : (
        <>
          <span className="media-drop-text">
            {kind === 'image' ? t('editor.media.dropImage') : t('editor.media.dropFile')}
          </span>
          <button
            className="btn small primary"
            onClick={async () => {
              const file = kind === 'image' ? await pickImageFile() : await pickFile('*/*');
              if (file) onFile(file);
            }}
          >
            <Upload size={13} />{' '}
            {kind === 'image' ? t('editor.media.import') : t('editor.media.chooseFile')}
          </button>
          {onUrl && (
            <button className="btn small ghost" onClick={() => setLinking(true)}>
              <Link2 size={13} /> {t('editor.media.link')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

// --- Images -------------------------------------------------------------------------------------

function ImageView({
  node,
  updateAttributes,
  selected,
  editor,
  getPos,
  decorations,
}: NodeViewProps) {
  const t = useT();
  const width = (node.attrs.width as number | null) ?? 100;
  const alt = (node.attrs.alt as string | null) ?? '';
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  // Légende en cours de saisie. Astuce React : le nœud ne revient au composant qu'au rendu
  // suivant ; un champ tenu par lui seul est remis un instant à l'ancienne valeur, et le curseur
  // saute en fin de champ à chaque frappe. Le champ garde donc sa valeur tant qu'il a le focus.
  const [caption, setCaption] = useState<string | null>(null);
  // Image en pièce jointe (ADR 0020) : son adresse vient du cache de la séance, sans requête à
  // chaque rendu. `unreadable` : adresse que le webview n'a pas pu lire (fichier absent du disque).
  const address = useAttachmentAddress(imageAttachment(node.attrs));
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const display = imageDisplay(node.attrs, address, !!address.url && unreadable === address.url);
  // Image collée dont la pièce jointe s'enregistre encore (`imagePending.ts`).
  const pending = decorations.some((decoration) => decoration.spec?.imagePending === true);
  // « Mettre en couverture » : seulement si l'éditeur a un hôte qui sait le faire (une page, le
  // contenu d'une ligne de base : `imageCover.ts`).
  const toCover = imageCoverAction(editor);
  // Bouton du menu de l'image, et aperçu en grand (`imageMenu.tsx`).
  const menuButton = useRef<HTMLButtonElement>(null);
  const [zoomed, setZoomed] = useState(false);

  /**
   * La commande qui avait le focus (bouton « Importer », champ d'adresse) disparaît avec la zone
   * d'import : il passe au bloc dans le document, pour ne pas retomber sur `<body>`.
   */
  const focusBlock = () => {
    const pos = getPos();
    if (typeof pos === 'number') editor.chain().setNodeSelection(pos).focus().run();
  };

  /**
   * Pendant un enregistrement, le focus va au texte qui suit le bloc, pas au bloc lui-même :
   * sélectionné, il serait remplacé par la première touche tapée, et l'image enregistrée ne
   * serait jamais citée. Sans texte après lui, le bloc garde la sélection.
   */
  const focusAfterBlock = () => {
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const { doc } = editor.state;
    const after = Selection.near(doc.resolve(Math.min(pos + node.nodeSize, doc.content.size)), 1);
    if (!(after instanceof TextSelection)) return focusBlock();
    editor
      .chain()
      .command(({ tr }) => !!tr.setSelection(after))
      .focus()
      .run();
  };

  /**
   * Image choisie ou déposée dans le bloc : préparée, enregistrée en pièce jointe, puis citée par
   * le nœud (ADR 0020 §2). Pendant ce temps le bloc reste, et un refus du moteur le laisse comme
   * il était, zone d'import comprise. Si le bloc n'est plus là à la fin (retiré, page fermée),
   * l'image enregistrée n'a nulle part où aller : c'est dit.
   */
  const load = async (file: File) => {
    if (!file.type.startsWith('image/')) return toast(t('editor.media.notImage'), 'error');
    focusAfterBlock();
    setBusy(true);
    try {
      const attached = await addImage(file, await keepsImagesInline(currentPageId(editor)));
      const pos = editor.isDestroyed ? undefined : getPos();
      const block = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
      if (block?.type.name === 'image' && !block.attrs.src && !block.attrs.attachment)
        updateAttributes(attached);
      else toast(lostMessage(file.name), 'error');
    } catch (error) {
      toast(t('editor.media.saveFailed', { error: describeError(error) }), 'error');
    } finally {
      setBusy(false);
    }
  };

  /** Poignée d'angle : la largeur suit la souris, en pourcentage de la colonne de texte. */
  const resize = (event: PointerEvent) => {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const container = frame.current?.parentElement?.getBoundingClientRect();
    const start = frame.current?.getBoundingClientRect();
    if (!container || !start) return;
    let latest = width;
    const move = (e: globalThis.PointerEvent) => {
      latest = Math.round(
        Math.min(
          100,
          Math.max(15, ((start.width + e.clientX - event.clientX) / container.width) * 100),
        ),
      );
      setDraft(latest);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      setDraft(null);
      updateAttributes({ width: latest >= 100 ? null : latest });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
  };

  if (display.state === 'empty' || (pending && display.state !== 'shown')) {
    return (
      <NodeViewWrapper className="media-block">
        {busy || pending ? (
          <div className="media-drop loading" role="status">
            {t('editor.media.preparingImage')}
          </div>
        ) : (
          <DropZone
            kind="image"
            onFile={load}
            onUrl={(url) => {
              focusBlock();
              updateAttributes({ src: url });
            }}
          />
        )}
      </NodeViewWrapper>
    );
  }

  const shown = display.state === 'shown' ? display : null;
  const sized = !!(draft ?? node.attrs.width);
  const attachment = imageAttachment(node.attrs);

  /** Le bloc tel qu'il est maintenant dans le document, s'il est toujours cette image. */
  const current = () => {
    const pos = editor.isDestroyed ? undefined : getPos();
    const block = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
    return block?.type.name === 'image' && typeof pos === 'number' ? { pos, block } : null;
  };

  /**
   * « Remplacer… » : une autre image prend la place de celle-ci, par le même chemin qu'un ajout
   * (pièce jointe, ou `data:` dans une entrée du journal). Légende et largeur restent ; l'ancien
   * fichier n'est pas touché. Si le bloc a changé pendant l'enregistrement (retiré, déjà
   * remplacé), la nouvelle image n'a nulle part où aller : c'est dit.
   */
  const replace = async () => {
    const before = current()?.block.attrs;
    const file = await pickImageFile();
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast(t('editor.media.notImage'), 'error');
    setBusy(true);
    try {
      const attached = await addImage(file, await keepsImagesInline(currentPageId(editor)));
      const now = current();
      // Page gelée entre-temps (image déplacée vers la couverture, allègement) : cet éditeur
      // va être remplacé par un neuf, qui ne verrait pas la nouvelle image. Elle n'est pas
      // posée, et c'est dit, comme pour un bloc qui a changé.
      const same =
        !!now &&
        editor.isEditable &&
        now.block.attrs.attachment === before?.attachment &&
        now.block.attrs.src === before?.src;
      if (same) updateAttributes(attached);
      else toast(lostMessage(file.name), 'error');
    } catch (error) {
      toast(t('editor.media.saveFailed', { error: describeError(error) }), 'error');
    } finally {
      setBusy(false);
    }
  };

  /** « Supprimer » : le bloc quitte le document ; le focus reste dans le texte (docs/UI.md §4). */
  const remove = () => {
    const now = current();
    if (!now) return;
    editor
      .chain()
      .deleteRange({ from: now.pos, to: now.pos + now.block.nodeSize })
      .focus()
      .run();
  };

  /**
   * Ce qui empêche l'image de devenir une couverture. Une image intégrée (`data:`) le peut : le
   * cœur la sort d'abord en pièce jointe, dans la même opération. Une adresse `http:` ne
   * s'afficherait pas en couverture, et une image introuvable ici n'a rien à y montrer.
   */
  const coverBlock = (): CoverBlock => {
    if (!shown) return 'missing';
    if (shown.from !== 'src') return null;
    if (/^http:/i.test(shown.src)) return 'http';
    // Entrée du journal : ses images restent intégrées (ADR 0020 §2), et le bandeau n'affiche
    // pas toute `data:` (`isSafeImage` : ni SVG ni BMP). Ailleurs, elle sort en pièce jointe.
    const embedded = /^data:/i.test(shown.src) && !isSafeImage(shown.src);
    return embedded && keepsImagesInlineNow(currentPageId(editor)) ? 'format' : null;
  };

  /** Entrées du menu, calculées à l'ouverture : l'éditeur a pu passer en lecture seule depuis. */
  const menuItems = () =>
    imageMenuItems(
      t,
      {
        editable: editor.isEditable && !busy,
        available: !!shown,
        cover: toCover ? coverBlock() : undefined,
      },
      {
        saveAs: () => shown && void saveImageAs(shown.src, alt, attachment),
        copy: () => shown && void copyImageOf(shown.src),
        zoom: () => setZoomed(true),
        replace: () => void replace(),
        toCover: () => {
          const pos = getPos();
          if (toCover && typeof pos === 'number' && editor.isEditable) toCover(pos);
        },
        remove,
      },
    );

  // Le menu : pas sur un bloc en cours d'envoi, ni pendant un redimensionnement (la largeur
  // s'affiche au même endroit), ni tant que l'adresse de la pièce jointe n'est pas connue.
  const withMenu = !pending && draft === null && display.state !== 'pending';
  return (
    <NodeViewWrapper className={`media-block image-block${selected ? ' selected' : ''}`}>
      {/* Sans largeur choisie, l'image garde sa taille réelle (sans dépasser la colonne). */}
      <figure
        ref={frame}
        className={`${sized ? 'sized' : ''}${shown ? '' : ' unavailable'}`.trim()}
        style={sized ? { width: `${draft ?? width}%` } : undefined}
        data-drag-handle
        // Clic droit : le menu de l'image, à la place de celui du webview. Un champ du bloc
        // (légende) garde le menu du système, avec ses commandes de texte.
        onContextMenu={(event) => {
          const target = event.target as HTMLElement;
          if (!withMenu || target.closest('input, textarea')) return;
          // Image prise dans une sélection plus large : le clic droit est pour la sélection.
          if (inWiderSelection(editor, target)) return;
          event.preventDefault();
          openImageMenu({ x: event.clientX, y: event.clientY }, menuItems(), {
            byKey: false,
            button: menuButton.current,
          });
        }}
      >
        {shown ? (
          <>
            <img
              src={shown.src}
              alt={alt}
              draggable={false}
              onError={shown.from === 'attachment' ? () => setUnreadable(shown.src) : undefined}
              onLoad={() => {
                // Affichée : la pièce jointe existe ici, une copie se recolle sans vérifier.
                const id = shown.from === 'attachment' ? attachment : null;
                if (id) rememberAttachment(id);
              }}
            />
            <span
              className="image-resizer"
              contentEditable={false}
              title={t('editor.media.resize')}
              onPointerDown={resize}
              onDoubleClick={() => updateAttributes({ width: null })}
            />
          </>
        ) : (
          // Pièce jointe pas encore lue (cadre vide, un instant) ou introuvable : le bloc reste,
          // avec son texte de remplacement et sa légende ; rien n'est retiré du document.
          <div
            className="image-missing"
            contentEditable={false}
            aria-busy={display.state === 'pending' || undefined}
          >
            {display.state === 'missing' && (
              <>
                <ImageOff size={18} aria-hidden />
                <span className="image-missing-text">
                  {t('editor.media.imageMissing')}
                  {alt && <span className="image-missing-alt">{alt}</span>}
                </span>
              </>
            )}
          </div>
        )}
        {withMenu && (
          // Un seul bouton, sur le modèle des actions d'une couverture (`.cover-actions`) : au
          // survol, sur l'image sélectionnée, quand il a le focus, et toujours au doigt.
          <div className="image-actions" contentEditable={false}>
            <button
              ref={menuButton}
              type="button"
              // Explicite : sans lui, Tab saute les boutons dans WebKit (WKWebView de macOS), et
              // le menu ne s'atteindrait pas au clavier.
              tabIndex={0}
              aria-haspopup="menu"
              aria-label={t('editor.media.menu.label')}
              title={t('editor.media.menu.label')}
              // `detail` vaut 0 pour un clic venu du clavier (Entrée, Espace, touche Menu sur
              // l'image sélectionnée) : le focus va alors à la première entrée.
              onClick={(event) =>
                openImageMenu(event.currentTarget, menuItems(), {
                  byKey: event.detail === 0,
                  button: event.currentTarget,
                })
              }
            >
              <MoreHorizontal size={15} aria-hidden />
            </button>
          </div>
        )}
        {draft !== null && (
          <span className="image-size">{t('editor.media.widthPercent', { value: draft })}</span>
        )}
        <input
          className={`image-caption${node.attrs.caption ? ' filled' : ''}`}
          contentEditable={false}
          value={caption ?? node.attrs.caption ?? ''}
          placeholder={t('editor.media.caption')}
          onChange={(e) => {
            setCaption(e.target.value);
            updateAttributes({ caption: e.target.value || null });
          }}
          onBlur={() => setCaption(null)}
          onKeyDown={keepKeys}
        />
      </figure>
      {/* Hors de la page : la fenêtre garde la typographie de l'application. Hors de la figure
          aussi : un clic droit dans l'aperçu n'est pas un clic droit sur le bloc. */}
      {zoomed &&
        shown &&
        createPortal(
          <Modal
            open
            onClose={() => setZoomed(false)}
            title={(node.attrs.caption as string | null) || alt || t('editor.media.menu.zoom')}
            className="image-zoom"
          >
            <div className="image-zoom-body">
              <img src={shown.src} alt={alt} draggable={false} />
            </div>
          </Modal>,
          document.body,
        )}
    </NodeViewWrapper>
  );
}

/**
 * Clavier d'une image ou d'une pièce jointe sélectionnée (flèches jusqu'à elle), dans tout éditeur
 * qui en affiche :
 * - **Tab** donne le focus à **son** bouton de menu, puis Entrée l'ouvre. Sans cela, Tab irait au
 *   premier élément du document qui prend le focus (le bouton d'une autre image, une case à
 *   cocher), ou décalerait l'élément de liste qui porte l'image ;
 * - **touche Menu** ou **Maj + F10** ouvre son menu, focus sur la première entrée ; à la
 *   fermeture, le focus revient au document, l'image toujours sélectionnée.
 */
const MediaKeys = Extension.create({
  name: 'mediaKeys',

  // Avant les raccourcis des listes (Tab y décale l'élément) et le menu de la sélection.
  priority: 1000,

  addKeyboardShortcuts() {
    // Bouton du menu, ou (`first`) premier bouton du bloc : le nom d'une pièce jointe ouvre son aperçu.
    const buttonOf = (editor: Editor, first = false) => {
      const { selection } = editor.state;
      if (
        !(selection instanceof NodeSelection) ||
        !['image', 'attachment'].includes(selection.node.type.name)
      )
        return null;
      const dom = editor.view.nodeDOM(selection.from);
      return dom instanceof HTMLElement
        ? dom.querySelector<HTMLButtonElement>(
            `.image-actions button, .attachment-menu${first ? ', button.attachment-name' : ''}`,
          )
        : null;
    };
    const openMenu = ({ editor }: { editor: Editor }) => {
      const button = buttonOf(editor);
      if (!button) return false;
      // Un clic sans pointeur : le bouton ouvre son menu « au clavier » (`ImageView`).
      button.click();
      return true;
    };
    return {
      Tab: ({ editor }) => {
        const button = buttonOf(editor, true);
        if (!button) return false;
        // Après l'évènement : dans un tableau, l'éditeur reprend le focus à la fin de son
        // traitement de la touche, et le bouton le perdrait aussitôt.
        setTimeout(() => button.isConnected && button.focus());
        return true;
      },
      ContextMenu: openMenu,
      'Shift-F10': openMenu,
    };
  },
});

/**
 * Image avec légende et largeur réglable. Elle cite une pièce jointe (`attachment`, ADR 0020) ou
 * porte une adresse dans `src` : `https:`, ou `data:` pour les images enregistrées dans le
 * document avant le lot M1.3, qui restent lues. Une image ajoutée à la main va toujours en pièce
 * jointe (`imageUpload.ts`, `imageClipboard.ts`). Règles de lecture : `imageSource.ts`.
 */
export const ImageBlock = Image.extend({
  draggable: true,

  addAttributes() {
    return {
      ...this.parent?.(),
      // Identifiant de la pièce jointe (`uuid.ext`). Gardé tel quel : sa forme est vérifiée à
      // l'usage (`imageAttachment`), jamais en réécrivant le document.
      attachment: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-attachment') || null,
        renderHTML: (attrs) =>
          attrs.attachment ? { 'data-attachment': attrs.attachment as string } : {},
      },
      caption: { default: null, parseHTML: (el) => el.getAttribute('data-caption') },
      width: { default: null, parseHTML: (el) => Number(el.getAttribute('data-width')) || null },
      // Hauteur / largeur de l'image d'origine : sert à la dimensionner dans les exports Word et PDF.
      ratio: { default: null },
    };
  },

  parseHTML() {
    // Une image en pièce jointe n'a pas de `src` : copier-coller et glisser d'un bloc entre deux
    // pages la reconnaissent à `data-attachment`.
    // Un bloc en attente de sa pièce jointe n'a encore ni l'un ni l'autre : coupé puis collé, il
    // se reconnaît à son repère (`data-block-id`), et son image le retrouve (`imagePending.ts`).
    return [
      ...(this.parent?.() ?? []),
      { tag: 'img[data-attachment]' },
      { tag: 'img[data-block-id]:not([src]):not([data-attachment])' },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'img',
      mergeAttributes(HTMLAttributes, {
        'data-caption': node.attrs.caption,
        'data-width': node.attrs.width,
      }),
    ];
  },

  addNodeView() {
    return withBlockLook(ReactNodeViewRenderer(ImageView, { stopEvent: stopImageEvents }));
  },

  addProseMirrorPlugins() {
    // Entrée du journal ou non : une réponse immédiate pour aiguiller un collage, et celle du
    // cœur, demandée dès l'ouverture de la page puis avant toute écriture de pièce jointe.
    const inline = {
      now: () => keepsImagesInlineNow(currentPageId(this.editor)),
      sure: () => keepsImagesInline(currentPageId(this.editor)),
    };
    return [...(this.parent?.() ?? []), imageClipboardPlugin(), imagePendingPlugin(inline)];
  },
}).configure({ inline: false, allowBase64: true });

// --- Pièces jointes -----------------------------------------------------------------------------

const KIND_ICON = { pdf: FileText, audio: FileAudio, video: FileVideo, file: Paperclip };

/**
 * Clavier dans une pièce jointe (boutons, lecteur) : les touches sont pour eux, pas pour ProseMirror,
 * qui ajouterait une ligne à Entrée sur un bouton. La souris reste à ProseMirror : un clic
 * sélectionne le bloc.
 */
const stopAttachmentEvents = ({ event }: { event: Event }) =>
  stopDropZoneEvents({ event }) ||
  (/^key/.test(event.type) &&
    !!(event.target as HTMLElement | null)?.closest?.('button, audio, video'));

function AttachmentView(props: NodeViewProps) {
  const { node, updateAttributes, selected, editor } = props;
  const t = useT();
  const box = boxPlace(props);
  const ref = node.attrs as AttachmentRef & { id: string | null };
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const job = useTranscribeJob(ref.id);
  const kind = ref.id ? attachmentKind(ref.mime, ref.name, ref.id) : 'file';
  const Icon = KIND_ICON[kind];

  const image = !!ref.id && isInlineImage(ref);
  // Disposition choisie (`@/lib/attachmentLayout`), ou celle d'avant ce choix.
  const layout = attachmentLayoutOf(node.attrs);
  const preview = useAttachmentPreview(props);
  // Lecteur PDF : il lit tout le fichier, et n'est donc monté que quand il arrive à l'écran, à la
  // hauteur qu'il aura (rien ne bouge). Il reste ensuite.
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const visible = useOnScreen(frame, !near && !box && layout === 'player' && kind === 'pdf');
  if (visible && !near) setNear(true);

  const player = layout === 'player';
  useEffect(() => {
    // Un son garde son lecteur dans chaque disposition : sa transcription le joue.
    if (!ref.id || (kind === 'file' && !image) || box || (!player && kind !== 'audio')) return;
    let cancelled = false;
    attachmentUrl(ref.id)
      .then((u) => !cancelled && setUrl(u))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [ref.id, kind, box, image, player]);

  if (box && ref.id) return <BoxedFile {...props} place={box} preview={preview} />;

  // Note vocale (#321) : le bloc enregistre, puis devient la pièce jointe du son.
  if (!ref.id && node.attrs.record) {
    return (
      <NodeViewWrapper className="media-block voice-block">
        <VoiceRecorder
          pageId={useWorkspace.getState().currentId}
          autoFocus
          onDone={(file) => {
            updateAttributes({ ...file, record: false });
            const place = placeOf(props.editor);
            if (place) autoTranscribe([{ ...place, attachmentId: file.id }]);
          }}
          onCancel={() => props.deleteNode()}
        />
      </NodeViewWrapper>
    );
  }

  if (!ref.id) {
    return (
      <NodeViewWrapper className="media-block">
        {busy ? (
          <div className="media-drop loading">{t('editor.media.saving')}</div>
        ) : (
          <DropZone
            kind="file"
            onFile={async (file) => {
              setBusy(true);
              try {
                updateAttributes(await saveAttachment(file));
              } catch (e) {
                toast(t('editor.media.saveFailed', { error: describeError(e) }), 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
      </NodeViewWrapper>
    );
  }

  // Ligne et carte : un clic n'importe où (hors des boutons) ouvre l'aperçu, s'il y en a un.
  const opens = !player && !!preview.open;
  const extension = extensionOf(ref.id) || extensionOf(ref.name);
  const menu = (
    <button
      type="button"
      tabIndex={0}
      className="icon-btn small attachment-menu"
      aria-haspopup="menu"
      aria-label={t('editor.media.fileMenu')}
      title={t('editor.media.fileMenu')}
      onClick={preview.openMenu}
    >
      <MoreHorizontal size={15} aria-hidden />
    </button>
  );
  return (
    <NodeViewWrapper
      className={`media-block attachment kind-${kind} layout-${layout}${selected ? ' selected' : ''}`}
      data-drag-handle
      data-attachment-id={ref.id}
    >
      <div
        className={opens ? 'attachment-summary opens' : 'attachment-summary'}
        contentEditable={false}
        onClick={(e) => {
          if (opens && !(e.target as HTMLElement).closest('button')) preview.open?.(e);
        }}
      >
        {layout === 'card' && <CardThumb key={ref.id} file={fileOf(node.attrs)} />}
        <div className="attachment-head">
          <span className="attachment-icon">
            <Icon size={16} />
          </span>
          <span className="attachment-label">
            {opens ? (
              <button
                type="button"
                // Explicite : sans lui, Tab saute les boutons dans WebKit (WKWebView de macOS).
                tabIndex={0}
                className="attachment-name"
                title={ref.name}
                aria-haspopup="dialog"
                onClick={preview.open}
              >
                {ref.name}
              </button>
            ) : (
              <span className="attachment-name" title={ref.name}>
                {ref.name}
              </span>
            )}
            <span className="attachment-meta">
              <span className="attachment-size">
                {layout === 'card' && extension && `${extension.toUpperCase()} · `}
                {formatSize(ref.size)}
              </span>
              {layout !== 'card' && menu}
            </span>
          </span>
          <span className="attachment-actions">
            {kind === 'audio' && editor.isEditable && (!job || job.state === 'failed') && (
              <button
                className="btn small ghost"
                title={t('voice.transcribe.action')}
                onClick={() => setTranscribing(true)}
              >
                <ScrollText size={13} /> <span>{t('voice.transcribe.action')}</span>
              </button>
            )}
            <button
              className="btn small ghost"
              title={t('editor.actions.open')}
              onClick={() =>
                void openAttachment(ref).catch((e) => toast(describeError(e), 'error'))
              }
            >
              <ExternalLink size={13} /> <span>{t('editor.actions.open')}</span>
            </button>
            {layout === 'card' && menu}
          </span>
        </div>
      </div>
      {(player || kind === 'audio') && error && (
        <p className="attachment-error">{t('editor.media.fileMissing')}</p>
      )}
      {kind === 'audio' && (
        <AutoTranscribeStatus
          attachmentId={ref.id}
          onClose={() => props.editor.commands.focus(null, { scrollIntoView: false })}
        />
      )}
      {player && url && image && (
        <img className="attachment-image" src={url} alt={ref.name} draggable={false} />
      )}
      {player && kind === 'pdf' && !error && (
        <div ref={frame} className="attachment-pdf">
          {url && near && <iframe src={url} title={ref.name} />}
        </div>
      )}
      {url && kind === 'audio' && (
        <AudioPlayer id={ref.id} url={url} name={ref.name} quiet={!player} />
      )}
      {/* Hors de la page : la fenêtre garde la typographie de l'application. */}
      {transcribing &&
        createPortal(
          <TranscribeDialog
            attachmentId={ref.id}
            name={ref.name}
            onClose={() => setTranscribing(false)}
            onDone={(transcript) => {
              // Sous le son, en un seul pas d'historique (un Annuler le retire).
              const at = props.getPos();
              if (typeof at !== 'number') return;
              props.editor
                .chain()
                .insertContentAt(at + node.nodeSize, {
                  type: 'transcript',
                  attrs: { attachmentId: ref.id, ...transcript },
                })
                .run();
            }}
          />,
          document.body,
        )}
      {player && url && kind === 'video' && (
        <video className="attachment-video" src={url} controls preload="metadata" />
      )}
      {preview.dialog}
    </NodeViewWrapper>
  );
}

/** Vignette de la carte ; rien quand le type n'en a pas, ou que le fichier ne se lit pas. */
function CardThumb({ file }: { file: AttachmentRef }) {
  const [failed, setFailed] = useState(false);
  const fail = useCallback(() => setFailed(true), []);
  return failed || !thumbKindOf(file) ? null : <AttachmentThumb file={file} onFail={fail} />;
}

interface FilePreview {
  open?: (event?: MouseEvent<HTMLElement>) => void;
  openMenu: (event: MouseEvent<HTMLElement>) => void;
  dialog: ReactNode;
}

/**
 * Aperçu en fenêtre et menu d'une pièce jointe. `open` est absent pour un type que la WebView ne
 * sait pas montrer. Le menu se calcule à son ouverture : l'éditeur a pu passer en lecture seule.
 */
function useAttachmentPreview({ node, editor, getPos }: NodeViewProps): FilePreview {
  const t = useT();
  // Fichier montré, tel qu'à l'ouverture : la fenêtre ne le relit pas à chaque rendu du bloc.
  const [shown, setShown] = useState<AttachmentRef | null>(null);
  const file = fileOf(node.attrs);
  const open = previewKindOf(file)
    ? (event?: MouseEvent<HTMLElement>) => {
        // Le focus revient au bloc à la fermeture : à l'éditeur, où le clic l'a sélectionné, ou à
        // son nom quand l'éditeur ne prend pas le focus (lecture seule).
        const active = document.activeElement;
        if (!active || active === document.body)
          event?.currentTarget
            .closest('[data-node-view-wrapper]')
            ?.querySelector('button')
            ?.focus({ preventScroll: true });
        setShown(file);
      }
    : undefined;
  const fail = (e: unknown) => toast(describeError(e), 'error');
  const openMenu = (event: MouseEvent<HTMLElement>) => {
    const current = attachmentLayoutOf(node.attrs);
    openImageMenu(
      event.currentTarget,
      [
        open && {
          label: t('editor.media.preview'),
          icon: <Eye size={15} />,
          onClick: () => open(),
        },
        {
          label: t('editor.actions.open'),
          icon: <ExternalLink size={15} />,
          onClick: () => void openAttachment(file).catch(fail),
        },
        {
          label: t('editor.media.menu.saveAs'),
          icon: <Download size={15} />,
          onClick: () => void saveAttachmentAs(file).catch(fail),
        },
        ...(editor.isEditable
          ? [
              `#${t('panels.format.linkLayout')}` as const,
              ...attachmentLayoutsFor(file).map((layout) => {
                const Icon = layout === current ? Check : ATTACHMENT_LAYOUT_ICONS[layout];
                return {
                  label: attachmentLayoutLabel(t, layout, file),
                  icon: <Icon size={15} />,
                  onClick: () => void setAttachmentLayout(editor, getPos(), layout),
                };
              }),
            ]
          : []),
      ],
      // `detail` vaut 0 pour un clic venu du clavier : le focus va à la première entrée.
      { byKey: event.detail === 0, button: event.currentTarget },
    );
  };
  const dialog = shown && (
    <AttachmentPreview file={shown} editor={editor} onClose={() => setShown(null)} />
  );
  return { open, openMenu, dialog };
}

/**
 * Fichier joint : en ligne, en carte, ou dans la page pour les PDF, sons, vidéos et images. Sans
 * choix, l'allure d'avant ce choix (`@/lib/attachmentLayout`).
 */
export const AttachmentBlock = Node.create({
  name: 'attachment',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      id: { default: null },
      name: { default: '' },
      mime: { default: '' },
      size: { default: 0 },
      // Bloc « Note vocale » encore vide : il montre l'enregistreur (#321).
      record: { default: false, rendered: false },
      // Disposition choisie (`@/lib/attachmentLayout`) ; `null` : celle d'avant ce choix.
      layout: { default: null },
    };
  },

  parseHTML: () => [
    {
      tag: 'div[data-attachment]',
      getAttrs: (el) => ({ id: el.getAttribute('data-attachment'), name: el.textContent ?? '' }),
    },
  ],

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-attachment': node.attrs.id }),
      node.attrs.name,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView, { stopEvent: stopAttachmentEvents });
  },
});

// --- Encart de fichiers (#295) ------------------------------------------------------------------

interface BoxPlace {
  index: number;
  count: number;
}

/** Place d'une pièce jointe dans son encart de fichiers, ou `null` si elle est seule dans la page. */
function boxPlace({ editor, getPos }: NodeViewProps): BoxPlace | null {
  const pos = getPos();
  if (typeof pos !== 'number') return null;
  const $pos = editor.state.doc.resolve(pos);
  if ($pos.parent.type.name !== 'fileBox') return null;
  return { index: $pos.index(), count: $pos.parent.childCount };
}

/**
 * Ligne d'un fichier dans un encart : aperçu, ouvrir, enregistrer sous, monter, descendre, retirer.
 * Toujours en ligne, quelle que soit la disposition choisie hors de l'encart : c'est une liste.
 */
function BoxedFile({
  node,
  editor,
  getPos,
  selected,
  place,
  preview,
}: NodeViewProps & { place: BoxPlace; preview: FilePreview }) {
  const t = useT();
  const ref = node.attrs as AttachmentRef;
  const kind = attachmentKind(ref.mime, ref.name, ref.id);
  const Icon = KIND_ICON[kind];

  /** Échange le fichier avec son voisin (`-1` : au-dessus, `1` : au-dessous). */
  const move = (step: -1 | 1) => {
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const { state } = editor;
    const $pos = state.doc.resolve(pos);
    const neighbour = $pos.parent.maybeChild($pos.index() + step);
    if (!neighbour) return;
    const tr = state.tr.delete(pos, pos + node.nodeSize);
    const target = step < 0 ? pos - neighbour.nodeSize : pos + neighbour.nodeSize;
    editor.view.dispatch(tr.insert(target, node));
  };
  const remove = () => {
    const pos = getPos();
    if (typeof pos === 'number')
      editor
        .chain()
        .deleteRange({ from: pos, to: pos + node.nodeSize })
        .run();
  };
  const fail = (e: unknown) => toast(describeError(e), 'error');

  return (
    <NodeViewWrapper className={`file-box-item${selected ? ' selected' : ''}`} data-drag-handle>
      <div className="file-box-row" contentEditable={false}>
        <span className="attachment-icon">
          <Icon size={16} />
        </span>
        <button
          className="file-box-name"
          title={t(preview.open ? 'editor.media.preview' : 'editor.actions.open')}
          onClick={preview.open ?? (() => void openAttachment(ref).catch(fail))}
        >
          {ref.name}
        </button>
        <span className="attachment-size">{formatSize(ref.size)}</span>
        <span className="file-box-actions">
          <button
            className="icon-btn"
            aria-label={t('editor.actions.open')}
            data-tip={t('editor.actions.open')}
            onClick={() => void openAttachment(ref).catch(fail)}
          >
            <ExternalLink size={15} />
          </button>
          <button
            className="icon-btn"
            aria-label={t('editor.media.fileBox.saveAs')}
            data-tip={t('editor.media.fileBox.saveAs')}
            onClick={() => void saveAttachmentAs(ref).catch(fail)}
          >
            <Download size={15} />
          </button>
          <button
            className="icon-btn"
            aria-label={t('editor.media.fileBox.moveUp')}
            data-tip={t('editor.media.fileBox.moveUp')}
            disabled={place.index === 0 || !editor.isEditable}
            onClick={() => move(-1)}
          >
            <ArrowUp size={15} />
          </button>
          <button
            className="icon-btn"
            aria-label={t('editor.media.fileBox.moveDown')}
            data-tip={t('editor.media.fileBox.moveDown')}
            disabled={place.index === place.count - 1 || !editor.isEditable}
            onClick={() => move(1)}
          >
            <ArrowDown size={15} />
          </button>
          <button
            className="icon-btn"
            aria-label={t('editor.media.fileBox.remove')}
            data-tip={t('editor.media.fileBox.remove')}
            disabled={!editor.isEditable}
            onClick={remove}
          >
            <X size={15} />
          </button>
        </span>
      </div>
      {/* Note vocale rangée ici pendant sa transcription automatique. */}
      {kind === 'audio' && (
        <AutoTranscribeStatus
          attachmentId={ref.id}
          onClose={() => editor.commands.focus(null, { scrollIntoView: false })}
        />
      )}
      {preview.dialog}
    </NodeViewWrapper>
  );
}

/**
 * Encart de fichiers : un titre facultatif, les fichiers rattachés (des nœuds `attachment`, que
 * la recherche, la synchronisation et les exports connaissent déjà) et une zone de dépôt qui
 * reste visible, même vide (#295).
 *
 * Astuce React : `NodeViewContent` est l'endroit où ProseMirror dessine les enfants du nœud (ici
 * les fichiers) ; le reste du composant est de l'interface « autour », comme un `<ng-content>`.
 */
function FileBoxView({ node, editor, getPos, updateAttributes, selected }: NodeViewProps) {
  const t = useT();
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = (node.attrs.title as string | null) ?? '';
  const editable = editor.isEditable;

  const add = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    const refs: AttachmentRef[] = [];
    for (const file of files) {
      try {
        refs.push(await saveAttachment(file));
      } catch (e) {
        toast(
          translate('editor.media.insertFailed', { name: file.name, error: describeError(e) }),
          'error',
        );
      }
    }
    setBusy(false);
    // Position relue après l'attente : la page a pu changer entre-temps.
    const pos = getPos();
    const box = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
    if (!refs.length || typeof pos !== 'number' || box?.type.name !== 'fileBox') return;
    editor
      .chain()
      .insertContentAt(
        pos + box.nodeSize - 1,
        refs.map((attrs) => ({ type: 'attachment', attrs })),
      )
      .run();
  };

  return (
    <NodeViewWrapper
      className={`file-box${selected ? ' selected' : ''}${dragging ? ' dragging' : ''}`}
      role="group"
      aria-label={title || t('editor.media.fileBox.label')}
      onDragOver={(e: DragEvent) => {
        if (!editable || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null))
          setDragging(false);
      }}
      onDrop={(e: DragEvent) => {
        if (!editable || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        setDragging(false);
        // Fichiers venus d'ailleurs seulement : une image tirée dans la fenêtre n'en est pas un.
        const dropped = droppedFiles(e.dataTransfer);
        if (dropped.length) void add(dropped);
      }}
    >
      <div className="file-box-head" contentEditable={false}>
        <Files size={16} aria-hidden />
        <input
          className="file-box-title"
          value={title}
          placeholder={t('editor.media.fileBox.titlePlaceholder')}
          aria-label={t('editor.media.fileBox.titlePlaceholder')}
          readOnly={!editable}
          onChange={(e) => updateAttributes({ title: e.target.value || null })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault();
              editor.commands.focus();
            }
          }}
        />
      </div>
      <NodeViewContent className="file-box-list" />
      {editable &&
        (busy ? (
          <div className="file-box-drop loading" contentEditable={false}>
            {t('editor.media.fileBox.saving')}
          </div>
        ) : (
          <div className="file-box-drop" contentEditable={false}>
            <Paperclip size={16} aria-hidden />
            <span className="media-drop-text">
              {node.childCount
                ? t('editor.media.fileBox.dropMore')
                : t('editor.media.fileBox.drop')}
            </span>
            <button className="btn small primary" onClick={() => void pickFiles().then(add)}>
              <Upload size={13} /> {t('editor.media.fileBox.choose')}
            </button>
          </div>
        ))}
    </NodeViewWrapper>
  );
}

export const FileBoxBlock = Node.create({
  name: 'fileBox',
  group: 'block',
  content: 'attachment*',
  isolating: true,
  draggable: true,

  addAttributes() {
    return {
      title: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-title') || null,
        renderHTML: (attrs) => (attrs.title ? { 'data-title': attrs.title } : {}),
      },
    };
  },

  parseHTML: () => [{ tag: 'div[data-file-box]' }],

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-file-box': '' }), 0];
  },

  addNodeView() {
    // Les fichiers du système déposés sur l'encart sont pour lui seul ; un fichier déplacé dans
    // la page (réordonner) reste à ProseMirror.
    return ReactNodeViewRenderer(FileBoxView, {
      stopEvent: ({ event }) =>
        stopDropZoneEvents({ event }) || (/^(drag|drop)/.test(event.type) && carriesFiles(event)),
    });
  },
});

// --- Collage et glisser-déposer de fichiers -----------------------------------------------------

/**
 * Insère des fichiers collés ou déposés. Tous vont en pièces jointes : une image est citée par un
 * bloc image (ADR 0020 §2), le reste par un bloc fichier. Rien n'entre dans le document tant que
 * les fichiers ne sont pas enregistrés ; un refus du moteur le dit et n'insère pas ce fichier.
 *
 * Les blocs entrent ensemble, dans l'ordre des fichiers et en un seul pas d'historique. Insérés
 * un à un, chacun remplaçait le précédent, resté sélectionné : de plusieurs fichiers collés à la
 * fois, seul le dernier restait.
 *
 * Ils entrent là où on les a collés ou déposés, pas là où se trouve la sélection à la fin de
 * l'enregistrement : l'emplacement est gardé tout de suite et suivi à travers ce qui se tape
 * entre-temps (`holdAnchor`). Un collage remplace la sélection au moment où il est fait. Si la
 * page a été fermée avant la fin, les fichiers enregistrés n'ont nulle part où aller : c'est dit.
 */
async function insertFiles(editor: Editor, files: File[], pos?: number) {
  const view = editor.view;
  const anchor = holdAnchor(view, pos);
  const start = editor.state.selection;
  const nodes: { type: string; attrs: object }[] = [];
  const saved: string[] = [];
  // Entrée du journal : ses images restent dans son contenu (ADR 0020 §2).
  const inline = await keepsImagesInline(currentPageId(editor));
  for (const file of files) {
    try {
      nodes.push(
        file.type.startsWith('image/')
          ? { type: 'image', attrs: await addImage(file, inline) }
          : { type: 'attachment', attrs: await saveAttachment(file) },
      );
      saved.push(file.name);
    } catch (e) {
      toast(
        translate('editor.media.insertFailed', { name: file.name, error: describeError(e) }),
        'error',
      );
    }
  }
  // Emplacement rendu dans tous les cas. La sélection n'a pas été touchée jusqu'ici : si rien n'a
  // pu être enregistré, rien n'a bougé.
  const at = editor.isDestroyed ? null : takeAnchor(view, anchor);
  if (at === null) {
    for (const name of saved) toast(lostMessage(name), 'error');
    return;
  }
  if (!nodes.length) return;
  // Sélection restée où elle était au collage : le curseur suit ce qui entre, comme pour tout
  // collage. Sinon on écrit ailleurs : ni la sélection ni le focus ne bougent.
  const still = editor.state.selection.eq(start);
  (still ? editor.chain().focus() : editor.chain())
    .insertContentAt(at.to > at.from ? at : at.from, nodes, { updateSelection: still })
    .run();
}

export const FileDrop = FileHandler.configure({
  consumePasteEvent: true,
  onPaste: (editor, files) => void insertFiles(editor, files),
  onDrop: (editor, files, pos) => void insertFiles(editor, files, pos),
});

export const mediaExtensions = [
  ImageBlock,
  MediaKeys,
  AttachmentBlock,
  FileBoxBlock,
  FileDrop,
  TranscriptBlock,
];
