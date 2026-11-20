//! Import depuis OneNote (#299) : conversion du contenu donné par Microsoft Graph.
//!
//! - [`html`] convertit le HTML d'une page en blocs de l'éditeur ;
//! - [`inkml`] convertit l'encre (InkML) en bloc dessin.
//!
//! La lecture (connexion, carnets, sections, pages, ressources) est dans le connecteur
//! `onenote` (`inkoi-connectors`) ; l'écriture suit la règle commune (`crate::import`) : rien
//! n'est écrasé, tout arrive dans un dossier créé pour l'occasion, en une transaction.

pub mod html;
pub mod inkml;

#[cfg(test)]
mod tests;
