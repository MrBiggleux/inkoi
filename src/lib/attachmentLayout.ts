import { imageTypeOfId } from './attachmentId';
import { attachmentKind, extensionOf, isInlineImage, type AttachmentRef } from './attachments';
import type { LinkLayout } from './linkLayout';

/*
 * Disposition d'un bloc pièce jointe (`attachment`), sur le modèle des aperçus de lien
 * (`linkLayout.ts`), avec les mêmes mots :
 *
 * - `row` : une ligne, l'icône du type, le nom et la taille ;
 * - `card` : carte, la vignette du fichier (PDF, vidéo, image) au-dessus de son nom ;
 * - `player` : le fichier dans la page (lecteur PDF, son ou vidéo ; image).
 *
 * L'attribut `layout` vaut `null` pour un bloc d'avant ce choix : il garde l'allure qu'il avait (le
 * lecteur s'il en a un, sinon la ligne). Une valeur absente, inconnue ou impossible pour ce type de
 * fichier s'affiche de même, sans que rien ne soit réécrit.
 */

export const ATTACHMENT_LAYOUTS = [
  'row',
  'card',
  'player',
] as const satisfies readonly LinkLayout[];
export type AttachmentLayout = (typeof ATTACHMENT_LAYOUTS)[number];

type FileRef = Pick<AttachmentRef, 'id' | 'name' | 'mime'>;

/** Pièce jointe que portent les attributs d'un nœud (venus du document : rien n'est garanti). */
export function fileOf(attrs: Record<string, unknown>): AttachmentRef {
  const str = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    id: str(attrs.id),
    name: str(attrs.name),
    mime: str(attrs.mime),
    size: Number(attrs.size) || 0,
  };
}

/** Le fichier peut-il s'afficher dans la page : PDF, son, vidéo, ou image ? */
const hasPlayer = (file: FileRef) =>
  attachmentKind(file.mime, file.name, file.id) !== 'file' || isInlineImage(file);

/** Dispositions offertes pour un fichier : le lecteur seulement s'il en a un. */
export const attachmentLayoutsFor = (file: FileRef): readonly AttachmentLayout[] =>
  hasPlayer(file) ? ATTACHMENT_LAYOUTS : ATTACHMENT_LAYOUTS.filter((l) => l !== 'player');

/** Disposition affichée : la choisie si elle est connue et possible, sinon celle d'avant ce choix. */
export function attachmentLayoutOf(attrs: Record<string, unknown>): AttachmentLayout {
  const file = fileOf(attrs);
  return (
    attachmentLayoutsFor(file).find((layout) => layout === attrs.layout) ??
    (hasPlayer(file) ? 'player' : 'row')
  );
}

export type PreviewKind = 'pdf' | 'audio' | 'video' | 'image' | 'text';

/** Fichiers de texte, par extension : montrés tels quels, jamais interprétés (HTML compris). */
const TEXT = new Set(
  (
    'txt text md markdown mdx csv tsv json jsonl json5 yaml yml toml ini cfg conf env properties log ' +
    'xml html htm css scss less js mjs cjs jsx ts tsx vue svelte rs py rb go java kt swift c h cpp hpp ' +
    'cs fs php pl lua r sql graphql sh bash zsh ps1 bat cmd diff patch tex bib srt vtt ics vcf rst org'
  ).split(' '),
);

/**
 * Ce que la fenêtre d'aperçu sait montrer de ce fichier ; `null` : rien (bureautique, archives…).
 * Le texte passe avant la vidéo : un navigateur prend un fichier TypeScript (`.ts`) pour une vidéo.
 */
export function previewKindOf(file: FileRef): PreviewKind | null {
  // L'extension est celle du fichier enregistré ; un fichier sans extension se lit sur son type.
  const extension = extensionOf(file.id);
  if (extension ? TEXT.has(extension) : file.mime.startsWith('text/')) return 'text';
  if (imageTypeOfId(file.id)) return 'image';
  const kind = attachmentKind(file.mime, file.name, file.id);
  return kind === 'file' ? null : kind;
}

/**
 * Au-delà, la carte garde l'icône : un PDF est lu en entier pour en dessiner une page. La taille du
 * document évite un cadre vide ; c'est la taille réelle qui décide de lire (`pdfThumbnail.ts`).
 */
export const MAX_THUMBNAIL_PDF = 50 * 1024 * 1024;

/** Vignette de la carte : première page d'un PDF, image d'une vidéo, image elle-même. */
export function thumbKindOf(file: AttachmentRef): 'pdf' | 'video' | 'image' | null {
  const kind = previewKindOf(file);
  if (kind === 'pdf') return file.size <= MAX_THUMBNAIL_PDF ? kind : null;
  return kind === 'video' || kind === 'image' ? kind : null;
}
