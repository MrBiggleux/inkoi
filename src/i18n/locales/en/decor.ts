import type { Messages } from '../../index';

/** Decorations: stickers, washi tapes, stamps (#91). */
export const decor: Messages['decor'] = {
  title: 'Decorations',
  menu: 'Add a decoration…',
  tabs: { sticker: 'Stickers', washi: 'Washi tapes', stamp: 'Stamps', image: 'My images' },
  tone: 'Tint',
  tones: { accent: 'Accent', ok: 'Green', warn: 'Amber', error: 'Red', muted: 'Grey' },
  types: { sticker: 'Sticker', washi: 'Washi tape', stamp: 'Stamp', image: 'Image' },
  stickers: {
    star: 'Star',
    heart: 'Heart',
    flower: 'Flower',
    leaf: 'Leaf',
    sun: 'Sun',
    cloud: 'Cloud',
    sparkle: 'Sparkles',
    check: 'Check',
    arrow: 'Arrow',
    bookmark: 'Bookmark',
  },
  washi: { stripes: 'Stripes', dots: 'Dots', grid: 'Grid', zigzag: 'Zigzag', plain: 'Plain' },
  stamps: { done: 'Done', important: 'Important', review: 'To review', favorite: 'Favorite' },
  stampDate: 'Today’s date',
  library: { empty: 'Imported images will appear here.', remove: 'Remove “{name}” from my images' },
  import: 'Import an image…',
  importHint:
    'PNG, JPEG, WebP or SVG. An SVG is cleaned before being kept: scripts, links and styles are removed.',
  importFailed: 'This image could not be imported (unreadable format or file too large).',
  roleDescription: 'movable decoration',
  keyboardHint:
    'Arrows to move (Shift: further), brackets to rotate, plus and minus to resize, Delete to remove.',
  rotate: 'Rotate',
  remove: 'Remove the decoration',
};
