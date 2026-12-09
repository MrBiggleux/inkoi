//! Réimport depuis Craft (`crate::import::reimport`) : scénario complet par un export, puis par
//! l'API Craft Connect ; pages importées avant le suivi des empreintes.

use serde_json::json;

use super::*;
use crate::import::reimport::Reimport;
use crate::model::{PageMetaPatch, PagePatch};
use crate::notion::NotionReport;
use crate::versions::VersionOrigin;
use crate::Page;

const FOLDER: &str = "Importé de Craft";

/// Premier export : un document, trois sous-pages, un fichier joint, une note.
fn first_export() -> Vec<u8> {
    zip_of(&[
        (
            "Espace/Atlas.md",
            b"# Projet Atlas\n\nVoir [Lancement](Atlas/Lancement.md), [Budget](Atlas/Budget.md) et [Annexe](Atlas/Annexe.md).\n\n- [ ] Relire\n",
        ),
        ("Espace/Atlas/Lancement.md", b"# Lancement\n\nDate \xc3\xa0 fixer.\n"),
        ("Espace/Atlas/Budget.md", b"# Budget\n\nDevis en attente.\n"),
        ("Espace/Atlas/Annexe.md", b"# Annexe\n\nNotes diverses.\n"),
        ("Espace/Atlas.assets/devis.pdf", b"%PDF-1.4"),
        ("Espace/Notes.md", b"# Notes\n\nRien de neuf.\n"),
    ])
}

/// Le même espace plus tard : Atlas, Lancement et Budget ont changé, Annexe et le devis ont
/// disparu, Planning est une sous-page nouvelle, Notes est la même.
fn second_export() -> Vec<u8> {
    zip_of(&[
        (
            "Espace/Atlas.md",
            b"# Projet Atlas\n\nVoir [Lancement](Atlas/Lancement.md), [Budget](Atlas/Budget.md) et [Planning](Atlas/Planning.md).\n\n- [x] Relire\n",
        ),
        ("Espace/Atlas/Lancement.md", b"# Lancement\n\nLe 12 janvier.\n"),
        ("Espace/Atlas/Budget.md", b"# Budget\n\nDevis sign\xc3\xa9.\n"),
        ("Espace/Atlas/Planning.md", b"# Planning\n\nTrois \xc3\xa9tapes.\n"),
        ("Espace/Notes.md", b"# Notes\n\nRien de neuf.\n"),
    ])
}

fn import(store: &SqliteStore, dir: &std::path::Path, export: Vec<u8>) -> NotionReport {
    plan(Cursor::new(export), &HashSet::new())
        .unwrap()
        .commit(store, dir, FOLDER)
        .unwrap()
}

fn reimport(store: &SqliteStore, dir: &std::path::Path, export: Vec<u8>, mode: Reimport) -> NotionReport {
    plan(Cursor::new(export), &HashSet::new())
        .unwrap()
        .commit_reimport(store, dir, FOLDER, mode)
        .unwrap()
}

fn by_title(store: &SqliteStore, title: &str) -> Page {
    let pages = store.list_pages().unwrap();
    let summary = pages
        .iter()
        .find(|p| p.title == title)
        .unwrap_or_else(|| panic!("{title} absent"));
    store.get_page(&summary.id).unwrap()
}

fn issues(report: &NotionReport, code: IssueCode) -> Vec<(String, String)> {
    report
        .issues
        .iter()
        .filter(|i| i.code == code)
        .map(|i| (i.page.clone(), i.detail.clone()))
        .collect()
}

/// Versions « avant un import » d'une page, de la plus récente à la plus ancienne.
fn before_import(store: &SqliteStore, id: &str) -> Vec<Page> {
    store
        .list_versions(id)
        .unwrap()
        .into_iter()
        .filter(|v| v.origin == VersionOrigin::BeforeImport)
        .map(|v| store.get_version(&v.id).unwrap().page)
        .collect()
}

/// La page telle que l'éditeur l'enregistre après un simple clic : ses attributs par défaut et
/// un paragraphe vide à la fin (voir `reimport::canonical`).
fn saved_by_the_editor(store: &SqliteStore, id: &str) {
    let mut content = store.get_page(id).unwrap().content;
    for item in find(&content.clone(), "taskItem") {
        assert_eq!(item["attrs"], json!({ "checked": false }));
    }
    fn fill(node: &mut Value) {
        if node["type"] == "taskItem" {
            node["attrs"]["reminder"] = json!("none");
            node["attrs"]["flagged"] = json!(false);
        }
        if node["type"] == "paragraph" {
            node["attrs"] = json!({ "textAlign": null });
        }
        if let Some(children) = node.get_mut("content").and_then(Value::as_array_mut) {
            children.iter_mut().for_each(fill);
        }
    }
    fill(&mut content);
    content["content"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "type": "paragraph", "attrs": { "textAlign": null } }));
    store
        .update_page(
            id,
            PagePatch {
                content: Some(content),
                ..Default::default()
            },
        )
        .unwrap();
}

fn write(store: &SqliteStore, id: &str, text: &str) {
    store
        .update_page(
            id,
            PagePatch {
                content: Some(b::doc(vec![b::paragraph(vec![b::text(text, &[])])])),
                ..Default::default()
            },
        )
        .unwrap();
}

#[test]
fn reimport_d_un_export_sans_rien_perdre() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let first = import(&store, dir.path(), first_export());
    assert_eq!((first.pages, first.attachments), (6, 1), "{first:#?}");
    let (atlas, lancement, budget, annexe, notes) = (
        by_title(&store, "Projet Atlas"),
        by_title(&store, "Lancement"),
        by_title(&store, "Budget"),
        by_title(&store, "Annexe"),
        by_title(&store, "Notes"),
    );
    let files = || std::fs::read_dir(dir.path()).unwrap().count();
    assert_eq!(files(), 1);

    // Dans Inkoi : Budget est réécrite ; Atlas est seulement ouverte (l'éditeur l'enregistre sous
    // sa forme), étiquetée, habillée et rangée ailleurs.
    write(&store, &budget.id, "Devis refusé, à renégocier.");
    saved_by_the_editor(&store, &atlas.id);
    let elsewhere = store
        .create_page(crate::NewPage {
            parent_id: None,
            title: "Mes projets".into(),
            icon: None,
            kind: PageKind::Folder,
        })
        .unwrap();
    store
        .update_page_fields(
            &atlas.id,
            PagePatch {
                parent_id: Some(Some(elsewhere.id.clone())),
                icon: Some(Some("🧭".into())),
                ..Default::default()
            },
        )
        .unwrap();
    store
        .update_page_meta(
            &atlas.id,
            PageMetaPatch {
                tags: Some(vec!["client".into()]),
                appearance: Some(Some(json!({ "font": "serif" }))),
                ..Default::default()
            },
        )
        .unwrap();
    let old_atlas = store.get_page(&atlas.id).unwrap();

    // Sans l'option, rien ne change : les pages déjà là sont ignorées.
    let existing: HashSet<String> = store.list_pages().unwrap().into_iter().map(|p| p.id).collect();
    let skipped = plan(Cursor::new(second_export()), &existing)
        .unwrap()
        .commit(&store, dir.path(), FOLDER)
        .unwrap();
    assert_eq!(
        (skipped.pages, skipped.skipped, skipped.updated),
        (1, 4, 0),
        "{skipped:#?}"
    );
    assert_eq!(store.get_page(&lancement.id).unwrap().content, lancement.content);
    store.delete_page(&by_title(&store, "Planning").id).unwrap();

    // Réimport avec l'option.
    let report = reimport(&store, dir.path(), second_export(), Reimport::Update);
    assert_eq!(
        (
            report.pages,
            report.updated,
            report.kept,
            report.unchanged,
            report.skipped
        ),
        (1, 2, 1, 1, 0),
        "{report:#?}"
    );
    // Aucun dossier d'accueil : la page nouvelle va sous son parent, déjà là.
    assert_eq!(report.folder_id, None);

    // Page modifiée dans Inkoi : gardée telle quelle, nommée, sans version.
    assert_eq!(
        text_of(&store.get_page(&budget.id).unwrap().content),
        "Devis refusé, à renégocier."
    );
    assert_eq!(
        issues(&report, IssueCode::KeptModified),
        [("Budget".into(), String::new())]
    );
    assert!(before_import(&store, &budget.id).is_empty());

    // Page seulement ouverte : mise à jour, version d'avant gardée ; identifiant, place, icône,
    // étiquettes, apparence et liens entrants gardés.
    let new_atlas = store.get_page(&atlas.id).unwrap();
    assert_eq!(find(&new_atlas.content, "taskItem")[0]["attrs"]["checked"], true);
    assert_eq!(new_atlas.parent_id.as_deref(), Some(elsewhere.id.as_str()));
    assert_eq!(new_atlas.icon.as_deref(), Some("🧭"));
    assert_eq!(new_atlas.position, old_atlas.position);
    let meta = store.page_meta(&atlas.id).unwrap();
    assert_eq!(meta.tags, ["client"]);
    assert_eq!(meta.appearance, Some(json!({ "font": "serif" })));
    let versions = before_import(&store, &atlas.id);
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].content, old_atlas.content);
    // Sous-pages toujours rattachées à la page, où qu'elle soit ; liens vers elle intacts.
    let planning = by_title(&store, "Planning");
    assert_eq!(planning.parent_id.as_deref(), Some(atlas.id.as_str()));
    assert_eq!(
        store.get_page(&lancement.id).unwrap().parent_id.as_deref(),
        Some(atlas.id.as_str())
    );
    let targets: Vec<_> = find(&new_atlas.content, "pageMention")
        .iter()
        .map(|m| m["attrs"]["pageId"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(targets, [lancement.id.clone(), budget.id.clone(), planning.id.clone()]);

    // Page intacte : mise à jour, avec sa version d'avant.
    assert_eq!(
        text_of(&store.get_page(&lancement.id).unwrap().content),
        "Le 12 janvier."
    );
    assert_eq!(before_import(&store, &lancement.id)[0].content, lancement.content);

    // Page identique : ni réécrite, ni versionnée.
    let same = store.get_page(&notes.id).unwrap();
    assert_eq!((same.updated_at, same.content), (notes.updated_at, notes.content));
    assert!(store.list_versions(&notes.id).unwrap().is_empty());

    // Sous-page et fichier absents de la source : jamais supprimés, signalés.
    assert_eq!(store.get_page(&annexe.id).unwrap().content, annexe.content);
    assert_eq!(
        issues(&report, IssueCode::MissingInSource),
        [("Projet Atlas".into(), "Annexe".into())]
    );
    assert_eq!(
        issues(&report, IssueCode::AttachmentDropped),
        [("Projet Atlas".into(), "devis.pdf".into())]
    );
    assert_eq!(files(), 1);

    // Troisième import : rien ne change, rien n'est écrit.
    let snapshot = |store: &SqliteStore| -> Vec<(String, String, usize)> {
        let mut pages: Vec<_> = store
            .all_pages()
            .unwrap()
            .into_iter()
            .map(|p| {
                let versions = store.list_versions(&p.id).unwrap().len();
                (p.id, format!("{} {} {}", p.title, p.updated_at, p.content), versions)
            })
            .collect();
        pages.sort();
        pages
    };
    let before = snapshot(&store);
    let third = reimport(&store, dir.path(), second_export(), Reimport::Update);
    assert_eq!(
        (
            third.pages,
            third.updated,
            third.kept,
            third.unchanged,
            third.attachments
        ),
        (0, 0, 1, 4, 0),
        "{third:#?}"
    );
    assert_eq!(snapshot(&store), before);
    assert_eq!(files(), 1);

    // « Remplacer aussi les pages modifiées » : Budget suit la source, sa version reste.
    let replaced = reimport(&store, dir.path(), second_export(), Reimport::Replace);
    assert_eq!(
        (replaced.pages, replaced.updated, replaced.kept, replaced.unchanged),
        (0, 1, 0, 4),
        "{replaced:#?}"
    );
    assert_eq!(text_of(&store.get_page(&budget.id).unwrap().content), "Devis signé.");
    assert_eq!(
        text_of(&before_import(&store, &budget.id)[0].content),
        "Devis refusé, à renégocier."
    );
    let last = reimport(&store, dir.path(), second_export(), Reimport::Update);
    assert_eq!((last.updated, last.kept, last.unchanged), (0, 0, 5), "{last:#?}");
    assert!(last.issues.iter().all(|i| i.code == IssueCode::MissingInSource));
}

#[test]
fn page_modifiee_dans_inkoi_nommee_meme_si_la_source_n_a_rien_de_neuf() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    import(&store, dir.path(), first_export());
    let notes = by_title(&store, "Notes");
    write(&store, &notes.id, "Complétée dans Inkoi.");
    // La source est celle du premier import : la page modifiée est tout de même gardée et nommée.
    let report = reimport(&store, dir.path(), first_export(), Reimport::Update);
    assert_eq!(
        (report.pages, report.updated, report.kept, report.unchanged),
        (0, 0, 1, 4),
        "{report:#?}"
    );
    assert_eq!(
        issues(&report, IssueCode::KeptModified),
        [("Notes".into(), String::new())]
    );
    assert_eq!(report.issues.len(), 1, "{report:#?}");
    assert_eq!(
        text_of(&store.get_page(&notes.id).unwrap().content),
        "Complétée dans Inkoi."
    );
    assert!(store.list_versions(&notes.id).unwrap().is_empty());
    // Le même fichier garde son identifiant : il n'est pas copié une seconde fois.
    assert_eq!(report.attachments, 0);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);

    // « Remplacer » : elle reprend le contenu de la source, sa version d'Inkoi est gardée.
    let replaced = reimport(&store, dir.path(), first_export(), Reimport::Replace);
    assert_eq!(
        (replaced.updated, replaced.kept, replaced.unchanged),
        (1, 0, 4),
        "{replaced:#?}"
    );
    assert_eq!(text_of(&store.get_page(&notes.id).unwrap().content), "Rien de neuf.");
    assert_eq!(
        text_of(&before_import(&store, &notes.id)[0].content),
        "Complétée dans Inkoi."
    );
}

#[test]
fn pages_importees_avant_le_suivi_tenues_pour_modifiees_dans_le_doute() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    import(&store, dir.path(), first_export());
    // Comme un import d'avant ce suivi : aucune empreinte.
    store.conn.execute("DELETE FROM page_imports", []).unwrap();
    let (lancement, budget, notes) = (
        by_title(&store, "Lancement"),
        by_title(&store, "Budget"),
        by_title(&store, "Notes"),
    );
    assert_eq!(store.import_fingerprint(&notes.id).unwrap(), None);
    // Budget a été renommée puis remise à son nom : son contenu est celui de l'import, mais elle
    // a été réécrite depuis sa création.
    for title in ["Budget 2027", "Budget"] {
        store
            .update_page_fields(
                &budget.id,
                PagePatch {
                    title: Some(title.into()),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    let report = reimport(&store, dir.path(), second_export(), Reimport::Update);
    // Jamais réécrite depuis sa création : mise à jour, version gardée.
    assert_eq!(
        text_of(&store.get_page(&lancement.id).unwrap().content),
        "Le 12 janvier."
    );
    assert_eq!(before_import(&store, &lancement.id)[0].content, lancement.content);
    // Réécrite depuis : dans le doute, gardée et nommée.
    assert_eq!(store.get_page(&budget.id).unwrap().content, budget.content);
    assert_eq!(
        issues(&report, IssueCode::KeptModified),
        [("Budget".into(), String::new())]
    );
    // Identique à la source : inchangée, et suivie désormais.
    assert!(store.import_fingerprint(&notes.id).unwrap().is_some());
    assert_eq!(
        (report.pages, report.updated, report.kept, report.unchanged),
        (1, 2, 1, 1),
        "{report:#?}"
    );
    // Sans suivi, une sous-page disparue n'est pas reconnue cette fois-ci ; elle le sera ensuite.
    assert!(issues(&report, IssueCode::MissingInSource).is_empty());

    // L'utilisateur accepte de la remplacer : version gardée.
    let replaced = reimport(&store, dir.path(), second_export(), Reimport::Replace);
    assert_eq!((replaced.updated, replaced.kept), (1, 0), "{replaced:#?}");
    assert_eq!(text_of(&store.get_page(&budget.id).unwrap().content), "Devis signé.");
    assert_eq!(before_import(&store, &budget.id)[0].content, budget.content);
}

#[test]
fn page_devenue_autre_chose_jamais_touchee() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    import(&store, dir.path(), first_export());
    let (lancement, budget) = (by_title(&store, "Lancement"), by_title(&store, "Budget"));
    // Contenu abîmé hors de l'application ; page à la corbeille.
    store.corrupt_content_for_tests(&lancement.id);
    store.trash_page(&budget.id).unwrap();
    let report = reimport(&store, dir.path(), second_export(), Reimport::Replace);
    // Illisible : gardée même avec « Remplacer ». À la corbeille : recréée, comme avant.
    assert!(issues(&report, IssueCode::KeptModified).contains(&("Lancement".into(), String::new())));
    assert!(matches!(
        store.get_page(&lancement.id),
        Err(crate::CoreError::CorruptContent(_))
    ));
    assert_eq!(text_of(&store.get_page(&budget.id).unwrap().content), "Devis signé.");
}

#[test]
fn page_qui_attend_son_journal_passee_et_le_reimport_continue() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    import(&store, dir.path(), first_export());
    let (lancement, budget) = (by_title(&store, "Lancement"), by_title(&store, "Budget"));
    // Comme une page reçue d'un appareil qui la tient en Yjs, avant son journal (#646).
    store.await_doc_state(&lancement.id).unwrap();
    let report = reimport(&store, dir.path(), second_export(), Reimport::Replace);
    // Gardée telle quelle, même avec « Remplacer » ; les autres pages sont mises à jour.
    assert!(issues(&report, IssueCode::KeptModified).contains(&("Lancement".into(), String::new())));
    assert_eq!(store.get_page(&lancement.id).unwrap().content, lancement.content);
    assert!(before_import(&store, &lancement.id).is_empty());
    assert_eq!(text_of(&store.get_page(&budget.id).unwrap().content), "Devis signé.");
}

#[test]
fn reimport_par_l_api_craft_connect() {
    use connect::ConnectDocument;
    let documents = |lancement: &str, budget: &str, last: &str| {
        vec![
            ConnectDocument {
                id: "DOC-1".into(),
                title: "Projet Atlas".into(),
                markdown: format!(
                    "Voir la suite.\n\n<page id=\"P-1\"><pageTitle>Lancement</pageTitle><content>\n  {lancement}\n</content></page>\n<page id=\"P-2\"><pageTitle>Budget</pageTitle><content>{budget}</content></page>\n{last}"
                ),
            },
            ConnectDocument {
                id: "DOC-2".into(),
                title: "Notes".into(),
                markdown: "- [ ] à faire".into(),
            },
        ]
    };
    let annexe = "<page id=\"P-3\"><pageTitle>Annexe</pageTitle><content>Notes diverses</content></page>\n";
    let planning = "<page id=\"P-4\"><pageTitle>Planning</pageTitle><content>Trois étapes</content></page>\n";
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let first = plan_connect(
        &documents("Date à fixer.", "Devis en attente.", annexe),
        &RemoteImages::default(),
        &HashSet::new(),
    )
    .unwrap()
    .commit(&store, dir.path(), FOLDER)
    .unwrap();
    assert_eq!(first.pages, 5, "{first:#?}");
    let (atlas, lancement, budget, notes) = (
        by_title(&store, "Projet Atlas"),
        by_title(&store, "Lancement"),
        by_title(&store, "Budget"),
        by_title(&store, "Notes"),
    );
    assert_eq!(connect_page_id("DOC-1").as_deref(), Some(atlas.id.as_str()));

    // Budget est modifiée dans Inkoi, Notes seulement ouverte ; Craft change entre-temps.
    write(&store, &budget.id, "Devis refusé.");
    saved_by_the_editor(&store, &notes.id);
    let changed = documents("Le 12 janvier.", "Devis signé.", planning);
    let again = |mode| {
        plan_connect(&changed, &RemoteImages::default(), &HashSet::new())
            .unwrap()
            .commit_reimport(&store, dir.path(), FOLDER, mode)
            .unwrap()
    };
    let report = again(Reimport::Update);
    assert_eq!(
        (report.pages, report.updated, report.kept, report.unchanged),
        (1, 2, 1, 1),
        "{report:#?}"
    );
    // La page modifiée est gardée et nommée.
    assert_eq!(text_of(&store.get_page(&budget.id).unwrap().content), "Devis refusé.");
    assert_eq!(
        issues(&report, IssueCode::KeptModified),
        [("Budget".into(), String::new())]
    );
    // Les autres sont mises à jour, version d'avant gardée ; la sous-page nouvelle arrive sous
    // son document, celle qui a disparu de Craft reste.
    assert_eq!(
        text_of(&store.get_page(&lancement.id).unwrap().content),
        "Le 12 janvier."
    );
    assert_eq!(before_import(&store, &lancement.id)[0].content, lancement.content);
    let new_atlas = store.get_page(&atlas.id).unwrap();
    let planning = by_title(&store, "Planning");
    assert_eq!(planning.parent_id.as_deref(), Some(atlas.id.as_str()));
    assert!(
        new_atlas.content.to_string().contains(&planning.id),
        "{}",
        new_atlas.content
    );
    assert_eq!(before_import(&store, &atlas.id)[0].content, atlas.content);
    assert_eq!(by_title(&store, "Annexe").parent_id.as_deref(), Some(atlas.id.as_str()));
    assert_eq!(
        issues(&report, IssueCode::MissingInSource),
        [("Projet Atlas".into(), "Annexe".into())]
    );
    // Ouverte sans être modifiée, et la même dans Craft : inchangée.
    assert!(before_import(&store, &notes.id).is_empty());

    // Troisième import : rien ne change.
    let versions = |store: &SqliteStore| -> usize {
        store
            .list_pages()
            .unwrap()
            .iter()
            .map(|p| store.list_versions(&p.id).unwrap().len())
            .sum()
    };
    let (count, stamp) = (versions(&store), store.get_page(&atlas.id).unwrap().updated_at);
    let third = again(Reimport::Update);
    assert_eq!(
        (third.pages, third.updated, third.kept, third.unchanged),
        (0, 0, 1, 4),
        "{third:#?}"
    );
    assert_eq!(versions(&store), count);
    assert_eq!(store.get_page(&atlas.id).unwrap().updated_at, stamp);
}

/// Petite image en PNG, différente selon `seed`.
fn picture(seed: u8) -> Vec<u8> {
    let image = image::RgbImage::from_fn(40, 20, |x, y| image::Rgb([x as u8 ^ seed, y as u8, seed]));
    let mut png = Cursor::new(Vec::new());
    image.write_to(&mut png, image::ImageFormat::Png).unwrap();
    png.into_inner()
}

/// Lot M1.4 : les images sont des pièces jointes, et leur identifiant vient de leur contenu. Un
/// réimport de la même source reconnaît la page inchangée et ne laisse aucun fichier en double.
#[test]
fn reimport_avec_images_sans_fichier_en_double() {
    let export = |image: &[u8]| {
        zip_of(&[
            (
                "Espace/Carnet.md",
                "# Carnet\n\n![Le port](Carnet.assets/port.png)\n\nTexte.\n".as_bytes(),
            ),
            ("Espace/Carnet.assets/port.png", image),
        ])
    };
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let files = || std::fs::read_dir(dir.path()).unwrap().count();
    let image_of = |store: &SqliteStore| {
        let content = by_title(store, "Carnet").content;
        check::attached(find(&content, "image")[0]).to_owned()
    };

    let first = import(&store, dir.path(), export(&picture(1)));
    assert_eq!((first.pages, first.attachments, files()), (2, 1, 1), "{first:#?}");
    let before = image_of(&store);

    // Même export : page inchangée, aucun fichier de plus.
    let same = reimport(&store, dir.path(), export(&picture(1)), Reimport::Update);
    assert_eq!(
        (same.pages, same.updated, same.unchanged, same.attachments, files()),
        (0, 0, 1, 0, 1),
        "{same:#?}"
    );
    assert_eq!(image_of(&store), before);

    // L'image a changé dans la source : la page est mise à jour et cite la nouvelle ; le fichier de
    // l'ancienne reste (aucune pièce jointe n'est supprimée). Même texte de remplacement : c'est
    // une image remplacée, pas une image abandonnée.
    let changed = reimport(&store, dir.path(), export(&picture(2)), Reimport::Update);
    assert_eq!(
        (changed.updated, changed.attachments, files()),
        (1, 1, 2),
        "{changed:#?}"
    );
    let after = image_of(&store);
    assert_ne!(after, before);
    assert!(dir.path().join(&before).exists() && dir.path().join(&after).exists());
    assert!(
        issues(&changed, IssueCode::AttachmentDropped).is_empty(),
        "{changed:#?}"
    );

    // L'image a disparu de la source : la page ne la cite plus, et le rapport la nomme.
    let without = zip_of(&[("Espace/Carnet.md", "# Carnet\n\nTexte.\n".as_bytes())]);
    let gone = reimport(&store, dir.path(), without, Reimport::Update);
    assert_eq!((gone.updated, gone.attachments, files()), (1, 0, 2), "{gone:#?}");
    assert!(find(&by_title(&store, "Carnet").content, "image").is_empty());
    assert_eq!(
        issues(&gone, IssueCode::AttachmentDropped),
        [("Carnet".to_owned(), "Le port".to_owned())]
    );
}
