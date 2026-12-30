import {
  isLinkUrl,
  LIST_KINDS,
  type ListKind,
  type RichLine,
  type RichLink,
  type RichRun,
} from './richText';

/*
 * Lignes d'un HTML collé dans le texte d'un objet (issue 703) : documents d'Inkoi, pages web,
 * traitements de texte. Lu ici plutôt que par les règles du schéma : une liste y est un attribut de
 * ses lignes, alors que dans du HTML elle les entoure, avec une case ou des paragraphes à
 * l'intérieur de chaque élément.
 */

type Style = Omit<RichRun, 'text'>;
type List = Pick<RichLine, 'list' | 'checked'>;

const BLOCKS =
  /^(address|article|aside|blockquote|dd|details|div|dl|dt|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)$/;
/** Blocs qui sont une ligne même vides. */
const PARAGRAPHS = /^(h[1-6]|li|p|pre)$/;
const SKIPPED = /^(button|head|input|noscript|script|select|style|template|textarea|title)$/;

/** La case d'un élément de liste, à lui seul (pas celle d'une liste imbriquée). */
const BOX = [':scope > input', ':scope > label > input', ':scope > p > input']
  .map((path) => `${path}[type="checkbox"]`)
  .join(', ');

function listOf(item: HTMLElement): List {
  const box = item.querySelector<HTMLInputElement>(BOX);
  const { checked } = item.dataset;
  if (box || checked !== undefined || item.dataset.type === 'taskItem')
    return { list: 'check', checked: checked === undefined ? !!box?.checked : checked === 'true' };
  return { list: item.closest('ol, ul')?.tagName === 'OL' ? 'number' : 'bullet' };
}

function linkOf(element: HTMLElement): RichLink | null {
  const page = element.dataset.page ?? element.dataset.pageMention;
  if (page) return { page };
  const url = element.getAttribute('href') ?? '';
  return isLinkUrl(url) ? { url } : null;
}

/** Style d'un élément par-dessus celui qui l'entoure. Un style écrit l'emporte sur la balise. */
function styleOf(element: HTMLElement, tag: string, around: Style): Style {
  const style = { ...around };
  const css = element.style;
  if (tag === 'b' || tag === 'strong') style.bold = true;
  if (tag === 'i' || tag === 'em') style.italic = true;
  if (tag === 's' || tag === 'del' || tag === 'strike') style.strike = true;
  // Google Docs entoure tout ce qu'il copie d'un `<b style="font-weight: normal">`.
  if (css.fontWeight) {
    if (/^(bold|bolder|[6-9]00)$/.test(css.fontWeight)) style.bold = true;
    else delete style.bold;
  }
  if (element.classList.contains('wb-regular')) style.bold = false;
  if (css.fontStyle) {
    if (/^(italic|oblique)/.test(css.fontStyle)) style.italic = true;
    else delete style.italic;
  }
  if (/line-through/.test(css.textDecoration || css.textDecorationLine)) style.strike = true;
  const link = tag === 'a' || element.dataset.pageMention ? linkOf(element) : null;
  if (link) style.link = link;
  return style;
}

/** `exact` : les espaces comptent (copié d'un éditeur d'Inkoi) ; sinon, celles du HTML se replient. */
export function linesOfHtml(root: Node, exact: boolean): RichLine[] {
  const lines: RichLine[] = [];
  let line: RichLine | null = null;
  /** L'élément de liste en cours : sa première ligne en est, un second paragraphe non. */
  let pending: List | null = null;

  const begin = (list: List = {}) => {
    const own = list.list ? list : (pending ?? {});
    pending = null;
    line = { runs: [], ...(own.list && { list: own.list }), ...(own.checked && { checked: true }) };
    lines.push(line);
    return line;
  };
  const write = (value: string, style: Style) => {
    let text = value.replace(/\r?\n/g, ' ');
    if (!exact) {
      text = text.replace(/[ \t]+/g, ' ');
      const last = line?.runs.at(-1)?.text;
      if (!last || last.endsWith(' ')) text = text.trimStart();
    }
    if (text) (line ?? begin()).runs.push({ text, ...style });
  };

  const visit = (node: Node, style: Style) => {
    if (node.nodeType === Node.TEXT_NODE) return write(node.nodeValue ?? '', style);
    if (!(node instanceof HTMLElement)) return node.childNodes.forEach((n) => visit(n, style));
    const tag = node.tagName.toLowerCase();
    if (SKIPPED.test(tag)) return;
    // L'étiquette d'une case d'Inkoi (`contenteditable="false"`) ne porte que la case.
    if (tag === 'label' && !node.textContent?.trim()) return;
    if (tag === 'br') {
      // Le dernier d'un bloc ne fait que le garder ouvert.
      const last = !node.nextSibling && node.parentElement?.matches('p, div, li, h1, h2, h3');
      if (!last) {
        const list = line?.list;
        if (!line) begin();
        begin(list ? { list } : {});
      }
      return;
    }
    const own = styleOf(node, tag, style);
    if (!BLOCKS.test(tag)) return node.childNodes.forEach((n) => visit(n, own));
    line = null;
    if (tag === 'li') pending = listOf(node);
    const before = lines.length;
    // Une ligne d'un tableau blanc. Un genre qu'on ne connaît pas n'entre pas dans le tableau.
    const kind = node.dataset.list as ListKind;
    if (node.classList.contains('wb-line'))
      begin(
        LIST_KINDS.includes(kind)
          ? { list: kind, checked: kind === 'check' && node.dataset.checked === 'true' }
          : {},
      );
    node.childNodes.forEach((n) => visit(n, own));
    if (lines.length === before && PARAGRAPHS.test(tag)) begin();
    if (tag === 'li') pending = null;
    line = null;
  };
  root.childNodes.forEach((n) => visit(n, {}));

  if (!exact)
    for (const { runs } of lines) {
      const last = runs.at(-1);
      if (!last) continue;
      last.text = last.text.trimEnd();
      if (!last.text) runs.pop();
    }
  return lines;
}
