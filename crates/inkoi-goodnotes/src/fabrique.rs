//! Fabricant de carnets d'essai : un carnet GoodNotes minimal, écrit octet par octet d'après le
//! format établi (docs/formats/goodnotes.md). Aucun carnet réel ne peut entrer dans le dépôt :
//! les essais de ce lecteur, et ceux des imports (#559 à #561, option `fabrique`), ne lisent que
//! ce qu'il fabrique.
//!
//! [`FakeNotebook::entries`] rend les entrées de l'archive une à une, pour que les essais de
//! robustesse puissent en abîmer une avant [`zip_entries`].

use std::collections::HashMap;
use std::io::{Cursor, Write};

use crate::notebook::content_id;
use crate::page::{SHAPE_TPL, STROKE_TPL};

/// Encodeur protobuf minimal.
#[derive(Debug, Clone, Default)]
pub struct Enc(pub Vec<u8>);

impl Enc {
    pub fn new() -> Self {
        Enc(Vec::new())
    }

    fn key(&mut self, num: u32, wire: u8) {
        put_varint(&mut self.0, (u64::from(num) << 3) | u64::from(wire));
    }

    pub fn varint(mut self, num: u32, v: u64) -> Self {
        self.key(num, 0);
        put_varint(&mut self.0, v);
        self
    }

    pub fn bytes(mut self, num: u32, b: &[u8]) -> Self {
        self.key(num, 2);
        put_varint(&mut self.0, b.len() as u64);
        self.0.extend_from_slice(b);
        self
    }

    pub fn string(self, num: u32, s: &str) -> Self {
        self.bytes(num, s.as_bytes())
    }

    pub fn msg(self, num: u32, m: Enc) -> Self {
        self.bytes(num, &m.0)
    }

    pub fn f32(mut self, num: u32, v: f32) -> Self {
        self.key(num, 5);
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }

    pub fn f64(mut self, num: u32, v: f64) -> Self {
        self.key(num, 1);
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
}

pub fn put_varint(out: &mut Vec<u8>, mut v: u64) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            return;
        }
        out.push(b | 0x80);
    }
}

/// Enregistrement préfixé par sa longueur.
pub fn push_record(out: &mut Vec<u8>, rec: &[u8]) {
    put_varint(out, rec.len() as u64);
    out.extend_from_slice(rec);
}

/// Flux bv4 non compressé (`bv4-`).
pub fn bv4_stored(data: &[u8]) -> Vec<u8> {
    let mut v = b"bv4-".to_vec();
    v.extend((data.len() as u32).to_le_bytes());
    v.extend(data);
    v.extend(b"bv4$");
    v
}

/// Flux bv4 compressé en LZ4 (`bv41`), par blocs de 64 Kio comme Apple.
pub fn bv4_lz4(data: &[u8]) -> Vec<u8> {
    let mut v = Vec::new();
    for chunk in data.chunks(1 << 16) {
        let block = lz4_compress(chunk);
        v.extend(b"bv41");
        v.extend((chunk.len() as u32).to_le_bytes());
        v.extend((block.len() as u32).to_le_bytes());
        v.extend(block);
    }
    v.extend(b"bv4$");
    v
}

/// Compresseur LZ4 glouton (format « block ») : de vraies références arrière pour exercer le
/// décodeur, sans chercher le meilleur taux.
pub fn lz4_compress(src: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut table: HashMap<[u8; 4], usize> = HashMap::new();
    let (mut anchor, mut i) = (0, 0);
    let end = src.len().saturating_sub(12);
    while i < end {
        let key = [src[i], src[i + 1], src[i + 2], src[i + 3]];
        if let Some(&cand) = table.get(&key) {
            if i - cand <= 65_535 {
                let mut len = 4;
                while i + len < src.len() - 5 && src[cand + len] == src[i + len] {
                    len += 1;
                }
                emit(&mut out, &src[anchor..i], Some((i - cand, len)));
                i += len;
                anchor = i;
                continue;
            }
        }
        table.insert(key, i);
        i += 1;
    }
    emit(&mut out, &src[anchor..], None);
    out
}

fn emit(out: &mut Vec<u8>, lit: &[u8], m: Option<(usize, usize)>) {
    let ml = m.map_or(0, |(_, len)| len - 4);
    out.push(((lit.len().min(15) as u8) << 4) | ml.min(15) as u8);
    if lit.len() >= 15 {
        put_long(out, lit.len() - 15);
    }
    out.extend_from_slice(lit);
    if let Some((off, _)) = m {
        out.extend((off as u16).to_le_bytes());
        if ml >= 15 {
            put_long(out, ml - 15);
        }
    }
}

fn put_long(out: &mut Vec<u8>, mut n: usize) {
    while n >= 255 {
        out.push(255);
        n -= 255;
    }
    out.push(n as u8);
}

/// Image « tpl » d'après sa chaîne de format et ses valeurs déjà encodées.
pub fn tpl_image(format: &str, data: &[u8]) -> Vec<u8> {
    let mut v = b"tpl\0\0\0\0\0".to_vec();
    v.extend(format.as_bytes());
    v.push(0);
    v.extend(data);
    let n = v.len() as u32;
    v[4..8].copy_from_slice(&n.to_le_bytes());
    v
}

fn u16s(out: &mut Vec<u8>, vals: &[u16]) {
    out.extend((vals.len() as u32).to_le_bytes());
    for v in vals {
        out.extend(v.to_le_bytes());
    }
}

fn f32s(out: &mut Vec<u8>, vals: &[f32]) {
    out.extend((vals.len() as u32).to_le_bytes());
    for v in vals {
        out.extend(v.to_bits().to_le_bytes());
    }
}

/// Géométrie d'un tracé : un départ puis une courbe par point suivant (contrôle au milieu), et
/// un contour cohérent (départ, cubique, arc, cubique, arc par courbe). `points` : (x, y,
/// largeur).
pub fn stroke_tpl(points: &[(f32, f32, f32)]) -> Vec<u8> {
    let mut kinds = vec![];
    let (mut starts, mut curves) = (vec![], vec![]);
    let (mut counts, mut codes) = (vec![], vec![]);
    let (mut moves, mut cubics, mut arcs, mut flags) = (vec![], vec![], vec![], vec![]);
    if let Some(&(x, y, w)) = points.first() {
        kinds.push(4);
        starts.extend([x, y, w, 0.0]);
    }
    for pair in points.windows(2) {
        let ((x0, y0, w0), (x1, y1, w1)) = (pair[0], pair[1]);
        let (cx, cy, cw) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0, (w0 + w1) / 2.0);
        kinds.push(5);
        curves.extend([cx, cy, cw, x1, y1, w1, 0.0, 0.0, 0.6]);
        let (r0, r1) = (0.6 * w0, 0.6 * w1);
        counts.push(5);
        codes.extend([0u16, 2, 6, 2, 6]);
        moves.extend([x0, y0 - r0]);
        cubics.extend([x0, y0 - r0, x1, y1 - r1, x1, y1 - r1]);
        arcs.extend([x1, y1, r1, w1, -1.57, 1.57, 0.0]);
        cubics.extend([x1, y1 + r1, x0, y0 + r0, x0, y0 + r0]);
        arcs.extend([x0, y0, r0, w0, 1.57, 4.71, 0.0]);
        flags.extend([1u16, 1]);
    }
    let mut d = 2u16.to_le_bytes().to_vec();
    u16s(&mut d, &kinds);
    f32s(&mut d, &starts);
    f32s(&mut d, &curves);
    u16s(&mut d, &counts);
    u16s(&mut d, &codes);
    f32s(&mut d, &moves);
    f32s(&mut d, &[]);
    f32s(&mut d, &cubics);
    f32s(&mut d, &arcs);
    u16s(&mut d, &flags);
    tpl_image(STROKE_TPL, &d)
}

/// Géométrie de tracé réglée à la main (contour vide), pour les essais de robustesse : version,
/// types des morceaux, départs (4 réels chacun) et courbes (9 réels chacune), sans contrôle.
pub fn stroke_tpl_parts(version: u16, kinds: &[u16], starts: &[f32], curves: &[f32]) -> Vec<u8> {
    let mut d = version.to_le_bytes().to_vec();
    u16s(&mut d, kinds);
    f32s(&mut d, starts);
    f32s(&mut d, curves);
    // Contour vide : nombres de commandes et commandes (u16), départs, [7], cubiques, arcs
    // (réels), drapeaux (u16).
    for _ in 0..2 {
        u16s(&mut d, &[]);
    }
    for _ in 0..4 {
        f32s(&mut d, &[]);
    }
    u16s(&mut d, &[]);
    tpl_image(STROKE_TPL, &d)
}

/// Géométrie vide d'une forme (son tracé est dans le champ 9).
pub fn shape_tpl() -> Vec<u8> {
    let mut d = 2u16.to_le_bytes().to_vec();
    d.extend(0u32.to_le_bytes());
    for _ in 0..3 {
        d.extend(0u32.to_le_bytes());
    }
    d.extend(1u16.to_le_bytes());
    d.extend(0u32.to_le_bytes());
    tpl_image(SHAPE_TPL, &d)
}

/// Identifiant déterministe au format de GoodNotes.
pub fn uuid(n: u64) -> String {
    // Dernier chiffre à 0 : l'identifiant du contenu (dernier octet + 1) ne déborde jamais.
    format!(
        "{:08X}-0000-4000-8000-{:012X}",
        (n >> 32) as u32,
        (n & 0xffff_ffff) << 4
    )
}

pub fn stamp(counter: u64, actor: u64) -> Enc {
    Enc::new().varint(1, counter).varint(2, actor)
}

pub fn color(r: f32, g: f32, b: f32, a: f32) -> Enc {
    let mut e = Enc::new();
    for (n, v) in [(1, r), (2, g), (3, b), (4, a)] {
        if v != 0.0 {
            e = e.f32(n, v);
        }
    }
    e
}

pub fn rect(x: f32, y: f32, w: f32, h: f32) -> Enc {
    Enc::new()
        .msg(1, Enc::new().f32(1, x).f32(2, y))
        .msg(2, Enc::new().f32(1, w).f32(2, h))
}

#[derive(Debug, Clone)]
pub enum FakeElement {
    Stroke {
        id: String,
        points: Vec<(f32, f32, f32)>,
        tool: u64,
        rgba: [f32; 4],
        z: u64,
        stamp: u64,
        deleted: bool,
    },
    /// Forme reconnue : un rectangle (polygone de quatre sommets).
    Shape {
        id: String,
        rect: [f32; 4],
    },
    Text {
        id: String,
        frame: [f32; 4],
        rtf: String,
    },
    Image {
        id: String,
        attachment: String,
        frame: [f32; 4],
    },
    /// Élément écrit tel quel : en-tête et corps (le champ du corps dit le type).
    Raw {
        header: Vec<u8>,
        body: Vec<u8>,
    },
}

impl FakeElement {
    pub fn stroke(id: u64, points: Vec<(f32, f32, f32)>) -> Self {
        FakeElement::Stroke {
            id: uuid(id),
            points,
            tool: 1,
            rgba: [0.0, 0.0, 0.0, 1.0],
            z: id,
            stamp: 1,
            deleted: false,
        }
    }
}

#[derive(Debug, Clone)]
pub struct FakePage {
    pub id: String,
    pub sort_key: String,
    pub size: (f32, f32),
    /// Fond : identifiant de la pièce jointe et page du PDF.
    pub background: Option<(String, u64)>,
    pub elements: Vec<FakeElement>,
    /// Compression des éléments : LZ4 (`bv41`) ou blocs bruts (`bv4-`).
    pub lz4: bool,
}

impl FakePage {
    pub fn new(n: u64, sort_key: &str) -> Self {
        FakePage {
            id: uuid(0x1000 + n),
            sort_key: sort_key.into(),
            size: (1091.3466, 1543.4645),
            background: None,
            elements: Vec::new(),
            lz4: true,
        }
    }

    pub fn content_id(&self) -> String {
        content_id(&self.id).expect("identifiant fabriqué")
    }

    /// Octets du fichier `notes/<id>`.
    pub fn bytes(&self, schema: u64) -> Vec<u8> {
        let mut out = Vec::new();
        let pack = |b: &[u8]| if self.lz4 { bv4_lz4(b) } else { bv4_stored(b) };
        for (seq, el) in self.elements.iter().enumerate() {
            let (header, body) = match el {
                FakeElement::Stroke {
                    id,
                    points,
                    tool,
                    rgba,
                    z,
                    stamp: st,
                    deleted,
                } => {
                    let geometry = if *deleted {
                        tpl_image(STROKE_TPL, &{
                            let mut d = 1u16.to_le_bytes().to_vec();
                            for _ in 0..10 {
                                d.extend(0u32.to_le_bytes());
                            }
                            d
                        })
                    } else {
                        stroke_tpl(points)
                    };
                    let mut b = Enc::new()
                        .string(1, id)
                        .bytes(2, &pack(&geometry))
                        .varint(3, *tool)
                        .msg(4, color(rgba[0], rgba[1], rgba[2], rgba[3]))
                        .bytes(6, &[])
                        .msg(7, Enc::new().msg(1, stamp(*z, 7)))
                        .bytes(9, &[])
                        .msg(15, stamp(*st, 99));
                    if *deleted {
                        b = b.varint(14, 1);
                    }
                    b = b.bytes(20, &[]).varint(21, schema);
                    let mut h = Enc::new().string(1, id).msg(2, stamp(*st, 99));
                    if *deleted {
                        h = h.varint(3, 1);
                    }
                    h = h.varint(8, 42).varint(9, seq as u64).varint(16, schema);
                    (h, Enc::new().msg(7, b))
                }
                FakeElement::Shape { id, rect: r } => {
                    let mut poly = Enc::new();
                    for (x, y) in [
                        (r[0], r[1]),
                        (r[0] + r[2], r[1]),
                        (r[0] + r[2], r[1] + r[3]),
                        (r[0], r[1] + r[3]),
                    ] {
                        poly = poly.msg(1, Enc::new().f32(1, x).f32(2, y));
                    }
                    let b = Enc::new()
                        .string(1, id)
                        .bytes(2, &pack(&shape_tpl()))
                        .msg(4, color(0.0, 0.0, 0.0, 1.0))
                        .bytes(6, &[])
                        .msg(7, Enc::new().msg(1, stamp(seq as u64, 7)))
                        .msg(9, Enc::new().msg(1, poly).msg(5, Enc::new().varint(2, 1)).f32(15, 1.5))
                        .msg(15, stamp(1, 99))
                        .varint(21, schema);
                    let h = Enc::new()
                        .string(1, id)
                        .msg(2, stamp(1, 99))
                        .varint(8, 42)
                        .varint(16, schema);
                    (h, Enc::new().msg(7, b))
                }
                FakeElement::Text { id, frame: f, rtf } => {
                    let b = Enc::new()
                        .string(1, id)
                        .msg(2, rect(f[0], f[1], f[2], f[3]))
                        .msg(3, rect(f[0] + 5.0, f[1] + 5.0, f[2] - 10.0, f[3] - 10.0))
                        .msg(4, Enc::new().f32(1, 1.0).f32(4, 1.0))
                        .msg(5, Enc::new().msg(1, stamp(seq as u64, 7)))
                        .bytes(6, rtf.as_bytes())
                        .msg(9, color(1.0, 1.0, 1.0, 0.0))
                        .msg(15, stamp(1, 99))
                        .varint(27, schema);
                    let h = Enc::new()
                        .string(1, id)
                        .msg(2, stamp(1, 99))
                        .varint(8, 42)
                        .varint(16, schema);
                    (h, Enc::new().msg(8, b))
                }
                FakeElement::Image {
                    id,
                    attachment,
                    frame: f,
                } => {
                    let b = Enc::new()
                        .string(1, id)
                        .msg(2, rect(f[0], f[1], f[2], f[3]))
                        .msg(3, rect(f[0] + f[2] / 2.0, f[1] + f[3] / 2.0, f[2], f[3]))
                        .string(4, attachment)
                        .msg(5, Enc::new().msg(1, Enc::new().varint(2, 5).varint(3, seq as u64)))
                        .varint(6, 2)
                        .msg(15, stamp(1, 99))
                        .varint(18, schema);
                    let h = Enc::new()
                        .string(1, id)
                        .msg(2, stamp(1, 99))
                        .string(4, attachment)
                        .varint(8, 42)
                        .varint(16, schema);
                    (h, Enc::new().msg(1, b))
                }
                FakeElement::Raw { header, body } => (Enc(header.clone()), Enc(body.clone())),
            };
            push_record(&mut out, &header.0);
            push_record(&mut out, &body.0);
        }
        out
    }
}

#[derive(Debug, Clone)]
pub struct FakeNotebook {
    pub id: String,
    pub title: String,
    pub schema: u64,
    pub pages: Vec<FakePage>,
    /// Pièces jointes : identifiant et octets.
    pub attachments: Vec<(String, Vec<u8>)>,
    /// Évènements supplémentaires (enregistrements déjà encodés).
    pub extra_events: Vec<Vec<u8>>,
}

impl FakeNotebook {
    /// Carnet de deux pages : une couverture vide, puis une page avec un tracé.
    pub fn new(title: &str) -> Self {
        let cover = FakePage::new(1, "a1");
        let mut page = FakePage::new(2, "a2");
        page.elements.push(FakeElement::stroke(
            0x2000,
            vec![(100.0, 100.0, 1.0), (150.0, 120.0, 1.5), (200.0, 100.0, 1.0)],
        ));
        FakeNotebook {
            id: uuid(0x10),
            title: title.into(),
            schema: 24,
            pages: vec![cover, page],
            attachments: Vec::new(),
            extra_events: Vec::new(),
        }
    }

    /// Ajoute un PDF joint (contenu fourni par l'essai) et en fait le fond de la page `page`.
    pub fn with_background(mut self, page: usize, pdf: Vec<u8>, pdf_page: u64) -> Self {
        let id = uuid(0x9000 + self.attachments.len() as u64);
        self.attachments.push((id.clone(), pdf));
        self.pages[page].background = Some((id, pdf_page));
        self
    }

    /// Identifiant du papier de la page `i` (évènement 2).
    pub fn paper_id(i: usize) -> String {
        uuid(0x5000 + i as u64)
    }

    /// Ajoute un renommage (évènement 31) de version `counter`.
    pub fn rename(&mut self, title: &str, counter: u64) {
        let mut ev = Vec::new();
        push_record(
            &mut ev,
            &Enc::new()
                .string(1, &self.id)
                .msg(
                    31,
                    Enc::new()
                        .string(1, &self.id)
                        .msg(2, Enc::new().string(1, title).msg(2, stamp(counter, 3)))
                        .f64(10, 1.76e12),
                )
                .0,
        );
        self.extra_events.push(ev);
    }

    /// Donne à la page `page` le papier de la page `paper_of` (évènement 3), version `counter`.
    pub fn change_paper(&mut self, page: usize, paper_of: usize, counter: u64) {
        let id = self.pages[page].id.clone();
        let mut ev = Vec::new();
        push_record(
            &mut ev,
            &Enc::new()
                .string(1, &id)
                .msg(
                    3,
                    Enc::new().string(1, &self.id).string(2, &id).msg(
                        3,
                        Enc::new()
                            .string(1, &Self::paper_id(paper_of))
                            .msg(2, stamp(counter, 5)),
                    ),
                )
                .0,
        );
        self.extra_events.push(ev);
    }

    pub fn events(&self) -> Vec<u8> {
        let mut out = Vec::new();
        let doc = &self.id;
        let t = 1.75e12;
        let ev = |out: &mut Vec<u8>, target: &str, num: u32, e: Enc| {
            push_record(out, &Enc::new().string(1, target).msg(num, e).0);
        };
        ev(
            &mut out,
            doc,
            30,
            Enc::new()
                .string(1, doc)
                .msg(2, Enc::new().string(1, &self.title).msg(2, stamp(1, 3)))
                .string(9, "fr_FR")
                .f64(10, t)
                .varint(20, self.schema),
        );
        for (id, bytes) in &self.attachments {
            ev(
                &mut out,
                id,
                6,
                Enc::new()
                    .string(1, id)
                    .string(2, id)
                    .varint(5, bytes.len() as u64)
                    .string(6, doc)
                    .f64(10, t),
            );
        }
        for (i, p) in self.pages.iter().enumerate() {
            let paper = Self::paper_id(i);
            let mut e = Enc::new().string(1, doc).string(2, &paper);
            if let Some((att, n)) = &p.background {
                e = e.string(4, att).varint(5, *n);
            }
            e = e
                .msg(8, Enc::new().f32(1, p.size.0).f32(2, p.size.1))
                .string(9, "00000000-0000-4000-8000-000000000000_a4_1_2 - White")
                .f64(10, t + i as f64);
            ev(&mut out, &paper, 2, e);
            ev(
                &mut out,
                &p.id,
                54,
                Enc::new()
                    .string(1, doc)
                    .string(2, &p.id)
                    .msg(3, Enc::new().string(1, &paper).msg(2, stamp(1, 5)))
                    .msg(4, Enc::new().string(1, &p.sort_key).msg(2, stamp(1, 6)))
                    .f64(10, t + i as f64),
            );
        }
        for e in &self.extra_events {
            out.extend(e);
        }
        out
    }

    /// Entrées de l'archive, dans l'ordre où GoodNotes les écrit.
    pub fn entries(&self) -> Vec<(String, Vec<u8>)> {
        let mut out = Vec::new();
        for (id, bytes) in &self.attachments {
            out.push((format!("attachments/{id}"), bytes.clone()));
        }
        out.push(("document.info.pb".into(), Vec::new()));
        let mut idx = Vec::new();
        for (id, _) in &self.attachments {
            push_record(
                &mut idx,
                &Enc::new().string(1, id).string(2, &format!("attachments/{id}")).0,
            );
        }
        out.push(("index.attachments.pb".into(), idx));
        out.push(("index.events.pb".into(), self.events()));
        let mut idx = Vec::new();
        for p in &self.pages {
            let c = p.content_id();
            push_record(&mut idx, &Enc::new().string(1, &c).string(2, &format!("notes/{c}")).0);
        }
        out.push(("index.notes.pb".into(), idx));
        out.push(("index.search.pb".into(), Vec::new()));
        for p in &self.pages {
            out.push((format!("notes/{}", p.content_id()), p.bytes(self.schema)));
        }
        out.push(("schema.pb".into(), Enc::new().varint(1, self.schema).0));
        out.push(("thumbnail.jpg".into(), b"\xff\xd8\xff\xe0".to_vec()));
        out
    }

    pub fn to_zip(&self) -> Vec<u8> {
        zip_entries(&self.entries())
    }
}

/// Archive ZIP (deflate) des entrées données.
pub fn zip_entries(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in entries {
        w.start_file(name.as_str(), opts).expect("entrée");
        w.write_all(data).expect("écriture");
    }
    w.finish().expect("archive").into_inner()
}

/// Sauvegarde d'essai (le ZIP que GoodNotes écrit) : `.goodnotesmeta`, puis des carnets rangés
/// par chemin, puis des entrées écrites telles quelles (pour les essais de robustesse : entrée
/// en double, chemin piégé, fichier de macOS).
#[derive(Debug, Clone, Default)]
pub struct FakeBackup {
    /// Contenu de `.goodnotesmeta` ; `None` : pas de fichier.
    pub meta: Option<Vec<u8>>,
    /// Carnets : chemin dans la sauvegarde (`Dossier/Nom.goodnotes`) et octets du carnet.
    pub notebooks: Vec<(String, Vec<u8>)>,
    pub extra: Vec<(String, Vec<u8>)>,
}

impl FakeBackup {
    pub fn new() -> Self {
        FakeBackup::default()
    }

    /// `.goodnotesmeta` d'après des dossiers : chemin, symbole et couleur.
    pub fn with_folders(mut self, folders: &[(&str, Option<&str>, Option<&str>)]) -> Self {
        let items: Vec<serde_json::Value> = folders
            .iter()
            .map(|(path, symbol, color)| serde_json::json!({ "path": path, "symbol": symbol, "color": color }))
            .collect();
        self.meta =
            Some(serde_json::to_vec(&serde_json::json!({ "items": items, "compatibilityVersion": 1 })).expect("json"));
        self
    }

    pub fn with_notebook(mut self, path: &str, notebook: &FakeNotebook) -> Self {
        self.notebooks.push((path.into(), notebook.to_zip()));
        self
    }

    pub fn entries(&self) -> Vec<(String, Vec<u8>)> {
        let mut out = Vec::new();
        if let Some(meta) = &self.meta {
            out.push((".goodnotesmeta".into(), meta.clone()));
        }
        out.extend(self.notebooks.iter().cloned());
        out.extend(self.extra.iter().cloned());
        out
    }

    pub fn to_zip(&self) -> Vec<u8> {
        zip_entries(&self.entries())
    }

    /// Écrit la sauvegarde dans `out` entrée par entrée, sans la garder entière en mémoire (une
    /// sauvegarde fabriquée aux dimensions de celle de l'auteur dépasse 100 Mo). Les carnets y
    /// sont rangés sans recompression, comme GoodNotes (ce sont déjà des ZIP compressés).
    pub fn write_to<W: Write + std::io::Seek>(&self, out: W) -> std::io::Result<W> {
        let mut w = zip::ZipWriter::new(out);
        let stored = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored)
            .large_file(true);
        let deflated = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let io = |e: zip::result::ZipError| std::io::Error::other(e.to_string());
        if let Some(meta) = &self.meta {
            w.start_file(".goodnotesmeta", deflated).map_err(io)?;
            w.write_all(meta)?;
        }
        for (name, data) in &self.notebooks {
            w.start_file(name.as_str(), stored).map_err(io)?;
            w.write_all(data)?;
        }
        for (name, data) in &self.extra {
            w.start_file(name.as_str(), deflated).map_err(io)?;
            w.write_all(data)?;
        }
        w.finish().map_err(io)
    }
}

/// Faux PDF de `size` octets : l'en-tête d'un PDF, puis des octets qui ne se compressent pas
/// (générateur pseudo-aléatoire déterministe, `seed`) : un fond de 120 Mo pèse 120 Mo dans le
/// carnet, comme un vrai PDF déjà compressé. Aucun lecteur de PDF ne l'ouvrirait : l'import n'en
/// lit que l'en-tête et le contenu, pour l'empreinte.
pub fn fake_pdf(size: usize, seed: u64) -> Vec<u8> {
    let mut out = b"%PDF-1.7\n".to_vec();
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    while out.len() < size {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        out.extend_from_slice(&x.to_le_bytes());
    }
    out.truncate(size.max(9));
    out
}
