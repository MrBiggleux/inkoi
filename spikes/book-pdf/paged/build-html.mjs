// Spike L1.4 : le livre de référence en HTML + CSS Paged Media, pour Paged.js. Le HTML est
// construit d'avance (dans l'application, il viendrait du modèle de livre en Rust) ; seule la
// pagination par Paged.js est mesurée.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function inlines(list) {
  return list
    .map((i) => {
      if (i.note)
        return `<span class="footnote">${esc(i.note.map((n) => n.text).join(''))}</span> `;
      let t = esc(i.text);
      if (i.bold) t = `<strong>${t}</strong>`;
      if (i.italic) t = `<em>${t}</em>`;
      return t;
    })
    .join('')
    .replace(/ <span class="footnote">/g, '<span class="footnote">');
}

export function bookHtml(book) {
  const out = [];
  let c = 0;
  for (const part of book.parts) {
    if (part.role === 'cover')
      out.push(
        `<section class="cover"><h1 class="no-toc">${esc(book.title)}</h1><p>${esc(book.author)}</p></section>`,
      );
    else if (part.role === 'titlePage')
      out.push(
        `<section class="title-page"><p>${esc(book.author)}</p><h1 class="no-toc">${esc(book.title)}</h1><p><em>${esc(book.subtitle)}</em></p></section>`,
      );
    else if (part.role === 'dedication')
      out.push(
        `<section class="dedication">${part.blocks.map((b) => `<p>${inlines(b.inlines)}</p>`).join('')}</section>`,
      );
    else if (part.role === 'toc') {
      const items = book.parts
        .filter((p) => p.role === 'chapter')
        .map((p, i) => `<li><a href="#ch${i + 1}">${esc(p.title)}</a></li>`)
        .join('');
      out.push(`<section class="toc"><h2>${esc(part.title)}</h2><ol>${items}</ol></section>`);
    } else if (part.role === 'backCover')
      out.push(
        `<section class="back-cover">${part.blocks.map((b) => `<p>${inlines(b.inlines)}</p>`).join('')}</section>`,
      );
    else {
      c++;
      const blocks = part.blocks
        .map((b) =>
          b.type === 'heading' ? `<h3>${esc(b.text)}</h3>` : `<p>${inlines(b.inlines)}</p>`,
        )
        .join('\n');
      out.push(
        `<section class="chapter" id="ch${c}"><h2 class="chapter-title">${esc(part.title)}</h2>\n${blocks}</section>`,
      );
    }
  }
  return out.join('\n');
}

export function bookCss(book) {
  const l = book.layout;
  const m = l.margins;
  return `
@font-face { font-family: Literata; src: url(fonts/Literata-Regular.ttf); }
@font-face { font-family: Literata; font-style: italic; src: url(fonts/Literata-Italic.ttf); }
@font-face { font-family: Literata; font-weight: bold; src: url(fonts/Literata-Bold.ttf); }
@font-face { font-family: Fraunces; font-weight: bold; src: url(fonts/Fraunces-Bold.ttf); }
@page { size: ${l.format.width}mm ${l.format.height}mm; margin: ${m.top}mm ${m.outer}mm ${m.bottom}mm ${m.inner}mm;
  @footnote { border-top: 0.4pt solid; padding-top: 2mm; }
  @bottom-center { content: counter(page); font-size: 0.85em; } }
@page :left { margin-left: ${m.outer}mm; margin-right: ${m.inner}mm;
  @top-left { content: "${book.title}"; font-style: italic; font-size: 0.8em; } }
@page :right { @top-right { content: string(chapter); font-style: italic; font-size: 0.8em; } }
@page :first { @bottom-center { content: none; } }
@page cover { @bottom-center { content: none; } @top-left { content: none; } @top-right { content: none; } }
@page chapter-start { @top-left { content: none; } @top-right { content: none; } }
html { font-family: ${l.fonts.body}, serif; font-size: ${l.fonts.size}pt; line-height: ${l.fonts.lineHeight}; }
body { margin: 0; }
p { margin: 0; text-align: justify; hyphens: auto; text-indent: 1.2em; orphans: 2; widows: 2; }
h2, h3 { font-family: ${l.fonts.headings}, serif; hyphens: manual; }
.cover, .title-page, .dedication, .toc, .back-cover { page: cover; break-after: page; text-align: center; }
.cover { padding-top: 35%; } .title-page { padding-top: 25%; } .dedication { padding-top: 35%; text-align: right; }
.toc ol { list-style: none; padding: 0; text-align: left; }
.toc a { color: inherit; text-decoration: none; }
.toc li { display: flex; } .toc a { flex: 1; }
.toc a::after { content: target-counter(attr(href), page); float: right; }
.chapter { break-before: ${l.chaptersOnRecto ? 'right' : 'page'}; }
.chapter-title { page: chapter-start; string-set: chapter content(text); text-align: center; font-size: 1.6em; margin: 25% 0 2.5em; }
.chapter-title { string-set: chapter content(text); }
.footnote { float: footnote; font-size: 0.82em; text-indent: 0; }
::footnote-call { content: counter(footnote); vertical-align: super; font-size: 0.7em; line-height: 0; }
::footnote-marker { content: counter(footnote) ' '; }
.back-cover { break-before: left; padding-top: 35%; }
`;
}
