import type { Messages } from '../../index';

export const shortcuts: Messages['shortcuts'] = {
  title: 'Prečice na tastaturi',
  hint: 'Na macOS-u ⌘ zamenjuje Ctrl, a ⌥ zamenjuje Alt.',
  groups: {
    app: 'Aplikacija',
    editing: 'Uređivanje',
    tree: 'Stablo stranica',
  },
  names: {
    palette: 'Paleta komandi',
    help: 'Pomoć',
    sidebar: 'Prikaži ili sakrij bočnu traku',
    focus: 'Režim fokusa (samo stranica)',
    settings: 'Podešavanja',
    uiLarger: 'Veći tekst interfejsa',
    uiSmaller: 'Manji tekst interfejsa',
    uiReset: 'Tekst interfejsa na 100 %',
    undo: 'Opozovi',
    redo: 'Ponovi',
    bold: 'Podebljano',
    italic: 'Kurziv',
    paste: 'Nalepi (slika, adresa, datoteka)',
    duplicate: 'Dupliraj izbor (dijagram)',
    submit: 'Potvrdi blok ili obrazac',
    openLink: 'Otvori vezu',
    copyBlock: 'Kopiraj blok prevlačenjem',
    rename: 'Preimenuj stranicu',
    pageMenu: 'Radnje stranice',
    movePage: 'Pomeri stranicu gore ili dole',
    nestPage: 'Smesti u prethodnu stranicu ili izvadi',
  },
};
