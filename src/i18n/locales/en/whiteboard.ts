import type { Messages } from '../../index';

export const whiteboard: Messages['whiteboard'] = {
  prototype: {
    canvas: 'Whiteboard (prototype)',
    loading: 'Preparing the reference board…',
    engine: 'Canvas engine',
    engines: { canvas: 'Custom canvas', board: 'Board mode (React Flow)' },
    tools: 'Tools',
    hand: 'Hand: move the view (V)',
    pen: 'Pen (P)',
    zoom: 'Zoom',
    zoomIn: 'Zoom in (+)',
    zoomOut: 'Zoom out (-)',
    zoomReset: 'Back to 100% (0)',
    fit: 'Show everything (Shift + 1)',
  },
};
