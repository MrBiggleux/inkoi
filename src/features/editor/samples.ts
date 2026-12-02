import { artworkSvg, svgDataUrl } from '@/features/portfolio/samples';
import { doc, h, p, type TemplatePage } from '@/features/templates/builders';
import { TEXT_COLORS } from '@/features/theme/contentColors';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';

/** Couleur de contenu par son identifiant stable (le nom visible dépend de la langue). */
const ink = (id: (typeof TEXT_COLORS)[number]['id']) => TEXT_COLORS.find((c) => c.id === id)!.color;

/** Identifiant bien formé qu'aucune pièce jointe ne porte : montre l'état « image introuvable ». */
export const MISSING_SAMPLE_ATTACHMENT = '00000000-0000-4000-8000-000000000000.png';

/**
 * Page d'essai de la démo (ADR 0020) : le bloc image qui cite une pièce jointe, avec légende et
 * largeur, à sa taille réelle, puis absente de l'appareil ; et, pour comparer, une image restée
 * dans le contenu de la page. Les illustrations sont enregistrées en pièces jointes du moteur.
 */
export async function attachedImagesSample(): Promise<TemplatePage> {
  const lighthouse = artworkSvg(ink('orange'), ink('yellow'), 800, 500, 'sun');
  const waves = artworkSvg(ink('blue'), ink('green'), 480, 300, 'waves');
  const mosaic = artworkSvg(ink('purple'), ink('pink'), 480, 480, 'grid');
  const save = (svg: string, name: string) =>
    backend.saveAttachment(new Blob([svg], { type: 'image/svg+xml' }), name);
  const [first, second] = await Promise.all([
    save(lighthouse, 'phare.svg'),
    save(waves, 'vagues.svg'),
  ]);
  const image = (attrs: Record<string, unknown>) => ({ type: 'image', attrs });
  return {
    kind: 'document',
    title: t('samples.demo.images.title'),
    icon: '🖼️',
    content: doc(
      p(t('samples.demo.images.intro')),
      h(3, t('samples.demo.images.attached')),
      image({
        attachment: first,
        alt: t('samples.demo.images.attachedAlt'),
        caption: t('samples.demo.images.attachedCaption'),
        width: 60,
        ratio: 500 / 800,
      }),
      h(3, t('samples.demo.images.natural')),
      image({ attachment: second, alt: t('samples.demo.images.naturalAlt'), ratio: 300 / 480 }),
      h(3, t('samples.demo.images.missing')),
      image({
        attachment: MISSING_SAMPLE_ATTACHMENT,
        alt: t('samples.demo.images.missingAlt'),
        caption: t('samples.demo.images.missingCaption'),
        width: 60,
      }),
      h(3, t('samples.demo.images.inline')),
      image({
        src: svgDataUrl(mosaic),
        alt: t('samples.demo.images.inlineAlt'),
        caption: t('samples.demo.images.inlineCaption'),
        width: 60,
        ratio: 1,
      }),
      // La page ne finit pas sur une image : à l'ouverture, aucune n'est sélectionnée.
      p(t('samples.demo.images.outro')),
    ),
  };
}

/** Adresses de la page d'essai des liens : aucune n'est lue, l'aperçu est déjà dans la page. */
const SAMPLE_SITE = 'https://exemple.org/carnet-des-jardins';
const SAMPLE_VIDEO = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

/**
 * Page d'essai de la démo : un lien et une vidéo dans chaque disposition (ligne, petite carte,
 * carte, lecteur), un titre saisi, et un paragraphe fait d'un seul lien, à transformer en carte.
 * Les aperçus sont dans la page (`status: 'ready'`, textes du site dans `siteTitle` /
 * `siteDescription`, comme après un chargement) : rien ne se charge à l'ouverture.
 */
export function linkLayoutsSample(): TemplatePage {
  const site = {
    url: SAMPLE_SITE,
    status: 'ready',
    siteTitle: t('samples.demo.links.siteTitle'),
    siteDescription: t('samples.demo.links.siteDescription'),
    siteName: 'exemple.org',
    image: svgDataUrl(artworkSvg(ink('green'), ink('yellow'), 1200, 630, 'sun')),
    kind: 'website',
  };
  const video = {
    url: SAMPLE_VIDEO,
    status: 'ready',
    siteTitle: t('samples.demo.links.videoTitle'),
    siteDescription: t('samples.demo.links.videoDescription'),
    siteName: 'YouTube',
    image: svgDataUrl(artworkSvg(ink('blue'), ink('purple'), 1280, 720, 'waves')),
    kind: 'video',
  };
  const card = (attrs: Record<string, unknown>) => ({ type: 'linkPreview', attrs });
  const linked = (label: string, href: string) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: label, marks: [{ type: 'link', attrs: { href } }] }],
  });
  return {
    kind: 'document',
    title: t('samples.demo.links.title'),
    icon: '🔗',
    content: doc(
      p(t('samples.demo.links.intro')),
      h(3, t('samples.demo.links.row')),
      card({ ...site, layout: 'row' }),
      card({ ...video, layout: 'row' }),
      h(3, t('samples.demo.links.small')),
      card({ ...site, layout: 'small' }),
      card({ ...video, layout: 'small', title: t('samples.demo.links.ownTitle') }),
      h(3, t('samples.demo.links.card')),
      card({ ...site, layout: 'card' }),
      card({ ...video, layout: 'card' }),
      h(3, t('samples.demo.links.player')),
      card({ ...video, layout: 'player' }),
      h(3, t('samples.demo.links.inText')),
      linked(t('samples.demo.links.siteTitle'), SAMPLE_SITE),
      p(''),
    ),
  };
}
