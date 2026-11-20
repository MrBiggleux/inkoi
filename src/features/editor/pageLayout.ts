import { Extension, Node, mergeAttributes } from '@tiptap/core';
import { t } from '@/i18n';

/**
 * Mise en page d'un document (#316) : style de chaque séparateur et saut de page.
 *
 * - Séparateur (`horizontalRule`) : attribut `variant` (trait fin, trait, trait épais, pointillés,
 *   points espacés, motif, tracé à la main) ; sans lui, le style par défaut de la page (panneau
 *   Apparence, #315).
 * - Saut de page (`pageBreak`) : un espace marqué à l'écran, un vrai saut à l'impression et dans
 *   les exports PDF et Word.
 */
export const DIVIDER_VARIANTS = [
  'thin',
  'line',
  'thick',
  'dashed',
  'dots',
  'pattern',
  'hand',
] as const;
export type DividerVariant = (typeof DIVIDER_VARIANTS)[number];

export const isDividerVariant = (value: unknown): value is DividerVariant =>
  (DIVIDER_VARIANTS as readonly unknown[]).includes(value);

/** Attribut `variant` des séparateurs, rendu en `data-variant`. */
export const DividerVariant = Extension.create({
  name: 'dividerVariant',
  addGlobalAttributes() {
    return [
      {
        types: ['horizontalRule'],
        attributes: {
          variant: {
            default: null,
            parseHTML: (el) => {
              const value = el.getAttribute('data-variant');
              return isDividerVariant(value) ? value : null;
            },
            renderHTML: (attrs) =>
              isDividerVariant(attrs.variant) ? { 'data-variant': attrs.variant } : {},
          },
        },
      },
    ];
  },
});

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    pageBreak: {
      /** Insère un saut de page (suivi d'une ligne vide où continuer). */
      setPageBreak: () => ReturnType;
    };
  }
}

export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  parseHTML: () => [{ tag: 'div[data-type="page-break"]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, {
      'data-type': 'page-break',
      // Texte relu à chaque rendu : suit la langue de l'interface.
      'data-label': t('editor.pageBreak'),
      role: 'separator',
      'aria-label': t('editor.pageBreak'),
    }),
  ],
  addCommands() {
    return {
      setPageBreak:
        () =>
        ({ chain }) =>
          chain()
            .insertContent([{ type: this.name }, { type: 'paragraph' }])
            .run(),
    };
  },
});
