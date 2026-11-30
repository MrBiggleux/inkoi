//! Export Craft fictif : dossiers, document avec sous-pages et fichiers, surlignage, encadré,
//! lien vers un document hors de l'export.

use std::io::{Cursor, Write};

use serde_json::Value;
use zip::write::SimpleFileOptions;

use super::*;
use crate::import::images::{check, RemoteImages};
use crate::SqliteStore;

mod reimport;

/// Plus petit PNG valable (1 × 1) : en-tête, données, fin. Il ne porte aucune métadonnée.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0B, 0x49,
    0x44, 0x41, 0x54, 0x78, 0xDA, 0x63, 0x60, 0x00, 0x02, 0x00, 0x00, 0x05, 0x00, 0x01, 0xE9, 0xFA, 0xDC, 0xD8, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];

const ATLAS: &str = "# Projet Atlas\n\n\
Voir [Lancement](Atlas/Lancement.md) puis [Budget](Atlas/Budget.md).\n\n\
![Schéma](Atlas.assets/sch%C3%A9ma.png)\n\n\
Un point ==important== et `a == b` reste du code.\n\n\
<callout>Attention aux délais</callout>\n\n\
Document [ailleurs](craftdocs://open?blockId=abc&spaceId=def).\n";

fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn export() -> Vec<u8> {
    zip_of(&[
        ("Mon espace/Projets/Atlas.md", ATLAS.as_bytes()),
        // Sous-pages : ordre des liens d'Atlas (Lancement avant Budget), pas l'alphabet.
        ("Mon espace/Projets/Atlas/Budget.md", b"# Budget\n\n- [ ] Devis\n"),
        (
            "Mon espace/Projets/Atlas/Lancement.md",
            b"# Lancement\n\nRetour vers [Atlas](../Atlas.md).\n",
        ),
        ("Mon espace/Projets/Atlas.assets/sch\u{e9}ma.png", PNG),
        ("Mon espace/Projets/Atlas.assets/devis.pdf", b"%PDF-1.4"),
        // Sans titre de niveau 1 : le nom du fichier.
        ("Mon espace/Notes rapides.md", b"Une note sans titre.\n"),
        ("__MACOSX/Mon espace/._Notes rapides.md", b"x"),
    ])
}

fn text_of(value: &Value) -> String {
    let mut out = String::new();
    let mut stack = vec![value];
    while let Some(node) = stack.pop() {
        if let Some(text) = node["text"].as_str() {
            out.push_str(text);
        }
        if let Some(children) = node["content"].as_array() {
            stack.extend(children.iter().rev());
        }
    }
    out
}

fn find<'a>(value: &'a Value, kind: &str) -> Vec<&'a Value> {
    let mut found = Vec::new();
    let mut stack = vec![value];
    while let Some(node) = stack.pop() {
        if node["type"] == kind {
            found.push(node);
        }
        stack.extend(node["content"].as_array().into_iter().flatten().rev());
    }
    found
}

#[test]
fn surlignage_hors_du_code() {
    assert_eq!(highlights("a ==b== c"), "a <mark>b</mark> c");
    // `::texte::` de Craft, sans toucher `std::vector`, `a::b` ni un `::` isolé.
    assert_eq!(highlights("::👇 Craft:: has"), "<mark>👇 Craft</mark> has");
    assert_eq!(
        highlights("::[lien](https://x.y)::."),
        "<mark>[lien](https://x.y)</mark>."
    );
    assert_eq!(highlights("std::vector et a::b"), "std::vector et a::b");
    assert_eq!(highlights("Note :: rien :: ici"), "Note :: rien :: ici");
    assert_eq!(highlights("`x::y::` ::z::"), "`x::y::` <mark>z</mark>");
    assert_eq!(highlights("`x ==y==` ==z=="), "`x ==y==` <mark>z</mark>");
    assert_eq!(
        highlights("```\n==non==\n```\n==oui==\n"),
        "```\n==non==\n```\n<mark>oui</mark>\n"
    );
    // Pas de surlignage vide ni d'égalité seule.
    assert_eq!(highlights("a ==== b, c == d"), "a ==== b, c == d");
}

#[test]
fn export_craft_importe_sans_perte() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan(Cursor::new(export()), &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    let pages = store.list_pages().unwrap();
    let by_title = |title: &str| {
        let summary = pages
            .iter()
            .find(|p| p.title == title)
            .unwrap_or_else(|| panic!("{title} absent"));
        store.get_page(&summary.id).unwrap()
    };

    // Dossiers de l'export, document parent de ses sous-pages.
    let folder = report.folder_id.clone().unwrap();
    let espace = by_title("Mon espace");
    assert_eq!(espace.kind, PageKind::Folder);
    assert_eq!(espace.parent_id.as_deref(), Some(folder.as_str()));
    let projets = by_title("Projets");
    assert_eq!(projets.parent_id.as_deref(), Some(espace.id.as_str()));
    let atlas = by_title("Projet Atlas");
    assert_eq!(atlas.parent_id.as_deref(), Some(projets.id.as_str()));
    let (lancement, budget) = (by_title("Lancement"), by_title("Budget"));
    assert_eq!(lancement.parent_id.as_deref(), Some(atlas.id.as_str()));
    assert!(lancement.position < budget.position);
    assert_eq!(by_title("Notes rapides").parent_id.as_deref(), Some(espace.id.as_str()));

    // Contenu : liens de page, image incorporée, fichier non cité joint, surlignage, encadré.
    let mentions: Vec<_> = find(&atlas.content, "pageMention")
        .iter()
        .map(|m| m["attrs"]["pageId"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(mentions, [lancement.id.clone(), budget.id.clone()]);
    assert_eq!(
        find(&lancement.content, "pageMention")[0]["attrs"]["pageId"],
        atlas.id.as_str()
    );
    // L'image est une pièce jointe citée par son nœud : le fichier d'origine, tel quel, et la page
    // au schéma 2 (ADR 0020).
    let images = find(&atlas.content, "image");
    let image = check::attached(images[0]);
    assert!(image.ends_with(".png"), "{image}");
    assert_eq!(images[0]["attrs"]["alt"], "Schéma");
    assert_eq!(std::fs::read(dir.path().join(image)).unwrap(), PNG);
    check::schema_2(&store, &atlas.id);
    assert!(!atlas.content.to_string().contains("data:"), "{}", atlas.content);
    // Une page sans image reste au schéma 1.
    assert_eq!(budget.schema, FIRST_SCHEMA);
    let attachments = find(&atlas.content, "attachment");
    assert_eq!(attachments.len(), 1);
    assert_eq!(attachments[0]["attrs"]["name"], "devis.pdf");
    assert_eq!(report.attachments, 2);
    let marked = atlas.content.to_string();
    assert!(marked.contains("highlight"), "surlignage perdu : {marked}");
    assert!(text_of(&atlas.content).contains("a == b"));
    assert!(!text_of(&atlas.content).contains("==important=="));
    assert_eq!(text_of(find(&atlas.content, "callout")[0]), "Attention aux délais");
    assert!(text_of(&atlas.content).contains("ailleurs"));

    // Rapport : lien hors de l'export et fichier non cité.
    let codes: Vec<_> = report.issues.iter().map(|i| i.code).collect();
    assert!(codes.contains(&IssueCode::UnresolvedLink), "{codes:?}");
    assert!(codes.contains(&IssueCode::OrphanFile), "{codes:?}");

    // Second import : rien n'est dupliqué.
    let count = store.list_pages().unwrap().len();
    let again = plan(Cursor::new(export()), &pages.iter().map(|p| p.id.clone()).collect())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    assert_eq!((again.pages, again.skipped, again.attachments), (0, 4, 0), "{again:#?}");
    assert_eq!(store.list_pages().unwrap().len(), count);
}

#[test]
fn document_markdown_seul() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan_markdown(
        "C:\\Exports\\Idées.md",
        "# Idées\n\n==Vite== !\n".as_bytes(),
        &HashSet::new(),
    )
    .unwrap()
    .commit(&store, dir.path(), "Importé de Craft")
    .unwrap();
    assert_eq!(report.pages, 1);
    let page = store
        .list_pages()
        .unwrap()
        .into_iter()
        .find(|p| p.title == "Idées")
        .unwrap();
    assert!(store
        .get_page(&page.id)
        .unwrap()
        .content
        .to_string()
        .contains("highlight"));
}

#[test]
fn fichiers_refuses() {
    let none = HashSet::new();
    assert!(matches!(
        plan(Cursor::new(b"pas un zip".to_vec()), &none),
        Err(NotionError::NotAnExport)
    ));
    // Un export Notion en CSV seul n'est pas un export Craft.
    let csv = zip_of(&[("Base.csv", b"Nom\nA\n")]);
    assert!(matches!(plan(Cursor::new(csv), &none), Err(NotionError::NotAnExport)));
}

/// Document qui rassemble ce qu'un export Craft peut contenir (captures de l'auteur) ; son contenu
/// converti est écrit dans `tests/fixtures/craft_schema.json`, que l'interface relit avec le schéma
/// réel de l'éditeur (`craftSchema.test.ts`) : aucun nœud refusé, donc aucune page en lecture seule.
const GUIDE: &str = "# Guide\n\n\
> ### Voici un bref aperçu\n> *Ce document n'est disponible qu'en anglais.*\n\n\
Les vidéos ? Notre ::[Chaîne YouTube](https://youtube.com/@craftdocs):: (en anglais).\n\n\
#### The Basics\n\n\
> ::👇 Craft:: has `Spaces`, spaces have `Folders`.\n\n\
![Group 2](Guide.assets/Group%202.png)\n\n\
1. `Spaces` in Craft is the top level.\n   > In the left corner, you can customize.\n2. `Folders` are like folders.\n   ![](Guide.assets/petit.png)\n\n\
+ Runtimes\n    - [x] Crystal Reports\n    - [x] .NET Runtime\n+ Files, Apps and Data\n    - [ ] Copy directory\n\n\
+ #### Demo Content\n    Wish List\n\n    ### Favorite Chefs\n\n- Item 001\n- Item 002\n    - Item 002.001\n    - Item 002.002\n\n\
[![Introducing Craft](Guide.assets/miniature.png)](https://www.youtube.com/watch?v=abc)\n\n\
| Title | Cuisine |\n|---|---|\n| Spaghetti | Italian |\n\n\
$$e = mc^2$$\n\n\
- # Titre dans une liste\n- > Citation dans une liste\n- ```\n  code\n  ```\n\n\
<callout>Encadré</callout>\n\n\
> Bloc décoré\n>\n> > Carte\n\n\
Texte avec std::vector et a::b sans surlignage.\n";

#[test]
fn contenu_accepte_par_l_editeur() {
    let big = {
        let mut data = PNG.to_vec();
        data.resize(2 * 1024 * 1024 + 10, 0);
        data
    };
    let zip = zip_of(&[
        ("Guide.md", GUIDE.as_bytes()),
        ("Guide.assets/Group 2.png", &big),
        ("Guide.assets/petit.png", PNG),
        ("Guide.assets/miniature.png", PNG),
        // Aperçu réduit que Craft range à côté de l'image : jamais cité, il ne doit pas s'ajouter.
        ("Guide.assets/Group 2_png_preview.png", PNG),
    ]);
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan(Cursor::new(zip), &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    let page = store
        .list_pages()
        .unwrap()
        .into_iter()
        .find(|p| p.title == "Guide")
        .unwrap();
    let content = store.get_page(&page.id).unwrap().content;
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/craft_schema.json");
    // Identifiants de pièces jointes tirés au hasard : remplacés pour que le fichier soit stable.
    let mut content = content;
    let mut count = 0;
    let mut stack = vec![&mut content];
    while let Some(node) = stack.pop() {
        if node["type"] == "attachment" {
            count += 1;
            node["attrs"]["id"] = format!("fichier-{count}.png").into();
        }
        // `get_mut` : indexer en écriture ajouterait une clé `content: null` aux feuilles.
        if let Some(children) = node.get_mut("content").and_then(|c| c.as_array_mut()) {
            stack.extend(children.iter_mut().rev());
        }
    }
    // Le document tel que l'éditeur le reçoit : l'amorce Yjs écrite par le cœur. Ses octets ne
    // sont pas stables d'un lancement à l'autre (`yrs` range les attributs objet, comme ceux d'un
    // lien, dans un `HashMap`) : on compare le contenu, et ce que l'amorce enregistrée redonne.
    let update = crate::ydoc::to_base64(&crate::ydoc::seed(&content, 1));
    if std::env::var_os("INKOI_BLESS").is_some() {
        let fixture = serde_json::json!({ "content": content, "update": update });
        std::fs::write(&path, serde_json::to_string_pretty(&fixture).unwrap() + "\n").unwrap();
    }
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_default()).unwrap_or_default();
    let hint = "contenu changé : relancer avec INKOI_BLESS=1, puis `npx vitest run src/lib/craftSchema.test.ts`";
    assert_eq!(fixture["content"], content, "{hint}");
    let saved = crate::ydoc::from_base64(fixture["update"].as_str().unwrap_or_default()).unwrap();
    assert_eq!(
        crate::ydoc::to_json(&saved).unwrap(),
        crate::ydoc::to_json(&crate::ydoc::seed(&content, 1)).unwrap(),
        "{hint}"
    );
    let _ = report;
}

#[test]
fn textbundle_seul_ou_dans_un_export() {
    let doc = b"# Recette\n\n![Photo](assets/photo.png)\n\n+ Ingr\xc3\xa9dients\n    - Farine\n";
    for zip in [
        // Espace exporté en TextBundle : un dossier `.textbundle` par document.
        zip_of(&[
            ("Cuisine/Recette.textbundle/text.md", doc),
            ("Cuisine/Recette.textbundle/assets/photo.png", PNG),
            ("Cuisine/Recette.textbundle/info.json", b"{}"),
        ]),
        // TextPack : le TextBundle zippé, ici dans l'export.
        zip_of(&[(
            "Recette.textpack",
            &zip_of(&[
                ("Recette.textbundle/text.md", doc),
                ("Recette.textbundle/assets/photo.png", PNG),
            ]),
        )]),
    ] {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let report = plan(Cursor::new(zip), &HashSet::new())
            .unwrap()
            .commit(&store, dir.path(), "Importé de Craft")
            .unwrap();
        assert!(report.pages >= 1, "{report:#?}");
        let page = store
            .list_pages()
            .unwrap()
            .into_iter()
            .find(|p| p.title == "Recette")
            .unwrap();
        let content = store.get_page(&page.id).unwrap().content;
        assert_eq!(find(&content, "image").len(), 1, "{content}");
        assert_eq!(find(&content, "details").len(), 1, "{content}");
        assert!(
            !report.issues.iter().any(|i| i.code == IssueCode::OrphanFile),
            "{report:#?}"
        );
    }
}

/// Coffre Obsidian fictif : liens `[[…]]`, en-tête YAML, pièce jointe rangée ailleurs, dossier
/// de réglages ignoré.
fn vault() -> Vec<u8> {
    zip_of(&[
        (
            "Coffre/Accueil.md",
            "---\ntags: [maison]\n---\n# Accueil\n\nVoir [[Atlas|le projet]] et ![[plan.png]].\n".as_bytes(),
        ),
        (
            "Coffre/Projets/Atlas.md",
            b"Retour : [[Accueil]]. Absente : [[Inconnue]].\n",
        ),
        ("Coffre/Pi\u{e8}ces jointes/plan.png", PNG),
        ("Coffre/.obsidian/app.json", b"{}"),
        ("Coffre/.trash/vieux.md", b"# Vieux\n"),
    ])
}

#[test]
fn coffre_obsidian() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan_with(Cursor::new(vault()), &HashSet::new(), Flavor::Obsidian)
        .unwrap()
        .commit(&store, dir.path(), "Importé d'Obsidian")
        .unwrap();
    // Deux notes et leurs dossiers (Coffre, Projets) ; « Pièces jointes » ne range aucune page.
    assert_eq!(report.pages, 4, "{report:#?}");
    let pages = store.list_pages().unwrap();
    let by_title = |title: &str| {
        let summary = pages
            .iter()
            .find(|p| p.title == title)
            .unwrap_or_else(|| panic!("{title} absent"));
        store.get_page(&summary.id).unwrap()
    };
    assert!(pages.iter().all(|p| p.title != "Vieux" && p.title != "app"));
    let (accueil, atlas) = (by_title("Accueil"), by_title("Atlas"));
    // Titre égal au nom : pas de doublon dans le texte ; en-tête YAML retiré.
    let text = text_of(&accueil.content);
    assert!(!text.contains("tags"), "{text}");
    assert!(find(&accueil.content, "heading").is_empty());
    assert_eq!(
        find(&accueil.content, "pageMention")[0]["attrs"]["pageId"],
        atlas.id.as_str()
    );
    assert!(check::attached(find(&accueil.content, "image")[0]).ends_with(".png"));
    check::schema_2(&store, &accueil.id);
    assert_eq!(
        find(&atlas.content, "pageMention")[0]["attrs"]["pageId"],
        accueil.id.as_str()
    );
    assert!(text_of(&atlas.content).contains("Inconnue"));

    // Second import : rien n'est dupliqué ; l'export Craft du même chemin reste distinct.
    let again = plan_with(
        Cursor::new(vault()),
        &pages.iter().map(|p| p.id.clone()).collect(),
        Flavor::Obsidian,
    )
    .unwrap()
    .commit(&store, dir.path(), "Importé d'Obsidian")
    .unwrap();
    assert_eq!(again.pages, 0);
}

#[test]
fn fichiers_markdown_et_texte() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let files = vec![
        (
            "C:\\Notes\\Courses.txt".to_owned(),
            "Pain\nLait\n\n\n# pas un titre\n".as_bytes().to_vec(),
        ),
        (
            "Idées.md".to_owned(),
            "# Idées\n\n- ==Vite==\n\n![Plan](plan.png)\n".as_bytes().to_vec(),
        ),
        ("plan.png".to_owned(), PNG.to_vec()),
    ];
    let report = plan_files(&files, &HashSet::new(), Flavor::Markdown)
        .unwrap()
        .commit(&store, dir.path(), "Importé")
        .unwrap();
    assert_eq!(report.pages, 2);
    let pages = store.list_pages().unwrap();
    let courses = pages.iter().find(|p| p.title == "Courses").unwrap();
    let content = store.get_page(&courses.id).unwrap().content;
    // Texte brut : une ligne par paragraphe, une seule ligne vide, aucun Markdown interprété.
    let paragraphs = find(&content, "paragraph");
    assert_eq!(paragraphs.len(), 4, "{content}");
    assert!(find(&content, "heading").is_empty());
    assert!(text_of(&content).contains("# pas un titre"));
    // L'image choisie avec la note : une pièce jointe citée, la page au schéma 2 (ADR 0020 §2).
    let idees = pages.iter().find(|p| p.title == "Idées").unwrap();
    let content = store.get_page(&idees.id).unwrap().content;
    assert!(check::attached(find(&content, "image")[0]).ends_with(".png"));
    check::schema_2(&store, &idees.id);
    // Sans fichier de notes : refusé.
    assert!(matches!(
        plan_files(
            &[("photo.png".to_owned(), PNG.to_vec())],
            &HashSet::new(),
            Flavor::Markdown
        ),
        Err(NotionError::NotAnExport)
    ));
}

/// Contenu converti d'un document Craft seul.
fn convert_one(markdown: &str, files: &[(&str, &[u8])]) -> Value {
    let mut entries = vec![("Doc.md", markdown.as_bytes())];
    entries.extend_from_slice(files);
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    plan(Cursor::new(zip_of(&entries)), &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    let page = store
        .list_pages()
        .unwrap()
        .into_iter()
        .find(|p| p.title == "Doc")
        .unwrap();
    store.get_page(&page.id).unwrap().content
}

#[test]
fn citations_en_decorations() {
    // `>` : décoration Focus ou Bloc de Craft ; `> >` : les deux, rendues en carte.
    let content = convert_one(
        "# Doc\n\n> Un\n> - point\n\n> > Carte\n> > suite\n\nTexte\n\n- > Citation dans une liste\n",
        &[],
    );
    let blocks = content["content"].as_array().unwrap();
    let decorations: Vec<_> = blocks
        .iter()
        .map(|b| (b["type"].as_str().unwrap(), b["attrs"]["decoration"].as_str()))
        .collect();
    assert_eq!(
        decorations,
        [
            ("paragraph", Some("focus")),
            ("bulletList", Some("focus")),
            ("paragraph", Some("block")),
            ("paragraph", None),
            ("bulletList", None),
        ],
        "{content}"
    );
    // Dans une liste, la citation reste une citation (une décoration ne vaut qu'au premier niveau).
    assert_eq!(find(&content, "blockquote").len(), 1, "{content}");
}

/// Document d'un seul fichier, avec ses fichiers joints : la page écrite et le dossier des pièces
/// jointes.
fn import_one(markdown: &str, files: &[(&str, &[u8])]) -> (crate::Page, tempfile::TempDir, NotionReport) {
    let mut entries = vec![("Doc.md", markdown.as_bytes())];
    entries.extend_from_slice(files);
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan(Cursor::new(zip_of(&entries)), &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    let page = store
        .list_pages()
        .unwrap()
        .into_iter()
        .find(|p| p.title == "Doc")
        .unwrap();
    (store.get_page(&page.id).unwrap(), dir, report)
}

/// « Photo » de 3000 × 1800 en PNG (dégradés et grain) : plus de 5 Mio.
fn big_photo() -> Vec<u8> {
    let mut seed = 7u32;
    let photo = image::RgbImage::from_fn(3000, 1800, |x, y| {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        let grain = (seed >> 24) as u8;
        image::Rgb([(x / 12) as u8 ^ grain, (y / 8) as u8 ^ grain, grain])
    });
    let mut png = Cursor::new(Vec::new());
    photo.write_to(&mut png, image::ImageFormat::Png).unwrap();
    png.into_inner()
}

#[test]
fn grosse_image_reduite_puis_jointe() {
    let png = big_photo();
    assert!(
        png.len() as u64 > crate::import::images::IMAGE_KEEP_LIMIT,
        "{}",
        png.len()
    );
    let (page, dir, report) = import_one(
        "# Doc\n\n![Photo](Doc.assets/photo.png)\n",
        &[("Doc.assets/photo.png", &png)],
    );
    let images = find(&page.content, "image");
    assert_eq!(images.len(), 1, "{}", page.content);
    // Au-delà de 5 Mio : réduite à 1 800 px de large, dans son type, et c'est elle qui est écrite.
    let id = check::attached(images[0]);
    assert!(id.ends_with(".png"), "{id}");
    let stored = std::fs::read(dir.path().join(id)).unwrap();
    let reduced = image::load_from_memory(&stored).unwrap();
    assert_eq!((reduced.width(), reduced.height()), (1800, 1080));
    assert_eq!(images[0]["attrs"]["ratio"], 0.6);
    // Le fichier d'origine n'est pas recopié en plus, et rien n'est signalé.
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    assert!(find(&page.content, "attachment").is_empty(), "{}", page.content);
    assert_eq!((report.attachments, report.issues.len()), (1, 0), "{report:#?}");
    // Le contenu de la page ne pèse plus rien.
    assert!(
        page.content.to_string().len() < 1024,
        "{}",
        page.content.to_string().len()
    );
}

#[test]
fn image_moyenne_gardee_telle_quelle_et_citee_une_fois() {
    // Entre l'ancienne limite d'incorporation (2 Mio) et celle de la réduction (5 Mio) : le
    // fichier d'origine, sans recompression. Citée deux fois, et une copie sous un autre nom :
    // une seule pièce jointe.
    let photo = image::RgbImage::from_fn(1200, 900, |x, y| {
        image::Rgb([(x * 7 + y * 13) as u8, (x ^ y) as u8, (x * y) as u8])
    });
    let mut png = Cursor::new(Vec::new());
    photo.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let png = png.into_inner();
    assert!(
        png.len() > 2 * 1024 * 1024 && (png.len() as u64) < crate::import::images::IMAGE_KEEP_LIMIT,
        "{}",
        png.len()
    );
    let (page, dir, report) = import_one(
        "# Doc\n\n![Un](Doc.assets/a.png)\n\nTexte\n\n![Deux](Doc.assets/a.png)\n\n![Copie](Doc.assets/copie.PNG)\n",
        &[("Doc.assets/a.png", &png), ("Doc.assets/copie.PNG", &png)],
    );
    let images = find(&page.content, "image");
    let ids: Vec<&str> = images.iter().map(|image| check::attached(image)).collect();
    assert_eq!(ids.len(), 3);
    assert!(ids.iter().all(|id| *id == ids[0]), "{ids:?}");
    assert_eq!(std::fs::read(dir.path().join(ids[0])).unwrap(), png);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    assert_eq!(report.attachments, 1);
}

#[test]
fn image_illisible_ou_distante_gardee() {
    let (page, dir, report) = import_one(
        "# Doc\n\n![Plan](Doc.assets/plan.bmp)\n\n![Photo](Doc.assets/IMG_0001.HEIC)\n\n![En ligne](https://exemple.org/a.png)\n",
        &[
            ("Doc.assets/plan.bmp", b"BM pas vraiment une image"),
            ("Doc.assets/IMG_0001.HEIC", b"ftypheic pas une image"),
        ],
    );
    let images = find(&page.content, "image");
    assert_eq!(images.len(), 2, "{}", page.content);
    // BMP : le cœur ne le décode pas, le webview si. Jointe telle quelle et citée, sans proportions.
    let id = check::attached(images[0]);
    assert!(id.ends_with(".bmp"), "{id}");
    assert!(images[0]["attrs"]["ratio"].is_null());
    assert_eq!(
        std::fs::read(dir.path().join(id)).unwrap(),
        b"BM pas vraiment une image"
    );
    // Une image par son adresse reste une adresse : un import de fichiers ne télécharge rien.
    assert_eq!(images[1]["attrs"]["src"], "https://exemple.org/a.png");
    assert!(images[1]["attrs"].get("attachment").is_none());
    // HEIC, TIFF : pas des images pour l'import (aucun webview ne les affiche partout). Un
    // fichier joint, comme avant, que l'on ouvre avec l'application du système.
    let files = find(&page.content, "attachment");
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["attrs"]["name"], "IMG_0001.HEIC");
    assert!(report.issues.is_empty(), "{report:#?}");
}

/// Après un import, tout fichier du dossier est cité par une page : une image préparée que le
/// convertisseur n'a pas gardée (ici dans une note de bas de page) ne laisse rien derrière elle,
/// et surtout pas l'original d'une image réduite sous l'identifiant de sa réduction.
#[test]
fn aucun_fichier_que_les_pages_ne_citent() {
    let big = big_photo();
    let (page, dir, _) = import_one(
        "# Doc\n\nTexte[^1]\n\n![Capture](Doc.assets/capture.png)\n\n[^1]: Note ![Grande](Doc.assets/grande.png)\n",
        &[
            ("Doc.assets/capture.png", check::GPS_PNG),
            ("Doc.assets/grande.png", &big),
        ],
    );
    let cited: HashSet<String> = attachment_ids(&page.content).into_iter().collect();
    let mut written = Vec::new();
    for entry in std::fs::read_dir(dir.path()).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        assert!(cited.contains(&name), "{name} n'est cité par aucune page");
        written.push(path);
    }
    assert!(!written.is_empty());
    // Une image de plus de 5 Mio, quand elle est écrite, l'est réduite.
    for path in written {
        if let Ok(image) = image::open(&path) {
            assert!(image.width() <= 1800, "{} : {} px", path.display(), image.width());
        }
    }
}

/// Ce qui est un fichier dans la source reste un fichier : un lien vers une image est un fichier
/// joint, recopié octet pour octet (ni réduit, ni nettoyé), et seule l'image incorporée
/// (`![…](…)`) suit la règle des images. Le même fichier lié et incorporé donne deux pièces jointes.
#[test]
fn lien_vers_une_image_fichier_joint_tel_quel() {
    let (page, dir, report) = import_one(
        "# Doc\n\n[plan.png](Doc.assets/plan.png)\n\n![Plage](Doc.assets/plage.jpg)\n\n[plage.jpg](Doc.assets/plage.jpg)\n",
        &[
            ("Doc.assets/plan.png", check::GPS_PNG),
            ("Doc.assets/plage.jpg", check::GPS_JPEG),
        ],
    );
    let images = find(&page.content, "image");
    assert_eq!(images.len(), 1, "{}", page.content);
    check::cleaned(dir.path(), check::attached(images[0]), check::CLEAN_JPEG);
    let files = find(&page.content, "attachment");
    let file = |name: &str| {
        let block = files.iter().find(|f| f["attrs"]["name"] == name);
        let id = block.unwrap_or_else(|| panic!("{name} absent"))["attrs"]["id"]
            .as_str()
            .unwrap();
        std::fs::read(dir.path().join(id)).unwrap()
    };
    assert_eq!(files.len(), 2, "{}", page.content);
    assert_eq!(file("plan.png"), check::GPS_PNG);
    assert_eq!(file("plage.jpg"), check::GPS_JPEG);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 3);
    assert!(report.issues.is_empty(), "{report:#?}");
}

/// Métadonnées des images importées (ADR 0020 §2) : la photo est recopiée sans sa position GPS ni
/// son auteur, image intacte ; celle qu'on ne sait pas nettoyer reste telle quelle et figure au
/// rapport.
#[test]
fn photo_importee_sans_ses_metadonnees() {
    let (page, dir, report) = import_one(
        "# Doc\n\n![Plage](Doc.assets/plage.jpg)\n\n![Capture](Doc.assets/capture.png)\n\n![Abîmée](Doc.assets/coupee.jpg)\n",
        &[
            ("Doc.assets/plage.jpg", check::GPS_JPEG),
            ("Doc.assets/capture.png", check::GPS_PNG),
            ("Doc.assets/coupee.jpg", check::BROKEN_JPEG),
        ],
    );
    let images = find(&page.content, "image");
    assert_eq!(images.len(), 3, "{}", page.content);
    check::cleaned(dir.path(), check::attached(images[0]), check::CLEAN_JPEG);
    check::cleaned(dir.path(), check::attached(images[1]), check::CLEAN_PNG);
    // Tenue debout par son EXIF : les proportions du nœud sont celles de l'affichage.
    assert_eq!(images[0]["attrs"]["ratio"], 1.5);
    // Structure illisible : jamais réécrite à moitié.
    let broken = check::attached(images[2]);
    assert_eq!(std::fs::read(dir.path().join(broken)).unwrap(), check::BROKEN_JPEG);
    let issues: Vec<_> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    assert_eq!(issues, [(IssueCode::MetadataKept, "coupee.jpg")], "{report:#?}");
}

/// Image écrite dans le texte même, en `data:` : sur `main` elle était remplacée par son texte, et
/// son contenu entier partait dans le rapport. Elle devient une pièce jointe comme les autres ;
/// illisible, elle reste telle quelle.
#[test]
fn image_ecrite_dans_le_markdown_en_piece_jointe() {
    use base64::Engine;
    let data = base64::engine::general_purpose::STANDARD.encode(PNG);
    let markdown = format!(
        "# Doc\n\n![Plan](data:image/png;base64,{data})\n\nSuite.\n\n![Cassée](data:image/png;base64,@@@)\n\n![Encore](data:image/png;charset=binary;base64,{data})\n"
    );
    let (page, dir, report) = import_one(&markdown, &[]);
    let images = find(&page.content, "image");
    assert_eq!(images.len(), 3, "{}", page.content);
    let id = check::attached(images[0]);
    assert!(id.ends_with(".png"), "{id}");
    assert_eq!(std::fs::read(dir.path().join(id)).unwrap(), PNG);
    assert_eq!(images[0]["attrs"]["alt"], "Plan");
    // Illisible : gardée telle quelle, rien n'est perdu.
    assert_eq!(images[1]["attrs"]["src"], "data:image/png;base64,@@@");
    // La même image une seconde fois : une seule pièce jointe.
    assert_eq!(check::attached(images[2]), id);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    assert!(report.issues.is_empty(), "{:?}", report.issues);
    assert!(!page.content.to_string().contains(&data));
}

/// Un échec **après** l'écriture des pages (étiquettes, épingles) ne retire pas leurs fichiers ni
/// n'arrête l'import : les pages sont en base, les métadonnées suivantes sont posées, et le
/// rapport dit ce qui manque au lieu d'être perdu.
#[test]
fn echec_apres_l_ecriture_des_pages_garde_leurs_fichiers() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let entries = [("Doc.md", "# Doc\n\n![Plan](plan.png)\n".as_bytes()), ("plan.png", PNG)];
    let pin = || crate::model::PageMetaPatch {
        pinned: Some(true),
        ..Default::default()
    };
    let written = page_id(Flavor::Craft, "Doc.md");
    let report = plan(Cursor::new(zip_of(&entries)), &HashSet::new())
        .unwrap()
        .with_meta(vec![("page-inexistante".to_owned(), pin()), (written.clone(), pin())])
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    let page = store.get_page(&written).expect("page écrite");
    let image = check::attached(find(&page.content, "image")[0]);
    assert_eq!(std::fs::read(dir.path().join(image)).unwrap(), PNG);
    // L'épingle suivante est posée malgré l'échec de la première.
    assert!(store.page_meta(&written).unwrap().pinned);
    let codes: Vec<_> = report.issues.iter().map(|issue| issue.code).collect();
    assert_eq!(codes, [IssueCode::MetaNotApplied]);
    assert_eq!(report.pages, 1);
}

#[test]
fn import_qui_echoue_ne_laisse_pas_de_fichier() {
    // La base refuse l'écriture des pages : les fichiers que l'import venait de créer sont retirés,
    // celui qui était déjà là reste.
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("deja-la.pdf"), b"avant").unwrap();
    store
        .conn
        .execute_batch("CREATE TRIGGER refuse BEFORE INSERT ON pages BEGIN SELECT RAISE(ABORT, 'refusé'); END;")
        .unwrap();
    let failed = plan(Cursor::new(export()), &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft");
    assert!(failed.is_err());
    let left: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(left, ["deja-la.pdf"]);
}

/// Les images à télécharger sont celles que citent les pages qui seront écrites, telles que le
/// convertisseur les produit : sous-page, sous-sous-page (décalée dans le Markdown brut), encadré
/// sur plusieurs lignes. Une page déjà là ne redemande pas les siennes ; sa sous-page nouvelle, si.
/// Une fois ces images enregistrées, aucune image de Craft ne reste une adresse sans être dite.
#[test]
fn images_de_craft_citees_par_les_pages_a_ecrire() {
    use connect::ConnectDocument;
    let craft = |name: &str| format!("https://res.craft.do/a/{name}.png");
    let documents = vec![ConnectDocument {
        id: "DOC-1".into(),
        title: "Projet Atlas".into(),
        markdown: format!(
            "![Racine]({})\n\n<page id=\"P-1\"><pageTitle>Sous-page</pageTitle><content>\n  ![Sous]({})\n  <callout>\n  Attention\n\n  ![Encadré]({})\n  </callout>\n  <page id=\"P-2\"><pageTitle>Profonde</pageTitle><content>\n    ![Profonde]({})\n  </content></page>\n</content></page>\n",
            craft("racine"),
            craft("sous"),
            craft("encadre"),
            craft("profonde")
        ),
    }];
    let neuf = plan_connect(&documents, &RemoteImages::default(), &HashSet::new()).unwrap();
    let mut wanted = neuf.remote_images();
    wanted.sort();
    assert_eq!(
        wanted,
        [craft("encadre"), craft("profonde"), craft("racine"), craft("sous")]
    );

    // Document déjà importé (sa page racine est là), sous-pages ajoutées depuis : leurs images
    // sont demandées, pas celle de la racine.
    let root: HashSet<String> = [connect_page_id("DOC-1").unwrap()].into();
    let later = plan_connect(&documents, &RemoteImages::default(), &root).unwrap();
    let mut wanted = later.remote_images();
    wanted.sort();
    assert_eq!(wanted, [craft("encadre"), craft("profonde"), craft("sous")]);

    // Enregistrées (sauf une, injoignable) : plus aucune adresse de Craft dans les pages, et
    // celle qui reste est dite.
    let id = |n: u8| format!("0f8fad5b-d9cb-469f-a165-7086772895{n:02}.png");
    let remote = RemoteImages {
        stored: [(craft("sous"), (id(1), Some(0.5))), (craft("encadre"), (id(2), None))].into(),
        failed: [craft("profonde")].into(),
        ..Default::default()
    };
    let last = plan_connect(&documents, &remote, &root).unwrap();
    assert_eq!(last.remote_images(), [craft("profonde")]);
    assert!(last.cites(&id(1)) && last.cites(&id(2)));
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = last.commit(&store, dir.path(), "Importé de Craft").unwrap();
    let remarks: Vec<_> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    assert_eq!(remarks, [(IssueCode::RemoteImage, "Profonde")]);
}

#[test]
fn documents_craft_connect() {
    use connect::ConnectDocument;
    let documents = vec![
        ConnectDocument {
            id: "DOC-1".into(),
            title: "Projet Atlas".into(),
            markdown: "Voir la suite.\n\n<page id=\"P-1\"><pageTitle>Lancement</pageTitle><content>\n  Un point ==important==.\n  <callout>Attention</callout>\n</content></page>\n<page id=\"P-2\"><pageTitle>Budget</pageTitle><content>Chiffres</content></page>\n".into(),
        },
        ConnectDocument {
            id: "DOC-2".into(),
            title: "Notes".into(),
            markdown: "- [ ] à faire".into(),
        },
    ];
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan_connect(&documents, &RemoteImages::default(), &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    assert_eq!(report.pages, 4, "{report:#?}");
    let pages = store.list_pages().unwrap();
    let by_title = |title: &str| {
        let summary = pages
            .iter()
            .find(|p| p.title == title)
            .unwrap_or_else(|| panic!("{title} absent"));
        store.get_page(&summary.id).unwrap()
    };
    let folder = report.folder_id.clone().unwrap();
    let atlas = by_title("Projet Atlas");
    assert_eq!(atlas.parent_id.as_deref(), Some(folder.as_str()));
    let (lancement, budget) = (by_title("Lancement"), by_title("Budget"));
    assert_eq!(lancement.parent_id.as_deref(), Some(atlas.id.as_str()));
    assert!(lancement.position < budget.position);
    assert!(lancement.content.to_string().contains("highlight"));
    assert_eq!(text_of(find(&lancement.content, "callout")[0]), "Attention");
    assert_eq!(by_title("Notes").parent_id.as_deref(), Some(folder.as_str()));
    // Identifiant annoncé à l'interface = identifiant de la page écrite.
    assert_eq!(connect_page_id("DOC-1").as_deref(), Some(atlas.id.as_str()));
    assert_eq!(connect_page_id("??"), None);

    // Mêmes documents, mêmes pages : un second import n'écrit rien.
    let again = plan_connect(
        &documents,
        &RemoteImages::default(),
        &pages.iter().map(|p| p.id.clone()).collect(),
    )
    .unwrap()
    .commit(&store, dir.path(), "Importé de Craft")
    .unwrap();
    assert_eq!((again.pages, again.skipped), (0, 4));
}

/// Import par l'API (ADR 0020 §2) : une image distante que le connecteur a enregistrée est citée
/// par son nœud ; une image qu'il n'a pas pu lire garde son adresse et figure au rapport ; une
/// image d'un hôte qu'il n'a pas le droit de lire garde son adresse, sans rien dire.
#[test]
fn images_distantes_d_un_import_par_l_api() {
    let documents = [connect::ConnectDocument {
        id: "DOC1".into(),
        title: "Carnet".into(),
        markdown: "![Le port](https://res.craft.do/a/port.png)\n\nTexte.\n\n\
                   ![Perdue](https://res.craft.do/a/perdue.png)\n\n\
                   ![Ailleurs](https://exemple.org/ailleurs.png)\n"
            .into(),
    }];
    let id = "0f8fad5b-d9cb-469f-a165-70867728950e.png";
    let remote = RemoteImages {
        stored: [("https://res.craft.do/a/port.png".to_owned(), (id.to_owned(), Some(0.5)))].into(),
        failed: ["https://res.craft.do/a/perdue.png".to_owned()].into(),
        ..Default::default()
    };
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let plan = plan_connect(&documents, &remote, &HashSet::new()).unwrap();
    assert!(plan.cites(id) && !plan.cites("autre.png"));
    let report = plan.commit(&store, dir.path(), "Importé de Craft").unwrap();
    let page = store
        .list_pages()
        .unwrap()
        .into_iter()
        .find(|p| p.title == "Carnet")
        .unwrap();
    let page = store.get_page(&page.id).unwrap();
    let images = find(&page.content, "image");
    assert_eq!(images.len(), 3, "{}", page.content);
    assert_eq!(check::attached(images[0]), id);
    assert_eq!(images[0]["attrs"]["ratio"], 0.5);
    assert_eq!(images[0]["attrs"]["alt"], "Le port");
    assert_eq!(images[1]["attrs"]["src"], "https://res.craft.do/a/perdue.png");
    assert_eq!(images[2]["attrs"]["src"], "https://exemple.org/ailleurs.png");
    check::schema_2(&store, &page.id);
    // Le fichier a déjà été écrit par le connecteur : l'import n'en copie aucun.
    assert_eq!(report.attachments, 0);
    let remarks: Vec<_> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    assert_eq!(remarks, [(IssueCode::RemoteImage, "Perdue")]);

    // Image que le connecteur a enregistrée avec ses métadonnées, faute de savoir les retirer :
    // le rapport la nomme (ADR 0020 §2).
    let unclean = RemoteImages {
        unclean: ["https://res.craft.do/a/port.png".to_owned()].into(),
        ..remote.clone()
    };
    let report = plan_connect(&documents, &unclean, &HashSet::new())
        .unwrap()
        .commit(&SqliteStore::open_in_memory().unwrap(), dir.path(), "Importé de Craft")
        .unwrap();
    let remarks: Vec<_> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    assert_eq!(
        remarks,
        [(IssueCode::MetadataKept, "Le port"), (IssueCode::RemoteImage, "Perdue")]
    );
}
