// Cascade CSS refaite pour les essais : jsdom écarte les valeurs qu'il ne sait pas lire
// (`color-mix()`, `var()`) et ne connaît pas le survol. On relit donc les règles d'une feuille
// (sélecteur reconnu par `matches`, spécificité, puis ordre), celles des `@media` choisis compris.
//
// Cascade partielle : une seule feuille, sans `!important`, sans héritage ni valeurs calculées.
// Elle prouve quelle règle l'emporte, pas le rendu : les captures dans WebKit et Chromium font
// le reste.

export interface Rule {
  selectors: string[];
  decls: Map<string, string>;
  order: number;
}

/**
 * Règles de premier niveau d'une feuille, et celles des blocs `@media` dont la condition est dans
 * `media` (écrite comme dans la feuille, par exemple `(hover: hover)`) : l'essai choisit l'appareil
 * qu'il simule. Les autres `@media`, `@supports`… sont laissés.
 */
export function parseRules(source: string, media: string[] = []): Rule[] {
  const rules: Rule[] = [];
  collect(source.replace(/\/\*[\s\S]*?\*\//g, ''), media, rules);
  return rules;
}

function collect(text: string, media: string[], rules: Rule[]) {
  let depth = 0;
  let start = 0;
  let selector = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      if (depth === 0) {
        selector = text.slice(start, i).trim();
        start = i + 1;
      }
      depth++;
    } else if (text[i] === '}') {
      depth--;
      if (depth === 0) {
        const body = text.slice(start, i);
        if (/^@(media|supports)\b/.test(selector)) {
          if (media.includes(selector.replace(/^@\w+\s*/, ''))) collect(body, media, rules);
        } else if (!selector.startsWith('@')) {
          const decls = new Map<string, string>();
          for (const decl of body.split(';')) {
            const at = decl.indexOf(':');
            if (at > 0) decls.set(decl.slice(0, at).trim(), decl.slice(at + 1).trim());
          }
          rules.push({ selectors: splitTop(selector), decls, order: rules.length });
        }
        start = i + 1;
      }
    }
  }
}

/** Découpe aux virgules qui ne sont pas entre parenthèses. */
function splitTop(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++;
    else if (list[i] === ')') depth--;
    else if (list[i] === ',' && depth === 0) {
      out.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(list.slice(from).trim());
  return out;
}

/** Spécificité [classes, types] (pas d'identifiant dans ces règles) ; `:where()` ne pèse rien. */
function specificity(selector: string): [number, number] {
  let classes = 0;
  let types = 0;
  let rest = selector;
  // Pseudo-classes à argument : `:where` ne compte pas, `:has` / `:is` / `:not` comptent leur argument.
  for (;;) {
    const match = /:(where|has|is|not)\(/.exec(rest);
    if (!match) break;
    let depth = 1;
    let i = match.index + match[0].length;
    for (; i < rest.length && depth; i++) {
      if (rest[i] === '(') depth++;
      if (rest[i] === ')') depth--;
    }
    const inner = rest.slice(match.index + match[0].length, i - 1);
    if (match[1] !== 'where') {
      const best = splitTop(inner)
        .map(specificity)
        .reduce((a, b) => (a[0] * 100 + a[1] >= b[0] * 100 + b[1] ? a : b));
      classes += best[0];
      types += best[1];
    }
    rest = rest.slice(0, match.index) + ' ' + rest.slice(i);
  }
  classes += (rest.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
  types += (rest.match(/(?:^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
  return [classes, types];
}

/** `matches`, faux pour un sélecteur que jsdom ne sait pas lire. */
function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

/**
 * Valeur gagnante d'une propriété pour un élément, ou `''`. `:hover` vaut pour un élément marqué
 * `data-test-hover` (jsdom ne connaît pas le pointeur) ; même poids dans la spécificité.
 *
 * Plusieurs noms pour un même côté (`padding`, `padding-inline`, `padding-left`…) se donnent en
 * liste : la règle la plus forte l'emporte, quel que soit le nom qu'elle emploie.
 */
export function cascade(rules: Rule[], el: Element, prop: string | string[]): string {
  const names = [prop].flat();
  let best: { weight: number; order: number; value: string } | null = null;
  for (const rule of rules) {
    // Dans une même règle, la dernière déclaration l'emporte.
    const value = [...rule.decls].filter(([name]) => names.includes(name)).at(-1)?.[1];
    if (value === undefined) continue;
    for (const selector of rule.selectors) {
      if (!safeMatches(el, selector.replaceAll(':hover', '[data-test-hover]'))) continue;
      const [classes, types] = specificity(selector);
      const weight = classes * 100 + types;
      if (!best || weight > best.weight || (weight === best.weight && rule.order >= best.order))
        best = { weight, order: rule.order, value };
    }
  }
  return best?.value ?? '';
}
