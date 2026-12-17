import { Check, ImagePlus, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { Select } from '@/bestiaire/Select';
import { useAnchor } from '@/components/Popover';
import { EmptyState } from '@/components/Illustration';
import { CoverPicker } from '@/features/cover/PageCover';
import {
  PAGE_ACCENTS,
  PAGE_BACKDROPS,
  PAGE_BACKGROUNDS,
  PAGE_TEXTS,
} from '@/features/theme/contentColors';
import { FONT_STACKS, type ContentWidth, type FontStack } from '@/features/theme/tokens';
import { useActiveBoard } from '@/features/whiteboard/activeBoard';
import { BACKGROUNDS } from '@/features/whiteboard/background';
import { useT } from '@/i18n';
import { imageToDataUrl, pickImageFile } from '@/lib/files';
import { useCoverRequest } from '@/store/coverRequest';
import { useLibrary } from '@/store/library';
import { useLooks } from '@/store/looks';
import { useThemeStore } from '@/store/theme';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import {
  DIVIDERS,
  FONTS,
  LOOK_MOODS,
  PAPERS,
  readLook,
  replaceLook,
  WIDTHS,
  type Divider,
  type LookMood,
  type PageLook,
  type Paper,
} from './model';
import { useMoodAttributes } from './mood';
import { StyleGallery } from './StyleGallery';
import './appearance.css';

const THEME = 'theme';

/**
 * Fond d'un tableau blanc : aucun, points, quadrillage ou lignes. Un champ du tableau, pas de
 * l'apparence de la page : il est écrit par la vue ouverte (`activeBoard.ts`), dans le contenu.
 */
function BoardBackground({ pageId }: { pageId: string }) {
  const t = useT();
  const board = useActiveBoard();
  // La vue du tableau n'est pas encore montée (ou c'est une autre page) : rien à régler.
  if (board.pageId !== pageId) return null;
  return (
    <fieldset className="look-field">
      <legend>{t('whiteboard.background.label')}</legend>
      <div
        className="look-swatches"
        role="radiogroup"
        aria-label={t('whiteboard.background.label')}
      >
        {BACKGROUNDS.map((background) => {
          const on = board.background === background;
          return (
            <button
              key={background}
              type="button"
              role="radio"
              aria-checked={on}
              // Pas de `disabled` : un bouton éteint perd le focus ; il dit son état.
              aria-disabled={board.locked || undefined}
              className={`chip${on ? ' on' : ''}`}
              onClick={() => !board.locked && board.setBackground(background)}
            >
              {t(`whiteboard.background.${background}`)}
            </button>
          );
        })}
      </div>
      {board.locked && <p className="hint">{t('whiteboard.background.locked')}</p>}
    </fieldset>
  );
}

/**
 * Panneau Apparence (#89, ADR 0010 couche 3) : police, papier, accent, largeur et fond de la page
 * ouverte (document, carnet, dossier…). Chaque réglage s'applique aussitôt à cette page seule ;
 * « Thème » le rend au thème de l'application. Gardé dans `page_meta`, donc synchronisé.
 *
 * Style d'un document (#315) : galerie « Tous les styles » (`StyleGallery`), page en feuille sur un
 * arrière-plan (teinte, dégradé, motif ou image), couleur du texte, séparateurs et couverture.
 * Ambiance (ADR 0019 §4) : « Toujours sombre » garde la page sombre sous un thème clair.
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
  const look = useMemo(() => readLook(appearance), [appearance]);
  // Page assombrie par son ambiance sous un thème clair : les pastilles montrent la variante
  // sombre, celle de la page, même quand la coque ne la suit pas.
  const pinned = useMoodAttributes(look)['data-kind'];

  if (!page || view !== 'page')
    return <EmptyState kind="start" compact title={t('panels.appearance.noPage')} />;

  const set = useLibrary.getState().setLook;
  const id = page.id;
  const root = document.documentElement.dataset;
  const contrast = root.palette?.startsWith('contraste') || root.forced === 'on';
  const isDocument = page.kind === 'document';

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
    <div className="side-panel look-panel" data-mood={pinned}>
      <p className="hint">
        {t('panels.appearance.intro', { title: page.title || t('common.untitled') })}
      </p>

      {isDocument && (
        <StyleGallery look={look} onApply={(preset) => void set(id, replaceLook(preset))} />
      )}

      {isDocument && (
        <fieldset className="look-field">
          <legend>{t('panels.appearance.layout')}</legend>
          <div
            className="look-swatches"
            role="radiogroup"
            aria-label={t('panels.appearance.layout')}
          >
            {(['full', 'sheet'] as const).map((mode) => {
              const on = (look.sheet ? 'sheet' : 'full') === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`chip${on ? ' on' : ''}`}
                  onClick={() => void set(id, { sheet: mode === 'sheet' ? true : null })}
                >
                  {t(`panels.appearance.layouts.${mode}`)}
                </button>
              );
            })}
          </div>
          <label className="look-check">
            <input
              type="checkbox"
              checked={look.width === 'wide' || look.width === 'full'}
              onChange={(e) => void set(id, { width: e.target.checked ? 'wide' : null })}
            />
            <span>{t('panels.appearance.widePage')}</span>
          </label>
        </fieldset>
      )}

      {isDocument && look.sheet && (
        <fieldset className="look-field">
          <legend>{t('panels.appearance.backdrop')}</legend>
          <Swatches
            label={t('panels.appearance.backdrop')}
            value={look.backdropImage ? null : (look.backdrop ?? null)}
            options={PAGE_BACKDROPS.map((b) => ({
              id: b.id,
              label: t(`panels.appearance.backdrops.${b.id}`),
              style: { '--swatch-light': b.light, '--swatch-dark': b.dark } as CSSProperties,
            }))}
            onChange={(backdrop) => void set(id, { backdrop, backdropImage: null })}
          />
          <BackdropImage
            image={look.backdropImage}
            onChange={(backdropImage) => void set(id, { backdropImage })}
          />
        </fieldset>
      )}

      <fieldset className="look-field">
        <legend>{t('panels.appearance.mood')}</legend>
        <div className="look-swatches" role="radiogroup" aria-label={t('panels.appearance.mood')}>
          {([null, ...LOOK_MOODS] as (LookMood | null)[]).map((mood) => {
            const on = (look.mood ?? null) === mood;
            return (
              <button
                key={mood ?? THEME}
                type="button"
                role="radio"
                aria-checked={on}
                className={`chip${on ? ' on' : ''}`}
                onClick={() => void set(id, { mood })}
              >
                {mood ? t(`panels.appearance.moods.${mood}`) : t('panels.appearance.theme')}
              </button>
            );
          })}
        </div>
      </fieldset>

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

      {/* Tableau blanc (ADR 0023 § 7) : son fond, dessiné sur le canevas avec les jetons. */}
      {page.kind === 'whiteboard' && <BoardBackground pageId={id} />}

      {/* Pas de papier de page sous un tableau blanc : son fond est le sien, juste au-dessus. */}
      {page.kind !== 'whiteboard' && (
        <fieldset className="look-field">
          <legend>{t('panels.appearance.paper')}</legend>
          {page.kind === 'notebook' ? (
            <p className="hint">{t('panels.appearance.paperNotebook')}</p>
          ) : (
            <div
              className="look-papers"
              role="radiogroup"
              aria-label={t('panels.appearance.paper')}
            >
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
      )}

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
        <legend>
          {look.sheet && isDocument
            ? t('panels.appearance.sheetColor')
            : t('panels.appearance.background')}
        </legend>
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

      <fieldset className="look-field">
        <legend>{t('panels.appearance.text')}</legend>
        <Swatches
          label={t('panels.appearance.text')}
          value={look.text ?? null}
          options={PAGE_TEXTS.map((c) => ({
            id: c.id,
            label: t(`panels.appearance.texts.${c.id}`),
            style: { '--swatch-light': c.light, '--swatch-dark': c.dark } as CSSProperties,
          }))}
          onChange={(text) => void set(id, { text })}
        />
      </fieldset>

      {isDocument && (
        <fieldset className="look-field">
          <legend>{t('panels.appearance.divider')}</legend>
          <div
            className="look-papers"
            role="radiogroup"
            aria-label={t('panels.appearance.divider')}
          >
            {([null, ...DIVIDERS] as (Divider | null)[]).map((divider) => {
              const on = (look.divider ?? null) === divider;
              return (
                <button
                  key={divider ?? 'theme'}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`look-paper${on ? ' on' : ''}`}
                  onClick={() => void set(id, { divider })}
                >
                  <span
                    className="look-divider-sample"
                    data-divider={divider ?? 'theme'}
                    aria-hidden
                  />
                  {divider
                    ? t(`panels.appearance.dividers.${divider}`)
                    : t('panels.appearance.theme')}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      {isDocument && <CoverButton pageId={id} />}

      {contrast && <p className="hint look-contrast">{t('panels.appearance.contrast')}</p>}

      <SavedStyles pageId={id} look={look} />

      <ShellSetting />

      <button
        type="button"
        className="btn small"
        disabled={Object.keys(look).length === 0}
        onClick={() => void set(id, replaceLook({}))}
      >
        <RotateCcw size={13} aria-hidden /> {t('panels.appearance.reset')}
      </button>
    </div>
  );
}

/**
 * « L'interface suit la page » (ADR 0019 §1) : le réglage de Réglages › Apparence, repris ici
 * parce qu'on le cherche en choisissant un style. Il vaut pour toutes les pages, d'où sa section à
 * part et sa précision en infobulle.
 */
function ShellSetting() {
  const t = useT();
  const followPage = useThemeStore((s) => s.followPage);
  return (
    <fieldset className="look-field">
      <legend>{t('panels.appearance.shell')}</legend>
      <label className="look-check" title={t('panels.appearance.followPageHint')}>
        <input
          type="checkbox"
          checked={followPage}
          onChange={(e) => useThemeStore.getState().setFollowPage(e.target.checked)}
        />
        <span>{t('panels.appearance.followPage')}</span>
      </label>
    </fieldset>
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
          {value === o.id && (
            // Sur un disque aux couleurs du panneau : lisible sur toute pastille (appearance.css).
            <span className="look-swatch-mark" aria-hidden>
              <Check size={13} />
            </span>
          )}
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
  const apply = (saved: PageLook) => void useLibrary.getState().setLook(pageId, replaceLook(saved));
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

/** Image d'arrière-plan (#315) : choisie sur l'appareil, réduite et gardée avec la page. */
function BackdropImage({
  image,
  onChange,
}: {
  image: string | undefined;
  onChange: (image: string | null) => void;
}) {
  const t = useT();
  const choose = async () => {
    const file = await pickImageFile();
    if (file) onChange(await imageToDataUrl(file, 1600, 0.8));
  };
  return (
    <div className="look-row">
      <button type="button" className="btn small" onClick={() => void choose()}>
        <ImagePlus size={13} aria-hidden />{' '}
        {image ? t('panels.appearance.backdropImageChange') : t('panels.appearance.backdropImage')}
      </button>
      {image && (
        <button type="button" className="btn small" onClick={() => onChange(null)}>
          <Trash2 size={13} aria-hidden /> {t('panels.appearance.backdropImageRemove')}
        </button>
      )}
    </div>
  );
}

/** Couverture de la page (#315) : même choix que dans l'en-tête, appliqué à la page ouverte. */
function CoverButton({ pageId }: { pageId: string }) {
  const t = useT();
  const picker = useAnchor();
  return (
    <fieldset className="look-field">
      <legend>{t('panels.appearance.cover')}</legend>
      <div className="look-row">
        <button type="button" className="btn small" onClick={picker.toggle}>
          <ImagePlus size={13} aria-hidden /> {t('panels.appearance.coverChoose')}
        </button>
      </div>
      <CoverPicker
        anchor={picker.anchor}
        onClose={picker.close}
        onPick={(cover) => useCoverRequest.getState().request(pageId, cover)}
        current={null}
      />
    </fieldset>
  );
}
