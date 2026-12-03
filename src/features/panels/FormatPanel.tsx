import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import {
  Ban,
  LayoutGrid,
  Link2,
  List,
  ListChecks,
  ListCollapse,
  ListIndentDecrease,
  ListIndentIncrease,
  ListOrdered,
  PanelLeft,
  PanelRight,
  PanelTop,
  Play,
  Quote,
  RectangleHorizontal,
  RotateCcw,
  Square,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  type LucideIcon,
} from 'lucide-react';
import { useId, useMemo, type ReactNode } from 'react';
import { Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { FONTS } from '@/features/appearance/model';
import { editorKey, useActiveEditor } from '@/features/editor/activeEditor';
import {
  ATTACHMENT_LAYOUT_ICONS,
  attachmentLayoutLabel,
  selectedAttachment,
  setAttachmentLayout,
} from '@/features/editor/attachmentLayout';
import { CALLOUT_TONES, insertToggle } from '@/features/editor/blocks';
import {
  changeIndent,
  formatState,
  MAX_INDENT,
  setAlign,
  setBlockBackground,
  setDecoration,
  setFont,
  setTextStyle,
  TEXT_STYLES,
  type Align,
  type Decoration,
} from '@/features/editor/blockFormat';
import { textColorLabel, toneLabel } from '@/features/editor/colorLabels';
import { LinkButton } from '@/features/editor/LinkTools';
import { setTextPaint, textPaintOf } from '@/features/editor/paint';
import { PaintRow } from '@/features/editor/PaintPicker';
import {
  linkOnlyParagraph,
  linkPreviewToParagraph,
  paragraphToLinkPreview,
  restoreSiteText,
  selectedLinkPreview,
  setLinkPreviewAttrs,
} from '@/features/editor/linkLayout';
import { useEditable } from '@/features/editor/useEditable';
import { attachmentLayoutOf, attachmentLayoutsFor, fileOf } from '@/lib/attachmentLayout';
import { toEmbed } from '@/lib/embed';
import { canRestore, layoutsFor, linkLayoutOf, type LinkLayout } from '@/lib/linkLayout';
import { domainOf } from '@/lib/links';
import { CLEAR_TOOL, MARK_TOOLS, readMarks } from '@/features/editor/markTools';
import { hasCharacterFormat } from '@/features/editor/textMarks';
import { CARD_COLUMNS, pageLinksAround, setPageDisplay } from '@/features/editor/pageDisplay';
import { TEXT_COLORS, translucent } from '@/features/theme/contentColors';
import type { FontStack } from '@/features/theme/tokens';
import { useT } from '@/i18n';
import { shortcutText, type ShortcutName } from '@/lib/shortcuts';
import './panels.css';

/**
 * Panneau « Format » (#317), façon Craft : style du texte, marques, lien, listes, citation, retrait,
 * alignement, décorations Focus et Bloc, fond, couleur et police du bloc au curseur (ou des blocs
 * sélectionnés). Sur un bloc page : affichage en lien ou en carte, en grille de 1 à 3 colonnes.
 * Sur une pièce jointe : sa disposition (ligne, carte, lecteur).
 * Sur un aperçu de lien : sa disposition (ligne, petite carte, carte, lecteur), son titre et sa
 * description ; sur un paragraphe fait d'un seul lien, sa transformation en aperçu.
 * Depuis l'ADR 0019 §2, il tient lieu de barre de mise en forme (masquée par défaut) : tout ce
 * qu'elle offrait pour le texte et les blocs est ici.
 * Tout se règle au clavier (Tab entre les boutons, Entrée ou Espace) ; l'éditeur garde la
 * sélection, chaque bouton lui rend le focus.
 */
export function FormatPanel() {
  const t = useT();
  const editor = useActiveEditor((s) => s.editor);
  if (!editor) return <EmptyState kind="start" compact title={t('panels.format.noDocument')} />;
  return <Format key={editorKey(editor)} editor={editor} />;
}

/** État affiché, relu à chaque transaction ; comparé champ par champ pour éviter les rendus. */
function readState(editor: Editor) {
  const links = pageLinksAround(editor);
  return {
    ...formatState(editor),
    ...readMarks(editor),
    formatted: hasCharacterFormat(editor),
    highlightColor: textPaintOf(editor, 'highlight'),
    // Lu par `LinkButton` à son rendu : suivi ici pour que le panneau se redessine avec lui.
    link: editor.isActive('link'),
    quote: editor.isActive('blockquote'),
    taskList: editor.isActive('taskList'),
    toggle: editor.isActive('details'),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    inList: editor.isActive('listItem') || editor.isActive('taskItem'),
    color: textPaintOf(editor, 'text'),
    pages: links.length,
    ...readLinkPreview(editor),
    // Nœud du document (immuable) : il ne change que si la pièce jointe, elle, a changé.
    file: selectedAttachment(editor.state)?.node ?? null,
    display: (links[0]?.attrs.display as string | undefined) ?? 'link',
    columns: Number(links[0]?.attrs.columns ?? 1),
  };
}
type State = ReturnType<typeof readState>;

/**
 * Aperçu de lien sélectionné, ou paragraphe qui ne contient qu'un lien : disposition et textes
 * (`linkLayout.ts`). Des valeurs simples, que `sameState` compare une à une.
 */
function readLinkPreview(editor: Editor) {
  const found = selectedLinkPreview(editor.state);
  const inText = found ? null : linkOnlyParagraph(editor.state);
  const attrs = found?.node.attrs ?? {};
  const str = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    linkUrl: found ? str(attrs.url) : (inText?.url ?? ''),
    linkLayout: found ? linkLayoutOf(attrs) : inText ? ('inText' as const) : null,
    linkTitle: str(attrs.title),
    linkDescription: str(attrs.description),
    linkSiteTitle: str(attrs.siteTitle),
    linkSiteDescription: str(attrs.siteDescription),
    linkRestoreTitle: found ? canRestore(attrs, 'title') : false,
    linkRestoreDescription: found ? canRestore(attrs, 'description') : false,
  };
}

const LAYOUT_ICONS: Record<LinkLayout | 'inText', LucideIcon> = {
  inText: Link2,
  row: RectangleHorizontal,
  small: PanelRight,
  card: PanelTop,
  player: Play,
};
const sameState = (a: State | null, b: State | null) =>
  !!a && !!b && (Object.keys(a) as (keyof State)[]).every((k) => a[k] === b[k]);

const ALIGN_ICONS: Record<Align, LucideIcon> = {
  left: TextAlignStart,
  center: TextAlignCenter,
  right: TextAlignEnd,
  justify: TextAlignJustify,
};
const ALIGN_SHORTCUTS: Partial<Record<Align, ShortcutName>> = {
  center: 'alignCenter',
  right: 'alignRight',
  justify: 'alignJustify',
};

function Format({ editor }: { editor: Editor }) {
  const t = useT();
  const fieldId = useId();
  // Astuce React : `useEditorState` abonne le panneau à l'éditeur (comme un `select` de NgRx) ;
  // `equalityFn` ne redessine que si un champ affiché a changé.
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => readState(e),
    equalityFn: sameState,
  });
  const fonts = useMemo(
    () => [
      { value: '', label: t('panels.format.fontDefault') },
      ...FONTS.map((f) => ({ value: f, label: t(`appearance.typography.fonts.${f}`) })),
    ],
    [t],
  );
  const editable = useEditable(editor);
  if (!s) return null;
  const run = (fn: () => unknown) => () => void fn();
  // Entrée ou Échap dans un champ du lien : retour au document, le bloc toujours sélectionné.
  const backToEditor = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    editor.commands.focus();
  };
  const chain = () => editor.chain().focus();
  // Infobulle avec le raccourci de la même commande : sans la barre, c'est ici qu'on l'apprend.
  const withKeys = (label: string, name: ShortcutName) =>
    t('common.withShortcut', { label, keys: shortcutText(name, t) });

  return (
    <div className="side-panel format-panel">
      {/* Aperçu de lien sélectionné : sa disposition et ses textes d'abord, comme dans Craft. */}
      {s.linkLayout && (
        <Section title={t('panels.format.linkLayout')}>
          {(['inText', ...layoutsFor(s.linkUrl)] as const).map((layout) => {
            const label =
              layout === 'player' && !toEmbed(s.linkUrl)?.video
                ? t('editor.links.layouts.embedded')
                : t(`editor.links.layouts.${layout}`);
            return (
              <Tool
                key={layout}
                icon={LAYOUT_ICONS[layout]}
                label={label}
                text={label}
                on={s.linkLayout === layout}
                run={run(() =>
                  layout === 'inText'
                    ? linkPreviewToParagraph(editor)
                    : s.linkLayout === 'inText'
                      ? paragraphToLinkPreview(editor, layout)
                      : setLinkPreviewAttrs(editor, { layout }),
                )}
              />
            );
          })}
        </Section>
      )}

      {/* Pièce jointe sélectionnée : sa disposition, avec les mêmes mots ; rien en lecture seule. */}
      {s.file && editable && (
        <Section title={t('panels.format.linkLayout')}>
          {attachmentLayoutsFor(fileOf(s.file.attrs)).map((layout) => {
            const label = attachmentLayoutLabel(t, layout, fileOf(s.file!.attrs));
            return (
              <Tool
                key={layout}
                icon={ATTACHMENT_LAYOUT_ICONS[layout]}
                label={label}
                text={label}
                on={attachmentLayoutOf(s.file!.attrs) === layout}
                run={run(() =>
                  setAttachmentLayout(editor, selectedAttachment(editor.state)?.pos, layout),
                )}
              />
            );
          })}
        </Section>
      )}

      {s.linkLayout && s.linkLayout !== 'inText' && (
        <Section title={t('panels.format.linkTexts')}>
          {/* Le bouton « Rétablir » est hors de l'étiquette : le nom du champ reste le sien. */}
          <div className="format-field">
            <label htmlFor={`${fieldId}-title`}>{t('editor.links.title')}</label>
            <span className="format-field-row">
              <input
                id={`${fieldId}-title`}
                className="input"
                value={s.linkTitle}
                placeholder={s.linkSiteTitle || domainOf(s.linkUrl)}
                onChange={(e) => setLinkPreviewAttrs(editor, { title: e.target.value || null })}
                onKeyDown={backToEditor}
              />
              <Tool
                icon={RotateCcw}
                label={t('editor.links.restoreTitle')}
                disabled={!s.linkRestoreTitle}
                run={run(() => restoreSiteText(editor, 'title'))}
              />
            </span>
          </div>
          <div className="format-field">
            <label htmlFor={`${fieldId}-description`}>{t('editor.links.description')}</label>
            <span className="format-field-row">
              <textarea
                id={`${fieldId}-description`}
                className="input"
                rows={3}
                value={s.linkDescription}
                placeholder={s.linkSiteDescription}
                onChange={(e) =>
                  setLinkPreviewAttrs(editor, { description: e.target.value || null })
                }
                onKeyDown={(e) => e.key === 'Escape' && backToEditor(e)}
              />
              <Tool
                icon={RotateCcw}
                label={t('editor.links.restoreDescription')}
                disabled={!s.linkRestoreDescription}
                run={run(() => restoreSiteText(editor, 'description'))}
              />
            </span>
          </div>
        </Section>
      )}

      <Section title={t('panels.format.style')}>
        <div className="format-styles" role="group" aria-label={t('panels.format.style')}>
          {TEXT_STYLES.map((style) => (
            <button
              key={style}
              type="button"
              className={`format-style style-${style}`}
              aria-pressed={s.textStyle === style}
              onClick={run(() => setTextStyle(editor, style))}
            >
              {t(`panels.format.styles.${style}`)}
            </button>
          ))}
        </div>
      </Section>

      <Section title={t('panels.format.text')}>
        {MARK_TOOLS.map((tool) => {
          const label = t(tool.label);
          return (
            <Tool
              key={tool.mark}
              icon={tool.icon}
              label={tool.shortcut ? withKeys(label, tool.shortcut) : label}
              on={s[tool.mark]}
              run={run(() => tool.toggle(chain()).run())}
            />
          );
        })}
        {/* Lien : le bouton de la barre flottante, avec la saisie de l'adresse sur place. Échap
            (saisie abandonnée) rend le focus au texte au lieu de le laisser retomber sur la page. */}
        <span
          className="format-link"
          onKeyDown={(e) => e.key === 'Escape' && editor.commands.focus()}
        >
          <LinkButton editor={editor} />
        </span>
        <Tool
          icon={CLEAR_TOOL.icon}
          label={withKeys(t(CLEAR_TOOL.label), CLEAR_TOOL.shortcut)}
          disabled={!s.formatted}
          run={run(() => chain().clearFormatting().run())}
        />
      </Section>

      <Section title={t('panels.format.blocks')}>
        <Tool
          icon={ListChecks}
          label={withKeys(t('panels.format.checkbox'), 'taskList')}
          on={s.taskList}
          run={run(() => chain().toggleTaskList().run())}
        />
        <Tool
          icon={ListCollapse}
          label={t('panels.format.toggle')}
          on={s.toggle}
          run={run(() => !s.toggle && insertToggle(editor))}
        />
        <Tool
          icon={List}
          label={withKeys(t('panels.format.bulletList'), 'bulletList')}
          on={s.bulletList}
          run={run(() => chain().toggleBulletList().run())}
        />
        <Tool
          icon={ListOrdered}
          label={withKeys(t('panels.format.orderedList'), 'orderedList')}
          on={s.orderedList}
          run={run(() => chain().toggleOrderedList().run())}
        />
        <Tool
          icon={Quote}
          label={t('editor.docBar.quote')}
          on={s.quote}
          run={run(() => chain().toggleBlockquote().run())}
        />
      </Section>

      <Section title={t('panels.format.layout')}>
        <Tool
          icon={ListIndentDecrease}
          label={t('panels.format.outdent')}
          disabled={!s.inList && s.indent === 0}
          run={run(() => changeIndent(editor, -1))}
        />
        <Tool
          icon={ListIndentIncrease}
          label={t('panels.format.indent')}
          disabled={!s.inList && s.indent >= MAX_INDENT}
          run={run(() => changeIndent(editor, 1))}
        />
        <span className="format-sep" aria-hidden />
        {(Object.keys(ALIGN_ICONS) as Align[]).map((align) => {
          const shortcut = ALIGN_SHORTCUTS[align];
          const label = t(`panels.format.align.${align}`);
          return (
            <Tool
              key={align}
              icon={ALIGN_ICONS[align]}
              label={shortcut ? withKeys(label, shortcut) : label}
              on={s.align === align}
              run={run(() => setAlign(editor, align === 'left' ? null : align))}
            />
          );
        })}
      </Section>

      <Section title={t('panels.format.decoration')}>
        {(
          [
            [null, Ban, t('panels.format.decorations.none')],
            ['focus', PanelLeft, t('panels.format.decorations.focus')],
            ['block', Square, t('panels.format.decorations.block')],
          ] as [Decoration | null, LucideIcon, string][]
        ).map(([value, icon, label]) => (
          <Tool
            key={value ?? 'none'}
            icon={icon}
            label={label}
            text={label}
            on={s.decoration === value}
            run={run(() => setDecoration(editor, value))}
          />
        ))}
        <p className="hint">{t('panels.format.decorationHint')}</p>
      </Section>

      <Section title={t('editor.blockMenu.background')}>
        <div className="block-color-grid">
          <button
            type="button"
            aria-pressed={!s.background}
            title={t('editor.colors.none')}
            aria-label={t('editor.colors.backgroundNamed', {
              color: t('editor.colors.none').toLowerCase(),
            })}
            onClick={run(() => setBlockBackground(editor, null))}
          >
            ∅
          </button>
          {CALLOUT_TONES.map((tone) => (
            <button
              key={tone}
              type="button"
              className="bg-swatch"
              data-bg={tone}
              aria-pressed={s.background === tone}
              aria-label={t('editor.colors.backgroundNamed', {
                color: toneLabel(tone).toLowerCase(),
              })}
              title={toneLabel(tone)}
              onClick={run(() => setBlockBackground(editor, tone))}
            />
          ))}
        </div>
        <PaintRow editor={editor} target="background" value={s.background} />
      </Section>

      <Section title={t('panels.format.color')}>
        <div className="block-color-grid">
          <button
            type="button"
            aria-pressed={!s.color}
            title={t('editor.colors.default')}
            aria-label={t('editor.colors.default')}
            onClick={run(() => setTextPaint(editor, 'text', null))}
          >
            A
          </button>
          {TEXT_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              className="format-text-color"
              // Couleur de contenu (contentColors.ts), posée en variable locale.
              style={{ '--swatch': c.color } as React.CSSProperties}
              aria-pressed={s.color === c.color}
              title={textColorLabel(c.id)}
              aria-label={textColorLabel(c.id)}
              onClick={run(() => setTextPaint(editor, 'text', c.color))}
            >
              A
            </button>
          ))}
        </div>
        <PaintRow editor={editor} target="text" value={s.color} />
      </Section>

      <Section title={t('editor.colors.highlight')}>
        <div className="block-color-grid">
          <button
            type="button"
            aria-pressed={!s.highlight}
            title={t('editor.colors.none')}
            aria-label={t('editor.colors.highlightNamed', {
              color: t('editor.colors.none').toLowerCase(),
            })}
            onClick={run(() => setTextPaint(editor, 'highlight', null))}
          >
            ∅
          </button>
          {TEXT_COLORS.map((c) => {
            // Même teinte translucide que le menu de couleur de la barre flottante.
            const color = translucent(c.color);
            return (
              <button
                key={c.id}
                type="button"
                className="format-highlight"
                // Couleur de contenu (contentColors.ts), posée en variable locale.
                style={{ '--swatch': color } as React.CSSProperties}
                aria-pressed={s.highlightColor === color}
                title={textColorLabel(c.id)}
                aria-label={t('editor.colors.highlightNamed', {
                  color: textColorLabel(c.id).toLowerCase(),
                })}
                onClick={run(() => setTextPaint(editor, 'highlight', color))}
              >
                A
              </button>
            );
          })}
        </div>
        <PaintRow editor={editor} target="highlight" value={s.highlightColor} />
      </Section>

      <Section title={t('panels.format.font')}>
        <Select
          value={s.font ?? ''}
          options={fonts}
          aria-label={t('panels.format.font')}
          onChange={(font) => setFont(editor, (font || null) as FontStack | null)}
        />
      </Section>

      {s.pages > 0 && (
        <Section title={t('panels.format.page')}>
          <Tool
            icon={Link2}
            label={t('panels.format.pageLink')}
            text={t('panels.format.pageLink')}
            on={s.display !== 'card'}
            run={run(() => setPageDisplay(editor, { display: 'link' }))}
          />
          <Tool
            icon={LayoutGrid}
            label={t('panels.format.pageCard')}
            text={t('panels.format.pageCard')}
            on={s.display === 'card'}
            run={run(() => setPageDisplay(editor, { display: 'card' }))}
          />
          {s.display === 'card' && (
            <div className="format-columns" role="group" aria-label={t('panels.format.columns')}>
              <span>{t('panels.format.columns')}</span>
              {CARD_COLUMNS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="format-tool"
                  aria-pressed={s.columns === n}
                  aria-label={t('panels.format.columnsCount', { count: n })}
                  onClick={run(() => setPageDisplay(editor, { columns: n }))}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          <p className="hint">{t('panels.format.pageHint', { count: s.pages })}</p>
        </Section>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="format-section" aria-label={title}>
      <h4>{title}</h4>
      <div className="format-tools">{children}</div>
    </section>
  );
}

/** Bouton d'outil : icône (et texte facultatif), état « enfoncé » annoncé aux lecteurs d'écran. */
function Tool({
  icon: Icon,
  label,
  text,
  on,
  disabled,
  run,
}: {
  icon: LucideIcon;
  label: string;
  text?: string;
  on?: boolean;
  disabled?: boolean;
  run: () => void;
}) {
  return (
    <button
      type="button"
      className={`format-tool${text ? ' with-text' : ''}`}
      aria-pressed={on === undefined ? undefined : on}
      aria-label={text ? undefined : label}
      title={label}
      disabled={disabled}
      onClick={run}
    >
      <Icon size={16} aria-hidden />
      {text && <span>{text}</span>}
    </button>
  );
}
