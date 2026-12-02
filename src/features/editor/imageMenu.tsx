import { Copy, Download, ImageUp, Maximize2, PanelTop, Trash2 } from 'lucide-react';
import { useMenu, type MenuItem } from '@/bestiaire/contextMenu';
import { describeError, t as translate, type Translate } from '@/i18n';
import { extensionOf } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { ClipboardUnavailable, copyImage } from '@/lib/imageCopy';
import { toast } from '@/store/toasts';

/*
 * Menu d'une image de document (demande du 1er décembre 2026) : un seul bouton « plus » sur
 * l'image, le clic droit et la touche Menu ouvrent le même menu du kit (`bestiaire/Menu.tsx`).
 *
 * - « Enregistrer sous… », « Copier l'image » et « Ouvrir en grand » ne modifient rien : ce sont
 *   les seules entrées d'un éditeur en lecture seule (page verrouillée, version d'avant, gel).
 *   Elles ont besoin de l'image : introuvable sur l'appareil, elles sont éteintes.
 * - « Remplacer… », « Mettre en couverture » et « Supprimer » modifient le document.
 * - « Mettre en couverture » n'existe que si l'éditeur a un hôte qui sait le faire
 *   (`imageCover.ts` : une page, la fiche d'une ligne). Une image qui ne peut pas devenir une
 *   couverture (adresse `http:`, image introuvable, format que le bandeau n'affiche pas dans une
 *   entrée du journal) garde l'entrée, éteinte, avec sa raison : elle ne disparaît pas en silence.
 *
 * Les entrées se calculent à l'ouverture du menu, pas au rendu du bloc : le bloc n'est pas
 * redessiné quand l'éditeur passe en lecture seule.
 */

/** Pourquoi une image ne peut pas devenir une couverture ; `null` : elle le peut. */
export type CoverBlock = 'http' | 'missing' | 'format' | null;

/** Ce que le menu sait de l'image au moment où il s'ouvre. */
export interface ImageMenuState {
  /** L'éditeur accepte les modifications. */
  editable: boolean;
  /** L'image est lisible sur cet appareil (elle s'affiche). */
  available: boolean;
  /** « Mettre en couverture » : `undefined` sans hôte, sinon ce qui l'empêche (`null` : rien). */
  cover?: CoverBlock;
}

export interface ImageMenuActions {
  saveAs: () => void;
  copy: () => void;
  zoom: () => void;
  replace: () => void;
  toCover: () => void;
  remove: () => void;
}

/** Entrées du menu d'une image, dans l'ordre affiché. */
export function imageMenuItems(
  t: Translate,
  state: ImageMenuState,
  actions: ImageMenuActions,
): MenuItem[] {
  const needsFile = !state.available;
  const blocked = state.cover ?? null;
  return [
    {
      label: t('editor.media.menu.saveAs'),
      icon: <Download size={15} />,
      disabled: needsFile,
      onClick: actions.saveAs,
    },
    {
      label: t('editor.media.menu.copy'),
      icon: <Copy size={15} />,
      disabled: needsFile,
      onClick: actions.copy,
    },
    {
      label: t('editor.media.menu.zoom'),
      icon: <Maximize2 size={15} />,
      disabled: needsFile,
      onClick: actions.zoom,
    },
    state.editable && '-',
    state.editable && {
      label: t('editor.media.menu.replace'),
      icon: <ImageUp size={15} />,
      onClick: actions.replace,
    },
    state.editable &&
      state.cover !== undefined && {
        label: blocked
          ? t('editor.media.menu.toCoverBlocked', {
              reason: t(`editor.media.menu.coverBlock.${blocked}`),
            })
          : t('editor.media.toCover'),
        icon: <PanelTop size={15} />,
        disabled: !!blocked,
        onClick: actions.toCover,
      },
    state.editable && '-',
    state.editable && {
      label: t('editor.media.menu.remove'),
      icon: <Trash2 size={15} />,
      danger: true,
      onClick: actions.remove,
    },
  ];
}

/**
 * Ouvre le menu d'une image.
 *
 * - `at` : le bouton « plus » (menu posé dessous) ou la position du clic droit.
 * - `byKey` : ouvert au clavier, le focus va à la première entrée.
 * - Le focus revient d'où il vient (docs/UI.md §4) : à l'élément qui l'avait (le document, quand
 *   l'image y est sélectionnée), sinon au bouton de l'image. Jamais à `<body>` : sans cela, un
 *   clic droit dans un éditeur qui n'avait pas le focus le laisserait nulle part à la fermeture.
 */
export function openImageMenu(
  at: HTMLElement | { x: number; y: number },
  items: MenuItem[],
  { byKey, button }: { byKey: boolean; button: HTMLElement | null },
) {
  const active = document.activeElement;
  const origin = active instanceof HTMLElement && active !== document.body ? active : button;
  const rect = at instanceof HTMLElement ? at.getBoundingClientRect() : null;
  useMenu.getState().show({
    x: rect ? rect.left : (at as { x: number }).x,
    y: rect ? rect.bottom + 4 : (at as { y: number }).y,
    items,
    focusFirst: byKey,
    returnFocus: origin,
  });
}

// --- Actions qui lisent le fichier ---------------------------------------------------------------

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
};

/**
 * Nom proposé pour « Enregistrer sous… » : le texte de remplacement de l'image (le nom du fichier
 * d'origine, sans son extension), sinon « image », avec l'extension du fichier enregistré (celle
 * de la pièce jointe, sinon celle du type lu). Sans caractère qu'un système de fichiers refuse.
 */
export function imageFileName(
  alt: string | null | undefined,
  attachment: string | null,
  type: string,
): string {
  const base =
    (alt ?? '')
      // Séparateurs de chemin et caractères refusés sous Windows, caractères de contrôle.
      .replace(/[\\/:*?"<>|]/g, ' ')
      .replace(/\p{Cc}/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
      .replace(/[. ]+$/, '') || translate('exporting.image');
  const extension = (attachment && extensionOf(attachment)) || EXTENSIONS[type] || 'png';
  return `${base}.${extension}`;
}

/**
 * Octets de l'image affichée, lus par son adresse : `asset:` d'une pièce jointe, `data:`, ou
 * adresse `https:` (qui peut refuser la lecture depuis l'application : l'échec est alors dit).
 */
async function readImage(src: string): Promise<Blob> {
  const response = await fetch(src);
  if (!response.ok) throw new Error(translate('editor.media.menu.unreadable'));
  return response.blob();
}

/** L'image lue, ou l'erreur « illisible » traduite (un échec réseau n'a pas de message utile). */
const readOrExplain = (src: string) =>
  readImage(src).catch(() => {
    throw new Error(translate('editor.media.menu.unreadable'));
  });

/** « Enregistrer sous… » : boîte de dialogue du système, comme pour un fichier joint. */
export async function saveImageAs(src: string, alt: string | null, attachment: string | null) {
  try {
    const blob = await readOrExplain(src);
    await backend.saveFile(imageFileName(alt, attachment, blob.type), blob);
  } catch (error) {
    toast(translate('editor.media.menu.saveFailed', { error: describeError(error) }), 'error');
  }
}

/** « Copier l'image » : dans le presse-papiers du système (`lib/imageCopy.ts`). */
export async function copyImageOf(src: string) {
  try {
    // L'écriture est demandée tout de suite, dans le geste : la lecture lui est donnée en promesse.
    await copyImage(readOrExplain(src));
    toast(translate('editor.media.menu.copied'), 'success');
  } catch (error) {
    toast(
      error instanceof ClipboardUnavailable
        ? translate('editor.media.menu.copyUnavailable')
        : translate('editor.media.menu.copyFailed', { error: describeError(error) }),
      'error',
    );
  }
}
