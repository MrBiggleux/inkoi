import type { Messages } from '../../index';

export const exporting: Messages['exporting'] = {
  title: 'Izvezi „{title}”',
  print: 'Odštampaj…',
  exported: 'Izvezeno: {file}',
  failed: 'Izvoz nije uspeo: {error}',
  formats: {
    pdf: { label: 'PDF', description: 'Prelom A4, spreman za deljenje' },
    docx: { label: 'Word (.docx)', description: 'Može da se menja u Wordu, LibreOfficeu, Pagesu' },
    markdown: { label: 'Markdown', description: 'Strukturirani običan tekst (Obsidian, GitHub…)' },
    html: {
      label: 'Veb stranica (HTML)',
      description: 'Samostalna stranica, čita se u pregledaču',
    },
    xlsx: {
      label: 'Excel (.xlsx)',
      description: 'Listovi, formule, formati i boje, za Excel, LibreOffice ili Numbers',
    },
    csv: { label: 'CSV (tabela)', description: 'Otvara se u Excelu ili LibreOffice Calcu' },
    svg: {
      label: 'Vektorska slika (SVG)',
      description: 'Vektorska slika, oštra u svakoj veličini',
    },
    png: { label: 'Slika (PNG)', description: 'Slika visoke rezolucije za lepljenje bilo gde' },
  },
  pngUnavailable: 'Slika nije dostupna: PNG prikaz nije uspeo na ovom uređaju.',
  unavailable: 'Izvoz „{format}” nije dostupan za ovu vrstu stranice.',
  notExportable: 'Ova vrsta stranice ne može da se izveze.',
  noTable: 'Nema tabele za stranicu vrste {kind}',
  printFailed: 'Štampanje nije moguće: {error}',
  printUnavailable: 'Štampanje nije moguće: prozor za štampanje nije dostupan.',
  htmlLang: 'sr-Latn',
  untitled: 'Bez naslova',
  // Ukrasi (#664): ono što izlaz ne prenosi kaže se pre ili posle izvoza.
  decorations: {
    document: {
      one: 'Ova stranica ima {count} ukras. Prenosi ga samo veb stranica (HTML): PDF, Word, Markdown i štampa imaju sopstveni prelom, u kome ukras nema tačno mesto.',
      few: 'Ova stranica ima {count} ukrasa. Prenosi ih samo veb stranica (HTML): PDF, Word, Markdown i štampa imaju sopstveni prelom, u kome ukrasi nemaju tačno mesto.',
      other:
        'Ova stranica ima {count} ukrasa. Prenosi ih samo veb stranica (HTML): PDF, Word, Markdown i štampa imaju sopstveni prelom, u kome ukrasi nemaju tačno mesto.',
    },
    database: {
      one: 'Kartice ove baze imaju {count} ukras, koji ne prenosi nijedan izvoz, ni štampa.',
      few: 'Kartice ove baze imaju {count} ukrasa, koje ne prenosi nijedan izvoz, ni štampa.',
      other: 'Kartice ove baze imaju {count} ukrasa, koje ne prenosi nijedan izvoz, ni štampa.',
    },
    printed: {
      one: 'Odštampano bez ukrasa stranice: odštampani list ima sopstveni prelom.',
      few: 'Odštampano bez {count} ukrasa stranice: odštampani list ima sopstveni prelom.',
      other: 'Odštampano bez {count} ukrasa stranice: odštampani list ima sopstveni prelom.',
    },
    missing: {
      one: 'Nedostaje {count} ukras: njegova slika nije pronađena.',
      few: 'Nedostaju {count} ukrasa: njihove slike nisu pronađene.',
      other: 'Nedostaje {count} ukrasa: njihove slike nisu pronađene.',
    },
  },
  // PDF pozadine beležnice (#669): stranica bez svoje pozadine prijavljuje se posle izvoza ili
  // štampe.
  pdfBackground: {
    missing: {
      one: '{count} stranici nedostaje PDF pozadina: PDF nije pronađen ili stranica nije čitljiva. Na njenom mestu ostaje prazno.',
      few: '{count} stranicama nedostaje PDF pozadina: PDF nije pronađen ili stranice nisu čitljive. Na njihovom mestu ostaje prazno.',
      other:
        '{count} stranicama nedostaje PDF pozadina: PDF nije pronađen ili stranice nisu čitljive. Na njihovom mestu ostaje prazno.',
    },
  },
  preparingPrint: 'Priprema štampe…',
  preparingPrintProgress: 'Priprema štampe… {done}/{total}',
  // Fusnote (L1.1).
  footnotes: 'Fusnote',
  footnoteBack: 'Nazad na poziv fusnote {n}',
  untitledFile: 'bez-naslova',
  emptyTable: 'Prazna tabela',
  image: 'Slika',
  drawing: 'Crtež',
  diagram: 'Dijagram',
  file: 'Datoteka',
  page: 'Stranica',
  embed: 'Ugrađeni sadržaj',
  embedLine: '▶ {provider}: ',
  databaseView: '▤ Prikaz baze podataka (izvezite bazu za njen sadržaj)',
  github: { pull: 'Pull request', title: 'Naslov', author: 'Autor', status: 'Stanje' },
  jira: {
    board: 'Jira tabla',
    mine: 'Moji Jira tiketi',
    filter: 'Jira filter',
    query: 'Jira: {jql}',
    columns: {
      column: 'Kolona',
      key: 'Ključ',
      summary: 'Rezime',
      status: 'Status',
      assignee: 'Osoba',
      priority: 'Prioritet',
      due: 'Rok',
    },
    assignedTo: 'dodeljeno: {name}',
    unassigned: 'nije dodeljeno',
    priority: 'prioritet: {name}',
  },
  confluence: {
    watched: 'Praćene Confluence stranice',
    favorites: 'Omiljene Confluence stranice',
    columns: {
      title: 'Naslov',
      space: 'Prostor',
      modifiedBy: 'Izmenio/la',
      modifiedOn: 'Izmenjeno',
    },
    modifiedBy: 'izmenio/la {name}',
    modifiedOn: 'dana {date}',
  },
};
