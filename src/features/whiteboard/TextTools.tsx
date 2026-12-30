import {
  Bold,
  ExternalLink,
  Italic,
  Link2,
  Link2Off,
  List,
  ListChecks,
  ListOrdered,
  Strikethrough,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { Popover, useAnchor } from '@/components/Popover';
import { pickerKeys } from '@/features/editor/InlinePagePicker';
import { useT } from '@/i18n';
import { foldedIncludes, foldQuery } from '@/lib/fold';
import { domainOf, toUrl } from '@/lib/links';
import { shortcutText, type ShortcutName } from '@/lib/shortcuts';
import { useWorkspace } from '@/store/workspace';
import type { ListKind, RichLink } from './richText';
import { useTextTools, type TextMark } from './textSession';

const MARKS: readonly [TextMark, LucideIcon][] = [
  ['bold', Bold],
  ['italic', Italic],
  ['strike', Strikethrough],
];
const LISTS: readonly [ListKind, ShortcutName, LucideIcon][] = [
  ['bullet', 'bulletList', List],
  ['number', 'orderedList', ListOrdered],
  ['check', 'taskList', ListChecks],
];

/**
 * Commandes du texte en cours d'écriture (issue 703), dans la barre de la sélection et à la place
 * de ce qui y règle l'objet entier : gras, italique, barré, listes, lien. Elles agissent sur ce qui
 * est choisi dans le texte, ou sur ce qui va être tapé, et le focus y revient.
 */
export function TextTools({ onOpenLink }: { onOpenLink: (link: RichLink) => void }) {
  const t = useT();
  const { state, handle } = useTextTools();
  const link = useAnchor();
  const tip = (label: string, name: ShortcutName) => `${label} (${shortcutText(name, t)})`;
  return (
    <>
      {MARKS.map(([mark, Icon]) => (
        <button
          key={mark}
          type="button"
          className={`icon-btn${state[mark] ? ' active' : ''}`}
          title={tip(t(`whiteboard.bar.${mark}`), mark)}
          aria-label={t(`whiteboard.bar.${mark}`)}
          aria-pressed={state[mark]}
          onClick={() => handle?.mark(mark)}
        >
          <Icon size={16} aria-hidden />
        </button>
      ))}
      {LISTS.map(([list, name, Icon]) => (
        <button
          key={list}
          type="button"
          className={`icon-btn${state.list === list ? ' active' : ''}`}
          title={tip(t(`whiteboard.bar.lists.${list}`), name)}
          aria-label={t(`whiteboard.bar.lists.${list}`)}
          aria-pressed={state.list === list}
          onClick={() => handle?.list(list)}
        >
          <Icon size={16} aria-hidden />
        </button>
      ))}
      <button
        type="button"
        className={`icon-btn${state.link || link.anchor ? ' active' : ''}`}
        title={t('whiteboard.bar.link')}
        aria-label={t('whiteboard.bar.link')}
        aria-haspopup="dialog"
        aria-expanded={!!link.anchor}
        onClick={link.toggle}
      >
        <Link2 size={16} aria-hidden />
      </button>
      <Popover
        anchor={link.anchor}
        onClose={() => {
          link.close();
          handle?.focus();
        }}
        placement="top-start"
      >
        <LinkPicker
          current={state.link}
          onOpen={onOpenLink}
          onPick={(next, title) => {
            link.close();
            handle?.link(next, title);
          }}
        />
      </Popover>
    </>
  );
}

/** Choix de la cible d'un lien : une page d'Inkoi par son titre, ou une adresse tapée ou collée. */
function LinkPicker({
  current,
  onPick,
  onOpen,
}: {
  current: RichLink | null;
  onPick: (link: RichLink | null, title?: string) => void;
  onOpen: (link: RichLink) => void;
}) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const [query, setQuery] = useState(current && 'url' in current ? current.url : '');
  const url = toUrl(query);
  const choices = useMemo(() => {
    const q = foldQuery(query);
    return pages
      .filter((page) => foldedIncludes(page.title || t('common.untitled'), q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 6);
  }, [pages, query, t]);
  const pickPage = (page: (typeof choices)[number]) =>
    onPick({ page: page.id }, page.title || t('common.untitled'));
  const first = () =>
    url ? onPick({ url }, domainOf(url)) : choices[0] ? pickPage(choices[0]) : undefined;
  return (
    // Échap est au popover, qui rend le focus au texte.
    <div
      className="wb-link-picker"
      role="group"
      aria-label={t('whiteboard.bar.link')}
      onKeyDown={(event) => event.key !== 'Escape' && pickerKeys(event, () => {})}
    >
      <input
        className="input"
        autoFocus
        value={query}
        placeholder={t('whiteboard.bar.linkSearch')}
        aria-label={t('whiteboard.bar.linkSearch')}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          first();
        }}
      />
      <div className="wb-link-choices">
        {url ? (
          <button type="button" className="menu-item" onClick={first}>
            <Link2 size={16} aria-hidden />
            <span className="wb-link-text">{domainOf(url)}</span>
          </button>
        ) : (
          choices.map((page) => (
            <button
              key={page.id}
              type="button"
              className="menu-item"
              onClick={() => pickPage(page)}
            >
              <PageIcon kind={page.kind} icon={page.icon} size={16} />
              <span className="wb-link-text">{page.title || t('common.untitled')}</span>
            </button>
          ))
        )}
        {!url && !choices.length && <p className="hint">{t('whiteboard.bar.linkNone')}</p>}
        {current && (
          <>
            <button type="button" className="menu-item" onClick={() => onOpen(current)}>
              <ExternalLink size={16} aria-hidden />
              <span className="wb-link-text">{t('whiteboard.bar.openLink')}</span>
            </button>
            <button type="button" className="menu-item" onClick={() => onPick(null)}>
              <Link2Off size={16} aria-hidden />
              <span className="wb-link-text">{t('whiteboard.bar.removeLink')}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Liens d'un objet choisi : le seul s'ouvre aussitôt, plusieurs se choisissent dans une liste. */
export function OpenLinks({
  links,
  onOpen,
}: {
  links: readonly { link: RichLink; text: string }[];
  onOpen: (link: RichLink) => void;
}) {
  const t = useT();
  const menu = useAnchor();
  const many = links.length > 1;
  const label = t(many ? 'whiteboard.bar.openLinks' : 'whiteboard.bar.openLink');
  return (
    <>
      <button
        type="button"
        className={`icon-btn${menu.anchor ? ' active' : ''}`}
        title={label}
        aria-label={label}
        aria-haspopup={many ? 'dialog' : undefined}
        aria-expanded={many ? !!menu.anchor : undefined}
        onClick={(event) => (many ? menu.toggle(event) : onOpen(links[0].link))}
      >
        <ExternalLink size={16} aria-hidden />
      </button>
      <Popover anchor={menu.anchor} onClose={menu.close} placement="top-start">
        <div
          className="wb-link-choices"
          role="group"
          aria-label={label}
          onKeyDown={(event) => event.key !== 'Escape' && pickerKeys(event, () => {})}
        >
          {links.map(({ link, text }, n) => (
            <button key={n} type="button" className="menu-item" onClick={() => onOpen(link)}>
              <Link2 size={16} aria-hidden />
              <span className="wb-link-text">{text}</span>
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}
