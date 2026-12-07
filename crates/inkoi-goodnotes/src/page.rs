//! Une page (`notes/<id>`) : suite d'enregistrements par paires, un en-tête puis un corps.
//!
//! En-tête : 1 identifiant, 2 version (`Stamp`), 3 supprimé, 4 pièce jointe (images),
//! 8 empreinte du carnet, 9 et 14 compteurs, 16 version du format.
//! Corps : un seul champ, dont le numéro dit le type (7 tracé, 8 zone de texte, 1 image).

use std::collections::HashMap;

use crate::error::{Error, Result};
use crate::wire::{self, Msg, Value};
use crate::{
    bv4, rtf, tpl, ElementError, Limits, OutlineCommand, PageContent, PageImage, Point, QuadCurve, Rect, Rgba, Shape,
    Stamp, Stroke, StrokePart, StrokePoint, TextBox, Tool, UnknownElement, ZOrder, SCHEMA_MAX,
};

const CTX: &str = "page";

/// Format « tpl » d'un tracé (géométrie et contour).
pub(crate) const STROKE_TPL: &str = "vA(v)A(u)A(u)A(v)A(v)A(u)A(u)A(u)A(u)A(v)";
/// Format « tpl » d'une forme reconnue (sa géométrie est dans le champ 9).
pub(crate) const SHAPE_TPL: &str = "vuA(v)A(S(uu))A(S(uuuu))vA(f)";

struct Entry<'a> {
    id: String,
    stamp: Stamp,
    deleted: bool,
    schema: u64,
    kind: u32,
    body: &'a [u8],
}

pub(crate) fn read(data: &[u8], limits: &Limits) -> Result<PageContent> {
    let records = wire::records(data, CTX)?;
    if records.len() % 2 != 0 {
        return Err(Error::Truncated {
            context: "page : en-tête sans corps",
        });
    }
    // Journal : la dernière version de chaque élément l'emporte (plus grande version ; à
    // égalité, la plus loin dans le fichier).
    let mut latest: HashMap<String, Entry> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    let mut superseded = 0;
    let mut out = PageContent::default();
    for pair in records.chunks(2) {
        // Un élément faux mais délimité (son enregistrement a une longueur juste) ne fait pas
        // tomber la page : il est rendu dans `errors`, avec son identifiant s'il se lit.
        let entry = match entry(pair[0], pair[1]) {
            Ok(entry) => entry,
            Err(err) => {
                out.errors.push(ElementError {
                    id: header_id(pair[0]),
                    code: err.code(),
                    message: err.to_string(),
                });
                continue;
            }
        };
        match latest.get(&entry.id) {
            Some(prev) => {
                superseded += 1;
                if entry.stamp >= prev.stamp {
                    latest.insert(entry.id.clone(), entry);
                }
            }
            None => {
                order.push(entry.id.clone());
                latest.insert(entry.id.clone(), entry);
            }
        }
    }

    out.superseded = superseded;
    // Travail total de la page : la somme des éléments décompressés est bornée.
    let mut budget = limits.max_page_decompressed;
    for id in order {
        let e = &latest[&id];
        if e.deleted {
            out.deleted += 1;
            continue;
        }
        if e.schema > SCHEMA_MAX {
            out.unknown.push(UnknownElement {
                id: e.id.clone(),
                kind: e.kind,
                reason: format!("version {}", e.schema),
            });
            continue;
        }
        let result = match e.kind {
            7 => stroke(e, limits, &mut budget).map(|s| s.map(Element::Stroke)),
            8 => text(e, limits, &mut budget).map(|t| Some(Element::Text(t))),
            1 => image(e).map(|i| Some(Element::Image(i))),
            _ => Ok(None),
        };
        match result {
            Ok(Some(Element::Stroke(s))) => out.strokes.push(s),
            Ok(Some(Element::Text(t))) => out.texts.push(t),
            Ok(Some(Element::Image(i))) => out.images.push(i),
            Ok(None) => out.unknown.push(UnknownElement {
                id: e.id.clone(),
                kind: e.kind,
                reason: if e.kind == 7 {
                    "géométrie de tracé inconnue".into()
                } else {
                    format!("type d'élément {}", e.kind)
                },
            }),
            Err(Error::Unsupported { detail, .. }) => out.unknown.push(UnknownElement {
                id: e.id.clone(),
                kind: e.kind,
                reason: detail,
            }),
            Err(err) => out.errors.push(ElementError {
                id: e.id.clone(),
                code: err.code(),
                message: err.to_string(),
            }),
        }
    }
    out.strokes.sort_by(|a, b| a.z.cmp(&b.z));
    out.texts.sort_by(|a, b| a.z.cmp(&b.z));
    out.images.sort_by(|a, b| a.z.cmp(&b.z));
    Ok(out)
}

/// Identifiant d'un en-tête, s'il se lit (pour nommer un élément en erreur).
fn header_id(header: &[u8]) -> String {
    Msg::parse(header, "en-tête d'élément")
        .ok()
        .and_then(|h| h.bytes(1, "en-tête d'élément").ok().flatten())
        .and_then(|b| wire::uuid(b, "en-tête d'élément").ok())
        .unwrap_or_default()
}

/// Décompresse un bloc bv4 dans la limite d'un élément et du reste du budget de la page.
fn unpack(blob: &[u8], limits: &Limits, budget: &mut u64) -> Result<Vec<u8>> {
    let raw = if bv4::is_bv4(blob) {
        let limit = (limits.max_element_size as u64).min(*budget) as usize;
        bv4::decompress(blob, limit)?
    } else {
        blob.to_vec()
    };
    if raw.len() as u64 > *budget {
        return Err(Error::TooLarge {
            context: "page décompressée",
            size: raw.len() as u64,
            limit: *budget,
        });
    }
    *budget -= raw.len() as u64;
    Ok(raw)
}

enum Element {
    Stroke(Stroke),
    Text(TextBox),
    Image(PageImage),
}

fn entry<'a>(header: &'a [u8], body: &'a [u8]) -> Result<Entry<'a>> {
    let h = Msg::parse(header, "en-tête d'élément")?;
    let id = wire::uuid(
        h.bytes(1, "en-tête d'élément")?
            .ok_or_else(|| Error::malformed("en-tête d'élément", "identifiant absent"))?,
        "en-tête d'élément",
    )?;
    let stamp = stamp(h.msg(2, "en-tête d'élément")?.as_ref())?;
    let schema = h.varint(16, "en-tête d'élément")?.unwrap_or(0);
    let deleted_h = h.varint(3, "en-tête d'élément")?.unwrap_or(0) == 1;

    let b = Msg::parse(body, "corps d'élément")?;
    if b.fields.len() != 1 {
        return Err(Error::malformed(
            "corps d'élément",
            format!("{} champs au lieu d'un", b.fields.len()),
        ));
    }
    let field = b.fields[0];
    let Value::Bytes(inner) = field.value else {
        return Err(Error::malformed("corps d'élément", "message attendu"));
    };
    let m = Msg::parse(inner, "corps d'élément")?;
    let body_id = m
        .bytes(1, "corps d'élément")?
        .map(|b| wire::uuid(b, "corps d'élément"))
        .transpose()?;
    if body_id.as_deref() != Some(id.as_str()) {
        return Err(Error::malformed(
            "corps d'élément",
            "l'identifiant ne correspond pas à l'en-tête",
        ));
    }
    let deleted_b = m.varint(14, "corps d'élément")?.unwrap_or(0) == 1;
    Ok(Entry {
        id,
        stamp,
        deleted: deleted_h || deleted_b,
        schema,
        kind: field.num,
        body: inner,
    })
}

pub(crate) fn stamp(m: Option<&Msg>) -> Result<Stamp> {
    let Some(m) = m else {
        return Ok(Stamp::default());
    };
    Ok(Stamp {
        counter: m.varint(1, "version")?.unwrap_or(0),
        actor: m.varint(2, "version")?.unwrap_or(0),
    })
}

fn zorder(m: Option<Msg>) -> Result<ZOrder> {
    let mut out = Vec::new();
    if let Some(m) = m {
        for v in m.all(1) {
            let Value::Bytes(b) = v else {
                return Err(Error::malformed("ordre d'empilement", "message attendu"));
            };
            let id = Msg::parse(b, "ordre d'empilement")?;
            out.push((
                id.varint(1, "ordre d'empilement")?.unwrap_or(0),
                id.varint(2, "ordre d'empilement")?.unwrap_or(0),
                id.varint(3, "ordre d'empilement")?.unwrap_or(0),
            ));
        }
    }
    Ok(ZOrder(out))
}

pub(crate) fn rgba(m: Option<Msg>) -> Result<Option<Rgba>> {
    let Some(m) = m else { return Ok(None) };
    let c = "couleur";
    Ok(Some(Rgba {
        r: m.f32(1, c)?.unwrap_or(0.0),
        g: m.f32(2, c)?.unwrap_or(0.0),
        b: m.f32(3, c)?.unwrap_or(0.0),
        a: m.f32(4, c)?.unwrap_or(0.0),
    }))
}

fn point(m: Option<Msg>) -> Result<Point> {
    let Some(m) = m else {
        return Ok(Point { x: 0.0, y: 0.0 });
    };
    Ok(Point {
        x: m.f32(1, "point")?.unwrap_or(0.0),
        y: m.f32(2, "point")?.unwrap_or(0.0),
    })
}

/// Rectangle : 1 origine, 2 taille (et 3 rotation pour une image, lue à part).
fn rect(m: Option<&Msg>) -> Result<Rect> {
    let Some(m) = m else {
        return Err(Error::malformed("cadre", "absent"));
    };
    let o = point(m.msg(1, "cadre")?)?;
    let s = point(m.msg(2, "cadre")?)?;
    Ok(Rect {
        x: o.x,
        y: o.y,
        width: s.x,
        height: s.y,
    })
}

fn stroke(e: &Entry, limits: &Limits, budget: &mut u64) -> Result<Option<Stroke>> {
    let c = "tracé";
    let m = Msg::parse(e.body, c)?;
    let tool_code = m.varint(3, c)?.unwrap_or(0);
    let color = rgba(m.msg(4, c)?)?.unwrap_or(Rgba {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 0.0,
    });
    let z = zorder(m.msg(7, c)?)?;
    let geometry = m.msg(9, c)?;
    let (shape, shape_width) = match &geometry {
        Some(g) if !g.fields.is_empty() => (shape(g)?, g.f32(15, c)?),
        _ => (None, None),
    };
    let blob = m.bytes(2, c)?.ok_or_else(|| Error::malformed(c, "géométrie absente"))?;
    let raw = unpack(blob, limits, budget)?;
    // Le format est vérifié avant de décoder la moindre valeur : seuls ceux du tracé et de la
    // forme sont lus (une image d'une autre forme ne coûte rien de plus que ses octets).
    let format = tpl::format(&raw)?;
    let shape_ok = format == SHAPE_TPL && shape.is_some();
    if format != STROKE_TPL && !shape_ok {
        return Err(Error::Unsupported {
            context: c,
            detail: format!("image tpl « {format} »"),
        });
    }
    let img = tpl::read(&raw, limits.max_tpl_values)?;
    // Version de la géométrie : 2 (1 vue seulement, vide, sur des tracés supprimés).
    let version = img.values[0].as_u64().unwrap_or(0);
    let known = if shape_ok {
        version == 2
    } else {
        matches!(version, 1 | 2)
    };
    if !known {
        return Err(Error::Unsupported {
            context: c,
            detail: format!("version {version} de la géométrie"),
        });
    }
    let (parts, outline) = if shape_ok {
        (Vec::new(), None)
    } else {
        stroke_geometry(&img)?
    };
    if parts.is_empty() && shape.is_none() {
        return Ok(None);
    }
    let flag5 = m.varint(5, c)?.unwrap_or(0) == 1;
    Ok(Some(Stroke {
        id: e.id.clone(),
        stamp: e.stamp,
        z,
        tool: Tool::of(tool_code, flag5, shape.is_some()),
        tool_code,
        color,
        flag5,
        parts,
        outline,
        shape,
        shape_width,
    }))
}

fn shape(g: &Msg) -> Result<Option<Shape>> {
    let c = "forme";
    if let Some(poly) = g.msg(1, c)? {
        let points = poly
            .all(1)
            .map(|v| match v {
                Value::Bytes(b) => point(Some(Msg::parse(b, c)?)),
                _ => Err(Error::malformed(c, "point attendu")),
            })
            .collect::<Result<Vec<_>>>()?;
        return Ok(Some(Shape::Polygon { points }));
    }
    if let Some(three) = g.msg(2, c)? {
        return Ok(Some(Shape::ThreePoints {
            points: [
                point(three.msg(1, c)?)?,
                point(three.msg(2, c)?)?,
                point(three.msg(3, c)?)?,
            ],
        }));
    }
    if let Some(el) = g.msg(4, c)? {
        return Ok(Some(Shape::Ellipse {
            center: point(el.msg(1, c)?)?,
            radii: point(el.msg(2, c)?)?,
            rotation: el.f32(3, c)?.unwrap_or(0.0),
        }));
    }
    Ok(None)
}

type Geometry = (Vec<StrokePart>, Option<Vec<OutlineCommand>>);

/// Tracé : `v` version (2), puis dix tableaux.
/// [1] types des morceaux (4 départ, 5 courbe), [2] départs (x, y, largeur, angle),
/// [3] courbes (contrôle x, y, largeur ; fin x, y, largeur ; angle du contrôle, angle de la fin,
/// rapport), [4] nombre de commandes du contour par courbe, [5] commandes du contour (0 départ,
/// 2 cubique, 6 arc), [6] points de départ du contour, [7] vide, [8] cubiques (3 points),
/// [9] arcs (centre x, y, rayon, largeur, angle de début, angle de fin, angle), [10] drapeau des
/// arcs.
fn stroke_geometry(img: &tpl::Image) -> Result<Geometry> {
    let c = "géométrie du tracé";
    let arrays: Vec<&[tpl::TplValue]> = img.values[1..]
        .iter()
        .map(|v| v.as_array().ok_or_else(|| Error::malformed(c, "tableau attendu")))
        .collect::<Result<_>>()?;
    let floats = |a: &[tpl::TplValue]| -> Result<Vec<f32>> {
        a.iter()
            .map(|v| {
                v.as_f32_bits()
                    .filter(|f| f.is_finite())
                    .ok_or_else(|| Error::malformed(c, "réel invalide"))
            })
            .collect()
    };
    let kinds: Vec<u64> = arrays[0].iter().filter_map(|v| v.as_u64()).collect();
    let starts = floats(arrays[1])?;
    let curves = floats(arrays[2])?;
    let n_starts = kinds.iter().filter(|&&k| k == 4).count();
    let n_curves = kinds.iter().filter(|&&k| k == 5).count();
    if n_starts + n_curves != kinds.len() {
        return Err(Error::Unsupported {
            context: c,
            detail: "morceau de tracé d'un type inconnu".into(),
        });
    }
    if starts.len() != 4 * n_starts || curves.len() != 9 * n_curves {
        return Err(Error::malformed(c, "tableaux de points incohérents"));
    }
    if !kinds.is_empty() && kinds[0] != 4 {
        return Err(Error::malformed(c, "le tracé ne commence pas par un départ"));
    }
    let mut parts: Vec<StrokePart> = Vec::new();
    let (mut si, mut ci) = (0, 0);
    for k in &kinds {
        if *k == 4 {
            let s = &starts[si..si + 4];
            si += 4;
            parts.push(StrokePart {
                start: StrokePoint {
                    x: s[0],
                    y: s[1],
                    width: s[2],
                    angle: s[3],
                },
                curves: Vec::new(),
            });
        } else {
            let q = &curves[ci..ci + 9];
            ci += 9;
            let curve = QuadCurve {
                control: StrokePoint {
                    x: q[0],
                    y: q[1],
                    width: q[2],
                    angle: q[6],
                },
                end: StrokePoint {
                    x: q[3],
                    y: q[4],
                    width: q[5],
                    angle: q[7],
                },
                ratio: q[8],
            };
            parts.last_mut().expect("départ vérifié").curves.push(curve);
        }
    }
    Ok((parts, outline(&arrays, &floats)?))
}

fn outline(
    arrays: &[&[tpl::TplValue]],
    floats: &dyn Fn(&[tpl::TplValue]) -> Result<Vec<f32>>,
) -> Result<Option<Vec<OutlineCommand>>> {
    let codes: Vec<u64> = arrays[4].iter().filter_map(|v| v.as_u64()).collect();
    let moves = floats(arrays[5])?;
    let cubics = floats(arrays[7])?;
    let arcs = floats(arrays[8])?;
    let flags: Vec<u64> = arrays[9].iter().filter_map(|v| v.as_u64()).collect();
    let count = |c: u64| codes.iter().filter(|&&x| x == c).count();
    let consistent = codes.iter().all(|c| matches!(c, 0 | 2 | 6))
        && moves.len() == 2 * count(0)
        && cubics.len() == 6 * count(2)
        && arcs.len() == 7 * count(6)
        && flags.len() == count(6);
    if !consistent {
        return Ok(None);
    }
    let (mut mi, mut ci, mut ai) = (0, 0, 0);
    let mut out = Vec::with_capacity(codes.len());
    for code in codes {
        match code {
            0 => {
                out.push(OutlineCommand::MoveTo {
                    x: moves[mi],
                    y: moves[mi + 1],
                });
                mi += 2;
            }
            2 => {
                let p = &cubics[ci..ci + 6];
                ci += 6;
                out.push(OutlineCommand::CubicTo {
                    c1: Point { x: p[0], y: p[1] },
                    c2: Point { x: p[2], y: p[3] },
                    end: Point { x: p[4], y: p[5] },
                });
            }
            _ => {
                let a = &arcs[ai * 7..ai * 7 + 7];
                out.push(OutlineCommand::Arc {
                    center: Point { x: a[0], y: a[1] },
                    radius: a[2],
                    start_angle: a[4],
                    end_angle: a[5],
                    flag: flags[ai],
                });
                ai += 1;
            }
        }
    }
    Ok(Some(out))
}

fn text(e: &Entry, limits: &Limits, budget: &mut u64) -> Result<TextBox> {
    let c = "zone de texte";
    let m = Msg::parse(e.body, c)?;
    let t = m.msg(4, c)?;
    let tf = |n: u32| -> Result<f32> {
        Ok(match &t {
            Some(t) => t.f32(n, c)?.unwrap_or(0.0),
            None => [1.0, 0.0, 0.0, 1.0, 0.0, 0.0][n as usize - 1],
        })
    };
    let raw = m.bytes(6, c)?.unwrap_or_default();
    let raw = unpack(raw, limits, budget)?;
    let rtf = String::from_utf8(raw).map_err(|_| Error::malformed(c, "RTF invalide"))?;
    Ok(TextBox {
        id: e.id.clone(),
        stamp: e.stamp,
        z: zorder(m.msg(5, c)?)?,
        frame: rect(m.msg(2, c)?.as_ref())?,
        text_frame: rect(m.msg(3, c)?.as_ref())?,
        transform: [tf(1)?, tf(2)?, tf(3)?, tf(4)?, tf(5)?, tf(6)?],
        text: rtf::rtf_to_text(&rtf),
        rtf,
        fill: rgba(m.msg(9, c)?)?,
        color7: rgba(m.msg(7, c)?)?,
    })
}

fn image(e: &Entry) -> Result<PageImage> {
    let c = "image";
    let m = Msg::parse(e.body, c)?;
    // Champ 3 : 1 centre, 2 taille, 3 rotation.
    let placed = m.msg(3, c)?;
    let attachment = wire::uuid(
        m.bytes(4, c)?
            .ok_or_else(|| Error::malformed(c, "pièce jointe absente"))?,
        c,
    )?;
    Ok(PageImage {
        id: e.id.clone(),
        stamp: e.stamp,
        z: zorder(m.msg(5, c)?)?,
        attachment,
        frame: rect(m.msg(2, c)?.as_ref())?,
        center: match &placed {
            Some(p) => point(p.msg(1, c)?)?,
            None => return Err(Error::malformed(c, "position absente")),
        },
        rotation: match &placed {
            Some(p) => p.f32(3, c)?.unwrap_or(0.0),
            None => 0.0,
        },
        kind_code: m.varint(6, c)?.unwrap_or(0),
    })
}
