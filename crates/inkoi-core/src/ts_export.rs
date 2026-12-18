//! Types TypeScript du contrat, générés depuis le modèle Rust (#94) : `src/lib/generated/core.ts`.
//!
//! Le test compare le fichier enregistré à la génération : un champ ajouté, renommé ou retiré
//! côté Rust sans mise à jour de l'interface échoue ici (et en CI, qui lance `cargo test`).
//! Régénérer : `INKOI_BLESS=1 cargo test -p inkoi-core ts_export`.

use std::path::PathBuf;

use ts_rs::{Config, TS};

use crate::model::{
    NewPage, Page, PageDescription, PageKind, PageMeta, PageMetaPatch, PagePatch, PageSummary, TrashEntry,
};

fn generated() -> String {
    let cfg = Config::new();
    let mut out = String::from(
        "// Généré depuis `crates/inkoi-core/src/model.rs` par `ts_export.rs` : ne pas modifier.\n\
         // Régénérer : INKOI_BLESS=1 cargo test -p inkoi-core ts_export\n",
    );
    for decl in [
        PageKind::decl(&cfg),
        PageSummary::decl(&cfg),
        Page::decl(&cfg),
        NewPage::decl(&cfg),
        PagePatch::decl(&cfg),
        PageDescription::decl(&cfg),
        PageMeta::decl(&cfg),
        PageMetaPatch::decl(&cfg),
        TrashEntry::decl(&cfg),
        crate::journal::JournalStatus::decl(&cfg),
        crate::spaces::Space::decl(&cfg),
        crate::spaces::NewSpace::decl(&cfg),
        crate::spaces::SpacePatch::decl(&cfg),
        crate::book::BookFormat::decl(&cfg),
        crate::book::BookMargins::decl(&cfg),
        crate::book::BookFonts::decl(&cfg),
        crate::book::NoteNumbering::decl(&cfg),
        crate::book::BookContent::decl(&cfg),
        crate::book::BookRole::decl(&cfg),
        crate::book::BookPart::decl(&cfg),
        crate::book::BookOutline::decl(&cfg),
        crate::offline::CachedValue::decl(&cfg),
        crate::offline::OutboxStatus::decl(&cfg),
        crate::offline::OutboxItem::decl(&cfg),
        crate::database::SummaryGroup::decl(&cfg),
        crate::database::SummaryRow::decl(&cfg),
        crate::database::SummaryColumn::decl(&cfg),
        crate::dashboard::WidgetResult::decl(&cfg),
        crate::versions::VersionOrigin::decl(&cfg),
        crate::versions::VersionSummary::decl(&cfg),
        crate::versions::PageVersion::decl(&cfg),
        crate::versions::VersionPolicy::decl(&cfg),
        crate::versions::VersionsUsage::decl(&cfg),
        crate::awaiting_copy::AwaitingCopy::decl(&cfg),
        crate::lighten::LightenSkip::decl(&cfg),
        crate::lighten::LightenedPage::decl(&cfg),
        crate::lighten::LightenPlan::decl(&cfg),
        crate::lighten::PageWeight::decl(&cfg),
        crate::storage::StorageUsage::decl(&cfg),
        crate::storage::Compaction::decl(&cfg),
        crate::citations::CitationPlace::decl(&cfg),
        crate::citations::Citation::decl(&cfg),
        crate::citations::AttachmentStatus::decl(&cfg),
        crate::citations::AttachmentUse::decl(&cfg),
        crate::citations::Unreadable::decl(&cfg),
        crate::citations::AttachmentInventory::decl(&cfg),
        crate::citations::cleanup::Aside::decl(&cfg),
        crate::citations::cleanup::AsideReport::decl(&cfg),
        crate::writing::WritingDay::decl(&cfg),
        crate::writing::WritingStats::decl(&cfg),
        crate::manuscript::HeadingSource::decl(&cfg),
        crate::manuscript::HeadingRole::decl(&cfg),
        crate::manuscript::ManuscriptHeading::decl(&cfg),
        crate::manuscript::ManuscriptOutline::decl(&cfg),
        crate::manuscript::ManuscriptPlan::decl(&cfg),
        crate::manuscript::ManuscriptImported::decl(&cfg),
        crate::whiteboard::RegionKey::decl(&cfg),
        crate::whiteboard::Bounds::decl(&cfg),
        crate::whiteboard::WhiteboardRegionSummary::decl(&cfg),
        crate::whiteboard::WhiteboardRegion::decl(&cfg),
        crate::whiteboard::WhiteboardPlaceAt::decl(&cfg),
        crate::whiteboard::WhiteboardPlace::decl(&cfg),
        crate::whiteboard::WhiteboardWrite::decl(&cfg),
        crate::whiteboard_beside::NewWhiteboard::decl(&cfg),
        crate::whiteboard::WhiteboardItemWritten::decl(&cfg),
        crate::whiteboard::WhiteboardRenamed::decl(&cfg),
        crate::whiteboard::WhiteboardEnd::decl(&cfg),
        crate::whiteboard::WhiteboardWritten::decl(&cfg),
    ] {
        out.push_str("\nexport ");
        out.push_str(&decl);
        out.push('\n');
    }
    out.push_str(&format!(
        "\n/** Types de page connus de cette version, dans l'ordre du menu « Nouveau ». */\nexport const PAGE_KINDS: readonly PageKind[] = [{}];\n",
        PageKind::KNOWN
            .iter()
            .map(|k| format!("\"{}\"", k.as_str()))
            .collect::<Vec<_>>()
            .join(", ")
    ));
    // Miroir de `content::current_schema` : l'interface s'en sert pour n'ouvrir aucun éditeur sur
    // une page d'un schéma plus récent ; elle ne décide jamais du schéma d'un contenu (ADR 0006).
    let schemas = |schema: fn(&PageKind) -> Option<u16>| {
        PageKind::KNOWN
            .iter()
            .map(|k| format!("{}: {}", k.as_str(), schema(k).unwrap_or(crate::content::FIRST_SCHEMA)))
            .collect::<Vec<_>>()
            .join(", ")
    };
    out.push_str(&format!(
        "\n/** Dernier schéma de contenu que cette version sait lire et écrire, par type de page. */\nexport const CURRENT_SCHEMAS: Readonly<Record<PageKind, number>> = {{ {} }};\n",
        schemas(crate::content::current_schema)
    ));
    out.push_str(&format!(
        "\n/** Schéma d'une page neuve, sans contenu, par type de page. */\nexport const EMPTY_SCHEMAS: Readonly<Record<PageKind, number>> = {{ {} }};\n",
        schemas(crate::content::empty_schema)
    ));
    out
}

#[test]
fn ts_export_is_up_to_date() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../src/lib/generated/core.ts");
    let fresh = generated();
    if std::env::var_os("INKOI_BLESS").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &fresh).unwrap();
        return;
    }
    let saved = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        saved == fresh,
        "src/lib/generated/core.ts n'est plus à jour : INKOI_BLESS=1 cargo test -p inkoi-core ts_export\n\n{fresh}"
    );
}
