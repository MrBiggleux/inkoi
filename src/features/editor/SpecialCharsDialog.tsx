import type { Editor } from '@tiptap/core';
import { Search } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import {
  charName,
  charShort,
  codePoint,
  recentSpecialChars,
  recordSpecialChar,
  searchSpecialChars,
  SPECIAL_CHAR_GROUPS,
  useSpecialChars,
  type SpecialChar,
  type SpecialCharGroup,
} from './specialChars';
import './specialChars.css';

const GROUPS = Object.keys(SPECIAL_CHAR_GROUPS) as SpecialCharGroup[];

/**
 * Flèches dans les grilles : gauche et droite d'une case à l'autre, haut et bas vers la case de la
 * rangée voisine la plus proche en largeur (une case nommée en prend plusieurs, et les sections se
 * suivent : la recherche géométrique passe de l'une à l'autre).
 */
function moveInGrids(e: KeyboardEvent<HTMLElement>) {
  const cells = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button.sc-cell')];
  const index = cells.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  let next: HTMLButtonElement | undefined;
  if (e.key === 'ArrowLeft') next = cells[index - 1];
  else if (e.key === 'ArrowRight') next = cells[index + 1];
  else if (e.key === 'Home') next = cells[0];
  else if (e.key === 'End') next = cells.at(-1);
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const from = cells[index].getBoundingClientRect();
    const x = from.left + from.width / 2;
    const down = e.key === 'ArrowDown';
    // Rangée voisine : la plus proche au-dessus ou au-dessous, puis la case la plus proche en x.
    const rows = cells
      .map((cell) => ({ cell, rect: cell.getBoundingClientRect() }))
      .filter(({ rect }) => (down ? rect.top > from.top + 1 : rect.top < from.top - 1));
    if (rows.length) {
      const rowTop = down
        ? Math.min(...rows.map((r) => r.rect.top))
        : Math.max(...rows.map((r) => r.rect.top));
      next = rows
        .filter((r) => Math.abs(r.rect.top - rowTop) < 1)
        .sort(
          (a, b) =>
            Math.abs(a.rect.left + a.rect.width / 2 - x) -
            Math.abs(b.rect.left + b.rect.width / 2 - x),
        )[0]?.cell;
    }
  } else return;
  e.preventDefault();
  next?.focus();
  next?.scrollIntoView({ block: 'nearest' });
}

/** Fenêtre « Caractères spéciaux » d'un éditeur : ouverte quand c'est lui que vise le store. */
export function SpecialCharsDialog({ editor }: { editor: Editor }) {
  const open = useSpecialChars((s) => s.editor === editor);
  const t = useT();
  if (!open) return null;
  return <SpecialCharsPicker editor={editor} title={t('specialChars.title')} />;
}

function SpecialCharsPicker({ editor, title }: { editor: Editor; title: string }) {
  const t = useT();
  const [query, setQuery] = useState('');
  // Lus une fois à l'ouverture : la liste ne bouge pas sous le pointeur.
  const [recents] = useState(recentSpecialChars);
  // Caractère montré dans le pied : celui qui a le focus ou le pointeur.
  const [shown, setShown] = useState<SpecialChar | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const sections = useMemo((): [string, SpecialChar[]][] => {
    if (query.trim()) return [['', searchSpecialChars(query)]];
    return [
      ...(recents.length ? [['recent', recents] as [string, SpecialChar[]]] : []),
      ...GROUPS.map((g): [string, SpecialChar[]] => [g, [...SPECIAL_CHAR_GROUPS[g]]]),
    ];
  }, [query, recents]);
  const found = sections.reduce((n, [, chars]) => n + chars.length, 0);

  // Le focus revient au texte avant que la fenêtre ne se ferme : elle ne le rend alors pas à
  // l'élément d'origine (bouton du panneau Insérer, de la barre, palette), et la saisie reprend.
  const close = () => {
    if (!editor.isDestroyed) editor.view.focus();
    useSpecialChars.setState({ editor: null });
  };
  const insert = (c: SpecialChar) => {
    recordSpecialChar(c.id);
    if (!editor.isDestroyed && editor.isEditable)
      // `insertText` remplace la sélection et garde les marques du curseur ; `insertContent`
      // lirait la chaîne comme du HTML et perdrait une espace seule.
      editor
        .chain()
        .command(({ tr }) => {
          tr.insertText(c.char);
          return true;
        })
        .scrollIntoView()
        .run();
    close();
  };

  const firstCell = () => scroller.current?.querySelector<HTMLButtonElement>('button.sc-cell');

  return (
    <Modal open onClose={close} title={title} className="sc-dialog" width={460}>
      <div className="sc-body">
        <label className="sc-search">
          <Search size={14} aria-hidden />
          <input
            className="input"
            type="search"
            data-autofocus
            value={query}
            placeholder={t('specialChars.search')}
            aria-label={t('specialChars.search')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                firstCell()?.focus();
              } else if (e.key === 'Enter') {
                // Entrée dans la recherche : le premier caractère trouvé.
                e.preventDefault();
                const first = sections[0]?.[1][0];
                if (first) insert(first);
              }
            }}
          />
        </label>
        {!query.trim() && (
          <nav className="sc-groups" aria-label={t('specialChars.grid')}>
            {sections.map(([group]) => (
              <button
                key={group}
                type="button"
                className="chip"
                onClick={() =>
                  scroller.current
                    ?.querySelector(`[data-group="${group}"]`)
                    ?.scrollIntoView({ block: 'start' })
                }
              >
                {t(`specialChars.groups.${group as SpecialCharGroup | 'recent'}`)}
              </button>
            ))}
          </nav>
        )}
        <div
          ref={scroller}
          className="sc-scroll"
          onKeyDown={moveInGrids}
          onMouseLeave={() => setShown(null)}
        >
          {found === 0 && <p className="faint sc-empty">{t('specialChars.empty')}</p>}
          {sections.map(([group, chars]) =>
            chars.length === 0 ? null : (
              <section
                key={group || 'results'}
                data-group={group}
                aria-label={
                  group ? t(`specialChars.groups.${group as SpecialCharGroup | 'recent'}`) : title
                }
              >
                {group && (
                  <h3 className="panel-heading">
                    {t(`specialChars.groups.${group as SpecialCharGroup | 'recent'}`)}
                  </h3>
                )}
                <div className="sc-grid">
                  {chars.map((c) => {
                    const name = charName(t, c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`sc-cell${c.named ? ' named' : ''}`}
                        title={
                          c.id === 'nbsp'
                            ? t('common.withShortcut', {
                                label: `${name} · ${codePoint(c.char)}`,
                                keys: shortcutText('nbsp', t),
                              })
                            : `${name} · ${codePoint(c.char)}`
                        }
                        aria-label={name}
                        onClick={() => insert(c)}
                        onFocus={() => setShown(c)}
                        onMouseEnter={() => setShown(c)}
                      >
                        {c.named ? charShort(t, c.id) : c.char}
                      </button>
                    );
                  })}
                </div>
              </section>
            ),
          )}
        </div>
        <footer className="sc-preview" aria-hidden>
          {shown ? (
            <>
              <span className="sc-glyph">{shown.named ? '␣' : shown.char}</span>
              <span className="sc-name">
                <strong>{charName(t, shown.id)}</strong>
                <span className="faint">{codePoint(shown.char)}</span>
              </span>
            </>
          ) : (
            <span className="faint">{t('specialChars.hint')}</span>
          )}
        </footer>
      </div>
    </Modal>
  );
}
