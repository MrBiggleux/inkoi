import type { Messages } from '../../index';

export const shortcuts: Messages['shortcuts'] = {
  title: 'Keyboard shortcuts',
  hint: 'On macOS, ⌘ replaces Ctrl and ⌥ replaces Alt.',
  groups: {
    app: 'Application',
    editing: 'Editing',
    tree: 'Page tree',
  },
  names: {
    palette: 'Command palette',
    help: 'Help',
    sidebar: 'Show or hide the sidebar',
    focus: 'Focus mode (the page only)',
    settings: 'Settings',
    uiLarger: 'Larger interface text',
    uiSmaller: 'Smaller interface text',
    uiReset: 'Interface text at 100%',
    undo: 'Undo',
    redo: 'Redo',
    bold: 'Bold',
    italic: 'Italic',
    paste: 'Paste (image, address, file)',
    duplicate: 'Duplicate the selection (diagram)',
    submit: 'Confirm a block or a form',
    openLink: 'Open a link',
    copyBlock: 'Copy a block by dragging it',
    rename: 'Rename the page',
    pageMenu: 'Page actions',
    movePage: 'Move the page up or down',
    nestPage: 'Put inside the previous page, or take out',
  },
};
