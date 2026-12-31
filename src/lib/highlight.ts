import { common, createLowlight } from 'lowlight';

/** Coloration syntaxique (highlight.js via lowlight) : langages courants, détection automatique. */
export const lowlight = createLowlight(common);

/** Langages proposés dans le sélecteur d'un bloc de code (identifiant highlight.js, nom affiché). */
export const LANGUAGES: [id: string, label: string][] = [
  ['bash', 'Bash / Shell'],
  ['c', 'C'],
  ['cpp', 'C++'],
  ['csharp', 'C#'],
  ['css', 'CSS'],
  ['diff', 'Diff'],
  ['go', 'Go'],
  ['graphql', 'GraphQL'],
  ['ini', 'INI / TOML'],
  ['java', 'Java'],
  ['javascript', 'JavaScript'],
  ['json', 'JSON'],
  ['kotlin', 'Kotlin'],
  ['less', 'Less'],
  ['lua', 'Lua'],
  ['makefile', 'Makefile'],
  ['markdown', 'Markdown'],
  ['objectivec', 'Objective-C'],
  ['perl', 'Perl'],
  ['php', 'PHP'],
  ['plaintext', 'Texte brut'],
  ['python', 'Python'],
  ['r', 'R'],
  ['ruby', 'Ruby'],
  ['rust', 'Rust'],
  ['scss', 'SCSS'],
  ['sql', 'SQL'],
  ['swift', 'Swift'],
  ['typescript', 'TypeScript'],
  ['vbnet', 'VB.NET'],
  ['xml', 'HTML / XML'],
  ['yaml', 'YAML'],
];

const ALIASES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  cs: 'csharp',
  'c#': 'csharp',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  html: 'xml',
  svg: 'xml',
  rs: 'rust',
  py: 'python',
  yml: 'yaml',
  md: 'markdown',
  kt: 'kotlin',
  rb: 'ruby',
  toml: 'ini',
  'c++': 'cpp',
  objc: 'objectivec',
  vb: 'vbnet',
  text: 'plaintext',
  txt: 'plaintext',
};

/** Langage connu d'un bloc (alias Markdown « ```ts », « ```cs »… compris), sinon `null`. */
export function resolveLanguage(language: string | null | undefined): string | null {
  if (!language) return null;
  const id = language.toLowerCase();
  const canonical = ALIASES[id] ?? id;
  return lowlight.registered(canonical) ? canonical : null;
}

export interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] | string };
  children?: HastNode[];
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Valeur d'un attribut entre guillemets doubles : un guillemet ne doit pas pouvoir le refermer. */
const escapeAttribute = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');

/** Arbre de lowlight en HTML ; exporté pour ses essais. */
export function toHtml(node: HastNode): string {
  if (node.type === 'text') return escapeHtml(node.value ?? '');
  const inner = (node.children ?? []).map(toHtml).join('');
  if (node.type !== 'element') return inner;
  const className = node.properties?.className;
  const classes = Array.isArray(className) ? className.join(' ') : (className ?? '');
  return classes ? `<span class="${escapeAttribute(classes)}">${inner}</span>` : inner;
}

/** Code coloré en HTML (classes `hljs-*`), pour les exports. */
export function highlightHtml(code: string, language: string | null | undefined): string {
  const id = resolveLanguage(language);
  try {
    const tree = id ? lowlight.highlight(id, code) : lowlight.highlightAuto(code);
    return toHtml(tree as unknown as HastNode);
  } catch {
    return escapeHtml(code);
  }
}
