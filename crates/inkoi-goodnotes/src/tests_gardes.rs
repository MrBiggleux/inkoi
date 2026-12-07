//! Essais de la relecture de #558 : un essai par garde du lecteur (retirée, l'essai échoue),
//! et les cas relevés par le relecteur, tous sur des carnets fabriqués. Les pics de mémoire sont
//! mesurés par un allocateur qui ne compte que sur le fil de l'essai qui le demande.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::io::Cursor;

use crate::fabrique::{
    bv4_lz4, push_record, stamp, stroke_tpl, stroke_tpl_parts, tpl_image, uuid, zip_entries, Enc, FakeElement,
    FakeNotebook,
};
use crate::{Error, Limits, NotebookReader, PageContent};

// --- Mesure des allocations ------------------------------------------------------------------

struct Meter;

thread_local! {
    /// (courant, pic) quand ce fil mesure ; `None` sinon. Initialisation constante et sans
    /// destructeur : lisible depuis l'allocateur sans allouer.
    static TRACK: Cell<Option<(usize, usize)>> = const { Cell::new(None) };
}

unsafe impl GlobalAlloc for Meter {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        // SAFETY : on délègue à l'allocateur du système, avec la même disposition.
        let p = unsafe { System.alloc(layout) };
        if !p.is_null() {
            let _ = TRACK.try_with(|t| {
                if let Some((cur, peak)) = t.get() {
                    let cur = cur + layout.size();
                    t.set(Some((cur, peak.max(cur))));
                }
            });
        }
        p
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        let _ = TRACK.try_with(|t| {
            if let Some((cur, peak)) = t.get() {
                t.set(Some((cur.saturating_sub(layout.size()), peak)));
            }
        });
        // SAFETY : `ptr` vient de `alloc` avec cette disposition.
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static METER: Meter = Meter;

/// Pic d'allocation (octets) pendant `f`, sur ce fil.
fn peak_of<T>(f: impl FnOnce() -> T) -> (T, usize) {
    TRACK.with(|t| t.set(Some((0, 0))));
    let out = f();
    let peak = TRACK.with(|t| t.replace(None)).map_or(0, |(_, p)| p);
    (out, peak)
}

const MIO: usize = 1 << 20;

// --- Outils ----------------------------------------------------------------------------------

fn raw_el(id: &str, kind: u32, body: Enc) -> FakeElement {
    FakeElement::Raw {
        header: Enc::new().string(1, id).msg(2, stamp(1, 1)).varint(16, 24).0,
        body: Enc::new().msg(kind, body.string(1, id)).0,
    }
}

fn stroke_el(id: &str, tpl: &[u8]) -> FakeElement {
    raw_el(id, 7, Enc::new().bytes(2, &bv4_lz4(tpl)))
}

fn page_of(fake: &FakeNotebook, limits: Limits) -> crate::Result<PageContent> {
    let mut r = NotebookReader::open_with(Cursor::new(fake.to_zip()), limits)?;
    let nb = r.notebook()?;
    r.page_content(&nb.pages[1])
}

fn page(fake: &FakeNotebook) -> PageContent {
    page_of(fake, Limits::default()).expect("page lisible")
}

fn codes(c: &PageContent) -> Vec<&'static str> {
    c.errors.iter().map(|e| e.code).collect()
}

// --- Mémoire bornée (sonde S1, garde M8) ------------------------------------------------------

#[test]
fn image_tpl_inconnue_refusee_avant_decodage() {
    // 6 Mio d'octets `c` : 200 Mio une fois décodés en valeurs, si le format n'était pas
    // refusé d'abord.
    let n = 6 * MIO;
    let mut d = (n as u32).to_le_bytes().to_vec();
    d.resize(4 + n, 0);
    let mut fake = FakeNotebook::new("s1");
    let id = uuid(0x8000);
    fake.pages[1].elements.push(stroke_el(&id, &tpl_image("A(c)", &d)));
    let zip = fake.to_zip();
    let mut r = NotebookReader::open(Cursor::new(zip)).unwrap();
    let nb = r.notebook().unwrap();
    let (c, peak) = peak_of(|| r.page_content(&nb.pages[1]).unwrap());
    assert!(c.unknown.iter().any(|u| u.id == id && u.reason.contains("A(c)")));
    assert!(peak < 24 * MIO, "pic de {} Mio", peak / MIO);
}

#[test]
fn nombre_de_valeurs_tpl_borne() {
    // Format du tracé, premier tableau de 3 millions de `v` (6 Mio) : au-delà de 2 millions de
    // valeurs, refusé avant d'allouer le tableau.
    let mut d = 2u16.to_le_bytes().to_vec();
    d.extend(3_000_000u32.to_le_bytes());
    d.resize(d.len() + 6_000_000, 0);
    let mut fake = FakeNotebook::new("v");
    let id = uuid(0x8001);
    fake.pages[1]
        .elements
        .push(stroke_el(&id, &tpl_image(crate::page::STROKE_TPL, &d)));
    let mut r = NotebookReader::open(Cursor::new(fake.to_zip())).unwrap();
    let nb = r.notebook().unwrap();
    let (c, peak) = peak_of(|| r.page_content(&nb.pages[1]).unwrap());
    assert_eq!(codes(&c), ["goodnotes.tooLarge"]);
    assert_eq!(c.strokes.len(), 1, "le tracé valide reste lu");
    assert!(peak < 24 * MIO, "pic de {} Mio", peak / MIO);
}

#[test]
fn tableau_tpl_mensonger_sans_allocation() {
    // Un million d'éléments annoncés, aucun octet : sans la comparaison aux octets restants,
    // 32 Mio seraient réservés avant l'erreur.
    let mut d = Vec::new();
    d.extend(1_000_000u32.to_le_bytes());
    let img = tpl_image("A(f)", &d);
    let (r, peak) = peak_of(|| crate::tpl::read(&img, usize::MAX));
    assert!(matches!(r, Err(Error::Truncated { .. })));
    assert!(peak < MIO, "pic de {} Kio", peak >> 10);
}

#[test]
fn travail_total_d_une_page_borne() {
    let mut fake = FakeNotebook::new("b");
    fake.pages[1].elements.clear();
    let pts: Vec<_> = (0..200).map(|k| (k as f32, 1.0, 1.0)).collect();
    let tpl = stroke_tpl(&pts);
    for i in 0..3 {
        fake.pages[1].elements.push(stroke_el(&uuid(0x8100 + i), &tpl));
    }
    // Budget de deux éléments et demi : le troisième va dans les erreurs.
    let limits = Limits {
        max_page_decompressed: (tpl.len() * 5 / 2) as u64,
        ..Limits::default()
    };
    let c = page_of(&fake, limits).unwrap();
    assert_eq!(c.strokes.len(), 2);
    assert_eq!(codes(&c), ["goodnotes.tooLarge"]);

    // Même borne pour une géométrie non compressée (lue telle quelle).
    for (i, el) in fake.pages[1].elements.iter_mut().enumerate() {
        *el = raw_el(&uuid(0x8100 + i as u64), 7, Enc::new().bytes(2, &tpl));
    }
    let c = page_of(&fake, limits).unwrap();
    assert_eq!(c.strokes.len(), 2);
    assert_eq!(codes(&c), ["goodnotes.tooLarge"]);
    assert!(c.errors[0].message.contains("page décompressée"));
}

// --- Un élément faux n'arrête pas la page (sonde S3, gardes M14, M15) ------------------------

#[test]
fn element_delimite_mais_faux_dans_les_erreurs() {
    let mut fake = FakeNotebook::new("e");
    let id = uuid(0x8200);
    // Corps à deux champs.
    fake.pages[1].elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id).msg(2, stamp(1, 1)).varint(16, 24).0,
        body: Enc::new().msg(7, Enc::new().string(1, &id)).msg(8, Enc::new()).0,
    });
    // Identifiant du corps différent de l'en-tête.
    let id2 = uuid(0x8201);
    fake.pages[1].elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id2).msg(2, stamp(1, 1)).varint(16, 24).0,
        body: Enc::new().msg(7, Enc::new().string(1, &uuid(0x8202))).0,
    });
    // Version d'en-tête d'un type inattendu.
    let id3 = uuid(0x8203);
    fake.pages[1].elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id3).varint(2, 5).varint(16, 24).0,
        body: Enc::new().msg(7, Enc::new().string(1, &id3)).0,
    });
    // Identifiant qui n'est pas un UUID.
    fake.pages[1].elements.push(FakeElement::Raw {
        header: Enc::new()
            .string(1, "pas-un-identifiant")
            .msg(2, stamp(1, 1))
            .varint(16, 24)
            .0,
        body: Enc::new().msg(7, Enc::new().string(1, "pas-un-identifiant")).0,
    });
    // En-tête illisible : l'erreur n'a pas d'identifiant, mais elle est comptée.
    fake.pages[1].elements.push(FakeElement::Raw {
        header: vec![0x0b],
        body: Enc::new().msg(7, Enc::new()).0,
    });
    let c = page(&fake);
    assert_eq!(c.strokes.len(), 1, "le tracé valide reste lu");
    let ids: Vec<&str> = c.errors.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(ids, [id.as_str(), id2.as_str(), id3.as_str(), "", ""]);
    assert!(c.errors[3].message.contains("identifiant attendu"));
    assert!(c.errors.iter().all(|e| e.code == "goodnotes.malformed"));
    assert!(c.errors[0].message.contains("2 champs"));
    assert!(c.errors[1].message.contains("ne correspond pas"));
}

// --- Géométrie du tracé (sonde S6, gardes M16, M17, M20, M24) --------------------------------

fn one_stroke(tpl: Vec<u8>) -> PageContent {
    let mut fake = FakeNotebook::new("g");
    fake.pages[1].elements = vec![stroke_el(&uuid(0x8300), &tpl)];
    page(&fake)
}

const START: [f32; 4] = [1.0, 2.0, 1.0, 0.0];
const CURVE: [f32; 9] = [2.0, 3.0, 1.0, 4.0, 5.0, 1.0, 0.0, 0.0, 0.6];

#[test]
fn geometrie_reglee_a_la_main_lue() {
    let c = one_stroke(stroke_tpl_parts(2, &[4, 5], &START, &CURVE));
    assert!(c.is_complete());
    assert_eq!(c.strokes[0].parts[0].curves[0].end.y, 5.0);
    assert_eq!(c.strokes[0].outline.as_deref(), Some(&[][..]));
}

#[test]
fn version_de_geometrie_inconnue() {
    let c = one_stroke(stroke_tpl_parts(99, &[4, 5], &START, &CURVE));
    assert!(c.strokes.is_empty());
    assert_eq!(c.unknown[0].reason, "version 99 de la géométrie");
}

#[test]
fn tableaux_de_points_incoherents() {
    let c = one_stroke(stroke_tpl_parts(2, &[4, 5], &START[..3], &CURVE));
    assert_eq!(codes(&c), ["goodnotes.malformed"]);
    assert!(c.errors[0].message.contains("incohérents"));
    let c = one_stroke(stroke_tpl_parts(2, &[4, 5], &START, &CURVE[..8]));
    assert_eq!(codes(&c), ["goodnotes.malformed"]);
}

#[test]
fn reels_non_finis() {
    let mut start = START;
    start[1] = f32::NAN;
    let c = one_stroke(stroke_tpl_parts(2, &[4, 5], &start, &CURVE));
    assert_eq!(codes(&c), ["goodnotes.malformed"]);
    assert!(c.errors[0].message.contains("réel invalide"));
    let mut curve = CURVE;
    curve[4] = f32::INFINITY;
    let c = one_stroke(stroke_tpl_parts(2, &[4, 5], &START, &curve));
    assert_eq!(codes(&c), ["goodnotes.malformed"]);
}

#[test]
fn trace_sans_depart() {
    let c = one_stroke(stroke_tpl_parts(2, &[5], &[], &CURVE));
    assert_eq!(codes(&c), ["goodnotes.malformed"]);
    assert!(c.errors[0].message.contains("ne commence pas par un départ"));
}

#[test]
fn morceau_d_un_type_inconnu() {
    let c = one_stroke(stroke_tpl_parts(2, &[4, 7], &START, &[]));
    assert!(c.strokes.is_empty() && c.errors.is_empty());
    assert_eq!(c.unknown[0].reason, "morceau de tracé d'un type inconnu");
}

// --- Image sans pièce jointe (sonde S2) ------------------------------------------------------

#[test]
fn image_dont_la_piece_jointe_manque() {
    let mut fake = FakeNotebook::new("i").with_background(0, b"%PDF-1.4".to_vec(), 1);
    let present = fake.attachments[0].0.clone();
    fake.pages[1].elements.push(FakeElement::Image {
        id: uuid(0x8400),
        attachment: uuid(0xdead),
        frame: [5.0, 6.0, 40.0, 30.0],
    });
    fake.pages[1].elements.push(FakeElement::Image {
        id: uuid(0x8401),
        attachment: present,
        frame: [5.0, 6.0, 40.0, 30.0],
    });
    let c = page(&fake);
    assert_eq!(c.images.len(), 1);
    assert_eq!(c.images[0].id, uuid(0x8401));
    assert_eq!(codes(&c), ["goodnotes.missingEntry"]);
    assert_eq!(c.errors[0].id, uuid(0x8400));
    assert!(!c.is_complete());
}

// --- Journal du carnet (sonde S5, évènements 3 et 31, page en `…FF`) -------------------------

#[test]
fn renommages_et_changement_de_papier() {
    let mut fake = FakeNotebook::new("Premier").with_background(0, b"%PDF-1.4".to_vec(), 4);
    // La version la plus grande l'emporte, quel que soit l'ordre du journal.
    fake.rename("Troisième", 3);
    fake.rename("Deuxième", 2);
    // La page 2 prend le papier de la page 1 (fond page 4 du PDF).
    fake.change_paper(1, 0, 2);
    // Une page dont l'identifiant finit par FF : son contenu est `…00` (14 pages réelles).
    fake.pages[1].id = "0000ABCD-0000-4000-8000-0000000000FF".into();
    // Après le changement de papier, qui vise l'ancien identifiant : on le refait.
    fake.extra_events.pop();
    fake.change_paper(1, 0, 2);
    let mut r = NotebookReader::open(Cursor::new(fake.to_zip())).unwrap();
    let nb = r.notebook().unwrap();
    assert!(nb.anomalies.is_empty(), "{:?}", nb.anomalies);
    assert_eq!(nb.title.as_deref(), Some("Troisième"));
    let p = &nb.pages[1];
    assert_eq!(p.content_entry, "notes/0000ABCD-0000-4000-8000-000000000000");
    assert_eq!(p.background.as_ref().map(|b| b.pdf_page), Some(4));
    let c = r.page_content(p).unwrap();
    assert_eq!(c.strokes.len(), 1);
}

#[test]
fn enregistrement_a_plusieurs_evenements() {
    let mut fake = FakeNotebook::new("Ancien");
    let mut ev = Vec::new();
    push_record(
        &mut ev,
        &Enc::new()
            .string(1, &fake.id)
            .msg(10, Enc::new())
            .msg(
                31,
                Enc::new().msg(2, Enc::new().string(1, "Nouveau").msg(2, stamp(2, 3))),
            )
            .0,
    );
    fake.extra_events.push(ev);
    let mut r = NotebookReader::open(Cursor::new(fake.to_zip())).unwrap();
    let nb = r.notebook().unwrap();
    assert_eq!(nb.title.as_deref(), Some("Nouveau"), "aucun évènement perdu");
    assert_eq!(nb.anomalies.len(), 1);
    assert!(nb.anomalies[0].contains("10, 31"));
}

// --- Entrées de l'archive (sonde S7, gardes M9, M10) -----------------------------------------

#[test]
fn limites_au_maximum() {
    let fake = FakeNotebook::new("m");
    let limits = Limits {
        max_index_size: u64::MAX,
        max_page_decompressed: u64::MAX,
        max_element_size: usize::MAX,
        max_tpl_values: usize::MAX,
        ..Limits::default()
    };
    let c = page_of(&fake, limits).unwrap();
    assert_eq!(c.strokes.len(), 1);
}

#[test]
fn taille_declaree_au_dela_de_la_limite() {
    // Refusée sur la taille déclarée, avant de lire : l'erreur porte la taille déclarée.
    let fake = FakeNotebook::new("t");
    let events = fake.events().len() as u64;
    // Limite à la moitié : sans la vérification de la taille déclarée, l'erreur viendrait de
    // la lecture et porterait `limite + 1`.
    let limits = Limits {
        max_index_size: events / 2,
        ..Limits::default()
    };
    let mut r = NotebookReader::open_with(Cursor::new(fake.to_zip()), limits).unwrap();
    assert_eq!(
        r.notebook().err(),
        Some(Error::TooLarge {
            context: "entrée de l'archive",
            size: events,
            limit: events / 2,
        })
    );
}

#[test]
fn taille_declaree_differente_de_la_taille_lue() {
    // `index.notes.pb` annoncé plus long de 3 octets dans l'en-tête local et le répertoire
    // central : la lecture s'arrête avant, la somme de contrôle est juste.
    let fake = FakeNotebook::new("d");
    let mut zip = fake.to_zip();
    let name = b"index.notes.pb";
    let real = fake
        .entries()
        .into_iter()
        .find(|(n, _)| n == "index.notes.pb")
        .unwrap()
        .1
        .len() as u32;
    let mut patched = 0;
    for (sig, size_at, name_at) in [(b"PK\x03\x04", 22, 30), (b"PK\x01\x02", 24, 46)] {
        let positions: Vec<usize> = zip
            .windows(4)
            .enumerate()
            .filter(|(_, w)| w == sig)
            .map(|(i, _)| i)
            .collect();
        for i in positions {
            if zip.get(i + name_at..i + name_at + name.len()) == Some(&name[..]) {
                zip[i + size_at..i + size_at + 4].copy_from_slice(&(real + 3).to_le_bytes());
                patched += 1;
            }
        }
    }
    assert_eq!(patched, 2);
    let r = NotebookReader::open(Cursor::new(zip)).and_then(|mut r| r.notebook());
    assert_eq!(r.err().map(|e| e.code()), Some("goodnotes.zip"));
}

// --- LZ4, tpl, entiers variables (gardes M4, M6, M21) ----------------------------------------

#[test]
fn lz4_litteraux_au_dela_de_la_taille() {
    // Bloc déclaré de 2 octets, 3 littéraux : refusé dès les littéraux.
    let block = [0x30, b'a', b'b', b'c'];
    let mut v = b"bv41".to_vec();
    v.extend(2u32.to_le_bytes());
    v.extend((block.len() as u32).to_le_bytes());
    v.extend(block);
    v.extend(b"bv4$");
    let err = crate::bv4::decompress(&v, 100).unwrap_err();
    assert!(err.to_string().contains("plus long que la taille déclarée"), "{err}");
}

#[test]
fn tpl_gros_boutiste_refuse() {
    let mut img = tpl_image("v", &[0, 2]);
    img[3] = 1;
    assert_eq!(crate::tpl::read(&img, 10).unwrap_err().code(), "goodnotes.unsupported");
}

#[test]
fn entier_variable_dixieme_octet() {
    let mut b = vec![0xff; 9];
    b.push(0x02);
    assert!(matches!(
        crate::wire::read_varint(&b, &mut 0, "essai"),
        Err(Error::Malformed { .. })
    ));
    let mut ok = vec![0xff; 9];
    ok.push(0x01);
    assert_eq!(crate::wire::read_varint(&ok, &mut 0, "essai").unwrap(), u64::MAX);
}

#[test]
fn archive_inconnue_reconnue_au_contenu() {
    // Un carnet est reconnu à son contenu, jamais à son extension.
    let other = zip_entries(&[("notes/x".into(), vec![1, 2, 3])]);
    assert_eq!(
        NotebookReader::open(Cursor::new(other)).err(),
        Some(Error::MissingEntry("schema.pb".into()))
    );
}

// --- Gardes ajoutées à la relecture ----------------------------------------------------------

#[test]
fn piece_jointe_dans_l_index_mais_absente_de_l_archive() {
    let mut fake = FakeNotebook::new("a").with_background(0, b"%PDF-1.4".to_vec(), 1);
    // Une seconde pièce jointe, citée par l'index et par une image, mais sans fichier.
    let absent = uuid(0x9100);
    fake.pages[1].elements.push(FakeElement::Image {
        id: uuid(0x8500),
        attachment: absent.clone(),
        frame: [5.0, 6.0, 40.0, 30.0],
    });
    let mut entries = fake.entries();
    for (name, data) in entries.iter_mut() {
        if name == "index.attachments.pb" {
            push_record(
                data,
                &Enc::new()
                    .string(1, &absent)
                    .string(2, &format!("attachments/{absent}"))
                    .0,
            );
        }
    }
    let mut r = NotebookReader::open(Cursor::new(zip_entries(&entries))).unwrap();
    let nb = r.notebook().unwrap();
    assert_eq!(nb.anomalies.len(), 1, "{:?}", nb.anomalies);
    let c = r.page_content(&nb.pages[1]).unwrap();
    assert!(c.images.is_empty());
    assert_eq!(codes(&c), ["goodnotes.missingEntry"]);
    assert_eq!(c.errors[0].id, uuid(0x8500));
}

#[test]
fn valeurs_d_un_tableau_de_structures_bornees() {
    // Dix structures de quatre `u` : 10 éléments, mais 51 valeurs (le tableau, puis une
    // structure et quatre scalaires par élément). Le nombre d'éléments passe sous la borne de
    // 30, pas le nombre de valeurs.
    let mut d = 10u32.to_le_bytes().to_vec();
    d.resize(4 + 10 * 16, 0);
    let img = tpl_image("A(S(uuuu))", &d);
    assert!(crate::tpl::read(&img, 51).is_ok());
    let err = crate::tpl::read(&img, 30).unwrap_err();
    assert_eq!(
        err,
        Error::TooLarge {
            context: "valeurs d'une image tpl",
            size: 31,
            limit: 30,
        }
    );
}

#[test]
fn budget_de_page_epuise_sans_decompresser() {
    // Le premier élément épuise presque le budget de la page ; le suivant (6 Mio une fois
    // décompressé) est refusé sur sa taille déclarée, sans être décompressé.
    let mut fake = FakeNotebook::new("p");
    fake.pages[1].elements.clear();
    let small = stroke_tpl(&[(0.0, 0.0, 1.0), (1.0, 1.0, 1.0)]);
    fake.pages[1].elements.push(stroke_el(&uuid(0x8600), &small));
    let mut d = ((6 * MIO) as u32).to_le_bytes().to_vec();
    d.resize(4 + 6 * MIO, 0);
    fake.pages[1]
        .elements
        .push(stroke_el(&uuid(0x8601), &tpl_image("A(c)", &d)));
    let limits = Limits {
        max_page_decompressed: small.len() as u64 + 1_000,
        ..Limits::default()
    };
    let mut r = NotebookReader::open_with(Cursor::new(fake.to_zip()), limits).unwrap();
    let nb = r.notebook().unwrap();
    let (c, peak) = peak_of(|| r.page_content(&nb.pages[1]).unwrap());
    assert_eq!(c.strokes.len(), 1);
    assert_eq!(codes(&c), ["goodnotes.tooLarge"]);
    assert!(peak < 2 * MIO, "pic de {} Kio", peak >> 10);
}
