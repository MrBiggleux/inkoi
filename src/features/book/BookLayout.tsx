import { useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { FONT_STACKS, type FontStack } from '@/features/theme/tokens';
import { describeError, useT } from '@/i18n';
import { useDebouncedCallback } from '@/lib/hooks';
import type { BookContent } from '@/lib/types';
import { patchBook } from './saveBook';
import { layoutOf, PAGE_PRESETS, pageSize, type Preset } from './layout';

/**
 * Panneau de mise en page d'un livre (L1.3) : informations de l'œuvre, format, marges, polices
 * et options, avec un aperçu de deux pages en vis-à-vis. Le cœur valide chaque enregistrement
 * (bornes, ISBN) ; une valeur refusée est signalée sous le panneau et le livre garde la
 * précédente.
 */
type Section = 'work' | 'page' | 'type' | 'options';
const ALL_SECTIONS: readonly Section[] = ['work', 'page', 'type', 'options'];

export function BookLayout({
  pageId,
  content,
  sections = ALL_SECTIONS,
  spread = true,
  onSaved,
}: {
  pageId: string;
  content: BookContent;
  /** Groupes de réglages affichés (tous par défaut ; la fenêtre d'export n'en garde que trois). */
  sections?: readonly Section[];
  /** Aperçu dessiné de deux pages en vis-à-vis. */
  spread?: boolean;
  /** Après chaque enregistrement accepté par le cœur (aperçu Typst à recomposer). */
  onSaved?: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<BookContent>(content);
  const [error, setError] = useState<string | null>(null);
  // Toute la mise en page, sans les objectifs d'écriture (L1.8) : réglés dans leur panneau, ils
  // restent intacts.
  const save = useDebouncedCallback((next: BookContent) => {
    const { goalWords: _goal, dailyGoal: _daily, ...layout } = next;
    // Rendue pour être attendue avant de quitter : `patchBook` lit le livre avant d'écrire.
    return patchBook(pageId, layout)
      .then(() => {
        setError(null);
        onSaved?.();
      })
      .catch((e: unknown) => setError(describeError(e)));
  }, 500);
  const show = (section: Section) => sections.includes(section);
  const change = (patch: Partial<BookContent>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    save(next);
  };
  const eff = layoutOf(draft);
  const [width, height] = pageSize(eff.format);
  const text = (key: 'author' | 'subtitle' | 'language' | 'publisher' | 'isbn') => (
    <label className="book-field">
      <span>{t(`pages.book.layout.${key}`)}</span>
      <input
        className="input"
        value={draft[key] ?? ''}
        onChange={(e) => change({ [key]: e.target.value || undefined })}
      />
    </label>
  );
  const number = (
    label: string,
    value: number,
    set: (n: number) => void,
    { min, max, step = 1 }: { min: number; max: number; step?: number },
  ) => (
    <label className="book-field small">
      <span>{label}</span>
      <input
        className="input"
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) set(n);
        }}
      />
    </label>
  );
  const fontOptions = (Object.keys(FONT_STACKS) as FontStack[]).map((f) => ({
    value: f,
    label: t(`appearance.typography.fonts.${f}`),
  }));
  const check = (key: 'chaptersOnRecto' | 'runningHeads' | 'pageNumbers') => (
    <label className="book-check">
      <input
        type="checkbox"
        checked={!!eff[key]}
        onChange={(e) => change({ [key]: e.target.checked })}
      />
      {t(`pages.book.layout.${key}`)}
    </label>
  );

  return (
    <section className="book-layout" aria-labelledby={spread ? 'book-layout-title' : undefined}>
      {spread && <h2 id="book-layout-title">{t('pages.book.layout.title')}</h2>}
      <div className={spread ? 'book-layout-grid' : 'book-layout-form-only'}>
        <div className="book-layout-form">
          {show('work') && (
            <fieldset>
              <legend>{t('pages.book.layout.work')}</legend>
              {text('author')}
              {text('subtitle')}
              {text('publisher')}
              <div className="book-row">
                {text('language')}
                {text('isbn')}
              </div>
            </fieldset>
          )}
          {show('page') && (
            <fieldset>
              <legend>{t('pages.book.layout.page')}</legend>
              <label className="book-field">
                <span>{t('pages.book.layout.format')}</span>
                <Select
                  value={eff.format.preset as Preset}
                  options={PAGE_PRESETS.map((p) => ({
                    value: p,
                    label: t(`pages.book.layout.presets.${p}`),
                  }))}
                  onChange={(preset) =>
                    change({
                      format:
                        preset === 'custom' ? { preset, width: width, height: height } : { preset },
                    })
                  }
                  aria-label={t('pages.book.layout.format')}
                />
              </label>
              {eff.format.preset === 'custom' && (
                <div className="book-row">
                  {number(
                    t('pages.book.layout.width'),
                    width,
                    (w) => change({ format: { preset: 'custom', width: w, height } }),
                    { min: 70, max: 500 },
                  )}
                  {number(
                    t('pages.book.layout.height'),
                    height,
                    (h) => change({ format: { preset: 'custom', width, height: h } }),
                    { min: 70, max: 500 },
                  )}
                </div>
              )}
              <div className="book-row">
                {(['inner', 'outer', 'top', 'bottom'] as const).map((side) => (
                  <span key={side}>
                    {number(
                      t(`pages.book.layout.margins.${side}`),
                      eff.margins[side],
                      (n) => change({ margins: { ...eff.margins, [side]: n } }),
                      { min: 0, max: 80 },
                    )}
                  </span>
                ))}
              </div>
            </fieldset>
          )}
          {show('type') && (
            <fieldset>
              <legend>{t('pages.book.layout.type')}</legend>
              <div className="book-row">
                <label className="book-field">
                  <span>{t('pages.book.layout.bodyFont')}</span>
                  <Select
                    value={eff.fonts.body}
                    options={fontOptions}
                    onChange={(body) => change({ fonts: { ...eff.fonts, body } })}
                    aria-label={t('pages.book.layout.bodyFont')}
                  />
                </label>
                <label className="book-field">
                  <span>{t('pages.book.layout.headingFont')}</span>
                  <Select
                    value={eff.fonts.headings}
                    options={fontOptions}
                    onChange={(headings) => change({ fonts: { ...eff.fonts, headings } })}
                    aria-label={t('pages.book.layout.headingFont')}
                  />
                </label>
              </div>
              <div className="book-row">
                {number(
                  t('pages.book.layout.size'),
                  eff.fonts.size,
                  (size) => change({ fonts: { ...eff.fonts, size } }),
                  { min: 6, max: 24, step: 0.5 },
                )}
                {number(
                  t('pages.book.layout.lineHeight'),
                  eff.fonts.lineHeight,
                  (lineHeight) => change({ fonts: { ...eff.fonts, lineHeight } }),
                  { min: 0.8, max: 3, step: 0.05 },
                )}
              </div>
            </fieldset>
          )}
          {show('options') && (
            <fieldset>
              <legend>{t('pages.book.layout.options')}</legend>
              <label className="book-field">
                <span>{t('pages.book.layout.notes')}</span>
                <Select
                  value={eff.noteNumbering}
                  options={[
                    { value: 'chapter', label: t('pages.book.layout.notesChapter') },
                    { value: 'book', label: t('pages.book.layout.notesBook') },
                  ]}
                  onChange={(noteNumbering) => change({ noteNumbering })}
                  aria-label={t('pages.book.layout.notes')}
                />
              </label>
              {check('chaptersOnRecto')}
              {check('runningHeads')}
              {check('pageNumbers')}
            </fieldset>
          )}
          {error && (
            <p className="book-error" role="alert">
              {error}
            </p>
          )}
        </div>
        {spread && <SpreadPreview content={draft} />}
      </div>
    </section>
  );
}

/**
 * Aperçu : deux pages en vis-à-vis, à l'échelle du format, avec les marges (intérieure contre la
 * reliure), l'en-tête courant, le bloc de texte et le numéro de page. Dessin en SVG, couleurs du
 * thème (ce n'est pas le rendu du livre, qui viendra avec l'export PDF).
 */
function SpreadPreview({ content }: { content: BookContent }) {
  const t = useT();
  const eff = layoutOf(content);
  const [w, h] = pageSize(eff.format);
  const m = eff.margins;
  const lines = Math.max(
    4,
    Math.floor((h - m.top - m.bottom) / (eff.fonts.size * 0.3528 * eff.fonts.lineHeight || 5)),
  );
  const page = (x: number, left: boolean) => {
    const inner = left ? w - m.inner : m.inner;
    const textX = left ? x + m.outer : x + inner;
    const textW = w - m.inner - m.outer;
    const step = (h - m.top - m.bottom) / lines;
    return (
      <g key={left ? 'l' : 'r'}>
        <rect className="spread-page" x={x} y={0} width={w} height={h} />
        <rect
          className="spread-block"
          x={textX}
          y={m.top}
          width={textW}
          height={h - m.top - m.bottom}
        />
        {eff.runningHeads && (
          <rect
            className="spread-head"
            x={textX + textW * 0.3}
            y={m.top / 2 - 1}
            width={textW * 0.4}
            height={2}
          />
        )}
        {Array.from({ length: Math.min(lines, 60) }, (_, i) => (
          <rect
            key={i}
            className="spread-line"
            x={textX}
            y={m.top + i * step + step * 0.35}
            width={i % 7 === 6 ? textW * 0.55 : textW}
            height={Math.max(0.6, step * 0.3)}
          />
        ))}
        {eff.pageNumbers && (
          <rect
            className="spread-head"
            x={textX + textW / 2 - 3}
            y={h - m.bottom / 2 - 1}
            width={6}
            height={2}
          />
        )}
      </g>
    );
  };
  return (
    <figure className="book-preview">
      <svg
        viewBox={`-4 -4 ${w * 2 + 8} ${h + 8}`}
        role="img"
        aria-label={t('pages.book.layout.previewLabel', { width: w, height: h })}
      >
        {page(0, true)}
        {page(w, false)}
        <line className="spread-spine" x1={w} y1={0} x2={w} y2={h} />
      </svg>
      <figcaption>{t('pages.book.layout.previewCaption', { width: w, height: h })}</figcaption>
    </figure>
  );
}
