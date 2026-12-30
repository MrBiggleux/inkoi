// Gabarit du livre (L1.5, ADR 0016 §3). Fixe et versionné : il lit le modèle neutre du livre en
// JSON (`/book.json`, construit par `assemble`) et n'interprète jamais le texte de l'auteur comme
// du code Typst (chaque texte entre comme une chaîne). Images : fichiers virtuels `/images/…`.

#let book = json("/book.json")
#let L = book.layout
#let PART = [part]
#let CHAPTER = [chapter]
#let SECTION = [section]

#set document(
  title: book.title,
  author: if "author" in book { (book.author,) } else { () },
)
#set text(font: L.bodyFonts, size: L.size * 1pt, lang: book.language, hyphenate: true)
// Interligne : hauteur de ligne CSS moins la hauteur des capitales (bords par défaut de Typst).
#let LEADING = calc.max(L.lineHeight - 0.7, 0.1) * 1em
#set par(
  justify: true,
  leading: LEADING,
  spacing: LEADING,
  first-line-indent: (amount: 1.2em, all: false),
)
// Livre de recettes (D7.8) : texte aligné à gauche, sans alinéa ; listes aérées.
#let RECIPES = L.at("style", default: "book") == "recipes"
#let TWO-UP = L.at("twoUp", default: false)
#set par(justify: false, first-line-indent: 0em) if RECIPES
#set list(spacing: 0.55em) if RECIPES
#set enum(spacing: 0.75em) if RECIPES
// Juste après le titre d'une catégorie, en deux par page : la fiche suivante reste dans la colonne.
#let after-part = state("after-part", false)
#show raw: set text(font: L.monoFonts, size: 0.88em)
// Taille du code dans la page : celle-ci, après les 0,8 em que Typst lui donne déjà.
#let CODE-SIZE = 0.8 * 0.88
#set footnote.entry(separator: line(length: 30%, stroke: 0.4pt), gap: 0.45em, indent: 0em)
#show footnote.entry: set text(size: 0.82em)
#show footnote.entry: set par(first-line-indent: 0em, justify: true)
#show link: it => it
#set list(indent: 0.6em)
#set enum(indent: 0.6em)
#set quote(block: true)
#show quote: set pad(x: 1.5em)
#show quote: set text(style: "italic")

// --- Titres : parties, chapitres, intertitres ------------------------------------------------
#show heading: it => {
  if RECIPES and it.supplement == PART {
    // Catégorie : une page de garde (une fiche par page) ou le haut d'une colonne (deux par page).
    if TWO-UP {
      colbreak(weak: true)
      block(below: 1.2em, {
        text(font: L.headingFonts, size: 1.9em, weight: "bold", hyphenate: false, it.body)
        v(-0.4em)
        line(length: 100%, stroke: 0.6pt)
      })
      after-part.update(true)
    } else {
      pagebreak(weak: true)
      v(35%)
      align(center, text(font: L.headingFonts, size: 2.2em, weight: "bold", hyphenate: false, it.body))
    }
  } else if RECIPES and it.supplement == CHAPTER {
    // Fiche : sur une nouvelle page (ou colonne), titre à gauche.
    context {
      if not after-part.get() {
        if TWO-UP { colbreak(weak: true) } else { pagebreak(weak: true) }
      }
    }
    after-part.update(false)
    block(below: 0.9em, text(font: L.headingFonts, size: 1.6em, weight: "bold", hyphenate: false, it.body))
  } else if it.supplement == PART {
    pagebreak(weak: true, to: "odd")
    if L.notesPerChapter { counter(footnote).update(0) }
    v(28%)
    align(center, text(font: L.headingFonts, size: 2em, weight: "bold", hyphenate: false, it.body))
    v(2em)
  } else if it.supplement == CHAPTER {
    pagebreak(weak: true, to: if L.chaptersOnRecto { "odd" } else { none })
    if L.notesPerChapter { counter(footnote).update(0) }
    v(18%)
    align(center, text(font: L.headingFonts, size: 1.6em, weight: "bold", hyphenate: false, it.body))
    v(2.5em)
  } else {
    let size = (1.3em, 1.15em, 1.05em).at(calc.min(it.level - 3, 2), default: 1em)
    block(
      above: 1.6em,
      below: 0.9em,
      sticky: true,
      text(font: L.headingFonts, size: size, weight: "bold", hyphenate: false, it.body),
    )
  }
}

#let titles = selector(heading.where(supplement: CHAPTER)).or(heading.where(supplement: PART))

// --- En-têtes et pieds courants --------------------------------------------------------------
#set page(
  width: L.width * 1mm,
  height: L.height * 1mm,
  margin: (inside: L.inner * 1mm, outside: L.outer * 1mm, top: L.top * 1mm, bottom: L.bottom * 1mm),
  binding: left,
  header: context {
    if not L.runningHeads { return }
    let current = here().page()
    let all = query(titles)
    // Rien sur la première page d'un chapitre, ni avant le premier.
    if all.any(h => h.location().page() == current) { return }
    let before = all.filter(h => h.location().page() < current)
    if before.len() == 0 { return }
    set text(size: 0.8em, style: "italic")
    if calc.even(current) {
      align(left, book.title)
    } else {
      let chapters = before.filter(h => h.supplement == CHAPTER)
      align(right, if chapters.len() > 0 { chapters.last().body } else { before.last().body })
    }
  },
  footer: context {
    if not L.pageNumbers { return }
    let current = here().page()
    if query(titles).any(h => h.location().page() <= current) {
      align(center, text(size: 0.85em, counter(page).display()))
    }
  },
)

// --- Texte ----------------------------------------------------------------------------------
#let inlines(items) = {
  for item in items {
    if item.type == "text" {
      let body = if item.at("code", default: false) { raw(item.text) } else { [#item.text] }
      if item.at("bold", default: false) { body = strong(body) }
      if item.at("italic", default: false) { body = emph(body) }
      if item.at("underline", default: false) { body = underline(body) }
      if item.at("strike", default: false) { body = strike(body) }
      if item.at("sup", default: false) { body = super(body) }
      if item.at("sub", default: false) { body = sub(body) }
      if "link" in item { body = link(item.link, body) }
      body
    } else if item.type == "break" {
      linebreak()
    } else if item.type == "note" {
      footnote(inlines(item.inlines))
    } else if item.type == "indexMark" {
      // Ancre invisible d'un terme de l'index (L1.7) : la page Index y retrouve son numéro.
      [#metadata(item.id)#label("idx-" + str(item.id))]
    }
  }
}

// Code, avec son titre au-dessus et sa légende au-dessous (#729). Le titre ne reste jamais seul en
// bas d'une page. La légende est la dernière ligne du même paragraphe que le code : Typst garde les
// deux dernières lignes d'un paragraphe ensemble, donc elle ne passe jamais seule à la page suivante,
// et une ligne repliée sur plusieurs pages se coupe comme sans légende.
#let code(body, title, caption) = {
  let label(body) = text(size: 0.85em, hyphenate: false, body)
  let side = 0.6em
  if title != "" {
    block(width: 100%, inset: (x: side, top: 0.5em), below: 0.7em, sticky: true, label(strong(title)))
  }
  let around = (inset: (x: side, top: if title == "" { 0.5em } else { 0em }, bottom: 0.5em))
  if title != "" { around.above = 0.7em }
  block(width: 100%, ..around, if caption == "" {
    raw(body, block: true)
  } else {
    layout(size => {
      let gap = 0.4em
      let below = box(inset: (top: gap), { set par(leading: LEADING, justify: false); label(emph(caption)) })
      // Une légende de plus d'une dizaine de lignes se coupe entre les pages plutôt que d'en sortir :
      // elle seule peut commencer en haut de la page suivante.
      if measure(below, width: size.width).height > 12em.to-absolute() {
        below = box(height: measure(label(emph("X"))).height + gap) + label(emph(caption))
      }
      // Bloc à la largeur du texte, aligné au début, comme le fait `raw(block: true)` : sur une page
      // centrée ou alignée à droite, c'est le code entier qui se place, pas chacune de ses lignes.
      block(align(start, {
        set par(leading: LEADING * CODE-SIZE, justify: false, first-line-indent: 0em)
        // Sans les lignes vides de la fin, qui détacheraient la légende du code.
        raw(body.trim(regex("\\s+"), at: end))
        linebreak()
        below
      }))
    })
  })
}

#let blocks(nodes) = {
  for b in nodes {
    if b.type == "paragraph" {
      let align-to = b.at("align", default: none)
      // Recettes : texte aligné à gauche, sauf paragraphe justifié par l'auteur.
      let justified = align-to == "justify" or (align-to == none and not RECIPES)
      let body = par(justify: justified, inlines(b.inlines))
      if align-to == "center" { body = align(center, body) }
      if align-to == "right" { body = align(right, body) }
      let indent = b.at("indent", default: 0)
      if indent > 0 { body = pad(left: indent * 1.5em, body) }
      body
    } else if b.type == "heading" {
      heading(level: 2 + b.level, outlined: false, supplement: SECTION, inlines(b.inlines))
    } else if b.type == "list" {
      if b.ordered {
        enum(start: b.at("start", default: 1), ..b.items.map(item => blocks(item)))
      } else {
        list(..b.items.map(item => blocks(item)))
      }
    } else if b.type == "quote" {
      quote(blocks(b.blocks))
    } else if b.type == "code" {
      code(b.text, b.at("title", default: ""), b.at("caption", default: ""))
    } else if b.type == "rule" {
      align(center, line(length: 30%, stroke: 0.5pt))
    } else if b.type == "pageBreak" {
      if TWO-UP { colbreak(weak: true) } else { pagebreak(weak: true) }
    } else if b.type == "image" {
      let caption = b.at("caption", default: ())
      block(width: 100%, above: 1em, below: 1em, breakable: false, align(center, {
        if "path" in b and "maxHeight" in b {
          // Photo d'une recette : recadrée à la hauteur voulue.
          image(b.path, width: b.width * 100%, height: b.maxHeight * 1mm, fit: "cover", alt: b.at("alt", default: none))
        } else if "path" in b {
          image(b.path, width: b.width * 100%, alt: b.at("alt", default: none))
        } else {
          text(style: "italic", size: 0.9em, "[" + b.at("alt", default: "image") + "]")
        }
        if caption.len() > 0 { block(above: 0.5em, text(size: 0.85em, style: "italic", inlines(caption))) }
      }))
    } else if b.type == "columns" {
      // Ingrédients et étapes côte à côte (en deux par page aussi : une colonne fait 12 cm).
      block(width: 100%, above: 1em, grid(
        columns: b.widths.map(w => w * 1fr),
        column-gutter: if TWO-UP { 1.2em } else { 2em },
        ..b.columns.map(column => blocks(column)),
      ))
    } else if b.type == "table" {
      let columns = calc.max(..b.rows.map(r => r.len()), 1)
      let cell(row) = range(columns).map(i => if i < row.len() { blocks(row.at(i)) } else { [] })
      set par(justify: false, first-line-indent: 0em)
      block(width: 100%, above: 1em, below: 1em, table(
        columns: columns,
        inset: 0.4em,
        stroke: 0.4pt,
        ..if b.header and b.rows.len() > 0 {
          (table.header(..cell(b.rows.first()).map(c => strong(c))),)
        } else { () },
        ..(if b.header { b.rows.slice(1) } else { b.rows }).map(cell).flatten(),
      ))
    }
  }
}

// --- Pages du livre ---------------------------------------------------------------------------
#let quiet = (header: none, footer: none)

#let cover(part) = {
  let image-block = part.blocks.find(b => b.type == "image" and "path" in b)
  if image-block != none {
    page(margin: 0pt, ..quiet, image(image-block.path, width: 100%, height: 100%, fit: "cover"))
  } else {
    page(..quiet, align(center + horizon, {
      text(font: L.headingFonts, size: 2.4em, weight: "bold", hyphenate: false, book.title)
      if "subtitle" in book { parbreak(); text(size: 1.2em, style: "italic", book.subtitle) }
      if "author" in book { v(2em); text(size: 1.2em, book.author) }
    }))
  }
}

#let title-page(part) = {
  pagebreak(weak: true, to: if RECIPES { none } else { "odd" })
  page(..quiet, align(center, {
    v(22%)
    if "author" in book { text(size: 1.2em, book.author); v(2em) }
    text(font: L.headingFonts, size: 2em, weight: "bold", hyphenate: false, book.title)
    if "subtitle" in book { parbreak(); text(style: "italic", book.subtitle) }
    if part.blocks.len() > 0 { v(2em); blocks(part.blocks) }
    if "publisher" in book { place(bottom + center, text(size: 0.9em, book.publisher)) }
  }))
  // Verso de la page de titre : mentions (éditeur, ISBN).
  if "isbn" in book or "publisher" in book {
    page(..quiet, align(bottom + left, text(size: 0.8em, {
      if "author" in book { [© #book.author] ; linebreak() }
      if "publisher" in book { book.publisher; linebreak() }
      if "isbn" in book { [ISBN #book.isbn] }
    })))
  }
}

#let page-alone(part, at) = {
  pagebreak(weak: true, to: "odd")
  page(..quiet, align(at, {
    set par(first-line-indent: 0em, justify: false)
    blocks(part.blocks)
  }))
}

#let contents(part) = {
  pagebreak(weak: true, to: if RECIPES { none } else { "odd" })
  page(..quiet, {
    text(font: L.headingFonts, size: 1.4em, weight: "bold", if part.title != "" { part.title } else { book.labels.contents })
    v(1em)
    if part.blocks.len() > 0 { blocks(part.blocks); v(1em) }
    outline(title: none, depth: 2, target: titles)
  })
}

// Index (L1.7) : entrées triées par le cœur selon la langue du livre, numéros de page cliquables
// (une page n'est citée qu'une fois par entrée).
#let index-pages(refs) = context {
  let seen = ()
  let numbers = ()
  for r in refs {
    let at = locate(label("idx-" + str(r.id)))
    let n = counter(page).at(at).first()
    if n not in seen {
      seen.push(n)
      numbers.push(link(at, str(n)))
    }
  }
  numbers.join(", ")
}

#let book-index(part) = {
  heading(level: 1, supplement: CHAPTER, part.title)
  blocks(part.blocks)
  set par(first-line-indent: 0em, justify: false, hanging-indent: 1.2em, spacing: 0.35em)
  set text(size: 0.92em)
  columns(2, gutter: 1.6em, {
    let current = none
    for entry in book.index {
      if entry.group != current {
        current = entry.group
        block(above: 1.1em, below: 0.5em, sticky: true, text(font: L.headingFonts, weight: "bold", entry.group))
      }
      par({
        entry.term
        if entry.refs.len() > 0 { [, ]; index-pages(entry.refs) }
      })
      for sub in entry.subs {
        pad(left: 1.2em, par({ sub.term; [, ]; index-pages(sub.refs) }))
      }
    }
  })
}

#let back-cover(part) = {
  pagebreak(weak: true, to: "even")
  page(..quiet, align(center + horizon, {
    set par(first-line-indent: 0em)
    blocks(part.blocks)
  }))
}

#let render(part) = {
  let role = part.role
  if role == "cover" {
    cover(part)
  } else if role == "titlePage" {
    title-page(part)
  } else if role == "dedication" {
    page-alone(part, right + horizon)
  } else if role == "toc" {
    contents(part)
  } else if role == "backCover" {
    back-cover(part)
  } else if role == "index" {
    book-index(part)
  } else if role == "part" {
    heading(level: 1, supplement: PART, part.title)
    blocks(part.blocks)
  } else {
    heading(level: if part.depth > 0 { 2 } else { 1 }, supplement: CHAPTER, part.title)
    blocks(part.blocks)
  }
}

// Deux fiches par page (D7.8) : couverture, titre et sommaire à pleine page, puis les fiches en
// deux colonnes, une fiche par colonne.
#if TWO-UP {
  let front = ("cover", "titlePage", "toc")
  for part in book.parts.filter(p => p.role in front) { render(part) }
  pagebreak(weak: true)
  columns(2, gutter: 12mm, {
    for part in book.parts.filter(p => p.role not in front) { render(part) }
  })
} else {
  for part in book.parts { render(part) }
}
