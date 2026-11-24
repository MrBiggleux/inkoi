use super::*;

fn base() -> Url {
    Url::parse("https://cuisine.example.org/recettes/tarte").unwrap()
}

#[test]
fn recette_simple() {
    let recipe = parse_recipe(&base(), include_str!("fixtures/simple.html")).unwrap();
    assert_eq!(recipe.title, "Tarte aux pommes de Mamie");
    assert_eq!(
        recipe.description.as_deref(),
        Some("Une tarte fine, croustillante et peu sucrée.")
    );
    assert_eq!(
        recipe.image.as_deref(),
        Some("https://cuisine.example.org/photos/tarte.jpg")
    );
    assert_eq!(recipe.servings, Some(6.0));
    assert_eq!(recipe.yield_text, None);
    assert_eq!(
        (recipe.prep_minutes, recipe.cook_minutes, recipe.total_minutes),
        (Some(20), Some(35), Some(55))
    );
    assert_eq!(recipe.category.as_deref(), Some("Dessert"));
    assert_eq!(recipe.ingredients.len(), 4);
    assert_eq!(
        recipe.ingredients[3],
        "2 cuillères à soupe de sucre & un peu de cannelle"
    );
    assert_eq!(
        recipe.steps,
        [
            "Préchauffer le four à 180 °C.",
            "Étaler la pâte dans le moule.",
            "Disposer les pommes en rosace, parsemer de beurre et de sucre.",
            "Cuire 35 min."
        ]
    );
    assert!(recipe.missing.is_empty(), "{:?}", recipe.missing);
}

#[test]
fn recette_dans_un_graphe_avec_sections() {
    let recipe = parse_recipe(&base(), include_str!("fixtures/graph.html")).unwrap();
    assert_eq!(recipe.title, "Lemon & poppy seed cookies");
    assert_eq!(
        recipe.image.as_deref(),
        Some("https://cdn.example.org/cookies-1200.jpg")
    );
    assert_eq!(recipe.servings, Some(24.0));
    assert_eq!(recipe.yield_text.as_deref(), Some("24 cookies"));
    assert_eq!(recipe.total_minutes, Some(70));
    assert_eq!(recipe.prep_minutes, None);
    assert_eq!(recipe.category.as_deref(), Some("Snack, Baking"));
    assert_eq!(recipe.ingredients, ["250 g flour", "1 lemon, zested", "100 g sugar"]);
    assert_eq!(
        recipe.steps,
        [
            "Mix the flour and the sugar.",
            "Add the lemon zest.",
            "Bake for 12 min at 180 °C."
        ]
    );
    assert!(recipe.missing.is_empty(), "{:?}", recipe.missing);
}

#[test]
fn page_sans_recette() {
    assert_eq!(parse_recipe(&base(), include_str!("fixtures/none.html")), None);
    assert_eq!(parse_recipe(&base(), "<p>rien</p>"), None);
}

#[test]
fn champs_manquants_signales() {
    let html = r#"<script type="application/ld+json">{"@type":"Recipe","name":"Pain","recipeIngredient":["500 g de farine"]}</script>"#;
    let recipe = parse_recipe(&base(), html).unwrap();
    assert_eq!(recipe.missing, ["photo", "servings", "times", "steps", "category"]);
    // Rien n'est inventé : les champs absents restent vides.
    assert!(recipe.steps.is_empty() && recipe.image.is_none() && recipe.servings.is_none());
}

#[test]
fn durees_iso_8601() {
    assert_eq!(iso_minutes("PT1H30M"), Some(90));
    assert_eq!(iso_minutes("PT90M"), Some(90));
    assert_eq!(iso_minutes("P0DT0H20M"), Some(20));
    assert_eq!(iso_minutes("P1D"), Some(1440));
    assert_eq!(iso_minutes("pt45s"), Some(1));
    assert_eq!(iso_minutes("PT0M"), None);
    assert_eq!(iso_minutes("20 minutes"), None);
    assert_eq!(iso_minutes("PT20"), None);
}

#[test]
fn entites_et_balises() {
    assert_eq!(
        clean("Cuire <b>doucement</b>&nbsp;: 2&frac12; h &#233;t&#xE9;"),
        "Cuire doucement : 2½ h été"
    );
    assert_eq!(decode_entities("a & b &unknown; c"), "a & b &unknown; c");
}

#[test]
fn image_non_web_refusee() {
    let html =
        r#"<script type="application/ld+json">{"@type":"Recipe","name":"X","image":"javascript:alert(1)"}</script>"#;
    assert_eq!(parse_recipe(&base(), html).unwrap().image, None);
}
