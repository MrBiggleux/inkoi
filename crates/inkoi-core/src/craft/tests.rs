//! Export Craft fictif : dossiers, document avec sous-pages et fichiers, surlignage, encadré,
//! lien vers un document hors de l'export.

use std::io::{Cursor, Write};

use serde_json::Value;
use zip::write::SimpleFileOptions;

use super::*;
use crate::SqliteStore;

mod reimport;

/// Plus petit PNG valable (1 × 1).
const PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8,
    6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89,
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
    let images = find(&atlas.content, "image");
    assert!(images[0]["attrs"]["src"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    let attachments = find(&atlas.content, "attachment");
    assert_eq!(attachments.len(), 1);
    assert_eq!(attachments[0]["attrs"]["name"], "devis.pdf");
    assert_eq!(report.attachments, 1);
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
    assert!(find(&accueil.content, "image")[0]["attrs"]["src"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png"));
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
        ("Idées.md".to_owned(), "# Idées\n\n- ==Vite==\n".as_bytes().to_vec()),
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
    assert!(pages.iter().any(|p| p.title == "Idées"));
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

#[test]
fn grosse_image_reduite_et_incorporee() {
    // « Photo » de 3000 × 1800 en PNG (dégradés et grain) : bien au-delà de 2 Mo.
    let mut seed = 7u32;
    let photo = image::RgbImage::from_fn(3000, 1800, |x, y| {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        let grain = (seed >> 28) as u8;
        image::Rgb([(x / 12) as u8 ^ grain, (y / 8) as u8 + grain, ((x + y) / 20) as u8])
    });
    let mut png = Cursor::new(Vec::new());
    photo.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let png = png.into_inner();
    assert!(png.len() as u64 > MAX_INLINE_IMAGE);
    let content = convert_one(
        "# Doc\n\n![Photo](Doc.assets/photo.png)\n",
        &[("Doc.assets/photo.png", &png)],
    );
    let images = find(&content, "image");
    assert_eq!(images.len(), 1, "{content}");
    let src = images[0]["attrs"]["src"].as_str().unwrap();
    let data = base64::engine::general_purpose::STANDARD
        .decode(src.strip_prefix("data:image/jpeg;base64,").expect("JPEG"))
        .unwrap();
    let shrunk = image::load_from_memory(&data).unwrap();
    assert_eq!((shrunk.width(), shrunk.height()), (2000, 1200));
    assert!(find(&content, "attachment").is_empty(), "{content}");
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
    let report = plan_connect(&documents, &HashSet::new())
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
    let again = plan_connect(&documents, &pages.iter().map(|p| p.id.clone()).collect())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    assert_eq!((again.pages, again.skipped), (0, 4));
}
