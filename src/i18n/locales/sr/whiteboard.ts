import type { Messages } from '../../index';

export const whiteboard: Messages['whiteboard'] = {
  canvas: 'Tabla',
  awaiting:
    'Ova tabla stiže sa drugog uređaja: moći ćete da je menjate čim stignu njene poslednje izmene.',
  empty: {
    title: 'Platno bez ivica, na vama je da ga popunite',
    draw: 'Crtaj',
  },
  tools: {
    label: 'Alatke table',
    select: 'Izbor: uokvirite poteze da biste ih pomerili',
    hand: 'Ruka: pomeranje prikaza',
    pen: 'Olovka',
    highlighter: 'Marker',
    eraser: 'Gumica',
    lasso: 'Laso: zaokružite poteze da biste ih izmenili',
    options: 'Podešavanja alatke',
    ink: 'Mastilo',
    highlight: 'Boja markera',
    size: 'Debljina',
  },
  zoom: {
    label: 'Zumiranje',
    reset: 'Zum: {percent}%. Nazad na 100%',
    fit: 'Prikaži sve',
    minimap: 'Mini-mapa',
    minimapHint: 'Mini-mapa: kliknite da odete na neko mesto na tabli',
  },
  background: {
    label: 'Pozadina table',
    none: 'Bez pozadine',
    dots: 'Tačke',
    grid: 'Mreža',
    lines: 'Linije',
    locked: 'Ova tabla čeka svoje poslednje izmene: pozadina se još ne može menjati.',
  },
  info: {
    title: 'Tabla',
    none: 'Nema objekata',
    count: {
      one: '{n} objekat, sa potezima',
      few: '{n} objekta, sa potezima',
      other: '{n} objekata, sa potezima',
    },
    frames: 'Pregled',
    noFrames: 'Nema okvira',
    untitledFrame: 'Okvir bez naslova',
    goTo: 'Idi na okvir „{title}”',
  },
  objects: {
    withText: '{label}: {text}',
    note: 'Samolepljiva beleška',
    shape: 'Oblik',
    text: 'Tekst',
    image: 'Slika',
    frame: 'Okvir',
    unknown: 'Objekat napravljen novijom verzijom Inkoi-ja',
    connector: 'Spojnica',
  },
  edge: 'Dostignuta je ivica table: izbor ne može dalje.',
  held: {
    one: 'Ovaj potez još nije sačuvan: njegov deo table čeka svoje poslednje izmene. Biće sačuvan kada stignu, dok je ova stranica otvorena.',
    few: 'Ova {n} poteza još nisu sačuvana: njihov deo table čeka svoje poslednje izmene. Biće sačuvana kada stignu, dok je ova stranica otvorena.',
    other:
      'Ovih {n} poteza još nije sačuvano: njihov deo table čeka svoje poslednje izmene. Biće sačuvani kada stignu, dok je ova stranica otvorena.',
  },
  heldLost: {
    one: 'Jedan potez nije mogao da se sačuva pre napuštanja table.',
    few: '{n} poteza nisu mogla da se sačuvaju pre napuštanja table.',
    other: '{n} poteza nije moglo da se sačuva pre napuštanja table.',
  },
  stats: 'pločice {tiles} · {used} / {budget} MB · zaboravljeno {evicted} · regioni {regions}',
  prototype: {
    loading: 'Priprema referentne table…',
    engine: 'Pokretač platna',
    engines: { canvas: 'Tabla', board: 'Režim table (React Flow)' },
  },
};
