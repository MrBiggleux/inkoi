import type { HelpContent } from './types';

/** Pomoć na srpskom, latinica (iste teme i isti blokovi kao `fr.ts`). */
export const sr: HelpContent = {
  title: 'Pomoć',
  search: 'Pretraži pomoć…',
  noResults: 'Nijedna tema ne odgovara.',
  groups: {
    use: 'Pisanje i organizacija',
    connect: 'Povezivanje',
    configure: 'Podešavanja',
    reference: 'Podsetnik',
  },
  copy: 'Kopiraj',
  copied: 'Kopirano',
  shortcuts: {
    head: ['Radnja', 'Prečica'],
    extra: [
      ['Meni blokova, u praznom redu', '`/`'],
      ['Pomeni stranicu (ili je napravi)', '`[[`'],
      ['Datum, podsetnik, stranica ili osoba', '`@`'],
      ['Emodži po imenu (`:rocket:`)', '`:`'],
      ['Proračun u tekstu (`12 * 3 =`)', '`=` pa razmak'],
      ['Meni stranice, bloka ili kartice', 'desni klik'],
      ['Preimenuj stranicu u stablu', 'dvoklik'],
      ['Uzmi stranicu u stablu prstom', 'dugi pritisak'],
      ['Otvori stranicu u novoj kartici', 'srednji klik'],
      ['Meni veze, kartice ili rezultata prstom', 'dugi pritisak'],
      ['Zatvori prozor, pomoć, meni ili paletu', 'Esc'],
    ],
  },
  topics: {
    start: {
      title: 'Prvi koraci',
      summary: 'Napravi prve stranice, snađi se u prozoru i pokreni komandu.',
      keywords:
        'nova napravi šablon paleta komanda pretraga bočna traka panel kartica sadržaj povratne veze fokus putanja početak',
      blocks: [
        {
          type: 'p',
          text: 'Inkoi objedinjuje **dokumente** sa blokovima, **baze podataka**, **tabelu**, rukom pisane **sveske**, **dijagrame** i **portfolije**. Sve ostaje na tvom uređaju, bez naloga i bez pretplate.',
        },
        {
          type: 'steps',
          items: [
            'Napravi stranicu dugmetom **Nova** u naslovnoj traci: izaberi njen tip ili kreni od **šablona** (zadaci, projekat, budžet, sastanak, putovanje…).',
            'Rasporedi stranice u **stablu** bočne trake ({key:sidebar} je prikazuje ili sakriva): vidi [Stranice i fascikle](#pages).',
            'Potraži stranicu ili komandu u **paleti** ({key:palette}): dovoljno je nekoliko slova po redu („bdžt“ nalazi „Budžet“). Poslednje komande su prve. Paleta pretražuje i **sadržaj** dokumenata i baza, bez obzira na akcente: isečak prikazuje odlomak, a otvaranje vodi do pravog bloka ili reda.',
          ],
        },
        {
          type: 'list',
          items: [
            '**Putanja** iznad naslova stranice pokazuje gde se ona nalazi; **kartice** otvorenih stranica su u naslovnoj traci.',
            '**Zvono** čuva obaveštenja sesije (premeštene stranice, podsetnici, praćenja Jire i Confluencea): pročitaj ih svojim tempom.',
            '**Desni panel** ima četiri kartice: **Umetni**, **Format**, **Stil** (izgled stranice) i **Info** (reči, znakovi i vreme čitanja dokumenta, sadržaj, povratne veze, oznake, verzije). Ostali **paneli** (Zadaci, Dnevnik, Sadržaj, Indeks, Povratne veze, Verzije, Oznake, Asistent) prikazuju se dugmetom Paneli u naslovnoj traci. Ispod 1.100 px širine desni panel se sam sklapa. Prevuci karticu da je usidriš negde drugde (levo, desno, ispod stranice); tastaturom, {key:pageMenu} na kartici otvara njen meni. **Režim fokusa** ({key:focus}) ostavlja samo stranicu.',
            '**Podešavanja** ({key:settings}) obuhvataju jezik, izgled, VI, konektore, sinhronizaciju i tvoje podatke.',
            '**Nova verzija** se najavljuje značkom u naslovnoj traci: njene napomene, pa „Instaliraj i ponovo pokreni“. Instalacija se proverava (otisak i potpis) pre pokretanja; automatska provera se podešava u Podešavanja › Opšte.',
          ],
        },
        {
          type: 'tip',
          text: 'Ova pomoć se otvara sa {key:help}, dugmetom **?** u naslovnoj traci ili iz palete. Pretraga zanemaruje dijakritike i velika slova: „cetvrtak“ nalazi „Četvrtak“.',
        },
      ],
    },
    pages: {
      title: 'Stranice i fascikle',
      summary: 'Rasporedi stranice u stablu, tastaturom ili mišem, i vrati obrisanu stranicu.',
      keywords:
        'stablo fascikla podstranica premesti prevuci preimenuj dupliraj korpa vrati obriši tastatura kartica nova kartica srednji klik',
      blocks: [
        {
          type: 'list',
          items: [
            '**Prevuci i otpusti**: na vrh ili dno reda da staviš stranicu pre ili posle, na sredinu da je staviš unutra. Prstom, **dugi pritisak** uzima stranicu; Esc otkazuje.',
            '**Tastaturom**: strelice prolaze kroz stablo (→ otvara, ← zatvara), Enter otvara stranicu, {key:rename} preimenuje, {key:pageMenu} otvara radnje stranice.',
            '**Premeštanje tastaturom**: {key:movePage} pomera stranicu gore ili dole među sestrinskim, {key:nestPage} je stavlja u prethodnu stranicu ili je vadi.',
            '**Kartice** drže više stranica otvorenim. Svuda gde se stranica otvara (stablo, veza ili pomen u dokumentu, kartica, povratna veza, rezultat palete, početna, biblioteka, fascikla, red baze, zadatak), {key:openInNewTab} ili **srednji klik** je otvaraju u **novoj kartici**; desni klik, ili **dugi pritisak** prstom: „Otvori u novoj kartici“. Stranica već otvorena u kartici prikazuje se tamo, bez duplikata. Dugme **+** na kraju kartica ({key:newTab}) otvara novu karticu na početnoj, koju popunjava prva otvorena stranica. Običan klik zamenjuje trenutnu karticu (osim zakačene). Desni klik na karticu: zakači, zatvori, zatvori ostale. {key:nextTab}, {key:closeTab} i {key:reopenTab}; u traci strelice, Delete za zatvaranje i Shift + strelica za pomeranje. Kartice se vraćaju pri ponovnom pokretanju, svaka na svom mestu u stranici.',
            '**Premesti u…** (desni klik na izbor ili taster Meni): izabrani tekst ide na kraj postojećeg dokumenta, izabranog po prostoru i pretragom, ili u **novu stranicu**, postavljenu odmah posle otvorene stranice ako to označite. Iz izvorne stranice uklanja se tek kad je upisan na drugo mesto; ako se u međuvremenu promenio, kopira se i ostaje i na svom mestu. Isti meni nudi Iseci i Kopiraj.',
            '**Brza beleška** bez napuštanja posla: dvostruki klik na ikonu Inkoija u sistemskoj traci (ili „Brza beleška“ u njenom meniju), {key:quickNote} u Inkoiju, ili svuda globalnom prečicom (Podešavanja › Opšte, podrazumevano isključeno). Neobavezan naslov, lak Markdown, odredište po izboru („Brze beleške“ podrazumevano); {key:submit} čuva, Escape zatvara i čuva nacrt.',
            '**Posebni znakovi** („/ Poseban znak”, kartica Umetni, paleta ili traka za oblikovanje): navodnici, crtice, nedeljivi razmaci, slova sa dijakriticima i srpska slova, valute, matematika, grčki, strelice, simboli i razlomci. Pretraga po nazivu, na bilo kom od tri jezika, ili po kodu („U+00A0”); poslednji korišćeni su na vrhu; strelice se kreću kroz mrežu, Enter umeće na mesto kursora, Esc vraća u tekst. **Nedeljivi razmak** se kuca i direktno: {key:nbsp}.',
            '**Ikona** stranice bira se jednim klikom: svi emodžiji po kategorijama, pretraga („raketa“, „srce“…), nedavni i boja kože; ili **Moje ikone**, tvoje slike (PNG, JPEG, SVG) umanjene i sačuvane za sve stranice. Strelice pomeraju izbor u mreži.',
            '**Opis** stoji ispod naslova: „Dodaj opis“ (kad pređeš preko zaglavlja ili u meniju stranice), u lakom Markdownu (**podebljano**, *kurziv*, `kod`, veze). Klik ga menja, {key:submit} ili klik drugde ga čuva, Escape poništava; meni stranice ga **sakriva** ili prikazuje. Naslov na naslovnoj slici: opis otvara stranicu, ispod trake.',
            '**Stil…** (meni stranice ili kartica Stil desnog panela) daje stranici, svesci ili fascikli sopstveni font (uključujući dnevničke i rukopisne fontove, ugrađene: veza nije potrebna), papir (linije, tačke, kvadratići: tekst dokumenta se poravnava sa linijama, kao u svesci), akcenat, širinu i pozadinu; „Tema“ vraća svako podešavanje na temu. U visokom kontrastu akcenat i pozadina prate temu.',
            '**Strana kao list** (kartica Stil, dokument): „Svi stilovi” jednim klikom primenjuje ceo stil; „List” postavlja stranu, omeđenu i zaobljenu, na pozadinu (nijansa, prelaz ili vaša slika), uz neprekidno pomeranje. Podesite i boju dokumenta i teksta, razdelnike (linija, šara ili rukom), naslovnu sliku i „Široka strana”. HTML i PDF izvozi zadržavaju list; u visokom kontrastu on nestaje.',
            '**Kartica Format** (desni panel, meni Paneli ili paleta): format bloka na kursoru ili svih izabranih blokova. **Stil teksta**: Naslov, Podnaslov, Zaglavlje, Istaknuto, Telo, Natpis; podebljano, kurziv, podvučeno, precrtano, kod, isticanje, veza; polje za potvrdu, blok na rasklapanje, liste, citat; uvlačenje; poravnanje levo, centrirano ({key:alignCenter}), desno ({key:alignRight}) ili obostrano ({key:alignJustify}), isti taster ponovo vraća levo. **Dekoracije**: Fokus (traka levo) ili Blok (zaobljena pozadina); susedni blokovi sa istom dekoracijom čine jednu celinu. Pozadina, boja teksta, isticanje i font po bloku. Ispod ponuđenih nijansi, **Prilagođena** otvara birač (nijansa, kod, nedavne boje), a **Preliv** nudi deset preliva, ili vaš: dve ili tri boje i ugao. Stranica prati podešavanje, koje jedno Poništi vraća; isti izbor je u meniju boja plutajuće trake. U visokom kontrastu prilagođene boje i prelivi se ne prikazuju. Na podstranici: **Veza** ili **Kartica** (naslovna slika, ikona, naslov i početak teksta), u mreži od 1 do 3 kolone. Izvozi čuvaju stilove, dekoracije i kartice (u Markdownu kartica ostaje veza).',
            '**Kartica Umetni** (desni panel, meni Paneli ili paleta): svi blokovi komande „/”, po grupama. Klik ili Enter umeće kod kursora, u novi red; stavku možete i prevući između dva bloka. Strelice gore i dole za kretanje. **Tabela** otvara mrežu: pređite mišem (ili strelicama) da izaberete redove i kolone. **Razdelnici**: tanka, debela, isprekidana linija ili razmaknute tačke, sa podrazumevanim stilom u kartici Stil. **Prelom stranice**: označen razmak na ekranu, nova stranica pri štampi, u PDF-u i u Wordu.',
            '**Ukrasi** („/ Ukras“, meni stranice ili dugme Ukrasi u svesci): nalepnice, washi trake, pečati u nijansi teme, ili tvoja slika (PNG, JPEG, WebP, SVG; SVG se čisti od svake skripte). Prevuci ih, okreni i promeni im veličinu ručkama; tastaturom: Tab da ih dosegneš, strelice za pomeranje, [ i ] za okretanje, + i − za veličinu, Delete za uklanjanje.',
            '**Početna** ({key:home}, prikazuje se pri pokretanju, podešava se u Podešavanja › Opšte) okuplja **stranicu dana**, citat, današnje zadatke, nedavne i prikačene stranice; vidžet **Moji Jira tiketi** (dodaje se) prikazuje nezavršene tikete koji su vam dodeljeni, prvo one sa rokom, na osnovu praćenja Jire. **Prilagodi početnu** uklanja, dodaje (birač prikazuje svaki vidžet sa ikonom i onim što prikazuje), preuređuje ili **menja veličinu** vidžeta: prevuci ručku naslova da ga pomeriš, ručku u donjem desnom uglu da ga povećaš ili smanjiš na mreži (Escape otkazuje); tastaturom, na ručki za pomeranje, razmaknica pa strelice za pomeranje, Shift + strelice za veličinu (kao na stranici Kontrolna tabla). Na uskom ekranu vidžeti idu jedan ispod drugog i čuvaju veličinu izabranu za široke ekrane.',
            '**Dnevnik** ({key:journal}, ili panel Dnevnik): jedan unos po danu, napravljen šablonom Dnevnik i pronađen na svakom uređaju. Kalendar panela tačkom označava dane sa unosom; klik ili Enter otvara unos za taj dan, ili ga pravi; **Današnji unos** (odeljak „Dodaj u dnevnik”) otvara današnji. Tastaturom: strelice (dan, nedelja), Page Up/Down (mesec), Home i End (nedelja). **Na današnji dan** navodi unose prethodnih godina za isti dan, a vidžet **Pre godinu dana** na početnoj ih takođe prikazuje. Ispod naslova unosa: **raspoloženje** (pet nivoa, strelice, drugi klik ga uklanja), **vreme** uneto ručno, i **Fotografija** ili **Crtež** olovkom umetnuti na mestu kursora.',
            '**Bullet journal** („/ Zadatak (bullet journal)”, „Događaj”, „Beleška”): unosi sa značajnim oznakama, sve tastaturom. Zadatak • ({key:bulletTask}), događaj ○ ({key:bulletEvent}), beleška – ({key:bulletNote}); zadatak urađen × ({key:bulletDone}, ili klik na oznaku), prenet > ({key:bulletMigrate}) ili zakazan < ({key:bulletSchedule}); odustati unos je precrtan ({key:bulletCancel}). Na margini: prioritet ✱ ({key:bulletPriority}) i inspiracija ! ({key:bulletInspiration}). Isti prečica još jednom poništava; Enter dodaje unos iste vrste, Tab ga uvlači. **Zadaci bullet journala** ulaze u panel Zadaci: tačka zadatka sa datumom, a u dnevnom planu svaka tačka zadatka (dobija dan plana). Označavanje u panelu je obavlja (×); uklanjanje oznake je ponovo otvara. Premešten, zakazan ili napušten zadatak se ne prikazuje.',
            '**Planovi bullet journala** (panel Dnevnik, odeljak „Dodaj u dnevnik”, ili paleta) prave se na prvi klik i smeštaju u stablo: **indeks** u koren, **dugoročni plan** godine (po jedan odeljak za svaki mesec) i **mesečni plan** (kalendar sa po jednim danom u redu, pa njegovi zadaci) ispod indeksa, **dnevni plan** ispod svog meseca. Ispod naslova svakog plana, traka jednim klikom vodi do indeksa, dugoročnog plana, meseca ili dana, do prethodnog ili sledećeg plana iste vrste (dani bez plana se preskaču) i do današnjeg dnevnog plana. Indeks se sam ažurira: godine, meseci i dani, pa **kolekcije**, ostale stranice koje smestite ispod indeksa. Preimenovanje ili premeštanje plana ne kvari nijednu vezu.',
            '**Praćenja** („/ Praćenje navika”, „Praćenje raspoloženja”, „Praćenje čitanja”, ili šablon „Mesečna praćenja”) su mesečne mreže: jedan red po navici ili knjizi, jedna kolona po danu, zbir desno (prosek za raspoloženje). Klik, prst ili olovka označavaju polje; prevlačenjem se popunjava više polja odjednom. Tastaturom: strelice, Home i End za kretanje po danima, Razmak ili Enter za označavanje, Delete za brisanje, a 1 do 5 za ocenu raspoloženja. Strelice pored naslova menjaju mesec bez gubitka podataka. Za sve rukom, šablon **Praćenja rukom** otvara svesku sa tačkama: navike u mesecu, raspoloženje u godini (jedno polje po danu) i čitanje, nacrtano običnim potezima koji se mogu obrisati.',
            '**Fusnote** („/ Fusnota”, panel Umetni ili {key:footnote}): numerisani poziv se umeće na mestu kursora i otvara se njegov mali prozor; napišite fusnotu (podebljano, kurziv, veze, pominjanja @ i [[), zatim Enter ili Esc za potvrdu, Shift+Enter za novi red. Brojevi idu sami: dodavanje, premeštanje ili brisanje fusnote prenumeriše ostale. Klik na poziv (ili Enter kada je izabran) ponovo otvara fusnotu; lista **Fusnote** ispod dokumenta vodi nazad do svakog poziva. Ispražnjena fusnota se uklanja. Tekst fusnota se pretražuje zajedno sa stranicom; u PDF-u fusnote idu na dno stranice svog poziva, u Wordu su prave fusnote, u HTML-u i Markdownu (`[^1]`) dolaze posle dokumenta.',
            '**Knjiga** („Novo › Knjiga”) okuplja svoje delove u stablu: korice, naslovnu stranu, posvetu, uvod, sadržaj, delove, poglavlja, dodatke, indeks, zahvalnice, zadnju koricu. Desni klik na knjigu (ili neki njen deo): **Dodaj poglavlje**, **Dodaj u knjigu…** (svaki deo ide na svoje mesto: uvodne strane na početak, indeks i završne strane na kraj) i **Uloga u knjizi…**; stranica bez uloge je poglavlje. Stranica knjige prikazuje plan sa rečima svakog dela; Alt + strelice (ili strelice u redu) pomeraju deo gore ili dole, kao u stablu. Panel **Prelom** podešava autora, jezik, ISBN, format, margine, fontove, numerisanje fusnota i opcije, uz pregled dve susedne stranice.',
            'Da ne biste počinjali od prazne stranice, „Novo” nudi i dve knjige spremne za pisanje, takođe u galeriji šablona (kategorija Kreativno): **Roman** (korice, naslovna strana, sadržaj i tri poglavlja) i **Esej** (uz to uvod, primer fusnote, nekoliko pojmova označenih za indeks i stranicu Indeks). Zamenite tekst u kurzivu: knjiga se izvozi u PDF i EPUB bez izmena.',
            '**Šabloni po nameni**: **lista za čitanje** prikazuje napredak svake knjige (pročitane strane od ukupnog broja, u %) i list za svaku knjigu za citate i beleške (otvorite red); **putovanje** dodaje stranicu **Fotografije** i **pojednostavljenu mapu** boravka, bez veze (mesta povezana putanjom, za pomeranje ili dopunu olovkom); u **zapisniku sa sastanka** svaki zadatak sa datumom („@”) ulazi u panel Zadaci; **Kornel beleške** stavljaju ključne reči i beleške u kolone, sa uokvirenim rezimeom dole, a Kornel sveska imenuje svoje tri zone.',
            '**Knjiga recepata** (kategorija Lično) je baza: **galerija** prikazuje fotografiju svakog jela, **Brzo** zadržava recepte do 30 minuta, **Po kategoriji** ih raspoređuje u kolone. Otvorite recept: njegov **list** počinje fotografijom (naslovnicom reda), naslovom i oznakama (broj osoba, ukupno vreme, težina, ishrana), zatim sastojci i koraci u dve kolone; ostala svojstva ostaju pod **Sva svojstva**. Dugme **Odštampaj list** ga štampa u formatu A4 ili A5.',
            '**Preuređivanje dugog plana** (na primer uvezenog rukopisa): strelica ispred dela ga skuplja ili širi, uz **Skupi sve** i **Raširi sve** na vrhu plana (stanje se pamti za svaku knjigu); polje **Filtriraj** zadržava samo naslove koji sadrže tekst, sa njihovim delovima. Označite redove (Shift + klik: ceo opseg, Ctrl + klik na naslov: još jedan red), pa **Grupiši…** pravi deo ili poglavlje na mestu prvog označenog reda i u njega stavlja izbor; **Premesti u…** ga šalje drugde; **Podigni za nivo** ga izvlači iz njegovog dela. Na redu, Alt + → ga stavlja u prethodni deo, a Alt + ← ga podiže za nivo (ili dugmad za uvlačenje u redu).',
            '**Ponovno čitanje knjige**: svaka stranica knjige na vrhu prikazuje knjigu, svoje mesto u planu i strelice ka prethodnom i sledećem delu ({key:bookPrevPart} i {key:bookNextPart}); na dnu, naslove prethodnog i sledećeg. **Čitaj** (ili **Čitaj knjigu** na stranici knjige) otvara **režim čitanja**: ceo tekst redom, samo za čitanje, sa sadržajem pored, podesivom veličinom teksta i Alt + ↑ / ↓ za promenu dela. **Izmeni ovaj deo** otvara deo koji se čita; čitanje se zatim nastavlja gde je stalo (**Nastavi čitanje**).',
            '**Oblikovanje**: izabrani tekst se oblikuje **plutajućom trakom**: podebljano ({key:bold}), kurziv ({key:italic}), podvučeno ({key:underline}), precrtano ({key:strike}), eksponent ({key:superscript}), indeks ({key:subscript}), kod ({key:inlineCode}), isticanje, boja, veza, **ukloni formatiranje** ({key:clearFormatting}: uklanja sve osim veze), **promeni veličinu slova** (dugme „Aa”: kao rečenica, mala slova, VELIKA SLOVA, Svaka Reč Velikim Slovom; {key:changeCase} prelazi s jednog na drugo, kao u Wordu) i VI; na uskom ekranu prelazi u dva reda, a sa tastature strelice idu s dugmeta na dugme, Esc vraća tekst. Blok se bira menijem „/”, a sve ostalo karticom **Format** desnog panela: stil teksta i font, iste oznake, liste ({key:bulletList}, {key:orderedList}, {key:taskList}), sklopivi blok, citat, uvlačenje, poravnanje. Naslovi: {key:heading1}, {key:heading2}, {key:heading3}; povratak na tekst: {key:paragraph}. Poništi ({key:undo}), ponovi ({key:redo}) i „Protumači Markdown” su i u paleti ({key:palette}). **Traka za oblikovanje**, iznad dokumenta, podrazumevano je sakrivena: Podešavanja › Izgled › „Prikaži traku za oblikovanje”, ili ista komanda u paleti, vraća je. **Pretraga stranice** ({key:findInPage}, ili paleta): ne razlikuje velika i mala slova ni akcente; Enter i Shift+Enter prelaze s rezultata na rezultat, **Zameni** menja trenutni rezultat ili sve (jedno poništavanje), Esc zatvara i bira rezultat.',
            '**Brojač reči i ciljevi**: u traci alata dokumenta, njegove reči, znaci (sa razmacima) i vreme čitanja, ponovo prebrojani malo posle kucanja. Na stranici knjige, panel **Pisanje** postavlja cilj za celu knjigu i dnevni cilj, i prikazuje reči napisane u poslednjih 30 dana, niz dana pisanja i najbolji dan. Računa se samo ono što pišete u uređivaču: uvoz ili sinhronizacija ne dodaju ništa, zaključani unos dnevnika se nikad ne broji, a istorija ostaje na ovom uređaju. Vidžet početne strane **Današnje pisanje** prikazuje današnje reči, niz i dnevni cilj svake knjige.',
            '**Izvezi u PDF…** (dugme na stranici knjige, ili „Izvezi…” u njenom meniju) slaže celu knjigu bez mreže: korice, naslovnu stranu i impresum (izdavač, ISBN), posvetu, sadržaj sa brojevima stranica i vezama, delove i poglavlja na desnoj stranici, tekuća zaglavlja, fusnote na dnu stranice (numerisane po poglavlju ili kroz celu knjigu), prelom reči prema jeziku knjige. Prozor ponavlja podešavanja stranice, teksta i opcija i prikazuje prve stranice onako kako će biti odštampane; izvoz pokazuje napredak i može da se otkaže. Slike ugrađene u delove se zadržavaju; slika sa interneta se ne preuzima.',
            '**Izvezi u EPUB** (isti prozor) pravi EPUB 3 za čitače i internet knjižare: jedna datoteka po delu, sadržaj čitača, korice, napomene na kraju poglavlja sa vezom nazad do poziva, metapodaci (autor, jezik, izdavač, ISBN). Font i veličina teksta ostaju po izboru čitaoca.',
            '**Table, dijagrami i crteži**: oni iz delova knjige izlaze kao slike u PDF-u i EPUB-u. Citat bloka ili sinhronizovani blok prikazuje citirani blok, kao i u čitaču. Ako nešto ne može da se prikaže (obrisana tabla ili stranica, odlomak iz zaključanog dnevnika), u knjizi ga zamenjuje rečenica, a prozor za izvoz kaže u kom delu.',
            '**Datumi, recepti, datoteke i veze**: pomenuti datum piše se na jeziku knjige; sastojci, koraci, transkripti, računi i praćenja preuzimaju se u celini, a dani praćenja ispisuju se („1–3, 5”). Datoteka daje svoj naziv i veličinu, a veza ili kartica Jira, GitHub ili Confluence naslov i adresu, onako kako su sačuvani na stranici: ništa se ponovo ne čita sa interneta. Prikaz baze ili portfolio nisu uvršteni: zamenjuje ih rečenica, a prozor za izvoz to kaže. Blok koda zadržava naslov i opis, a zadatak svoj rok.',
            '**Indeks knjige**: izaberite reč ili izraz u delu knjige, pa dugme **Indeks** na plutajućoj traci (ili {key:indexTerm}). Unesite odrednicu (označeni tekst ako je ostavite praznu) i po potrebi pododrednicu; pojam se podvlači tačkicama. Panel **Indeks** (meni Paneli) navodi pojmove dokumenta, a broj vodi do svake pojave. Pri izvozu, deo sa ulogom „Indeks” navodi sve odrednice knjige abecednim redom njenog jezika, sa brojevima strana u PDF-u i vezama ka poglavljima u EPUB-u.',
            '**Knjiga iz Word rukopisa…** („Novo”, paleta ili Podešavanja › Uvoz): izaberite .docx; Inkoi pronalazi naslove po stilu („Naslov 1”…), nivou u strukturi, potpisu posle članka („datum, mesto, autor”, čak i spojen sa naslovom) ili formatiranju (podebljano, veći font). Prozor prikazuje predloženu podelu: promenite ulogu celog nivoa ili svakog naslova (deo, poglavlje ili članak, podnaslov, običan tekst), pa **Napravi knjigu**. Ništa se ne pravi pre toga; tekst, podebljano, kurziv, veze, fusnote, liste, tabele i slike se zadržavaju.',
            '**Pregledaj uz VI…** (stranica knjige, uključena VI): označite jedan članak, nekoliko poglavlja ili ceo tekst; prozor procenjuje reči i zahteve. Svaki deo se otvara redom i pregled počinje sam, sa predlozima **Pregledaj i ispravi** koje prihvatate ili odbijate na stranici; **Sledeći deo** ide dalje, **Prekini** čuva sesiju na uređaju, a **Nastavi pregled** je nastavlja gde je stala. Šalje se samo tekst izabranih delova, deo po deo.',
            'Blok **Pregled stranica** („/ Pregled stranica”) prikazuje podstranice stranice, ceo prostor ili drugu izabranu stranicu, na 1 do 3 nivoa ili sve. Sam prati stablo (pravljenje, preimenovanje, premeštanje, brisanje); klik otvara stranicu. Tastatura: strelice gore i dole za kretanje, desno i levo za proširivanje ili skupljanje odeljka. U izvozima postaje lista naslova.',
            '**Dnevnik može da se zaključa** (panel Dnevnik, „Zaključaj dnevnik…”): izaberite tajnu frazu, pa zapišite **ključ za oporavak** od 24 reči, prikazan samo jednom. Unosi su tada šifrovani na uređaju i u sinhronizaciji, nikad se ne pretražuju niti indeksiraju; dok je zaključan, stablo prikazuje samo njihov datum. **Zaključaj** ga zatvara; zaključava se i sam posle nekoliko minuta neaktivnosti (meni ⋯ panela). Otvorite ga frazom, ili ključem za oporavak ako ste je zaboravili. Zaboravljena fraza bez ključa za oporavak znači izgubljen dnevnik. Iz unosa, svaki zahtev veštačkoj inteligenciji prvo prikazuje tekst koji šalje i čeka vašu saglasnost.',
            '**Biblioteka** ({key:library}, ili dugme pored „+“ u Stranicama) slaže tvoje sveske na policu: korice ili lista, sortiranje, filteri po vrsti, minijature nedavnih stranica. Zakači stranicu (meni stranice ili desni klik na knjigu) da ostane na vrhu. **Korice sveske…** (isti meni): boja i šara, uvezena slika, crtež olovkom ili poslednja stranica. Sveska otvorena iz biblioteke otvara se kao knjiga i vraća se na policu kad se vratiš (osim ako su animacije isključene). **Pametna fascikla** („+ Pametna fascikla“) čuva filter: tekst koji se traži u sadržaju, tipove, oznake, datum izmene; prikazuje se i na bočnoj traci i ažurira čim se stranica promeni.',
            '**Fascikla** prikazuje podfascikle kao fascikle u boji i sveske kao korice, ili sve kao listu. Njena traka sa alatkama bira **boju**, prikaz, **redosled** (ručni, nedavno, naslov, vrsta) i „**Prikačene prve**“. Ikona (ili emodži) i baner biraju se kao za svaku stranicu. Ova podešavanja prate fasciklu na tvojim drugim uređajima.',
            '**Prostori**: više stabala u istoj bazi (posao, knjiga, kuća…). Birač na vrhu panela Stranice („Moj prostor” na početku, ili {key:switchSpace}) bira prikazani prostor, zapamćen po uređaju, pravi novi ili otvara upravljanje (tabela: naziv, stranice, nijansa, redosled); desni klik ispod stranica ili paleta takođe prave novi. Stranica u korenu nastaje u prikazanom prostoru, podstranica u prostoru roditelja; podmeni „Premesti u prostor” stranice je premešta, sa granom, u drugi prostor ili u novi prostor napravljen na licu mesta. Veze, povratne veze i zadaci ostaju zajednički; pretraga prvo prikazuje prikazani prostor, pa ostale. Biblioteka, pametne fascikle i panel Zadaci imaju filter „Prostor” (prikazani prostor ili svi); početna prikazuje prostor svakog zadatka, a panel Dnevnik bira prostor današnje stranice. „Upravljaj prostorima…” ih preimenuje, daje im nijansu, preuređuje ih ili briše prazan prostor (nikada poslednji). Prostori putuju sa sinhronizacijom; prostor koji sadrži stranice nikada ne briše drugi uređaj. Sa jednim prostorom, prostore pominju samo birač i meni stranice: bez filtera i oznake prostora.',
            '**Oznake**: „Oznaka” pri prelasku preko zaglavlja (ili meni ⋯ stranice › Dodaj oznaku) otvara polje ispod naslova; Enter dodaje oznaku i ostavlja polje otvoreno za sledeću, predlažu se oznake koje se već koriste, Backspace u praznom polju uklanja poslednju. Oznaka vodi do stranica koje je imaju, njen krstić je uklanja. Panel **Oznake** (meni Paneli ili paleta) navodi oznake prikazanog prostora sa brojem stranica: Ctrl + klik bira više njih (stranice koje imaju sve), olovka preimenuje oznaku na svim njenim stranicama (na postojeći naziv, dve se spajaju), a korpa je uklanja svuda. Oznake putuju sa stranicom (sinhronizacija) i koriste se u pametnim fasciklama.',
            '**Premesti u…**, **Dupliraj** i **Izvezi** su u meniju stranice (dugme ⋯ ili desni klik). U stablu ovaj meni dodaje **Nova podstranica**, **Proširi sve** ili **Skupi sve** za granu i **Kopiraj vezu** (nalepljena u dokument postaje veza ka stranici). Desni klik ispod stranica: nova stranica, nova fascikla, proširi ili skupi sve. **Više stranica**: Shift + klik (ili Shift + strelice) bira opseg, Ctrl + Shift + klik dodaje ili uklanja stranicu; njihov meni (desni klik, taster Meni ili Shift + F10) ih premešta, kači ili baca u otpad odjednom, uz „Poništi”. Esc poništava izbor.',
          ],
        },
        { type: 'h', text: 'Korpa' },
        {
          type: 'p',
          text: 'Obrisana stranica ide u **korpu** zajedno sa podstranicama. Podrazumevano se tamo čuva 30 dana (podesivo, ili se nikad ne prazni); „Vrati“ je vraća na mesto, sa celim sadržajem i istorijom verzija.',
        },
        {
          type: 'p',
          text: '**Istorija verzija**: Inkoi čuva ranije stanje vaših stranica pri prvoj izmeni u sesiji, zatim najviše na svakih 10 minuta, i pre rizične radnje („Formatiraj“, „Prevedi stranicu“, pregled prihvaćen odjednom, uvoz preko stranice, sinhronizacija koja uklanja mnogo). Podešavanja › Podaci određuju koliko dugo se te verzije čuvaju i koliko prostora mogu da zauzmu.',
        },
        {
          type: 'p',
          text: 'Panel **Verzije** (meni stranice › „Istorija verzija“) ih prikazuje po danima, sa poreklom i veličinom; ↑ ↓ prelaze s jedne na drugu. Verzija se otvara kao **pregled**, samo za čitanje, umesto stranice; Esc ga zatvara. „Sačuvaj verziju…“ ({key:saveVersion}) odmah čuva jednu, sa nazivom ako želite: imenovana verzija se nikad ne uklanja sama. Zaključan dnevnik: vide se samo datumi njegovih verzija. Uz sinhronizaciju, imenovana verzija se pojavljuje i na vašim drugim uređajima (osim verzija iz dnevnika); automatske verzije ostaju na uređaju.',
        },
        {
          type: 'p',
          text: '**Vrati** vraća stranicu u stanje verzije: trenutno stanje se najpre čuva u istoriji, a „Poništi“ u obaveštenju ga odmah vraća; na vašim drugim uređajima vraćanje stiže kao obična izmena. „Vrati kao kopiju“ pravi novu stranicu odmah posle originala, ne dirajući ga (ne za unos iz dnevnika).',
        },
        {
          type: 'p',
          text: '**Uporedi sa stranicom** prikazuje šta se promenilo od verzije: dodati, uklonjeni ili izmenjeni blokovi (izmenjene reči istaknute), redovi i kolone baze, stranice beležnice sa sličicama jedna pored druge, oblici dijagrama. Svaka izmena je napisana („Dodato“, „Uklonjeno“, „Izmenjeno“), a ne samo obojena; čitač ekrana najavljuje dodati ili uklonjeni tekst.',
        },
      ],
    },
    documents: {
      title: 'Dokumenti i blokovi',
      summary:
        'Piši u blokovima: naslovi, liste, zadaci, tabele, kolone, mediji, proračuni i veze.',
      keywords:
        'blok kosa crta naslov lista zadatak citat kod tabela kolona napomena preklopnik slika fajl pdf veza pregled pomen povratna veza proračun formula jednačina latex mermaid komanda terminal shell glas audio diktafon mikrofon transkripcija whisper ugradnja youtube markdown ručka boja',
      blocks: [
        {
          type: 'p',
          text: 'Otkucaj `/` u praznom redu da izabereš blok, raspoređen po grupama: tekst, liste, mediji, napredno, konektori. Izabrani tekst se oblikuje iz plutajuće trake ({key:bold}, {key:italic}); `#`, `-` ili `1.` na početku reda prave naslov ili listu.',
        },
        {
          type: 'list',
          items: [
            '**Recepti**: `/sastojci` i `/koraci`. Sastojci se unose slobodno, jedan po redu („200 g brašna”, „1/2 limuna”, „so”); uz broj osoba iz recepta, − i + preračunavaju količine (čitljivi razlomci, ½ ili ¾), a sastojke čekirate dok kuvate (ništa se ne čuva). Trajanje napisano u koraku („Peći 12 min”) dodaje tajmer; više njih može da radi istovremeno, a obaveštenje javlja kraj. **U kuhinji** (na vrhu bloka Koraci) otvara recept preko celog ekrana: prvo sastojci, zatim korak po korak krupnim slovima, sa sastojcima koje korak pominje i njegovim tajmerom; strelice, razmaknica, Home i End, dugmad ili prevlačenje prstom, a ekran ostaje uključen. U knjizi recepata, **Spisak za kupovinu** (traka baze) sabira sastojke označenih recepata, svaki za svoj broj osoba („3 jaja” i „2 jaja” daju „5 jaja”, različite jedinice ostaju u dva reda), raspoređuje ih po odeljcima (predlog za uobičajene sastojke, izmenljiv i zapamćen na ovom uređaju) i pravi spisak za čekiranje, na novoj stranici ili na kraju postojeće. Globus na istoj traci **uvozi recept sa njegove adrese**: kada dozvolite čitanje veb stranica (podrazumevano isključeno, na svakom uređaju), Inkoi čita recept koji sajt objavljuje u formatu schema.org, prikazuje pregled i ono što nedostaje, pa ga dodaje u knjigu sa fotografijom i vezom ka izvoru. Stranica bez strukturisanog recepta se odbija: ništa se ne nagađa. Knjiga na istoj traci pravi **knjigu recepata u PDF-u**: svi recepti, prikazani pogled ili izbor, u formatu A4 ili A5 (jedan po strani) ili A4 položeno (dva po strani), sa fotografijom na koricama i sadržajem razvrstanim po kategorijama; svaki list zadržava fotografiju, podatke, sastojke i korake jedne pored drugih.',
            '**Okviri**: `/info`, `/savet`, `/upozorenje`, `/opasnost`, `/uspeh` ili `/okvir`. Klik na ikonu otvara šablone (Info, Savet, Beleška, Upozorenje, Opasnost, Uspeh, Pitanje), stil (pozadina i okvir, samo okvir, leva ivica sa pozadinom ili bez nje), ikonu (ili bez nje) i boju.',
            '**Ručka bloka**: `+` umeće blok ispod (Alt + klik: iznad); prevlačenje ⋮⋮ pomera blok ({key:copyBlock} ga kopira); klik otvara njegove radnje (umetni iznad ili ispod, korisno oko bloka bez teksta kao što je tiket ili konektor; pretvori, boja, dupliraj, pomeri gore, obriši).',
            '**Pravopis** (na uređaju, bez veštačke inteligencije): greške su podvučene; desni klik, taster Meni ili {key:spelling} za predloge, Zanemari ili Dodaj u rečnik. Jezici i lični rečnik: Podešavanja › Opšte.',
            '**Pregledaj i ispravi** (uključena veštačka inteligencija; meni stranice ili izbora): svaki predlog je precrtan na stranici sa ispravkom; Prihvati, Odbij ili Prihvati sve (jedno Poništi ih uklanja). Šalje se samo pregledani tekst, na klik.',
            '**Definiši** (uključena veštačka inteligencija; meni podvučene reči, VI meni izbora ili {key:define} na reči ili izboru): oblačić daje značenje izraza u njegovoj rečenici, vrstu reči, registar i sinonime; klik na sinonim zamenjuje izraz, **Umetni kao fusnotu** dodaje definiciju u fusnotu. Šalju se samo izraz i njegova rečenica; isto pitanje se ne postavlja dvaput tokom sesije.',
            '**Pisanje uz veštačku inteligenciju** (uključena): izaberite tekst ili, iz ručke bloka, „Pitaj veštačku inteligenciju”: poboljšaj, preformuliši, sažmi, nastavi, prevedi, izdvoj zadatke (dodaju se u bazu jednim klikom) ili slobodno uputstvo. Odgovor stiže postepeno (Zaustavi); Zameni ili Umetni posle ga postavlja kao prave blokove.',
            '**Komanda „/ AI”** (uključen AI): otkucajte „/” pa „ai” u praznom redu; napišite uputstvo (ili krenite od predloga: plan, ideje, tabela, imejl), i odgovor zamenjuje red. Ništa sa stranice ne odlazi, osim ako označite „Sa sadržajem stranice” ili izaberete **Sažmi stranicu** ili **Nastavi stranicu**. Poslednjih pet korišćenih „/” komandi prikazuje se na vrhu menija, pod „Nedavno”.',
            '**Prevedi stranicu** i **Formatiraj** (meni stranice): struktura se čuva; bogati blokovi (boja, pominjanje, formula, kod, tiket) ostaju kakvi jesu. Jedno Poništi vraća prethodnu stranicu.',
            '**Asistent** (meni Paneli ili paleta, uključena veštačka inteligencija): postavljajte pitanja; označite „Priloži stranicu” da bi pročitala otvorenu stranicu (zaključan dnevnik se nikad ne šalje). Svaki odgovor se jednim klikom umeće u stranicu kao blokovi. **Moje radnje** (Podešavanja › Veštačka inteligencija): vaša sačuvana uputstva, ponuđena u Asistentu i u meniju za izbor.',
            '**Alati konektora** (prekidač u Asistentu, podrazumevano isključen): asistent tada može da koristi uključene konektore (GitHub, Jira, Confluence…). **Čitanja** (tiketi, pull request-ovi, dnevnici izvršavanja i bezbednosna upozorenja sa GitHub-a, stranice…) idu sama, a njihov rezultat ide AI provajderu; svaki **upis** (komentar, kreiranje, premeštanje…) prikazuje karticu sa parametrima i izvršava se tek posle **Dozvoli** (Escape ili „Odbij” ga odbijaju). Svaki poziv se beleži u **dnevnik akcija** (Podešavanja › VI). Nije dostupno sa GitHub Copilot CLI.',
            '**MCP serveri** (Podešavanja › Konektori › MCP): povežite bilo koji MCP server — **lokalni program** (stdio: komanda i argumenti, jedan po redu, nikad ih ne tumači shell; promenljive okruženja u privesku za ključeve) ili **udaljeni server** (HTTP: adresa i opcioni token, u privesku). „Testiraj” prikazuje njegove alate. Kad je „Alati konektora” uključeno, Asistent može da ih koristi: svaki poziv MCP alata **uvek** traži vašu saglasnost i beleži se u dnevnik akcija. Dodajte samo servere kojima verujete: stdio program se izvršava na vašem uređaju.',
            '**Inkoi MCP server** (Podešavanja › AI, podrazumevano isključen): obrnuto — Claude Code, GitHub Copilot, VS Code… pregledaju vaše beleške, **samo za čitanje**: pretraga, čitanje stranice, spisak stranica, prostora i zadataka. Izaberite izložene prostore, pa kopirajte konfiguraciju za svog asistenta. Zaključani dnevnik se nikad ne izlaže; kad je isključen, server odbija da se pokrene.',
            '**Veze između stranica**: `/Stranica` pravi podstranicu, `[[` pominje stranicu; na dnu stranice „Pomenuto u…“ navodi povratne veze.',
            '**Citat bloka** i **sinhronizovani blok** (komanda „/”): izaberite stranicu, pa jedan od njenih blokova (pasus, naslov, stavku liste, okvir, sliku…). Citat prikazuje blok sa izvorom; sinhronizovani blok ga prikazuje celog, uvek ažurnog: menja se na svojoj stranici (klik na izvor je otvara na tom mestu). Dugme bloka prelazi s jednog prikaza na drugi. Citirana stranica navodi vašu u povratnim vezama; pri izvozu se citirani blok prepisuje. Unos zaključanog dnevnika ne može da se citira.',
            '**Veb veze**: zadrži pokazivač na vezi za karticu pregleda, {key:openLink} da je otvoriš. Adresa nalepljena sama u redu postaje bogata kartica.',
            '**Proračuni**: `12 * 3 =` pa razmak upisuje rezultat; blok **Proračun** se ažurira uživo, sa spiskom funkcija.',
            '**Mediji**: slike uvezene, nalepljene ({key:paste}) ili prevučene, priloženi fajlovi sa plejerom za PDF, zvuk i video, ugradnje (YouTube, Figma, Google Maps…). Meni priloženog fajla (pri prelasku mišem, umesto njegove veličine) ili kartica Format bira njegov **raspored**: red, kartica sa sličicom ili plejer na stranici. Klik na red ili karticu otvara **pregled** (PDF, zvuk, video, slika, tekst, CSV, kod); Escape ga zatvara. Tastaturom: Tab sa izabranog fajla, pa Enter. Ostali tipovi se otvaraju u svojoj aplikaciji.',
            '**Okvir za fajlove** („/Fajlovi“): neobavezan naslov i uvek vidljiva zona u koju se prevlači više fajlova, ili „Izaberi fajlove“ (višestruki izbor). Svaki fajl se otvara, čuva pod drugim imenom, pomera gore ili dole ili uklanja.',
            '**Blokovi koda**: izaberite jezik, dodajte naslov (ime datoteke) gore levo i opis ispod bloka; naslov i opis ostaju u izvozu.',
            '**Glasovne beleške** (`/Glasovna beleška`, ili mikrofon brze beleške): snimanje, pauza, završetak, sa trajanjem i nivoom mikrofona; izbor mikrofona. Zvuk se upisuje usput: posle zatvaranja ili pada, nudi se pri sledećem pokretanju. Reprodukcija 1×, 1,5× ili 2×, nastavak tamo gde ste stali. **Diktafon**: Podešavanja › Uvoz › Uvoz snimaka, jedna beleška po datoteci. Nijedan zvuk ne napušta uređaj.',
            '**Transkribuj** (dugme plejera glasovne beleške): na uređaju, pomoću Whispera; model (Brz, Uravnotežen ili Precizan) preuzima se jednom, zatim se ništa ne šalje. Jezik se prepoznaje ili bira (francuski, engleski, srpski). Ili, kao drugi izbor, preko AI dobavljača iz podešavanja ako transkribuje (OpenAI, lokalni model, kompatibilna pristupna tačka): njegov naziv se prikazuje pre slanja, a šalje se samo zvuk ove beleške, klikom na „Pošalji” (najviše 25 MB). Rečenice sa vremenskim oznakama dodaju se ispod zvuka: klik na rečenicu pušta zvuk od tog mesta, a tekuća rečenica je istaknuta. **Ispravi** omogućava izmenu teksta, rečenicu po rečenicu: vremenska oznaka ponovo pušta taj deo, Enter prelazi na sledeću rečenicu, Shift + Enter na prethodnu, Escape odbacuje ispravku u toku i završava. Rečenica ostavljena prazna uklanja se na kraju, osim ako je poslednja.',
            '**Automatska transkripcija** (Podešavanja › Opšte › Glasovne beleške, podrazumevano isključena): na kraju snimanja i pri uvozu snimaka sa diktafona transkripcija kreće sama, **samo na uređaju**, nikad preko AI dobavljača. Tamo se biraju model i jezik; model koji nedostaje preuzima se samo uz vašu saglasnost. Jedna beleška u isto vreme: napredak se vidi u njenom bloku, sa dugmetom **Otkaži**, a vi nastavljate da pišete ili menjate stranicu. Ako je zatvaranje prekine, nastavlja se pri sledećem pokretanju; ako ne uspe, beleška ostaje netaknuta, a njen blok kaže zašto.',
            '**Uredi** (dugme transkripta, uključen AI): samo tekst, nikad zvuk, šalje se usluzi prikazanoj pre slanja; vraća se sa naslovom, sažetkom, odeljcima, radnjama kao poljima za potvrdu i datumima kao pominjanjima, umetnuto ispod transkripta ili umesto njega. Jedan Opoziv vraća stranicu kakva je bila.',
            '**Blokovi komandi** (`/Komanda`, ili „Komanda“ na bloku koda): komanda kao `npm run build`, pokreće se samo kada pritisnete **Pokreni**, nikad sama. Uključite ih u Podešavanja › Opšte. Izaberite radnu fasciklu (čuva se na ovom uređaju); prvi put se prikazuju tačna komanda i njena fascikla radi potvrde. Izlaz se prikazuje u boji ispod bloka, sa izlaznim kodom i dugmetom **Zaustavi**; ne čuva se u stranici.',
            '**Dugme** (komanda „/” › „Dugme”): dugme na stranici koje umeće šablon (vaš ili iz kataloga) ispod sebe ili u podstranicu, ili pokreće radnju uključenog konektora (komentar na tiket, novi tiket…). Pre slanja, prozor prikazuje sve što se šalje; ništa ne odlazi bez **Pošalji**. Na tastaturi, izaberite dugme strelicama i pritisnite Enter. Obavezno polje ostavljeno prazno u podešavanju traži se pri svakom kliku. Pokrenute radnje beleže se u Podešavanja › AI, zajedno sa radnjama asistenta.',
            '**Napredni blokovi**: sadržaj, LaTeX jednačine, Mermaid dijagrami, **blok dijagrama** (oblici ili mentalna mapa, menja se u prozoru; „Pretvori u dijagram” pretvara Mermaid dijagram toka), crtež olovkom, prikaz baze, portfolio.',
          ],
        },
        {
          type: 'tip',
          text: 'Nalepi Markdown (`# Naslov`, liste, tabele): biće oblikovan. U bloku ili formuli, {key:submit} potvrđuje.',
        },
      ],
    },
    databases: {
      title: 'Baze podataka',
      summary:
        'Tipizovani redovi, prikazani kao tabela, tabla, kalendar, vremenska linija, galerija, lista ili blog.',
      keywords:
        'baza svojstvo kolona prikaz tabela tabla kanban kalendar vremenska linija galerija lista blog obrazac grupa ili relativan fajl slika kartica grupa gantogram prekretnica filter sortiranje formula csv red kartica',
      blocks: [
        {
          type: 'p',
          text: 'Svaka kolona ima **tip**: tekst, broj, izbor, oznake, datum, polje za potvrdu, veza, e-pošta, telefon, **fajlovi i mediji**, **formula**, **relacija** ili **zbir**. Baza se može prikazati na više načina, svaki sa svojim filterima i sortiranjem. **Filteri** se kombinuju sa „i“ ili „ili“, mogu se složiti u **grupe**, a datum može biti relativan („danas“, „pre nedelju dana“) ili period („ove nedelje“, „protekli mesec“). Prikaz **Obrazac** pokazuje svojstva za popunjavanje: „Pošalji“ dodaje red. Kanban, galerija i lista se **grupišu** po bilo kom svojstvu: izbor, oznake (kartica u svakoj svojoj grupi), polje za potvrdu, tekst, veza, broj; „Sakrij prazne grupe“ u **Poljima**. **Kartice prikaza** se prevlače radi promene redosleda; desni klik (ili „…“) za preimenovanje, dupliranje, pomeranje ili brisanje prikaza.',
        },
        {
          type: 'table',
          head: ['Prikaz', 'Za'],
          rows: [
            ['Tabela', 'unos i poređenje; zbirovi na dnu kolona'],
            ['Tabla', 'praćenje statusa: prevuci kartice iz jedne kolone u drugu'],
            ['Kalendar', 'pregled datuma; i događaji iz Google kalendara'],
            [
              'Vremenska linija',
              'planiranje: trake za prevlačenje i razvlačenje, prekretnice, napredak, faze',
            ],
            ['Galerija', 'ilustrovane kartice u mreži, grupisane i sklopive'],
            ['Lista', 'jedan red po stranici, izabrana svojstva desno'],
            ['Blog', 'objave: slika, naslov, datum, sažetak i prvi redovi'],
          ],
        },
        {
          type: 'list',
          items: [
            'Red se otvara u svojoj **kartici**: njen sadržaj se piše kao dokument, sa celom komandom „/” (polja za potvrdu, Jira zadatak…), a kartica može da se otvori preko cele strane (Escape vraća na tabelu). Kartica na kanbanu prikazuje napredak polja i povezane zadatke; {key:submit} prelazi na novi red.',
            '**Slika iz sadržaja** kartice postaje njena **naslovna slika** dugmetom „Postavi kao naslovnu sliku” (kad se pređe mišem preko slike, ili Tab kad je slika izabrana): napušta sadržaj, a naslovna slika koja je već postojala zauzima njeno mesto. Dugme „Premesti u sadržaj” na naslovnoj slici radi obrnuto i stavlja sliku na početak sadržaja. Natpis i širina prate sliku; „Poništi” u poruci vraća sve kako je bilo ({key:undo} to ne dira). Premešta se samo referenca: nijedan fajl se ne kopira niti briše.',
            'Galerija, lista, blog i tabla prikazuju **sliku** na svakoj kartici (meni Polja): naslovnu sliku reda, prvu sliku svojstva Fajlovi ili sadržaja. Galerija, lista i blog se **grupišu** po izboru, u sklopive grupe.',
            '**Kanban** se može podeliti i na **grupe** (meni Polja › Grupe): sekcija koja se skuplja za svaku opciju drugog izbora, preko svih kolona. „Nova kartica“ u ćeliji dobija njenu kolonu i grupu; kartica prevučena iz jedne ćelije u drugu menja oboje.',
            '**Relacija** povezuje svaki red sa redovima druge baze (ili iste): kartice na koje se klikće, izbor sa pretragom. **Zbir** broji povezane redove ili daje zbir, prosek, minimum ili maksimum nekog njihovog svojstva.',
            'Na **vremenskoj liniji**, relacija baze ka samoj sebi postaje „**Zavisi od**”: strelice spajaju zadatke, crvene isprekidane ako sledeći počinje prerano, a produžavanje ili pomeranje zadatka odlaže one koji od njega zavise.',
            '**Uvoz i izvoz CSV-a** iz trake s alatkama.',
            'Postojeća baza može se prikazati i **u dokumentu** (`/Prikaz baze`).',
          ],
        },
      ],
    },
    spreadsheet: {
      title: 'Tabela',
      summary: 'Ćelije, formule na francuskom ili engleskom, formati i grafikoni.',
      keywords:
        'tabela ćelija formula zbir prosek ako funkcija grafikon format excel kopiraj nalepi list radna sveska red kolona umetni obriši',
      blocks: [
        {
          type: 'p',
          text: 'Formula počinje sa `=`: `=SUM(B2:B7)`, `=IF(A1>0; "da"; "ne")`. Funkcije se pišu na engleskom ili francuskom (`SUM` ili `SOMME`), sa `;` ili `,` između argumenata.',
        },
        {
          type: 'list',
          items: [
            'Strelice i Tab za kretanje, Enter ili {key:rename} za izmenu ćelije, direktno kucanje zamenjuje njen sadržaj.',
            '{key:undo} poništava, {key:redo} vraća; {key:bold} i {key:italic} oblikuju.',
            'Formati valute i procenta; kopiranje i lepljenje sa Excelom.',
            '**Grafikoni**: stubci, linije, površine ili prsten, iz opsega.',
            "**Listovi**: dugme + ispod mreže dodaje list; dvoklik ili {key:rename} na njegovoj kartici ga preimenuje, desni klik ga pomera ili briše, {key:sheetPrev} i {key:sheetNext} prelaze s jednog na drugi. Formula može da čita drugi list: `=Prodaja!B3`, `=SUM('Prodaja 2026'!B2:B13)`.",
            '**Popunjavanje**: prevlačenje malog kvadrata u uglu izbora nastavlja niz (1, 2, 3…; Nedelja 1, Nedelja 2…; datum dan po dan) ili kopira ostalo; {key:fillDown} i {key:fillRight} kopiraju prvi red ili kolonu izbora. Reference kopirane ili nalepljene formule prate, osim onih označenih sa `$` (`$B$1` ostaje fiksna).',
            '**Grafikon u dokumentu**: komanda „/” › „Grafikon iz tabele” u dokumentu prikazuje grafikon iz tabele, uvek ažuran sa njenim podacima; naslov otvara tabelu, lista bira drugi grafikon. Izvoz i štampa dokumenta daju njegove podatke kao tabelu.',
            '**Grafikon baze u dokumentu**: komanda „/” › „Grafikon iz baze” broji redove baze, ili daje njihov zbir, prosek, minimum ili maksimum, grupisane po svojstvu. Izaberite bazu: pojavljuje se prvi grafikon; dugme za podešavanje menja prikaz (njegove filtere), računanje, grupisanje, oblik i naslov. Prati bazu, a njegov naslov je otvara. Izvoz daje njegove brojeve kao tabelu.',
            '**Excel**: „Izvoz › Excel (.xlsx)” upisuje celu radnu svesku (listove, formule na engleskom kako ih Excel očekuje, formate, boje, širine kolona, uslovno formatiranje); Podešavanja › Uvoz › „Excel, LibreOffice, Numbers” pravi jednu tabelu po .xlsx datoteci. Grafikoni ostaju u Inkoi.',
            '**Boje**: dugmad za boju teksta i pozadine boje izbor; pozadina bez boje teksta dobija najčitljivije mastilo. **Uslovno formatiranje**: istoimeni prozor boji ćelije opsega prema vrednosti (veće od, između, jednako, sadrži, prazno, formula kao `=B2>C2`), kao skala boja ili trake podataka. Prvo pravilo na listi ima prednost; opsezi prate umetnute redove i kolone; boje se zadržavaju pri izvozu i nestaju u visokom kontrastu.',
            '**Datumi**: upisan datum (`27/11/2026`, `2026-11-27`) može da se računa: `=A1+7`, `=TODAY()+30`, `DATE`, `YEAR`, `MONTH`, `DAY`, `WEEKDAY`, `EOMONTH`, `EDATE`. Format „Datum” prikazuje rezultat kao datum. **Celi opsezi**: `=SUM(B:B)`, `=AVERAGE(2:2)`.',
            '**Redovi i kolone**: meni „Redovi i kolone”, desni klik na zaglavlje ili taster Meni u mreži umeću iznad, ispod, levo ili desno, ili brišu. Formule prate, kao u Excelu: obrisana ćelija postaje `#REF!`, opseg se sužava.',
          ],
        },
      ],
    },
    notebooks: {
      title: 'Rukom pisane sveske',
      summary: 'Piši i crtaj olovkom, na papiru po izboru.',
      keywords:
        'sveska olovka mastilo pritisak gumica papir linije cornell notni milimetarski crtež',
      blocks: [
        {
          type: 'p',
          text: 'Sveska prati **pritisak** olovke. Izaberi njen **papir** među 16 vrsta (linije, Seyès, Cornell, notni, tablatura, milimetarski, izometrijski, storiboard…), u 4 nijanse, uključujući škriljac.',
        },
        {
          type: 'list',
          items: [
            'Dugme **gumice** na olovci briše. Gumica briše ceo **potez** ili samo dodirnutu **oblast** (potez se deli). Režim **samo olovka** zanemaruje prste i dlan; uključuje se sam pri prvoj upotrebi olovke (odbacivanje dlana).',
            '**Marker** (žuti, zeleni, ružičasti ili plavi) ide ispod mastila. **Oblici**: zadržite olovku mirno na kraju poteza i linija, strelica, pravougaonik, krug, elipsa, trougao ili romb postaju precizni.',
            '{key:undo} poništava poslednji potez, {key:redo} ga vraća.',
            'Sveska ima **više stranica**, jednu ispod druge: „Dodaj stranicu” na dnu ili + na traci (posle trenutne stranice, sa istim papirom i iste veličine). Dugme **Sličice** prikazuje stranice: klik vodi na stranicu; prevucite sličicu, ili Alt+↑ / Alt+↓, da je pomerite; desni klik ili taster Meni za umetanje posle, pomeranje gore ili dole ili brisanje. **Papir** se bira za svaku stranicu, osim na stranici koju njen PDF ispunjava: tamo se ne vidi.',
            '**Zumiranje**: {key:notebookZoom}, štipanje sa dva prsta ili dugmad − i +; procenat vraća na širinu stranice.',
            '**Laso** zaokružuje poteze da biste ih menjali: prevucite za pomeranje, ugaona ručka za veličinu, gornja ručka za rotaciju; mastila i debljine sa trake primenjuju se na izbor; Kopiraj, Dupliraj, Ispravi (izabrani potez koji liči na oblik postaje precizan), Obriši, pa Nalepi na bilo koju stranicu ({key:paste}). Tastaturom, posle izbora: strelice, + i −, [ i ], Delete, Escape. Sve se može poništiti.',
            '**Beleške na PDF-u**: dugme **PDF** (ili PDF prevučen na svesku) uvozi PDF, jedna stranica sveske po stranici PDF-a; nova, prazna sveska odmah preuzima njegove stranice. Svaka stranica dobija veličinu svoje PDF stranice: slajd ili položeni planer ispunjava svoju stranicu, a prazna stranica dodata posle nje ima istu veličinu. Pišite, označavajte, postavljajte slike i tekst preko. **Izvoz › PDF** daje PDF sa beleškama: originalne stranice ostaju oštre, a tekst se može izabrati, mastilo je preko. PDF zaštićen lozinkom se ne čita.',
            '**Veze iz PDF-a**: alat **Veze** na traci (prikazan čim sveska sadrži PDF) čini jezičke, kalendar i sadržaj PDF-a klikabilnim: dodir vodi na stranicu sveske koja nosi ciljanu stranicu, čak i ako su stranice premeštene. U ovom režimu se ništa ne piše, a prst pomera stranicu; sa ostalim alatima pisanje preko veze ne otvara ništa. Dugme **Nazad** na traci ({key:notebookBack}) vraća na stranicu sa koje ste došli. Veza ka vebu ili e-pošti otvara se tek posle potvrde koja prikazuje ceo sajt (ili primaoca). Tastaturom: Tab vodi do veza na stranici, strelice prelaze sa jedne na drugu, Enter prati vezu.',
            '**Slike i tekst**: dugme **Slika** postavlja fotografiju (i lepljenjem ili prevlačenjem); alatka **Tekst** kuca tamo gde kliknete, fontom beležnice (bira se na traci). Oboje ostaju ispod mastila, biraju se lasom zajedno sa potezima (dodir lasom bira objekat ispod) i ulaze u PDF i SVG izvoz. Tastaturom: Tab do objekta, zatim strelice, + i −, [ i ], Delete; Enter za kucanje u okviru za tekst, Escape za završetak.',
            'Za skicu usred teksta koristi blok **Crtež** u dokumentu: isti alati kao u svescama (olovka, marker, gumica za ceo potez ili za oblast, oblici, laso za pomeranje, promenu boje, dupliranje, ispravljanje ili brisanje, papir prazan, na linije, na kvadratiće ili na tačkice). **Spusti olovku** na prazan pasus ili ispod poslednjeg bloka: tu se pravi crtež i potez počinje. Crtež izlazi u svim izvozima, i u Word-u.',
          ],
        },
      ],
    },
    diagrams: {
      title: 'Dijagrami',
      summary:
        'Mentalne mape tastaturom, organigrami i dijagrami toka u stilu Visia ili draw.io, sa uvozom.',
      keywords:
        'dijagram asistent ai napravi dopuni plan zadaci bela tabla mastilo olovka laso okvir mentalna mapa grana skupi oblik konektor strelica organigram tok bpmn uml mreža maketa visio drawio uvoz poravnaj mreža',
      blocks: [
        {
          type: 'p',
          text: 'Prevuci oblik iz **biblioteke** (148 oblika u 10 kategorija, sa pretragom i nedavnim oblicima), pa ga poveži iz njegovih tačaka spajanja. Konektor se crta prav, pod pravim uglom ili zakrivljen.',
        },
        {
          type: 'list',
          items: [
            '**Tastaturom**: Tab ide od oblika do oblika, strelice ga pomeraju (Shift: 1 px), Enter menja njegov tekst, `C` ga povezuje, Del ga briše.',
            '{key:duplicate} duplira izbor; {key:undo} i {key:redo} poništavaju i vraćaju.',
            'Poravnanje, raspoređivanje, lepljenje za mrežu i pregled su u traci s alatkama.',
            '**Uvezi** dijagram iz draw.io (`.drawio`, `.xml`, `.drawio.svg`) ili Visia (`.vsdx`): dugme za uvoz ili prevuci fajl na platno.',
          ],
        },
        {
          type: 'p',
          text: '**Mentalna mapa**: na praznom dijagramu izaberite „Započni mentalnu mapu”. Sve se radi tastaturom, a mapa se sama raspoređuje, grane desno i levo od centralne teme.',
        },
        {
          type: 'list',
          items: [
            '{key:mindChild} dodaje dete, {key:mindSibling} brata; tokom pisanja Enter potvrđuje, a Tab nastavlja sa detetom.',
            '{key:mindOutdent} podiže čvor za jedan nivo, {key:mindFold} skuplja ili širi njegovu granu (prikazuje se broj skrivenih ideja).',
            '{key:mindReorder} menja redosled braće; {key:mindLevel} prebacuje granu na drugu stranu, a dalje spušta ili podiže čvor za nivo.',
            'Strelice se kreću po mapi; {key:mindEdit} ili samo jedno slovo počinje pisanje; Del uklanja granu.',
            'Svaka grana prvog nivoa dobija svoju boju, koju dele njene ideje; traka je menja za celu granu.',
          ],
        },
        {
          type: 'p',
          text: '**Asistent** (dugme u traci dijagrama): **Napravi** mapu uma ili dijagram toka od teksta, **Dopuni** dijagram (grane, koraci ili odluke koji nedostaju, bez brisanja ili preimenovanja), **Pretvori** ga u plan dokumenta ili listu zadataka.',
        },
        {
          type: 'list',
          items: [
            'Svaki predlog se prvo crta u prozoru: Umetni, Primeni ili Ponovo; jedno „Opozovi” ga uklanja.',
            'Pravljenje i dopuna traže AI (isključen podrazumevano): šalje se samo izabrani tekst, ili tekstovi oblika, prikazanom dobavljaču.',
            'Pretvaranje se obavlja na uređaju, bez AI: pravi se stranica dokumenta ispod dijagrama (ili se sadržaj umeće ispod bloka dijagrama).',
            'U dokumentu izaberite tekst, zatim AI › „Napravi dijagram…”: predloženi blok se postavlja posle izbora.',
          ],
        },
        {
          type: 'p',
          text: '**Režim table u dijagramu**: dijagram koji je već prebačen u belu tablu otvara se i menja kao i ranije, sa alatima beležnica na platnu: olovka, marker, gumica (po potezu ili po oblasti), oblici prepoznati posle zadržavanja, laso. Ovaj režim se više ne pravi: za novu tablu napravite stranicu [Tabla](#whiteboard). Meni stranice nudi „Pretvori u tablu”: kopija se pravi odmah posle dijagrama, koji se ne menja, a izveštaj kaže šta je pretvoreno.',
        },
        {
          type: 'list',
          items: [
            'Jedno slovo po alatu: {key:boardSelect} izbor, {key:boardPen} olovka, {key:boardHighlighter} marker, {key:boardEraser} gumica, {key:boardLasso} laso.',
            'Traka dodaje **belešku**, **okvir** ili **tekst**; cela biblioteka oblika ostaje dostupna.',
            'Pomeranje **okvira** nosi oblike i poteze koje u potpunosti sadrži.',
            '**Laso** uzima mastilo i oblike: prevucite izbor, promenite boju mastila, Del ga briše, strelice ga pomeraju.',
          ],
        },
      ],
    },
    whiteboard: {
      title: 'Table',
      summary:
        'Platno bez ivica za crtanje olovkom, mišem ili prstom: pomeranje, zum, mastilo, gumica i laso.',
      keywords:
        'izvoz izvezi png svg pdf štampa štampanje tabla bela tabla whiteboard šablon retrospektiva swot mapa empatije nedelja beskonačno platno crtanje olovka mastilo marker gumica laso zum pomeranje ruka mini-mapa okvir beleška oblik tekst slika nalepi nijansa poravnaj ispred iza spojnica strelica poveži veza oznaka biblioteka oblika pozadina tačke mreža linije prikaži sve dlan blok pregled dokument',
      blocks: [
        {
          type: 'p',
          text: 'Napravite stranicu **Tabla** iz menija „Novo” ili iz palete komandi ({key:palette}). Platno zauzima celu stranicu i nema ivicu: crtajte gde god želite. Alatke su na dnu platna, zum dole desno.',
        },
        {
          type: 'list',
          items: [
            '**Pomeranje**: točkić (Shift za vodoravno), dva prsta na tačpedu ili ekranu, {key:whiteboardPan} držan dok prevlačite, ili alatka Ruka ({key:whiteboardHand}). Strelice takođe pomeraju prikaz (Shift: veliki korak).',
            '**Zum**, od 2% do 800%: {key:mod} + točkić ili štipanje, pod pokazivačem; {key:whiteboardZoom} na tastaturi. {key:whiteboardZoomReset} vraća na 100%, {key:whiteboardFit} prikazuje celu tablu, {key:whiteboardFitSelection} izbor. **Mini-mapa** se otvara pored zuma.',
            '**Crtanje**: {key:boardPen} olovka, {key:boardHighlighter} marker, {key:boardEraser} gumica (po potezu ili po oblasti), {key:boardLasso} laso, {key:boardSelect} izbor pravougaonikom. Kliknite ponovo na olovku ili marker za boju i debljinu. Zadržan na mestu, potez postaje čista linija, strelica, pravougaonik, krug, trougao ili romb; „Ispravi“, na traci izbora, čini isto sa već nacrtanim potezima.',
            '**Olovkom**: pri prvom potezu olovke uključuje se „Samo olovka”; dlan se zanemaruje, a prst pomera prikaz.',
            '**Objekti**: {key:whiteboardNote} samolepljiva beleška, {key:whiteboardShape} oblik (kliknite ponovo na alatku da izaberete koji), {key:whiteboardFrame} okvir, {key:whiteboardText} tekst. Klik postavlja objekat, prevlačenje mu daje veličinu; kursor je odmah u njegovom tekstu. Kartica **Umetni** nudi isto, **slike**, i celu **biblioteku oblika** dijagrama (dijagram toka, UML, mreža, piktogrami…): klik postavlja oblik na sredinu prikaza, prevlačenje tamo gde ga spustite. Mastilo se uvek crta iznad objekata.',
            '**Ukrasi**: istoimeno dugme na paleti, kartica **Umetni** ili meni stranice otvaraju nalepnice, washi trake, pečate i „Moje slike” iz svezaka. Motiv se postavlja na sredinu prikaza, već izabran: pomerate ga, menjate mu veličinu (razmere ostaju), okrećete ga i slažete kao ostale objekte; njegova traka menja **nijansu**, uzetu iz teme.',
            '**Šabloni**: retrospektiva, SWOT analiza, mapa empatije i nedelja. Iz galerije šablona svaki pravi stranicu Tabla; sa kartice **Umetni** postavlja se na sredinu prikaza, ili odmah pored ako je mesto zauzeto, već izabran da biste ga pomerili; {key:undo} ga uklanja celog. To su obični okviri, samolepljive beleške i tekstovi, na jeziku interfejsa u trenutku postavljanja. **Sačuvaj kao šablon**, u meniju stranice, čuva vašu tablu (objekte, slike, mastilo i linije) u „Moji šabloni”, na ovom uređaju.',
            '**Spojnice**: alatkom {key:whiteboardConnector} prevucite od jednog objekta do drugog, ili dodirnite jedan pa drugi. Spojnica prati svoje objekte kada se pomeraju. Kada je izabrana, ima ručku na svakom kraju koju prevlačite do drugog objekta (spuštena na jednu od četiri tačke kačenja, bira tu stranu); njena traka podešava putanju (prava, pod pravim uglom, zakrivljena), strelicu, isprekidanu liniju i nijansu, a Enter otvara njenu oznaku. Na tastaturi: izaberite objekat, {key:whiteboardConnector}, Tab do drugog, Enter. Ako se jedan od njenih objekata obriše, ovde ili na drugom uređaju, spojnica ostaje, isprekidana do mesta gde je objekat bio.',
            '**Nalepljivanje** ({key:paste}): slika postaje slika, tekst samolepljiva beleška (dug tekst, slobodan tekst), objekti kopirani sa table ostaju objekti. Datoteka slike može i da se spusti na tablu.',
            '**Izbor**: alatka {key:boardSelect} uzima ono što dodirnete, ili uokviruje više stvari kada krenete iz praznog; laso zaokružuje poteze i objekte. Prevucite ga da ga pomerite, njegove ručke da mu promenite veličinu ili ga okrenete; Del ga briše, {key:duplicate} ga duplira. Strelice pomeraju izabrani objekat ({key:whiteboardMove}), {key:whiteboardEdit} otvara njegov tekst. {key:undo} i {key:redo} poništavaju i vraćaju.',
            '**Oblikovan tekst**: dok pišete u samolepljivoj belešci, obliku ili tekstu, {key:bold}, {key:italic} i {key:strike} za podebljano, kurziv i precrtano, {key:bulletList}, {key:orderedList} i {key:taskList} za liste (ili „-“, „1.“ i „[]“ pa razmak). Traka ima iste komande, i **vezu** ka stranici ili adresi; navedena stranica prikazuje tablu među povratnim vezama. Polje se štiklira dodirom na izabranom objektu, ili sa {key:boardCheck} u tekstu. {key:openLink} otvara vezu, kao i dugme u traci.',
            '**Traka izbora**: nijansa, kontura ili ispuna, font, veličina teksta, podebljano, poravnanje, ispred ili iza ostalih objekata, brisanje. {key:whiteboardBar} vodi tastaturu do nje.',
            '**Izvoz** (meni stranice, „Izvezi…”): kao **PNG**, **SVG** ili **PDF**, cela tabla, jedan okvir ili trenutni izbor. PDF ima jednu stranicu po okviru, u njegovoj veličini, redom iz pregleda; ono što je van okvira dobija još jednu stranicu. Boje su boje za štampu, na beloj pozadini, bez obzira na temu; tabla prevelika za jednu sliku se umanjuje, i prozor to kaže. **Štampa** stavlja svaki okvir na svoj list.',
            '**U dokumentu**: blok **Tabla** („/” ili kartica **Umetni**) prikazuje okvir table onakav kakav je danas, bez kopiranja. Izaberite tablu ili napravite novu (smešta se ispod dokumenta), zatim okvir. Klik na pregled, ili Enter kada je blok izabran, otvara tablu na tom okviru; uz {key:mod} ili srednji taster, u novoj kartici. Pregled prati tablu i ulazi u izvoz dokumenta. Ako tabla ili okvir nestane, blok to kaže i ostaje.',
            '**Pozadina** (bez pozadine, tačke, mreža, linije): kartica **Stil**. **Pregled** okvira i broj objekata: kartica **Info**; klik na okvir vodi prikaz do njega. {key:whiteboardNext} prelazi sa objekta na objekat, prvo okviri.',
          ],
        },
        {
          type: 'p',
          text: 'Poslednji prikaz (položaj i zum) čuva se samo na ovom uređaju: pomeranje ne menja tablu. Bele table već napravljene u [dijagramu](#diagrams) i dalje se menjaju kao ranije.',
        },
      ],
    },
    portfolio: {
      title: 'Portfoliji',
      summary: 'Okupi slike, video snimke, veze, fajlove i beleške kao mozaik, mrežu ili listu.',
      keywords: 'portfolio slika video youtube veza fajl beleška mozaik mreža oznaka preglednik',
      blocks: [
        {
          type: 'list',
          items: [
            'Dodaj stavku **prevlačenjem**, **lepljenjem** ({key:paste}) ili dugmetom **Dodaj**: slika, video (YouTube, Vimeo… ili fajl), veza sa pregledom, fajl ili beleška.',
            'Razvrstaj pomoću **oznaka**, filtriraj, pretraži; promeni raspored (mozaik, mreža, lista).',
            '**Preglednik** se otvara na stavci i prelistava strelicama.',
            'Blok `/Portfolio` prikazuje portfolio usred dokumenta.',
          ],
        },
      ],
    },
    dashboards: {
      title: 'Kontrolne table',
      summary:
        'Vidžeti na mreži: pokazatelji, grafikoni, liste i vremenske linije iz vaših baza, beleške.',
      keywords:
        'grafikon zbir prosek lista vremenska linija kontrolna tabla vidžet mreža pokazatelj broj redova baza prikaz beleška pomeri veličina',
      blocks: [
        {
          type: 'list',
          items: [
            'Stranica **Kontrolna tabla** raspoređuje **vidžete** na mreži od 12 kolona. **Broj redova** broji redove baze ili jednog njenog **prikaza** (primenjuju se njegovi filteri); **Beleška** prikazuje tekst.',
            '**Pokazatelj**: broj redova, ili zbir, prosek, minimum ili maksimum brojčanog svojstva. **Grafikon**: stubići, linije, površine ili prsten, grupisani po svojstvu (status, oznake, polje za potvrdu, tekst) ili po periodu za datum (dan, nedelja, mesec, godina). **Lista**: prvi redovi, sortirani, sa izabranim kolonama. **Vremenska linija**: redovi sa datumom duž vremenske linije, sa oznakom za danas.',
            'Brojeve računa jezgro, a redovi svake baze čitaju se samo jednom za sve vidžete; **Osveži** ih ponovo računa posle izmena u vašim bazama.',
            '**Miš, prst ili olovka**: ručica naslova pomera vidžet, donji desni ugao menja veličinu; ostali vidžeti se pomere, pa se sve vrati nagore.',
            '**Tastatura**: Tab bira vidžet; strelice ga pomeraju, Shift + strelice menjaju veličinu, Enter ga menja, Delete ga uklanja. Položaj se najavljuje čitačima ekrana.',
            '**GitHub**: vaši repozitorijumi, lista pull requestova (vaši, zahtevi za pregled, dodeljeni), otvoreni issues repozitorijuma sa napretkom **prekretnice**, statistika osobe (komiti po nedeljama, spojeni i pregledani PR) ili **projekat** kao lista ili Kanban. Potreban je povezan GitHub nalog (Podešavanja › Konektori). Podaci idu kroz GitHub keš: van mreže, vidžet prikazuje poslednji rezultat i njegov datum. **Osveži** ponovo čita GitHub; svaka stavka se otvara na GitHubu, a **Otvori u GitHubu** vodi do celog taba.',
            '**Jira**: vaši otvoreni tiketi, sačuvani filter, JQL upit ili tabla projekta (sa kolonama i sprintom), kao lista ili grafikon po statusu, prioritetu, dodeljenoj osobi ili tipu. Poslednji rezultat se čuva u vidžetu: prikazuje se van mreže, sa svojom starošću, a Jira se ponovo čita posle deset minuta ili na **Osveži**. Potreban je podešen Jira sajt (Podešavanja › Konektori).',
            '**Predloži uz AI** (kada je AI uključen): izaberite bazu, i njen prikaz ako treba, recite šta želite da pratite, a AI predlaže vidžete. Šalju se samo ime baze, ime prikaza i njegova svojstva; primeri redova samo ako ih zatražite (5 ili 20), nikada cela baza. Poslati tekst može da se pročita pre slanja. Predloženi vidžeti se prikazuju izračunati na vašoj bazi, svaki sa razlogom: ništa se ne dodaje dok ne označite one koje zadržavate.',
            'Obrisana baza, nestali prikaz ili filter koji ne može da se izračuna (formula, relacija) prikazuje se u vidžetu, bez blokiranja ostalih.',
            'U visokom kontrastu grafikoni dobijaju obrise i deblje linije; njihove vrednosti čitači ekrana čitaju i kao tabelu.',
          ],
        },
      ],
    },
    projects: {
      title: 'Projekti',
      summary: 'Okupite ideje, dokumente, dijagrame, plan, prekretnice i zadatke projekta.',
      keywords: 'projekat prekretnica rok stanje plan priključi stranice zadaci napredak kasni',
      blocks: [
        {
          type: 'list',
          items: [
            'Stranica **Projekat** prikazuje **stanje** (ideja, u toku, pauziran, završen), **početak** i **rok** (sa preostalim danima) i **opis**.',
            '**Prekretnice** čine vremensku liniju: označite ih kad su dostignute, dodelite im datum; prekretnica kojoj je prošao rok označena je sa **Kasni**. Alt + ↑ / ↓ menja redosled. Traka napretka broji dostignute prekretnice.',
            '**Stranice projekta**: **Priključi stranicu** traži bilo koju stranicu i raspoređuje je po ulozi (ideje, dokumenti, dijagrami, plan, zadaci); uloga se menja na njenoj kartici. Stranice napravljene sa **Nova stranica** smeštaju se ispod projekta i same se pojavljuju. Priključena stranica vidi projekat u povratnim vezama.',
            'Šablon **Softverski projekat** pravi kompletnu stranicu Projekat: mentalnu mapu ideja, plan razvoja sa strelicama zavisnosti, kanban tablu zadataka i beleške o izdanju, već razvrstane po ulozi, sa tri prekretnice.',
            '**Zadaci sa datumom**: rokovi svih stranica projekta, označavaju se bez napuštanja stranice. **Pominje se u** navodi stranice koje pominju projekat.',
          ],
        },
      ],
    },
    tasks: {
      title: 'Zadaci i podsetnici',
      summary: 'Rokovi, podsetnici i panel koji ih okuplja.',
      keywords: 'zadatak rok podsetnik obaveštenje panel datum sutra zakasnelo agenda',
      blocks: [
        {
          type: 'list',
          items: [
            'U dokumentu `@` predlaže datum: „sutra 9h“ pravi podsetnik. `/Podsetnik` ga dodaje direktno.',
            'U bazi, kolona **datum** daje rok, sa vremenom i podsetnikom (na vreme, 5 minuta… 1 dan ranije).',
            '**Panel zadataka** (kartica pored Stranica) okuplja rokove: zakasneli, danas, sutra… sa brzim poljem za potvrdu. Njegove **liste** ih prikazuju iz više uglova: Svi, Danas (uključujući zakasnele), Predstojeći, Sa zastavicom, Prioritetni (po prioritetu), Ponavljajući i Po stranici; izabrana lista se pamti.',
            '**Detalji zadatka**: ispod polja za potvrdu, diskretan red prikazuje rok, ponavljanje, podsetnik, prioritet i zastavicu. Klik na njega, dugme kalendara koje se pojavi pri prelasku mišem ili {key:taskDetails} otvaraju prozor detalja: rok (Danas, Sutra ili datum, sa vremenom), **Ponavljanje** (svaki dan, radnim danima, svake nedelje, svakog meseca, svake godine), **Podsetnik** (pre roka, za 1 sat, za 4 sata ili u izabrano vreme), **Prioritet** (nizak, srednji, visok) i **Zastavica**. Zadatak sa rokom ulazi u panel Zadaci; označen dok se ponavlja, ostaje otvoren i prelazi na sledeći rok. Pri izvozu i štampi rok stoji iza teksta zadatka: „Pozvati luku (četvrtak, 12. mart 2026.)”.',
          ],
        },
        {
          type: 'tip',
          text: 'Podsetnici pokreću **sistemsko obaveštenje** i ostaju u zvonu. Kada je prozor zatvoren, Inkoi ostaje u **sistemskoj traci** i podsetnici i dalje zvone; Podešavanja › Opšte › U pozadini uređuje ovu ikonu i pokretanje pri prijavljivanju.',
        },
      ],
    },
    connectors: {
      title: 'Konektori',
      summary:
        'Jira, Confluence, GitHub, Google kalendar, Notion, Craft, OneNote i webhookovi, podrazumevano isključeni.',
      keywords:
        'konektor jira tiket confluence stranica github nalog opseg enterprise van mreže sukob čekanje issue oznaka prekretnica google kalendar notion webhook token cloud data center lokalna mreža zscaler praćenje',
      blocks: [
        {
          type: 'p',
          text: 'Uključi konektor u Podešavanja › Konektori. Njegove `/` komande se pojavljuju tek kad je uključen; tokeni i ključevi ostaju u **sistemskom privesku ključeva**.',
        },
        {
          type: 'list',
          items: [
            '**Jira** (Cloud ili na sopstvenom serveru): `/Jira tiket`, ili nalepi ključ (`PROJ-123`) ili adresu; `/Jira lista`, `/Moji Jira tiketi`, `/Jira tabla`; obaveštenje o novim dodelama.',
            '**Confluence**: omiljene i praćene stranice, kartica nalepljene stranice, obaveštenje kad je neko drugi izmeni.',
            '**GitHub** (github.com ili GitHub Enterprise Server, više naloga): **Prijavi se preko GitHuba** kodom koji uneseš na GitHub stranici kada aplikacija to nudi, ili **ličnim pristupnim tokenom** (veza **Napravi token** već popunjava opsege `repo`, `read:org` i `project`). **Testiraj** prikazuje nalog, ograničenje zahteva i **opsege koji nedostaju**; token sa preciznim dozvolama ne otkriva svoja prava. Table i pull requestovi dolaze uskoro.',
            '**GitHub issues** (dugme panela Stranice ili paleta komandi): izaberi repozitorijum, pa filtriraj po stanju, oznakama, osobi, prekretnici ili tekstu; do 1.000 issue-a teče glatko (↑ / ↓ za prelazak sa jednog na drugi). Otvoreni issue menja se pored liste: naslov i opis, zatvaranje (završen ili neplaniran) i ponovno otvaranje, oznake, dodeljene osobe, komentari ({key:submit}). **Novi issue** pravi novi. Bez mreže sve ostaje čitljivo, a svaka izmena čeka, označena „čeka“.',
            '**Blok GitHub issue**: otkucaj „/ GitHub issue” pa `vlasnik/repozitorijum#123` ili adresu issue-a, ili ih samo nalepi u prazan red. Kartica prikazuje stanje, naslov, oznake i osobe; klik otvara issue u prikazu Issues. Bez mreže ostaje prikazana poslednja poznata verzija, sa datumom.',
            '**GitHub projekti** (kartica „Projekti” u GitHub prikazu, ili paleta komandi): projekti vašeg naloga, vaših organizacija i repozitorijuma otvorenog u issue-ima. **Sačuvani prikazi** projekta primenjuju se jednim klikom (raspored, kolone, filter). U **Kolonama** prevucite karticu iz jedne kolone u drugu (tastaturom: Razmak da je uzmete, strelice, Razmak da je spustite) ili koristite njen meni „Premesti u”; kolone prate izabrano polje (status, prioritet, iteracija…). **Lista** prikazuje sva polja. Filter razume `label:`, `assignee:`, `is:open`, `no:status`, `<polje>:vrednost`. **Dodaj issue** ga stavlja u projekat. Bez mreže ostaje prikazana poslednja pročitana tabla, a pomeranje čeka. Potreban je opseg `read:project` (`project` za izmene).',
            '**Povežite stranicu ili stavku plana rada sa issue-om**: na stranici, ili u sadržaju reda baze (otvorite red vremenske linije), dodajte blok „/ GitHub issue” ili nalepite adresu issue-a. Stanje issue-a (otvoren, završen, nije planiran) tada se vidi na kartici i na redu vremenske linije, čak i van mreže; u prikazu Issues, odeljak **U Inkoi-ju** navodi stranice i planove rada koji ga pominju.',
            '**GitHub repozitorijumi** (kartica „Repozitorijumi” u GitHub prikazu, ili paleta komandi): vaši repozitorijumi i oni vaših organizacija, sa opisom, jezikom, zvezdicama, otvorenim issue-ima i pull requestovima i poslednjim slanjem. Filtrirajte po vlasniku, prikažite ili sakrijte forkove i arhivirane repozitorijume, pretražujte nazive i opise, sortirajte po aktivnosti, nazivu, issue-ima ili zvezdicama. Klik otvara issue-e repozitorijuma. Lista je dostupna i van mreže.',
            '**GitHub pull request-ovi** (kartica „Pull request-ovi” u GitHub prikazu, ili paleta komandi): oni koji čekaju vaš pregled, vaši, oni dodeljeni vama i oni iz praćenih repozitorijuma (do pet naloga ili organizacija), sa proverama, pregledom, konfliktima i oznakama. Klik otvara PR na GitHubu. U dokumentu, komanda / „GitHub pull request-ovi” ubacuje jednu od ovih lista; njeni prvi PR-ovi čuvaju se u stranici, čitljivi van mreže i u izvozima.',
            '**GitHub statistika** (kartica „Statistika” u GitHub prikazu, ili paleta komandi): za repozitorijum i osobu (vi podrazumevano, ili neka od aktivnih osoba), commit-ovi, dodate i obrisane linije po nedelji, otvoreni, spojeni i pregledani PR-ovi, otvoreni i zatvoreni issue-i, za 4 nedelje, 3 meseca, 6 meseci ili godinu. Pređite mišem preko stupca, ili prođite kroz nedelje strelicama, da pročitate vrednost; „Prikaži podatke” ih prikazuje u tabeli. Statistika se čuva i osvežava najviše jednom na sat; prvi put GitHubu može trebati trenutak da je izračuna.',
            '**GitHub van mreže**: ono što je pročitano ostaje dostupno bez mreže (sa svojim datumom). Izmene napravljene bez mreže čekaju u **Izmene van mreže** (Podešavanja › Konektori › GitHub) i šalju se same kada se mreža vrati. Ako je neko u međuvremenu promenio ista polja na GitHubu, GitHub zadržava svoju verziju, a tvoja ti se **ponovo predlaže**: primeni je ipak, objavi je kao komentar ili odustani.',
            '**Google kalendar** (samo čitanje): događaji u kalendaru baza i panelu zadataka, sa svojim podsetnicima.',
            '**Notion**: uvoz stranica i baza podeljenih sa tvojom integracijom.',
            '**Craft**: direktan uvoz prostora preko Craft Connect API-ja, bez izvoza. U Craftu (njegov interfejs nije preveden na srpski) otvori „Connections” u bočnoj traci i klikni na „Add Your First API Connection”, pa nalepi njenu adresu (i token ako ga ima) u konektor; ostaju u sistemskom privesku. Označi dokumente: njihove podstranice ostaju stranice, dok ih Markdown izvoz prepisuje kao tekst u nadređenu stranicu. Samo čitanje, brzinom koju Craft dozvoljava, može da se prekine. Već uvezen dokument se ne prepisuje, osim uz „Ažuriraj već uvezene stranice”: stranica koju nisi menjao u Inkoiju tada dobija svoju verziju iz Crafta (njeno mesto, oznake, izgled i veze ka njoj ostaju, prethodna verzija se čuva u istoriji); stranica izmenjena u Inkoiju se zadržava i navodi u izveštaju, osim ako uključiš i „Zameni i stranice izmenjene u Inkoiju”. Ništa se nikada ne briše: podstranica uklonjena iz Crafta ostaje u Inkoiju.',
            '**OneNote**: uvoz odeljaka tvojih beležnica (beležnica → fascikla, odeljci i stranice po redu, podstranice, polja „Za uraditi“, tabele, slike, prilozi, mastilo kao crtež). Registruj aplikaciju u Microsoft Entra (uputstvo je u konektoru), nalepi njen ID, prijavi se u pregledaču pa označi odeljke. Samo čitanje; već uvezena stranica ostaje kakva jeste.',
            '**Webhook**: šalje zahtev ka n8n, Zapier, Make…',
          ],
        },
        {
          type: 'tip',
          text: 'Iza korporativnog proksija kao što je Zscaler, ili za interni server, uključi **Server na lokalnoj mreži** za taj sajt: bez toga Inkoi iz bezbednosnih razloga odbija privatne adrese.',
        },
      ],
    },
    sync: {
      title: 'Sinhronizacija',
      summary: 'Pronađi svoje stranice na više uređaja, šifrovano s kraja na kraj.',
      keywords:
        'sinhronizacija uređaj fascikla onedrive drive nas syncthing qsync lozinka šifrovanje sukob kopija spajanje ogledalo pridruživanje preuzimanje premeštanje promena fascikle usb spoljni disk yjs',
      blocks: [
        {
          type: 'p',
          text: 'Inkoi se sinhronizuje preko **fascikle** koju već sinhronizuješ (OneDrive, Google Drive, NAS deljenje, Syncthing…), bez servera i bez naloga. Sve u njoj je **šifrovano**: nečitljivi fajlovi i neprozirna imena.',
        },
        {
          type: 'steps',
          items: [
            'Na prvom uređaju, onom koji je polazna tačka: Podešavanja › Sinhronizacija, **Napravi sef**, zatim izaberi fasciklu i **lozinku**. Pusti ga da se jednom sinhronizuje.',
            'Na drugom uređaju sačekaj da alat (QSync, OneDrive…) kopira fasciklu „Inkoi”, zatim **Pridruži se sefu**: izaberi istu fasciklu i unesi istu lozinku. Ako sef još nije stigao, Inkoi to kaže i čeka („Proveri ponovo”) umesto da napravi drugi.',
            'Da bi krenuo od prvog uređaja (kopija u ogledalu), izaberi **Preuzmi sef**: ovaj uređaj preuzima stranice i prostore iz sefa, a svoje ne šalje. Pre toga se pravi kopija njegove baze, a njegove stranice idu u korpu. **Spoji** umesto toga dodaje njegove stranice onima iz sefa.',
          ],
        },
        {
          type: 'p',
          text: 'Svaki uređaj piše samo u svoju fasciklu sefa: alat za sinhronizaciju ne bi trebalo da pravi kopije u sukobu. Ako ih ostavi („(1)”, „conflicted copy”, „sync-conflict”…), kontrolna tabla ih navodi: Inkoi ih zanemaruje i možeš ih obrisati; ako se ponovo pojave, proveri da alat sinhronizuje fasciklu samo jednom.',
        },
        {
          type: 'p',
          text: 'Da **promeniš fasciklu sefa** bez pravljenja novog sefa, koristi **Premesti sef…** (Podešavanja › Sinhronizacija): sef se kopira u izabranu fasciklu, kopija se proverava, a zatim se ovaj uređaj povezuje sa njom bez ponovnog slanja. Stara fascikla ostaje na mestu; njeno brisanje se nudi posebno. Na ostalim uređajima, **Promeni fasciklu…** ih povezuje sa novom fasciklom. Za pridruživanje **drugom** sefu prvo prekini vezu uređaja. **Kopiraj sef…** pravi kopiju na USB memoriji, spoljnom disku ili mrežnom deljenju: može se preuzeti na bilo kom računaru preko **Pridruži se sefu** pa **Preuzmi sef**, pomoću tajne fraze.',
        },
        {
          type: 'tip',
          text: 'Lozinka se nikad ne upisuje u fasciklu: bez nje podaci se ne mogu pročitati. **Dokument** izmenjen na dva uređaja spaja obe izmene, blok po blok, bez kopije; ostale stranice zadržavaju najnoviju verziju, druga ostaje u kopiji. Prikačene stranice, korice i podešavanja fascikli putuju sa svojom stranicom. Stranica koju je napravila novija verzija Inkoija čuva se nepromenjena: možete je preimenovati i premestiti, a njen sadržaj se otvara posle ažuriranja. Posle ažuriranja sef može preći na novi format: ažurirajte Inkoi i na ostalim uređajima da bi nastavili sa sinhronizacijom.',
        },
      ],
    },
    ai: {
      title: 'Veštačka inteligencija',
      summary: 'Poboljšaj, sažmi ili prevedi izabrani tekst, sopstvenim ključem.',
      keywords:
        'vi veštačka inteligencija claude openai gemini copilot lokalni model ollama lm studio ključ sažmi prevedi',
      blocks: [
        {
          type: 'p',
          text: 'VI je podrazumevano **isključena**: ništa se ne prikazuje dok je ne izabereš u Podešavanja › Veštačka inteligencija. Radi sa tvojim ključem (Claude, OpenAI, Gemini), tvojom GitHub Copilot pretplatom ili lokalnim modelom (LM Studio, Ollama…). Ako je **GitHub Copilot CLI** instaliran i prijavljen na računaru, izaberi „GitHub Copilot”: ključ nije potreban. Dugme **Asistent** (iskrice) na naslovnoj traci otvara razgovor.',
        },
        {
          type: 'list',
          items: [
            'Izaberi tekst: **poboljšaj**, **sažmi**, **nastavi**, **prevedi**, **izdvoji zadatke** ili slobodno uputstvo.',
            'Odgovor se prikazuje kako stiže; **Zaustavi** ga prekida.',
            'Šalje se samo izabrani tekst; ključ ostaje u sistemskom privesku ključeva.',
          ],
        },
      ],
    },
    appearance: {
      title: 'Izgled i pristupačnost',
      summary: 'Teme, kontrast, veličina teksta, animacije i fontovi.',
      keywords:
        'tema boja tamna svetla kontrast veličina teksta font animacija smanji pristupačnost tastatura fokus css',
      blocks: [
        {
          type: 'list',
          items: [
            '**Teme** Papeterie, Lanterne, Brume i Ardoise, svetle i tamne; tema može da prati sistem.',
            '**Visok kontrast**: dve teme, birane automatski kada ga sistem zatraži.',
            '**Veličina teksta interfejsa** od 90% do 150%: {key:uiLarger}, {key:uiSmaller}, {key:uiReset}. Sadržaj stranica zadržava svoju veličinu.',
            '**Animacije**: isključuje ih podešavanje ili sistemsko „smanji pokrete“. **Diskretni zvuci** (označen zadatak, otvorena stranica, spuštena stranica) uključuju se na istom mestu; podrazumevano su isključeni.',
            '**Napredni režim**: svaka boja se može podesiti, a kontrast se proverava usput.',
            'Fontovi, gustina, uglovi, senke, raspored i slobodan CSS; tema se izvozi i uvozi kao JSON (i one iz stare verzije).',
            '**Moje teme**: sačuvaj trenutnu temu, pa primenjuj, preimenuj, dupliraj ili briši svoje teme; izmene primenjene teme čuvaju se u njoj.',
            '**Paket** (`.inkoi-pack`) okuplja trenutnu temu, tvoje teme, stilove stranica (kartica Stil) i slike ukrasa: uvezen negde drugde, daje isti izgled. SVG iz paketa se čisti kao pri uvozu.',
          ],
        },
      ],
    },
    data: {
      title: 'Tvoji podaci',
      summary: 'Rezervne kopije, arhiva „Svi moji podaci“, uvoz iz Notiona i nečitljiv sadržaj.',
      keywords:
        'podaci arhiva zip izvoz uvoz rezervna kopija notion korpa nečitljivo karantin pdf word markdown',
      blocks: [
        {
          type: 'list',
          items: [
            '**Svi moji podaci** (Podešavanja › Podaci): ZIP arhiva čitljiva bez Inkoija, i njen uvoz, koji ništa ne prepisuje.',
            '**Uvoz iz Notiona**: izvoz „Markdown & CSV“ (ZIP), bez naloga i bez mreže; izveštaj navodi šta nije moglo da se prenese kakvo jeste.',
            '**Podešavanja › Uvoz** okuplja sve izvore: Notion, Craft, Obsidian, Evernote, Google Keep, Google Docs, Apple Notes, Goodnotes, OneNote (preko konektora), Word, Markdown i tekst, glasovne beleške. **Obsidian**: fascikla trezora ili ZIP; veze [[Beleška]], [[Beleška|tekst]] i ![[slika.png]] postaju veze ka stranicama i slike, YAML zaglavlje se uklanja, podešavanja i korpa Obsidiana se zanemaruju. **Evernote**: jedna ili više beležnica izvezenih kao `.enex` (fascikla po beležnici); polja za potvrdu, slike, prilozi, oznake i datumi se čuvaju, šifrovani tekst ostaje šifrovan (🔒). **Google Keep**: Takeout izvoz (ZIP ili raspakovana fascikla); tekst, liste za potvrdu, slike, glasovne beleške, linkovi, oznake i pribadače se čuvaju, arhivirane beleške idu u podfasciklu, korpa se preskače. **Google Docs**: `.docx` datoteke (Datoteka › Preuzmi) ili Takeout ZIP Drivea, fascikle se čuvaju; dokument po datoteci, sa naslovima, listama, tabelama, slikama i fusnotama. **Goodnotes**: cela rezervna kopija (Podešavanja › Rezervna kopija u Goodnotesu, ZIP datoteka); fascikle i njihove ikone, beležnice, stranice redom i u veličini PDF pozadine, svaki PDF sačuvan samo jednom. Potezi, tekstualna polja i slike se još ne uvoze: izveštaj ih broji, beležnicu po beležnicu, a jedna od sledećih verzija dodaće ih već uvezenim beležnicama. Uvoz se prati beležnicu po beležnicu i može se prekinuti: stigle beležnice ostaju cele, a ponovni uvoz preuzima ostale bez duplikata; „Ažuriraj već uvezene beležnice” dodaje nove stranice ne dirajući one na kojima ste pisali. **Apple Notes**, ili jedna Goodnotes sveska izvezena zasebno: ti izvozi su PDF-ovi; svaki PDF postaje beležnica sa stranicama kao pozadinom, spremna za olovku. **Markdown i tekst**: datoteke `.md` ili `.txt`, ZIP ili fascikla; jedan dokument po datoteci, fascikle se čuvaju, običan tekst red po red. Ista pravila kao kod ostalih uvoza: ništa se ne prepisuje, nema duplikata pri ponovnom uvozu, izveštaj.',
            '**Uvoz iz Crafta**: za ceo prostor radije koristi Craft Connect API (Craft konektor), koji čuva podstranice. Inače, Markdown ili TextBundle izvoz prostora, fascikle ili dokumenta (ZIP, `.textpack` ili `.md`), sa istim pravilima i istom opcijom „Ažuriraj već uvezene stranice” za drugi uvoz; fascikle, podstranice, slike (najteže se smanjuju da ostanu na stranici), dekoracije Fokus i Blok (koje Craftov Markdown izvoz piše kao citate), isticanje, okviri, sklopivi blokovi i YouTube video snimci se čuvaju. Lista čije stavke imaju podstavke postaje niz sklopivih blokova preko menija bloka › Pretvori u… › Sklopivi blok.',
            '**Izvoz stranice**: PDF, Word, Markdown, HTML, CSV ili SVG, zavisno od tipa, iz njenog menija; dijagram se izvozi kao SVG, PNG slika ili PDF.',
            '**Automatska rezervna kopija** pre svake promene formata baze (fascikla `backups`, čuva se 5).',
            '**Nečitljiv sadržaj** se sklanja netaknut, nikad se ne briše: stranica to kaže i nudi da se krene od prazne stranice.',
          ],
        },
      ],
    },
    shortcuts: {
      title: 'Prečice na tastaturi',
      summary: 'Sve prečice, sa tasterima tvog sistema.',
      keywords: 'prečica tastatura taster ctrl cmd komanda',
      blocks: [
        {
          type: 'p',
          text: 'Na macOS-u ⌘ zamenjuje Ctrl, a ⌥ zamenjuje Alt. Isti spisak je u Podešavanja › Prečice na tastaturi, sa filterom.',
        },
        { type: 'shortcuts' },
      ],
    },
    releases: {
      title: 'Napomene o izdanju',
      summary: 'Šta je novo i ispravljeno u svakoj verziji.',
      keywords: 'verzija novo izmene ažuriranje ispravke',
      blocks: [{ type: 'releases' }],
    },
  },
  releases: {
    installed: 'Instalirano',
    isNew: 'Novo',
    note: '',
    untranslated: 'Ova verzija još nije prevedena: njene napomene su prikazane na francuskom.',
    empty: 'Još nema napomena o izdanju: pojaviće se sa prvom objavljenom verzijom.',
    sections: {
      '✨': 'Novosti',
      '🐛': 'Ispravke',
      '⚡': 'Performanse',
      '♻️': 'Preuređenje koda',
      '📚': 'Dokumentacija',
    },
  },
  whatsNew: {
    title: 'Novosti u Inkoiju {version}',
    hint: 'Ove napomene su uvek dostupne u pomoći ({key:help}).',
    close: 'Zatvori',
    closeForever: 'Zatvori i ne prikazuj više',
    closeTitle: 'Ove napomene će se vratiti sa sledećim ažuriranjem',
    closeForeverTitle: 'Ne prikazuj novosti posle ažuriranja',
  },
};
