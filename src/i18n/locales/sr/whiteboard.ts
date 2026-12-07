import type { Messages } from '../../index';

export const whiteboard: Messages['whiteboard'] = {
  prototype: {
    canvas: 'Tabla (prototip)',
    loading: 'Priprema referentne table…',
    engine: 'Pokretač platna',
    engines: { canvas: 'Sopstveno platno', board: 'Režim table (React Flow)' },
    tools: 'Alatke',
    hand: 'Ruka: pomeranje prikaza (V)',
    pen: 'Olovka (P)',
    zoom: 'Zumiranje',
    zoomIn: 'Uvećaj (+)',
    zoomOut: 'Umanji (-)',
    zoomReset: 'Nazad na 100% (0)',
    fit: 'Prikaži sve (Shift + 1)',
  },
};
