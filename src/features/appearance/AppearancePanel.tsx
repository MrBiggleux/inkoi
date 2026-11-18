import { Check, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { PAGE_ACCENTS, PAGE_BACKGROUNDS } from '@/features/theme/contentColors';
import { FONT_STACKS, type ContentWidth, type FontStack } from '@/features/theme/tokens';
import { useT } from '@/i18n';
import { useLibrary } from '@/store/library';
import { useLooks } from '@/store/looks';
import { useThemeStore } from '@/store/theme';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { FONTS, PAPERS, readLook, WIDTHS, type PageLook, type Paper } from './model';
import './appearance.css';

const THEME = 'theme';

/**
 * Panneau Apparence (#89, ADR 0010 couche 3) : police, papier, accent, largeur et fond de la page
 * ouverte (document, carnet, dossier…). Chaque réglage s'applique aussitôt à cette page seule ;
 * « Thème » le rend au thème de l'application. Gardé dans `page_meta`, donc synchronisé.
 */
export function AppearancePanel() {
  const t = useT();
  const currentId = useWorkspace((s) => s.currentId);
  const page = useWorkspace((s) => s.pages.find((p) => p.id === currentId));
  const view = useUiStore((s) => s.view);
  const appearance = useLibrary((s) =>
    currentId ? s.metas.get(currentId)?.appearance : undefined,
  );
  const loaded = useLibrary((s) => s.loaded);
  // Redessiné quand le thème change (contraste élevé compris).
  useThemeStore((s) => s.theme);
  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);

  if (!page || view !== 'page')
    return <EmptyState kind="start" compact title={t('panels.appearance.noPage')} />;

  const look = readLook(appearance);
  const set = useLibrary.getState().setLook;
  const id = page.id;
  const root = document.documentElement.dataset;
  const contrast = root.palette?.startsWith('contraste') || root.forced === 'on';

  const fontOptions = [
    { value: THEME, label: t('panels.appearance.theme') },
    ...FONTS.map((f) => ({
      value: f,
      label: t(`appearance.typography.fonts.${f}`),
      icon: (
        <span className="font-sample" style={{ fontFamily: FONT_STACKS[f] }} aria-hidden>
          Aa
        </span>
      ),
    })),
  ];
  const widthOptions = [
    { value: THEME, label: t('panels.appearance.theme') },
    ...WIDTHS.map((w) => ({ value: w, label: t(`appearance.layout.widths.${w}`) })),
  ];

  return (
    <div className="side-panel look-panel">
      <p className="hint">
        {t('panels.appearance.intro', { title: page.title || t('common.untitled') })}
      </p>

      <label className="look-field">
        <span>{t('panels.appearance.font')}</span>
        <Select<string>
          aria-label={t('panels.appearance.font')}
          value={look.font ?? THEME}
          options={fontOptions}
          onChange={(v) => void set(id, { font: v === THEME ? null : (v as FontStack) })}
        />
      </label>

      <label className="look-field">
        <span>{t('panels.appearance.width')}</span>
        <Select<string>
          aria-label={t('panels.appearance.width')}
          value={look.width ?? THEME}
          options={widthOptions}
          onChange={(v) => void set(id, { width: v === THEME ? null : (v as ContentWidth) })}
        />
      </label>

      <fieldset className="look-field">
        <legend>{t('panels.appearance.paper')}</legend>
        {page.kind === 'notebook' ? (
          <p className="hint">{t('panels.appearance.paperNotebook')}</p>
        ) : (
          <div className="look-papers" role="radiogroup" aria-label={t('panels.appearance.paper')}>
            {PAPERS.map((paper) => {
              const on = (look.paper ?? 'plain') === paper;
              return (
                <button
                  key={paper}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`look-paper${on ? ' on' : ''}`}
                  data-paper={paper}
                  onClick={() =>
                    void set(id, { paper: paper === 'plain' ? null : (paper as Paper) })
                  }
                >
                  <span className="look-paper-sample" aria-hidden />
                  {t(`panels.appearance.papers.${paper}`)}
                </button>
              );
            })}
          </div>
        )}
      </fieldset>

      <fieldset className="look-field">
        <legend>{t('panels.appearance.accent')}</legend>
        <Swatches
          label={t('panels.appearance.accent')}
          value={look.accent ?? null}
          options={PAGE_ACCENTS.map((a) => ({
            id: a.id,
            label: t(`panels.appearance.accents.${a.id}`),
            style: { '--swatch-light': a.light, '--swatch-dark': a.dark } as CSSProperties,
          }))}
          onChange={(accent) => void set(id, { accent })}
        />
      </fieldset>

      <fieldset className="look-field">
        <legend>{t('panels.appearance.background')}</legend>
        <Swatches
          label={t('panels.appearance.background')}
          value={look.background ?? null}
          options={PAGE_BACKGROUNDS.map((b) => ({
            id: b.id,
            label: t(`panels.appearance.backgrounds.${b.id}`),
            style: { '--swatch-light': b.light, '--swatch-dark': b.dark } as CSSProperties,
          }))}
          onChange={(background) => void set(id, { background })}
        />
      </fieldset>

      {contrast && <p className="hint look-contrast">{t('panels.appearance.contrast')}</p>}

      <SavedStyles pageId={id} look={look} />

      <button
        type="button"
        className="btn small"
        disabled={Object.keys(look).length === 0}
        onClick={() =>
          void set(id, { font: null, paper: null, accent: null, width: null, background: null })
        }
      >
        <RotateCcw size={13} aria-hidden /> {t('panels.appearance.reset')}
      </button>
    </div>
  );
}

/** Pastilles de couleur (variante claire ou sombre selon le thème), précédées de « Thème ». */
function Swatches<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: { id: T; label: string; style: CSSProperties }[];
  onChange: (value: T | null) => void;
}) {
  const t = useT();
  return (
    <div className="look-swatches" role="radiogroup" aria-label={label}>
      <button
        type="button"
        role="radio"
        aria-checked={value === null}
        className={`chip${value === null ? ' on' : ''}`}
        onClick={() => onChange(null)}
      >
        {t('panels.appearance.theme')}
      </button>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          aria-label={o.label}
          title={o.label}
          className="look-swatch"
          style={o.style}
          onClick={() => onChange(o.id)}
        >
          {value === o.id && <Check size={14} aria-hidden />}
        </button>
      ))}
    </div>
  );
}

/**
 * Styles enregistrés (#92) : l'apparence de cette page gardée sous un nom, réappliquée en un clic
 * ailleurs, et partagée dans un pack.
 */
function SavedStyles({ pageId, look }: { pageId: string; look: PageLook }) {
  const t = useT();
  const looks = useLooks((s) => s.looks);
  const loaded = useLooks((s) => s.loaded);
  const [name, setName] = useState('');
  useEffect(() => {
    if (!loaded) void useLooks.getState().load();
  }, [loaded]);
  const empty = Object.keys(look).length === 0;
  const save = (e: FormEvent) => {
    e.preventDefault();
    useLooks.getState().save(name, look);
    setName('');
  };
  // Un style remplace toute l'apparence : un réglage absent revient au thème.
  const apply = (saved: PageLook) =>
    void useLibrary.getState().setLook(pageId, {
      font: saved.font ?? null,
      paper: saved.paper ?? null,
      accent: saved.accent ?? null,
      width: saved.width ?? null,
      background: saved.background ?? null,
    });
  return (
    <fieldset className="look-field">
      <legend>{t('panels.appearance.styles.title')}</legend>
      {looks.length === 0 ? (
        <p className="hint">{t('panels.appearance.styles.empty')}</p>
      ) : (
        <ul className="look-styles">
          {looks.map((saved) => (
            <li key={saved.id}>
              <button
                type="button"
                className="chip"
                aria-label={t('panels.appearance.styles.apply', { name: saved.name })}
                onClick={() => apply(saved.look)}
              >
                {saved.name}
              </button>
              <button
                type="button"
                className="icon-btn small"
                aria-label={t('panels.appearance.styles.remove', { name: saved.name })}
                title={t('panels.appearance.styles.remove', { name: saved.name })}
                onClick={() => useLooks.getState().remove(saved.id)}
              >
                <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="look-save" onSubmit={save}>
        <input
          className="input"
          value={name}
          maxLength={60}
          placeholder={t('panels.appearance.styles.namePlaceholder')}
          aria-label={t('panels.appearance.styles.namePlaceholder')}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn small" disabled={empty || !name.trim()}>
          <Plus size={13} aria-hidden /> {t('panels.appearance.styles.save')}
        </button>
      </form>
    </fieldset>
  );
}
