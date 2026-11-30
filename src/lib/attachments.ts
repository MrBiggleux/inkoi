import { askConfirm } from '@/bestiaire/confirm';
import { currentLocale, t } from '@/i18n';
// Moteur chargé à la demande : les fonctions pures (type, taille) restent utilisables partout, exports compris.
const engine = () => import('./backend').then((m) => m.backend);

export type AttachmentKind = 'pdf' | 'audio' | 'video' | 'file';

/** Pièce jointe telle qu'enregistrée dans un document. */
export interface AttachmentRef {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/** Extension d'un nom ou d'un identifiant de pièce jointe, en minuscules (`''` sans point). */
export const extensionOf = (name: string) =>
  name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';

/**
 * Type d'affichage : lecteur PDF, audio ou vidéo intégré, ou simple carte de fichier.
 * `id` : identifiant du fichier enregistré, dont l'extension est celle du vrai fichier (le nom et
 * le type viennent du document, donc d'une archive importée). Un fichier qui n'est pas un PDF
 * n'est jamais affiché dans le cadre d'un PDF (le contenu HTML y serait exécuté).
 */
export function attachmentKind(mime: string, name: string, id?: string): AttachmentKind {
  const kind = claimedKind(mime, name);
  // Les lecteurs audio et vidéo n'exécutent rien : seul le cadre PDF demande le vrai type.
  return kind === 'pdf' && id !== undefined && extensionOf(id) !== 'pdf' ? 'file' : kind;
}

function claimedKind(mime: string, name: string): AttachmentKind {
  const extension = extensionOf(name);
  if (mime === 'application/pdf' || extension === 'pdf') return 'pdf';
  if (
    mime.startsWith('audio/') ||
    ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus'].includes(extension)
  )
    return 'audio';
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'mkv'].includes(extension))
    return 'video';
  return 'file';
}

/** Images matricielles que la page affiche (le SVG, qui peut porter du script, reste un fichier). */
const RASTER = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp']);

/**
 * Pièce jointe à montrer comme une image dans la page : une grande image importée (au-delà de ce
 * que le document intègre) reste un fichier à part, mais s'affiche. Le type est lu sur
 * l'extension du fichier enregistré (`id`), comme pour le PDF.
 */
export const isInlineImage = (ref: Pick<AttachmentRef, 'id' | 'mime'>) =>
  RASTER.has(extensionOf(ref.id)) && (ref.mime === '' || ref.mime.startsWith('image/'));

/** « 2,4 Mo », « 830 Ko »… (« 2.4 MB » en anglais). */
export function formatSize(bytes: number): string {
  const units = [
    t('common.units.b'),
    t('common.units.kb'),
    t('common.units.mb'),
    t('common.units.gb'),
  ];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toLocaleString(currentLocale(), { maximumFractionDigits: unit && value < 10 ? 1 : 0 })} ${units[unit]}`;
}

/**
 * Place sur le disque, en Mo et Go décimaux (« 18,8 Mo », « 1,2 Go ») : les unités des cartes
 * de Réglages › Données (versions, place sur le disque) et celles du Finder ou de l'Explorateur.
 */
export function formatDiskSize(bytes: number): string {
  const giga = bytes >= 1e9;
  return new Intl.NumberFormat(currentLocale(), {
    style: 'unit',
    unit: giga ? 'gigabyte' : 'megabyte',
    maximumFractionDigits: 1,
  }).format(bytes / (giga ? 1e9 : 1e6));
}

/**
 * Poids d'un fichier, dans les unités décimales de `formatDiskSize`, en ko sous 1 Mo (« 830 ko »,
 * « 2,4 Mo ») : une icône de 4 ko ne s'affiche pas « 0 Mo » (vue des pièces jointes, M2.2).
 */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1e6) return formatDiskSize(bytes);
  return new Intl.NumberFormat(currentLocale(), {
    style: 'unit',
    unit: 'kilobyte',
    maximumFractionDigits: bytes < 1e4 ? 1 : 0,
  }).format(bytes / 1e3);
}

export async function saveAttachment(file: File): Promise<AttachmentRef> {
  const id = await (await engine()).saveAttachment(file, file.name);
  return { id, name: file.name, mime: file.type, size: file.size };
}

export const attachmentUrl = async (id: string) => (await engine()).attachmentUrl(id);
/**
 * Extensions qu'un système lance comme programme ou script à l'ouverture (Windows, macOS, Linux).
 * Un fichier écrit par Inkoi ne porte pas la marque « venu d'Internet » : le système ne prévient pas.
 */
const EXECUTABLE = new Set([
  'exe',
  'msi',
  'msix',
  'appx',
  'bat',
  'cmd',
  'com',
  'scr',
  'pif',
  'cpl',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'wsf',
  'wsh',
  'hta',
  'lnk',
  'url',
  'appref-ms',
  'reg',
  'jar',
  'msc',
  'command',
  'app',
  'pkg',
  'dmg',
  'workflow',
  'scpt',
  'sh',
  'bash',
  'zsh',
  'run',
  'bin',
  'desktop',
  'appimage',
  'deb',
  'rpm',
  'py',
  'pl',
  'rb',
  'html',
  'htm',
  'svg',
  'xhtml',
  'mht',
]);

/**
 * Raison de demander confirmation avant d'ouvrir une pièce jointe avec l'application du système :
 * un programme ou un script, ou un fichier dont l'extension réelle n'est pas celle du nom
 * affiché (« Facture.pdf » qui serait un `.exe`). `null` : rien à signaler.
 */
export function openRisk(
  ref: Pick<AttachmentRef, 'id' | 'name'>,
): 'executable' | 'mismatch' | null {
  const real = extensionOf(ref.id);
  if (EXECUTABLE.has(real)) return 'executable';
  const shown = extensionOf(ref.name);
  if (shown && real && shown !== real && !(shown === 'jpeg' && real === 'jpg')) return 'mismatch';
  return null;
}

/** Ouvre une pièce jointe avec l'application du système, après confirmation si elle est risquée. */
export async function openAttachment(ref: AttachmentRef) {
  const risk = openRisk(ref);
  if (risk) {
    const real = extensionOf(ref.id) || '?';
    const ok = await askConfirm({
      title: t('editor.media.openRiskTitle'),
      message: t(`editor.media.openRisk.${risk}`, { name: ref.name, extension: `.${real}` }),
      confirmLabel: t('editor.media.openAnyway'),
      danger: true,
    });
    if (!ok) return;
  }
  return (await engine()).openAttachment(ref.id, ref.name);
}
