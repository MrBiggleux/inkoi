import type { Messages } from '../../index';

export const templates: Messages['templates'] = {
  title: 'Šabloni',
  all: 'Svi',
  mine: 'Moji šabloni',
  search: 'Pretraži šablone…',
  target: 'Stranice će biti napravljene u fascikli „{folder}”.',
  personal: 'Lični šablon',
  deleteMine: 'Obriši ovaj šablon',
  emptyMine:
    'Nema ličnih šablona. Otvorite stranicu, pa izaberite „⋯ › Sačuvaj kao šablon” da biste je ponovo koristili.',
  created: 'Napravljeno: „{name}”',
  createdIn: 'Napravljeno: „{name}” u fascikli „{folder}”',
  categories: {
    productivite: 'Produktivnost',
    travail: 'Posao',
    personnel: 'Lično',
    etudes: 'Učenje',
    creatif: 'Kreativno',
  },
  save: {
    title: 'Sačuvaj kao šablon',
    name: 'Naziv šablona',
    defaultName: 'Moj šablon',
    description: 'Opis (neobavezno)',
    cancel: 'Otkaži',
    submit: 'Sačuvaj',
    saved: 'Šablon je sačuvan u „Moji šabloni”',
    awaiting:
      'Ova stranica čeka izmene sa drugog uređaja: šablon će sačuvati ono što je već stiglo ovde.',
  },
  features: {
    mindmap: 'Mapa uma',
    dependencies: 'Zavisnosti',
    bookChapters: 'Korice i poglavlja',
    notesIndex: 'Napomene i indeks',
    pdfEpub: 'Izvoz u PDF i EPUB',
    kanban: 'Kanban',
    reminders: 'Podsetnici',
    calendar: 'Kalendar',
    planning: 'Plan',
    customFields: 'Prilagođena polja',
    timeline: 'Vremenska linija',
    progress: 'Napredak',
    milestones: 'Prekretnice',
    emailLinks: 'Imejl linkovi',
    sum: 'Zbir',
    pipeline: 'Prodajni tok',
    ratings: 'Ocene',
    average: 'Prosek',
    formulas: 'Formule',
    chart: 'Grafikon',
    currency: 'Valuta',
    vat: 'PDV',
    percentage: 'Procenat',
    checkboxes: 'Polja za potvrdu',
    routine: 'Rutina',
    calcBlock: 'Blok za računanje',
    highlight: 'Isticanje',
    cornell: 'Kornel metoda',
    music: 'Muzika',
    drawing: 'Crtanje',
    panels: 'Kadrovi',
    darkPaper: 'Tamni papir',
    folder: 'Fascikla',
    budget: 'Budžet',
    trackers: 'Mreže praćenja',
    handwriting: 'Rukom pisano',
    dotPaper: 'Papir sa tačkama',
    summaryArea: 'Polje za rezime',
    recipeSheet: 'Uređen list',
    printable: 'Štampa',
    stickyNotes: 'Samolepljive beleške',
    frames: 'Okviri',
  },
  catalog: {
    // Tableaux blancs (ADR 0023, lot W1.8) : la rétrospective en tête.
    retrospective: {
      name: 'Retrospektiva',
      description: 'Šta je dobro prošlo i šta treba poboljšati, u dva okvira sa beleškama.',
    },
    swot: {
      name: 'SWOT analiza',
      description: 'Snage, slabosti, prilike i pretnje: četiri okvira za popunjavanje.',
    },
    empathie: {
      name: 'Mapa empatije',
      description: 'Šta osoba govori, misli, radi i oseća, da biste je bolje razumeli.',
    },
    semaineTableau: {
      name: 'Nedelja na tabli',
      description: 'Po jedan okvir za svaki dan i beleške koje treba rasporediti po nedelji.',
    },
    logiciel: {
      name: 'Softverski projekat',
      description:
        'Stranica Projekat sa mapom ideja, planom razvoja sa strelicama, tablom zadataka i beleškama o izdanju.',
    },
    roman: {
      name: 'Roman',
      description: 'Knjiga spremna za pisanje: korice, naslovna strana, sadržaj i tri poglavlja.',
    },
    essai: {
      name: 'Esej',
      description: 'Obrazložena knjiga: uvod, tri poglavlja, primer fusnote i indeks.',
    },
    taches: {
      name: 'Zadaci i podsetnici',
      description:
        'Lista zadataka sa prioritetima, rokovima i podsetnicima, kao kanban, tabela ili kalendar.',
    },
    projet: {
      name: 'Upravljanje projektom',
      description: 'Timska kanban tabla: zaostali zadaci, pregled, nosioci, procene i prekretnice.',
    },
    planning: {
      name: 'Plan projekta',
      description:
        'Gantov dijagram kao u Microsoft Projectu: faze, zadaci, trajanje, napredak i prekretnice.',
    },
    crm: {
      name: 'Kontakti i klijenti',
      description: 'Mali CRM: firme, kontakt podaci, prodajni status i procenjena vrednost.',
    },
    lecture: {
      name: 'Lista za čitanje',
      description: 'Knjige za čitanje, započete i pročitane, sa autorom, žanrom i ocenom.',
    },
    budget: {
      name: 'Mesečni budžet',
      description:
        'Planirano, stvarno i razlika po kategoriji, sa izračunatim zbirovima i grafikonom.',
    },
    devis: {
      name: 'Ponuda / faktura',
      description: 'Stavke, količine, jedinične cene, PDV i ukupan iznos, izračunati automatski.',
    },
    habitudes: {
      name: 'Praćenje navika',
      description: 'Jedan red po navici, jedna kolona po danu, sa izračunatom uspešnošću.',
    },
    reunion: {
      name: 'Zapisnik sa sastanka',
      description: 'Učesnici, dnevni red, odluke i zaduženja sa nosiocima.',
    },
    suivis: {
      name: 'Mesečna praćenja',
      description:
        'Navike, raspoloženje i čitanje u mrežama, označeni tastaturom, prstom ili olovkom.',
    },
    suivisManuscrits: {
      name: 'Praćenja rukom',
      description:
        'Sveska sa tačkama za popunjavanje olovkom: mesečne navike, raspoloženje u godini, čitanje.',
    },
    journal: {
      name: 'Dnevnik',
      description: 'Zahvalnost, prioriteti dana i večernji osvrt.',
    },
    semaine: {
      name: 'Nedeljni plan',
      description: 'Ciljevi, sastanci i zadaci raspoređeni po danima.',
    },
    revision: {
      name: 'Podsetnik za učenje',
      description: 'Definicije, ključni pojmovi, izračunate formule i pitanja za samoproveru.',
    },
    cornellDoc: {
      name: 'Kornel beleške',
      description: 'Ključne reči levo, beleške desno, rezime dole: Kornel metoda, tastaturom.',
    },
    recettes: {
      name: 'Knjiga recepata',
      description:
        'Galerija recepata sa fotografijom; svaki list prikazuje osobe, vreme, težinu, sastojke i korake, i može da se odštampa.',
    },
    cornell: {
      name: 'Beleške sa predavanja (Kornel)',
      description: 'Kornel metoda: ključne reči levo, beleške desno, sažetak dole.',
    },
    partition: {
      name: 'Notni papir',
      description: 'Prazni notni sistemi za komponovanje ili prepisivanje melodije olovkom.',
    },
    tablature: {
      name: 'Tablatura za gitaru',
      description: 'Šest žica po sistemu za zapisivanje rifova i akorda.',
    },
    croquis: {
      name: 'Blok za skice',
      description: 'Diskretan papir sa tačkicama za crtanje, šeme i prelom.',
    },
    storyboard: {
      name: 'Knjiga snimanja',
      description: 'Šest kadrova sa natpisima za video, strip ili korisničko putovanje.',
    },
    ardoise: {
      name: 'Školska tabla',
      description: 'Tamni papir na kvadratiće za objašnjavanje, računanje i crtanje kredom.',
    },
    voyage: {
      name: 'Priprema putovanja',
      description: 'Kompletna fascikla: plan puta u kalendaru, spisak za kofer i budžet.',
    },
  },
  book: {
    novelTitle: 'Moj roman',
    essayTitle: 'Moj esej',
    novel1:
      'Počnite scenom: mesto, trenutak, lik koji nešto želi. Obrišite ovaj tekst kada budete spremni.',
    novel2: 'Zakomplikujte stvari: prepreka, susret, teška odluka.',
    novel3: 'Krenite ka kraju: šta se menja za vaš lik, i šta od toga zadržava.',
    intro: 'Predstavite pitanje eseja, zašto je važno, i put kojim će čitalac ići.',
    essay1: 'Prvi argument: ideja, primer i izvor koji je podržava.',
    essay2: 'Drugi argument: ozbiljan prigovor, i ono što na njega odgovara.',
    essay3: 'Zaključak: šta argument utvrđuje, i šta ostaje otvoreno.',
    footnote: 'Fusnota: na primer, referenca izvora.',
    indexTerms: 'argument, izvor, prigovor',
  },
};
