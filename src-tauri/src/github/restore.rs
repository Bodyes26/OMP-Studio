//! Backup persistenti delle modifiche locali (RV-G4, S11-G1, S11-G2).
//!
//! Ogni operazione di Studio che deve svuotare il worktree — la pull, un
//! avanzamento delle copie, un'unione automatica — mette da parte le modifiche
//! dell'utente in un commit senza toccare lo stash, poi scrive un riferimento
//! `refs/studio/pending-restore/<id>` che tiene vivo quel commit e racconta
//! cosa c'era: base, albero dell'indice (le modifiche in stage), albero del
//! working tree (quello su disco), identita' del worktree e operazione.
//!
//! L'indice e il working tree restano due stati distinti (S11-G1): un file
//! puo' avere la versione A in stage e la versione B su disco, e il ripristino
//! deve restituire entrambe, non accorparle. Per questo il commit del backup
//! porta i due alberi nei metadati.
//!
//! Il riferimento si consuma solo quando lo stato e' stato verificato (S11-G2):
//! se il ripristino o il controllo falliscono il riferimento resta, e l'errore
//! dice all'utente dove si trova il lavoro. Un backup si riapplica da solo
//! soltanto nel worktree che lo ha scritto e solo sopra una cartella pulita;
//! i riferimenti di un altro worktree, o quelli di un'istanza precedente senza
//! metadati, non si applicano mai da soli: si recuperano con un riferimento e
//! una destinazione scelti esplicitamente.
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::copies::{self, LocalSnapshot, SyncGuard};

/// Prefisso dei riferimenti che tengono vivo un backup.
const REFERENCE_PREFIX: &str = "refs/studio/pending-restore/";

/// Prefisso con cui si segnala al frontend una cartella di destinazione
/// scomparsa: il recupero esplicito riprova nella cartella attuale del
/// progetto invece di fermarsi (G3).
pub(crate) const MISSING_DESTINATION: &str = "missing-destination:";

/// Riga dei metadati dentro il commit del backup. La riconosce anche una
/// versione futura: quello che non si capisce si tratta come «proprietario
/// sconosciuto» e non si applica da solo.
const META_MARKER: &str = "OMP-STUDIO-BACKUP ";

/// Versione dei metadati scritti da questa versione di Studio.
const META_VERSION: u32 = 2;

/// Riferimento che tiene vivo il commit del backup.
pub(crate) struct PendingRestore {
    pub reference: String,
    pub commit: String,
}

/// Metadati del backup, scritti nel messaggio del commit (S11-G1, S11-G2).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupMeta {
    version: u32,
    operation: String,
    base: String,
    index_tree: String,
    worktree_tree: String,
    /// Chiave del worktree che ha scritto il backup: `main` per la cartella
    /// principale, `linked:<nome>` per una corsia. Non contiene percorsi
    /// assoluti: il riferimento vive nella cartella comune del repository,
    /// quindi la chiave sopravvive allo spostamento dell'intero progetto.
    worktree_key: String,
    /// Radice del worktree al momento del backup, per raccontarlo all'utente.
    top: String,
    branch: Option<String>,
}

/// Un riferimento rimasto, con i dati che servono a scegliere cosa farne.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingSnapshotInfo {
    pub reference: String,
    /// Commit del backup: il suo albero e' il working tree registrato.
    pub commit: String,
    /// Commit da cui l'istantanea e' partita.
    pub base: String,
    /// File toccati dall'istantanea.
    pub files: u32,
    /// Percorsi dei file toccati, per elencarli nell'avviso.
    pub paths: Vec<String>,
    /// Operazione interrotta (`pull`, `advance`, `merge`).
    pub operation: Option<String>,
    pub branch: Option<String>,
    /// Radice del worktree che ha scritto il backup, se registrata.
    pub worktree: Option<String>,
    /// Vero per un riferimento precedente ai metadati: proprietario ignoto,
    /// quindi mai automatico (S11-G2).
    pub legacy: bool,
    /// Vero se il backup dichiara questo stesso worktree.
    pub current_worktree: bool,
}

/// Esito del recupero dei riferimenti rimasti.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRestoreReport {
    /// Riferimenti riapplicati in questo worktree.
    pub applied: Vec<String>,
    /// Riferimenti di questo worktree che non si possono applicare ora: la
    /// cartella ha modifiche proprie, un'operazione e' in corso o la
    /// riapplicazione confligge. `notice` lo dice all'utente.
    pub kept: Vec<String>,
    /// Riferimenti di un altro worktree o senza proprietario: non si
    /// applicano da soli e non fermano le operazioni di questa cartella.
    #[serde(default)]
    pub elsewhere: Vec<String>,
    /// Tutti i riferimenti rimasti, con i dati per proporre un recupero
    /// esplicito (riferimento + destinazione).
    #[serde(default)]
    pub pending: Vec<PendingSnapshotInfo>,
    /// Testo da mostrare quando resta qualcosa da recuperare in questa
    /// cartella. Non parla dei riferimenti di altre cartelle: un nuovo
    /// tentativo qui non li sposterebbe.
    pub notice: Option<String>,
}

impl PendingRestoreReport {
    fn empty() -> Self {
        Self {
            applied: Vec::new(),
            kept: Vec::new(),
            elsewhere: Vec::new(),
            pending: Vec::new(),
            notice: None,
        }
    }
}

/// Esito per singolo riferimento.
enum Outcome {
    Applied(String),
    Kept(PendingSnapshotInfo),
    Elsewhere(PendingSnapshotInfo),
}

/// Uno o piu' riferimenti rimasti da recuperare.
fn leftovers(dir: &Path) -> Result<Vec<String>, String> {
    let raw = copies::git(
        dir,
        &[
            "for-each-ref",
            "--format=%(refname)",
            "refs/studio/pending-restore",
        ],
    )?;
    Ok(raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_owned)
        .collect())
}

/// Chiave del worktree effettivo (S11-G2). La cartella comune di git e' la
/// stessa per la copia principale e per le sue corsie: la chiave distingue i
/// worktree dentro quello stesso repository, che e' l'unico spazio in cui il
/// riferimento ha senso.
fn worktree_key(dir: &Path) -> Result<String, String> {
    let git_dir = absolute(dir, &copies::git(dir, &["rev-parse", "--absolute-git-dir"])?);
    let common = absolute(
        dir,
        &copies::git(dir, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?,
    );
    if same_path(&git_dir, &common) {
        return Ok("main".to_owned());
    }
    let name = Path::new(&git_dir)
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    if name.is_empty() {
        return Err(crate::tr!(
            format!("Worktree non riconosciuto: {git_dir}"),
            format!("Unrecognized worktree: {git_dir}")
        )
        .to_string());
    }
    Ok(format!("linked:{name}"))
}

/// Percorso assoluto e canonico (quando esiste) di un'uscita di git.
fn absolute(dir: &Path, raw: &str) -> String {
    let trimmed = raw.trim();
    let candidate = PathBuf::from(trimmed);
    let full = if candidate.is_absolute() {
        candidate
    } else {
        dir.join(candidate)
    };
    crate::projects::canonical_project_base(&full.to_string_lossy())
        .unwrap_or(full)
        .to_string_lossy()
        .to_string()
}

/// Confronto di percorsi con la regola del filesystem.
fn same_path(a: &str, b: &str) -> bool {
    #[cfg(target_os = "windows")]
    {
        a.eq_ignore_ascii_case(b)
    }
    #[cfg(not(target_os = "windows"))]
    {
        a == b
    }
}

/// Messaggio del commit di backup: testo leggibile piu' i metadati (S11-G1).
///
/// Lo scrive `copies::local_snapshot_for` prima di qualunque modifica, cosi'
/// il commit che il riferimento tiene vivo porta gia' tutto quello che serve
/// al recupero: indice e working tree separati e il worktree a cui
/// appartengono.
pub(crate) fn snapshot_message(
    dir: &Path,
    base: &str,
    index_tree: &str,
    worktree_tree: &str,
    operation: &str,
) -> Result<String, String> {
    let meta = BackupMeta {
        version: META_VERSION,
        operation: operation.to_owned(),
        base: base.to_owned(),
        index_tree: index_tree.to_owned(),
        worktree_tree: worktree_tree.to_owned(),
        worktree_key: worktree_key(dir)?,
        top: absolute(dir, &copies::git(dir, &["rev-parse", "--show-toplevel"])?),
        branch: copies::git_optional(dir, &["symbolic-ref", "--short", "-q", "HEAD"])?
            .filter(|branch| !branch.is_empty()),
    };
    let json = serde_json::to_string(&meta).map_err(|error| error.to_string())?;
    Ok(format!(
        "OMP Studio: modifiche locali messe da parte ({operation})\n\n{META_MARKER}{json}"
    ))
}

/// Scrive il riferimento che tiene vivo il commit del backup.
///
/// Va chiamata prima della prima scrittura sul repository (S11-G2): il nome
/// porta un id casuale, cosi' due operazioni non si sovrascrivono e ogni
/// riferimento rimasto si nomina da solo nel messaggio all'utente.
pub(crate) fn begin(dir: &Path, snapshot: &LocalSnapshot) -> Result<PendingRestore, String> {
    let id = uuid::Uuid::new_v4().simple().to_string();
    let reference = format!("{REFERENCE_PREFIX}{id}");
    copies::git(dir, &["update-ref", &reference, &snapshot.commit])?;
    Ok(PendingRestore {
        reference,
        commit: snapshot.commit.clone(),
    })
}

/// Toglie il riferimento: il lavoro e' tornato al suo posto. Un riferimento
/// gia' sparito e' un successo: il lavoro non e' piu' in attesa.
pub(crate) fn clear(dir: &Path, pending: &PendingRestore) -> Result<(), String> {
    if copies::git_optional(dir, &["rev-parse", "--verify", "-q", &pending.reference])?
        .is_none_or(|commit| commit.is_empty())
    {
        return Ok(());
    }
    copies::git(
        dir,
        &["update-ref", "-d", &pending.reference, &pending.commit],
    )
    .map(|_| ())
}

/// Riga da accodare a un errore quando il backup non si e' potuto consumare.
pub(crate) fn recovery_hint(reference: &str) -> String {
    crate::tr!(
        format!(
            "Le modifiche restano nel riferimento {reference}: ripristinale quando la cartella è libera."
        ),
        format!(
            "The changes are kept in reference {reference}: restore them once the folder is free."
        )
    )
    .to_string()
}

/// Consuma il riferimento solo se lo stato e' stato verificato (S11-G2).
/// Restituisce il testo da mostrare quando il backup resta in piedi.
pub(crate) fn settle(
    dir: &Path,
    pending: &PendingRestore,
    verified: bool,
) -> Option<String> {
    if verified {
        // Un errore transitorio (lock dei rif sotto carico) non deve lasciare
        // un backup gia' consumato: si registra e si riprova una volta.
        let cleared = clear(dir, pending).or_else(|error| {
            crate::studio_log::warn("copies", format!("riferimento {} non tolto, nuovo tentativo: {error}", pending.reference));
            clear(dir, pending)
        });
        if cleared.is_ok() {
            return None;
        }
    }
    Some(recovery_hint(&pending.reference))
}

/// Metadati del commit di backup, se li ha.
fn read_meta(dir: &Path, commit: &str) -> Result<Option<BackupMeta>, String> {
    let raw = match copies::git(dir, &["cat-file", "commit", commit]) {
        Ok(raw) => raw,
        Err(_) => return Ok(None),
    };
    let message = raw.split_once("\n\n").map(|(_, message)| message).unwrap_or("");
    Ok(message
        .lines()
        .find_map(|line| line.strip_prefix(META_MARKER))
        .and_then(|json| serde_json::from_str::<BackupMeta>(json).ok())
        .filter(|meta| meta.version <= META_VERSION))
}

/// Istantanea descritta dai metadati. Il commit del backup ha come albero il
/// working tree registrato e come primo genitore la base.
fn snapshot_from(commit: &str, meta: &BackupMeta) -> LocalSnapshot {
    LocalSnapshot {
        commit: commit.to_owned(),
        base: meta.base.clone(),
        index_tree: meta.index_tree.clone(),
        worktree_tree: meta.worktree_tree.clone(),
    }
}

/// Istantanea di un riferimento precedente ai metadati: il working tree e'
/// l'albero del commit, la base il suo primo genitore, l'indice — che allora
/// non si registrava — resta alla base.
fn legacy_snapshot(dir: &Path, commit: &str) -> Result<LocalSnapshot, String> {
    let base = copies::git_optional(dir, &["rev-parse", "--verify", "-q", &format!("{commit}^")])?
        .filter(|base| !base.is_empty())
        .ok_or_else(|| {
            crate::tr!(
                "Il riferimento non dichiara il commit di partenza: non si può ripristinare",
                "The reference does not declare its start commit: it cannot be restored"
            )
            .to_string()
        })?;
    let worktree_tree = copies::tree_of(dir, commit)?;
    let index_tree = copies::tree_of(dir, &base)?;
    Ok(LocalSnapshot {
        commit: commit.to_owned(),
        base,
        index_tree,
        worktree_tree,
    })
}

/// Descrizione di un riferimento rimasto, per la lista della UI.
fn describe(
    dir: &Path,
    key: &str,
    reference: &str,
    commit: &str,
    meta: Option<&BackupMeta>,
) -> Result<PendingSnapshotInfo, String> {
    let (base, operation, branch, worktree, legacy) = match meta {
        Some(meta) => (
            meta.base.clone(),
            Some(meta.operation.clone()),
            meta.branch.clone(),
            Some(meta.top.clone()),
            false,
        ),
        None => (
            copies::git_optional(dir, &["rev-parse", "--verify", "-q", &format!("{commit}^")])?
                .unwrap_or_default(),
            None,
            None,
            None,
            true,
        ),
    };
    // File toccati dall'istantanea: unione fra la versione su disco e quella
    // in stage (S11-G1), cosi' un'istantanea con sole modifiche in stage non
    // risulta vuota nella lista.
    let mut paths: Vec<String> = Vec::new();
    if !base.is_empty() {
        let mut trees: Vec<&str> = vec![commit];
        if let Some(meta) = meta {
            trees.push(meta.index_tree.as_str());
        }
        for treeish in trees {
            if let Ok(raw) = copies::git(dir, &["diff", "--name-only", &base, treeish]) {
                paths.extend(raw.lines().filter(|line| !line.trim().is_empty()).map(str::to_owned));
            }
        }
        paths.sort_unstable();
        paths.dedup();
    }
    let files = paths.len() as u32;
    Ok(PendingSnapshotInfo {
        reference: reference.to_owned(),
        commit: commit.to_owned(),
        base,
        files,
        paths,
        operation,
        branch,
        worktree,
        legacy,
        current_worktree: meta.is_some_and(|meta| same_path(&meta.worktree_key, key)),
    })
}

/// Vero se la cartella non ha modifiche proprie (tracciate o no).
fn worktree_clean(dir: &Path) -> Result<bool, String> {
    Ok(copies::git(
        dir,
        &["status", "--porcelain=v1", "--untracked-files=all"],
    )?
    .is_empty())
}

/// Vero se HEAD e' sulla stessa branch registrata nel backup (G2).
///
/// Un backup senza branch (HEAD staccato al momento dell'istantanea) non si
/// riapplica da solo: senza un nome non c'e' niente da confrontare.
fn same_snapshot_branch(dir: &Path, meta: &BackupMeta) -> bool {
    let Some(expected) = meta.branch.as_deref().filter(|branch| !branch.is_empty()) else {
        return false;
    };
    copies::git_optional(dir, &["symbolic-ref", "--short", "-q", "HEAD"])
        .ok()
        .flatten()
        .is_some_and(|branch| branch == expected)
}

/// Ripristina un riferimento rimasto, se le condizioni lo permettono
/// (S11-G2). Non applica mai un backup di un altro worktree, ne' sopra una
/// cartella con modifiche proprie, ne' con un'operazione di git in corso.
fn recover_one(dir: &Path, key: &str, reference: &str) -> Result<Outcome, String> {
    let Some(commit) =
        copies::git_optional(dir, &["rev-parse", "--verify", "-q", reference])?
            .filter(|commit| !commit.is_empty())
    else {
        // Riferimento punta a un oggetto sparito: non c'e' niente da salvare.
        let _ = copies::git(dir, &["update-ref", "-d", reference]);
        return Ok(Outcome::Applied(reference.to_owned()));
    };
    if !copies::has_commit(dir, &commit) {
        // L'oggetto non esiste piu': tenere il riferimento non salverebbe
        // nulla e lo lascerebbe per sempre nella lista.
        let _ = copies::git(dir, &["update-ref", "-d", reference]);
        return Ok(Outcome::Applied(reference.to_owned()));
    }
    let meta = read_meta(dir, &commit)?;
    let info = describe(dir, key, reference, &commit, meta.as_ref())?;
    let Some(meta) = meta else {
        // Proprietario sconosciuto (formato precedente): mai automatico.
        return Ok(Outcome::Elsewhere(info));
    };
    if !same_path(&meta.worktree_key, key) {
        // Il backup appartiene a un'altra cartella dello stesso repository:
        // applicarlo qui sarebbe indovinare (S11-G2).
        return Ok(Outcome::Elsewhere(info));
    }
    // RV-G3/S11-G3: un merge, rebase, cherry-pick o revert in corso non si
    // annulla mai; il backup aspetta che l'utente lo concluda.
    if copies::mutation_refusal(dir).is_some() {
        return Ok(Outcome::Kept(info));
    }
    let snapshot = snapshot_from(&commit, &meta);
    let pending = PendingRestore {
        reference: reference.to_owned(),
        commit: commit.clone(),
    };
    // Caduta a meta' ripristino: la cartella e' gia' esattamente l'istantanea
    // (indice e disco compresi). Si consuma il riferimento senza riapplicare.
    if copies::state_matches(dir, &snapshot.index_tree, &snapshot.worktree_tree) {
        clear(dir, &pending)?;
        return Ok(Outcome::Applied(reference.to_owned()));
    }
    // Cartella con modifiche proprie: non si applica niente sopra il lavoro
    // dell'utente.
    if !worktree_clean(dir)? {
        return Ok(Outcome::Kept(info));
    }
    // G2: in automatico si riapplica solo dove il lavoro e' nato — stessa
    // branch e base ancora nella storia di HEAD. Su `feature`, o sopra una
    // cima che non discende dalla base, il lavoro di `main` finirebbe nella
    // storia sbagliata: il riferimento resta e l'utente sceglie.
    if !same_snapshot_branch(dir, &meta) {
        return Ok(Outcome::Kept(info));
    }
    let head = copies::git(dir, &["rev-parse", "HEAD"])?;
    if head != snapshot.base && !copies::is_ancestor(dir, &snapshot.base, &head).unwrap_or(false) {
        return Ok(Outcome::Kept(info));
    }
    let applied = if head == snapshot.base {
        // L'operazione si e' fermata prima o durante lo svuotamento: si
        // riporta indice e working tree allo stato registrato.
        copies::write_snapshot_state(dir, &snapshot).is_ok()
            && copies::state_matches(dir, &snapshot.index_tree, &snapshot.worktree_tree)
    } else {
        // Si era gia' avanzati: si riapplica sul nuovo HEAD con le stesse
        // regole della pull (base dichiarata, indice e disco separati).
        copies::reapply_local_snapshot(dir, &snapshot).is_ok()
    };
    if applied {
        clear(dir, &pending)?;
        Ok(Outcome::Applied(reference.to_owned()))
    } else {
        Ok(Outcome::Kept(info))
    }
}

/// Recupera i riferimenti rimasti da un'istanza precedente. Va chiamata
/// all'avvio per ogni progetto aperto (e comunque prima di una pull), sotto la
/// guardia del repository.
pub(crate) fn recover(dir: &Path) -> Result<PendingRestoreReport, String> {
    let mut report = PendingRestoreReport::empty();
    let key = worktree_key(dir)?;
    for reference in leftovers(dir)? {
        match recover_one(dir, &key, &reference)? {
            Outcome::Applied(reference) => report.applied.push(reference),
            Outcome::Kept(info) => {
                report.kept.push(info.reference.clone());
                report.pending.push(info);
            }
            Outcome::Elsewhere(info) => {
                report.elsewhere.push(info.reference.clone());
                report.pending.push(info);
            }
        }
    }
    if !report.kept.is_empty() {
        let names = report.kept.join(", ");
        report.notice = Some(
            crate::tr!(
                format!(
                    "Resta un'istantanea di modifiche locali da una sincronizzazione interrotta ({names}): ripristinala quando la cartella è libera."
                ),
                format!(
                    "A snapshot of local changes from an interrupted sync is still pending ({names}): restore it once the folder is free."
                )
            )
            .to_string(),
        );
    }
    Ok(report)
}

/// Comandi ammessi come riferimento esplicito: solo gli id casuali che scrive
/// `begin`. Nessun testo dell'utente arriva a git come opzione o percorso.
fn valid_reference(reference: &str) -> bool {
    let Some(id) = reference.strip_prefix(REFERENCE_PREFIX) else {
        return false;
    };
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

/// Cartella comune di git: identifica il repository a cui un worktree
/// appartiene.
fn common_dir(dir: &Path) -> Result<String, String> {
    Ok(absolute(
        dir,
        &copies::git(dir, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?,
    ))
}

/// Riferimenti ancora presenti, per la lista della UI.
fn pending_infos(dir: &Path) -> Result<Vec<PendingSnapshotInfo>, String> {
    let key = worktree_key(dir)?;
    let mut infos = Vec::new();
    for reference in leftovers(dir)? {
        let Some(commit) =
            copies::git_optional(dir, &["rev-parse", "--verify", "-q", &reference])?
                .filter(|commit| !commit.is_empty())
        else {
            continue;
        };
        let meta = read_meta(dir, &commit)?;
        infos.push(describe(dir, &key, &reference, &commit, meta.as_ref())?);
    }
    Ok(infos)
}

/// Ripristino esplicito (S11-G2): il riferimento scelto dall'utente dentro la
/// destinazione scelta dall'utente.
///
/// Serve ai riferimenti senza proprietario certo e alle cartelle che non
/// esistono piu': il recupero automatico non indovina, questo comando riceve
/// entrambi i dati. Rifiuta una destinazione con modifiche proprie, un
/// repository diverso e un'operazione in corso; una cartella diversa da quella
/// del backup deve stare sul commit di partenza, mentre lo stesso worktree del
/// backup puo' essere gia' avanzato: li' si riapplica sul nuovo HEAD, come fa
/// il recupero automatico.
fn explicit_restore(
    project_path: &str,
    reference: &str,
    destination: Option<&str>,
) -> Result<PendingRestoreReport, String> {
    if !valid_reference(reference) {
        return Err(crate::tr!(
            "Riferimento dell'istantanea non valido",
            "Invalid snapshot reference"
        )
        .to_string());
    }
    let destination = destination.map(str::trim).filter(|value| !value.is_empty()).unwrap_or(project_path);
    let target = PathBuf::from(destination);
    if !target.exists() {
        // Il prefisso rende classificabile l'errore: il frontend riprova
        // nella cartella attuale del progetto quando la cartella registrata
        // dal backup non esiste piu' (G3), poi mostra il resto cosi' com'e'.
        return Err(format!(
            "{MISSING_DESTINATION}{}",
            crate::tr!(
                format!("La cartella di destinazione '{destination}' non esiste"),
                format!("The destination folder '{destination}' does not exist")
            )
        ));
    }
    let Some(_guard) = SyncGuard::acquire_waiting(destination)? else {
        return Err(crate::tr!(
            "Operazione Git già in corso per questo progetto: riprova fra un istante.",
            "Another Git operation is already running for this project: retry in a moment."
        )
        .to_string());
    };
    if !same_path(&common_dir(Path::new(project_path))?, &common_dir(&target)?) {
        return Err(crate::tr!(
            "La cartella di destinazione non fa parte dello stesso repository del riferimento",
            "The destination folder is not part of the same repository as the reference"
        )
        .to_string());
    }
    let Some(commit) = copies::git_optional(&target, &["rev-parse", "--verify", "-q", reference])?
        .filter(|commit| !commit.is_empty())
    else {
        return Err(crate::tr!(
            format!("Il riferimento {reference} non esiste più"),
            format!("The reference {reference} no longer exists")
        )
        .to_string());
    };
    // Se il backup appartiene a questo worktree, un HEAD gia' avanzato e'
    // quello dell'operazione interrotta: si riapplica sul nuovo HEAD. Per una
    // cartella diversa si pretende la base registrata, altrimenti sarebbe
    // indovinare dove mettere il lavoro.
    let key = worktree_key(&target)?;
    let head = copies::git(&target, &["rev-parse", "HEAD"])?;
    let meta = read_meta(&target, &commit)?;
    let same_worktree = meta.as_ref().is_some_and(|meta| same_path(&meta.worktree_key, &key));
    let snapshot = match &meta {
        Some(meta) => snapshot_from(&commit, meta),
        None => legacy_snapshot(&target, &commit)?,
    };
    let advanced = head != snapshot.base;
    // Un riferimento del vecchio formato non registra il worktree: non si
    // puo' dire se la cartella e' la sua, quindi si riapplica a tre vie su un
    // HEAD pulito, con la base dichiarata dal commit. Il vincolo «HEAD sulla
    // base» resta per i backup con metadati diretti a un'altra cartella.
    if advanced && !same_worktree && meta.is_some() {
        return Err(crate::tr!(
            format!(
                "La cartella di destinazione non è sul commit di partenza dell'istantanea ({}): il ripristino esplicito vuole una cartella pulita su quel commit. Il riferimento resta.",
                snapshot.base
            ),
            format!(
                "The destination folder is not on the snapshot's start commit ({}): an explicit restore needs a clean folder on that commit. The reference is kept.",
                snapshot.base
            )
        )
        .to_string());
    }
    if let Some(refusal) = copies::mutation_refusal(&target) {
        return Err(refusal);
    }
    if !worktree_clean(&target)? {
        return Err(crate::tr!(
            "La cartella di destinazione ha modifiche non committate: il ripristino non si sovrappone al lavoro presente",
            "The destination folder has uncommitted changes: the restore never lands on top of existing work"
        )
        .to_string());
    }
    if advanced {
        // Stesso worktree, HEAD avanzato: stesse regole della pull (base
        // dichiarata, indice e disco separati). `reapply` verifica da solo.
        if let Err(files) = copies::reapply_local_snapshot(&target, &snapshot) {
            let detail = if files.is_empty() {
                crate::tr!(
                    "le modifiche locali non si riapplicano".to_string(),
                    "the local changes could not be reapplied".to_string()
                )
            } else {
                crate::tr!(
                    format!("conflitto su {}", files.join(", ")),
                    format!("conflict on {}", files.join(", "))
                )
            };
            return Err(crate::tr!(
                format!(
                    "Ripristino non eseguito: {detail}. Il riferimento {reference} è ancora lì."
                ),
                format!(
                    "Restore not run: {detail}. The reference {reference} is still there."
                )
            )
            .to_string());
        }
    } else {
        copies::write_snapshot_state(&target, &snapshot)
            .map_err(|error| format!("{error}\n{}", recovery_hint(reference)))?;
        if !copies::state_matches(&target, &snapshot.index_tree, &snapshot.worktree_tree) {
            return Err(crate::tr!(
                format!(
                    "Ripristino incompleto: indice e file non corrispondono all'istantanea. Il riferimento {reference} è ancora lì."
                ),
                format!(
                    "Restore incomplete: index and files do not match the snapshot. The reference {reference} is still there."
                )
            )
            .to_string());
        }
    }
    clear(
        &target,
        &PendingRestore {
            reference: reference.to_owned(),
            commit,
        },
    )?;
    let mut report = PendingRestoreReport::empty();
    report.applied.push(reference.to_owned());
    report.pending = pending_infos(&target)?;
    Ok(report)
}

/// Comando per la finestra: recupera le istantanee rimaste di un progetto e,
/// con `legacyReference` + `destination`, ripristina esplicitamente un
/// riferimento scelto dall'utente (S11-G2). La chiama l'avvio della finestra
/// per ogni progetto aperto (D3) e la UI quando propone un recupero esplicito.
#[tauri::command]
pub async fn git_recover_pending_restore(
    project_path: String,
    legacy_reference: Option<String>,
    destination: Option<String>,
) -> Result<PendingRestoreReport, String> {
    tokio::task::spawn_blocking(move || match legacy_reference {
        Some(reference) => explicit_restore(&project_path, &reference, destination.as_deref()),
        None => {
            let dir = PathBuf::from(&project_path);
            if !dir.join(".git").exists() && !dir.join("HEAD").exists() {
                return Ok(PendingRestoreReport::empty());
            }
            let Some(_guard) = SyncGuard::try_acquire(&project_path)? else {
                // Un'altra operazione tiene il repository: riprova piu' tardi.
                return Ok(PendingRestoreReport::empty());
            };
            recover(&dir)
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::process::Command;

    struct TempRepo(PathBuf);
    impl TempRepo {
        fn new() -> Self {
            let path = std::env::temp_dir()
                .join(format!("studio-restore-{}", uuid::Uuid::new_v4().simple()));
            std::fs::create_dir_all(&path).unwrap();
            let repo = Self(path);
            repo.run(&["init", "-q", "-b", "main"]);
            // Fine riga deterministico (RV-G1): su Windows il gitconfig di
            // sistema nasce con `core.autocrlf=true`, e dopo D1 il prodotto lo
            // rispetta — i file del working tree diventano CRLF. Questi test
            // confrontano i byte ripristinati con quelli scritti, quindi
            // vogliono un repository senza conversione. Il prodotto non c'entra:
            // il comportamento CRLF e' corretto ed e' provato altrove.
            repo.run(&["config", "core.autocrlf", "false"]);
            repo
        }
        fn git(&self, dir: &Path, args: &[&str]) -> String {
            let mut cmd = Command::new("git");
            cmd.current_dir(dir)
                .args(args)
                .env("GIT_AUTHOR_NAME", "OMP Studio")
                .env("GIT_AUTHOR_EMAIL", "studio@omp.local")
                .env("GIT_COMMITTER_NAME", "OMP Studio")
                .env("GIT_COMMITTER_EMAIL", "studio@omp.local");
            crate::git_env::sanitize(&mut cmd);
            let out = cmd.output().unwrap();
            assert!(
                out.status.success(),
                "git {args:?} in {:?}: {}",
                dir,
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        }
        fn run(&self, args: &[&str]) -> String {
            self.git(&self.0, args)
        }
        fn write(&self, file: &str, content: &str) {
            std::fs::write(self.0.join(file), content).unwrap();
        }
        fn head(&self) -> String {
            self.run(&["rev-parse", "HEAD"])
        }
        fn status(&self) -> String {
            self.run(&["status", "--porcelain", "--untracked-files=all"])
        }
        fn base_commit(&self) {
            self.write("a.txt", "a\n");
            self.run(&["add", "-A"]);
            self.run(&["commit", "-q", "-m", "base"]);
        }
    }
    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Riferimento che punta a un commit scritto a mano, senza metadati: e' la
    /// forma che lasciava la versione precedente di Studio. L'albero e' quello
    /// del working tree, ottenuto mettendo in stage tutto e riportando poi
    /// l'indice su HEAD.
    fn legacy_reference(repo: &TempRepo, message: &str) -> String {
        repo.run(&["add", "-A"]);
        let tree = repo.run(&["write-tree"]);
        repo.run(&["reset", "-q"]);
        let base = repo.head();
        assert_ne!(tree, repo.run(&["rev-parse", "HEAD^{tree}"]), "la vecchia istantanea deve portare modifiche");
        let commit = repo.run(&["commit-tree", &tree, "-p", &base, "-m", message]);
        let reference = format!("{REFERENCE_PREFIX}legacy0001");
        repo.run(&["update-ref", &reference, &commit]);
        reference
    }

    /// Il riferimento nasce con l'operazione e sparisce a ripristino riuscito:
    /// il difetto di RV-G4 era un commit senza alcun riferimento.
    #[test]
    fn il_riferimento_nasce_e_sparisce_col_ripristino() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "modificato\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0)
            .unwrap()
            .expect("la cartella e' sporca");
        let pending = begin(&repo.0, &snapshot).unwrap();
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference.clone()]);
        // Il riferimento tiene vivo il commit; il commit porta i metadati.
        assert_eq!(repo.run(&["rev-parse", &pending.reference]), snapshot.commit);
        assert_eq!(repo.run(&["rev-parse", &format!("{}^{{tree}}", pending.reference)]), snapshot.worktree_tree);
        let meta = read_meta(&repo.0, &pending.commit).unwrap().expect("metadati");
        assert_eq!(meta.index_tree, snapshot.index_tree);
        assert_eq!(meta.worktree_tree, snapshot.worktree_tree);
        assert_eq!(meta.worktree_key, "main");
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        // Un'istanza nuova trova il riferimento e riapplica l'istantanea.
        let report = recover(&repo.0).unwrap();
        assert_eq!(report.applied, vec![pending.reference.clone()]);
        assert!(report.kept.is_empty());
        assert!(report.notice.is_none());
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "modificato\n"
        );
        assert_eq!(repo.head(), snapshot.base);
        assert_eq!(repo.status(), "M a.txt");
        assert!(leftovers(&repo.0).unwrap().is_empty());
    }

    /// Con `core.autocrlf=true` (l'impostazione tipica di Windows) il
    /// contenuto ripristinato ha i CRLF che l'utente si aspetta, e git vede
    /// solo il file modificato: il recupero non dipende dai byte sul disco.
    #[test]
    fn il_recupero_funziona_con_autocrlf() {
        let repo = TempRepo::new();
        repo.run(&["config", "core.autocrlf", "true"]);
        repo.write("a.txt", "uno\ndue\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "base"]);
        std::fs::remove_file(repo.0.join("a.txt")).unwrap();
        repo.run(&["checkout", "--", "a.txt"]);
        assert!(std::fs::read(repo.0.join("a.txt")).unwrap().contains(&b'\r'));
        // Nessuna istantanea da una cartella pulita: e' gia' la meta' di RV-G1.
        assert!(super::super::copies::local_snapshot(&repo.0).unwrap().is_none());

        repo.write("a.txt", "uno\r\ndue cambiato\r\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0)
            .unwrap()
            .expect("la cartella e' sporca");
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        assert_eq!(repo.status(), "", "cartella vuota");

        let report = recover(&repo.0).unwrap();
        assert_eq!(report.applied, vec![pending.reference]);
        assert_eq!(repo.status(), "M a.txt");
        // La modifica c'e', nella forma del fine riga configurato.
        let disk = std::fs::read_to_string(repo.0.join("a.txt")).unwrap();
        assert!(disk.contains("due cambiato"), "{disk:?}");
        let diff = repo.run(&["diff", "--numstat"]);
        assert_eq!(diff, "1\t1\ta.txt", "il diff tocca piu' righe: {diff}");
    }

    /// S11-G2: interruzione dopo la registrazione, lo svuotamento e
    /// l'avanzamento. Alla riapertura il lavoro si riapplica sul nuovo HEAD
    /// con le stesse regole della pull, e il riferimento si consuma.
    #[test]
    fn un_backup_interrotto_dopo_l_avanzamento_si_riapplica_sul_nuovo_head() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "lavoro locale\n");
        repo.write("nuovo.txt", "nuovo\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        // L'operazione aveva gia' fatto avanzare HEAD prima di cadere.
        repo.write("b.txt", "dal remoto\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "avanzamento"]);
        let advanced = repo.head();
        assert_ne!(advanced, snapshot.base);
        // Una corsia pulita sulla stessa base (qui la cima avanzata): non
        // riceve il lavoro di un'altra cartella (S11-G2).
        let lane = repo.0.join("..").join(format!(
            "studio-restore-advanced-lane-{}",
            uuid::Uuid::new_v4().simple()
        ));
        repo.run(&["worktree", "add", "-q", "-b", "advanced-lane", lane.to_str().unwrap()]);
        let lane_report = recover(&lane).unwrap();
        assert!(lane_report.applied.is_empty());
        assert_eq!(lane_report.elsewhere, vec![pending.reference.clone()]);
        assert_eq!(
            std::fs::read_to_string(lane.join("a.txt")).unwrap(),
            "a\n",
            "la corsia non riceve le modifiche"
        );

        let report = recover(&repo.0).unwrap();
        assert_eq!(report.applied, vec![pending.reference.clone()]);
        assert!(report.kept.is_empty());
        assert_eq!(repo.head(), advanced, "HEAD resta quello avanzato");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "lavoro locale\n"
        );
        assert_eq!(std::fs::read_to_string(repo.0.join("nuovo.txt")).unwrap(), "nuovo\n");
        assert_eq!(std::fs::read_to_string(repo.0.join("b.txt")).unwrap(), "dal remoto\n");
        assert_eq!(repo.status(), "M a.txt\n?? nuovo.txt");
        assert!(leftovers(&repo.0).unwrap().is_empty());
        repo.run(&["worktree", "remove", "--force", lane.to_str().unwrap()]);
    }

    /// S11-G2: il riferimento si consuma solo a stato verificato. Se la
    /// verifica non riesce resta, e il testo dice dove si trova il lavoro.
    #[test]
    fn il_backup_resta_quando_la_verifica_fallisce() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "lavoro\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        let hint = settle(&repo.0, &pending, false).expect("un avviso per l'utente");
        assert!(hint.contains(&pending.reference), "{hint}");
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference.clone()]);
        assert!(settle(&repo.0, &pending, true).is_none());
        assert!(leftovers(&repo.0).unwrap().is_empty());
    }

    /// Cartella con modifiche nuove: non si riapplica niente, il riferimento
    /// resta e l'utente lo vede.
    #[test]
    fn una_cartella_con_modifiche_proprie_non_viene_toccata() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "istantanea\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        // L'utente ha scritto altro nel frattempo.
        repo.write("b.txt", "nuovo lavoro\n");
        let report = recover(&repo.0).unwrap();
        assert!(report.applied.is_empty());
        assert_eq!(report.kept, vec![pending.reference.clone()]);
        let notice = report.notice.expect("un avviso per l'utente");
        assert!(notice.contains("istantanea") || notice.contains("snapshot"), "{notice}");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("b.txt")).unwrap(),
            "nuovo lavoro\n"
        );
        assert_eq!(std::fs::read_to_string(repo.0.join("a.txt")).unwrap(), "a\n");
    }

    /// L'istantanea gia' nel working tree: il riferimento si consuma senza
    /// riapplicare (idempotenza dopo una caduta a meta' del ripristino).
    #[test]
    fn un_istantanea_gia_applicata_consuma_solo_il_riferimento() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "istantanea\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        super::super::copies::reapply_local_snapshot(&repo.0, &snapshot).unwrap();
        // Dopo `clear_worktree` + riapplicazione la cartella coincide con
        // l'istantanea: il recupero riconosce il lavoro gia' al suo posto e
        // consuma solo il riferimento, senza toccare i file.
        assert!(!leftovers(&repo.0).unwrap().is_empty());
        let report = recover(&repo.0).unwrap();
        assert_eq!(report.applied, vec![pending.reference]);
        assert!(report.kept.is_empty());
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "istantanea\n"
        );
        assert!(leftovers(&repo.0).unwrap().is_empty());
    }

    /// S11-G1: un file con la versione A in stage e la versione B su disco,
    /// piu' un file nuovo in stage. Dopo lo svuotamento e il recupero le due
    /// versioni sono ancora distinte, non accorpate.
    #[test]
    fn il_recupero_tiene_distinti_stage_e_disco() {
        let repo = TempRepo::new();
        repo.base_commit();
        // A in stage, B diverso su disco, e un file nuovo in stage.
        repo.write("a.txt", "in stage\n");
        repo.run(&["add", "a.txt"]);
        repo.write("a.txt", "su disco\n");
        repo.write("nuovo.txt", "nuovo\n");
        repo.run(&["add", "nuovo.txt"]);
        let staged_before = repo.run(&["diff", "--cached", "--name-only"]);
        let unstaged_before = repo.run(&["diff", "--name-only"]);
        assert_eq!(staged_before, "a.txt\nnuovo.txt");
        assert_eq!(unstaged_before, "a.txt");

        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        assert_eq!(repo.status(), "", "la cartella è svuotata per l'operazione");

        let report = recover(&repo.0).unwrap();
        assert_eq!(report.applied, vec![pending.reference]);
        assert_eq!(repo.run(&["diff", "--cached", "--name-only"]), staged_before);
        assert_eq!(repo.run(&["diff", "--name-only"]), unstaged_before);
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "su disco\n"
        );
        // La versione in stage e' quella che l'utente aveva messo in stage.
        assert_eq!(
            repo.run(&["show", ":a.txt"]),
            "in stage"
        );
        assert_eq!(repo.run(&["show", ":nuovo.txt"]), "nuovo");
    }

    /// S11-G2: un backup scritto dalla copia principale non si applica a una
    /// corsia pulita sulla stessa base. Riaprendo prima la corsia e poi
    /// l'originale, solo l'originale riceve le modifiche.
    #[test]
    fn un_backup_di_un_altro_worktree_non_viene_applicato_qui() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "interrotta\n");
        repo.write("nuovo.txt", "nuovo\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        // Una corsia nuova, pulita, sulla stessa base: ha un altro worktree.
        let lane = repo.0.join("..").join(format!(
            "studio-restore-lane-{}",
            uuid::Uuid::new_v4().simple()
        ));
        repo.run(&["worktree", "add", "-q", "-b", "lane", lane.to_str().unwrap()]);
        let lane_report = recover(&lane).unwrap();
        assert!(lane_report.applied.is_empty());
        assert_eq!(lane_report.elsewhere, vec![pending.reference.clone()]);
        assert!(lane_report.kept.is_empty(), "un'altra cartella non blocca questa");
        assert!(lane_report.notice.is_none());
        assert_eq!(lane_report.pending.len(), 1);
        assert!(!lane_report.pending[0].current_worktree);
        assert_eq!(
            std::fs::read_to_string(lane.join("a.txt")).unwrap(),
            "a\n",
            "la corsia non riceve le modifiche"
        );
        assert!(std::fs::read_to_string(lane.join("a.txt")).unwrap() != "interrotta\n");
        // Solo l'originale le riceve.
        let report = recover(&repo.0).unwrap();
        assert_eq!(report.applied, vec![pending.reference]);
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "interrotta\n"
        );
        repo.run(&["worktree", "remove", "--force", lane.to_str().unwrap()]);
    }

    /// S11-G2: un vecchio riferimento senza metadati non si applica da solo;
    /// il ripristino esplicito con riferimento e destinazione lo consuma.
    #[test]
    fn un_vecchio_riferimento_si_recupera_solo_esplicitamente() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "vecchio lavoro\n");
        // Il vecchio formato: commit con l'albero del working tree, nessun
        // metadato che dica a chi appartiene.
        let reference = legacy_reference(&repo, "OMP Studio: modifiche locali messe da parte");
        // Come dopo un crash a meta' svuotamento: la cartella e' alla base e
        // il lavoro e' solo nel riferimento.
        repo.run(&["checkout", "--", "."]);
        assert_eq!(repo.status(), "");
        let report = recover(&repo.0).unwrap();
        assert!(report.applied.is_empty());
        assert_eq!(report.elsewhere, vec![reference.clone()]);
        assert!(report.kept.is_empty(), "un riferimento senza proprietario non blocca la pull");
        assert!(report.notice.is_none());
        assert_eq!(report.pending.len(), 1);
        assert!(report.pending[0].legacy);
        assert!(!report.pending[0].current_worktree);
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "a\n",
            "prima del recupero esplicito la cartella non cambia"
        );
        // Il riferimento e' ancora li'.
        assert_eq!(leftovers(&repo.0).unwrap(), vec![reference.clone()]);

        let explicit = explicit_restore(
            repo.0.to_str().unwrap(),
            &reference,
            Some(repo.0.to_str().unwrap()),
        )
        .unwrap();
        assert_eq!(explicit.applied, vec![reference.clone()]);
        assert!(explicit.pending.is_empty());
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "vecchio lavoro\n"
        );
        assert!(leftovers(&repo.0).unwrap().is_empty());
    }

    /// G2: un backup scritto su `main` non si riapplica da solo dopo un
    /// passaggio a `feature`: il riferimento resta e il dialogo lo propone.
    #[test]
    fn un_backup_di_main_non_si_riapplica_su_un_altra_branch() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "lavoro di main\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        repo.run(&["checkout", "-q", "-b", "feature"]);
        let report = recover(&repo.0).unwrap();
        assert!(report.applied.is_empty());
        assert_eq!(report.kept, vec![pending.reference.clone()]);
        assert_eq!(report.pending.len(), 1, "il dialogo ha qualcosa da proporre");
        assert_eq!(report.pending[0].branch.as_deref(), Some("main"));
        assert_eq!(std::fs::read_to_string(repo.0.join("a.txt")).unwrap(), "a\n");
        assert_eq!(repo.status(), "", "il recupero automatico non tocca niente");
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference]);
    }

    /// G2: nemmeno sulla stessa branch quando la storia non discende piu'
    /// dalla base (riscrittura): riapplicare indovinerebbe.
    #[test]
    fn un_backup_non_si_riapplica_sopra_una_storia_che_non_discende_dalla_base() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "lavoro\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        // Storia riscritta: `main` punta a una radice che non contiene la base.
        repo.run(&["checkout", "-q", "--orphan", "riscritta"]);
        repo.run(&["rm", "-q", "-r", "--cached", "."]);
        std::fs::remove_file(repo.0.join("a.txt")).unwrap();
        repo.write("b.txt", "altra storia\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "storia nuova"]);
        let rewritten = repo.head();
        repo.run(&["branch", "-f", "main", &rewritten]);
        repo.run(&["checkout", "-q", "main"]);
        assert!(
            !super::super::copies::is_ancestor(&repo.0, &snapshot.base, &rewritten).unwrap(),
            "la prova deve avere una base che non e' antenata"
        );
        let report = recover(&repo.0).unwrap();
        assert!(report.applied.is_empty());
        assert_eq!(report.kept, vec![pending.reference.clone()]);
        assert_eq!(repo.status(), "", "la cartella resta pulita");
        assert_eq!(std::fs::read_to_string(repo.0.join("b.txt")).unwrap(), "altra storia\n");
        assert!(!repo.0.join("a.txt").exists(), "il lavoro di main non entra qui");
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference]);
    }

    /// G3: un backup del vecchio formato non registra il worktree e si
    /// ripristina a tre vie su una HEAD pulita gia' avanti, senza pretendere
    /// HEAD sulla base.
    #[test]
    fn un_backup_del_vecchio_formato_si_riapplica_su_un_head_avanzato() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("locale.txt", "vecchio lavoro\n");
        let reference = legacy_reference(&repo, "OMP Studio: modifiche locali messe da parte");
        std::fs::remove_file(repo.0.join("locale.txt")).unwrap();
        assert_eq!(repo.status(), "");
        repo.write("b.txt", "dal remoto\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "avanzamento"]);
        let advanced = repo.head();
        let report = explicit_restore(
            repo.0.to_str().unwrap(),
            &reference,
            Some(repo.0.to_str().unwrap()),
        )
        .unwrap();
        assert_eq!(report.applied, vec![reference.clone()]);
        assert_eq!(repo.head(), advanced, "HEAD resta quello avanzato");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("locale.txt")).unwrap(),
            "vecchio lavoro\n"
        );
        assert_eq!(repo.status(), "?? locale.txt");
        assert!(leftovers(&repo.0).unwrap().is_empty());
    }

    /// G3: una destinazione sparita si segnala con un prefisso stabile, cosi'
    /// il frontend riprova nella cartella attuale del progetto.
    #[test]
    fn il_ripristino_esplicito_segnala_la_cartella_mancante() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "istantanea\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        let missing = repo.0.join("cartella-spostata");
        let error = explicit_restore(
            repo.0.to_str().unwrap(),
            &pending.reference,
            Some(missing.to_str().unwrap()),
        )
        .expect_err("la cartella non esiste");
        assert!(error.starts_with(MISSING_DESTINATION), "{error}");
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference]);
    }

    /// S11-G3: un'operazione git in corso nella cartella non si annulla per
    /// recuperare un'istantanea.
    #[test]
    fn il_recupero_non_parte_con_un_operazione_in_corso() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "istantanea\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        // Un merge lasciato aperto: MERGE_HEAD e' il marcatore che git legge.
        std::fs::write(
            repo.0.join(".git/MERGE_HEAD"),
            format!("{}\n", repo.head()),
        )
        .unwrap();
        let report = recover(&repo.0).unwrap();
        assert!(report.applied.is_empty());
        assert_eq!(report.kept, vec![pending.reference.clone()]);
        assert!(repo.0.join(".git/MERGE_HEAD").exists(), "il merge resta");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "a\n"
        );
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference]);
        std::fs::remove_file(repo.0.join(".git/MERGE_HEAD")).unwrap();
    }

    /// Il ripristino esplicito non si sovrappone a una cartella con modifiche.
    #[test]
    fn il_ripristino_esplicito_rifiuta_una_cartella_sporca() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "istantanea\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        repo.write("altro.txt", "lavoro nuovo\n");
        let error = explicit_restore(
            repo.0.to_str().unwrap(),
            &pending.reference,
            Some(repo.0.to_str().unwrap()),
        )
        .expect_err("una cartella sporca non si tocca");
        assert!(
            error.contains("modifiche") || error.contains("changes"),
            "{error}"
        );
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference]);
        assert_eq!(
            std::fs::read_to_string(repo.0.join("altro.txt")).unwrap(),
            "lavoro nuovo\n"
        );
    }

    /// Nello stesso worktree del backup, un HEAD gia' avanzato e' quello
    /// dell'operazione interrotta: il ripristino esplicito riapplica sul nuovo
    /// HEAD come fa il recupero automatico.
    #[test]
    fn il_ripristino_esplicito_sullo_stesso_worktree_riapplica_sul_nuovo_head() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "lavoro\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        repo.write("b.txt", "dal remoto\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "avanzamento"]);
        let advanced = repo.head();

        let report = explicit_restore(
            repo.0.to_str().unwrap(),
            &pending.reference,
            Some(repo.0.to_str().unwrap()),
        )
        .unwrap();
        assert_eq!(report.applied, vec![pending.reference.clone()]);
        assert_eq!(repo.head(), advanced, "HEAD resta quello avanzato");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("a.txt")).unwrap(),
            "lavoro\n"
        );
        assert_eq!(std::fs::read_to_string(repo.0.join("b.txt")).unwrap(), "dal remoto\n");
        assert!(leftovers(&repo.0).unwrap().is_empty());
    }

    /// Il ripristino esplicito vale solo dentro lo stesso repository.
    #[test]
    fn il_ripristino_esplicito_non_attraversa_i_repository() {
        let repo = TempRepo::new();
        repo.base_commit();
        repo.write("a.txt", "istantanea\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0).unwrap().unwrap();
        let pending = begin(&repo.0, &snapshot).unwrap();
        super::super::copies::clear_worktree(&repo.0, &snapshot).unwrap();
        let other = TempRepo::new();
        other.base_commit();
        // Riferimento del primo repository, destinazione in un altro.
        let error = explicit_restore(
            repo.0.to_str().unwrap(),
            &pending.reference,
            Some(other.0.to_str().unwrap()),
        )
        .expect_err("un riferimento non esce dal suo repository");
        assert!(
            error.contains("stesso repository") || error.contains("same repository"),
            "{error}"
        );
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference]);
    }

    /// Un riferimento con un testo arbitrario non arriva mai a git.
    #[test]
    fn i_riferimenti_non_validi_sono_rifiutati() {
        assert!(valid_reference("refs/studio/pending-restore/abc123"));
        for bad in [
            "refs/heads/main",
            "refs/studio/pending-restore/../main",
            "refs/studio/pending-restore/a b",
            "--help",
            "refs/studio/pending-restore/",
        ] {
            assert!(!valid_reference(bad), "{bad}");
        }
    }
}
