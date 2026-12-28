import type { AiToolSpec } from '@/lib/ai/tools';

/*
 * Bloc « Bouton » (#21) : insérer un modèle, ou lancer une action de connecteur. Modèle pur, testé
 * (`model.test.ts`). Un document peut venir d'ailleurs (import, collage, synchronisation) : ses
 * attributs sont relus par `readButton`, et rien ne part sans la fenêtre d'accord.
 */

export interface ButtonAttrs {
  label: string;
  /** `null` : bouton pas encore réglé. */
  action: 'template' | 'tool' | null;
  /** Modèle du catalogue, ou `user:<id>` pour un modèle personnel. */
  templateId: string | null;
  /** Où va le modèle : sous le bouton, ou dans une sous-page. */
  place: 'here' | 'page';
  /** Nom de l'outil (`github__comment_issue`). */
  tool: string | null;
  /** Paramètres enregistrés ; un champ obligatoire laissé vide est demandé au clic. */
  input: Record<string, unknown>;
}

export const EMPTY_BUTTON: ButtonAttrs = {
  label: '',
  action: null,
  templateId: null,
  place: 'here',
  tool: null,
  input: {},
};

export const USER_TEMPLATE = 'user:';

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

export function readButton(raw: Record<string, unknown>): ButtonAttrs {
  const templateId = text(raw.templateId);
  const tool = text(raw.tool);
  return {
    label: text(raw.label) ?? '',
    action:
      raw.action === 'template' && templateId
        ? 'template'
        : raw.action === 'tool' && tool
          ? 'tool'
          : null,
    templateId,
    place: raw.place === 'page' ? 'page' : 'here',
    tool,
    input: isObject(raw.input) ? raw.input : {},
  };
}

/**
 * Actions proposées : les écritures (une lecture n'aurait rien à montrer). Pas les webhooks :
 * leur adresse porte leur secret, elle ne s'écrit ni dans un document ni dans le journal.
 */
export const buttonTools = (tools: readonly AiToolSpec[]) =>
  tools.filter((tool) => tool.write && tool.connector !== 'webhook');

export type FieldKind =
  'text' | 'long' | 'number' | 'integer' | 'boolean' | 'choice' | 'list' | 'json';

export interface ToolField {
  key: string;
  kind: FieldKind;
  required: boolean;
  description: string;
  choices: string[];
}

const LONG = new Set(['body', 'description', 'comment', 'text', 'message']);

function fieldKind(key: string, schema: Record<string, unknown>): FieldKind {
  if (Array.isArray(schema.enum)) return 'choice';
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
  if (type === 'string') return LONG.has(key) ? 'long' : 'text';
  if (type === 'number' || type === 'integer' || type === 'boolean') return type;
  if (type === 'array' && isObject(schema.items) && schema.items.type === 'string') return 'list';
  return 'json';
}

/** Champs d'une action d'après son JSON Schema, les obligatoires d'abord. */
export function toolFields(schema: Record<string, unknown>): ToolField[] {
  const properties = isObject(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(properties)
    .map(([key, raw]) => {
      const spec = isObject(raw) ? raw : {};
      return {
        key,
        kind: fieldKind(key, spec),
        required: required.includes(key),
        description: text(spec.description) ?? '',
        choices: Array.isArray(spec.enum) ? spec.enum.map(String) : [],
      };
    })
    .sort((a, b) => Number(b.required) - Number(a.required));
}

/** Saisies du formulaire, toutes en texte. */
export type Drafts = Record<string, string>;

/** Paramètres enregistrés → saisies ; un paramètre que l'action ne connaît pas est écarté. */
export function toDrafts(fields: readonly ToolField[], input: Record<string, unknown>): Drafts {
  const drafts: Drafts = {};
  for (const { key, kind } of fields) {
    const value = Object.hasOwn(input, key) ? input[key] : undefined;
    if (value === undefined || value === null) drafts[key] = '';
    else if (kind === 'list' && Array.isArray(value)) drafts[key] = value.join(', ');
    else if (typeof value === 'object' || kind === 'json') drafts[key] = JSON.stringify(value);
    else drafts[key] = String(value);
  }
  return drafts;
}

/** Saisies → paramètres. `missing` : obligatoires vides ; `invalid` : illisibles. */
export function fromDrafts(fields: readonly ToolField[], drafts: Drafts) {
  const input: Record<string, unknown> = {};
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const { key, kind, required, choices } of fields) {
    const raw = drafts[key] ?? '';
    if (!raw.trim()) {
      if (required) missing.push(key);
      continue;
    }
    if (kind === 'number' || kind === 'integer') {
      const value = Number(raw.trim().replace(',', '.'));
      if (kind === 'integer' ? Number.isSafeInteger(value) : Number.isFinite(value))
        input[key] = value;
      else invalid.push(key);
    } else if (kind === 'boolean') {
      if (raw === 'true' || raw === 'false') input[key] = raw === 'true';
      else invalid.push(key);
    } else if (kind === 'choice') {
      if (choices.includes(raw)) input[key] = raw;
      else invalid.push(key);
    } else if (kind === 'list') {
      input[key] = raw
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter(Boolean);
    } else if (kind === 'json') {
      try {
        input[key] = JSON.parse(raw);
      } catch {
        invalid.push(key);
      }
    } else input[key] = raw;
  }
  return { input, missing, invalid };
}

interface DocNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
}

/**
 * Blocs d'un modèle de document, prêts à être insérés : sans les identifiants de bloc, qu'un
 * second appui mettrait en double (les citations ne sauraient plus lequel montrer).
 */
export function templateBlocks(content: unknown): DocNode[] {
  const clean = (node: DocNode): DocNode => ({
    ...node,
    ...(node.attrs?.blockId ? { attrs: { ...node.attrs, blockId: null } } : {}),
    ...(node.content ? { content: node.content.map(clean) } : {}),
  });
  const blocks = isObject(content) ? content.content : null;
  return Array.isArray(blocks) ? (blocks as DocNode[]).map(clean) : [];
}
