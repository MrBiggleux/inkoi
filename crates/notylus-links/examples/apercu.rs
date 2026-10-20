//! Affiche l'aperçu d'une ou plusieurs adresses :
//! `cargo run -p notylus-links --example apercu -- https://fr.wikipedia.org`

#[tokio::main]
async fn main() {
    for url in std::env::args().skip(1) {
        match notylus_links::fetch_preview(&url).await {
            Ok(preview) => println!("{}", serde_json::to_string_pretty(&preview).unwrap()),
            Err(error) => eprintln!("{url} : {error}"),
        }
    }
}
