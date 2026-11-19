import { Fragment, type ReactNode } from 'react';
import { openExternal } from '@/lib/links';
import { markdownBlocks } from './markdownBlocks';

/**
 * Rendu léger du Markdown d'une réponse (#7) : titres, listes, cases, citations, paragraphes, et en
 * ligne gras, italique, code et liens. Uniquement des nœuds React (jamais de HTML injecté) ; ce
 * qui n'est pas reconnu reste du texte. Les liens s'ouvrent dans le navigateur du système.
 */

const INLINE =
  /(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (!part) return null;
    if (/^(\*\*|__)/.test(part) && part.length > 4)
      return <strong key={i}>{inline(part.slice(2, -2))}</strong>;
    if (/^`/.test(part)) return <code key={i}>{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const href = link[2];
      // Seules les adresses web s'ouvrent ; le reste reste du texte.
      if (!/^https?:\/\//i.test(href)) return <Fragment key={i}>{link[1]}</Fragment>;
      return (
        <a
          key={i}
          href={href}
          onClick={(e) => {
            e.preventDefault();
            void openExternal(href);
          }}
        >
          {link[1]}
        </a>
      );
    }
    if (/^[*_]/.test(part) && part.length > 2) return <em key={i}>{inline(part.slice(1, -1))}</em>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

export function MarkdownText({ text }: { text: string }) {
  return (
    <div className="md-text">
      {markdownBlocks(text).map((block, i) => {
        switch (block.kind) {
          case 'heading':
            return (
              <p key={i} className={`md-heading level-${Math.min(block.level, 3)}`}>
                {inline(block.text)}
              </p>
            );
          case 'list': {
            const List = block.ordered ? 'ol' : 'ul';
            return (
              <List key={i}>
                {block.items.map((item, j) => (
                  <li key={j} className={item.checked === null ? undefined : 'md-task'}>
                    {item.checked !== null && (
                      <span aria-hidden className="md-check">
                        {item.checked ? '☑' : '☐'}
                      </span>
                    )}
                    {inline(item.text)}
                  </li>
                ))}
              </List>
            );
          }
          case 'quote':
            return <blockquote key={i}>{inline(block.text)}</blockquote>;
          case 'code':
            return (
              <pre key={i}>
                <code>{block.text}</code>
              </pre>
            );
          default:
            return <p key={i}>{inline(block.text)}</p>;
        }
      })}
    </div>
  );
}
