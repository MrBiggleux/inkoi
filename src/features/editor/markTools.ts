import type { ChainedCommands, Editor } from '@tiptap/core';
import {
  Bold,
  Code,
  Highlighter,
  Italic,
  RemoveFormatting,
  Strikethrough,
  Subscript,
  Superscript,
  Underline,
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '@/i18n';
import type { ShortcutName } from '@/lib/shortcuts';

/**
 * Commandes de caractère, dans l'ordre où les montrent la barre flottante de la sélection, la
 * barre du document et l'onglet Format : une seule liste, pour que les trois restent alignées.
 */
export interface MarkTool {
  /** Nom de la marque (`editor.isActive`). */
  mark:
    'bold' | 'italic' | 'underline' | 'strike' | 'superscript' | 'subscript' | 'code' | 'highlight';
  icon: LucideIcon;
  label: MessageKey;
  /** Raccourci affiché dans l'infobulle (aucun pour le surlignage : ⌘⇧H ouvre l'accueil). */
  shortcut?: ShortcutName;
  toggle: (chain: ChainedCommands) => ChainedCommands;
}

export const MARK_TOOLS: readonly MarkTool[] = [
  {
    mark: 'bold',
    icon: Bold,
    label: 'editor.format.bold',
    shortcut: 'bold',
    toggle: (c) => c.toggleBold(),
  },
  {
    mark: 'italic',
    icon: Italic,
    label: 'editor.format.italic',
    shortcut: 'italic',
    toggle: (c) => c.toggleItalic(),
  },
  {
    mark: 'underline',
    icon: Underline,
    label: 'editor.format.underline',
    shortcut: 'underline',
    toggle: (c) => c.toggleUnderline(),
  },
  {
    mark: 'strike',
    icon: Strikethrough,
    label: 'editor.format.strike',
    shortcut: 'strike',
    toggle: (c) => c.toggleStrike(),
  },
  {
    mark: 'superscript',
    icon: Superscript,
    label: 'editor.format.superscript',
    shortcut: 'superscript',
    toggle: (c) => c.toggleSuperscript(),
  },
  {
    mark: 'subscript',
    icon: Subscript,
    label: 'editor.format.subscript',
    shortcut: 'subscript',
    toggle: (c) => c.toggleSubscript(),
  },
  {
    mark: 'code',
    icon: Code,
    label: 'editor.format.code',
    shortcut: 'inlineCode',
    toggle: (c) => c.toggleCode(),
  },
  {
    mark: 'highlight',
    icon: Highlighter,
    label: 'editor.format.highlight',
    toggle: (c) => c.toggleHighlight(),
  },
];

/** Marque à marque, `true` si la sélection la porte (lu par `useEditorState`). */
export type MarkState = Record<MarkTool['mark'], boolean>;

export function readMarks(editor: Editor): MarkState {
  return Object.fromEntries(
    MARK_TOOLS.map(({ mark }) => [mark, editor.isActive(mark)]),
  ) as MarkState;
}

/** « Effacer la mise en forme », après les marques et les couleurs. */
export const CLEAR_TOOL = {
  icon: RemoveFormatting,
  label: 'editor.format.clearFormatting',
  shortcut: 'clearFormatting',
} as const satisfies { icon: LucideIcon; label: MessageKey; shortcut: ShortcutName };
