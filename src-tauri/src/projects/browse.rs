//! Sfogliatore di file e cartelle (C-P3, COM-011...017).
//!
//! Un solo comando per ogni superficie che deve scegliere un percorso: il
//! selettore del sistema non si apre piu'. Sulla finestra locale si vede tutto
//! il disco; su una macchina abbinata il collegamento decide cosa e' lecito
//! (D-C5): dentro le radici dei progetti si leggono cartelle e file, fuori
//! soltanto cartelle e soltanto con il permesso File. La decisione vive qui,
//! non nella WebView, perche' i percorsi arrivano da un'altra macchina.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::command;
use tauri::Manager;
use crate::link::{path_outside_roots, permission_denied};

/// Attributo «nascosto» di Windows (`FILE_ATTRIBUTE_HIDDEN`).
#[cfg(target_os = "windows")]
const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;

/// Cosa mostrare: solo cartelle, oppure cartelle e file.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BrowseMode {
    Folders,
    Files,
}

/// Tipo di scorciatoia ben nota restituita con ogni elenco. L'etichetta vera
/// la mette la finestra, che conosce la lingua; `name` serve solo ai percorsi
/// che ne hanno uno proprio (radici dei progetti, unita' di Windows).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BrowsePlaceKind {
    Home,
    Desktop,
    Documents,
    Downloads,
    Project,
    Drive,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowseEntry {
    pub name: String,
    /// Percorso assoluto con barre in avanti, come il resto dell'app.
    pub path: String,
    pub is_dir: bool,
    /// Solo per le cartelle: contiene un `.git` (cartella o file di worktree).
    pub is_git_repo: bool,
    /// Nome che inizia con un punto, oppure attributo nascosto di Windows.
    pub hidden: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowseShortcut {
    pub kind: BrowsePlaceKind,
    /// Vuoto per le cartelle standard (il nome lo traduce la finestra).
    pub name: String,
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowseListing {
    pub path: String,
    pub parent: Option<String>,
    /// Home della macchina che esegue il comando; vuota se non risolvibile.
    pub home: String,
    pub entries: Vec<BrowseEntry>,
    pub shortcuts: Vec<BrowseShortcut>,
    /// Falso fuori dalle radici di una macchina abbinata, anche col permesso
    /// File: la finestra lo dice invece di far credere che la cartella sia
    /// vuota.
    pub files_allowed: bool,
}

/// Chi sta chiedendo l'elenco. `Remote` contiene solo percorsi gia' canonici.
#[derive(Clone, Debug)]
pub(crate) enum BrowseAccess {
    /// Finestra locale: tutto il disco.
    Local,
    /// Macchina abbinata: radici sempre; fuori solo cartelle e solo con File.
    Remote { roots: Vec<PathBuf>, files: bool },
}

impl BrowseAccess {
    /// Vero se il percorso *chiesto* sta gia' nelle radici, prima di seguire
    /// i link: distingue una scorciatoia che esce (symlink) da una cartella
    /// fuori dai progetti.
    fn requested_inside(&self, requested: &Path) -> bool {
        match self {
            Self::Local => true,
            Self::Remote { roots, .. } => inside_roots(requested, roots),
        }
    }

    fn files_allowed(&self, target: &Path, requested_inside: bool) -> Result<bool, String> {
        match self {
            Self::Local => Ok(true),
            Self::Remote { roots, files } => {
                if inside_roots(target, roots) {
                    return Ok(true);
                }
                if *files {
                    // D-C5: il permesso File apre il disco, ma lo sfogliatore
                    // resta in sola lettura e mostra soltanto cartelle.
                    return Ok(false);
                }
                // R-MI-79, codici stabili: un link che porta fuori e' un
                // percorso che esce; una cartella fuori e' il permesso File
                // che manca, e la frase dice dove accenderlo.
                if requested_inside {
                    Err(path_outside_roots("path"))
                } else {
                    Err(permission_denied("files"))
                }
            }
        }
    }

    fn allows_place(&self, target: &Path) -> bool {
        match self {
            Self::Local => true,
            Self::Remote { roots, files } => *files || inside_roots(target, roots),
        }
    }
}

/// Toglie il prefisso verbatim di Windows (`\\?\`, `\\?\UNC\`, `\\.\`)
/// da un testo di percorso, in entrambe le grafie (`\` o `/`).
/// `canonicalize` lo aggiunge su Windows — anche al percorso richiesto quando
/// arriva dalla WebView con `\\?\` — e `starts_with` fra due forme diverse
/// farebbe credere che un percorso sia fuori dalle radici (F11-E5).
pub(crate) fn strip_verbatim_prefix(text: &str) -> String {
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return format!("//{}", rest.replace('\\', "/"));
    }
    for prefix in [r"\\?\", r"\\.\"] {
        if let Some(rest) = text.strip_prefix(prefix) {
            return rest.replace('\\', "/");
        }
    }
    if let Some(rest) = text.strip_prefix("//?/UNC/") {
        return format!("//{rest}");
    }
    if let Some(rest) = text.strip_prefix("//?/").or_else(|| text.strip_prefix("//./")) {
        return rest.to_string();
    }
    text.to_string()
}

/// Forma confrontabile di un percorso: la stessa di `display_path`, senza il
/// prefisso verbatim anche fuori da Windows. Su Windows il confronto ignora le
/// maiuscole, come il filesystem.
fn comparable_path(path: &Path) -> String {
    let text = strip_verbatim_prefix(&display_path(path));
    #[cfg(target_os = "windows")]
    {
        text.to_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        text
    }
}

/// Vero se `path` sta in una delle radici, confrontando la forma normalizzata:
/// il percorso chiesto dalla finestra puo' avere il prefisso verbatim che
/// `canonicalize` aggiunge alle radici (F11-E5).
fn inside_roots(path: &Path, roots: &[PathBuf]) -> bool {
    let target = comparable_path(path);
    roots.iter().any(|root| {
        let root = comparable_path(root);
        if target == root {
            return true;
        }
        let prefix = if root.ends_with('/') { root } else { format!("{root}/") };
        target.starts_with(&prefix)
    })
}

/// Cartelle note della macchina che esegue il comando.
pub(crate) struct BrowsePlaces {
    pub home: Option<PathBuf>,
    pub desktop: Option<PathBuf>,
    pub documents: Option<PathBuf>,
    pub downloads: Option<PathBuf>,
    /// Radici dei progetti pubblicate dalla finestra (snapshot del collegamento).
    pub roots: Vec<PathBuf>,
}

fn browse_places(app: &tauri::AppHandle) -> BrowsePlaces {
    let paths = app.path();
    BrowsePlaces {
        home: paths.home_dir().ok(),
        desktop: paths.desktop_dir().ok(),
        documents: paths.document_dir().ok(),
        downloads: paths.download_dir().ok(),
        roots: Vec::new(),
    }
}

#[command]
pub async fn fs_browse(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
    path: String,
    mode: BrowseMode,
) -> Result<BrowseListing, String> {
    // L'intestazione la mette `link::serve_request`, mai la WebView del peer:
    // senza, la chiamata e' della finestra locale.
    let peer = request
        .headers()
        .get("x-studio-authenticated-peer")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let manager = app.state::<crate::link::LinkManager>();
    let mut places = browse_places(&app);
    let access = match peer.as_deref() {
        None => {
            places.roots = manager.browse_roots();
            BrowseAccess::Local
        }
        Some(peer) => {
            let (files, roots) = manager.browse_access(peer)?;
            places.roots = roots.clone();
            BrowseAccess::Remote { roots, files }
        }
    };
    tokio::task::spawn_blocking(move || browse_listing(&path, mode, &access, &places))
        .await
        .map_err(|error| super::task_error("fs_browse", error))?
}

/// Elenco di una cartella. Separata dal comando per essere provata senza
/// Tauri: e' qui che vivono il confine D-C5 e il rifiuto di `..`.
pub(crate) fn browse_listing(
    requested: &str,
    mode: BrowseMode,
    access: &BrowseAccess,
    places: &BrowsePlaces,
) -> Result<BrowseListing, String> {
    let target = resolve_requested(requested, places)?;
    let canonical = fs::canonicalize(&target).map_err(|error| {
        crate::tr!(
            format!("Cartella non raggiungibile ({}): {}", display_path(&target), error),
            format!("Folder is not reachable ({}): {}", display_path(&target), error)
        )
    })?;
    if !canonical.is_dir() {
        return Err(crate::tr!(
            format!("Non e' una cartella: {}", display_path(&canonical)),
            format!("Not a folder: {}", display_path(&canonical))
        ));
    }
    let requested_inside = access.requested_inside(&target);
    let files_allowed = access.files_allowed(&canonical, requested_inside)?;

    let mut entries = Vec::new();
    let reader = fs::read_dir(&canonical).map_err(|error| {
        crate::tr!(
            format!("Impossibile leggere la cartella ({}): {}", display_path(&canonical), error),
            format!("Cannot read the folder ({}): {}", display_path(&canonical), error)
        )
    })?;
    for entry in reader.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let entry_path = entry.path();
        let is_dir = entry_path.is_dir();
        // I file si mostrano solo quando la modalita' li chiede e il confine
        // li concede: fuori dalle radici senza File nemmeno si elencano.
        if !is_dir && (mode == BrowseMode::Folders || !files_allowed) {
            continue;
        }
        let hidden = is_hidden(&name, &entry);
        let is_git_repo = is_dir && entry_path.join(".git").exists();
        entries.push(BrowseEntry {
            name,
            path: display_path(&entry_path),
            is_dir,
            is_git_repo,
            hidden,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(BrowseListing {
        path: display_path(&canonical),
        parent: canonical.parent().map(display_path),
        home: places.home.as_deref().map(display_path).unwrap_or_default(),
        entries,
        shortcuts: shortcuts(access, places),
        files_allowed,
    })
}

/// Percorso chiesto, con `~` e la cartella iniziale risolti. I `..` si
/// rifiutano prima di canonizzare: un percorso che risale non deve nemmeno
/// arrivare al disco, cosi' l'errore e' lo stesso su ogni sistema.
fn resolve_requested(requested: &str, places: &BrowsePlaces) -> Result<PathBuf, String> {
    let requested = requested.trim();
    if requested.is_empty() {
        return places
            .home
            .clone()
            .or_else(|| places.roots.first().cloned())
            .ok_or_else(|| {
                crate::tr!(
                    "Cartella iniziale non disponibile su questa macchina",
                    "Starting folder is not available on this machine"
                )
                .to_string()
            });
    }
    if requested.contains('\0') {
        return Err(crate::tr!(
            "Il percorso contiene caratteri non ammessi",
            "The path contains disallowed characters"
        )
        .to_string());
    }
    // Il prefisso verbatim di Windows arriva anche dalla WebView: si toglie
    // prima di ogni confronto, cosi' l'assolutezza e il confine D-C5 valgono
    // sulla stessa forma delle radici canoniche (F11-E5).
    let requested = strip_verbatim_prefix(requested);
    #[cfg(target_os = "windows")]
    let requested = requested.replace('\\', "/");
    if let Some(rest) = requested.strip_prefix("~/").or_else(|| (requested == "~").then_some("")) {
        let home = places.home.as_ref().ok_or_else(|| {
            crate::tr!(
                "La cartella home non e' disponibile su questa macchina",
                "The home folder is not available on this machine"
            )
            .to_string()
        })?;
        let rest = Path::new(rest);
        if rest.is_absolute() || rest.components().any(|part| matches!(part, std::path::Component::ParentDir)) {
            return Err(crate::tr!("Percorso non valido", "Invalid path").to_string());
        }
        return Ok(if rest.as_os_str().is_empty() { home.clone() } else { home.join(rest) });
    }
    let path = Path::new(&requested);
    if !path.is_absolute() {
        return Err(crate::tr!(
            format!("Serve un percorso assoluto: {}", requested),
            format!("An absolute path is required: {}", requested)
        )
        .to_string());
    }
    if path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(crate::tr!(
            "Il percorso non puo' contenere «..»",
            "The path cannot contain '..'"
        )
        .to_string());
    }
    Ok(path.to_path_buf())
}

/// Percorso assoluto con barre in avanti. Su Windows `canonicalize` restituisce
/// la forma `\\\\?\\C:\\...` (o `\\\\?\\UNC\\...`): qui torna `C:/...` e
/// `//server/share/...`, la stessa forma che usa il resto dell'app.
pub(crate) fn display_path(path: &Path) -> String {
    let mut text = path.to_string_lossy().replace('\\', "/");
    #[cfg(target_os = "windows")]
    {
        let stripped = text
            .strip_prefix("//?/UNC/")
            .map(|rest| format!("//{rest}"))
            .or_else(|| text.strip_prefix("//?/").map(str::to_owned))
            .or_else(|| text.strip_prefix("//./").map(str::to_owned));
        if let Some(value) = stripped {
            text = value;
        }
    }
    let drive_root = text.len() == 3
        && text.as_bytes()[1] == b':'
        && text.ends_with('/')
        && text.as_bytes()[0].is_ascii_alphabetic();
    if text.len() > 1 && text.ends_with('/') && text != "/" && !drive_root {
        text.pop();
    }
    text
}

fn is_hidden(name: &str, entry: &fs::DirEntry) -> bool {
    if name.starts_with('.') {
        return true;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        entry
            .metadata()
            .map(|metadata| metadata.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0)
            .unwrap_or(false)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = entry;
        false
    }
}

fn shortcuts(access: &BrowseAccess, places: &BrowsePlaces) -> Vec<BrowseShortcut> {
    let mut list = Vec::new();
    let mut seen = HashSet::new();
    let mut add = |kind: BrowsePlaceKind, name: String, candidate: &Path| {
        let Some(path) = fs::canonicalize(candidate).ok().filter(|path| path.is_dir()) else {
            return;
        };
        if !access.allows_place(&path) {
            return;
        }
        let normalized = display_path(&path);
        if !seen.insert(normalized.clone()) {
            return;
        }
        list.push(BrowseShortcut { kind, name, path: normalized });
    };
    if let Some(home) = &places.home {
        add(BrowsePlaceKind::Home, String::new(), home);
    }
    if let Some(desktop) = &places.desktop {
        add(BrowsePlaceKind::Desktop, String::new(), desktop);
    }
    if let Some(documents) = &places.documents {
        add(BrowsePlaceKind::Documents, String::new(), documents);
    }
    if let Some(downloads) = &places.downloads {
        add(BrowsePlaceKind::Downloads, String::new(), downloads);
    }
    for root in &places.roots {
        let name = root
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| display_path(root));
        add(BrowsePlaceKind::Project, name, root);
    }
    #[cfg(target_os = "windows")]
    {
        for letter in b'A'..=b'Z' {
            let drive = format!("{}:/", letter as char);
            if Path::new(&drive).is_dir() {
                add(BrowsePlaceKind::Drive, format!("{}:", letter as char), Path::new(&drive));
            }
        }
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Fixture {
        root: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("studio-browse-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&root).unwrap();
            Self { root }
        }

        fn dir(&self, rel: &str) -> PathBuf {
            let path = self.root.join(rel);
            fs::create_dir_all(&path).unwrap();
            path
        }

        fn canonical(&self, rel: &str) -> PathBuf {
            fs::canonicalize(self.root.join(rel)).unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn places(home: &Path, roots: Vec<PathBuf>) -> BrowsePlaces {
        BrowsePlaces {
            home: Some(home.to_path_buf()),
            desktop: None,
            documents: None,
            downloads: None,
            roots,
        }
    }

    fn names(listing: &BrowseListing) -> Vec<&str> {
        listing.entries.iter().map(|entry| entry.name.as_str()).collect()
    }

    #[test]
    fn senza_permesso_file_si_resta_nelle_radici_dei_progetti() {
        let fixture = Fixture::new();
        fixture.dir("repo");
        fs::write(fixture.root.join("repo/nota.txt"), "x").unwrap();
        fixture.dir("privato");
        let root = fixture.canonical("repo");
        let outside = fixture.canonical("privato");
        let access = BrowseAccess::Remote { roots: vec![root.clone()], files: false };
        let places = places(&fixture.root, vec![root.clone()]);

        let denied = browse_listing(&display_path(&outside), BrowseMode::Files, &access, &places).unwrap_err();
        assert_eq!(denied, "permission_denied:files", "R-MI-79: la frase dice quale permesso accendere");
        let inside = browse_listing(&display_path(&root), BrowseMode::Files, &access, &places).unwrap();
        assert_eq!(names(&inside), vec!["nota.txt"], "dentro i progetti i file si leggono come con il permesso Lettura");
    }

    #[test]
    fn con_il_permesso_file_fuori_dalle_radici_si_vedono_solo_cartelle() {
        let fixture = Fixture::new();
        fixture.dir("repo");
        fs::write(fixture.root.join("repo/nota.txt"), "x").unwrap();
        let outside = fixture.dir("Scrivania");
        fs::write(outside.join("appunti.txt"), "testo").unwrap();
        fs::create_dir_all(outside.join("sottocartella")).unwrap();
        let root = fixture.canonical("repo");
        let access = BrowseAccess::Remote { roots: vec![root.clone()], files: true };
        let places = places(&fixture.root, vec![root.clone()]);

        let listing = browse_listing(&display_path(&outside), BrowseMode::Files, &access, &places).unwrap();
        assert_eq!(names(&listing), vec!["sottocartella"]);
        assert!(!listing.files_allowed, "fuori dalle radici i file restano nascosti");

        let inside = browse_listing(&display_path(&root), BrowseMode::Files, &access, &places).unwrap();
        assert!(inside.files_allowed);
        assert_eq!(names(&inside), vec!["nota.txt"], "dentro i progetti i file restano visibili");
    }

    #[test]
    fn i_punti_punto_non_risalgono_mai() {
        let fixture = Fixture::new();
        let repo = fixture.dir("repo");
        fixture.dir("privato");
        let sub = fixture.dir("repo/sub");
        let access = BrowseAccess::Remote { roots: vec![fixture.canonical("repo")], files: false };
        let places = places(&fixture.root, vec![repo]);

        let traversal = format!("{}/../../privato", display_path(&sub));
        assert!(browse_listing(&traversal, BrowseMode::Folders, &access, &places).is_err());
        // Anche un `..` che resta dentro la radice si rifiuta: la regola e'
        // sul percorso, non sul risultato della risoluzione.
        let inside = format!("{}/..", display_path(&sub));
        assert!(browse_listing(&inside, BrowseMode::Folders, &access, &places).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn un_link_simbolico_non_fa_uscire_dalle_radici() {
        let fixture = Fixture::new();
        let repo = fixture.dir("repo");
        fixture.dir("repo/dentro");
        let outside = fixture.dir("privato");
        std::os::unix::fs::symlink(&outside, repo.join("scorciatoia")).unwrap();
        std::os::unix::fs::symlink(repo.join("dentro"), repo.join("dentro-link")).unwrap();
        let root = fixture.canonical("repo");
        let access = BrowseAccess::Remote { roots: vec![root.clone()], files: false };
        let places = places(&fixture.root, vec![root.clone()]);

        // Il percorso *chiesto* deve stare nella radice canonica: su macOS la
        // cartella temporanea e' gia' un link (/var -> /private/var).
        let escaped = browse_listing(&display_path(&root.join("scorciatoia")), BrowseMode::Folders, &access, &places).unwrap_err();
        assert_eq!(escaped, "path_outside_roots:path", "il link che porta fuori e' un percorso che esce");
        assert!(
            browse_listing(&display_path(&root.join("dentro-link")), BrowseMode::Folders, &access, &places).is_ok(),
            "un link che resta dentro la radice resta valido"
        );
    }

    #[test]
    fn la_finestra_locale_vede_i_file_e_segna_i_repository() {
        let fixture = Fixture::new();
        let repo = fixture.dir("progetto");
        fs::create_dir_all(repo.join(".git")).unwrap();
        fs::write(fixture.root.join("nota.txt"), "x").unwrap();
        fs::create_dir_all(fixture.root.join(".nascosta")).unwrap();
        let places = places(&fixture.root, vec![repo.clone()]);

        let listing = browse_listing(&display_path(&fixture.root), BrowseMode::Files, &BrowseAccess::Local, &places).unwrap();
        let project = listing.entries.iter().find(|entry| entry.name == "progetto").unwrap();
        assert!(project.is_dir && project.is_git_repo);
        assert!(listing.entries.iter().any(|entry| entry.name == "nota.txt" && !entry.is_dir));
        assert!(listing.files_allowed);
        let hidden = listing.entries.iter().find(|entry| entry.name == ".nascosta").unwrap();
        assert!(hidden.hidden);
    }

    #[test]
    fn la_modalita_cartelle_nasconde_i_file() {
        let fixture = Fixture::new();
        fixture.dir("una-cartella");
        fs::write(fixture.root.join("un-file.txt"), "x").unwrap();
        let places = places(&fixture.root, Vec::new());
        let listing = browse_listing(&display_path(&fixture.root), BrowseMode::Folders, &BrowseAccess::Local, &places).unwrap();
        assert_eq!(names(&listing), vec!["una-cartella"]);
    }

    #[test]
    fn senza_percorso_si_parte_dalla_home() {
        let fixture = Fixture::new();
        fs::write(fixture.root.join("documento.txt"), "x").unwrap();
        let places = places(&fixture.root, Vec::new());
        let listing = browse_listing("", BrowseMode::Files, &BrowseAccess::Local, &places).unwrap();
        assert_eq!(listing.path, display_path(&fixture.canonical(".")));
        assert_eq!(names(&listing), vec!["documento.txt"]);
    }

    #[test]
    fn le_scorciatoie_rispettano_il_confine() {
        let fixture = Fixture::new();
        fixture.dir("repo");
        fixture.dir("Scrivania");
        let root = fixture.canonical("repo");
        let places = BrowsePlaces {
            home: Some(fixture.root.clone()),
            desktop: Some(fixture.root.join("Scrivania")),
            documents: None,
            downloads: None,
            roots: vec![root.clone()],
        };
        let confined = BrowseAccess::Remote { roots: vec![root.clone()], files: false };
        let listing = browse_listing(&display_path(&root), BrowseMode::Folders, &confined, &places).unwrap();
        assert!(listing.shortcuts.iter().all(|shortcut| shortcut.kind == BrowsePlaceKind::Project));
        assert_eq!(listing.shortcuts[0].path, display_path(&root));

        let open = BrowseAccess::Remote { roots: vec![root], files: true };
        let listing = browse_listing(&display_path(&fixture.root), BrowseMode::Folders, &open, &places).unwrap();
        assert!(listing.shortcuts.iter().any(|shortcut| shortcut.kind == BrowsePlaceKind::Home));
        assert!(listing.shortcuts.iter().any(|shortcut| shortcut.kind == BrowsePlaceKind::Desktop));
    }

    #[test]
    fn il_prefisso_verbatim_di_windows_non_cambia_il_confine() {
        let fixture = Fixture::new();
        fixture.dir("repo");
        fixture.dir("repo/sub");
        fs::write(fixture.root.join("repo/nota.txt"), "x").unwrap();
        let root = fixture.canonical("repo");
        let access = BrowseAccess::Remote { roots: vec![root.clone()], files: false };
        let places = places(&fixture.root, vec![root.clone()]);

        // La stessa cartella scritta come la restituisce `canonicalize` su
        // Windows: senza togliere il prefisso non risulterebbe nemmeno assoluta.
        let prefixed = format!(r"\\?\{}", display_path(&root));
        let listing = browse_listing(&prefixed, BrowseMode::Files, &access, &places)
            .expect("il percorso canonico di Windows resta dentro le radici");
        assert!(listing.files_allowed);
        assert!(names(&listing).contains(&"nota.txt"));

        let sub = format!(r"\\?\{}", display_path(&root.join("sub")));
        assert!(browse_listing(&sub, BrowseMode::Folders, &access, &places).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn un_link_che_esce_con_il_prefisso_verbatim_e_un_percorso_che_esce() {
        let fixture = Fixture::new();
        let repo = fixture.dir("repo");
        let outside = fixture.dir("privato");
        std::os::unix::fs::symlink(&outside, repo.join("scorciatoia")).unwrap();
        let root = fixture.canonical("repo");
        let access = BrowseAccess::Remote { roots: vec![root.clone()], files: false };
        let places = places(&fixture.root, vec![root.clone()]);

        let escaped = format!(r"\\?\{}", display_path(&root.join("scorciatoia")));
        let error = browse_listing(&escaped, BrowseMode::Folders, &access, &places).unwrap_err();
        assert_eq!(error, "path_outside_roots:path", "il prefisso non deve trasformare l'uscita in un permesso mancante");
    }

    #[test]
    fn i_prefissi_verbatim_si_tolgono_anche_fuori_da_windows() {
        assert_eq!(strip_verbatim_prefix(r"\\?\C:\Users\maurizio"), "C:/Users/maurizio");
        assert_eq!(strip_verbatim_prefix(r"\\?\UNC\server\share"), "//server/share");
        assert_eq!(strip_verbatim_prefix("//?/C:/Users/maurizio"), "C:/Users/maurizio");
        assert_eq!(strip_verbatim_prefix("/Users/maurizio"), "/Users/maurizio");
    }

    #[test]
    fn i_percorsi_si_normalizzano_con_barre_in_avanti() {
        assert_eq!(display_path(Path::new("/Users/maurizio/source")), "/Users/maurizio/source");
        assert_eq!(display_path(Path::new("/")), "/");
        #[cfg(target_os = "windows")]
        {
            assert_eq!(display_path(Path::new("C:\\Users\\maurizio")), "C:/Users/maurizio");
            assert_eq!(display_path(Path::new("C:\\")), "C:/");
            // `canonicalize` restituisce la forma verbatim: lo sfogliatore
            // deve rimandarla al frontend come `C:/...`, non con `\\\\?\\`.
            assert_eq!(display_path(Path::new(r"\\?\C:\Users\maurizio")), "C:/Users/maurizio");
            assert_eq!(display_path(Path::new(r"\\?\UNC\server\share")), "//server/share");
        }
    }
}
