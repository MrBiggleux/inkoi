import { parseInline } from '@/help';

/**
 * Notes d'une version telles que le site les publie (Markdown simple, nettoyé par le site :
 * titres `###`, listes `*` ou `-`, paragraphes) ; `code` et **gras** dans le texte.
 */
export function UpdateNotes({ source }: { source: string }) {
  const blocks: { kind: 'h' | 'p' | 'ul'; lines: string[] }[] = [];
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^[*-]\s+(.*)$/.exec(line);
    if (heading) blocks.push({ kind: 'h', lines: [heading[1]] });
    else if (item) {
      const last = blocks.at(-1);
      if (last?.kind === 'ul') last.lines.push(item[1]);
      else blocks.push({ kind: 'ul', lines: [item[1]] });
    } else blocks.push({ kind: 'p', lines: [line] });
  }
  return (
    <>
      {blocks.map((block, i) => {
        if (block.kind === 'h') return <h4 key={i}>{inline(block.lines[0])}</h4>;
        if (block.kind === 'p') return <p key={i}>{inline(block.lines[0])}</p>;
        return (
          <ul key={i}>
            {block.lines.map((line, j) => (
              <li key={j}>{inline(line)}</li>
            ))}
          </ul>
        );
      })}
    </>
  );
}

/** Texte en ligne : les liens de l'aide (`#sujet`) n'ont pas de sens ici, ils restent du texte. */
function inline(text: string) {
  return parseInline(text).map((part, i) =>
    part.kind === 'code' ? (
      <code key={i}>{part.text}</code>
    ) : part.kind === 'bold' ? (
      <strong key={i}>{part.text}</strong>
    ) : (
      part.text
    ),
  );
}
