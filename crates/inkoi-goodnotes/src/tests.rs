//! Essais du lecteur, sur des carnets fabriqués (`fabrique`) : aucun carnet réel.

use std::io::Cursor;

use crate::fabrique::{bv4_lz4, push_record, stamp, uuid, zip_entries, Enc, FakeElement, FakeNotebook, FakePage};
use crate::{AttachmentKind, Error, Limits, Notebook, NotebookReader, OutlineCommand, PageContent, Shape, Tool};

fn open(bytes: &[u8]) -> crate::Result<NotebookReader<Cursor<Vec<u8>>>> {
    NotebookReader::open(Cursor::new(bytes.to_vec()))
}

/// Lit tout le carnet : structure puis chaque page.
fn read_all(bytes: &[u8], limits: Limits) -> crate::Result<(Notebook, Vec<PageContent>)> {
    let mut r = NotebookReader::open_with(Cursor::new(bytes.to_vec()), limits)?;
    let nb = r.notebook()?;
    let pages = nb
        .pages
        .iter()
        .map(|p| r.page_content(p))
        .collect::<crate::Result<Vec<_>>>()?;
    Ok((nb, pages))
}

const PDF: &[u8] = b"%PDF-1.4\n% faux PDF d'essai\n%%EOF\n";

#[test]
fn lit_un_carnet_fabrique() {
    let mut fake = FakeNotebook::new("Carnet d'essai").with_background(1, PDF.to_vec(), 3);
    // Pages écrites dans le désordre : l'ordre vient de la clé de tri.
    fake.pages.swap(0, 1);
    let (nb, pages) = read_all(&fake.to_zip(), Limits::default()).unwrap();

    assert_eq!(nb.title.as_deref(), Some("Carnet d'essai"));
    assert_eq!(nb.schema, 24);
    assert_eq!(nb.locale.as_deref(), Some("fr_FR"));
    assert!(nb.created_ms.is_some() && nb.modified_ms >= nb.created_ms);
    assert!(nb.anomalies.is_empty(), "{:?}", nb.anomalies);
    assert!(nb.unknown_events.is_empty());
    assert_eq!(
        nb.pages.iter().map(|p| p.sort_key.as_str()).collect::<Vec<_>>(),
        ["a1", "a2"]
    );
    let page = &nb.pages[1];
    assert_eq!((page.width, page.height), (1091.3466, 1543.4645));
    let bg = page.background.as_ref().unwrap();
    assert_eq!(bg.pdf_page, 3);
    assert_eq!(nb.attachments.len(), 1);
    assert_eq!(nb.attachments[0].id, bg.attachment);
    assert_eq!(nb.attachments[0].kind, AttachmentKind::Pdf);
    assert_eq!(nb.attachments[0].size, PDF.len() as u64);
    assert!(page.paper.as_deref().unwrap().ends_with("a4_1_2 - White"));

    assert!(pages[0].strokes.is_empty() && pages[0].is_complete());
    let content = &pages[1];
    assert!(content.is_complete());
    assert_eq!(content.strokes.len(), 1);
    let s = &content.strokes[0];
    assert_eq!(s.tool, Tool::Pen);
    assert_eq!((s.color.r, s.color.a), (0.0, 1.0));
    assert_eq!(s.parts.len(), 1);
    assert_eq!(s.parts[0].start.x, 100.0);
    assert_eq!(s.parts[0].curves.len(), 2);
    assert_eq!(s.parts[0].curves[1].end.width, 1.0);
    assert_eq!(s.parts[0].curves[0].end.width, 1.5);
    assert_eq!(s.parts[0].curves[0].ratio, 0.6);
    let outline = s.outline.as_ref().unwrap();
    assert_eq!(outline.len(), 10);
    assert!(matches!(outline[0], OutlineCommand::MoveTo { .. }));
    assert!(matches!(outline[2], OutlineCommand::Arc { radius, .. } if (radius - 0.9).abs() < 1e-6));
    // Ligne médiane aplatie : départ + 4 points par courbe, passe par les extrémités.
    let line = s.polyline(4);
    assert_eq!(line.len(), 9);
    assert_eq!((line[4].x, line[4].y), (150.0, 120.0));
    assert_eq!((line[8].x, line[8].y), (200.0, 100.0));

    // Fond lu en flux.
    let mut r = open(&fake.to_zip()).unwrap();
    let mut buf = Vec::new();
    std::io::Read::read_to_end(&mut r.attachment_reader(&nb.attachments[0]).unwrap(), &mut buf).unwrap();
    assert_eq!(buf, PDF);
}

#[test]
fn zones_de_texte_images_formes() {
    let mut fake = FakeNotebook::new("t");
    let page = &mut fake.pages[1];
    page.elements.push(FakeElement::Text {
        id: uuid(0x3000),
        frame: [10.0, 20.0, 200.0, 50.0],
        rtf: r"{\rtf1\ansi{\fonttbl\f0 Helvetica;}\f0 Bonjour\par le monde}".into(),
    });
    page.elements.push(FakeElement::Image {
        id: uuid(0x3001),
        attachment: uuid(0x9000),
        frame: [5.0, 6.0, 40.0, 30.0],
    });
    page.elements.push(FakeElement::Shape {
        id: uuid(0x3002),
        rect: [1.0, 2.0, 3.0, 4.0],
    });
    let fake = fake.with_background(0, b"\x89PNG\r\n\x1a\n...".to_vec(), 1);
    let (nb, pages) = read_all(&fake.to_zip(), Limits::default()).unwrap();
    assert_eq!(nb.attachments[0].kind, AttachmentKind::Png);
    let c = &pages[1];
    assert!(c.is_complete(), "{:?} {:?}", c.unknown, c.errors);
    assert_eq!(c.texts.len(), 1);
    assert_eq!(c.texts[0].text, "Bonjour\nle monde");
    assert_eq!(c.texts[0].frame.width, 200.0);
    assert_eq!(c.texts[0].text_frame.x, 15.0);
    assert_eq!(c.texts[0].transform, [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    assert_eq!(c.images.len(), 1);
    assert_eq!(c.images[0].attachment, uuid(0x9000));
    assert_eq!(c.images[0].frame.height, 30.0);
    assert_eq!((c.images[0].center.x, c.images[0].center.y), (25.0, 21.0));
    assert_eq!(c.images[0].kind_code, 2);
    let shape = c.strokes.iter().find(|s| s.shape.is_some()).unwrap();
    assert_eq!(shape.tool, Tool::Shape);
    assert_eq!(shape.shape_width, Some(1.5));
    let Some(Shape::Polygon { points }) = &shape.shape else {
        panic!("polygone attendu")
    };
    assert_eq!(points.len(), 4);
}

#[test]
fn journal_derniere_version_et_supprimes() {
    let mut fake = FakeNotebook::new("j");
    let page = &mut fake.pages[1];
    let id = uuid(0x2000);
    // Deux versions du même tracé : la plus récente (version 3) l'emporte, même écrite avant.
    page.elements = vec![
        FakeElement::Stroke {
            id: id.clone(),
            points: vec![(1.0, 1.0, 1.0), (9.0, 9.0, 1.0)],
            tool: 1,
            rgba: [1.0, 0.0, 0.0, 1.0],
            z: 1,
            stamp: 3,
            deleted: false,
        },
        FakeElement::Stroke {
            id: id.clone(),
            points: vec![(1.0, 1.0, 1.0), (2.0, 2.0, 1.0)],
            tool: 1,
            rgba: [0.0, 0.0, 1.0, 1.0],
            z: 1,
            stamp: 2,
            deleted: false,
        },
        // Tracé supprimé : pierre tombale à géométrie vide.
        FakeElement::Stroke {
            id: uuid(0x2001),
            points: vec![],
            tool: 1,
            rgba: [0.0, 0.0, 0.0, 1.0],
            z: 2,
            stamp: 4,
            deleted: true,
        },
        // Tracé modifié puis supprimé : la suppression, plus récente, l'emporte.
        FakeElement::Stroke {
            id: uuid(0x2002),
            points: vec![(1.0, 1.0, 1.0), (5.0, 5.0, 1.0)],
            tool: 1,
            rgba: [0.0, 0.0, 0.0, 1.0],
            z: 3,
            stamp: 1,
            deleted: false,
        },
        FakeElement::Stroke {
            id: uuid(0x2002),
            points: vec![],
            tool: 1,
            rgba: [0.0, 0.0, 0.0, 1.0],
            z: 3,
            stamp: 2,
            deleted: true,
        },
        FakeElement::stroke(0x2003, vec![(0.0, 0.0, 1.0), (1.0, 0.0, 1.0)]),
    ];
    let (_, pages) = read_all(&fake.to_zip(), Limits::default()).unwrap();
    let c = &pages[1];
    assert!(c.is_complete());
    assert_eq!(c.strokes.len(), 2);
    assert_eq!(c.deleted, 2);
    assert_eq!(c.superseded, 2);
    let s = c.strokes.iter().find(|s| s.id == id).unwrap();
    assert_eq!(s.stamp.counter, 3);
    assert_eq!(s.color.r, 1.0);
    // Ordre d'empilement : clé croissante.
    assert!(c.strokes[0].z < c.strokes[1].z);
}

#[test]
fn inconnus_signales_jamais_perdus_en_silence() {
    let mut fake = FakeNotebook::new("u");
    let page = &mut fake.pages[1];
    let id = uuid(0x4000);
    // Type d'élément inconnu (champ 12 du corps).
    page.elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id).msg(2, stamp(1, 1)).varint(16, 24).0,
        body: Enc::new().msg(12, Enc::new().string(1, &id)).0,
    });
    // Tracé d'une version du format plus récente.
    let id2 = uuid(0x4001);
    page.elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id2).msg(2, stamp(1, 1)).varint(16, 99).0,
        body: Enc::new().msg(7, Enc::new().string(1, &id2)).0,
    });
    // Tracé dont l'image tpl a une autre forme.
    let id3 = uuid(0x4002);
    let tpl = crate::fabrique::tpl_image("vA(u)", &[1, 0, 0, 0, 0, 0]);
    page.elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id3).msg(2, stamp(1, 1)).varint(16, 24).0,
        body: Enc::new().msg(7, Enc::new().string(1, &id3).bytes(2, &bv4_lz4(&tpl))).0,
    });
    // Évènement inconnu.
    let mut ev = Vec::new();
    push_record(
        &mut ev,
        &Enc::new().string(1, &fake.id).msg(77, Enc::new().varint(1, 1)).0,
    );
    fake.extra_events.push(ev);

    let (nb, pages) = read_all(&fake.to_zip(), Limits::default()).unwrap();
    assert_eq!(nb.unknown_events.get(&77), Some(&1));
    let c = &pages[1];
    assert!(!c.is_complete());
    assert_eq!(c.strokes.len(), 1, "le tracé connu reste lu");
    let kinds: Vec<(u32, &str)> = c.unknown.iter().map(|u| (u.kind, u.reason.as_str())).collect();
    assert!(kinds.contains(&(12, "type d'élément 12")), "{kinds:?}");
    assert!(kinds.contains(&(7, "version 99")), "{kinds:?}");
    assert!(kinds.iter().any(|(k, r)| *k == 7 && r.contains("vA(u)")), "{kinds:?}");
}

#[test]
fn erreur_d_element_isolee() {
    let mut fake = FakeNotebook::new("e");
    let id = uuid(0x4100);
    // LZ4 abîmé : la page reste lisible, l'élément est en erreur.
    let mut blob = bv4_lz4(&crate::fabrique::stroke_tpl(&[(0.0, 0.0, 1.0), (1.0, 1.0, 1.0)]));
    blob[4] = blob[4].wrapping_add(1); // taille décompressée fausse
    fake.pages[1].elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id).msg(2, stamp(1, 1)).varint(16, 24).0,
        body: Enc::new().msg(7, Enc::new().string(1, &id).bytes(2, &blob)).0,
    });
    let (_, pages) = read_all(&fake.to_zip(), Limits::default()).unwrap();
    let c = &pages[1];
    assert_eq!(c.strokes.len(), 1);
    assert_eq!(c.errors.len(), 1);
    assert_eq!(c.errors[0].id, id);
    assert_eq!(c.errors[0].code, "goodnotes.malformed");
    assert!(!c.is_complete());
}

#[test]
fn version_inconnue_ou_autre_format() {
    let mut fake = FakeNotebook::new("v");
    fake.schema = 27;
    assert!(matches!(
        open(&fake.to_zip()).err(),
        Some(Error::UnsupportedVersion { found: 27, .. })
    ));
    fake.schema = 23;
    assert!(matches!(
        open(&fake.to_zip()).err(),
        Some(Error::UnsupportedVersion { found: 23, .. })
    ));
    // Pas une archive.
    assert_eq!(open(PDF).err().map(|e| e.code()), Some("goodnotes.zip"));
    assert_eq!(open(b"").err().map(|e| e.code()), Some("goodnotes.zip"));
    // Une archive, mais pas un carnet.
    let other = zip_entries(&[("mimetype".into(), b"application/epub+zip".to_vec())]);
    assert_eq!(open(&other).err(), Some(Error::MissingEntry("schema.pb".into())));
    // Un carnet sans journal.
    let fake = FakeNotebook::new("v");
    let entries: Vec<_> = fake
        .entries()
        .into_iter()
        .filter(|(n, _)| n != "index.events.pb")
        .collect();
    let mut r = open(&zip_entries(&entries)).unwrap();
    assert_eq!(r.notebook().err(), Some(Error::MissingEntry("index.events.pb".into())));
}

#[test]
fn anomalies_de_l_index() {
    let fake = FakeNotebook::new("a");
    // Contenu de page de plus dans l'index, sans évènement.
    let mut entries = fake.entries();
    let extra = uuid(0x7777);
    for (name, data) in entries.iter_mut() {
        if name == "index.notes.pb" {
            push_record(
                data,
                &Enc::new().string(1, &extra).string(2, &format!("notes/{extra}")).0,
            );
        }
    }
    let mut r = open(&zip_entries(&entries)).unwrap();
    let nb = r.notebook().unwrap();
    assert_eq!(nb.pages.len(), 2);
    assert_eq!(nb.anomalies.len(), 1, "{:?}", nb.anomalies);
}

// ---------------------------------------------------------------------------------------------
// Robustesse

/// Générateur pseudo-aléatoire déterministe (xorshift), pour des essais reproductibles.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

fn rich_notebook() -> FakeNotebook {
    let mut fake = FakeNotebook::new("Robustesse").with_background(1, PDF.to_vec(), 1);
    let page = &mut fake.pages[1];
    for i in 0..3 {
        let pts = (0..12)
            .map(|k| (k as f32 * 3.0, i as f32 * 10.0 + (k % 4) as f32, 1.0 + (k % 3) as f32))
            .collect();
        page.elements.push(FakeElement::stroke(0x6000 + i, pts));
    }
    page.elements.push(FakeElement::Text {
        id: uuid(0x6100),
        frame: [1.0, 1.0, 50.0, 20.0],
        rtf: r"{\rtf1 abc}".into(),
    });
    fake
}

#[test]
fn archive_tronquee_a_chaque_octet() {
    let zip = rich_notebook().to_zip();
    for cut in 0..zip.len() {
        let r = read_all(&zip[..cut], Limits::default());
        assert!(
            r.is_err(),
            "archive coupée à {cut} sur {} lue comme complète",
            zip.len()
        );
    }
}

/// Chaque entrée coupée à chaque octet, archive refaite (sommes de contrôle justes) : jamais de
/// plantage. Hors d'une frontière d'enregistrement, toujours une erreur ; sur une frontière, une
/// page plus courte ne se distingue pas d'une page coupée (limite documentée : la somme de
/// contrôle du ZIP protège de ce cas).
#[test]
fn entrees_tronquees_a_chaque_octet() {
    let fake = rich_notebook();
    let entries = fake.entries();
    let content = fake.pages[1].bytes(fake.schema);
    let boundaries = record_boundaries(&content);
    for (i, (name, data)) in entries.iter().enumerate() {
        for cut in 0..data.len() {
            let mut e = entries.clone();
            e[i].1.truncate(cut);
            let r = read_all(&zip_entries(&e), Limits::default());
            if name.starts_with("notes/") && *data == content && !boundaries.contains(&cut) {
                assert!(r.is_err(), "{name} coupé à {cut} lu sans erreur");
            }
            if name == "schema.pb" {
                assert!(r.is_err(), "{name} coupé à {cut} lu sans erreur");
            }
            // Index des pages coupé : erreur, ou page signalée comme anomalie.
            if name == "index.notes.pb" && cut > 0 {
                assert!(
                    r.as_ref().map_or(true, |(nb, _)| !nb.anomalies.is_empty()),
                    "{name} coupé à {cut} lu sans erreur ni anomalie"
                );
            }
        }
    }
}

fn record_boundaries(data: &[u8]) -> Vec<usize> {
    let mut out = vec![0];
    for (i, rec) in crate::wire::records(data, "essai").unwrap().iter().enumerate() {
        let end = rec.as_ptr() as usize - data.as_ptr() as usize + rec.len();
        if i % 2 == 1 {
            out.push(end);
        }
    }
    out
}

#[test]
fn octets_abimes_au_hasard() {
    let fake = rich_notebook();
    let entries = fake.entries();
    let mut rng = Rng(0x5eed_1234_abcd_ef01);
    for _ in 0..3000 {
        let mut e = entries.clone();
        let i = rng.below(e.len());
        if e[i].1.is_empty() {
            continue;
        }
        for _ in 0..1 + rng.below(4) {
            let at = rng.below(e[i].1.len());
            e[i].1[at] = rng.next() as u8;
        }
        // Ni plantage, ni boucle sans fin, ni allocation démesurée.
        let _ = read_all(&zip_entries(&e), Limits::default());
    }
    let zip = fake.to_zip();
    for _ in 0..2000 {
        let mut z = zip.clone();
        let at = rng.below(z.len());
        z[at] = rng.next() as u8;
        let _ = read_all(&z, Limits::default());
    }
}

#[test]
fn longueurs_mensongeres() {
    // Enregistrement qui annonce 4 Gio dans une page de quelques octets.
    let mut fake = FakeNotebook::new("l");
    let mut entries = fake.entries();
    let content = format!("notes/{}", fake.pages[1].content_id());
    for (name, data) in entries.iter_mut() {
        if *name == content {
            let mut lie = Vec::new();
            crate::fabrique::put_varint(&mut lie, u32::MAX as u64);
            lie.extend(&data[..data.len().min(10)]);
            *data = lie;
        }
    }
    let mut r = open(&zip_entries(&entries)).unwrap();
    let nb = r.notebook().unwrap();
    assert!(matches!(r.page_content(&nb.pages[1]), Err(Error::Truncated { .. })));

    // Bloc bv4 qui annonce 4 Gio décompressés : refusé avant d'allouer.
    let id = uuid(0x4200);
    let mut blob = b"bv41".to_vec();
    blob.extend(u32::MAX.to_le_bytes());
    blob.extend(1u32.to_le_bytes());
    blob.push(0);
    blob.extend(b"bv4$");
    fake.pages[1].elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id).msg(2, stamp(1, 1)).varint(16, 24).0,
        body: Enc::new().msg(7, Enc::new().string(1, &id).bytes(2, &blob)).0,
    });
    // Tableau tpl qui annonce 4 milliards d'éléments.
    let id2 = uuid(0x4201);
    let mut d = 2u16.to_le_bytes().to_vec();
    d.extend(u32::MAX.to_le_bytes());
    let tpl = crate::fabrique::tpl_image(crate::page::STROKE_TPL, &d);
    fake.pages[1].elements.push(FakeElement::Raw {
        header: Enc::new().string(1, &id2).msg(2, stamp(1, 1)).varint(16, 24).0,
        body: Enc::new().msg(7, Enc::new().string(1, &id2).bytes(2, &bv4_lz4(&tpl))).0,
    });
    let (_, pages) = read_all(&fake.to_zip(), Limits::default()).unwrap();
    let codes: Vec<&str> = pages[1].errors.iter().map(|e| e.code).collect();
    assert_eq!(codes, ["goodnotes.tooLarge", "goodnotes.truncated"]);
}

#[test]
fn archive_piegee() {
    // Bombe : une page de 8 Mio de zéros (quelques Kio compressés) au-delà d'une limite de 1 Mio.
    let fake = FakeNotebook::new("b");
    let mut entries = fake.entries();
    let content = format!("notes/{}", fake.pages[1].content_id());
    for (name, data) in entries.iter_mut() {
        if *name == content {
            *data = vec![0; 8 << 20];
        }
    }
    let zip = zip_entries(&entries);
    assert!(zip.len() < 64 << 10);
    let limits = Limits {
        max_index_size: 1 << 20,
        ..Limits::default()
    };
    let mut r = NotebookReader::open_with(Cursor::new(zip), limits).unwrap();
    let nb = r.notebook().unwrap();
    assert!(matches!(r.page_content(&nb.pages[1]), Err(Error::TooLarge { .. })));

    // Taille déclarée mensongère dans le répertoire central : jamais lue au-delà de la limite.
    let mut zip = fake.to_zip();
    let name = b"schema.pb";
    let cd = zip
        .windows(4)
        .enumerate()
        .filter(|(_, w)| *w == b"PK\x01\x02")
        .map(|(i, _)| i)
        .find(|&i| &zip[i + 46..i + 46 + name.len()] == name)
        .unwrap();
    zip[cd + 24..cd + 28].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(open(&zip).is_err());

    // Trop d'entrées.
    let limits = Limits {
        max_entries: 5,
        ..Limits::default()
    };
    assert!(matches!(
        NotebookReader::open_with(Cursor::new(fake.to_zip()), limits).err(),
        Some(Error::TooLarge { .. })
    ));
}

#[test]
fn compression_brute_et_lz4_donnent_le_meme_resultat() {
    let mut a = rich_notebook();
    let (_, pa) = read_all(&a.to_zip(), Limits::default()).unwrap();
    a.pages[1].lz4 = false;
    let (_, pb) = read_all(&a.to_zip(), Limits::default()).unwrap();
    assert_eq!(pa, pb);
    assert_eq!(pa[1].strokes.len(), 4);
}

#[test]
fn compresseur_et_decompresseur_lz4() {
    let mut rng = Rng(42);
    for len in [0usize, 1, 5, 13, 100, 70_000, 200_000] {
        let data: Vec<u8> = (0..len)
            .map(|i| if i % 7 < 4 { (i % 13) as u8 } else { rng.next() as u8 })
            .collect();
        let packed = bv4_lz4(&data);
        assert_eq!(crate::bv4::decompress(&packed, 1 << 20).unwrap(), data, "{len}");
    }
}

#[test]
fn identifiants_fabriques_distincts() {
    let ids: std::collections::HashSet<String> = (0..1000).map(uuid).collect();
    assert_eq!(ids.len(), 1000);
    assert!(FakePage::new(1, "a").content_id().ends_with('1'));
}

#[test]
fn nature_des_traces() {
    assert_eq!(Tool::of(1, false, false), Tool::Pen);
    assert_eq!(Tool::of(0, true, false), Tool::Highlighter);
    assert_eq!(Tool::of(0, false, true), Tool::Shape);
    assert_eq!(Tool::of(5, false, false), Tool::Other(5));
    assert_eq!(Tool::of(0, false, false), Tool::Other(0));
}
