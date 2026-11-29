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
