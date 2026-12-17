import type { Messages } from '../../index';

export const whiteboard: Messages['whiteboard'] = {
  canvas: 'Whiteboard',
  awaiting:
    'This whiteboard comes from another device: you can edit it as soon as its latest changes have been received.',
  empty: {
    title: 'An endless canvas, yours to fill',
    draw: 'Draw',
  },
  tools: {
    label: 'Whiteboard tools',
    select: 'Select: drag a box around strokes to move them',
    hand: 'Hand: move the view',
    pen: 'Pen',
    highlighter: 'Highlighter',
    eraser: 'Eraser',
    lasso: 'Lasso: circle strokes to change them',
    options: 'Tool settings',
    ink: 'Ink',
    highlight: 'Highlighter colour',
    size: 'Thickness',
  },
  zoom: {
    label: 'Zoom',
    reset: 'Zoom: {percent}%. Back to 100%',
    fit: 'Show everything',
    minimap: 'Minimap',
    minimapHint: 'Minimap: click to go to a place on the board',
  },
  background: {
    label: 'Board background',
    none: 'None',
    dots: 'Dots',
    grid: 'Grid',
    lines: 'Lines',
    locked:
      'This whiteboard is waiting for its latest changes: its background cannot be changed yet.',
  },
  info: {
    title: 'Whiteboard',
    none: 'No objects',
    count: {
      one: '{n} object, strokes included',
      other: '{n} objects, strokes included',
    },
    frames: 'Outline',
    noFrames: 'No frames',
    untitledFrame: 'Untitled frame',
    goTo: 'Go to the frame “{title}”',
  },
  objects: {
    withText: '{label}: {text}',
    note: 'Sticky note',
    shape: 'Shape',
    text: 'Text',
    image: 'Image',
    frame: 'Frame',
    unknown: 'Object created by a newer version of Inkoi',
    connector: 'Connector',
  },
  edge: 'Edge of the board reached: the selection cannot go any further.',
  held: {
    one: 'This stroke is not saved yet: its part of the board is waiting for its latest changes. It will be saved when they arrive, as long as this page stays open.',
    other:
      'These {n} strokes are not saved yet: their part of the board is waiting for its latest changes. They will be saved when they arrive, as long as this page stays open.',
  },
  heldLost: {
    one: 'One stroke could not be saved before leaving the whiteboard.',
    other: '{n} strokes could not be saved before leaving the whiteboard.',
  },
  stats: 'tiles {tiles} · {used} / {budget} MB · evicted {evicted} · regions {regions}',
  prototype: {
    loading: 'Preparing the reference board…',
    engine: 'Canvas engine',
    engines: { canvas: 'Whiteboard', board: 'Board mode (React Flow)' },
  },
};
