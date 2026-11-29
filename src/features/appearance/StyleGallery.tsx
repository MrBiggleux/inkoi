import { ChevronRight } from 'lucide-react';
import { useMemo, useState, type CSSProperties } from 'react';
import {
  PAGE_ACCENTS,
  PAGE_BACKDROPS,
  PAGE_BACKGROUNDS,
  PAGE_TEXTS,
} from '@/features/theme/contentColors';
import { paletteInfo } from '@/features/theme/palettes';
import { FONT_STACKS } from '@/features/theme/tokens';
import { useSystemContrast } from '@/features/theme/useSystemContrast';
import { useT } from '@/i18n';
import { useThemeStore } from '@/store/theme';
import { galleryFor, type GalleryGroup } from './gallery';
import { useGalleryFamilies } from './galleryFamilies';
import {
  moodAttributes,
  sameLook,
  type LookPreset,
  type LookPresetId,
  type MoodTheme,
  type PageLook,
} from './model';
// En-têtes repliables : le modèle de l'onglet Infos (`.info-heading`, `.info-toggle`).
import '@/features/panels/panels.css';

/**
 * Galerie de styles (#315, ADR 0019 §4) : une vingtaine de préréglages complets rangés par famille,
 * ceux de saison en tête à leur période (`galleryFor`). Chaque style est une vignette (une petite
 * feuille sur son arrière-plan, avec sa police et son séparateur), appliquée en un clic ou au
 * clavier (Tab, puis Entrée ou Espace). Le style de la page est signalé (`aria-current`) et son
 * application annoncée au lecteur d'écran.
 */
export function StyleGallery({
  look,
  onApply,
}: {
  /** Apparence de la page ouverte : le style qui lui correspond est marqué comme appliqué. */
  look: PageLook;
  onApply: (look: PageLook) => void;
}) {
  const t = useT();
  // Astuce React : la date est lue une fois, à l'ouverture du panneau (initialiseur de `useState`),
  // jamais pendant un rendu, qui doit rester pur. Rouvrir le panneau suffit à passer au lendemain.
  const [today] = useState(() => new Date());
  const groups = useMemo(() => galleryFor(today), [today]);
  const closed = useGalleryFamilies((s) => s.closed);
  const [announce, setAnnounce] = useState('');

  const palette = useThemeStore((s) => s.theme.palette);
  const codeColors = useThemeStore((s) => s.theme.codeColors);
  const shadow = useThemeStore((s) => s.theme.shape.shadow);
  const { high } = useSystemContrast();
  const theme = useMemo(() => ({ palette, codeColors, shadow }), [palette, codeColors, shadow]);
  // Page ouverte assombrie par son ambiance : la coque qui la suit porte alors la famille sombre,
  // et une vignette qui suit le thème doit le redire pour ne pas la prendre de son conteneur.
  const pinned = Object.keys(moodAttributes(look, theme, high)).length > 0;

  const apply = (preset: LookPreset, name: string) => {
    onApply(preset.look);
    setAnnounce(t('panels.appearance.presets.applied', { name }));
  };

  return (
    <fieldset className="look-field look-gallery">
      <legend>{t('panels.appearance.presets.title')}</legend>
      {groups.map((group) => (
        <Family
          key={group.family}
          group={group}
          open={!closed[group.family]}
          look={look}
          theme={theme}
          highContrast={high}
          pinned={pinned}
          onApply={apply}
        />
      ))}
      <span className="sr-only" role="status">
        {announce}
      </span>
    </fieldset>
  );
}

/** Une famille : son titre est un bouton qui la replie, ses styles ne sont montés qu'ouverte. */
function Family({
  group,
  open,
  look,
  theme,
  highContrast,
  pinned,
  onApply,
}: {
  group: GalleryGroup;
  open: boolean;
  look: PageLook;
  theme: MoodTheme;
  highContrast: boolean;
  pinned: boolean;
  onApply: (preset: LookPreset, name: string) => void;
}) {
  const t = useT();
  const title = t(`panels.appearance.families.${group.family}`);
  const body = `look-family-${group.family}`;
  return (
    <section className="look-family">
      <h4 className="info-heading">
        <button
          type="button"
          className="info-toggle"
          aria-expanded={open}
          aria-controls={open ? body : undefined}
          onClick={() => useGalleryFamilies.getState().toggle(group.family)}
        >
          <ChevronRight size={14} aria-hidden />
          <span>{title}</span>
        </button>
      </h4>
      {open && (
        <div id={body} className="look-presets" role="group" aria-label={title}>
          {group.presets.map((preset) => (
            <Preset
              key={preset.id}
              preset={preset}
              applied={sameLook(look, preset.look)}
              theme={theme}
              highContrast={highContrast}
              pinned={pinned}
              onApply={onApply}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Vignette d'un style : l'arrière-plan en miniature, la feuille à sa couleur, « Aa » dans sa police
 * et à la couleur de son texte, puis son séparateur à la couleur de son accent. Un style toujours
 * sombre porte la famille et la palette qu'aura la page (`moodAttributes`) : la vignette montre ce
 * que la page montrera, sous un thème clair comme sous un thème sombre.
 */
function Preset({
  preset,
  applied,
  theme,
  highContrast,
  pinned,
  onApply,
}: {
  preset: LookPreset;
  applied: boolean;
  theme: MoodTheme;
  highContrast: boolean;
  pinned: boolean;
  onApply: (preset: LookPreset, name: string) => void;
}) {
  const t = useT();
  const look = preset.look;
  // Les styles de la galerie viennent de `LOOK_PRESETS` : leur identifiant nomme leur traduction.
  const name = t(`panels.appearance.presets.${preset.id as LookPresetId}`);
  // Couleurs du style en variables de la vignette, dans leurs deux variantes (`appearance.css`).
  const colors = {
    backdrop: PAGE_BACKDROPS.find((b) => b.id === look.backdrop),
    sheet: PAGE_BACKGROUNDS.find((b) => b.id === look.background),
    accent: PAGE_ACCENTS.find((a) => a.id === look.accent),
    text: PAGE_TEXTS.find((c) => c.id === look.text),
  };
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(colors)) {
    if (!value) continue;
    vars[`--p-${key}-light`] = value.light;
    vars[`--p-${key}-dark`] = value.dark;
  }
  if (look.font) vars['--p-font'] = FONT_STACKS[look.font];
  const mood = moodAttributes(look, theme, highContrast);
  const family =
    Object.keys(mood).length > 0
      ? mood
      : pinned
        ? { 'data-kind': paletteInfo(theme.palette).kind, 'data-palette': theme.palette }
        : null;
  return (
    <button
      type="button"
      className="look-preset"
      data-sheet={look.sheet ? 'on' : undefined}
      data-paper={look.paper}
      data-accent={look.accent}
      style={vars as CSSProperties}
      aria-label={t('panels.appearance.presets.apply', { name })}
      aria-current={applied ? 'true' : undefined}
      title={name}
      onClick={() => onApply(preset, name)}
    >
      <span className="look-preset-sample" aria-hidden {...family}>
        <span className="look-preset-sheet">
          <span className="look-preset-title">Aa</span>
          <span className="look-divider-sample" data-divider={look.divider ?? 'theme'} />
        </span>
      </span>
      <span className="look-preset-name">{name}</span>
    </button>
  );
}
