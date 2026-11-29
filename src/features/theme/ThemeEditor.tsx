import { exportPack, importAppearance } from './packActions';
import { PersonalThemes } from './PersonalThemes';
import { useState } from 'react';
import { Check, Download, Package, PanelLeft, PanelRight, RotateCcw, Upload } from 'lucide-react';
import { ColorField, DEFAULT_SWATCHES } from '@/components/ColorPicker';
import { Setting, Switch } from '@/components/ui';
import { useLocale, useT } from '@/i18n';
import { saveFile } from '@/lib/files';
import { placeSidebar, resizeSidebar, sidebarSideOf, useLayout } from '@/store/layout';
import { useSounds } from '@/store/sounds';
import { useThemeStore } from '@/store/theme';
import { toast } from '@/store/toasts';
import { CODE_COLORS, paletteInfo, PALETTES, type CodeColorsId } from './palettes';
import { ContrastPanel } from './ContrastPanel';
import { effectiveColors, paletteColors } from './probe';
import {
  clampUiScale,
  COLOR_KEYS,
  FONT_STACKS,
  PRESETS,
  SIDEBAR_WIDTH,
  type FontStack,
  type SyntaxColors,
  type Theme,
  UI_SCALES,
} from './tokens';
import { Select } from '@/bestiaire/Select';
import { shortcutText } from '@/lib/shortcuts';

/** Couleurs du code, dans l'ordre ; leur nom est `appearance.code.syntax.<clé>`. */
const SYNTAX_KEYS: (keyof SyntaxColors)[] = [
  'keyword',
  'string',
  'number',
  'comment',
  'type',
  'function',
  'property',
  'constant',
  'link',
];

/**
 * Petit extrait de code pour juger la coloration syntaxique : couleurs lues dans les variables
 * `--syn-*` du document (palette, coloration choisie et couleurs personnalisées).
 */
function SyntaxPreview() {
  const t = useT();
  const c = (key: keyof SyntaxColors, text: string) => (
    <span style={{ color: `var(--syn-${key})` }}>{text}</span>
  );
  return (
    <pre className="syntax-preview">
      {c('comment', t('appearance.code.sampleComment'))}
      {'\n'}
      {c('keyword', 'export function ')}
      {c('function', 'total')}
      {'(lignes: '}
      {c('type', 'Ligne')}
      {'[]) {\n  '}
      {c('keyword', 'const ')}
      {'taux = '}
      {c('number', '0.2')}
      {', devise = '}
      {c('string', '"EUR"')}
      {';\n  '}
      {c('keyword', 'return ')}
      {'lignes.'}
      {c('function', 'reduce')}
      {'((s, l) => s + l.'}
      {c('property', 'montant')}
      {', '}
      {c('constant', '0')}
      {');\n}'}
    </pre>
  );
}

/** Nuancier : les accents du thème actuel et des palettes, puis la palette par défaut. */
function swatchesFor(theme: Theme): string[] {
  const all = [
    effectiveColors(theme).colors.accent,
    ...PALETTES.map((p) => paletteColors(p.id).colors.accent),
    ...DEFAULT_SWATCHES,
  ];
  return [...new Set(all.filter((c) => c.startsWith('#')).map((c) => c.toLowerCase()))].slice(
    0,
    18,
  );
}

function Range(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <span className="range">
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <output>
        {props.value}
        {props.unit}
      </output>
    </span>
  );
}

function FontSelect({ value, onChange }: { value: FontStack; onChange: (f: FontStack) => void }) {
  const t = useT();
  return (
    <Select
      value={value}
      onChange={onChange}
      options={(Object.keys(FONT_STACKS) as FontStack[]).map((f) => ({
        value: f,
        label: t(`appearance.typography.fonts.${f}`),
        // Aperçu dans la police elle-même (#90).
        icon: (
          <span className="font-sample" style={{ fontFamily: FONT_STACKS[f] }} aria-hidden>
            Aa
          </span>
        ),
      }))}
    />
  );
}

/**
 * Aperçu d'un préréglage : il porte les attributs de sa palette, ses couleurs viennent donc
 * de styles/themes.css comme pour l'application entière.
 */
function PresetCard({
  preset,
  active,
  onSelect,
}: {
  preset: Theme;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      className={`preset${active ? ' active' : ''}`}
      onClick={onSelect}
      data-palette={preset.palette}
      data-kind={paletteInfo(preset.palette).kind}
      aria-pressed={active}
    >
      <span className="preset-window" style={{ borderRadius: preset.shape.radius / 2 }}>
        <span className="preset-side" />
        <span className="preset-lines">
          <span className="preset-line-text" style={{ width: '55%' }} />
          <span className="preset-code">
            <span style={{ background: 'var(--syn-keyword)', width: '22%' }} />
            <span style={{ background: 'var(--syn-function)', width: '40%' }} />
          </span>
          <span className="preset-code">
            <span style={{ background: 'var(--syn-property)', width: '30%' }} />
            <span style={{ background: 'var(--syn-string)', width: '35%' }} />
          </span>
          <span className="preset-line-accent" style={{ width: '30%' }} />
        </span>
      </span>
      <span
        className="preset-name"
        style={{ fontFamily: FONT_STACKS[preset.typography.contentFont] }}
      >
        {preset.name}
        {active && <Check size={13} />}
      </span>
    </button>
  );
}

export function ThemeEditor() {
  const t = useT();
  const locale = useLocale();
  const {
    theme,
    setTheme,
    applyPreset,
    followSystem,
    setFollowSystem,
    systemContrast,
    setSystemContrast,
    followPage,
    setFollowPage,
    formatBar,
    setFormatBar,
  } = useThemeStore();
  const shown = effectiveColors(theme);
  // Mode avancé : l'éditeur de couleurs et ses contrastes. Ouvert d'office pour un thème qui a
  // déjà des couleurs à lui.
  const [advanced, setAdvanced] = useState(() => !!theme.colors);
  // Astuce React : un thème importé avec ses couleurs ouvre le mode avancé. L'état est ajusté
  // pendant le rendu, quand la valeur suivie change (« adjusting state on prop change »), sans
  // `useEffect` ni rendu supplémentaire à l'écran.
  const hasColors = !!theme.colors;
  const [hadColors, setHadColors] = useState(hasColors);
  if (hasColors !== hadColors) {
    setHadColors(hasColors);
    if (hasColors) setAdvanced(true);
  }

  /**
   * Modifie une section du thème ; un préréglage modifié devient un thème personnel,
   * sauf pour la disposition et la coloration du code, qui n'en changent pas l'apparence.
   */
  function patch<K extends keyof Theme>(section: K, value: Partial<Theme[K]> | Theme[K]) {
    setTheme((prev) => {
      const isPreset =
        section !== 'layout' && section !== 'codeColors' && PRESETS.some((p) => p.id === prev.id);
      const current = prev[section];
      const next = typeof current === 'object' ? { ...current, ...(value as object) } : value;
      return {
        ...prev,
        ...(isPreset && {
          id: 'custom',
          name: t('appearance.themes.customOf', { name: prev.name }),
        }),
        [section]: next,
      };
    });
  }

  const exportTheme = async () => {
    const blob = new Blob([JSON.stringify(theme, null, 2)], { type: 'application/json' });
    const name = `${theme.name.replace(/\W+/g, '-').toLowerCase() || 'theme'}.inkoi-theme.json`;
    if (await saveFile(name, blob)) toast(t('appearance.themes.exported'), 'success');
  };

  const { typography, shape, motion, layout } = theme;
  const sounds = useSounds((s) => s.enabled);
  // Barre latérale : lue dans la disposition des panneaux (#82), qui fait foi.
  const sidebarSide = useLayout((s) => sidebarSideOf(s.docking));
  const sidebarWidth = useLayout((s) => s.sizes[sidebarSideOf(s.docking)]);

  return (
    <div className="theme-editor">
      <section className="section">
        <h3>{t('appearance.themes.title')}</h3>
        <p className="hint">{t('appearance.themes.hint')}</p>
        <div className="presets">
          {PRESETS.filter((p) => !paletteInfo(p.palette).highContrast).map((preset) => (
            <PresetCard
              key={preset.id}
              preset={preset}
              active={theme.id === preset.id}
              onSelect={() => applyPreset(preset)}
            />
          ))}
        </div>
        <p className="preset-group">{t('appearance.themes.highContrast')}</p>
        <div className="presets">
          {PRESETS.filter((p) => paletteInfo(p.palette).highContrast).map((preset) => (
            <PresetCard
              key={preset.id}
              preset={preset}
              active={theme.id === preset.id}
              onSelect={() => applyPreset(preset)}
            />
          ))}
        </div>
        <Setting
          title={t('appearance.themes.followSystem')}
          desc={t('appearance.themes.followSystemDesc')}
        >
          <Switch on={followSystem} onChange={setFollowSystem} />
        </Setting>
        <Setting
          title={t('appearance.themes.followContrast')}
          desc={t('appearance.themes.followContrastDesc')}
        >
          <Switch on={systemContrast} onChange={setSystemContrast} />
        </Setting>
        {/* Coque immersive (ADR 0019) : réglage de l'application, hors du thème. */}
        <Setting
          title={t('appearance.themes.followPage')}
          desc={t('appearance.themes.followPageDesc')}
        >
          <Switch
            on={followPage}
            label={t('appearance.themes.followPage')}
            onChange={setFollowPage}
          />
        </Setting>
        {/* Barre de mise en forme (ADR 0019 §2) : masquée par défaut, rétablie ici ou par la palette. */}
        <Setting
          title={t('appearance.themes.formatBar')}
          desc={t('appearance.themes.formatBarDesc')}
        >
          <Switch on={formatBar} label={t('appearance.themes.formatBar')} onChange={setFormatBar} />
        </Setting>
        <Setting title={t('appearance.themes.share')} desc={t('appearance.themes.shareDesc')}>
          <div className="row">
            <button className="btn small" onClick={exportTheme}>
              <Download size={13} /> {t('appearance.themes.export')}
            </button>
            <button className="btn small" onClick={() => void exportPack()}>
              <Package size={13} /> {t('appearance.packs.export')}
            </button>
            <button className="btn small" onClick={() => void importAppearance()}>
              <Upload size={13} /> {t('appearance.packs.import')}
            </button>
          </div>
        </Setting>
      </section>

      <section className="section">
        <h3>{t('appearance.personal.title')}</h3>
        <p className="hint">{t('appearance.personal.hint')}</p>
        <PersonalThemes />
      </section>

      <section className="section">
        <h3>{t('appearance.colors.title')}</h3>
        <p className="hint">{t('appearance.colors.hint')}</p>
        <Setting title={t('appearance.colors.advanced')} desc={t('appearance.colors.advancedDesc')}>
          <Switch on={advanced} onChange={setAdvanced} />
        </Setting>
        {advanced && (
          <>
            <div className="color-grid">
              {COLOR_KEYS.map((key) => (
                <ColorField
                  key={key}
                  label={t(`appearance.colors.names.${key}`)}
                  value={shown.colors[key]}
                  // Toutes les couleurs acceptent la transparence (sélection, survol, bordures…).
                  alpha
                  swatches={swatchesFor(theme)}
                  onChange={(value) => patch('colors', { [key]: value })}
                />
              ))}
            </div>
            {theme.colors && (
              <Setting
                title={t('appearance.colors.paletteColors')}
                desc={t('appearance.colors.paletteColorsDesc')}
              >
                <button
                  className="btn small"
                  onClick={() => setTheme(({ colors: _colors, ...rest }) => rest)}
                >
                  <RotateCcw size={13} /> {t('appearance.colors.reset')}
                </button>
              </Setting>
            )}
            <h4 className="contrast-title">{t('appearance.contrast.title')}</h4>
            <ContrastPanel colors={shown.colors} />
          </>
        )}
      </section>

      <section className="section">
        <h3>{t('appearance.code.title')}</h3>
        <p className="hint">{t('appearance.code.hint')}</p>
        <div className="code-colors" role="radiogroup" aria-label={t('appearance.code.title')}>
          {CODE_COLORS.map((option) => (
            <button
              key={option.id}
              role="radio"
              aria-checked={theme.codeColors === option.id}
              className={`chip${theme.codeColors === option.id ? ' on' : ''}`}
              onClick={() => patch('codeColors', option.id as CodeColorsId)}
            >
              {option.name}
            </button>
          ))}
        </div>
        <SyntaxPreview />
        <div className="color-grid">
          {SYNTAX_KEYS.map((key) => (
            <ColorField
              key={key}
              label={t(`appearance.code.syntax.${key}`)}
              value={shown.syntax[key]}
              swatches={swatchesFor(theme)}
              onChange={(value) => patch('syntax', { [key]: value })}
            />
          ))}
        </div>
      </section>

      <section className="section">
        <h3>{t('appearance.typography.title')}</h3>
        <Setting
          title={t('appearance.typography.uiScale')}
          desc={t('appearance.typography.uiScaleDesc', {
            keys: `${shortcutText('uiLarger', t)} / ${shortcutText('uiSmaller', t)}`,
            reset: shortcutText('uiReset', t),
          })}
        >
          <Select
            className="setting-select"
            aria-label={t('appearance.typography.uiScale')}
            value={String(clampUiScale(layout.uiScale))}
            options={UI_SCALES.map((scale) => ({
              value: String(scale),
              label: scale.toLocaleString(locale, { style: 'percent' }),
            }))}
            // La taille de l'interface ne change pas l'apparence du thème : pas de « (perso) ».
            onChange={(value) => patch('layout', { uiScale: Number(value) })}
          />
        </Setting>
        <Setting title={t('appearance.typography.uiFont')}>
          <FontSelect
            value={typography.uiFont}
            onChange={(v) => patch('typography', { uiFont: v })}
          />
        </Setting>
        <Setting title={t('appearance.typography.contentFont')}>
          <FontSelect
            value={typography.contentFont}
            onChange={(v) => patch('typography', { contentFont: v })}
          />
        </Setting>
        <Setting title={t('appearance.typography.monoFont')}>
          <FontSelect
            value={typography.monoFont}
            onChange={(v) => patch('typography', { monoFont: v })}
          />
        </Setting>
        <Setting title={t('appearance.typography.baseSize')}>
          <Range
            value={typography.baseSize}
            min={13}
            max={24}
            unit=" px"
            onChange={(v) => patch('typography', { baseSize: v })}
          />
        </Setting>
        <Setting title={t('appearance.typography.lineHeight')}>
          <Range
            value={typography.lineHeight}
            min={1.2}
            max={2.2}
            step={0.05}
            onChange={(v) => patch('typography', { lineHeight: v })}
          />
        </Setting>
        <Setting title={t('appearance.typography.headingWeight')}>
          <Range
            value={typography.headingWeight}
            min={400}
            max={900}
            step={50}
            onChange={(v) => patch('typography', { headingWeight: v })}
          />
        </Setting>
        <Setting
          title={t('appearance.typography.headingScale')}
          desc={t('appearance.typography.headingScaleDesc')}
        >
          <Range
            value={typography.headingScale}
            min={1.1}
            max={1.6}
            step={0.025}
            onChange={(v) => patch('typography', { headingScale: v })}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('appearance.shape.title')}</h3>
        <Setting title={t('appearance.shape.radius')}>
          <Range
            value={shape.radius}
            min={0}
            max={20}
            unit=" px"
            onChange={(v) => patch('shape', { radius: v })}
          />
        </Setting>
        <Setting title={t('appearance.shape.borderWidth')}>
          <Range
            value={shape.borderWidth}
            min={0}
            max={3}
            unit=" px"
            onChange={(v) => patch('shape', { borderWidth: v })}
          />
        </Setting>
        <Setting title={t('appearance.shape.shadow')}>
          <Select
            className="setting-select"
            aria-label={t('appearance.shape.shadow')}
            value={shape.shadow}
            options={[
              {
                value: 'none',
                label: t('appearance.shape.shadows.none'),
                hint: t('appearance.shape.shadows.noneHint'),
              },
              {
                value: 'soft',
                label: t('appearance.shape.shadows.soft'),
                hint: t('appearance.shape.shadows.softHint'),
              },
              {
                value: 'strong',
                label: t('appearance.shape.shadows.strong'),
                hint: t('appearance.shape.shadows.strongHint'),
              },
            ]}
            onChange={(v) => patch('shape', { shadow: v })}
          />
        </Setting>
        {/* Halos (ADR 0019 §3) : lueurs de l'accent sur le fond de la coque (themes.css). */}
        <Setting title={t('appearance.shape.halos')} desc={t('appearance.shape.halosDesc')}>
          <Switch
            on={shape.halos}
            label={t('appearance.shape.halos')}
            onChange={(v) => patch('shape', { halos: v })}
          />
        </Setting>
        <Setting title={t('appearance.shape.density')}>
          <Select
            className="setting-select"
            aria-label={t('appearance.shape.density')}
            value={theme.density}
            options={[
              {
                value: 'compact',
                label: t('appearance.shape.densities.compact'),
                hint: t('appearance.shape.densities.compactHint'),
              },
              {
                value: 'comfortable',
                label: t('appearance.shape.densities.comfortable'),
                hint: t('appearance.shape.densities.comfortableHint'),
              },
              {
                value: 'spacious',
                label: t('appearance.shape.densities.spacious'),
                hint: t('appearance.shape.densities.spaciousHint'),
              },
            ]}
            onChange={(v) => patch('density', v)}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('appearance.layout.title')}</h3>
        <Setting title={t('appearance.layout.sidebar')}>
          <Select
            className="setting-select"
            aria-label={t('appearance.layout.sidebar')}
            value={sidebarSide}
            options={[
              { value: 'left', label: t('appearance.layout.left'), icon: <PanelLeft size={15} /> },
              {
                value: 'right',
                label: t('appearance.layout.right'),
                icon: <PanelRight size={15} />,
              },
            ]}
            onChange={(v) => {
              // La barre latérale est la zone du panneau Pages (#82) ; le thème garde le choix.
              patch('layout', { sidebarSide: v });
              placeSidebar(v);
            }}
          />
        </Setting>
        <Setting
          title={t('appearance.layout.sidebarWidth')}
          desc={t('appearance.layout.sidebarWidthDesc')}
        >
          <Range
            value={sidebarWidth}
            min={SIDEBAR_WIDTH.min}
            max={SIDEBAR_WIDTH.max}
            step={4}
            unit=" px"
            onChange={(v) => {
              patch('layout', { sidebarWidth: v });
              resizeSidebar(v);
            }}
          />
        </Setting>
        <Setting
          title={t('appearance.layout.contentWidth')}
          desc={t('appearance.layout.contentWidthDesc')}
        >
          <Select
            className="setting-select"
            aria-label={t('appearance.layout.contentWidth')}
            value={layout.contentWidth}
            options={[
              {
                value: 'narrow',
                label: t('appearance.layout.widths.narrow'),
                hint: t('appearance.layout.widths.narrowHint'),
              },
              {
                value: 'medium',
                label: t('appearance.layout.widths.medium'),
                hint: t('appearance.layout.widths.mediumHint'),
              },
              {
                value: 'wide',
                label: t('appearance.layout.widths.wide'),
                hint: t('appearance.layout.widths.wideHint'),
              },
              {
                value: 'full',
                label: t('appearance.layout.widths.full'),
                hint: t('appearance.layout.widths.fullHint'),
              },
            ]}
            onChange={(v) => patch('layout', { contentWidth: v })}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('appearance.motion.title')}</h3>
        <Setting title={t('appearance.motion.enabled')}>
          <Switch on={motion.enabled} onChange={(v) => patch('motion', { enabled: v })} />
        </Setting>
        <Setting title={t('appearance.motion.duration')} desc={t('appearance.motion.durationDesc')}>
          <Range
            value={motion.duration}
            min={0.5}
            max={2}
            step={0.1}
            unit="×"
            onChange={(v) => patch('motion', { duration: v })}
          />
        </Setting>
        {/* Sons (#83) : réglage de l'appareil, hors du thème (non exporté avec lui). */}
        <Setting title={t('appearance.motion.sounds')} desc={t('appearance.motion.soundsDesc')}>
          <Switch
            on={sounds}
            label={t('appearance.motion.sounds')}
            onChange={(v) => useSounds.getState().setEnabled(v)}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('appearance.customCss.title')}</h3>
        <p className="hint">{t('appearance.customCss.hint')}</p>
        <textarea
          className="input mono"
          rows={6}
          spellCheck={false}
          value={theme.customCss}
          placeholder={'.prose h1 { letter-spacing: -0.02em; }'}
          onChange={(e) => patch('customCss', e.target.value)}
          style={{ width: '100%' }}
        />
      </section>
    </div>
  );
}
