use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("page introuvable : {0}")]
    PageNotFound(String),
    #[error("une page ne peut pas être placée dans elle-même ou dans une de ses sous-pages")]
    InvalidParent,
    #[error("erreur de base de données : {0}")]
    Database(#[from] rusqlite::Error),
    #[error("erreur de sérialisation : {0}")]
    Serde(#[from] serde_json::Error),
    /// Une page de même identifiant existe déjà (restauration depuis la corbeille).
    #[error("une page de même identifiant existe déjà : {0}")]
    AlreadyExists(String),
    /// Contenu de page illisible, mis en quarantaine (`pages_quarantine`) et jamais remplacé.
    #[error("contenu illisible, mis en quarantaine : {0}")]
    CorruptContent(String),
    /// Sauvegarde avant migration impossible : la base n'est pas migrée.
    #[error("sauvegarde avant migration impossible : {0}")]
    Backup(std::io::Error),
    /// Fichier d'une pièce jointe impossible à écrire (disque plein, dossier illisible) : la page
    /// que l'on allégeait reste comme elle était.
    #[error("pièce jointe impossible à écrire : {0}")]
    Attachment(std::io::Error),
    /// Dossier des pièces jointes impossible à parcourir (M2.2) : leur inventaire n'est pas fait.
    #[error("dossier des pièces jointes illisible : {0}")]
    AttachmentFolder(std::io::Error),
    /// Filtre ou tri qu'il faut laisser à l'interface (formule, texte localisé) : `{0}` dit lequel.
    #[error("requête non prise en charge par le cœur : {0}")]
    UnsupportedQuery(String),
    /// Connexion inutilisable : un fil s'est interrompu en la tenant (verrou empoisonné).
    #[error("base de données indisponible")]
    Unavailable,
    /// Contenu d'un type ou d'un schéma inconnu de cette version : lisible, jamais réécrit (#94).
    #[error("contenu en lecture seule pour cette version : {0}")]
    ReadOnlyContent(String),
    /// Page, ou partie d'un carnet, reçue d'un autre appareil avant son journal Yjs : elle se
    /// lit, et ne s'écrit qu'une fois le journal arrivé (#646). L'écrire alignerait l'état sur un
    /// contenu qui ne l'a pas absorbé.
    #[error("page en attente de son journal : {0}")]
    AwaitingJournal(String),
    /// Copie modifiable demandée pour une page qui n'attend pas son journal (#649) : il y a la
    /// duplication pour elle.
    #[error("la page n'attend pas son journal : {0}")]
    NotAwaitingJournal(String),
    /// Création d'une page d'un type que cette version ne connaît pas.
    #[error("type de page inconnu : {0}")]
    UnknownKind(String),
    /// Contenu dont la forme ne correspond pas à son type (document sans nœud `doc`…).
    #[error("contenu invalide pour la page {page} : {reason}")]
    InvalidContent { page: String, reason: String },
    /// Objet d'un tableau blanc écrit par l'interface au-delà des bornes du plan (ADR 0023 §3),
    /// `<tableau>/<objet>` : rien n'est écrit.
    #[error("objet au-delà des bornes du tableau : {0}")]
    WhiteboardOutOfBounds(String),
    /// Mise à jour Yjs d'un document qui suppose une structure ou une suppression que le cœur
    /// n'a pas (#635) : gardée, elle resterait en attente pour toujours, avec tout ce que le même
    /// client écrirait ensuite. Rien n'est écrit ; l'éditeur renvoie ce qui manque.
    #[error("mise à jour Yjs incomplète pour la page {0} : une écriture précédente manque")]
    DocUpdateIncomplete(String),
    /// Image à déplacer entre le contenu d'une ligne et sa couverture : la couverture ou l'image
    /// a changé entre-temps (`<base>/<ligne>`) ; rien n'est écrit.
    #[error("la couverture ou l'image a changé entre-temps : {0}")]
    RowImageChanged(String),
    /// Ce déplacement ferait disparaître une image de la ligne (`<base>/<ligne>`) : refusé.
    #[error("une image disparaîtrait de la ligne : {0}")]
    RowImageLost(String),
    /// L'image intégrée (`data:`) que ce geste mettrait en couverture ne peut pas sortir en pièce
    /// jointe (illisible, ou d'un type que tous les appareils n'affichent pas) : rien n'est écrit.
    #[error("image intégrée impossible à sortir en pièce jointe : {0}")]
    ImageNotAttachable(String),
    /// L'image que ce geste mettrait en couverture d'une entrée du journal y resterait intégrée
    /// (ADR 0020 §2), dans un format que le bandeau n'affiche pas (SVG, BMP…) : rien n'est écrit.
    #[error("image dans un format que la couverture n'affiche pas : {0}")]
    CoverNotShown(String),
    /// Entrée du journal lue ou écrite alors qu'il est verrouillé (#111) ; vide : le journal.
    #[error("journal verrouillé : {0}")]
    JournalLocked(String),
    #[error("phrase secrète du journal incorrecte")]
    JournalWrongPassphrase,
    #[error("clé de secours du journal incorrecte")]
    JournalWrongRecovery,
    #[error("le verrouillage du journal est déjà activé")]
    JournalAlreadyEnabled,
    #[error("le verrouillage du journal n'est pas activé")]
    JournalNotEnabled,
    /// Enveloppe ou entrée scellée abîmée : jamais remplacée.
    #[error("journal illisible")]
    JournalCorrupt,
    /// Espace inconnu (E1.3, ADR 0017).
    #[error("espace introuvable : {0}")]
    SpaceNotFound(String),
    /// Un espace qui contient des pages ne se supprime pas.
    #[error("l'espace contient des pages : {0}")]
    SpaceNotEmpty(String),
    /// Le dernier espace ne se supprime pas.
    #[error("le dernier espace ne peut pas être supprimé")]
    LastSpace,
    /// Version d'une page inconnue (V1.1, ADR 0018).
    #[error("version introuvable : {0}")]
    VersionNotFound(String),
    /// Version abîmée (morceau manquant ou illisible) : jamais remplacée.
    #[error("version illisible : {0}")]
    VersionCorrupt(String),
    /// La page a changé de type depuis la version (V1.4) : elle se restaure comme copie.
    #[error("la page a changé de type depuis cette version : {0}")]
    VersionKindChanged(String),
    /// Une version d'une entrée du journal ne se copie pas hors du journal (V1.4).
    #[error("une entrée du journal ne se copie pas : {0}")]
    VersionSealed(String),
    /// La base est tenue par une longue écriture (import, synchronisation, allègement) : le
    /// compactage ne l'attend pas, il est refusé (M2.1).
    #[error("la base est occupée par une autre opération")]
    Busy,
    /// Place libre insuffisante pour compacter la base, en octets : rien n'a été écrit (M2.1).
    #[error("place libre insuffisante sur le disque : {needed} octets nécessaires, {available} libres")]
    DiskSpace { needed: u64, available: u64 },
    /// Le contrôle d'intégrité de la base échoue : `{0}` dit ce que SQLite a relevé (M2.1).
    #[error("la base est abîmée : {0}")]
    Damaged(String),
    /// La base a été compactée (elle est déjà remplacée), mais son contrôle rapide a ensuite
    /// relevé une anomalie : `{0}` dit laquelle (M2.1).
    #[error("la base compactée est abîmée : {0}")]
    DamagedAfterCompaction(String),
}

pub type Result<T> = std::result::Result<T, CoreError>;
