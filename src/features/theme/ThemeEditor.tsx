import { Check, Download, PanelLeft, PanelRight, RotateCcw, Upload } from 'lucide-react';
import { ColorField, DEFAULT_SWATCHES } from '@/components/ColorPicker';
import { Setting, Switch } from '@/components/ui';
import { pickTextFile, saveFile } from '@/lib/files';
import { useThemeStore } from '@/store/theme';
import { toast } from '@/store/toasts';
import { CODE_COLORS, paletteInfo, PALETTES, type CodeColorsId } from './palettes';
import { effectiveColors, paletteColors } from './probe';
import {
  FONT_STACKS,
  PRESETS,
  parseTheme,
  SIDEBAR_WIDTH,
  type FontStack,
  type SyntaxColors,
  type Theme,
  type ThemeColors,
} from './tokens';
import { Select } from '@/bestiaire/Select';

const COLOR_LABELS: Record<keyof ThemeColors, string> = {
  bg: 'Fond',
  surface: 'Surfaces',
  surfaceAlt: 'Surfaces secondaires',
  hover: 'Survol',
  text: 'Texte',
  textMuted: 'Texte atténué',
  textFaint: 'Texte discret',
  border: 'Bordures',
  borderStrong: 'Bordures marquées',
  accent: 'Accent',
  accentText: 'Texte sur accent',
  selection: 'Sélection',
  danger: 'Danger',
  success: 'Succès',
  warning: 'Avertissement',
};

const SYNTAX_LABELS: Record<keyof SyntaxColors, string> = {
  keyword: 'Mots-clés',
  string: 'Chaînes',
  number: 'Nombres',
  comment: 'Commentaires',
  type: 'Types',
  function: 'Fonctions',
  property: 'Propriétés',
  constant: 'Constantes',
  link: 'Liens',
};

/**
 * Petit extrait de code pour juger la coloration syntaxique : couleurs lues dans les variables
 * `--syn-*` du document (palette, coloration choisie et couleurs personnalisées).
 */
function SyntaxPreview() {
  const c = (key: keyof SyntaxColors, text: string) => (
    <span style={{ color: `var(--syn-${key})` }}>{text}</span>
  );
  return (
    <pre className="syntax-preview">
      {c('comment', '// Total des dépenses du mois')}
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

const FONT_LABELS: Record<FontStack, string> = {
  inter: 'Inter',
  system: 'Système',
  humanist: 'Humaniste',
  geometric: 'Géométrique',
  serif: 'Sérif',
  slab: 'Slab',
  mono: 'Monospace',
};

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
  return (
    <Select
      value={value}
      onChange={onChange}
      options={(Object.keys(FONT_STACKS) as FontStack[]).map((f) => ({
        value: f,
        label: FONT_LABELS[f],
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
  const {
    theme,
    setTheme,
    applyPreset,
    followSystem,
    setFollowSystem,
    systemContrast,
    setSystemContrast,
  } = useThemeStore();
  const shown = effectiveColors(theme);

  /**
   * Modifie une section du thème ; un préréglage modifié devient un thème personnel,
   * sauf pour la disposition et la coloration du code, qui n'en changent pas l'apparence.
   */
  function patch<K extends keyof Theme>(section: K, value: Partial<Theme[K]> | Theme[K]) {
    setTheme((t) => {
      const isPreset =
        section !== 'layout' && section !== 'codeColors' && PRESETS.some((p) => p.id === t.id);
      const current = t[section];
      const next = typeof current === 'object' ? { ...current, ...(value as object) } : value;
      return {
        ...t,
        ...(isPreset && { id: 'custom', name: `${t.name} (perso)` }),
        [section]: next,
      };
    });
  }

  const exportTheme = async () => {
    const blob = new Blob([JSON.stringify(theme, null, 2)], { type: 'application/json' });
    const name = `${theme.name.replace(/\W+/g, '-').toLowerCase() || 'theme'}.notylus-theme.json`;
    if (await saveFile(name, blob)) toast('Thème exporté', 'success');
  };

  const importTheme = async () => {
    const file = await pickTextFile('application/json,.json');
    if (!file) return;
    try {
      setTheme(parseTheme(JSON.parse(file.text)));
      toast('Thème importé', 'success');
    } catch {
      toast("Ce fichier n'est pas un thème valide.", 'error');
    }
  };

  const { typography: t, shape, motion, layout } = theme;

  return (
    <div className="theme-editor">
      <section className="section">
        <h3>Thèmes</h3>
        <p className="hint">Un point de départ, que tout ce qui suit permet d'ajuster.</p>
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
        <p className="preset-group">Contraste élevé</p>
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
          title="Suivre le système"
          desc="Bascule entre le thème clair et le thème sombre associé"
        >
          <Switch on={followSystem} onChange={setFollowSystem} />
        </Setting>
        <Setting
          title="Suivre le contraste élevé du système"
          desc="Passe au thème à contraste élevé quand le système le demande"
        >
          <Switch on={systemContrast} onChange={setSystemContrast} />
        </Setting>
        <Setting title="Partager" desc="Un thème est un simple fichier JSON">
          <div className="row">
            <button className="btn small" onClick={exportTheme}>
              <Download size={13} /> Exporter
            </button>
            <button className="btn small" onClick={importTheme}>
              <Upload size={13} /> Importer
            </button>
          </div>
        </Setting>
      </section>

      <section className="section">
        <h3>Couleurs</h3>
        <p className="hint">
          Celles de la palette, que vous pouvez ajuster. Le contraste élevé les remplace toujours.
        </p>
        <div className="color-grid">
          {(Object.keys(COLOR_LABELS) as (keyof ThemeColors)[]).map((key) => (
            <ColorField
              key={key}
              label={COLOR_LABELS[key]}
              value={shown.colors[key]}
              // Toutes les couleurs acceptent la transparence (sélection, survol, bordures…).
              alpha
              swatches={swatchesFor(theme)}
              onChange={(value) => patch('colors', { [key]: value })}
            />
          ))}
        </div>
        {theme.colors && (
          <Setting title="Couleurs de la palette" desc="Oublie les couleurs ajustées">
            <button
              className="btn small"
              onClick={() => setTheme(({ colors: _colors, ...rest }) => rest)}
            >
              <RotateCcw size={13} /> Rétablir
            </button>
          </Setting>
        )}
      </section>

      <section className="section">
        <h3>Coloration du code</h3>
        <p className="hint">
          Couleurs des blocs de code : celles de la palette, ou celles d'un éditeur de code.
        </p>
        <div className="code-colors" role="radiogroup" aria-label="Coloration du code">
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
          {(Object.keys(SYNTAX_LABELS) as (keyof SyntaxColors)[]).map((key) => (
            <ColorField
              key={key}
              label={SYNTAX_LABELS[key]}
              value={shown.syntax[key]}
              swatches={swatchesFor(theme)}
              onChange={(value) => patch('syntax', { [key]: value })}
            />
          ))}
        </div>
      </section>

      <section className="section">
        <h3>Typographie</h3>
        <Setting title="Police de l'interface">
          <FontSelect value={t.uiFont} onChange={(v) => patch('typography', { uiFont: v })} />
        </Setting>
        <Setting title="Police du contenu">
          <FontSelect
            value={t.contentFont}
            onChange={(v) => patch('typography', { contentFont: v })}
          />
        </Setting>
        <Setting title="Police du code">
          <FontSelect value={t.monoFont} onChange={(v) => patch('typography', { monoFont: v })} />
        </Setting>
        <Setting title="Taille du texte">
          <Range
            value={t.baseSize}
            min={13}
            max={24}
            unit=" px"
            onChange={(v) => patch('typography', { baseSize: v })}
          />
        </Setting>
        <Setting title="Interlignage">
          <Range
            value={t.lineHeight}
            min={1.2}
            max={2.2}
            step={0.05}
            onChange={(v) => patch('typography', { lineHeight: v })}
          />
        </Setting>
        <Setting title="Graisse des titres">
          <Range
            value={t.headingWeight}
            min={400}
            max={900}
            step={50}
            onChange={(v) => patch('typography', { headingWeight: v })}
          />
        </Setting>
        <Setting title="Échelle des titres" desc="Rapport de taille entre deux niveaux de titre">
          <Range
            value={t.headingScale}
            min={1.1}
            max={1.6}
            step={0.025}
            onChange={(v) => patch('typography', { headingScale: v })}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>Formes et densité</h3>
        <Setting title="Arrondi des angles">
          <Range
            value={shape.radius}
            min={0}
            max={20}
            unit=" px"
            onChange={(v) => patch('shape', { radius: v })}
          />
        </Setting>
        <Setting title="Épaisseur des bordures">
          <Range
            value={shape.borderWidth}
            min={0}
            max={3}
            unit=" px"
            onChange={(v) => patch('shape', { borderWidth: v })}
          />
        </Setting>
        <Setting title="Ombres">
          <Select
            className="setting-select"
            aria-label="Ombres"
            value={shape.shadow}
            options={[
              { value: 'none', label: 'Aucune', hint: 'Surfaces à plat, séparées par leurs bords' },
              { value: 'soft', label: 'Douces', hint: 'Relief léger des fenêtres et des menus' },
              {
                value: 'strong',
                label: 'Marquées',
                hint: 'Relief net, pour bien détacher les surfaces',
              },
            ]}
            onChange={(v) => patch('shape', { shadow: v })}
          />
        </Setting>
        <Setting title="Densité">
          <Select
            className="setting-select"
            aria-label="Densité"
            value={theme.density}
            options={[
              { value: 'compact', label: 'Compacte', hint: "Plus d'éléments à l'écran" },
              { value: 'comfortable', label: 'Confort', hint: 'Espacement par défaut' },
              { value: 'spacious', label: 'Aérée', hint: 'Plus d’air, cibles plus grandes' },
            ]}
            onChange={(v) => patch('density', v)}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>Disposition</h3>
        <Setting title="Barre latérale">
          <Select
            className="setting-select"
            aria-label="Barre latérale"
            value={layout.sidebarSide}
            options={[
              { value: 'left', label: 'À gauche', icon: <PanelLeft size={15} /> },
              { value: 'right', label: 'À droite', icon: <PanelRight size={15} /> },
            ]}
            onChange={(v) => patch('layout', { sidebarSide: v })}
          />
        </Setting>
        <Setting
          title="Largeur de la barre"
          desc="Ou faites glisser son bord ; double-clic pour revenir à la largeur par défaut"
        >
          <Range
            value={layout.sidebarWidth}
            min={SIDEBAR_WIDTH.min}
            max={SIDEBAR_WIDTH.max}
            step={4}
            unit=" px"
            onChange={(v) => patch('layout', { sidebarWidth: v })}
          />
        </Setting>
        <Setting title="Largeur du texte" desc="Documents et carnets">
          <Select
            className="setting-select"
            aria-label="Largeur du texte"
            value={layout.contentWidth}
            options={[
              { value: 'narrow', label: 'Étroite', hint: 'Lignes courtes, lecture reposante' },
              { value: 'medium', label: 'Moyenne', hint: 'Largeur par défaut' },
              { value: 'wide', label: 'Large', hint: 'Pour les tableaux et les images' },
              { value: 'full', label: 'Pleine', hint: 'Toute la largeur de la fenêtre' },
            ]}
            onChange={(v) => patch('layout', { contentWidth: v })}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>Animations</h3>
        <Setting title="Activer les animations">
          <Switch on={motion.enabled} onChange={(v) => patch('motion', { enabled: v })} />
        </Setting>
        <Setting title="Durée" desc="Multiplicateur de la durée des transitions">
          <Range
            value={motion.duration}
            min={0.5}
            max={2}
            step={0.1}
            unit="×"
            onChange={(v) => patch('motion', { duration: v })}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>CSS personnalisé</h3>
        <p className="hint">Pour aller plus loin : ce CSS est appliqué après le thème.</p>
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
