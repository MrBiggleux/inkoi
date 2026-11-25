// Évite l'ouverture d'une console supplémentaire sous Windows en release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Serveur MCP (lancé par un assistant externe, transport stdio, C4b.3) : avant tout le
    // reste, l'instance unique renverrait sinon l'appel à la fenêtre ouverte.
    if let Some(code) = inkoi_lib::run_mcp_if_asked() {
        std::process::exit(code);
    }
    inkoi_lib::run()
}
