import { safeColor } from "@/lib/color";
import { evaluateExpression, formatValue, isError, normalizeInline } from "@/lib/formula";

/** Nœud ProseMirror / TipTap tel que sérialisé en JSON. */
export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  marks?: PMMark[];
  text?: string;
}

export interface PMMark {
  type: string;
  attrs?: Record<string, unknown>;
}

/** Blocs de premier niveau d'un document (tolère `null` et les formes inattendues). */
export function docBlocks(content: unknown): PMNode[] {
  const doc = content as PMNode | null;
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.content)) return [];
  return doc.content.filter((node): node is PMNode => !!node && typeof node.type === "string");
}

export const children = (node: PMNode): PMNode[] => node.content ?? [];

/** Vrai si le nœud contient du texte en ligne (paragraphe-like) plutôt que des blocs. */
export function isInlineContainer(node: PMNode): boolean {
  return children(node).some((c) => c.type === "text" || c.type === "hardBreak");
}

/** Texte brut d'un nœud et de ses descendants. */
export function plainText(node: PMNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  return children(node).map(plainText).join("");
}

export function headingLevel(node: PMNode): 1 | 2 | 3 {
  const level = Number(node.attrs?.level);
  return level === 2 || level === 3 ? level : 1;
}

export function hasMark(node: PMNode, type: string): boolean {
  return !!node.marks?.some((m) => m.type === type);
}

/** Couleur du texte (marque `textStyle`), normalisée ; `null` si absente. */
export function textColor(node: PMNode): string | null {
  return safeColor(node.marks?.find((m) => m.type === "textStyle")?.attrs?.color);
}

/** Couleur de surlignage choisie ; `null` pour le surlignage par défaut ou en l'absence de marque. */
export function highlightColor(node: PMNode): string | null {
  return safeColor(node.marks?.find((m) => m.type === "highlight")?.attrs?.color);
}

export function linkHref(node: PMNode): string | null {
  const href = node.marks?.find((m) => m.type === "link")?.attrs?.href;
  return typeof href === "string" && href ? href : null;
}

/** Lien sûr : on écarte `javascript:`, `data:`… (seuls web, mail, téléphone et ancres passent). */
export function safeHref(href: string): string | null {
  const value = href.trim();
  if (/^(https?:|mailto:|tel:|#|\/|\.)/i.test(value)) return value;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  return null;
}

/** Ticket Jira : « KEY — titre » lié, puis statut, type, personne assignée et priorité. */
function jiraParts(node: PMNode): { title: PMNode[]; description: PMNode[]; site: string } | null {
  const issue = node.attrs?.issue as
    | { key: string; summary: string; url: string; siteName: string; status?: { name: string } | null; issueType?: { name: string } | null; assignee?: { name: string } | null; priority?: { name: string } | null }
    | null
    | undefined;
  const reference = typeof node.attrs?.reference === "string" ? node.attrs.reference : "";
  if (!issue) {
    if (!reference) return null;
    const href = /^https?:\/\//.test(reference) ? reference : null;
    return { title: [{ type: "text", text: reference, marks: href ? [{ type: "link", attrs: { href } }, { type: "bold" }] : [{ type: "bold" }] }], description: [], site: "Jira" };
  }
  const details = [
    issue.status?.name,
    issue.issueType?.name,
    issue.assignee ? `assigné à ${issue.assignee.name}` : "non assigné",
    issue.priority ? `priorité ${issue.priority.name.toLowerCase()}` : null,
  ].filter(Boolean);
  return {
    title: [{ type: "text", text: `${issue.key} — ${issue.summary}`, marks: [{ type: "link", attrs: { href: issue.url } }, { type: "bold" }] }],
    description: [{ type: "text", text: details.join(" · ") }],
    site: `Jira · ${issue.siteName}`,
  };
}

/** Bloc `calc` : `expr = résultat`. */
export function calcParts(node: PMNode): { expr: string; result: string } {
  const expr = String(node.attrs?.expr ?? "").trim();
  if (!expr) return { expr: "", result: "" };
  const value = evaluateExpression(normalizeInline(expr));
  return { expr, result: isError(value) ? value.code : formatValue(value) };
}

export function calcText(node: PMNode): string {
  const { expr, result } = calcParts(node);
  return expr ? `${expr} = ${result}` : "";
}

export function orderedStart(node: PMNode): number {
  const start = Number(node.attrs?.start);
  return Number.isFinite(start) && start > 0 ? Math.floor(start) : 1;
}

export const isChecked = (node: PMNode): boolean => node.attrs?.checked === true;

/**
 * Bloc `linkPreview` sous forme de nœuds en ligne (titre gras et lié, puis description),
 * pour réutiliser l'échappement et le filtrage des liens de chaque format.
 */
export function linkPreviewParts(node: PMNode): { title: PMNode[]; description: PMNode[]; site: string } | null {
  if (node.type === "jiraIssue") return jiraParts(node);
  const url = typeof node.attrs?.url === "string" ? node.attrs.url.trim() : "";
  if (!url) return null;
  const text = (key: string) => (typeof node.attrs?.[key] === "string" ? (node.attrs[key] as string).trim() : "");
  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    // adresse non standard : affichée telle quelle
  }
  const description = text("description");
  return {
    title: [{ type: "text", text: text("title") || url, marks: [{ type: "link", attrs: { href: url } }, { type: "bold" }] }],
    description: description ? [{ type: "text", text: description }] : [],
    site: text("siteName") || host,
  };
}
