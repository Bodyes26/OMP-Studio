//! Copie dello stesso repository su piu' macchine, sincronizzate via git
//! (R-MI-26, R-MI-27, R-MI-28).
//!
//! Ogni macchina scrive solo sul proprio repository: dall'altra legge le cime
//! delle branch e un pacchetto git con i commit che le mancano, li tiene in
//! `refs/studio/<macchina>/heads/*` e da li' decide se e' allineata, indietro,
//! avanti o divergente. La copia indietro avanza con un fast-forward anche con
//! modifiche non committate, purche' i commit in arrivo non tocchino i file
//! sporchi; se li toccano si mettono da parte con un'istantanea e si
//! riapplicano (R-MI-47). Le modifiche non committate non viaggiano mai da
//! sole fra le macchine: si spostano con un'istantanea esplicita quando si
//! cambia macchina. Il diario (`docs/diario/**/*.md`) ha l'unione per righe negli
//! attributi locali del repository (R-MI-59); quando git unisce due storie
//! divergenti senza conflitti, chiunque costruisce lo stesso commit di unione
//! — genitori nell'ordine degli id delle macchine, date dei genitori,
//! messaggio fisso — e la branch avanza su quello (R-MI-61).
//!
//! Ogni operazione che deve svuotare il working tree (pull di `sync`, un
//! avanzamento o un'unione di questo modulo) tiene indice e working tree come
//! due stati distinti e li registra in un backup persistente prima della prima
//! scrittura (S11-G1, S11-G2, vedi `restore.rs`): un file puo' avere una
//! versione in stage e una diversa su disco, e il ripristino restituisce
//! entrambe. Il riferimento si consuma solo a stato verificato; un'operazione
//! git dell'utente in corso non viene mai annullata (S11-G3).
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex};
use std::time::Instant;

use crate::link::{call_peer_background, call_peer_background_with_timeout, PeerBody};

/// Limite di sicurezza per un pacchetto (R-MI-33). Il trasferimento va a
/// pezzi, quindi non serve piu' il tetto di 60 MB imposto dalla singola
/// risposta da 64 MB del collegamento. Resta un tetto alto per non lasciare
/// riempire il disco temporaneo con un pacchetto corrotto o malintenzionato:
/// 2 GiB coprono comodamente anche i file da 200 MB dell'accettazione.
const MAX_BUNDLE: usize = 2 * 1024 * 1024 * 1024;
/// Dimensione di un pezzo (TM-13, R-MI-89): 4 MB, non 16. Un pezzo piccolo
/// passa in meno di un secondo anche su un relay lento, quindi un comando
/// dell'utente si infila fra due pezzi invece di aspettare la fine del
/// trasferimento; il pacchetto viaggia con priorita' di fondo e non prende i
/// posti dei gesti sull'host.
const BUNDLE_CHUNK_SIZE: usize = 4 * 1024 * 1024;
/// Quanto resta leggibile un pacchetto aperto in attesa dei pezzi.
const BUNDLE_EXPIRY: std::time::Duration = std::time::Duration::from_secs(600);
/// Quanti pacchetti aperti si tengono su disco e in memoria: oltre si butta
/// il piu' vecchio, che un ricevente caduto ricrea da capo.
const MAX_OPEN_BUNDLES: usize = 8;
/// Tetto ai commit dichiarati come gia' presenti: bastano le cime delle branch.
const MAX_HAVES: usize = 2000;
/// Tempo concesso a un pacchetto: fino a `MAX_BUNDLE` su un relay lento
/// (l'ufficio misurava ~50 Mbit/s, ma i relay condivisi scendono molto sotto)
/// i 300 s generici delle chiamate non bastavano (B3).
const BUNDLE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(900);
/// Tempo concesso alle letture in blocco dell'istantanea (F5): `ls-tree` e
/// `hash-object --stdin-paths` leggono migliaia di file in un solo processo,
/// ma non devono restare appesi tenendo la `SyncGuard`.
const SNAPSHOT_READ_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);
/// Tempo concesso a un git di questo modulo (RV-G6). Prima non c'era: un git
/// appeso teneva presa la `SyncGuard` del repository per sempre, e con lei
/// ogni operazione che aspetta lo stesso diritto (un salvataggio dell'editor
/// compreso). Due minuti sono oltre qualunque comando locale delle copie; i
/// trasferimenti fra macchine hanno il proprio tetto (`BUNDLE_TIMEOUT`).
const GIT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);
/// Scadenza abbassata dai test per una sola cartella, cosi' il ramo della
/// scadenza si prova senza aspettare due minuti e senza accorciare i git
/// degli altri test che girano in parallelo.
#[cfg(test)]
static TEST_TIMEOUT: Mutex<Option<(PathBuf, std::time::Duration)>> = Mutex::new(None);
const STUDIO_IDENTITY: [(&str, &str); 4] = [
    ("GIT_AUTHOR_NAME", "OMP Studio"),
    ("GIT_AUTHOR_EMAIL", "studio@omp.local"),
    ("GIT_COMMITTER_NAME", "OMP Studio"),
    ("GIT_COMMITTER_EMAIL", "studio@omp.local"),
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BranchHead {
    pub name: String,
    pub commit: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyHeads {
    pub branches: Vec<BranchHead>,
    /// Cime dei design di Studio Design (SD-015): `name` e' l'id del design.
    /// Assente da una copia di Studio precedente: si legge come vuoto.
    #[serde(default)]
    pub designs: Vec<BranchHead>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum BranchState {
    /// Stesso commit sulle due copie.
    Equal,
    /// Questa copia ha commit che l'altra non ha: sara' l'altra a leggerli.
    Ahead,
    /// Entrambe hanno commit propri: nessun fast-forward possibile (R-MI-22).
    Diverged,
    /// Era indietro ed e' avanzata con un fast-forward (R-MI-27).
    Advanced,
    /// Era divergente, git non ha trovato conflitti e la branch e' avanzata
    /// sul commit di unione deterministico (R-MI-61). `behind` sono i commit
    /// arrivati dall'altra copia; `reason` vale `files-che-append` quando le
    /// modifiche da entrambe le parti stanno solo nei file che crescono per
    /// righe — diario, `CHANGELOG*.md`, `docs/progetto/*.md` (R-MI-48,
    /// R-MI-72) — e la striscia lo dice invece di allarmare.
    Merged,
    /// E' indietro ma non si puo' avanzare ora: `reason` dice perche'.
    Pending,
    /// La branch esiste solo sull'altra macchina: non si crea da sola.
    OnlyPeer,
    /// Il nome differisce solo per maiuscole da un'altra branch (dell'altra
    /// macchina o di questa): su macOS e Windows i due riferimenti sarebbero
    /// lo stesso file, quindi non si sincronizza e si segnala (R-MI-35).
    /// `reason` porta il nome dell'altra branch.
    CaseConflict,
}

/// Pacchetto pronto sull'altra macchina, da leggere a pezzi (R-MI-33).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BundleTicket {
    pub id: String,
    pub size: u64,
    pub sha256: String,
}

/// Quanto pesa lo spostamento delle modifiche non committate (R-MI-33).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WipEstimate {
    pub files: u32,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchSync {
    pub name: String,
    pub local: Option<String>,
    pub peer: String,
    /// Commit solo di questa copia.
    pub ahead: u32,
    /// Commit solo dell'altra.
    pub behind: u32,
    pub state: BranchState,
    /// Per `Pending`: `busy` (agente, editor o automazione), `detached` (HEAD
    /// staccato), `conflict:<file>[,<file>…]` (le modifiche locali o l'unione
    /// non si applicano, R-MI-47/R-MI-61), il messaggio di git, oppure il
    /// testo che dice quale operazione dell'utente e' in corso (RV-G3: un
    /// merge, rebase, cherry-pick o revert non ancora concluso). Per
    /// `Merged`: `journal` se le modifiche da entrambe le parti stanno solo in
    /// `docs/diario/`, altrimenti `None`. Il vecchio `dirty` non esiste piu':
    /// i file sporchi che i commit in arrivo non toccano non fermano
    /// l'avanzamento.
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopySyncReport {
    pub machine: String,
    pub branches: Vec<BranchSync>,
    /// `Some("busy")` quando un altro giro teneva il `SyncGuard` per lo stesso
    /// repository: non e' un errore, il chiamante riprova dopo il giro in
    /// corso senza avvisare l'utente (S2-06).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skipped: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WipSnapshot {
    pub id: String,
    pub commit: String,
    pub base: String,
    pub branch: String,
    pub files: u32,
    /// Albero dell'indice al momento dell'istantanea (D-F4): la copia di
    /// partenza lo ritrova al suo posto dopo lo spostamento.
    pub index_tree: String,
}

// ── git ────────────────────────────────────────────────────────────────────

/// Esegue git per le operazioni delle copie. L'unica forzatura e'
/// `core.filemode=false`: su Windows il bit di esecuzione non esiste, e senza
/// questa opzione ogni file eseguibile creato sul Mac risulterebbe modificato
/// qui. Il fine riga invece resta quello configurato dall'utente (RV-G1):
/// l'override `core.autocrlf=false` di prima faceva leggere i file CRLF del
/// working tree come byte grezzi, cioe' un blob diverso da quello LF in HEAD,
/// e su Windows (dove Git nasce con `autocrlf=true`) ogni file di testo
/// sembrava modificato: istantanea sempre sporca, pull fermata da un falso
/// conflitto, «Porta qui le modifiche» che trasferiva tutto il repository.
/// Con la configurazione dell'utente `add` normalizza CRLF in LF, che e'
/// esattamente lo scopo dichiarato di M5: gli stessi blob sulle due macchine.
/// L'indice temporaneo parte dall'indice vero (vedi `worktree_tree`), quindi i
/// file non toccati non vengono nemmeno riletti.
fn git_raw(dir: &Path, args: &[&str], env: &[(&str, &str)], stdin: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let out = git_output(dir, args, env, stdin)?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(explain_disk_full(if stderr.is_empty() { format!("git {} failed", args.join(" ")) } else { stderr }));
    }
    Ok(out.stdout)
}

/// Come `git_raw`, ma restituisce anche il codice di uscita e l'errore di git:
/// alcune letture usano il codice per distinguere gli esiti (`merge-base` esce
/// con 1 quando le storie non si toccano, con 128 quando non ha potuto
/// rispondere) e confonderli cambierebbe il senso del risultato (S2-01).
fn git_output(dir: &Path, args: &[&str], env: &[(&str, &str)], stdin: Option<&[u8]>) -> Result<std::process::Output, String> {
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut cmd = Command::new("git");
    // Prima di ogni `env`: `sanitize` toglie gli override ereditati, non
    // quelli che il chiamante passa qui. Un `GIT_INDEX_FILE` per l'indice
    // temporaneo dell'istantanea (S11-G1) cancellato dopo `envs` farebbe
    // leggere l'indice vero, e il disco non tornerebbe piu' distinto dallo
    // stage.
    crate::git_env::sanitize(&mut cmd);
    cmd.args(["-c", "core.filemode=false"])
        .current_dir(dir).args(args).envs(env.iter().copied())
        .env("LC_ALL", "C").env("LANGUAGE", "C");
    // Nessun prompt su terminale: queste operazioni girano dentro un giro
    // automatico e un git senza TTY aspetterebbe per sempre (P1-13).
    crate::git_env::no_terminal_prompt(&mut cmd);
    // Le letture in polling non devono contendere `index.lock` con gli agenti
    // che committano nello stesso repository (S8-08); le scritture lo lasciano.
    if read_only(args) { cmd.env("GIT_OPTIONAL_LOCKS", "0"); }
    // Scadenza e pipe drenate dalla stessa funzione dei commit di fine turno:
    // allo scadere l'albero viene abbattuto, quindi al ritorno non resta un
    // git appeso a tenere la `SyncGuard`.
    let timeout = if args.first() == Some(&"fetch") {
        git_timeout_or(dir, crate::git_env::NETWORK_TIMEOUT)
    } else {
        git_timeout(dir)
    };
    let output = match super::turn_commit::capture_git_with_timeout(&mut cmd, stdin, timeout) {
        Ok(Some(out)) => out,
        Ok(None) => return Err(git_timeout_error(args, timeout)),
        Err(error) => return Err(format!("git {}: {error}", args.join(" "))),
    };
    // PF-G1: una scrittura Git cambia lo stato che la cache serve; la prossima
    // lettura deve rileggere (in produzione lo direbbe anche il watcher).
    if !read_only(args) {
        crate::git_state::invalidate(dir);
    }
    Ok(output)
}

/// La scadenza di un git per `dir`. In produzione e' `GIT_TIMEOUT`; i test la
/// abbassano per una sola cartella (`TEST_TIMEOUT`).
fn git_timeout(dir: &Path) -> std::time::Duration {
    git_timeout_or(dir, GIT_TIMEOUT)
}

/// Scadenza con un ripiego diverso: un `fetch` parla con un'altra macchina e
/// prende quella di rete (`git_env::NETWORK_TIMEOUT`), gli altri comandi
/// quella locale.
fn git_timeout_or(dir: &Path, fallback: std::time::Duration) -> std::time::Duration {
    #[cfg(test)]
    if let Ok(configured) = TEST_TIMEOUT.lock() {
        if let Some((path, timeout)) = configured.as_ref() {
            if dir.starts_with(path) {
                return *timeout;
            }
        }
    }
    let _ = dir;
    fallback
}

/// Errore di un git che non ha risposto entro `timeout` (RV-G6).
fn git_timeout_error(args: &[&str], timeout: std::time::Duration) -> String {
    crate::tr!(
        format!("git {} non ha risposto entro {} secondi", args.join(" "), timeout.as_secs()),
        format!("git {} did not answer within {} seconds", args.join(" "), timeout.as_secs())
    )
    .to_string()
}

/// Errore di git per un esito inatteso, con lo stderr quando c'e'.
fn git_failure(args: &[&str], out: &std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    explain_disk_full(if stderr.is_empty() { format!("git {} failed", args.join(" ")) } else { stderr })
}

/// Lo spazio su disco finito arriva da git o dal sistema con testi diversi
/// per piattaforma (`No space left on device`, errore 28 su Unix, 112 su
/// Windows): all'utente si dice cosa succede invece dell'errore grezzo (R-MI-33).
fn explain_disk_full(error: String) -> String {
    let lower = error.to_lowercase();
    let full = lower.contains("no space left on device")
        || lower.contains("not enough space on the disk")
        || lower.contains("os error 28)")
        || lower.contains("os error 112)");
    if !full { return error; }
    crate::tr!(
        format!("Spazio su disco esaurito su questa macchina: libera spazio e riprova ({error})"),
        format!("This machine ran out of disk space: free some space and try again ({error})")
    ).to_string()
}

pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    git_raw(dir, args, &[], None).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

/// Come `git`, ma un esito diverso da zero e' `Ok(None)`: serve alle letture
/// che devono distinguere «non c'e'» da un guasto (un riferimento assente, un
/// `HEAD` non ancora nato).
pub(crate) fn git_optional(dir: &Path, args: &[&str]) -> Result<Option<String>, String> {
    let out = git_output(dir, args, &[], None)?;
    Ok(out
        .status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string()))
}

/// Comandi git che leggono soltanto. Con `GIT_OPTIONAL_LOCKS=0` non prendono
/// `index.lock` per aggiornare l'indice mentre un agente committa nello stesso
/// repository (S8-08): lo `status` in polling e i `rev-list`/`for-each-ref`
/// delle copie non hanno nulla da aggiornare.
fn read_only(args: &[&str]) -> bool {
    match args.first().copied() {
        Some("cat-file" | "check-attr" | "diff" | "diff-tree" | "for-each-ref" | "log" | "ls-files"
            | "merge-base" | "rev-list" | "rev-parse" | "show" | "status" | "symbolic-ref") => true,
        // `remote get-url` legge, `remote add`/`remote remove` scrivono.
        Some("remote") => matches!(args.get(1).copied(), Some("get-url")),
        _ => false,
    }
}

/// Git che puo' uscire con codice diverso da zero lasciando un'uscita utile
/// (`merge-tree` coi conflitti): restituisce se e' andata e cosa ha scritto.
fn git_allow_failure(dir: &Path, args: &[&str]) -> Result<(bool, Vec<u8>), String> {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "core.filemode=false"])
        .current_dir(dir).args(args)
        .env("LC_ALL", "C").env("LANGUAGE", "C").env("GIT_TERMINAL_PROMPT", "0");
    if read_only(args) { cmd.env("GIT_OPTIONAL_LOCKS", "0"); }
    crate::git_env::sanitize(&mut cmd);
    // Anche questa lettura ha la scadenza: `merge-tree` su un repository
    // grande e' lento, ma un git fermo non deve tenere la guardia del
    // repository (e l'attesa dei salvataggi) all'infinito.
    let timeout = git_timeout(dir);
    let out = match super::turn_commit::capture_git_with_timeout(&mut cmd, None, timeout) {
        Ok(Some(out)) => out,
        Ok(None) => return Err(git_timeout_error(args, timeout)),
        Err(error) => return Err(format!("git {}: {error}", args.join(" "))),
    };
    Ok((out.status.success(), out.stdout))
}

pub(crate) fn has_commit(dir: &Path, commit: &str) -> bool {
    git(dir, &["cat-file", "-e", &format!("{commit}^{{commit}}")]).is_ok()
}

fn is_hash(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Nomi di branch che arrivano dall'altra macchina: niente che git possa
/// leggere come opzione, intervallo o refspec.
fn valid_branch(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('-') && !name.starts_with('/') && !name.ends_with('/')
        && !name.ends_with(".lock") && !name.contains("..") && !name.contains("//") && !name.contains("@{")
        && !name.chars().any(|c| c.is_control() || matches!(c, ' ' | ':' | '^' | '~' | '?' | '*' | '[' | '\\'))
}

fn valid_wip_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

/// L'id della macchina che arriva qui e' l'identita' iroh (esadecimale, gia'
/// univoca): si usa cosi' com'e', senza collassare caratteri. Collassare piu'
/// caratteri a `_` (M6) faceva collidere id diversi; l'id reale non contiene
/// mai caratteri da mappare, quindi si conserva per intero.
fn machine_key(machine: &str) -> String {
    machine.to_owned()
}

fn tracking_prefix(machine: &str) -> String {
    format!("refs/studio/{}/heads/", machine_key(machine))
}

fn heads(dir: &Path) -> Result<Vec<BranchHead>, String> {
    // PF-G4: le cime dei branch locali si leggono in processo (gix); con
    // l'interruttore `Gix` acceso si usa il `for-each-ref` di sempre. Un
    // repository che gix non apre ripiega sulla CLI da solo.
    if let Some(heads) = crate::git_read::local_heads(dir) {
        return Ok(heads.into_iter().map(|(name, commit)| BranchHead { name, commit }).collect());
    }
    let raw = git(dir, &["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"])?;
    Ok(raw.lines().filter_map(|line| {
        let (commit, name) = line.split_once(' ')?;
        let name = name.strip_prefix("refs/heads/")?;
        Some(BranchHead { name: name.to_owned(), commit: commit.to_owned() })
    }).collect())
}

/// Le stesse cime del comando `copy_sync_heads`, per il test di equivalenza
/// con la lettura in processo (C3: il formato non cambia).
#[cfg(test)]
pub(crate) fn heads_for_test(dir: &Path) -> Result<Vec<BranchHead>, String> {
    heads(dir)
}

/// Quali di questi hash sono commit presenti qui: un solo processo git.
fn known_commits(dir: &Path, shas: &[&str]) -> Result<HashSet<String>, String> {
    let candidates: Vec<&&str> = shas.iter().filter(|sha| is_hash(sha)).collect();
    if candidates.is_empty() { return Ok(HashSet::new()); }
    let input = candidates.iter().map(|sha| format!("{sha}\n")).collect::<String>();
    let out = git_raw(dir, &["cat-file", "--batch-check=%(objectname) %(objecttype)"], &[], Some(input.as_bytes()))?;
    Ok(String::from_utf8_lossy(&out).lines()
        .filter_map(|line| line.strip_suffix(" commit").map(str::to_owned))
        .collect())
}

/// Cime che questa copia ha gia': l'altra le esclude dal pacchetto.
fn local_tips(dir: &Path) -> Result<Vec<String>, String> {
    // PF-G4: in processo, con la CLI come ripiego. L'ordine delle cime non
    // conta per la negoziazione del pacchetto, il tetto resta lo stesso.
    if let Some(tips) = crate::git_read::local_tips(dir, MAX_HAVES) {
        return Ok(tips.into_iter().filter(|sha| is_hash(sha)).collect());
    }
    let raw = git(dir, &["for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes", "refs/studio", "refs/tags"])?;
    let mut seen = HashSet::new();
    Ok(raw.lines().filter(|sha| is_hash(sha) && seen.insert(sha.to_string())).take(MAX_HAVES).map(str::to_owned).collect())
}

/// Cosa puo' contenere un pacchetto: ogni tipo ha il suo elenco di
/// riferimenti ammessi e il permesso del comando che lo apre (A6).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BundleKind {
    /// `refs/heads/*` (Lettura).
    Branches,
    /// `refs/studio/wip/*` (File e Git).
    Wip,
    /// `refs/studio/design/*` dell'archivio di Studio Design (Lettura).
    Design,
}

/// Pacchetto con i commit mancanti: accetta solo `refs/heads/*` (A6).
fn create_bundle(dir: &Path, refs: &[String], haves: &[String]) -> Result<BundleTicket, String> {
    open_bundle(dir, refs, haves, BundleKind::Branches)
}

/// Pacchetto con le sole istantanee WIP (A6): si legge solo con File e Git.
fn create_wip_bundle(dir: &Path, refs: &[String], haves: &[String]) -> Result<BundleTicket, String> {
    open_bundle(dir, refs, haves, BundleKind::Wip)
}

/// Pacchetto con le versioni dei design (SD-015): `dir` e' l'archivio, non la
/// cartella del progetto. I pezzi si leggono come quelli delle branch.
fn create_design_bundle(dir: &Path, refs: &[String], haves: &[String]) -> Result<BundleTicket, String> {
    open_bundle(dir, refs, haves, BundleKind::Design)
}

/// Pacchetto aperto in attesa che il ricevente lo legga a pezzi.
struct OpenBundle {
    file: TempPath,
    size: u64,
    wip: bool,
    created: Instant,
}

/// Pacchetti aperti da questa macchina per le altre. Il collegamento porta al
/// massimo 64 MB per risposta: il pacchetto resta qui e viaggia a pezzi
/// (R-MI-33), invece di fallire oltre i 60 MB come prima.
static OPEN_BUNDLES: LazyLock<Mutex<HashMap<String, OpenBundle>>> = LazyLock::new(Default::default);

fn open_bundle(dir: &Path, refs: &[String], haves: &[String], kind: BundleKind) -> Result<BundleTicket, String> {
    for name in refs {
        let allowed = match kind {
            BundleKind::Wip => name.strip_prefix("refs/studio/wip/").is_some_and(valid_wip_id),
            BundleKind::Branches => name.strip_prefix("refs/heads/").is_some_and(valid_branch),
            BundleKind::Design => name.strip_prefix(crate::design::REF_PREFIX).is_some_and(crate::design::valid_design_id),
        };
        if !allowed { return Err(format!("Riferimento non sincronizzabile: {name}")); }
    }
    if refs.is_empty() { return Err("Nessun riferimento richiesto".into()); }
    // Si escludono solo i commit che questa copia conosce: un hash ignoto
    // farebbe fallire `bundle create`.
    let candidates: Vec<&str> = haves.iter().map(String::as_str).take(MAX_HAVES).collect();
    let known = known_commits(dir, &candidates)?;
    let file = TempPath::new(".bundle");
    let path = file.0.to_string_lossy().to_string();
    let mut input = refs.join("\n");
    for sha in &known { input.push_str(&format!("\n^{sha}")); }
    input.push('\n');
    git_raw(dir, &["bundle", "create", "--quiet", &path, "--stdin"], &[], Some(input.as_bytes()))?;
    let size = std::fs::metadata(&file.0).map_err(|error| explain_disk_full(error.to_string()))?.len();
    if size > MAX_BUNDLE as u64 {
        return Err(crate::tr!(
            "Troppi dati da trasferire fra le macchine in una volta: allinea le copie una volta tramite origin (push e pull), poi la sincronizzazione continua da sola",
            "Too much data to transfer between machines at once: align the copies once through origin (push and pull), then syncing continues on its own"
        ).to_string());
    }
    let sha256 = file_sha256(&file.0)?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let mut open = OPEN_BUNDLES.lock().map_err(|_| "bundle registry poisoned")?;
    open.retain(|_, bundle| bundle.created.elapsed() < BUNDLE_EXPIRY);
    // Oltre il tetto si toglie il piu' vecchio: un ricevente caduto a meta'
    // lo ricrea da capo al giro successivo.
    while open.len() >= MAX_OPEN_BUNDLES {
        let Some(oldest) = open.iter().min_by_key(|(_, bundle)| bundle.created).map(|(id, _)| id.clone()) else { break };
        open.remove(&oldest);
    }
    open.insert(id.clone(), OpenBundle { file, size, wip: kind == BundleKind::Wip, created: Instant::now() });
    Ok(BundleTicket { id, size, sha256 })
}

fn file_sha256(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if read == 0 { break; }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// Un pezzo di un pacchetto aperto. Il permesso del comando deve essere lo
/// stesso di chi l'ha aperto (`wip`): un peer in sola lettura non legge le
/// modifiche non committate nemmeno a pezzi (A6). Letto l'ultimo pezzo il
/// pacchetto si chiude.
fn read_bundle_chunk(id: &str, offset: u64, wip: bool) -> Result<Vec<u8>, String> {
    let mut open = OPEN_BUNDLES.lock().map_err(|_| "bundle registry poisoned")?;
    let bundle = open.get(id).filter(|bundle| bundle.wip == wip && bundle.created.elapsed() < BUNDLE_EXPIRY)
        .ok_or("Bundle expired or unknown")?;
    if offset >= bundle.size { return Err("Bundle offset out of range".into()); }
    let len = (bundle.size - offset).min(BUNDLE_CHUNK_SIZE as u64) as usize;
    let mut file = std::fs::File::open(&bundle.file.0).map_err(|error| error.to_string())?;
    file.seek(SeekFrom::Start(offset)).map_err(|error| error.to_string())?;
    let mut chunk = vec![0u8; len];
    file.read_exact(&mut chunk).map_err(|error| error.to_string())?;
    if offset + len as u64 >= bundle.size { open.remove(id); }
    Ok(chunk)
}

/// Il pacchetto in arrivo, scritto su disco pezzo per pezzo: in memoria non
/// sta mai piu' di un pezzo, anche per pacchetti di centinaia di MB.
struct BundleWriter {
    file: TempPath,
    out: std::fs::File,
    hasher: Sha256,
    written: u64,
    size: u64,
    sha256: String,
}

impl BundleWriter {
    fn new(ticket: &BundleTicket) -> Result<Self, String> {
        if ticket.size > MAX_BUNDLE as u64 { return Err("Bundle too large".into()); }
        let file = TempPath::new(".bundle");
        let out = std::fs::File::create(&file.0).map_err(|error| explain_disk_full(error.to_string()))?;
        Ok(Self { file, out, hasher: Sha256::new(), written: 0, size: ticket.size, sha256: ticket.sha256.clone() })
    }

    fn push(&mut self, chunk: &[u8]) -> Result<(), String> {
        if chunk.is_empty() || self.written + chunk.len() as u64 > self.size { return Err("Bundle chunk out of range".into()); }
        self.out.write_all(chunk).map_err(|error| explain_disk_full(error.to_string()))?;
        self.hasher.update(chunk);
        self.written += chunk.len() as u64;
        Ok(())
    }

    /// Dimensione e impronta devono coincidere prima di dare il pacchetto a
    /// git: un pezzo perso o corrotto non deve finire nel repository.
    fn finish(mut self) -> Result<TempPath, String> {
        self.out.flush().map_err(|error| explain_disk_full(error.to_string()))?;
        if self.written != self.size || format!("{:x}", self.hasher.finalize()) != self.sha256 {
            return Err(crate::tr!(
                "Il pacchetto ricevuto dall'altra macchina è arrivato danneggiato: riprovo al prossimo giro",
                "The bundle received from the other machine arrived damaged: retrying on the next round"
            ).to_string());
        }
        Ok(self.file)
    }
}

fn fetch_bundle(dir: &Path, bundle: &Path, refspecs: &[String]) -> Result<(), String> {
    let path = bundle.to_string_lossy().to_string();
    let mut args = vec!["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", path.as_str()];
    args.extend(refspecs.iter().map(String::as_str));
    git(dir, &args).map(|_| ())
}

/// Quanto pesano le modifiche non committate rispetto a HEAD, file nuovi
/// compresi, senza creare l'istantanea: la domanda di «Porta qui le
/// modifiche» lo mostra prima di cominciare (R-MI-33).
fn estimate_wip(dir: &Path) -> Result<WipEstimate, String> {
    let raw = git_raw(dir, &["status", "--porcelain=v1", "-z", "--untracked-files=all"], &[], None)?;
    let text = String::from_utf8_lossy(&raw);
    let mut entries = text.split('\0').filter(|entry| !entry.is_empty());
    let mut estimate = WipEstimate { files: 0, bytes: 0 };
    while let Some(entry) = entries.next() {
        if entry.len() < 4 { continue; }
        let (status, name) = entry.split_at(3);
        // Rinomina e copia portano dopo il percorso nuovo quello di origine.
        if status.contains('R') || status.contains('C') { entries.next(); }
        estimate.files += 1;
        // Un file cancellato non pesa: manca, e la sua assenza viaggia gratis.
        if let Ok(metadata) = std::fs::metadata(dir.join(name)) {
            if metadata.is_file() { estimate.bytes += metadata.len(); }
        }
    }
    Ok(estimate)
}

/// Nomi che differiscono solo per maiuscole (R-MI-35): fra le branch
/// dell'altra macchina, o fra una sua e una di questa con un nome diverso.
/// Restituisce, per ogni nome dell'altra macchina in conflitto, l'altro nome.
fn case_conflicts(peer: &[BranchHead], local: &[String]) -> HashMap<String, String> {
    let mut conflicts = HashMap::new();
    for (index, head) in peer.iter().enumerate() {
        let folded = head.name.to_lowercase();
        let other = peer.iter().enumerate()
            .find(|(other, candidate)| *other != index && candidate.name != head.name && candidate.name.to_lowercase() == folded)
            .map(|(_, candidate)| candidate.name.clone())
            .or_else(|| local.iter().find(|name| **name != head.name && name.to_lowercase() == folded).cloned());
        if let Some(other) = other { conflicts.insert(head.name.clone(), other); }
    }
    conflicts
}

/// File o cartella temporanea che sparisce col valore. Il nome non esiste
/// ancora: git lo crea (pacchetti, indici).
struct TempPath(PathBuf);
impl TempPath {
    fn new(suffix: &str) -> Self {
        Self(std::env::temp_dir().join(format!("studio-copy-{}{suffix}", uuid::Uuid::new_v4().simple())))
    }
}
impl Drop for TempPath {
    fn drop(&mut self) {
        let _ = if self.0.is_dir() { std::fs::remove_dir_all(&self.0) } else { std::fs::remove_file(&self.0) };
    }
}

/// Cartella in cui ogni branch e' in uso (progetto principale e worktree delle corsie).
fn checked_out(dir: &Path) -> Result<HashMap<String, PathBuf>, String> {
    let raw = git(dir, &["worktree", "list", "--porcelain"])?;
    let mut map = HashMap::new();
    let mut current: Option<PathBuf> = None;
    let mut detached: Vec<PathBuf> = Vec::new();
    for line in raw.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            current = Some(PathBuf::from(path));
        } else if let Some(branch) = line.strip_prefix("branch refs/heads/") {
            if let Some(path) = current.clone() { map.insert(branch.to_owned(), path); }
        } else if line == "detached" {
            // HEAD staccato: nessuna branch da mappare qui, ma il worktree
            // resta in uso e non deve avanzare le branch per riflesso (M2).
            if let Some(path) = current.clone() { detached.push(path); }
        }
    }
    // Un worktree staccato puo' essere su un commit di una branch qualunque: la
    // regola conservativa e' trattarlo come occupato per tutte le branch, cosi'
    // nessun `update-ref` lo lascia indietro mentre i file restano al commit
    // staccato. La chiave vuota marca il worktree senza associarlo a una branch.
    for path in detached {
        map.insert(String::new(), path);
    }
    Ok(map)
}

fn same_path(a: &Path, b: &str) -> bool {
    let canonical = |path: &str| crate::projects::canonical_project_base(path).ok();
    match (canonical(&a.to_string_lossy()), canonical(b)) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// Vero se il repository ha un commit (HEAD risolvibile). Senza commit non si
/// puo' fare un'istantanea ne' un pacchetto: i comandi lo segnalano prima di
/// far fallire git con un errore grezzo (M3).
fn has_head(dir: &Path) -> bool {
    git(dir, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok()
}

/// Percorso di un file di stato del repository (`MERGE_HEAD`, `rebase-merge`,
/// …). `--git-path` risolve la gitdir giusta anche nei worktree collegati.
pub(crate) fn git_path(dir: &Path, name: &str) -> Option<PathBuf> {
    let raw = git(dir, &["rev-parse", "--git-path", name]).ok()?;
    let candidate = PathBuf::from(raw.trim());
    Some(if candidate.is_absolute() { candidate } else { dir.join(candidate) })
}

/// Merge, rebase, cherry-pick o revert in corso (RV-G3). Un'operazione di
/// Studio che sposta HEAD o il working tree deve rifiutarsi subito: la
/// versione precedente di `pull_with_snapshot` controllava solo il rebase, poi
/// `clear_worktree` buttava via gli stadi di conflitto e il ramo di errore
/// eseguiva `merge --abort`, cancellando l'unione dell'utente (R-MI-71).
///
/// Vive qui e non in `turn_commit.rs` perche' la serve a entrambi: la
/// decisione e' una sola, e due copie divergerebbero.
pub(crate) fn operation_in_progress(dir: &Path) -> bool {
    [
        "MERGE_HEAD",
        "rebase-merge",
        "rebase-apply",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
    ]
    .iter()
    .any(|name| git_path(dir, name).is_some_and(|path| path.exists()))
}

/// Il nome dell'operazione in corso, per un messaggio che dice all'utente cosa
/// concludere prima di sincronizzare.
pub(crate) fn operation_name(dir: &Path) -> Option<&'static str> {
    let present = |name: &str| git_path(dir, name).is_some_and(|path| path.exists());
    if present("MERGE_HEAD") {
        Some("merge")
    } else if present("rebase-merge") || present("rebase-apply") {
        Some("rebase")
    } else if present("CHERRY_PICK_HEAD") {
        Some("cherry-pick")
    } else if present("REVERT_HEAD") {
        Some("revert")
    } else {
        None
    }
}

/// Precondizione di mutazione condivisa da pull, avanzamenti, unioni
/// automatiche e recupero (S11-G3): se nel worktree effettivo c'e' gia' un
/// merge, rebase, cherry-pick o revert, l'operazione non parte e non annulla
/// niente — quello e' lavoro dell'utente.
///
/// Chi chiama deve passare il worktree che l'operazione andrebbe davvero a
/// toccare: per una branch in uso e' la cartella della corsia, non la copia
/// principale. Il controllo e' sugli stessi marcatori di `operation_name`,
/// cosi' le due strade non possono divergere.
pub(crate) fn mutation_refusal(worktree: &Path) -> Option<String> {
    let name = operation_name(worktree)?;
    let what = match name {
        "merge" => crate::tr!("un merge", "a merge"),
        "rebase" => crate::tr!("un rebase", "a rebase"),
        "cherry-pick" => crate::tr!("un cherry-pick", "a cherry-pick"),
        _ => crate::tr!("un revert", "a revert"),
    };
    // La cartella fa parte del messaggio: per una branch in uso e' la corsia,
    // e senza il suo nome l'utente non sa dove concludere l'operazione (G3).
    let folder = worktree.to_string_lossy();
    Some(
        crate::tr!(
            format!(
                "Operazione non eseguita: c'è già {what} in corso nella cartella {folder}. Completalo o annullalo prima di sincronizzare."
            ),
            format!(
                "Operation not run: {what} is already in progress in the folder {folder}. Complete or abort it before syncing."
            )
        )
        .to_string(),
    )
}

/// La cartella non puo' essere toccata da un avanzamento o da un'istantanea
/// mentre un'automazione o un turno dell'agente ci lavora (A1, A2). Il turno
/// si legge dalla sessione RPC adesso, dentro la serie serializzata dal
/// `SyncGuard`: l'elenco della finestra e' calcolato prima del giro di rete.
/// Non si usa il lock interattivo delle automazioni, che resta preso per
/// tutta la vita della sessione e bloccherebbe l'avanzamento per sempre.
///
/// Visibile al crate per GitFriction (R-MI-73/R-MI-74): anche il commit di
/// fine turno deve vedere la cartella occupata da un agente.
pub(crate) fn is_busy_in_backend(path: &Path) -> bool {
    crate::automations::is_project_locked(&path.to_string_lossy(), None)
        || crate::rpc::turn_running_in(path)
}

/// File che `to` aggiunge rispetto a `from`, letti con `-z`: con l'elenco
/// normale git mette fra virgolette i nomi non ASCII e la rimozione mancava
/// proprio quei file.
fn added_files(dir: &Path, from: &str, to: &str) -> Result<Vec<String>, String> {
    let raw = git_raw(dir, &["diff-tree", "-r", "-z", "--name-only", "--diff-filter=A", from, to], &[], None)?;
    Ok(String::from_utf8_lossy(&raw).split('\0').filter(|name| !name.is_empty()).map(str::to_owned).collect())
}

/// Percorsi separati da NUL, come li stampa git con `-z`.
fn split_paths(raw: &[u8]) -> Vec<String> {
    String::from_utf8_lossy(raw).split('\0').filter(|path| !path.is_empty()).map(str::to_owned).collect()
}

/// File toccati dai commit fra `from` e `to`, cancellazioni comprese: sono
/// quelli che un avanzamento sovrascriverebbe (R-MI-47). `--no-renames` evita
/// che una rinomina nasconda il percorso di partenza.
fn changed_files(dir: &Path, from: &str, to: &str) -> Result<Vec<String>, String> {
    let raw = git_raw(dir, &["diff", "--name-only", "-z", "--no-renames", from, to], &[], None)?;
    Ok(split_paths(&raw))
}

/// File sporchi adesso: modificati, cancellati, in stage e non tracciati
/// (R-MI-47). I nomi sono relativi alla radice del worktree.
fn dirty_files(dir: &Path) -> Result<Vec<String>, String> {
    // `-z` divide con NUL e non mette virgolette: lo stato occupa i primi due
    // caratteri, che qui contano (uno spazio significa «modificato, non in
    // stage») e che `git()` taglierebbe.
    let raw = git_raw(dir, &["status", "--porcelain=v1", "-z", "--untracked-files=all"], &[], None)?;
    let text = String::from_utf8_lossy(&raw);
    let mut entries = text.split('\0').filter(|entry| !entry.is_empty());
    let mut files = Vec::new();
    while let Some(entry) = entries.next() {
        if entry.len() < 4 { continue; }
        let (status, name) = entry.split_at(3);
        // Rinomina e copia portano il percorso di origine nell'elemento dopo.
        if status.contains('R') || status.contains('C') { entries.next(); }
        files.push(name.to_owned());
    }
    Ok(files)
}

fn conflict_reason(files: &[String]) -> String {
    let mut unique: Vec<&str> = files.iter().map(String::as_str).collect();
    unique.sort_unstable();
    unique.dedup();
    format!("conflict:{}", unique.join(","))
}

fn counts(dir: &Path, local: &str, peer: &str) -> Result<(u32, u32), String> {
    let raw = git(dir, &["rev-list", "--left-right", "--count", &format!("{local}...{peer}")])?;
    let mut parts = raw.split_whitespace().map(|value| value.parse::<u32>().unwrap_or(0));
    Ok((parts.next().unwrap_or(0), parts.next().unwrap_or(0)))
}

/// Porta i riferimenti di tracciamento sulle cime dell'altra macchina e
/// decide per ogni branch. `busy` sono le cartelle in cui un agente lavora,
/// l'editor ha file non salvati o un'automazione e' attiva.
fn reconcile(dir: &Path, machine: &str, local_id: Option<&str>, peer: &[BranchHead], busy: &[String]) -> Result<Vec<BranchSync>, String> {
    let prefix = tracking_prefix(machine);
    let local: HashMap<String, String> = heads(dir)?.into_iter().map(|head| (head.name, head.commit)).collect();
    // Nomi che collidono per maiuscole (R-MI-35): niente riferimenti di
    // tracciamento per loro, che sui filesystem di macOS e Windows
    // finirebbero nello stesso file.
    let local_names: Vec<String> = local.keys().cloned().collect();
    let conflicts = case_conflicts(peer, &local_names);
    let peer_names: HashSet<&str> = peer.iter()
        .filter(|head| !conflicts.contains_key(&head.name))
        .map(|head| head.name.as_str())
        .collect();
    // Le branch sparite dall'altra macchina non restano a far numero; quelle
    // invariate non si riscrivono a ogni giro.
    let raw = git(dir, &["for-each-ref", "--format=%(objectname) %(refname)", prefix.trim_end_matches('/')])?;
    let mut tracked = HashMap::new();
    for line in raw.lines() {
        let Some((commit, name)) = line.split_once(' ') else { continue };
        let Some(branch) = name.strip_prefix(&prefix) else { continue };
        if peer_names.contains(branch) {
            tracked.insert(branch.to_owned(), commit.to_owned());
        } else {
            git(dir, &["update-ref", "-d", name])?;
        }
    }
    let worktrees = checked_out(dir)?;
    // Un worktree con HEAD staccato occupa la cartella per ogni branch (M2).
    let has_detached = worktrees.keys().any(|branch| branch.is_empty());
    let mut result = Vec::new();
    for head in peer {
        if let Some(other) = conflicts.get(&head.name) {
            result.push(BranchSync {
                name: head.name.clone(), local: local.get(&head.name).cloned(), peer: head.commit.clone(),
                ahead: 0, behind: 0, state: BranchState::CaseConflict, reason: Some(other.clone()),
            });
            continue;
        }
        if tracked.get(&head.name) != Some(&head.commit) {
            git(dir, &["update-ref", &format!("{prefix}{}", head.name), &head.commit])?;
        }
        let Some(mine) = local.get(&head.name) else {
            result.push(BranchSync { name: head.name.clone(), local: None, peer: head.commit.clone(), ahead: 0, behind: 0, state: BranchState::OnlyPeer, reason: None });
            continue;
        };
        let mut entry = BranchSync { name: head.name.clone(), local: Some(mine.clone()), peer: head.commit.clone(), ahead: 0, behind: 0, state: BranchState::Equal, reason: None };
        if *mine != head.commit {
            let (ahead, behind) = counts(dir, mine, &head.commit)?;
            entry.ahead = ahead;
            entry.behind = behind;
            entry.state = if behind == 0 {
                BranchState::Ahead
            } else if ahead > 0 {
                // Divergenza (R-MI-22): si prova l'unione senza toccare nulla.
                // Se git non trova conflitti la branch avanza sul commit di
                // unione deterministico (R-MI-61); se li trova resta
                // `diverged` e il motivo nomina i file. Un'unione che non puo'
                // avvenire ora (cartella occupata, HEAD staccato) e' `pending`:
                // non e' un conflitto.
                match merge_branches(dir, &head.name, local_id, machine, mine, &head.commit,
                    worktrees.get(&head.name), has_detached, busy) {
                    Ok(Some(journal_only)) => {
                        if journal_only { entry.reason = Some("journal".into()); }
                        BranchState::Merged
                    }
                    // Storie senza antenato comune (clone shallow, storia
                    // riscritta): non c'e' niente da unire e non si sposta
                    // nessun riferimento, altrimenti i commit locali
                    // resterebbero raggiungibili solo dal reflog (S2-01).
                    Ok(None) => {
                        entry.reason = Some("unrelated".into());
                        BranchState::Diverged
                    }
                    Err(reason) if reason.starts_with("conflict:") => {
                        entry.reason = Some(reason);
                        BranchState::Diverged
                    }
                    Err(reason) => { entry.reason = Some(reason); BranchState::Pending }
                }
            } else {
                match advance(dir, &head.name, mine, &head.commit, worktrees.get(&head.name), has_detached, busy) {
                    Ok(()) => BranchState::Advanced,
                    Err(reason) => { entry.reason = Some(reason); BranchState::Pending }
                }
            };
        }
        result.push(entry);
    }
    Ok(result)
}

/// Solo fast-forward (R-MI-27): mai merge, rebase o reset su file altrui.
///
/// `has_detached` e' vero se esiste un worktree con HEAD staccato: occupato
/// per ogni branch, cosi' nessun avanzamento lascia i suoi file al commit
/// staccato mentre la branch avanza (M2).
///
/// I file sporchi che i commit in arrivo non toccano non fermano piu'
/// l'avanzamento (R-MI-47): restano dove sono, come con `git pull --autostash`.
/// Se invece li toccano, si salva un'istantanea con il meccanismo WIP,
/// si avanza e la si riapplica; se la riapplicazione confligge si torna
/// esattamente allo stato di prima e si dice quale file blocca.
fn advance(dir: &Path, branch: &str, from: &str, to: &str, worktree: Option<&PathBuf>, has_detached: bool, busy: &[String]) -> Result<(), String> {
    // RV-G3/S11-G3: la precondizione si controlla nel worktree che si andrebbe
    // davvero a toccare. Per una branch in uso e' la cartella della corsia, non
    // la copia principale: un merge aperto nella corsia non deve farsi
    // cancellare da un avanzamento che guardava altrove.
    if let Some(worktree) = worktree {
        if let Some(refusal) = mutation_refusal(worktree) {
            // Messaggio, non token (RV-G3, RV-G11): il frontend mostra
            // `reason` cosi' com'e'.
            return Err(refusal);
        }
    }
    // Il controllo occupato/pulito e il movimento devono essere atomici
    // rispetto al backend: si ricontrolla lo stato proprio qui, dentro la
    // stessa serie di processi git serializzata dal SyncGuard, e non si da'
    // fiducia al solo elenco `busy` arrivato dal frontend (A1).
    let Some(worktree) = worktree else {
        // Branch non in uso: il riferimento si sposta, ma solo se nessun
        // worktree e' staccato (M2). Un worktree staccato puo' essere su un
        // commit di questa branch: avanzarla lascerebbe i suoi file al commit
        // staccato. La regola conservativa e' trattare qualunque worktree
        // staccato come occupato per l'avanzamento delle branch non in uso.
        if has_detached {
            return Err("detached".into());
        }
        // Spostare il riferimento di una branch non in uso non tocca nessuna
        // cartella: un agente al lavoro altrove non e' un motivo per aspettare.
        // Ma `update-ref` verifica solo il vecchio valore, non che `to`
        // discenda da lui: senza questo controllo una branch divergente
        // perderebbe i commit locali, raggiungibili solo dal reflog (S2-01).
        if !is_ancestor(dir, from, to)? {
            return Err("not-fast-forward".into());
        }
        return git(dir, &["update-ref", &format!("refs/heads/{branch}"), to, from]).map(|_| ());
    };
    // Ricontrolla occupazione e pulizia subito prima del merge: un agente puo'
    // aver cominciato a lavorare dopo il calcolo dell'elenco della finestra.
    ensure_free(worktree, busy)?;
    move_branch(worktree, branch, from, to)
}

/// Un avanzamento non parte se un agente sta lavorando nella cartella o se il
/// frontend l'ha dichiarata occupata (A1, R-MI-27).
fn ensure_free(worktree: &Path, busy: &[String]) -> Result<(), String> {
    if busy.iter().any(|candidate| same_path(worktree, candidate)) || is_busy_in_backend(worktree) {
        return Err("busy".into());
    }
    Ok(())
}

/// `core.hooksPath` di un processo git che non deve eseguire gli hook del
/// progetto: una cartella dentro `.git` che non esiste (in un worktree
/// collegato `.git` e' un file, quindi anche li' il percorso non esiste).
///
/// Vive qui perche' la usano sia gli avanzamenti automatici delle copie sia i
/// commit di fine turno (`turn_commit`): una sola definizione, cosi' le due
/// regole non possono divergere.
pub(crate) fn no_hooks_path(dir: &Path) -> String {
    format!("core.hooksPath={}", dir.join(".git/omp-no-hooks").display())
}

/// Fast-forward automatico senza gli hook del progetto.
///
/// `git merge` esegue `post-merge`: un hook lento o appeso (o che apre una
/// finestra di sistema) terrebbe presa la `SyncGuard` del repository, e con
/// lei ogni salvataggio dell'editor in attesa. `core.hooksPath` punta a una
/// cartella inesistente solo per questo processo: i merge chiesti dall'utente
/// conservano i loro hook.
fn merge_fast_forward(dir: &Path, to: &str) -> Result<(), String> {
    let hooks = no_hooks_path(dir);
    git(dir, &["-c", &hooks, "merge", "--ff-only", "--quiet", to]).map(|_| ())
}

/// Sposta la branch di questa cartella da `from` a `to` conservando le
/// modifiche non committate (R-MI-47).
fn move_branch(worktree: &Path, branch: &str, from: &str, to: &str) -> Result<(), String> {
    let incoming = changed_files(worktree, from, to)?;
    let dirty = dirty_files(worktree)?;
    // Solo i file sporchi che i commit in arrivo toccano vanno messi da
    // parte: gli altri restano esattamente come sono (R-MI-47).
    let overlapping = dirty.iter().any(|path| incoming.contains(path));
    if !overlapping {
        // Il fast-forward lascia intatte le modifiche che non tocca; se git
        // rifiuta lo stesso (file non tracciato da sovrascrivere) l'errore
        // arriva al chiamante e la copia resta «da aggiornare».
        return merge_fast_forward(worktree, to);
    }
    advance_with_snapshot(worktree, branch, from, to)
}

/// Ultimo esito negativo di `advance_with_snapshot`, per (cartella, branch,
/// from, to): un file sporco che confligge fa fallire ogni giro di
/// `copy_sync` allo stesso modo, e ripetere `add -A` su tutta la cartella ogni
/// volta scrive blob e commit orfani senza cambiare l'esito (S2-05). Il valore
/// e' l'impronta dello stato della cartella e il motivo gia' visto: finche'
/// nulla cambia, si restituisce subito quel motivo.
static SNAPSHOT_FAILURES: LazyLock<Mutex<HashMap<String, (String, String)>>> = LazyLock::new(Default::default);

/// Impronta dei file sporchi: uno `status --porcelain` intero costa molto meno
/// di un `add -A` con indice temporaneo, e cambia appena qualcosa si muove.
///
/// Lo stato da solo non bastava (RV-G10): modificare di nuovo un file gia'
/// sporco non cambia la sua riga di `status`, quindi l'esito negativo restava
/// in cache anche dopo che l'utente aveva sistemato la riga in conflitto. Si
/// aggiungono dimensione e data di modifica dei file sporchi: costano una
/// `stat` per file e bastano a distinguere una modifica di contenuto.
fn dirty_fingerprint(worktree: &Path) -> Result<String, String> {
    let raw = git_raw(worktree, &["status", "--porcelain=v1", "-z", "--untracked-files=all"], &[], None)?;
    let mut hasher = Sha256::new();
    hasher.update(&raw);
    // Ogni voce di `--porcelain=v1 -z` e' `<XY> <percorso>`: i primi tre
    // caratteri sono lo stato e lo spazio, il resto e' il percorso.
    for entry in split_paths(&raw) {
        let path = entry.get(3..).unwrap_or(entry.as_str());
        let full = worktree.join(path);
        hasher.update(b"\0");
        hasher.update(path.as_bytes());
        match std::fs::metadata(&full) {
            Ok(meta) => {
                hasher.update(meta.len().to_le_bytes());
                // Il mtime puo' mancare su file appena creati e gia' spariti:
                // la sua assenza e' comunque un'informazione distinta.
                match meta.modified().ok().and_then(|time| {
                    time.duration_since(std::time::UNIX_EPOCH).ok()
                }) {
                    Some(delta) => {
                        hasher.update(delta.as_secs().to_le_bytes());
                        hasher.update(delta.subsec_nanos().to_le_bytes());
                    }
                    None => hasher.update(b"no-mtime"),
                }
            }
            Err(_) => hasher.update(b"absent"),
        }
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// Avanzamento con modifiche locali che i commit in arrivo toccano
/// (R-MI-47): istantanea della cartella, ff, riapplicazione a tre vie dei soli
/// file. Niente stash dell'utente. Se qualcosa va storto si torna allo stato
/// di prima, HEAD compreso.
///
/// Se la fusione anticipata confligge non si tocca niente: HEAD e file
/// restano esattamente com'erano. Quando invece si arriva in fondo, le
/// modifiche locali tornano nel working tree e, se l'utente ne aveva in
/// stage, restano in stage: le due versioni non si accorpano (S11-G1).
fn advance_with_snapshot(worktree: &Path, branch: &str, from: &str, to: &str) -> Result<(), String> {
    // R-MI-59: questa e' una fusione a tre vie vera, quindi il diario deve
    // avere l'unione per righe prima di provarla.
    journal_union_quiet(worktree);
    if git(worktree, &["rev-parse", "HEAD"])? != from {
        return Err("La copia non è sul commit da cui partire".into());
    }
    // Un esito gia' visto con gli stessi file sporchi non si ripete: si
    // restituisce lo stesso motivo, senza rifare l'istantanea (S2-05).
    let key = format!("{}|{branch}|{from}|{to}", worktree.to_string_lossy());
    let fingerprint = dirty_fingerprint(worktree)?;
    if let Some((seen, reason)) = SNAPSHOT_FAILURES.lock().ok().and_then(|cache| cache.get(&key).cloned()) {
        if seen == fingerprint { return Err(reason); }
    }
    let outcome = snapshot_advance(worktree, to);
    match &outcome {
        Ok(()) => { if let Ok(mut cache) = SNAPSHOT_FAILURES.lock() { cache.remove(&key); } }
        Err(reason) => {
            // Si ricorda solo un esito che dipende dai file, non un guasto
            // transitorio che il giro dopo potrebbe non avere piu'.
            if reason.starts_with("conflict:") {
                if let Ok(mut cache) = SNAPSHOT_FAILURES.lock() {
                    cache.insert(key, (fingerprint, reason.clone()));
                }
            }
        }
    }
    outcome
}

/// Il corpo di `advance_with_snapshot`, separato perche' il chiamante decide
/// se ricordare l'esito negativo (S2-05).
///
/// S11-G1/G2: prima della prima scrittura il backup si registra in un
/// riferimento persistente (`restore::begin`), che porta base, indice e
/// working tree separati e il worktree a cui appartengono. Il riferimento si
/// consuma solo quando lo stato e' stato verificato; se la riapplicazione o il
/// ritorno indietro falliscono resta li', e l'errore dice dove si trova il
/// lavoro.
fn snapshot_advance(worktree: &Path, to: &str) -> Result<(), String> {
    let Some(snapshot) = local_snapshot_for(worktree, "advance")? else {
        // Tra il controllo dei file sporchi e qui l'utente ha rimesso a posto
        // tutto: non c'e' niente da mettere da parte.
        return merge_fast_forward(worktree, to);
    };
    let pending = super::restore::begin(worktree, &snapshot)?;
    // Le due versioni si uniscono separatamente (stage e disco) e prima di
    // qualunque scrittura: se una confligge non si tocca niente.
    let merged = (|| -> Result<(String, String), String> {
        let index_commit = commit_tree(
            worktree,
            &snapshot.index_tree,
            &snapshot.base,
            "OMP Studio: indice delle modifiche locali",
        )?;
        let disk = merge_tree_from(worktree, Some(&snapshot.base), to, &snapshot.commit)?;
        let staged = merge_tree_from(worktree, Some(&snapshot.base), to, &index_commit)?;
        Ok((disk, staged))
    })();
    let (merged_disk, merged_index) = match merged {
        Ok(merged) => merged,
        Err(error) => {
            // Nessuna scrittura: il riferimento si consuma solo se lo stato e'
            // ancora esattamente quello registrato (S11-G2).
            let untouched = state_matches(worktree, &snapshot.index_tree, &snapshot.worktree_tree);
            let hint = super::restore::settle(worktree, &pending, untouched);
            return Err(reason_with_hint(error, hint));
        }
    };
    let outcome = (|| -> Result<(), String> {
        // Cartella pulita rispetto a `from`: l'istantanea e' gia' nei commit
        // temporanei, quindi si possono togliere anche i file nuovi.
        clear_worktree(worktree, &snapshot)?;
        merge_fast_forward(worktree, to)?;
        // `read-tree -m -u` scrive nel working tree il risultato della fusione
        // del disco; il `read-tree` finale mette in stage la sua versione,
        // senza accorpare le due (S11-G1).
        git(worktree, &["read-tree", "-m", "-u", to, &merged_disk])?;
        git(worktree, &["read-tree", &merged_index])?;
        Ok(())
    })();
    let failure = match outcome {
        Ok(()) if state_matches(worktree, &merged_index, &merged_disk) => {
            // Successo verificato: il backup non serve piu'.
            let _ = super::restore::settle(worktree, &pending, true);
            return Ok(());
        }
        Ok(()) => crate::tr!(
            "L'avanzamento non ha riapplicato le modifiche locali come previsto: la copia è stata riportata com'era",
            "The advance did not reapply the local changes as expected: the copy was rolled back"
        )
        .to_string(),
        Err(error) => error,
    };
    // Fallimento: si torna esattamente allo stato di prima. Il riferimento si
    // consuma solo se la verifica riesce (S11-G2).
    let back = restore_local_snapshot(worktree, &snapshot).is_ok();
    let hint = super::restore::settle(worktree, &pending, back);
    Err(reason_with_hint(failure, hint))
}

/// Stato delle modifiche non committate di una cartella (R-MI-71, S11-G1).
/// L'indice e il working tree sono due stati distinti: un file puo' avere la
/// versione A in stage e la versione B su disco, e chi ripristina deve
/// restituire entrambe senza accorparle.
///
/// `commit` e' un commit il cui albero e' il working tree (file nuovi
/// compresi) e il cui primo genitore e' `base`; quando l'indice differisce
/// dalla base ha un secondo genitore con l'albero in stage, cosi' un `git gc`
/// non lo elimina. Porta nel messaggio i metadati del backup
/// (`restore::snapshot_message`), cosi' il riferimento che lo tiene vivo
/// racconta anche a chi appartiene.
pub(crate) struct LocalSnapshot {
    pub commit: String,
    pub base: String,
    /// Albero dell'indice: le modifiche in stage.
    pub index_tree: String,
    /// Albero del working tree: quello che c'e' su disco.
    pub worktree_tree: String,
}

/// Cartella del diario (R-MI-48): l'unione automatica vale solo per i file
/// che stanno qui, senza eccezioni.
const JOURNAL_DIR: &str = "docs/diario/";

/// Come `local_snapshot_for`, con l'operazione generica: la usano i test e le
/// prove del crate, che non hanno un'operazione da raccontare.
#[cfg(test)]
pub(crate) fn local_snapshot(dir: &Path) -> Result<Option<LocalSnapshot>, String> {
    local_snapshot_for(dir, "snapshot")
}

/// Modifiche non committate come commit temporaneo; `None` se la cartella e'
/// pulita rispetto a HEAD, sia nell'indice sia su disco (S11-G1).
///
/// Senza commit (`rev-parse HEAD` fallisce) non c'e' una base a cui ancorare
/// l'istantanea: si risponde `None` e la pull prosegue come prima, perche' un
/// repository cosi' non ha niente in arrivo da unire. Un errore di git invece
/// non si nasconde: non e' «cartella pulita» (S11-S1).
pub(crate) fn local_snapshot_for(
    dir: &Path,
    operation: &str,
) -> Result<Option<LocalSnapshot>, String> {
    let Ok(base) = git(dir, &["rev-parse", "HEAD"]) else { return Ok(None) };
    let base_tree = git(dir, &["rev-parse", "HEAD^{tree}"])?;
    // Due alberi distinti: l'indice (stage) e il working tree (disco).
    let index_tree = index_tree(dir)?;
    let worktree_tree = worktree_tree(dir)?;
    if index_tree == base_tree && worktree_tree == base_tree {
        return Ok(None);
    }
    let message = super::restore::snapshot_message(dir, &base, &index_tree, &worktree_tree, operation)?;
    // L'indice ha un albero a se: senza un secondo genitore il suo oggetto
    // resterebbe raggiungibile solo dal testo del messaggio e un `git gc`
    // lo potarebbe perdendo la versione in stage (come nell'istantanea WIP).
    let commit = if index_tree != base_tree {
        let index_commit = commit_tree(dir, &index_tree, &base, "OMP Studio: indice delle modifiche locali")?;
        commit_tree_with_parent(dir, &worktree_tree, &base, &index_commit, &message)?
    } else {
        commit_tree(dir, &worktree_tree, &base, &message)?
    };
    Ok(Some(LocalSnapshot {
        commit,
        base,
        index_tree,
        worktree_tree,
    }))
}

/// Riporta il repository esattamente allo stato dell'istantanea: branch e HEAD
/// a `base`, indice e working tree come prima, ognuno per conto suo (S11-G1).
/// Usata per annullare un'operazione git che non e' riuscita (R-MI-71).
///
/// Se l'operazione era riuscita HEAD e' gia' sul commit nuovo: va riportato a
/// `base` anche il riferimento, altrimenti la cartella sembrerebbe un
/// `revert` di tutto (i file di `base` su una cima che non lo e' piu').
/// Torna `Ok` solo se lo stato e' stato verificato: chi consuma il backup lo
/// fa su questa risposta (S11-G2).
pub(crate) fn restore_local_snapshot(dir: &Path, snapshot: &LocalSnapshot) -> Result<(), String> {
    let head_now = git(dir, &["rev-parse", "HEAD"]).ok();
    // S11-G2/D-F4: se lo stato e' gia' esattamente quello registrato non c'e'
    // niente da riscrivere. Serve quando un rifiuto esplicito ha fermato
    // l'operazione prima di qualunque scrittura: il backup si puo' consumare
    // senza passare da `read-tree --reset -u`.
    if head_now.as_deref() == Some(snapshot.base.as_str())
        && state_matches(dir, &snapshot.index_tree, &snapshot.worktree_tree)
    {
        return Ok(());
    }
    let moved = head_now.filter(|head| head != &snapshot.base);
    if let Some(moved) = moved {
        // `reset --hard` riporta branch, indice e disco alla base e toglie i
        // file che il commit nuovo aveva aggiunto (sono tracciati in lui).
        git(dir, &["reset", "--hard", "--quiet", &snapshot.base])?;
        // Difesa in piu' per un indice rimasto a meta': i file del commit
        // nuovo che il reset non ha visto vengono tolti qui.
        for name in added_files(dir, &snapshot.base, &moved).unwrap_or_default() {
            let _ = std::fs::remove_file(dir.join(name));
        }
    }
    write_snapshot_state(dir, snapshot)?;
    if !state_matches(dir, &snapshot.index_tree, &snapshot.worktree_tree) {
        return Err(crate::tr!(
            "Il ripristino non ha riportato indice e file allo stato di prima",
            "The restore did not bring index and files back to the previous state"
        )
        .to_string());
    }
    Ok(())
}

/// Scrive indice e working tree come li descrive l'istantanea, con HEAD fermo
/// a `snapshot.base` (S11-G1). L'indice e il disco restano due stati: il
/// contenuto in stage non si accorpa a quello su disco.
///
/// Il file nuovo dell'istantanea che fosse rimasto non tracciato si toglie
/// solo se il suo contenuto e' esattamente quello registrato: un file diverso
/// non e' dell'istantanea e git lo protegge rifiutandosi di sovrascriverlo.
pub(crate) fn write_snapshot_state(dir: &Path, snapshot: &LocalSnapshot) -> Result<(), String> {
    // D-F4: anche il ritorno indietro svuota la cartella. Un percorso che
    // l'utente ha tolto dall'indice e ha lasciato sul disco non si tocca.
    refuse_index_removals(dir, &snapshot.base)?;
    git(dir, &["read-tree", "--reset", "-u", &snapshot.base])?;
    remove_snapshot_additions(dir, &snapshot.base, &snapshot.commit)?;
    git(dir, &["read-tree", "-m", "-u", &snapshot.base, &snapshot.commit])?;
    // Solo l'indice: il working tree resta quello appena scritto.
    git(dir, &["read-tree", &snapshot.index_tree])?;
    Ok(())
}

/// Riapplica l'istantanea sopra il nuovo HEAD con due fusioni a tre vie, una
/// per l'indice e una per il disco (S11-G1). Restituisce i file che bloccano,
/// se ci sono: il chiamante allora riporta tutto com'era.
///
/// La base e' `snapshot.base`, dichiarata e non dedotta: dopo un rebase il
/// genitore comune che git troverebbe da solo sarebbe il padre di `base`, e
/// ogni file toccato in entrambi i lati sembrerebbe in conflitto.
pub(crate) fn reapply_local_snapshot(dir: &Path, snapshot: &LocalSnapshot) -> Result<(), Vec<String>> {
    let head = match git(dir, &["rev-parse", "HEAD"]) { Ok(head) => head, Err(_) => return Err(Vec::new()) };
    // Le due versioni si uniscono separatamente: quella in stage e quella su
    // disco. Se una delle due non si riapplica si esce senza aver scritto.
    let disk = match merge_tree_from(dir, Some(&snapshot.base), &head, &snapshot.commit) {
        Ok(merged) => merged,
        Err(reason) if reason.starts_with("conflict:") => return Err(conflict_files(&reason)),
        Err(_) => return Err(Vec::new()),
    };
    let Some(index_commit) = commit_tree(dir, &snapshot.index_tree, &snapshot.base, "OMP Studio: indice delle modifiche locali").ok() else {
        return Err(Vec::new());
    };
    let staged = match merge_tree_from(dir, Some(&snapshot.base), &head, &index_commit) {
        Ok(merged) => merged,
        Err(reason) if reason.starts_with("conflict:") => return Err(conflict_files(&reason)),
        Err(_) => return Err(Vec::new()),
    };
    // Materializza il disco e poi imposta l'indice: le modifiche su disco
    // restano non in stage e quelle in stage restano in stage, come prima
    // dell'operazione.
    if git(dir, &["read-tree", "-m", "-u", &head, &disk]).is_err() {
        return Err(Vec::new());
    }
    if git(dir, &["read-tree", &staged]).is_err() {
        return Err(Vec::new());
    }
    if !state_matches(dir, &staged, &disk) {
        return Err(Vec::new());
    }
    Ok(())
}

/// Svuota la cartella rispetto alla sua HEAD senza toccare l'istantanea: le
/// modifiche sono gia' nel commit temporaneo, quindi si possono togliere anche
/// i file nuovi (R-MI-71).
pub(crate) fn clear_worktree(dir: &Path, snapshot: &LocalSnapshot) -> Result<(), String> {
    // D-F4: un file tracciato nella base che l'utente ha tolto dall'indice ma
    // ha lasciato sul disco (`git rm --cached`) verrebbe sovrascritto o perso
    // dal `read-tree --reset -u`. Si rifiuta prima di toccare qualsiasi cosa.
    refuse_index_removals(dir, &snapshot.base)?;
    git(dir, &["read-tree", "--reset", "-u", &snapshot.base])?;
    remove_snapshot_additions(dir, &snapshot.base, &snapshot.commit)?;
    Ok(())
}

/// Date le due versioni registrate, dice se indice e working tree sono
/// esattamente quelle (S11-G1, S11-G2). E' la verifica che precede il
/// consumo di un backup.
pub(crate) fn state_matches(dir: &Path, index: &str, worktree: &str) -> bool {
    index_tree(dir).map(|tree| tree == index).unwrap_or(false)
        && worktree_tree(dir).map(|tree| tree == worktree).unwrap_or(false)
}

/// Albero di un commit.
pub(crate) fn tree_of(dir: &Path, commit: &str) -> Result<String, String> {
    git(dir, &["rev-parse", &format!("{commit}^{{tree}}")])
}

/// Percorsi tracciati in `base` che l'indice non elenca piu' ma che sono
/// ancora presenti sul disco: il caso di `git rm --cached` senza cancellare il
/// file (D-F4). `git rm` normale non compare: li' il file non c'e' piu'.
fn paths_removed_from_index(dir: &Path, base: &str) -> Result<Vec<String>, String> {
    // `--cached` confronta la base con l'indice; `--diff-filter=D` tiene solo
    // i percorsi tolti. `symlink_metadata` vede anche un link simbolico rotto,
    // che `Path::exists` darebbe per assente.
    let raw = git_raw(
        dir,
        &["diff-index", "--cached", "--name-only", "-z", "--diff-filter=D", base],
        &[],
        None,
    )?;
    Ok(split_paths(&raw)
        .into_iter()
        .filter(|path| std::fs::symlink_metadata(dir.join(path)).is_ok())
        .collect())
}

/// Rifiuto esplicito prima di un `read-tree --reset -u` (D-F4): quel comando
/// riscrive il disco dalla base, e un file che l'utente ha tolto dall'indice
/// ma ha lasciato dov'e' verrebbe sovrascritto o cancellato. Meglio fermarsi
/// e dirlo, invece di perdere il contenuto.
fn refuse_index_removals(dir: &Path, base: &str) -> Result<(), String> {
    let mut removed = paths_removed_from_index(dir, base)?;
    if removed.is_empty() {
        return Ok(());
    }
    removed.sort();
    let count = removed.len();
    let files = removed.iter().take(5).cloned().collect::<Vec<_>>().join(", ");
    Err(crate::tr!(
        format!(
            "Operazione non eseguita: {count} file tracciati non sono più nell'indice ma esistono ancora sul disco ({files}). Rimettili in stage o spostali prima di continuare."
        ),
        format!(
            "Operation not run: {count} tracked files are no longer in the index but still exist on disk ({files}). Stage them again or move them before continuing."
        )
    )
    .to_string())
}

/// Commit con un albero e un primo genitore, identita' di Studio fissa: e'
/// l'involucro che permette di unire a tre vie un albero che non e' un commit
/// (`merge-tree` accetta solo commit).
pub(crate) fn commit_tree(dir: &Path, tree: &str, parent: &str, message: &str) -> Result<String, String> {
    Ok(String::from_utf8_lossy(
        &git_raw(dir, &["commit-tree", tree, "-p", parent, "-m", message], &STUDIO_IDENTITY, None)?
    ).trim().to_string())
}

/// Come `commit_tree`, con un secondo genitore: lo usa l'istantanea WIP per
/// tenere vivo l'albero dell'indice (D-F4). Il primo genitore resta la base,
/// che e' quello che verificano `apply_snapshot` e `copy_wip_receive`.
fn commit_tree_with_parent(dir: &Path, tree: &str, parent: &str, extra: &str, message: &str) -> Result<String, String> {
    Ok(String::from_utf8_lossy(
        &git_raw(
            dir,
            &["commit-tree", tree, "-p", parent, "-p", extra, "-m", message],
            &STUDIO_IDENTITY,
            None,
        )?
    ).trim().to_string())
}

/// File elencati in un motivo `conflict:...`.
///
/// Si legge la sola prima riga: l'avviso del backup puo' essere accodato al
/// motivo e la UI spezza il testo per virgole, quindi senza questo taglio
/// diventerebbe un «file» in conflitto (G3).
fn conflict_files(reason: &str) -> Vec<String> {
    reason
        .trim_start_matches("conflict:")
        .lines()
        .next()
        .unwrap_or("")
        .split(',')
        .filter(|file| !file.is_empty())
        .map(str::to_owned)
        .collect()
}

/// Motivo da restituire all'utente, con l'avviso del backup quando c'e'.
///
/// Un motivo `conflict:` e' un elenco di file che la UI spezza: l'avviso non
/// si accoda li' (G3). Il riferimento resta comunque visibile al recupero
/// successivo, che lo nomina nella lista delle istantanee da ripristinare.
fn reason_with_hint(failure: String, hint: Option<String>) -> String {
    match hint {
        Some(hint) if !failure.starts_with("conflict:") => format!("{failure}\n{hint}"),
        _ => failure,
    }
}

/// File che crescono da soli e si uniscono per righe (R-MI-59, R-MI-72): gli
/// stessi tre gruppi di `UNION_ATTRIBUTES`. Un'unione che li tocca soltanto
/// non va raccontata come un conflitto risolto: la striscia dice «unito».
fn is_growing_file(path: &str) -> bool {
    // Git riporta i percorsi relativi alla radice del repository, senza
    // `./` ne' `/` iniziali: le due forme si normalizzano qui invece di
    // lasciare che un chiamante futuro le passi cosi' come sono.
    let path = path.trim_start_matches("./").trim_start_matches('/');
    // Il diario unisce solo i suoi file di testo, come la regola in
    // `UNION_ATTRIBUTES`: prima bastava stare sotto `docs/diario/`, quindi
    // anche un'immagine o un PDF del diario risultava «file che cresce» e
    // git provava a unirlo per righe, rovinandolo.
    if path.strip_prefix(JOURNAL_DIR).is_some_and(|rest| !rest.is_empty() && rest.ends_with(".md")) { return true; }
    // `CHANGELOG*.md` alla radice: il modello di `info/attributes` non ha
    // cartelle, quindi basta il nome del file.
    if !path.contains('/') && path.starts_with("CHANGELOG") && path.ends_with(".md") { return true; }
    // `docs/progetto/*.md`, senza sottocartelle: `*` in un attributo non
    // attraversa le barre.
    path.strip_prefix("docs/progetto/")
        .is_some_and(|rest| !rest.is_empty() && !rest.contains('/') && rest.ends_with(".md"))
}

/// Righe degli attributi locali che uniscono per righe i file che crescono da
/// sole (R-MI-59, esteso da R-MI-72): diario, changelog e documenti di
/// progetto. Fuori da qui nessun file riceve regole: un `merge=union` su
/// codice o JSON non e' una fusione, e' un file rotto.
const UNION_ATTRIBUTES: [&str; 3] = [
    // Solo i file di testo: con `docs/diario/**` anche un binario del diario
    // riceveva `merge=union`, che su un'immagine o un PDF non unisce niente e
    // lascia un file rotto. `**/` copre le sottocartelle, `*.md` no.
    "docs/diario/**/*.md merge=union",
    "CHANGELOG*.md merge=union",
    "docs/progetto/*.md merge=union",
];

/// Regola scritta dalle Nightly precedenti, sostituita da `docs/diario/**/*.md`.
const LEGACY_DIARY_PATTERN: &str = "docs/diario/**";

/// Dichiara l'unione per righe dei file che crescono da soli negli attributi
/// locali del repository (R-MI-59, R-MI-72).
///
/// Il file e' `<git-common-dir>/info/attributes`, non versionato: vale per il
/// working tree e per tutte le corsie, che condividono la cartella comune
/// (verificato con `--git-common-dir`). La funzione e' idempotente riga per
/// riga e non tocca le regole gia' scritte dall'utente.
///
/// L'errore non ferma chi chiama: l'attributo aiuta le fusioni, non e' una
/// condizione per lavorare (un `.git` in sola lettura non deve bloccare la
/// sincronizzazione).
pub(crate) fn ensure_journal_union(dir: &Path) -> Result<(), String> {
    // PF-G4: cartella comune risolta in processo; la CLI resta il ripiego.
    let common = match crate::git_read::common_dir(dir) {
        Some(common) => common.to_string_lossy().to_string(),
        None => git(dir, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?,
    };
    let info = Path::new(&common).join("info");
    let attributes = info.join("attributes");
    // Si legge in byte, non come testo: una regola che non e' UTF-8 e'
    // comunque una regola dell'utente e va conservata com'e'. Solo l'assenza
    // del file significa «nessuna regola»: qualunque altro errore di lettura
    // (permessi, I/O) non deve diventare una riscrittura che cancella le
    // regole gia' scritte.
    let existing = match std::fs::read(&attributes) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(error) => return Err(explain_disk_full(error.to_string())),
    };
    // Solo le righe che mancano: il giro periodico delle copie passa di qui
    // ogni minuto, quindi il caso normale deve costare una sola lettura.
    let missing: Vec<&str> = UNION_ATTRIBUTES.into_iter().filter(|attribute| {
        let mut parts = attribute.split_whitespace();
        let (pattern, rule) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
        !has_attribute(&existing, pattern, rule)
    }).collect();
    // Le Nightly scrivevano `docs/diario/** merge=union`, che copre anche i
    // binari: senza toglierla la regola nuova non cambierebbe nulla sulle
    // copie gia' configurate. Si toglie solo quella riga esatta.
    let legacy = has_attribute(&existing, LEGACY_DIARY_PATTERN, "merge=union");
    if missing.is_empty() && !legacy { return Ok(()); }
    let mut content = if legacy {
        let kept: Vec<&[u8]> = existing
            .split(|byte| *byte == b'\n')
            .filter(|line| !has_attribute(line, LEGACY_DIARY_PATTERN, "merge=union"))
            .collect();
        kept.join(&b'\n')
    } else {
        existing
    };
    // Si aggiungono in coda senza riformattare: una riga senza a capo finale
    // resterebbe incollata alla nostra.
    if !content.is_empty() && !content.ends_with(b"\n") { content.push(b'\n'); }
    for attribute in missing {
        content.extend_from_slice(attribute.as_bytes());
        content.push(b'\n');
    }
    std::fs::create_dir_all(&info).map_err(|error| explain_disk_full(error.to_string()))?;
    // Scrittura atomica: un errore o un crash a meta' non deve lasciare
    // `info/attributes` troncato, cioe' senza le regole dell'utente.
    crate::fs_atomic::atomic_write(&attributes, &content).map_err(explain_disk_full)
}

/// Vero se `existing` ha gia' una riga con esattamente `pattern` e `rule`.
///
/// Il confronto e' sui byte: le righe non UTF-8 dell'utente non impediscono
/// di riconoscere le nostre (e quindi non si riscrivono), e i separatori
/// ASCII coprono anche il fine riga CRLF.
fn has_attribute(existing: &[u8], pattern: &str, rule: &str) -> bool {
    existing.split(|byte| *byte == b'\n').any(|line| {
        let mut fields = line.split(|byte| byte.is_ascii_whitespace()).filter(|field| !field.is_empty());
        fields.next() == Some(pattern.as_bytes()) && fields.next() == Some(rule.as_bytes())
    })
}

/// `ensure_journal_union` senza esito: chi chiama non deve fermarsi se gli
/// attributi locali non si possono scrivere.
fn journal_union_quiet(dir: &Path) {
    let _ = ensure_journal_union(dir);
}

/// Unione fra due storie divergenti (R-MI-61), senza mai scrivere un conflitto.
///
/// L'ordine dei genitori e' quello degli id delle macchine: `ours` e' la cima
/// della macchina con id lessicograficamente minore. Le due macchine provano
/// l'unione l'una con i genitori invertiti, ma l'albero di `git merge-tree`
/// dipende dall'ordine, quindi ciascuna costruisce il commit con l'ordine
/// canonico: senza id di questa macchina (collegamento mai configurato)
/// l'ordine non e' decidibile e la divergenza resta quella di R-MI-22.
///
/// Restituisce `Ok(Some(true))` quando le modifiche da unire stanno solo nel
/// diario, `Ok(Some(false))` quando toccano altri file, `Ok(None)` quando le
/// storie non hanno un antenato comune (repo riscritto o clone shallow: il
/// chiamante le riporta come divergenza «unrelated», senza mai spostare il
/// riferimento, S2-01), `Err(reason)` quando l'unione non puo' avvenire ora
/// (conflitti, cartella occupata, errore di git): in quel caso non si e'
/// toccato niente.
#[allow(clippy::too_many_arguments)]
fn merge_branches(dir: &Path, branch: &str, local_id: Option<&str>, peer_id: &str, mine: &str, peer: &str,
    worktree: Option<&PathBuf>, has_detached: bool, busy: &[String]) -> Result<Option<bool>, String> {
    // Se l'altra macchina ha gia' unito, la sua cima contiene la mia e il
    // chiamante vede `ahead == 0`: qui si arriva solo su storie davvero
    // divergenti, quindi un genitore comune mancante e' un repo riscritto.
    let base = match merge_base(dir, mine, peer)? {
        MergeBase::Common(base) => base,
        MergeBase::Unrelated => return Ok(None),
        // Un errore di git non e' una divergenza: si riprova al giro dopo.
        MergeBase::Failed(reason) => return Err(reason),
    };
    let touched: Vec<String> = changed_files(dir, &base, mine)?.into_iter()
        .chain(changed_files(dir, &base, peer)?).collect();
    let journal_only = !touched.is_empty() && touched.iter().all(|path| is_growing_file(path));
    let Some(local_id) = local_id else {
        // Senza id l'ordine canonico non e' decidibile, ma un conflitto vero
        // va comunque riportato come tale (R-MI-22): si prova l'unione solo
        // per leggere l'esito e si lascia tutto com'era.
        journal_union_quiet(dir);
        return match merge_tree(dir, mine, peer) {
            Err(reason) if reason.starts_with("conflict:") => Err(reason),
            _ => Err(crate::tr!(
                "Identità della macchina non disponibile: le copie divergenti non si uniscono",
                "Machine identity unavailable: the diverged copies are not merged"
            ).to_string()),
        };
    };
    let (ours, theirs) = if local_id <= peer_id { (mine, peer) } else { (peer, mine) };
    // Stessi vincoli di cartella di R-MI-27/R-MI-47, controllati prima di
    // costruire il commit di unione: una cartella occupata non deve lasciare
    // oggetti orfani.
    match worktree {
        None => if has_detached { return Err("detached".into()); },
        // S11-G3: la precondizione guarda il worktree che l'unione toccherebbe
        // — la corsia, se la branch e' in uso li'. Un merge aperto li' non si
        // annulla per un'unione automatica.
        Some(worktree) => {
            if let Some(refusal) = mutation_refusal(worktree) {
                return Err(refusal);
            }
            ensure_free(worktree, busy)?;
        }
    }
    let union = merge_commit(dir, ours, theirs)?;
    match worktree {
        // La branch non e' in uso: si sposta il riferimento senza toccare
        // nessuna cartella.
        None => { git(dir, &["update-ref", &format!("refs/heads/{branch}"), &union, mine])?; }
        Some(worktree) => {
            // Le modifiche locali seguono le regole dell'avanzamento: i file
            // sporchi che l'unione tocca passano dall'istantanea, gli altri
            // restano esattamente dove sono.
            let dirty = dirty_files(worktree)?;
            if dirty.iter().any(|path| touched.contains(path)) {
                advance_with_snapshot(worktree, branch, mine, &union)?;
            } else {
                merge_fast_forward(worktree, &union)?;
            }
        }
    }
    // `journal` solo quando tutte le modifiche delle due parti stanno nel
    // diario: la striscia lo dice all'utente invece di allarmarlo.
    Ok(Some(journal_only))
}

/// Esito di `git merge-base`, con i tre casi che git distingue davvero.
enum MergeBase {
    /// Un genitore comune: la fusione a tre vie ha una base.
    Common(String),
    /// Nessun genitore comune (`exit 1`): storie riscritte o clone shallow.
    Unrelated,
    /// git non ha potuto rispondere (`exit 128`, oggetto mancante, repository
    /// illeggibile): e' un guasto transitorio, non una divergenza normale.
    Failed(String),
}

/// Genitore comune piu' recente. `merge-base` esce con 1 quando le due storie
/// non si toccano e con 128 quando non ha potuto rispondere: confonderli
/// trattava un errore di git come «nessun antenato» (S2-01).
fn merge_base(dir: &Path, a: &str, b: &str) -> Result<MergeBase, String> {
    let args = ["merge-base", a, b];
    let out = git_output(dir, &args, &[], None)?;
    if out.status.success() {
        let base = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        return if is_hash(&base) { Ok(MergeBase::Common(base)) } else { Ok(MergeBase::Failed(git_failure(&args, &out))) };
    }
    Ok(match out.status.code() {
        Some(1) => MergeBase::Unrelated,
        _ => MergeBase::Failed(git_failure(&args, &out)),
    })
}

/// `git merge-base --is-ancestor from to`: vero se `to` contiene `from`, cioe'
/// se spostare il riferimento e' un fast-forward. Un codice diverso da 0 e 1
/// e' un errore: avanzare senza risposta perderebbe commit (S2-01).
pub(crate) fn is_ancestor(dir: &Path, from: &str, to: &str) -> Result<bool, String> {
    let args = ["merge-base", "--is-ancestor", from, to];
    let out = git_output(dir, &args, &[], None)?;
    match out.status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(git_failure(&args, &out)),
    }
}

/// Messaggio del commit di unione: fisso e senza traduzione, perche' entra
/// nell'hash che due macchine devono costruire identico.
const MERGE_MESSAGE: &str = "OMP Studio: unione delle copie";

/// Commit di unione con due genitori in ordine canonico (R-MI-61).
///
/// L'albero viene da `git merge-tree --write-tree`, che non tocca indice,
/// HEAD o working tree; le regole di attributo locali (diario `merge=union`,
/// R-MI-59) valgono qui come in un merge vero. Autore, date e messaggio sono
/// fissi — le date sono quelle del genitore piu' recente — cosi' due macchine
/// che uniscono insieme costruiscono lo stesso hash (D4).
fn merge_commit(dir: &Path, ours: &str, theirs: &str) -> Result<String, String> {
    // R-MI-59: senza l'attributo due righe di diario aggiunte ai due lati
    // sarebbero un conflitto. Si dichiara qui, cosi' vale per qualunque
    // chiamante (giro delle copie, prova di unione, test).
    journal_union_quiet(dir);
    let tree = merge_tree(dir, ours, theirs)?;
    // La data del genitore piu' recente, non "adesso": con l'ora corrente lo
    // stesso unione produrrebbe hash diversi a ogni tentativo e su ogni
    // macchina. L'istante si confronta sugli epoch, il testo scritto nel
    // commit e' quello del genitore che vince, quindi identico ovunque.
    let epoch = |commit: &str| -> Result<i64, String> {
        git(dir, &["show", "-s", "--format=%ct", commit])?.parse::<i64>().map_err(|error| error.to_string())
    };
    let (date_ours, date_theirs) = (epoch(ours)?, epoch(theirs)?);
    let winner = if date_ours >= date_theirs { ours } else { theirs };
    let date = git(dir, &["show", "-s", "--format=%cI", winner])?;
    let env = [
        STUDIO_IDENTITY[0], STUDIO_IDENTITY[1], STUDIO_IDENTITY[2], STUDIO_IDENTITY[3],
        ("GIT_AUTHOR_DATE", date.as_str()), ("GIT_COMMITTER_DATE", date.as_str()),
    ];
    let commit = String::from_utf8_lossy(
        &git_raw(dir, &["commit-tree", &tree, "-p", ours, "-p", theirs, "-m", MERGE_MESSAGE], &env, None)?
    ).trim().to_string();
    Ok(commit)
}

/// Albero della fusione a tre vie fra `ours` e `theirs` (base implicita: il
/// loro genitore comune), senza toccare indice, HEAD o working tree.
///
/// `merge-tree --write-tree` fa la fusione di contenuto vera, che `read-tree`
/// non fa: con modifiche su righe diverse dello stesso file restituisce
/// l'albero gia' unito. Se restano conflitti il risultato e' l'elenco dei file.
fn merge_tree(dir: &Path, ours: &str, theirs: &str) -> Result<String, String> {
    merge_tree_from(dir, None, ours, theirs)
}

/// Come `merge_tree`, ma con una base dichiarata (R-MI-71). Serve quando le
/// due parti non sono rami veri dello stesso albero di lavoro: dopo un rebase
/// `ours` e `theirs` condividono anche il nonno, e il genitore comune che git
/// troverebbe da solo non e' quello da cui l'istantanea e' partita (sarebbe il
/// padre di `base`, e il rebase sembrerebbe un conflitto su tutto).
fn merge_tree_from(dir: &Path, base: Option<&str>, ours: &str, theirs: &str) -> Result<String, String> {
    // `merge-tree` esce con 1 quando la fusione ha conflitti: l'uscita resta
    // utile (albero parziale e nomi dei file), quindi non si passa da `git_raw`
    // che la tratterebbe come errore.
    // `--name-only` fa stampare i soli nomi dei file in conflitto (con l'uscita
    // predefinita sarebbero righe d'indice con modo e blob).
    let (ok, raw) = {
        let mut args = vec!["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z"];
        if let Some(base) = base { args.extend(["--merge-base", base]); }
        args.extend([ours, theirs]);
        let out = git_allow_failure(dir, &args)?;
        // `--merge-base` manca su git molto vecchi (esce con 129, uso errato):
        // si riprova senza, e la base la deduce git. Sul caso normale — stesse
        // storie, nessun rebase — l'esito e' identico.
        if base.is_some() && !out.0 && out.1.is_empty() {
            git_allow_failure(dir, &["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", ours, theirs])?
        } else { out }
    };
    let text = String::from_utf8_lossy(&raw);
    let mut parts = text.split('\0');
    if !ok {
        // Primo campo: l'albero parziale; poi i nomi dei file in conflitto.
        let _ = parts.next();
        let conflicts: Vec<String> = parts.filter(|part| !part.is_empty()).map(str::to_owned).collect();
        return Err(if conflicts.is_empty() { "Fusione non riuscita".into() } else { conflict_reason(&conflicts) });
    }
    parts.next().map(|tree| tree.trim().to_owned()).filter(|tree| !tree.is_empty())
        .ok_or_else(|| "Fusione non riuscita".to_owned())
}

// ── istantanea delle modifiche non committate (R-MI-28) ────────────────────

/// Albero di cartella e indice cosi' come sono, file nuovi compresi, senza
/// toccare l'indice vero: si lavora su un indice temporaneo.
///
/// L'indice temporaneo parte da una copia dell'indice reale (RV-G1), non da
/// `read-tree HEAD`: cosi' le voci che l'utente o un agente hanno gia' in
/// stage restano nel confronto, e soprattutto i file non toccati portano con
/// se' i propri timestamp e non vengono riletti da `add -A`. Con `read-tree`
/// il nostro indice non aveva stat, quindi `add -A` rileggeva ogni file: su
/// Windows con `autocrlf=true` bastava quello perche' i blob CRLF differissero
/// da HEAD anche a cartella perfettamente pulita.
fn worktree_tree(dir: &Path) -> Result<String, String> {
    let index = TempPath::new(".index");
    let index_path = index.0.to_string_lossy().to_string();
    let real_index = index_path_of(dir)?;
    // `--git-path index` risolve la posizione giusta anche nei worktree delle
    // corsie, dove l'indice non sta nell'omonimo di `.git`.
    match copy_index(&real_index, &index.0) {
        Ok(_) => {}
        // Repository senza indice ancora scritto (clonato e mai toccato):
        // `read-tree HEAD` e' l'unico modo di partire da una base.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            git_raw(dir, &["read-tree", "HEAD"], &[("GIT_INDEX_FILE", index_path.as_str())], None)?;
        }
        Err(error) => return Err(explain_disk_full(format!("copia dell'indice: {error}"))),
    }
    let env = [("GIT_INDEX_FILE", index_path.as_str())];
    git_raw(dir, &["add", "-A"], &env, None)?;
    git_raw(dir, &["write-tree"], &env, None).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

/// Copia dell'indice con la sua data di modifica (RV11-06). Git riconosce le
/// voci «racily clean» confrontandone la data con quella del file d'indice:
/// con una copia piu' recente, un file riscritto con la stessa dimensione
/// nello stesso istante dell'indice sembrava pulito e `add -A` non lo
/// rileggeva, cosi' una verifica riuscita risultava fallita.
fn copy_index(real: &Path, copy: &Path) -> std::io::Result<()> {
    std::fs::copy(real, copy)?;
    let modified = std::fs::metadata(real)?.modified()?;
    std::fs::File::options().write(true).open(copy)?.set_modified(modified)
}

/// Albero dell'indice vero, letto su una copia (S11-G1): sono le modifiche in
/// stage, che il working tree da solo non racconta.
///
/// La copia serve per non toccare l'indice dell'utente e per avere lo stesso
/// ripiego di `worktree_tree` quando l'indice non e' ancora stato scritto
/// (repository appena clonato): in quel caso la base e' `HEAD`. Un indice con
/// voci non risolte (conflitto aperto) fa fallire `write-tree` con un errore
/// vero: non e' «cartella pulita» (S11-S1).
fn index_tree(dir: &Path) -> Result<String, String> {
    let index = TempPath::new(".index");
    let index_path = index.0.to_string_lossy().to_string();
    let real_index = index_path_of(dir)?;
    match copy_index(&real_index, &index.0) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            git_raw(dir, &["read-tree", "HEAD"], &[("GIT_INDEX_FILE", index_path.as_str())], None)?;
        }
        Err(error) => return Err(explain_disk_full(format!("copia dell'indice: {error}"))),
    }
    let env = [("GIT_INDEX_FILE", index_path.as_str())];
    git_raw(dir, &["write-tree"], &env, None).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

/// Voce di un albero git, come la stampa `ls-tree -r -z`.
struct TreeEntry {
    mode: String,
    oid: String,
}

/// Tutte le voci dell'albero in una sola lettura (F5): il confronto per file
/// non lancia piu' un processo per capire modo e blob.
fn tree_entries(dir: &Path, commit: &str) -> Result<HashMap<String, TreeEntry>, String> {
    let raw = git_bulk(dir, &["ls-tree", "-r", "-z", "--full-tree", commit], None)?;
    let mut entries = HashMap::new();
    for record in raw.split(|byte| *byte == 0).filter(|record| !record.is_empty()) {
        let Some(tab) = record.iter().position(|byte| *byte == b'\t') else { continue };
        let (meta, path) = (&record[..tab], &record[tab + 1..]);
        let meta = String::from_utf8_lossy(meta);
        let mut parts = meta.split(' ');
        let (Some(mode), Some(_kind), Some(oid)) = (parts.next(), parts.next(), parts.next()) else { continue };
        entries.insert(
            String::from_utf8_lossy(path).to_string(),
            TreeEntry { mode: mode.to_owned(), oid: oid.to_owned() },
        );
    }
    Ok(entries)
}

/// Testo dei blob indicati, letto in un solo processo (F5). Serve ai link:
/// il loro contenuto e' il bersaglio, non il file che il link nomina.
fn blob_texts(dir: &Path, oids: &[String]) -> Option<HashMap<String, Vec<u8>>> {
    let mut input = Vec::new();
    for oid in oids {
        input.extend_from_slice(oid.as_bytes());
        input.push(b'\n');
    }
    let raw = git_bulk(dir, &["cat-file", "--batch"], Some(&input)).ok()?;
    let mut texts = HashMap::new();
    let mut cursor = 0;
    while cursor < raw.len() {
        let line_end = cursor + raw[cursor..].iter().position(|byte| *byte == b'\n')?;
        let header = String::from_utf8_lossy(&raw[cursor..line_end]).to_string();
        cursor = line_end + 1;
        // `<oid> <tipo> <dimensione>`; un oggetto mancante e' `<oid> missing`.
        let mut parts = header.split(' ');
        let oid = parts.next()?.to_owned();
        let kind = parts.next()?;
        let size: usize = parts.next()?.parse().ok()?;
        let end = cursor.checked_add(size)?;
        if end > raw.len() { return None; }
        if kind == "blob" {
            texts.insert(oid, raw[cursor..end].to_vec());
        }
        // Dopo il contenuto `cat-file --batch` scrive un a capo.
        cursor = end + 1;
    }
    Some(texts)
}

/// `git` che legge molti percorsi da stdin, con scadenza (F5): un solo
/// processo al posto di due per file, e la guardia del repository non resta
/// presa per sempre se git si blocca.
fn git_bulk(dir: &Path, args: &[&str], input: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "core.filemode=false"])
        .current_dir(dir)
        .args(args)
        .env("LC_ALL", "C")
        .env("LANGUAGE", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0");
    crate::git_env::sanitize(&mut cmd);
    match super::turn_commit::capture_git_with_timeout(&mut cmd, input, SNAPSHOT_READ_TIMEOUT) {
        Ok(Some(out)) if out.status.success() => Ok(out.stdout),
        Ok(Some(out)) => Err(git_failure(args, &out)),
        Ok(None) => Err(crate::tr!(
            format!(
                "git {} non ha risposto entro {} secondi",
                args.join(" "),
                SNAPSHOT_READ_TIMEOUT.as_secs()
            ),
            format!(
                "git {} did not answer within {} seconds",
                args.join(" "),
                SNAPSHOT_READ_TIMEOUT.as_secs()
            )
        )
        .to_string()),
        Err(error) => Err(format!("git {}: {error}", args.join(" "))),
    }
}

/// Toglie dal disco i file nuovi dell'istantanea che sono rimasti non
/// tracciati, ma solo se sono esattamente quelli registrati: un file diverso
/// non e' dell'istantanea e va lasciato a git, che rifiutera' di
/// sovrascriverlo invece di perderlo.
///
/// Il confronto segue il tipo della voce (F1): per un link (modo 120000) si
/// confronta il bersaglio con il testo del blob, anche quando punta a una
/// cartella; `hash-object` invece leggerebbe il file nominato dal link, quindi
/// un link nuovo non combaciava mai e restava a bloccare l'avanzamento. Per i
/// file regolari resta l'hash, che applica gli stessi filtri di fine riga di
/// `add`.
fn remove_snapshot_additions(dir: &Path, base: &str, commit: &str) -> Result<(), String> {
    let added = added_files(dir, base, commit)?;
    if added.is_empty() {
        return Ok(());
    }
    let entries = tree_entries(dir, commit)?;
    let mut links: Vec<(String, String)> = Vec::new();
    let mut regular: Vec<String> = Vec::new();
    for name in added {
        let Some(entry) = entries.get(&name) else { continue };
        let Ok(metadata) = std::fs::symlink_metadata(dir.join(&name)) else { continue };
        if entry.mode == "120000" {
            if metadata.file_type().is_symlink() {
                links.push((name, entry.oid.clone()));
            }
        } else if entry.mode.starts_with("100") && metadata.is_file() {
            regular.push(name);
        }
    }
    remove_matching_links(dir, &links);
    remove_matching_blobs(dir, &regular, &entries);
    Ok(())
}

/// Toglie i link che puntano esattamente al bersaglio registrato (F1).
fn remove_matching_links(dir: &Path, links: &[(String, String)]) {
    if links.is_empty() {
        return;
    }
    let oids: Vec<String> = links.iter().map(|(_, oid)| oid.clone()).collect();
    let Some(texts) = blob_texts(dir, &oids) else { return };
    for (name, oid) in links {
        let Some(expected) = texts.get(oid) else { continue };
        let Ok(target) = std::fs::read_link(dir.join(name)) else { continue };
        if target.to_string_lossy().as_bytes() == expected.as_slice() {
            remove_symlink(dir.join(name));
        }
    }
}

/// Un link si toglie con `remove_file`; su Windows un link a una cartella
/// vuole `remove_dir`.
fn remove_symlink(path: PathBuf) {
    if std::fs::remove_file(&path).is_err() {
        let _ = std::fs::remove_dir(&path);
    }
}

/// Toglie i file regolari il cui hash coincide con il blob registrato, con un
/// solo `hash-object --stdin-paths` (F5). Se git non risponde, o un file e'
/// sparito fra la `stat` e l'hash, non si toglie niente: lasciarlo a git e'
/// meglio che cancellare il file sbagliato.
fn remove_matching_blobs(dir: &Path, names: &[String], entries: &HashMap<String, TreeEntry>) {
    let mut hashed: Vec<&String> = Vec::new();
    let mut input = Vec::new();
    for name in names {
        // `--stdin-paths` legge un percorso per riga: un nome con un a capo
        // non ci sta e resta al suo posto.
        if name.contains('\n') || name.contains('\r') {
            continue;
        }
        hashed.push(name);
        input.extend_from_slice(name.as_bytes());
        input.push(b'\n');
    }
    if hashed.is_empty() {
        return;
    }
    let Ok(raw) = git_bulk(dir, &["hash-object", "--stdin-paths"], Some(&input)) else { return };
    let output = String::from_utf8_lossy(&raw);
    let oids: Vec<&str> = output.lines().map(str::trim).filter(|oid| !oid.is_empty()).collect();
    if oids.len() != hashed.len() {
        return;
    }
    for (name, oid) in hashed.iter().zip(oids) {
        if entries.get(*name).is_some_and(|entry| entry.oid == oid) {
            let _ = std::fs::remove_file(dir.join(name));
        }
    }
}

/// Percorso assoluto dell'indice del repository (quello del worktree, non
/// quello comune): `--git-path` lo risolve per il worktree giusto.
fn index_path_of(dir: &Path) -> Result<PathBuf, String> {
    let raw = git(dir, &["rev-parse", "--git-path", "index"])?;
    let candidate = PathBuf::from(raw.trim());
    Ok(if candidate.is_absolute() { candidate } else { dir.join(candidate) })
}

/// Istantanea WIP da trasferire (R-MI-28). `None` vuol dire «la cartella e'
/// pulita»: non e' un errore (S11-S1). Un guasto di git, un indice con
/// conflitti aperti o un repository senza commit restano errori veri, cosi'
/// nessuno scambia un problema per «niente da portare».
fn snapshot(dir: &Path) -> Result<Option<WipSnapshot>, String> {
    if !has_head(dir) {
        return Err(crate::tr!(
            "Il repository non ha ancora commit: niente da portare",
            "The repository has no commits yet: nothing to move"
        ).to_string());
    }
    // RV-G3/S11-G3: con un merge, rebase, cherry-pick o revert in corso
    // l'istantanea non avrebbe un significato unico (l'indice ha stadi di
    // conflitto); si dice cosa concludere invece di spedire uno stato rotto.
    if let Some(refusal) = mutation_refusal(dir) {
        return Err(refusal);
    }
    let branch = git(dir, &["symbolic-ref", "--short", "-q", "HEAD"]).map_err(|_| crate::tr!(
        "La copia non è su una branch: niente da portare",
        "The copy is not on a branch: nothing to move"
    ).to_string())?;
    let base = git(dir, &["rev-parse", "HEAD"])?;
    // D-F4: un file tracciato nella base che l'utente ha tolto dall'indice ma
    // ha lasciato sul disco (`git rm --cached`) non si sposta: l'arrivo lo
    // applicherebbe e la partenza non avrebbe un indice da cui ripartire. Il
    // rifiuto arriva prima di creare commit, riferimenti o toccare l'arrivo.
    refuse_index_removals(dir, &base)?;
    // D-F4: l'indice e' uno stato a se. `worktree_tree` e' quello che viaggia,
    // `index_tree` quello che la partenza ritrova dopo lo spostamento. Il
    // commit dell'indice diventa il secondo genitore dell'istantanea, cosi' i
    // suoi blob restano raggiungibili e non si perdono con un `gc`.
    let index_tree = index_tree(dir)?;
    let tree = worktree_tree(dir)?;
    // Il trasferimento WIP porta il working tree: se il disco coincide con
    // HEAD non c'e' niente da muovere, e `None` lo dice (S11-S1). Le
    // modifiche solo in stage non viaggiano con questo meccanismo — non sono
    // un errore e la partenza non le perde: senza istantanea `finish_snapshot`
    // non viene chiamata, quindi indice e disco restano com'erano. Un indice
    // con conflitti aperti invece resta un errore vero (lo intercetta la
    // precondizione qui sopra).
    let head_tree = git(dir, &["rev-parse", "HEAD^{tree}"])?;
    if tree == head_tree {
        return Ok(None);
    }
    let files = git(dir, &["diff-tree", "-r", "--name-only", "--no-renames", &base, &tree])?.lines().count() as u32;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let message = format!("OMP Studio: modifiche non committate ({id})");
    // Il secondo genitore serve ogni volta che l'indice non e' HEAD, anche
    // quando indice e disco coincidono (`git add -A`): senza, la partenza
    // tornerebbe ad avere l'indice di HEAD e perderebbe lo stage.
    let index_commit = if index_tree != head_tree {
        Some(commit_tree(dir, &index_tree, &base, "OMP Studio: indice delle modifiche non committate")?)
    } else {
        None
    };
    let commit = match index_commit.as_deref() {
        Some(index_commit) => commit_tree_with_parent(dir, &tree, &base, index_commit, &message)?,
        None => commit_tree(dir, &tree, &base, &message)?,
    };
    git(dir, &["update-ref", &format!("refs/studio/wip/{id}"), &commit])?;
    Ok(Some(WipSnapshot { id, commit, base, branch, files, index_tree }))
}

/// Applica l'istantanea sulla copia di arrivo, che deve essere sul commit di
/// partenza, pulita e ferma: il risultato sono le stesse modifiche, non in
/// stage. Su errore a meta' ripristina l'albero base, cosi' non resta stato
/// parziale (A3).
fn apply_snapshot(dir: &Path, base: &str, commit: &str) -> Result<(), String> {
    // La cartella di arrivo non deve avere un agente al lavoro o
    // un'automazione attiva (A2): il backend lo vede anche se il frontend del
    // chiamante non ha passato la cartella come occupata.
    if is_busy_in_backend(dir) {
        return Err(crate::tr!(
            "La copia di arrivo è occupata da un agente o un'automazione",
            "The target copy is busy with an agent or an automation"
        ).to_string());
    }
    // S11-G3: un'operazione git in corso nella cartella di arrivo non si
    // annulla per applicarci sopra un'istantanea.
    if let Some(refusal) = mutation_refusal(dir) {
        return Err(refusal);
    }
    if git(dir, &["rev-parse", "HEAD"])? != base {
        return Err(crate::tr!(
            "La copia di arrivo non è sullo stesso commit di quella di partenza: deve prima allinearsi",
            "The target copy is not on the same commit as the source: it must align first"
        ).to_string());
    }
    if !git(dir, &["status", "--porcelain"])?.is_empty() {
        return Err(crate::tr!(
            "La copia di arrivo ha modifiche non committate",
            "The target copy has uncommitted changes"
        ).to_string());
    }
    if git(dir, &["rev-parse", &format!("{commit}^")])? != base {
        return Err("Istantanea non basata sul commit indicato".into());
    }
    // `read-tree -m -u` non tocca nulla se fallisce (per esempio un file non
    // tracciato o ignorato sarebbe sovrascritto): in quel caso non c'e' niente
    // da ripristinare, e cancellare i «file nuovi» toglierebbe quelli
    // dell'utente. Il ripristino serve solo se fallisce il passo dopo.
    if let Err(error) = git(dir, &["read-tree", "-m", "-u", "HEAD", commit]) {
        return Err(crate::tr!(
            format!("Istantanea non applicata, la copia di arrivo è invariata: {error}"),
            format!("Snapshot not applied, the target copy is unchanged: {error}")
        ).to_string());
    }
    if let Err(error) = git(dir, &["reset", "--quiet"]) {
        // L'albero dell'istantanea e' gia' nei file: si torna a `base`. Con
        // `-u` git toglie anche i file che l'istantanea aveva aggiunto, perche'
        // stanno nell'indice e non in `base`; il giro esplicito copre il caso
        // in cui l'indice fosse gia' stato toccato da `reset`.
        let _ = git(dir, &["read-tree", "--reset", "-u", base]);
        if let Ok(added) = added_files(dir, base, commit) {
            for name in added {
                let _ = std::fs::remove_file(dir.join(name));
            }
        }
        return Err(crate::tr!(
            format!("Applicazione dell'istantanea interrotta e ripristinata: {error}"),
            format!("Applying the snapshot was interrupted and rolled back: {error}")
        ).to_string());
    }
    Ok(())
}

/// Marcatore locale di «istantanea gia' applicata» (A3): un riferimento che
/// ricorda il commit dell'istantanea gia' materializzata nel working tree.
fn wip_applied_reference(id: &str) -> String {
    format!("refs/studio/wip-applied/{id}")
}

/// Vero se l'istantanea `id` risulta gia' applicata qui. Prima controlla il
/// marcatore `refs/studio/wip-applied/<id>`, poi, come ripiego per una caduta
/// avvenuta prima di scriverlo, confronta l'albero di lavoro con l'albero
/// dell'istantanea (A3). In entrambi i casi un nuovo tentativo converge senza
/// riapplicare ne' fallire sulla copia «sporca».
fn is_wip_applied(dir: &Path, id: &str, commit: &str) -> Result<bool, String> {
    if let Ok(applied) = git(dir, &["rev-parse", "--verify", "-q", &wip_applied_reference(id)]) {
        if !applied.is_empty() && applied == commit {
            return Ok(true);
        }
    }
    if has_head(dir) {
        let snapshot_tree = git(dir, &["rev-parse", &format!("{commit}^{{tree}}")])?;
        if worktree_tree(dir)? == snapshot_tree {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Applica l'istantanea gia' ricevuta (il ref esiste ed e' stato verificato):
/// se e' gia' applicata torna successo senza riapplicare, altrimenti applica e
/// scrive il marcatore (A3).
fn receive_snapshot(dir: &Path, id: &str, base: &str, commit: &str) -> Result<(), String> {
    if is_wip_applied(dir, id, commit)? {
        return Ok(());
    }
    apply_snapshot(dir, base, commit)?;
    git(dir, &["update-ref", &wip_applied_reference(id), commit]).map(|_| ())
}

/// Pulisce la copia di partenza dopo la conferma dell'arrivo, solo se e'
/// ancora come nell'istantanea. Le modifiche sono gia' nel ref
/// `refs/studio/wip/<id>`: si riporta il working tree a HEAD senza usare lo
/// stash dell'utente (M4), togliendo solo i file inclusi nell'istantanea.
///
/// D-F4: il disco torna a HEAD ma l'indice torna quello di prima, che
/// l'istantanea registra nel secondo genitore. Cosi' la voce «le modifiche
/// gia' in stage restano sulla copia di partenza» e' vera anche con uno stage
/// parziale (`git add -p`). Se la base dell'istantanea non e' piu' HEAD
/// l'indice non si tocca: non e' lo stato che l'istantanea descriveva.
///
/// G6: una seconda chiamata su una partenza gia' pulita a HEAD (indice
/// compreso, o gia' riportato a quello dell'istantanea) riesce senza fare
/// nulla: la rete puo' ripetere `copy_wip_finish`.
fn finish_snapshot(dir: &Path, id: &str) -> Result<(), String> {
    let reference = format!("refs/studio/wip/{id}");
    let commit = git(dir, &["rev-parse", "--verify", &reference])?;
    let head = git(dir, &["rev-parse", "HEAD"])?;
    let head_tree = git(dir, &["rev-parse", "HEAD^{tree}"])?;
    let worktree = worktree_tree(dir)?;
    let index_now = index_tree(dir)?;
    // L'indice registrato nell'istantanea (secondo genitore), se c'e'.
    let index_before = git_optional(dir, &["rev-parse", "--verify", "-q", &format!("{commit}^2")])?
        .filter(|value| !value.is_empty())
        .and_then(|index_commit| tree_of(dir, &index_commit).ok());
    // G6: gia' fatto. Anche con uno stage parziale la seconda chiamata trova
    // l'indice riportato all'istantanea, non a HEAD.
    if worktree == head_tree
        && (index_now == head_tree || index_before.as_deref() == Some(index_now.as_str()))
    {
        return Ok(());
    }
    // D-F4: `read-tree --reset -u` riscrive il disco dalla base. Un file che
    // l'utente ha tolto dall'indice ma ha lasciato li' (`git rm --cached`)
    // andrebbe perso: si rifiuta prima di toccare qualcosa. Il controllo sta
    // prima di quello sulle modifiche perche' il rifiuto nomina il file da
    // rimettere a posto, che e' l'azione utile; il confronto degli alberi,
    // togliendo quel percorso dall'indice, fallirebbe comunque.
    refuse_index_removals(dir, &head)?;
    if worktree != tree_of(dir, &commit)? {
        return Err(crate::tr!(
            "La copia di partenza è cambiata dopo l'istantanea: non la pulisco",
            "The source copy changed after the snapshot: leaving it untouched"
        ).to_string());
    }
    // Riporta indice e working tree all'albero di HEAD (la base): rimuove i
    // file nuovi dell'istantanea e ripristina modifiche e cancellazioni, solo
    // sui file che l'istantanea conteneva. Lo stash dell'utente resta intatto.
    git(dir, &["read-tree", "--reset", "-u", &head])?;
    // `read-tree` ripristina i file tracciati ma lascia i file nuovi: si
    // elencano quelli aggiunti dall'istantanea rispetto a HEAD e si rimuovono
    // uno a uno (M4). La guardia sopra garantisce che il working tree coincide
    // con l'istantanea, quindi non esistono altri file non tracciati.
    for name in added_files(dir, &head, &commit)? {
        let _ = std::fs::remove_file(dir.join(name));
    }
    // D-F4: solo l'indice, e solo se la base dell'istantanea e' ancora HEAD:
    // il disco resta a HEAD, lo stage torna quello di prima.
    if let (Some(index_before), true) = (index_before, git(dir, &["rev-parse", &format!("{commit}^")])? == head) {
        git(dir, &["read-tree", &index_before])?;
    }
    Ok(())
}

// ── comandi ────────────────────────────────────────────────────────────────

static SYNCING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

/// Quante volte `acquire_waiting` riprova e con che pausa: un paio di secondi
/// in tutto, quanto basta a un giro delle copie in corso.
const GUARD_ATTEMPTS: u32 = 10;
const GUARD_WAIT: std::time::Duration = std::time::Duration::from_millis(200);

/// Quanto un salvataggio dell'editor aspetta un giro delle copie gia' in corso
/// prima di rispondere «occupato» (`acquire_for_save`). Dieci secondi coprono
/// un avanzamento con istantanea e ritorno indietro — i suoi git hanno una
/// scadenza — senza lasciare l'editor appeso per tutto un trasferimento fra
/// macchine.
const SAVE_GUARD_WAIT: std::time::Duration = std::time::Duration::from_secs(10);

/// Una serie di git alla volta per repository, condivisa da ogni comando di
/// Studio che scrive sul repository (R-MI-26, R-MI-71, R-MI-73, R-MI-74): chi
/// ha bisogno dello stesso diritto la prende da qui, cosi' due `git` non si
/// contendono `index.lock`.
///
/// La chiave e' `rev-parse --git-common-dir` canonico, non il percorso della
/// cartella (RV-G8): una corsia e' un worktree dello stesso repository, quindi
/// condivide indice degli oggetti e refs. Con la chiave per cartella un commit
/// nella corsia e un `copy_sync` sulla principale correvano in parallelo sullo
/// stesso repository. `--git-common-dir` risolve la cartella comune anche per
/// i worktree collegati; se git non risponde si ripiega sul percorso canonico
/// della cartella, che e' comunque meglio di nessuna serializzazione.
///
/// La usano anche pull, «Sincronizza» e «Aggiorna» di `sync.rs`: R-MI-71
/// chiede che un'operazione o riesca o lasci il repository com'era, e due giri
/// intrecciati sullo stesso indice non lo possono garantire.
pub(crate) struct SyncGuard(String);

/// Chiave della guardia per un repository (RV-G8). La cartella comune di git
/// e' la stessa per la copia principale e per ogni sua corsia (worktree),
/// quindi due operazioni su cartelle diverse dello stesso repository si
/// serializzano davvero. Se il percorso non e' un repository, o git non
/// risponde, si usa il percorso canonico della cartella: la guardia serve
/// comunque a escludere due giri sulla stessa cartella.
fn guard_key(path: &str) -> String {
    let canonical = crate::projects::canonical_project_base(path).ok();
    let dir = canonical.clone().unwrap_or_else(|| PathBuf::from(path));
    let common_dir = crate::git_read::common_dir(&dir)
        .map(|common| common.to_string_lossy().to_string())
        .or_else(|| git(&dir, &["rev-parse", "--path-format=absolute", "--git-common-dir"]).ok());
    if let Some(common) = common_dir {
        if !common.trim().is_empty() {
            let common = crate::projects::canonical_project_base(common.trim().trim_end_matches(['/', '\\']))
                .unwrap_or_else(|_| PathBuf::from(common.trim()));
            return common.to_string_lossy().to_string();
        }
    }
    canonical
        .map(|base| base.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_owned())
}

/// Vero se `path` sta dentro un repository git: `.git` in una cartella
/// genitore, cartella o file (una corsia e' un worktree, quindi ha il file).
///
/// Serve a `file_write`, che prende la guardia del repository solo dove un
/// giro delle copie puo' davvero toccare i file: fuori da un repository un
/// salvataggio non deve pagare l'attesa ne' un processo git di scoperta per
/// ogni scrittura.
pub(crate) fn inside_repository(path: &Path) -> bool {
    path.ancestors().any(|dir| dir.join(".git").exists())
}

impl SyncGuard {
    /// Il giro serializzato di un repository: chi deve stare fuori dalla
    /// cartella mentre un'altra operazione git la muove (R-MI-71/R-MI-73)
    /// prende lo stesso diritto, cosi' non si intrecciano su `index.lock`.
    pub(crate) fn acquire(path: &str) -> Result<Self, String> {
        Self::try_acquire(path)?.ok_or_else(|| "sync already running".to_string())
    }

    /// Come `acquire`, ma un giro gia' in corso per lo stesso repository e'
    /// `Ok(None)` e non un errore: `copy_sync` e `git_fast_forward_upstream`
    /// si contendono spesso lo stesso `SyncGuard` e rispondono «busy» in modo
    /// strutturato, senza far comparire un errore all'utente (S2-06, C2).
    pub(crate) fn try_acquire(path: &str) -> Result<Option<Self>, String> {
        let key = guard_key(path);
        let mut set = SYNCING.lock().map_err(|_| "sync lock poisoned")?;
        if !set.insert(key.clone()) { return Ok(None); }
        Ok(Some(Self(key)))
    }

    /// Come `try_acquire`, ma aspetta un giro in corso prima di arrendersi.
    /// Serve a un'azione chiesta dall'utente (pull, «Sincronizza»): il giro
    /// delle copie dura poche centinaia di millisecondi, e far fallire un clic
    /// per una collisione di quell'ordine sarebbe un errore inventato. Passata
    /// l'attesa si risponde `None` e il chiamante lo dice all'utente.
    pub(crate) fn acquire_waiting(path: &str) -> Result<Option<Self>, String> {
        for attempt in 0..GUARD_ATTEMPTS {
            if let Some(guard) = Self::try_acquire(path)? { return Ok(Some(guard)); }
            if attempt + 1 < GUARD_ATTEMPTS { std::thread::sleep(GUARD_WAIT); }
        }
        Ok(None)
    }

    /// La guardia di un salvataggio dell'editor.
    ///
    /// Un avanzamento automatico delle copie svuota il working tree e riscrive
    /// l'istantanea (`snapshot_advance`), e un ritorno indietro fa
    /// `reset --hard` (`restore_local_snapshot`): un file scritto in quella
    /// finestra sparisce, e l'editor col buffer pulito ricarica il contenuto
    /// vecchio senza dire niente. Il salvataggio prende la stessa guardia
    /// delle operazioni git, quindi cade prima o dopo il giro, mai in mezzo.
    ///
    /// L'attesa e' piu' lunga di `acquire_waiting` — un salvataggio chiesto
    /// dall'utente non deve fallire per una collisione di un istante — ma
    /// limitata: durante un trasferimento fra macchine il giro puo' durare a
    /// lungo, e oltre `SAVE_GUARD_WAIT` si risponde «occupato» lasciando il
    /// buffer sporco nell'editor, invece di restare appesi.
    pub(crate) fn acquire_for_save(path: &str) -> Result<Option<Self>, String> {
        let deadline = Instant::now() + SAVE_GUARD_WAIT;
        loop {
            if let Some(guard) = Self::try_acquire(path)? { return Ok(Some(guard)); }
            if Instant::now() >= deadline { return Ok(None); }
            std::thread::sleep(GUARD_WAIT);
        }
    }
}
impl Drop for SyncGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = SYNCING.lock() { set.remove(&self.0); }
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(work).await.map_err(|error| error.to_string())?
}

/// Pacchetto con i commit mancanti di `refs` letti dall'altra macchina, a
/// pezzi (R-MI-33), e importati con `refspecs` nel repository `dir`. `kind`
/// sceglie i comandi del peer: branch (Lettura), istantanee (File e Git) o
/// versioni dei design (Lettura, letti dall'archivio del peer).
async fn fetch_from_peer(app: &tauri::AppHandle, dir: PathBuf, machine: &str, peer_path: &str, refs: Vec<String>, refspecs: Vec<String>, kind: BundleKind) -> Result<(), String> {
    let (open_command, chunk_command) = match kind {
        BundleKind::Wip => ("copy_wip_bundle", "copy_wip_bundle_chunk"),
        BundleKind::Branches => ("copy_sync_bundle", "copy_sync_bundle_chunk"),
        BundleKind::Design => ("copy_design_bundle", "copy_sync_bundle_chunk"),
    };
    let haves = { let dir = dir.clone(); blocking(move || local_tips(&dir)).await? };
    let args = json!({ "projectPath": peer_path, "refs": refs, "haves": haves });
    let PeerBody::Json(value) = call_peer_background_with_timeout(app, machine, open_command, &args, BUNDLE_TIMEOUT).await? else {
        return Err("Unexpected bundle response".into());
    };
    let ticket: BundleTicket = serde_json::from_value(value).map_err(|error| error.to_string())?;
    // I pezzi si chiedono in ordine e si scrivono su disco man mano: in
    // memoria non sta mai piu' di un pezzo.
    let mut writer = BundleWriter::new(&ticket)?;
    while writer.written < ticket.size {
        let args = json!({ "id": ticket.id, "offset": writer.written });
        let PeerBody::Raw(chunk) = call_peer_background_with_timeout(app, machine, chunk_command, &args, BUNDLE_TIMEOUT).await? else {
            return Err("Unexpected bundle chunk".into());
        };
        writer = blocking(move || { writer.push(&chunk)?; Ok(writer) }).await?;
    }
    blocking(move || {
        let file = writer.finish()?;
        fetch_bundle(&dir, &file.0, &refspecs)
    }).await
}

#[tauri::command]
pub async fn copy_sync_heads(project_path: String) -> Result<CopyHeads, String> {
    blocking(move || {
        let path = Path::new(&project_path);
        let branches = heads(path)?;
        Ok(CopyHeads { branches, designs: design_heads(path) })
    }).await
}

/// Cime dei design del progetto nel suo archivio (di Studio o del progetto).
/// Un archivio illeggibile non ferma la sincronizzazione delle branch.
fn design_heads(project: &Path) -> Vec<BranchHead> {
    let Ok(Some(archive)) = crate::design::archive(project, false) else { return Vec::new() };
    crate::design::design_tips(&archive)
        .map(|tips| tips.into_iter().map(|(name, commit)| BranchHead { name, commit }).collect())
        .unwrap_or_default()
}

/// Apre il pacchetto delle versioni dei design richieste (Lettura), letto
/// dall'archivio del progetto `project_path`; i pezzi con `copy_sync_bundle_chunk`.
#[tauri::command]
pub async fn copy_design_bundle(project_path: String, refs: Vec<String>, haves: Vec<String>) -> Result<BundleTicket, String> {
    blocking(move || {
        let archive = crate::design::archive(Path::new(&project_path), false)?.ok_or("No design archive")?;
        create_design_bundle(&archive.git_dir, &refs, &haves)
    }).await
}

fn design_tracking_prefix(machine: &str) -> String {
    format!("refs/studio/{}/design/", machine_key(machine))
}

/// Allinea le versioni dei design con quelle di `machine` (SD-015). Le
/// versioni non toccano mai cartelle di lavoro: una cima dell'altra macchina
/// che discende dalla nostra si prende cosi' com'e'; due storie divergenti
/// restano entrambe (la nostra su `refs/studio/design/<id>`, l'altra su
/// `refs/studio/<macchina>/design/<id>`), nessuna versione si perde.
async fn sync_designs(app: &tauri::AppHandle, project: PathBuf, machine: &str, peer_path: &str, peer: Vec<BranchHead>) -> Result<(), String> {
    let peer: Vec<BranchHead> = peer.into_iter()
        .filter(|head| crate::design::valid_design_id(&head.name) && is_hash(&head.commit))
        .collect();
    let archive = {
        let project = project.clone();
        let any = !peer.is_empty();
        blocking(move || crate::design::archive(&project, any)).await?
    };
    let Some(archive) = archive else { return Ok(()) };
    let dir = archive.git_dir.clone();
    let known = {
        let dir = dir.clone();
        let shas: Vec<String> = peer.iter().map(|head| head.commit.clone()).collect();
        blocking(move || known_commits(&dir, &shas.iter().map(String::as_str).collect::<Vec<_>>())).await?
    };
    let missing: Vec<&BranchHead> = peer.iter().filter(|head| !known.contains(&head.commit)).collect();
    let prefix = design_tracking_prefix(machine);
    if !missing.is_empty() {
        let refs = missing.iter().map(|head| format!("{}{}", crate::design::REF_PREFIX, head.name)).collect();
        let refspecs = missing.iter().map(|head| format!("+{}{1}:{prefix}{1}", crate::design::REF_PREFIX, head.name)).collect();
        fetch_from_peer(app, dir.clone(), machine, peer_path, refs, refspecs, BundleKind::Design).await?;
    }
    blocking(move || reconcile_designs(&archive, &prefix, &peer)).await
}

fn reconcile_designs(archive: &crate::design::Archive, prefix: &str, peer: &[BranchHead]) -> Result<(), String> {
    let dir = &archive.git_dir;
    let shas: Vec<&str> = peer.iter().map(|head| head.commit.as_str()).collect();
    let known = known_commits(dir, &shas)?;
    let tracked = git(dir, &["for-each-ref", "--format=%(refname)", prefix.trim_end_matches('/')])?;
    for name in tracked.lines().filter_map(|line| line.strip_prefix(prefix)) {
        if !peer.iter().any(|head| head.name == name) {
            git(dir, &["update-ref", "-d", &format!("{prefix}{name}")])?;
        }
    }
    for head in peer.iter().filter(|head| known.contains(&head.commit)) {
        git(dir, &["update-ref", &format!("{prefix}{}", head.name), &head.commit])?;
        let local_ref = format!("{}{}", crate::design::REF_PREFIX, head.name);
        let local = git(dir, &["rev-parse", "--verify", "-q", &local_ref]).ok().filter(|sha| is_hash(sha));
        let advance = match &local {
            None => true,
            Some(local) if local == &head.commit => false,
            Some(local) => is_ancestor(dir, local, &head.commit)?,
        };
        if advance {
            // Confronto sul valore letto: un salvataggio dell'agente arrivato
            // nel frattempo fa fallire l'aggiornamento invece di perderlo.
            let old = local.clone().unwrap_or_else(|| "0".repeat(40));
            git(dir, &["update-ref", &local_ref, &head.commit, &old])?;
            crate::design::materialize_latest(archive, &head.name, &head.commit)?;
        }
    }
    Ok(())
}

/// Apre il pacchetto delle branch richieste (Lettura); i dati si leggono a
/// pezzi con `copy_sync_bundle_chunk` (R-MI-33).
#[tauri::command]
pub async fn copy_sync_bundle(project_path: String, refs: Vec<String>, haves: Vec<String>) -> Result<BundleTicket, String> {
    blocking(move || create_bundle(Path::new(&project_path), &refs, &haves)).await
}

#[tauri::command]
pub async fn copy_sync_bundle_chunk(id: String, offset: u64) -> Result<tauri::ipc::Response, String> {
    blocking(move || read_bundle_chunk(&id, offset, false)).await.map(tauri::ipc::Response::new)
}

/// Pacchetto con le sole istantanee WIP (A6): permesso File e Git, cosi' un
/// peer in sola lettura non puo' leggere le modifiche non committate
/// dell'altra macchina, nemmeno a pezzi.
#[tauri::command]
pub async fn copy_wip_bundle(project_path: String, refs: Vec<String>, haves: Vec<String>) -> Result<BundleTicket, String> {
    blocking(move || create_wip_bundle(Path::new(&project_path), &refs, &haves)).await
}

#[tauri::command]
pub async fn copy_wip_bundle_chunk(id: String, offset: u64) -> Result<tauri::ipc::Response, String> {
    blocking(move || read_bundle_chunk(&id, offset, true)).await.map(tauri::ipc::Response::new)
}

/// Quanto pesano le modifiche non committate, per la domanda di «Porta qui
/// le modifiche» (R-MI-33).
#[tauri::command]
pub async fn copy_wip_estimate(project_path: String) -> Result<WipEstimate, String> {
    blocking(move || estimate_wip(Path::new(&project_path))).await
}

/// Porta in questa copia la branch `branch` della copia di `machine`, nei
/// riferimenti `refs/studio/<macchina>/heads/*` della sincronizzazione
/// (R-MI-26): serve a un job di «Esegui su macchina» (R-MI-36) chiesto a un
/// commit che qui non c'e' ancora. Non tocca branch locali ne' cartelle.
pub(crate) async fn fetch_branch(app: &tauri::AppHandle, project_path: &Path, machine: &str, peer_path: &str, branch: &str) -> Result<(), String> {
    if !valid_branch(branch) { return Err(format!("Invalid branch name: {branch}")); }
    let prefix = tracking_prefix(machine);
    fetch_from_peer(app, project_path.to_path_buf(), machine, peer_path,
        vec![format!("refs/heads/{branch}")], vec![format!("+refs/heads/{branch}:{prefix}{branch}")], BundleKind::Branches).await
}

#[tauri::command]
pub(crate) async fn copy_receive_lane_branch(app: tauri::AppHandle, project_path: String,
    machine: String, peer_path: String, branch: String, commit: String, session: String) -> Result<String, String> {
    let session = uuid::Uuid::parse_str(&session).map_err(|_| "Invalid session id")?;
    if !is_hash(&commit) { return Err("Invalid lane commit".into()); }
    let path = PathBuf::from(project_path);
    fetch_branch(&app, &path, &machine, &peer_path, &branch).await?;
    let received = format!("{}{}", tracking_prefix(&machine), branch);
    blocking(move || {
        let copied = git(&path, &["rev-parse", "--verify", &received])?;
        if copied != commit { return Err("The source lane changed during transfer".into()); }
        let name = format!("omp/continued-{session}");
        let reference = format!("refs/heads/{name}");
        match git(&path, &["rev-parse", "--verify", &reference]) {
            Ok(previous) if previous == commit => {}
            Ok(_) => return Err("The destination lane already has different commits".into()),
            Err(_) => { git(&path, &["branch", "--", &name, &commit])?; }
        }
        Ok(name)
    }).await
}

/// Allinea questa copia a quella di `machine` (R-MI-26, R-MI-27).
#[tauri::command]
pub async fn copy_sync(app: tauri::AppHandle, project_path: String, machine: String, peer_path: String, busy_paths: Vec<String>) -> Result<CopySyncReport, String> {
    let Some(_guard) = SyncGuard::try_acquire(&project_path)? else {
        // Un altro giro tiene il repository: si riprova dopo, senza errore.
        return Ok(CopySyncReport { machine, branches: Vec::new(), skipped: Some("busy".into()) });
    };
    let dir = PathBuf::from(&project_path);
    // R-MI-59: il diario non va mai in conflitto. La regola si dichiara prima
    // di qualunque fusione o riapplicazione di questo giro; se il `.git` non
    // e' scrivibile si prosegue, la sincronizzazione non dipende da lei.
    { let dir = dir.clone(); blocking(move || { journal_union_quiet(&dir); Ok(()) }).await?; }
    let PeerBody::Json(value) = call_peer_background(&app, &machine, "copy_sync_heads", &json!({ "projectPath": peer_path })).await? else {
        return Err("Unexpected heads response".into());
    };
    let peer: CopyHeads = serde_json::from_value(value).map_err(|error| error.to_string())?;
    let peer_designs = peer.designs;
    let project_dir = dir.clone();
    let design_machine = machine.clone();
    let branches: Vec<BranchHead> = peer.branches.into_iter().filter(|head| valid_branch(&head.name) && is_hash(&head.commit)).collect();
    let known = {
        let dir = dir.clone();
        let shas: Vec<String> = branches.iter().map(|head| head.commit.clone()).collect();
        blocking(move || known_commits(&dir, &shas.iter().map(String::as_str).collect::<Vec<_>>())).await?
    };
    // Le branch che collidono per maiuscole non si scaricano (R-MI-35):
    // `reconcile` le riporta come conflitto.
    let conflicted: HashSet<String> = {
        let dir = dir.clone();
        let branches = branches.clone();
        blocking(move || {
            let local: Vec<String> = heads(&dir)?.into_iter().map(|head| head.name).collect();
            Ok(case_conflicts(&branches, &local).into_keys().collect())
        }).await?
    };
    let missing: Vec<&BranchHead> = branches.iter()
        .filter(|head| !known.contains(&head.commit) && !conflicted.contains(&head.name))
        .collect();
    if !missing.is_empty() {
        let prefix = tracking_prefix(&machine);
        let refs = missing.iter().map(|head| format!("refs/heads/{}", head.name)).collect();
        let refspecs = missing.iter().map(|head| format!("+refs/heads/{0}:{prefix}{0}", head.name)).collect();
        fetch_from_peer(&app, dir.clone(), &machine, &peer_path, refs, refspecs, BundleKind::Branches).await?;
    }
    // Id di questa macchina (R-MI-48): decide chi unisce il diario divergente.
    // Se manca (collegamento mai configurato) l'unione del diario non parte e
    // la divergenza resta quella di R-MI-22.
    let local_id = crate::link::local_machine_id(&app).await.ok();
    let report_machine = machine.clone();
    let report = blocking(move || {
        // Una cima che il pacchetto non ha portato (branch spostata nel
        // frattempo) si salta: la vedra' il giro successivo.
        let shas: Vec<&str> = branches.iter().map(|head| head.commit.as_str()).collect();
        let known = known_commits(&dir, &shas)?;
        let present: Vec<BranchHead> = branches.into_iter()
            .filter(|head| known.contains(&head.commit) || conflicted.contains(&head.name))
            .collect();
        reconcile(&dir, &machine, local_id.as_deref(), &present, &busy_paths)
            .map(|branches| CopySyncReport { machine: report_machine, branches, skipped: None })
    }).await?;
    // Le versioni dei design viaggiano nello stesso giro ma non lo fanno
    // fallire: le branch restano la cosa da allineare per prima.
    if let Err(error) = sync_designs(&app, project_dir, &design_machine, &peer_path, peer_designs).await {
        crate::studio_log::warn("copies", format!("Versioni dei design non allineate: {error}"));
    }
    Ok(report)
}

/// Stato di una branch locale rispetto alla sua upstream (R-MI-58).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpstreamSync {
    pub name: String,
    pub upstream: String,
    pub ahead: u32,
    pub behind: u32,
    pub state: UpstreamState,
    /// Per `Pending`: `busy`, `detached`, `conflict:<file>[,<file>…]`, il
    /// messaggio di git, oppure il testo dell'operazione dell'utente in corso
    /// (RV-G3); per gli altri stati `None`.
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum UpstreamState {
    /// Stessi commit di upstream.
    Equal,
    /// Solo commit locali: tocca pubblicarli, non scaricarli.
    Ahead,
    /// Commit da entrambe le parti: mai merge, rebase o reset verso origin.
    Diverged,
    /// Era solo indietro ed e' avanzata con un fast-forward.
    Advanced,
    /// Era indietro ma non si puo' avanzare ora: `reason` dice perche'.
    Pending,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FastForwardReport {
    pub branches: Vec<UpstreamSync>,
    /// `Some("busy")` quando il giro delle copie teneva il `SyncGuard`: il
    /// frontend riprova dopo quel giro, senza `console.error` ne' notifica di
    /// commit da scaricare (S2-06, C2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skipped: Option<String>,
}

/// Nome, cima, upstream (ref completo e nome breve) e stato del tracciamento
/// di ogni branch locale con una upstream configurata. Una sola chiamata:
/// `%(upstream:track)` da' ahead/behind/gone senza un processo per branch
/// (PERF-020).
type TrackedBranch = (String, String, String, String, String);

fn branches_with_upstream(dir: &Path) -> Result<Vec<TrackedBranch>, String> {
    let raw = git(dir, &["for-each-ref",
        "--format=%(refname:short)%09%(objectname)%09%(upstream)%09%(upstream:short)%09%(upstream:track)", "refs/heads"])?;
    Ok(raw.lines().filter_map(|line| {
        let mut fields = line.split('\t');
        let name = fields.next()?.trim().to_owned();
        let commit = fields.next()?.trim().to_owned();
        let upstream_ref = fields.next()?.trim().to_owned();
        let upstream = fields.next()?.trim().to_owned();
        let track = fields.next().unwrap_or_default().trim().to_owned();
        (!upstream_ref.is_empty() && !upstream.is_empty() && is_hash(&commit))
            .then_some((name, commit, upstream_ref, upstream, track))
    }).collect())
}

/// Avanza da sola le branch che sono soltanto indietro rispetto alla loro
/// upstream (R-MI-58). Non legge origin (`fetch`), non unisce, non fa rebase
/// ne' reset: solo il fast-forward della gemella, con le stesse regole —
/// cartella libera, file sporchi non toccati lasciati dove sono e file toccati
/// salvati e riapplicati (R-MI-47).
fn fast_forward_upstream(dir: &Path, busy: &[String]) -> Result<Vec<UpstreamSync>, String> {
    journal_union_quiet(dir);
    let worktrees = checked_out(dir)?;
    // Un worktree con HEAD staccato occupa ogni branch (M2), come nel giro
    // delle copie.
    let has_detached = worktrees.keys().any(|branch| branch.is_empty());
    let mut report = Vec::new();
    for (name, mine, upstream_ref, upstream, track) in branches_with_upstream(dir)? {
        let (gone, ahead, behind) = crate::git_branches::overview::parse_track(Some(track.as_str()));
        // Una upstream potata (branch remota cancellata) non ha un commit da
        // raggiungere: non e' indietro, quindi non c'e' niente da riportare.
        if gone { continue; }
        let ahead = u32::try_from(ahead.unwrap_or(0)).unwrap_or(u32::MAX);
        let behind = u32::try_from(behind.unwrap_or(0)).unwrap_or(u32::MAX);
        let mut entry = UpstreamSync { name: name.clone(), upstream, ahead, behind, state: UpstreamState::Equal, reason: None };
        if behind > 0 {
            if ahead > 0 {
                // Mai merge ne' rebase verso origin: resta da risolvere a mano.
                entry.state = UpstreamState::Diverged;
            } else {
                // La cima della upstream si legge una volta sola e solo per i
                // branch che devono avanzare (PERF-020): `advance` la confronta
                // con il vecchio valore, senza inseguire un fetch.
                let Ok(target) = git(dir, &["rev-parse", "--verify", "-q", &upstream_ref]) else { continue };
                entry.state = match advance(dir, &name, &mine, &target, worktrees.get(&name), has_detached, busy) {
                    Ok(()) => UpstreamState::Advanced,
                    Err(reason) => { entry.reason = Some(reason); UpstreamState::Pending }
                };
            }
        } else if ahead > 0 {
            entry.state = UpstreamState::Ahead;
        }
        report.push(entry);
    }
    Ok(report)
}

/// Fast-forward verso le upstream di origin (R-MI-58): il chiamante ha appena
/// letto origin, qui si spostano solo le branch che sono soltanto indietro.
/// Stessa serializzazione di `copy_sync` per lo stesso percorso.
#[tauri::command]
pub async fn git_fast_forward_upstream(project_path: String, busy_paths: Vec<String>) -> Result<FastForwardReport, String> {
    let Some(_guard) = SyncGuard::try_acquire(&project_path)? else {
        // Il giro delle copie tiene il repository: il chiamante riprova
        // dopo, senza avvisare di commit da scaricare (S2-06, C2).
        return Ok(FastForwardReport { branches: Vec::new(), skipped: Some("busy".into()) });
    };
    blocking(move || fast_forward_upstream(Path::new(&project_path), &busy_paths)
        .map(|branches| FastForwardReport { branches, skipped: None })).await
}

/// Crea l'istantanea WIP da spostare. `None` significa «cartella pulita:
/// niente da portare», non un errore (S11-S1): il chiamante prosegue senza
/// istantanea. Un errore di git resta un errore.
#[tauri::command]
pub async fn copy_wip_snapshot(project_path: String) -> Result<Option<WipSnapshot>, String> {
    // RV-G8: l'istantanea scrive un commit e un ref nel repository, quindi
    // passa dalla stessa guardia delle altre operazioni che lo muovono. Prima
    // poteva correre in parallelo con `copy_sync` (o con un commit di fine
    // turno) e leggere un indice a meta'.
    let Some(_guard) = SyncGuard::acquire_waiting(&project_path)? else {
        return Err(crate::tr!(
            "Operazione Git già in corso per questo progetto: riprova fra un istante.",
            "Another Git operation is already running for this project: retry in a moment."
        )
        .to_string());
    };
    blocking(move || {
        let dir = Path::new(&project_path);
        // Un agente al lavoro nella cartella: l'istantanea resterebbe a meta'
        // di una scrittura. Stessa regola di `copy_wip_receive` (A2).
        if is_busy_in_backend(dir) {
            return Err(crate::tr!(
                "La copia è occupata da un agente o un'automazione",
                "The copy is busy with an agent or an automation"
            )
            .to_string());
        }
        snapshot(dir)
    })
    .await
}

/// Riceve l'istantanea `id` dalla copia di `machine` e la applica qui
/// (R-MI-28). Idempotente (A3): se e' gia' applicata torna successo senza
/// riapplicare, cosi' un nuovo tentativo dopo una caduta prima di
/// `copy_wip_finish` converge. Verifica anche che `commit` sia esattamente il
/// valore di `refs/studio/wip/<id>` ricevuto e abbia genitore `base` (B2).
#[tauri::command]
pub async fn copy_wip_receive(app: tauri::AppHandle, project_path: String, machine: String, peer_path: String, id: String, base: String, commit: String) -> Result<(), String> {
    if !valid_wip_id(&id) || !is_hash(&base) || !is_hash(&commit) { return Err("Invalid snapshot".into()); }
    let _guard = SyncGuard::acquire(&project_path)?;
    let dir = PathBuf::from(&project_path);
    let reference = format!("refs/studio/wip/{id}");
    let present = { let (dir, commit) = (dir.clone(), commit.clone()); blocking(move || Ok(has_commit(&dir, &commit))).await? };
    if present {
        let (dir, reference, commit) = (dir.clone(), reference.clone(), commit.clone());
        blocking(move || git(&dir, &["update-ref", &reference, &commit]).map(|_| ())).await?;
    } else {
        fetch_from_peer(&app, dir.clone(), &machine, &peer_path, vec![reference.clone()], vec![format!("+{reference}:{reference}")], BundleKind::Wip).await?;
    }
    blocking(move || {
        // Il ref ricevuto deve valere esattamente il commit dichiarato (B2) e
        // quel commit deve avere `base` come genitore: si rifiuta un albero
        // arbitrario gia' presente nel repository.
        let received = git(&dir, &["rev-parse", "--verify", &reference])?;
        if received != commit { return Err("Snapshot mismatch".into()); }
        if git(&dir, &["rev-parse", &format!("{commit}^")])? != base {
            return Err("Istantanea non basata sul commit indicato".into());
        }
        // R-MI-59: anche la riapplicazione dell'istantanea e' una fusione a
        // tre vie, quindi il diario deve gia' avere l'unione per righe.
        journal_union_quiet(&dir);
        receive_snapshot(&dir, &id, &base, &commit)
    }).await
}

#[tauri::command]
pub async fn copy_wip_finish(project_path: String, id: String) -> Result<(), String> {
    if !valid_wip_id(&id) { return Err("Invalid snapshot".into()); }
    // RV-G8: `finish_snapshot` confronta il working tree e poi fa un
    // `read-tree --reset -u` distruttivo. Senza guardia una modifica scritta
    // fra il confronto e il reset spariva.
    let Some(_guard) = SyncGuard::acquire_waiting(&project_path)? else {
        return Err(crate::tr!(
            "Operazione Git già in corso per questo progetto: riprova fra un istante.",
            "Another Git operation is already running for this project: retry in a moment."
        )
        .to_string());
    };
    blocking(move || {
        let dir = Path::new(&project_path);
        if is_busy_in_backend(dir) {
            return Err(crate::tr!(
                "La copia è occupata da un agente o un'automazione",
                "The copy is busy with an agent or an automation"
            )
            .to_string());
        }
        // S11-G3: lo svuotamento finale non si sovrappone a un merge, rebase,
        // cherry-pick o revert dell'utente.
        if let Some(refusal) = mutation_refusal(dir) {
            return Err(refusal);
        }
        finish_snapshot(dir, &id)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(dir: &Path, args: &[&str]) -> String {
        let mut cmd = Command::new("git");
        cmd.current_dir(dir).args(args).envs(STUDIO_IDENTITY);
        crate::git_env::sanitize(&mut cmd);
        let out = cmd.output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// Fine riga deterministico nei repository di test (RV-G1).
    ///
    /// Su Windows il gitconfig di sistema nasce con `core.autocrlf=true`, e
    /// dopo D1 Studio rispetta quella configurazione: i file scritti sul disco
    /// diventano CRLF, ed e' corretto. Questi test pero' confrontano i byte
    /// letti dopo un ripristino con quelli scritti, quindi vogliono un
    /// repository senza conversione. I test dedicati al CRLF riaccendono
    /// l'opzione esplicitamente.
    fn autocrlf_off(dir: &Path) {
        run(dir, &["config", "core.autocrlf", "false"]);
    }

    fn commit(dir: &Path, file: &str, content: &str) -> String {
        if let Some(parent) = dir.join(file).parent() { std::fs::create_dir_all(parent).unwrap(); }
        std::fs::write(dir.join(file), content).unwrap();
        run(dir, &["add", "-A"]);
        run(dir, &["commit", "-q", "-m", file]);
        run(dir, &["rev-parse", "HEAD"])
    }

    /// Crea un link, o risponde `false` se il sistema non lo permette
    /// (Windows senza privilegi): il test che lo usa si salta, invece di
    /// fallire per l'ambiente.
    fn make_symlink(target: &Path, link: &Path, to_dir: bool) -> bool {
        #[cfg(unix)]
        {
            let _ = to_dir;
            std::os::unix::fs::symlink(target, link).is_ok()
        }
        #[cfg(windows)]
        {
            if to_dir {
                std::os::windows::fs::symlink_dir(target, link).is_ok()
            } else {
                std::os::windows::fs::symlink_file(target, link).is_ok()
            }
        }
    }

    /// Il bersaglio del link: quello vero o, su Windows con `core.symlinks`
    /// spento, il testo che git scrive al suo posto.
    fn link_text(path: &Path) -> String {
        match std::fs::read_link(path) {
            Ok(target) => target.to_string_lossy().to_string(),
            Err(_) => std::fs::read_to_string(path).unwrap_or_default(),
        }
    }

    /// Due copie dello stesso repository, senza origin: come due macchine.
    fn pair() -> (TempPath, PathBuf, PathBuf) {
        let root = TempPath::new("");
        std::fs::create_dir_all(&root.0).unwrap();
        let root_path = root.0.clone();
        let mac = root_path.join("mac");
        let win = root_path.join("win");
        std::fs::create_dir_all(&mac).unwrap();
        run(&mac, &["init", "-q", "-b", "main"]);
        autocrlf_off(&mac);
        commit(&mac, "a.txt", "a");
        // `-c core.autocrlf=false` vale gia' per il checkout del clone: senza,
        // su Windows il working tree uscirebbe in CRLF e la config scritta
        // dopo lo lascerebbe cosi'.
        run(&root_path, &["-c", "core.autocrlf=false", "clone", "-q", mac.to_str().unwrap(), win.to_str().unwrap()]);
        autocrlf_off(&win);
        run(&win, &["remote", "remove", "origin"]);
        (root, mac, win)
    }

    /// Il viaggio di un pacchetto senza collegamento: aperto sull'host, letto
    /// a pezzi e ricomposto come fa `fetch_from_peer` (R-MI-33).
    fn transfer(ticket: BundleTicket, wip: bool) -> TempPath {
        let mut writer = BundleWriter::new(&ticket).unwrap();
        while writer.written < ticket.size {
            let chunk = read_bundle_chunk(&ticket.id, writer.written, wip).unwrap();
            writer.push(&chunk).unwrap();
        }
        writer.finish().unwrap()
    }

    /// Porta in `target` i commit di `source`, come il giro di rete vero.
    fn fetch_into(target: &Path, source: &Path, machine: &str) {
        let peer = heads(source).unwrap();
        let missing: Vec<&BranchHead> = peer.iter().filter(|head| !has_commit(target, &head.commit)).collect();
        if missing.is_empty() { return; }
        let refs: Vec<String> = missing.iter().map(|head| format!("refs/heads/{}", head.name)).collect();
        let bundle = transfer(create_bundle(source, &refs, &local_tips(target).unwrap()).unwrap(), false);
        let specs: Vec<String> = missing.iter().map(|head| format!("+refs/heads/{0}:{1}{0}", head.name, tracking_prefix(machine))).collect();
        fetch_bundle(target, &bundle.0, &specs).unwrap();
    }

    /// Un giro di sincronizzazione di `target` verso `source` con l'id della
    /// macchina di qui: serve a scegliere chi unisce il diario (R-MI-48).
    fn sync_as(target: &Path, source: &Path, machine: &str, local_id: Option<&str>, busy: &[String]) -> Vec<BranchSync> {
        fetch_into(target, source, machine);
        let peer = heads(source).unwrap();
        reconcile(target, machine, local_id, &peer, busy).unwrap()
    }

    /// Un giro di sincronizzazione di `win` verso `mac`, senza collegamento.
    /// L'id locale e' maggiore di quello del peer: se il diario diverge e'
    /// l'altra macchina a unirlo.
    fn sync(win: &Path, mac: &Path, busy: &[String]) -> Vec<BranchSync> {
        sync_as(win, mac, "mac", Some("zz-local"), busy)
    }

    #[test]
    fn a_copy_that_is_only_behind_fast_forwards_without_origin() {
        let (_root, mac, win) = pair();
        let head = commit(&mac, "b.txt", "b");
        let report = sync(&win, &mac, &[]);
        assert_eq!(report[0].state, BranchState::Advanced);
        assert_eq!(report[0].behind, 1);
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), head);
        assert_eq!(std::fs::read_to_string(win.join("b.txt")).unwrap(), "b");
        assert_eq!(run(&win, &["rev-parse", "refs/studio/mac/heads/main"]), head);
        // Un secondo giro trova le copie allineate e non chiede pacchetti.
        assert_eq!(sync(&win, &mac, &[])[0].state, BranchState::Equal);
    }

    #[test]
    fn a_busy_copy_waits_instead_of_moving() {
        let (_root, mac, win) = pair();
        commit(&mac, "b.txt", "b");
        let report = sync(&win, &mac, &[win.to_string_lossy().to_string()]);
        assert_eq!((report[0].state, report[0].reason.as_deref()), (BranchState::Pending, Some("busy")));
        assert_eq!(sync(&win, &mac, &[])[0].state, BranchState::Advanced);
    }

    #[test]
    fn a_dirty_file_the_incoming_commits_do_not_touch_advances_and_keeps_the_change() {
        // R-MI-47: il diario scritto e non committato non blocca piu' i commit
        // che toccano altri file.
        let (_root, mac, win) = pair();
        std::fs::create_dir_all(win.join("docs/diario")).unwrap();
        std::fs::create_dir_all(mac.join("docs/diario")).unwrap();
        std::fs::write(mac.join("docs/diario/2026-11.md"), "# Diario\n").unwrap();
        run(&mac, &["add", "-A"]);
        run(&mac, &["commit", "-q", "-m", "diario"]);
        sync(&win, &mac, &[]);
        let head = commit(&mac, "src/a.ts", "export {};\n");
        std::fs::write(win.join("docs/diario/2026-11.md"), "# Diario\n- voce locale\n").unwrap();
        let report = sync(&win, &mac, &[]);
        assert_eq!((report[0].state, report[0].behind), (BranchState::Advanced, 1));
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), head);
        assert_eq!(std::fs::read_to_string(win.join("docs/diario/2026-11.md")).unwrap(), "# Diario\n- voce locale\n");
        assert_eq!(run(&win, &["status", "--porcelain"]), "M docs/diario/2026-11.md");
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), "", "niente in stage");
    }

    /// `o.txt` presente su entrambe le copie, cosi' una modifica locale e una
    /// remota hanno una base comune su cui fare la fusione a tre vie.
    fn pair_with_shared_file(mac: &Path, win: &Path) {
        commit(mac, "o.txt", "l1\nl2\nl3\n");
        sync(win, mac, &[]);
    }

    /// RV11-06: un file riscritto con la stessa dimensione e la stessa data
    /// della versione in stage, con l'indice scritto nello stesso istante
    /// («racily clean»), risulta cambiato anche sulla copia dell'indice. Prima
    /// la copia aveva una data piu' recente, `add -A` si fidava delle stat e
    /// la verifica del ritorno indietro falliva a caso lasciando il backup.
    #[test]
    fn a_racily_clean_file_is_read_on_the_index_copy() {
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        run(&win, &["config", "core.checkStat", "minimal"]);
        let past = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        let stamp = |path: &Path| std::fs::File::options().write(true).open(path).unwrap().set_modified(past).unwrap();
        let file = win.join("o.txt");
        std::fs::write(&file, "in stage\nl2\nl3\n").unwrap();
        stamp(&file);
        run(&win, &["add", "o.txt"]);
        std::fs::write(&file, "l1\nl2\nsu disco\n").unwrap();
        stamp(&file);
        stamp(&index_path_of(&win).unwrap());
        let tree = worktree_tree(&win).unwrap();
        assert_eq!(run(&win, &["cat-file", "-p", &format!("{tree}:o.txt")]), "l1\nl2\nsu disco");
    }

    #[test]
    fn dirty_changes_that_the_incoming_commits_touch_are_reapplied_cleanly() {
        // R-MI-47: parti diverse dello stesso file si uniscono e la modifica
        // locale resta, non in stage.
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        commit(&mac, "o.txt", "rem\nl2\nl3\n");
        std::fs::write(win.join("o.txt"), "l1\nl2\nloc\n").unwrap();
        let report = sync(&win, &mac, &[]);
        assert_eq!(report[0].state, BranchState::Advanced, "{:?}", report[0].reason);
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), run(&mac, &["rev-parse", "HEAD"]));
        assert_eq!(std::fs::read_to_string(win.join("o.txt")).unwrap(), "rem\nl2\nloc\n");
        assert_eq!(run(&win, &["status", "--porcelain"]), "M o.txt");
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), "", "modifica non in stage");
    }

    #[test]
    fn a_conflicting_reapply_leaves_head_and_files_untouched() {
        // R-MI-47: se le modifiche locali non si riapplicano, la copia torna
        // esattamente com'era e il motivo nomina il file.
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        commit(&mac, "o.txt", "remote\n");
        std::fs::write(win.join("o.txt"), "local\n").unwrap();
        let before = run(&win, &["rev-parse", "HEAD"]);
        let report = sync(&win, &mac, &[]);
        assert_eq!(report[0].state, BranchState::Pending);
        assert_eq!(report[0].reason.as_deref(), Some("conflict:o.txt"));
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), before);
        assert_eq!(std::fs::read_to_string(win.join("o.txt")).unwrap(), "local\n");
        assert_eq!(run(&win, &["status", "--porcelain"]), "M o.txt");
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), "", "modifica non in stage");
        // Nessun file di appoggio lasciato indietro dalla fusione.
        assert_eq!(run(&win, &["ls-files", "-u"]), "");
        // S11-G2: nessuna scrittura, quindi il backup non resta in piedi.
        assert_eq!(run(&win, &["for-each-ref", "refs/studio/pending-restore"]), "");
    }

    /// F1: un link nuovo non tracciato non impedisce l'avanzamento. Il
    /// confronto per tipo di voce lo riconosce e lo toglie prima di svuotare
    /// la cartella, poi la riapplicazione lo rimette al suo posto.
    #[test]
    fn un_symlink_non_tracciato_non_impedisce_l_avanzamento() {
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        std::fs::create_dir_all(win.join("cartella")).unwrap();
        std::fs::write(win.join("cartella/x.txt"), "x\n").unwrap();
        let link_file = win.join("link-file");
        let link_dir = win.join("link-cartella");
        if !make_symlink(Path::new("o.txt"), &link_file, false) {
            return;
        }
        if !make_symlink(Path::new("cartella"), &link_dir, true) {
            return;
        }
        // L'altra macchina tocca `o.txt`, che qui e' modificato: si passa
        // dall'istantanea (il caso in cui il link spariva dalle modifiche).
        commit(&mac, "o.txt", "rem\nl2\nl3\n");
        std::fs::write(win.join("o.txt"), "l1\nl2\nloc\n").unwrap();
        let report = sync(&win, &mac, &[]);
        assert_eq!(report[0].state, BranchState::Advanced, "{:?}", report[0].reason);
        assert_eq!(link_text(&link_file), "o.txt", "il link al file e' rimasto");
        assert_eq!(link_text(&link_dir), "cartella", "il link alla cartella e' rimasto");
        assert_eq!(std::fs::read_to_string(win.join("o.txt")).unwrap(), "rem\nl2\nloc\n");
        assert_eq!(run(&win, &["for-each-ref", "refs/studio/pending-restore"]), "");
    }

    /// F1: un link che non combacia con l'istantanea non viene toccato. Git
    /// proteggera' il percorso, ma il file dell'utente resta.
    #[test]
    fn un_link_diverso_dall_istantanea_non_viene_tolto() {
        let (_root, _mac, win) = pair();
        std::fs::write(win.join("bersaglio.txt"), "b\n").unwrap();
        let link = win.join("link");
        if !make_symlink(Path::new("bersaglio.txt"), &link, false) {
            return;
        }
        let snapshot = local_snapshot(&win).unwrap().expect("cartella sporca");
        // L'utente cambia il bersaglio del link dopo l'istantanea.
        std::fs::remove_file(&link).unwrap();
        assert!(make_symlink(Path::new("a.txt"), &link, false));
        clear_worktree(&win, &snapshot).unwrap();
        assert_eq!(link_text(&link), "a.txt", "il link cambiato resta dov'e'");
    }

    /// G3: l'avviso del backup accodato a un motivo non diventa un file in
    /// conflitto, e un motivo di conflitto resta un elenco di soli file.
    #[test]
    fn un_avviso_del_backup_non_diventa_un_file_in_conflitto() {
        let files = conflict_files(
            "conflict:a.txt,b.txt\nLe modifiche restano nel riferimento refs/studio/pending-restore/x: ripristinale quando la cartella è libera.",
        );
        assert_eq!(files, vec!["a.txt".to_string(), "b.txt".to_string()]);
        assert_eq!(
            reason_with_hint("conflict:a.txt".to_string(), Some("avviso".to_string())),
            "conflict:a.txt",
            "un motivo di conflitto resta un elenco di file"
        );
        let other = reason_with_hint("git merge fallito".to_string(), Some("avviso".to_string()));
        assert!(other.contains("avviso"), "{other}");
    }

    /// G3: il rifiuto per un'operazione in corso nomina la cartella che la
    /// blocca, cosi' per una branch in uso si riconosce la corsia.
    #[test]
    fn il_rifiuto_nomina_la_cartella_della_corsia() {
        let (_root, _mac, win) = pair();
        let head = run(&win, &["rev-parse", "HEAD"]);
        std::fs::write(win.join(".git/MERGE_HEAD"), format!("{head}\n")).unwrap();
        let refusal = mutation_refusal(&win).expect("un merge in corso ferma l'operazione");
        assert!(
            refusal.contains(&win.to_string_lossy().to_string()),
            "la cartella non compare nel messaggio: {refusal}"
        );
    }

    /// S11-G1: un file con la versione A in stage e la versione B su disco,
    /// piu' un file nuovo in stage. L'avanzamento riapplica entrambe le
    /// versioni sul nuovo HEAD senza accorparle, e il backup persistente si
    /// consuma solo a stato verificato.
    #[test]
    fn an_advance_keeps_staged_and_unstaged_apart_and_consumes_its_backup() {
        let (_root, mac, win) = pair();
        // Sei righe: le tre modifiche (arrivo, stage, disco) restano separate
        // da righe intatte, come in un file di codice vero.
        commit(&mac, "o.txt", "l1\nl2\nl3\nl4\nl5\nl6\n");
        sync(&win, &mac, &[]);
        commit(&mac, "o.txt", "l1\nl2\nrem\nl4\nl5\nl6\n");
        std::fs::write(win.join("o.txt"), "in stage\nl2\nl3\nl4\nl5\nl6\n").unwrap();
        run(&win, &["add", "o.txt"]);
        std::fs::write(win.join("o.txt"), "l1\nl2\nl3\nl4\nl5\nsu disco\n").unwrap();
        std::fs::write(win.join("nuovo.txt"), "nuovo\n").unwrap();
        run(&win, &["add", "nuovo.txt"]);
        let staged_before = run(&win, &["diff", "--cached", "--name-only"]);
        assert_eq!(staged_before, "nuovo.txt\no.txt");

        let report = sync(&win, &mac, &[]);
        assert_eq!(report[0].state, BranchState::Advanced, "{:?}", report[0].reason);
        assert_eq!(
            run(&win, &["for-each-ref", "refs/studio/pending-restore"]),
            "",
            "il backup si consuma a stato verificato"
        );
        // Le due versioni restano distinte: in stage quella dell'utente, su
        // disco la sua.
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), "nuovo.txt\no.txt");
        assert_eq!(run(&win, &["show", ":o.txt"]), "in stage\nl2\nrem\nl4\nl5\nl6");
        assert_eq!(run(&win, &["show", ":nuovo.txt"]), "nuovo");
        assert_eq!(
            std::fs::read_to_string(win.join("o.txt")).unwrap(),
            "l1\nl2\nrem\nl4\nl5\nsu disco\n"
        );
        assert_eq!(std::fs::read_to_string(win.join("nuovo.txt")).unwrap(), "nuovo\n");
    }

    /// S11-G1: se la versione in stage non si riapplica, si torna
    /// esattamente allo stato iniziale (HEAD, stage, disco, contenuti) e il
    /// riferimento del backup non resta in piedi.
    #[test]
    fn an_advance_that_cannot_reapply_the_staged_version_rolls_back() {
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        // Il commit in arrivo tocca la prima riga, la stessa della versione in
        // stage: l'indice non si riapplica.
        commit(&mac, "o.txt", "rem\nl2\nl3\n");
        std::fs::write(win.join("o.txt"), "in stage\nl2\nl3\n").unwrap();
        run(&win, &["add", "o.txt"]);
        std::fs::write(win.join("o.txt"), "l1\nl2\nsu disco\n").unwrap();
        let head_before = run(&win, &["rev-parse", "HEAD"]);
        let staged_before = run(&win, &["diff", "--cached", "--name-only"]);

        let report = sync(&win, &mac, &[]);
        assert_eq!(report[0].state, BranchState::Pending);
        assert_eq!(report[0].reason.as_deref(), Some("conflict:o.txt"));
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), head_before, "HEAD torna indietro");
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), staged_before);
        assert_eq!(run(&win, &["diff", "--name-only"]), "o.txt");
        assert_eq!(run(&win, &["show", ":o.txt"]), "in stage\nl2\nl3");
        assert_eq!(
            std::fs::read_to_string(win.join("o.txt")).unwrap(),
            "l1\nl2\nsu disco\n"
        );
        assert_eq!(run(&win, &["for-each-ref", "refs/studio/pending-restore"]), "");
    }

    /// S11-G3: la principale e' libera, ma nella corsia c'e' un'unione ferma.
    /// Il fast-forward della corsia si ferma e non tocca ne' indice ne' file.
    #[test]
    fn a_merge_in_a_lane_stops_the_fast_forward_there() {
        let (root, mac, win) = pair();
        run(&mac, &["branch", "lane"]);
        let lane = root.0.join("win-lane");
        run(&win, &["worktree", "add", "-q", "-b", "lane", lane.to_str().unwrap()]);
        run(&mac, &["checkout", "-q", "lane"]);
        commit(&mac, "peer.txt", "peer");
        // Il riferimento dell'altra macchina arriva nella copia principale,
        // che resta libera.
        fetch_into(&win, &mac, "mac");
        // Nella corsia: unione ferma prima del commit, come l'utente a meta'.
        run(&lane, &["merge", "--no-ff", "--no-commit", "refs/studio/mac/heads/lane"]);
        assert!(git(&lane, &["rev-parse", "--verify", "-q", "MERGE_HEAD"]).is_ok());
        let head_before = run(&lane, &["rev-parse", "HEAD"]);
        let index_before = run(&lane, &["ls-files", "-s"]);
        let files_before = run(&lane, &["status", "--porcelain"]);
        assert_eq!(run(&win, &["status", "--porcelain"]), "", "la principale è libera");

        let report = sync(&win, &mac, &[]);
        let lane_sync = report.iter().find(|branch| branch.name == "lane").unwrap();
        assert_eq!(lane_sync.state, BranchState::Pending, "{:?}", lane_sync.reason);
        let reason = lane_sync.reason.clone().unwrap_or_default();
        assert!(reason.to_lowercase().contains("merge"), "la corsia che blocca: {reason}");
        assert_eq!(run(&lane, &["rev-parse", "HEAD"]), head_before);
        assert!(git(&lane, &["rev-parse", "--verify", "-q", "MERGE_HEAD"]).is_ok(), "MERGE_HEAD intatto");
        assert_eq!(run(&lane, &["ls-files", "-s"]), index_before);
        assert_eq!(run(&lane, &["status", "--porcelain"]), files_before);
        run(&lane, &["merge", "--abort"]);
    }

    /// S11-G3: con una divergenza e file sovrapposti nella corsia, l'unione
    /// automatica non annulla il merge in conflitto dell'utente.
    #[test]
    fn a_merge_in_a_lane_blocks_the_automatic_union() {
        let (root, mac, win) = pair();
        run(&mac, &["branch", "lane"]);
        let lane = root.0.join("win-lane");
        run(&win, &["worktree", "add", "-q", "-b", "lane", lane.to_str().unwrap()]);
        run(&mac, &["checkout", "-q", "lane"]);
        // Il commit da unire tocca la stessa riga del commit locale.
        commit(&mac, "shared.txt", "peer\n");
        fetch_into(&win, &mac, "mac");
        let local = commit(&lane, "shared.txt", "local\n");
        // Merge in conflitto lasciato aperto nella corsia.
        let mut cmd = Command::new("git");
        cmd.current_dir(&lane)
            .args(["merge", "refs/studio/mac/heads/lane"])
            .envs(STUDIO_IDENTITY);
        crate::git_env::sanitize(&mut cmd);
        let merge = cmd.output().unwrap();
        assert!(!merge.status.success(), "il merge doveva confliggere");
        assert!(git(&lane, &["rev-parse", "--verify", "-q", "MERGE_HEAD"]).is_ok());
        let unmerged_before = run(&lane, &["ls-files", "-u"]);
        let markers_before = std::fs::read_to_string(lane.join("shared.txt")).unwrap();
        assert!(markers_before.contains("<<<<<<<"), "{markers_before}");

        let report = sync(&win, &mac, &[]);
        let lane_sync = report.iter().find(|branch| branch.name == "lane").unwrap();
        assert_eq!(lane_sync.state, BranchState::Pending, "{:?}", lane_sync.reason);
        let reason = lane_sync.reason.clone().unwrap_or_default();
        assert!(reason.to_lowercase().contains("merge"), "{reason}");
        assert_eq!(run(&lane, &["rev-parse", "HEAD"]), local);
        assert_eq!(run(&lane, &["ls-files", "-u"]), unmerged_before);
        assert_eq!(
            std::fs::read_to_string(lane.join("shared.txt")).unwrap(),
            markers_before
        );
        // L'unione non ha creato un commit di unione: nessun riferimento
        // spostato e nessun oggetto orfano usato.
        assert_eq!(run(&lane, &["rev-parse", "refs/heads/lane"]), local);
        run(&lane, &["merge", "--abort"]);
    }

    #[test]
    fn commits_on_both_copies_that_conflict_diverge_and_nothing_moves() {
        // R-MI-61: solo un conflitto vero lascia la divergenza; qui entrambe
        // le copie riscrivono la stessa riga dello stesso file.
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        commit(&mac, "o.txt", "dal mac\n");
        let mine = commit(&win, "o.txt", "dal win\n");
        let report = sync(&win, &mac, &[]);
        assert_eq!((report[0].state, report[0].ahead, report[0].behind), (BranchState::Diverged, 1, 1));
        assert_eq!(report[0].reason.as_deref(), Some("conflict:o.txt"));
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), mine);
        assert_eq!(std::fs::read_to_string(win.join("o.txt")).unwrap(), "dal win\n");
        assert_eq!(run(&win, &["status", "--porcelain"]), "");
    }

    #[test]
    fn a_clean_divergence_merges_whatever_the_machine_ids() {
        // R-MI-61/D4: non esiste piu' la macchina che aspetta l'altra. File
        // diversi uniti da git: la copia con id maggiore unisce per prima.
        let (_root, mac, win) = pair();
        commit(&mac, "b.txt", "b");
        let mine = commit(&win, "c.txt", "c");
        let report = sync(&win, &mac, &[]);
        assert_eq!((report[0].state, report[0].behind), (BranchState::Merged, 1));
        assert_eq!(report[0].reason, None, "non e' un'unione del solo diario");
        let union = run(&win, &["rev-parse", "HEAD"]);
        assert_ne!(union, mine);
        // Id canonico: `"mac" < "zz-local"`, quindi il primo genitore e' la
        // cima di `mac` e il secondo la mia.
        let parents = run(&win, &["rev-list", "--parents", "-n", "1", "HEAD"]);
        let mut parents = parents.split_whitespace();
        assert_eq!(parents.next(), Some(union.as_str()));
        assert_eq!(parents.next(), Some(run(&mac, &["rev-parse", "HEAD"]).as_str()), "primo genitore: id minore");
        assert_eq!(parents.next(), Some(mine.as_str()));
        assert_eq!(parents.next(), None);
        for file in ["b.txt", "c.txt"] {
            assert!(win.join(file).exists(), "{file}");
        }
        assert_eq!(run(&win, &["status", "--porcelain"]), "");
    }

    #[test]
    fn two_machines_build_the_same_union_commit_independently() {
        // D4: genitori in ordine canonico, date dei genitori, messaggio fisso.
        // Le due copie costruiscono lo stesso hash senza parlarsi.
        let (_root, mac, win) = pair();
        commit(&mac, "b.txt", "b");
        commit(&win, "c.txt", "c");
        fetch_into(&mac, &win, "win");
        fetch_into(&win, &mac, "mac");
        let win_head = run(&win, &["rev-parse", "HEAD"]);
        let mac_head = run(&mac, &["rev-parse", "HEAD"]);
        // Id minore: `win`. L'ordine canonico e' (win, mac) su entrambe.
        let here = merge_commit(&win, &win_head, &mac_head).unwrap();
        let there = merge_commit(&mac, &win_head, &mac_head).unwrap();
        assert_eq!(here, there, "stesso albero, stessi genitori, stesse date");
        // E nessuna data "adesso": il commit e' datato come il genitore piu'
        // recente.
        let dates = run(&win, &["show", "-s", "--format=%ct", &here]);
        for parent in [&win_head, &mac_head] {
            let date = run(&win, &["show", "-s", "--format=%ct", parent]);
            assert!(dates.as_str() >= date.as_str(), "data non dal futuro");
        }
        let message = run(&win, &["show", "-s", "--format=%s", &here]);
        assert_eq!(message, MERGE_MESSAGE);
    }

    #[test]
    fn a_merge_while_an_agent_works_here_waits_with_the_reason() {
        // R-MI-61: unione senza conflitti ma cartella occupata → `pending`,
        // non `diverged`, e niente si muove.
        let (_root, mac, win) = pair();
        commit(&mac, "b.txt", "b");
        let mine = commit(&win, "c.txt", "c");
        let report = sync(&win, &mac, &[win.to_string_lossy().to_string()]);
        assert_eq!((report[0].state, report[0].reason.as_deref()), (BranchState::Pending, Some("busy")));
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), mine);
        // Libera la cartella, il giro dopo unisce.
        assert_eq!(sync(&win, &mac, &[])[0].state, BranchState::Merged);
    }

    /// Diario di partenza condiviso, poi una voce per parte.
    fn diverged_journal(mac: &Path, win: &Path) -> (String, String) {
        std::fs::create_dir_all(mac.join("docs/diario")).unwrap();
        std::fs::write(mac.join("docs/diario/2026-11.md"), "# Diario\n\n## 2026-11-23\n- base\n").unwrap();
        run(mac, &["add", "-A"]);
        run(mac, &["commit", "-q", "-m", "diario"]);
        sync(win, mac, &[]);
        std::fs::write(mac.join("docs/diario/2026-11.md"), "# Diario\n\n## 2026-11-23\n- base\n- dal mac\n").unwrap();
        let theirs = commit(mac, "docs/diario/2026-11.md", "# Diario\n\n## 2026-11-23\n- base\n- dal mac\n");
        let mine = commit(win, "docs/diario/2026-11.md", "# Diario\n\n## 2026-11-23\n- base\n- dal win\n");
        (mine, theirs)
    }

    #[test]
    fn a_divergence_only_in_the_journal_merges_with_reason_journal() {
        // R-MI-59/R-MI-61: l'attributo rende l'unione per righe, quindi due
        // righe aggiunte nello stesso file non confliggono. Il motivo dice
        // che era solo il diario.
        let (_root, mac, win) = pair();
        let (mine, theirs) = diverged_journal(&mac, &win);
        let report = sync_as(&win, &mac, "mac", Some("aaa-local"), &[]);
        assert_eq!(report[0].state, BranchState::Merged, "{:?}", report[0].reason);
        assert_eq!(report[0].reason.as_deref(), Some("journal"));
        let merger = run(&win, &["rev-parse", "HEAD"]);
        assert_ne!(merger, mine);
        assert_ne!(merger, theirs);
        // Genitori nell'ordine canonico degli id: `aaa-local` < `mac`, quindi
        // la mia cima (`mine`) e' il primo genitore.
        let parents = run(&win, &["rev-list", "--parents", "-n", "1", "HEAD"]);
        let mut parents = parents.split_whitespace();
        assert_eq!(parents.next(), Some(merger.as_str()));
        assert_eq!(parents.next(), Some(mine.as_str()), "primo genitore: ours");
        assert_eq!(parents.next(), Some(theirs.as_str()), "secondo genitore: theirs");
        assert_eq!(parents.next(), None);
        let journal = std::fs::read_to_string(win.join("docs/diario/2026-11.md")).unwrap();
        assert!(journal.contains("- dal mac"), "{journal}");
        assert!(journal.contains("- dal win"), "{journal}");
        assert_eq!(run(&win, &["status", "--porcelain"]), "", "cartella pulita");
    }

    #[test]
    fn only_the_files_declared_in_the_local_attributes_count_as_growing() {
        // La classificazione deve coincidere con `UNION_ATTRIBUTES`: se
        // divergesse, due macchine unirebbero un file e la striscia direbbe
        // «conflitto risolto» su un file che nessuno ha unito per righe.
        for growing in ["docs/diario/2026-11.md", "docs/diario/2026/11.md", "./docs/diario/2026-11.md",
            "CHANGELOG.md", "CHANGELOG.en.md", "docs/progetto/scopo.md",
            "./CHANGELOG.md", "/docs/progetto/scopo.md"] {
            assert!(is_growing_file(growing), "{growing} doveva essere un file che cresce");
        }
        for other in ["a.txt", "src/a.ts", "README.md", "docs/progetto/sub/scopo.md",
            "docs/progetto/scopo.txt", "CHANGELOG.md.bak", "docs/altro.md", "docs/diario",
            // Il diario unisce solo i file di testo: un binario no.
            "docs/diario/schema.pdf", "docs/diario/foto.png", "docs/diario/schema.md.bak"] {
            assert!(!is_growing_file(other), "{other} non deve valere come file che cresce");
        }
    }

    #[test]
    fn a_divergence_in_changelog_and_project_docs_merges_with_reason_journal() {
        // R-MI-72: come il diario, anche `CHANGELOG*.md` e `docs/progetto/*.md`
        // si uniscono per righe e l'esito benigno si racconta come tale.
        let (_root, mac, win) = pair();
        commit(&mac, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n");
        commit(&mac, "docs/progetto/scopo.md", "# Scopo\n\n## Base\n");
        sync(&win, &mac, &[]);
        let theirs = commit(&mac, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n- dal mac\n");
        commit(&mac, "docs/progetto/scopo.md", "# Scopo\n\n## Base\n- dal mac\n");
        let mine = commit(&win, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n- dal win\n");
        commit(&win, "docs/progetto/scopo.md", "# Scopo\n\n## Base\n- dal win\n");

        let report = sync_as(&win, &mac, "mac", Some("aaa-local"), &[]);
        assert_eq!(report[0].state, BranchState::Merged, "{:?}", report[0].reason);
        assert_eq!(report[0].reason.as_deref(), Some("journal"), "esito benigno, non un conflitto");
        let merger = run(&win, &["rev-parse", "HEAD"]);
        assert_ne!(merger, mine);
        assert_ne!(merger, theirs);
        let changelog = std::fs::read_to_string(win.join("CHANGELOG.md")).unwrap();
        assert!(changelog.contains("- dal mac") && changelog.contains("- dal win"), "{changelog}");
        assert!(!changelog.contains("<<<<<<<"), "{changelog}");
        let scopo = std::fs::read_to_string(win.join("docs/progetto/scopo.md")).unwrap();
        assert!(scopo.contains("- dal mac") && scopo.contains("- dal win"), "{scopo}");
    }

    #[test]
    fn a_merge_that_touches_code_is_not_reported_as_a_diary_merge() {
        // Il motivo `journal` e' riservato ai file che crescono per righe: un
        // unione che tocca del codice e' un'unione vera (R-MI-72).
        let (_root, mac, win) = pair();
        commit(&mac, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n");
        sync(&win, &mac, &[]);
        commit(&mac, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n- dal mac\n");
        commit(&mac, "src/a.ts", "export const a = 1;\n");
        commit(&win, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n- dal win\n");
        commit(&win, "src/b.ts", "export const b = 2;\n");

        let report = sync_as(&win, &mac, "mac", Some("aaa-local"), &[]);
        assert_eq!(report[0].state, BranchState::Merged, "{:?}", report[0].reason);
        assert_eq!(report[0].reason, None, "un'unione con codice non e' «solo diario»");
    }

    #[test]
    fn the_other_machine_fast_forwards_to_the_same_union_commit() {
        // R-MI-61/D4: non c'e' piu' una macchina che aspetta. Anche l'altra
        // unisce se le tocca, e siccome l'ordine e le date sono fissi produce
        // lo stesso hash: nessuna catena di unioni.
        let (_root, mac, win) = pair();
        let (_mine, _theirs) = diverged_journal(&mac, &win);
        // La macchina con id maggiore unisce per prima.
        let merged = sync_as(&win, &mac, "mac", Some("zzz-local"), &[]);
        assert_eq!(merged[0].state, BranchState::Merged);
        let union = run(&win, &["rev-parse", "HEAD"]);
        // L'altra copia legge l'unione e avanza dritta alla stessa cima.
        let follower = sync_as(&mac, &win, "win", Some("aaa-local"), &[]);
        assert_eq!(follower[0].state, BranchState::Advanced);
        assert_eq!(run(&mac, &["rev-parse", "HEAD"]), union);
        assert_eq!(sync_as(&mac, &win, "win", Some("aaa-local"), &[])[0].state, BranchState::Equal);
    }

    #[test]
    fn two_machines_merging_at_once_produce_the_same_commit() {
        // D4: nessuna attesa, nessun commit di unione doppio. Con le stesse
        // due cime e l'ordine canonico l'unione e' identica anche provata da
        // entrambe le parti.
        let (_root, mac, win) = pair();
        let (mine, theirs) = diverged_journal(&mac, &win);
        fetch_into(&win, &mac, "mac");
        fetch_into(&mac, &win, "win");
        // `aaa-local` < `mac`: primo genitore la cima di win, secondo quella di
        // mac, su qualunque macchina si costruisca.
        let from_win = merge_commit(&win, &mine, &theirs).unwrap();
        let from_mac = merge_commit(&mac, &mine, &theirs).unwrap();
        assert_eq!(from_win, from_mac);
        let date = |dir: &Path, commit: &str| run(dir, &["show", "-s", "--format=%ct", commit]);
        assert_eq!(run(&win, &["show", "-s", "--format=%s", &from_win]), MERGE_MESSAGE);
        assert_eq!(date(&win, &from_win), date(&win, &theirs).max(date(&win, &mine)));
    }

    #[test]
    fn a_conflict_with_source_files_stays_diverged_and_touches_nothing() {
        // R-MI-22: con un conflitto vero la striscia resta, nomina il file e
        // la copia non si muove.
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        commit(&mac, "o.txt", "dal mac\n");
        let before = commit(&win, "o.txt", "dal win\n");
        let dirty = run(&win, &["status", "--porcelain"]);
        let report = sync_as(&win, &mac, "mac", Some("aaa-local"), &[]);
        assert_eq!(report[0].state, BranchState::Diverged);
        assert_eq!(report[0].reason.as_deref(), Some("conflict:o.txt"));
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), before);
        assert_eq!(run(&win, &["status", "--porcelain"]), dirty);
        assert_eq!(std::fs::read_to_string(win.join("o.txt")).unwrap(), "dal win\n");
        assert_eq!(run(&win, &["ls-files", "-u"]), "", "niente marcature di conflitto");
    }

    #[test]
    fn a_code_only_merge_keeps_every_file_and_has_no_journal_reason() {
        // R-MI-61: la regola del diario non si allarga ad altri file; l'unione
        // conserva gli altri file del mio albero.
        let (_root, mac, win) = pair();
        commit(&mac, "src/a.ts", "export const a = 1;\n");
        commit(&win, "src/b.ts", "export const b = 1;\n");
        fetch_into(&mac, &win, "win");
        fetch_into(&win, &mac, "mac");
        let peers = heads(&mac).unwrap();
        let merge = merge_branches(&win, "main", Some("aaa"), "zzz", &run(&win, &["rev-parse", "HEAD"]),
            &peers[0].commit, checked_out(&win).unwrap().get("main"), false, &[]).unwrap();
        assert_eq!(merge, Some(false), "non e' un'unione del solo diario");
        for file in ["src/a.ts", "src/b.ts", "a.txt"] {
            assert!(win.join(file).exists(), "{file}");
        }
        assert_eq!(run(&win, &["show", "HEAD:a.txt"]), "a");
    }

    #[test]
    fn a_dirty_journal_line_reapplies_over_an_incoming_line() {
        // R-MI-47 con R-MI-59: riga di diario non committata e riga
        // committata dall'altra copia nello stesso file. Prima l'avanzamento
        // restava `pending conflict:docs/diario/...` per sempre; con
        // l'attributo di unione il file contiene entrambe le righe e resta
        // modificato.
        let (_root, mac, win) = pair();
        diverged_journal(&mac, &win);
        // La mia riga resta non committata, come dopo un turno dell'agente.
        run(&win, &["reset", "-q", "HEAD~1"]);
        assert_eq!(run(&win, &["status", "--porcelain"]), "M docs/diario/2026-11.md");
        let behind = run(&win, &["rev-parse", "HEAD"]);
        let report = sync_as(&win, &mac, "mac", Some("aaa-local"), &[]);
        assert_eq!(report[0].state, BranchState::Advanced, "{:?}", report[0].reason);
        assert_ne!(run(&win, &["rev-parse", "HEAD"]), behind);
        let journal = std::fs::read_to_string(win.join("docs/diario/2026-11.md")).unwrap();
        assert!(journal.contains("- dal mac"), "{journal}");
        assert_eq!(run(&win, &["status", "--porcelain"]), "M docs/diario/2026-11.md");
    }

    #[test]
    fn the_journal_attribute_is_declared_once_and_keeps_other_lines() {
        // R-MI-59/R-MI-72: idempotente riga per riga, in
        // `<git-common-dir>/info/attributes`, e non tocca le regole gia'
        // scritte dall'utente.
        let (_root, mac, _win) = pair();
        std::fs::create_dir_all(mac.join("docs/diario")).unwrap();
        std::fs::write(mac.join("docs/diario/2026-11.md"), "# Diario\n").unwrap();
        run(&mac, &["add", "-A"]);
        run(&mac, &["commit", "-q", "-m", "diario"]);
        let attributes = mac.join(".git/info/attributes");
        std::fs::write(&attributes, "*.bin binary\n").unwrap();
        ensure_journal_union(&mac).unwrap();
        ensure_journal_union(&mac).unwrap();
        let content = std::fs::read_to_string(&attributes).unwrap();
        assert_eq!(content, "*.bin binary\ndocs/diario/**/*.md merge=union\nCHANGELOG*.md merge=union\ndocs/progetto/*.md merge=union\n");
        assert_eq!(run(&mac, &["check-attr", "merge", "--", "docs/diario/2026-11.md"]), "docs/diario/2026-11.md: merge: union");
        // `**/` copre anche le sottocartelle del diario.
        assert_eq!(run(&mac, &["check-attr", "merge", "--", "docs/diario/2026/11.md"]), "docs/diario/2026/11.md: merge: union");
        // Un binario del diario non e' testo: `merge=union` lo rovinerebbe.
        assert_eq!(run(&mac, &["check-attr", "merge", "--", "docs/diario/schema.pdf"]), "docs/diario/schema.pdf: merge: unspecified");
        assert_eq!(run(&mac, &["check-attr", "merge", "--", "docs/diario/foto.png"]), "docs/diario/foto.png: merge: unspecified");
        assert_eq!(run(&mac, &["check-attr", "merge", "--", "CHANGELOG.md"]), "CHANGELOG.md: merge: union");
        assert_eq!(run(&mac, &["check-attr", "merge", "--", "docs/progetto/architettura.md"]), "docs/progetto/architettura.md: merge: union");
        // Nessun altro file riceve la regola: il codice non si unisce per righe.
        assert_eq!(run(&mac, &["check-attr", "merge", "--", "a.txt"]), "a.txt: merge: unspecified");
        assert_eq!(run(&mac, &["check-attr", "merge", "--", "src/a.ts"]), "src/a.ts: merge: unspecified");
        // Vale anche nelle corsie, che condividono la cartella comune.
        let lane = mac.parent().unwrap().join("mac-lane");
        run(&mac, &["worktree", "add", "-q", "-b", "lane", lane.to_str().unwrap()]);
        ensure_journal_union(&lane).unwrap();
        assert_eq!(std::fs::read_to_string(&attributes).unwrap(), content);
    }

    #[test]
    fn a_repo_without_a_journal_still_gets_the_growing_file_rules() {
        // R-MI-72: `CHANGELOG*.md` e `docs/progetto/*.md` valgono in tutti i
        // progetti, non solo dove c'e' un diario.
        let (_root, mac, _win) = pair();
        ensure_journal_union(&mac).unwrap();
        let content = std::fs::read_to_string(mac.join(".git/info/attributes")).unwrap();
        assert!(content.contains("CHANGELOG*.md merge=union"), "{content}");
        assert!(content.contains("docs/progetto/*.md merge=union"), "{content}");
    }

    #[test]
    fn the_journal_attributes_of_a_non_utf8_file_survive() {
        // R-MI-59: `info/attributes` e' un file dell'utente e puo' contenere
        // byte che non sono UTF-8 (regole scritte a mano in un'altra
        // codifica). Prima la lettura con `read_to_string` falliva, il
        // ripiego vuoto faceva riscrivere il file con le sole righe di Studio
        // e le regole dell'utente sparivano per sempre.
        let (_root, mac, _win) = pair();
        ensure_journal_union(&mac).unwrap();
        let attributes = mac.join(".git/info/attributes");
        let original: &[u8] = b"*.bin binary\n# caf\xe9: regola dell'utente\n";
        std::fs::write(&attributes, original).unwrap();
        ensure_journal_union(&mac).unwrap();
        let content = std::fs::read(&attributes).unwrap();
        assert!(
            content.starts_with(original),
            "le regole dell'utente sono sparite: {}",
            String::from_utf8_lossy(&content)
        );
        assert!(
            content.ends_with(b"docs/diario/**/*.md merge=union\nCHANGELOG*.md merge=union\ndocs/progetto/*.md merge=union\n"),
            "{}",
            String::from_utf8_lossy(&content)
        );
        // La seconda passata riconosce le righe gia' scritte e non riscrive:
        // il contenuto resta identico, byte non UTF-8 compresi.
        ensure_journal_union(&mac).unwrap();
        assert_eq!(std::fs::read(&attributes).unwrap(), content);
    }

    #[test]
    fn the_nightly_diary_rule_is_replaced_without_touching_user_rules() {
        // Le Nightly scrivevano `docs/diario/**`, che metteva in unione per
        // righe anche i binari del diario: la riga va tolta, le altre restano.
        let (_root, mac, _win) = pair();
        ensure_journal_union(&mac).unwrap();
        let attributes = mac.join(".git/info/attributes");
        std::fs::write(
            &attributes,
            "*.bin binary\ndocs/diario/** merge=union\nCHANGELOG*.md merge=union\ndocs/progetto/*.md merge=union\n",
        )
        .unwrap();
        ensure_journal_union(&mac).unwrap();
        assert_eq!(
            std::fs::read_to_string(&attributes).unwrap(),
            "*.bin binary\nCHANGELOG*.md merge=union\ndocs/progetto/*.md merge=union\ndocs/diario/**/*.md merge=union\n"
        );
    }

    #[test]
    fn an_attributes_file_that_cannot_be_read_is_an_error_not_a_rewrite() {
        // Un errore di lettura non e' «nessuna regola»: il ripiego vuoto
        // riscriveva il file, perdendo quello che c'era. Solo `NotFound` vale
        // come file nuovo; qui al posto del file c'e' una cartella, quindi la
        // lettura fallisce per un motivo diverso dall'assenza.
        let (_root, mac, _win) = pair();
        ensure_journal_union(&mac).unwrap();
        let attributes = mac.join(".git/info/attributes");
        std::fs::remove_file(&attributes).unwrap();
        std::fs::create_dir_all(&attributes).unwrap();
        assert!(ensure_journal_union(&mac).is_err(), "un file illeggibile non si riscrive");
        assert!(attributes.is_dir(), "l'errore non deve sostituire il percorso");
    }

    #[test]
    fn an_automatic_fast_forward_does_not_run_the_project_hooks() {
        // RV-G6: `git merge` esegue `post-merge`, e un hook lento o appeso
        // terrebbe presa la `SyncGuard` del repository (con ogni salvataggio
        // dell'editor in attesa). L'avanzamento automatico non lo esegue.
        let (_root, mac, win) = pair();
        for dir in [&mac, &win] {
            let hook = dir.join(".git/hooks/post-merge");
            std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
            std::fs::write(&hook, "#!/bin/sh\ntouch hook-ran\n").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
            run(dir, &["checkout", "-q", "-b", "ahead"]);
            commit(dir, "b.txt", "b");
            run(dir, &["checkout", "-q", "main"]);
        }
        // Controllo: un merge normale esegue l'hook, quindi l'asserzione
        // sotto misura davvero la neutralizzazione e non un hook che non
        // partirebbe comunque.
        #[cfg(unix)]
        {
            let target = run(&win, &["rev-parse", "ahead"]);
            git(&win, &["merge", "--ff-only", "--quiet", &target]).unwrap();
            assert!(win.join("hook-ran").exists(), "l'hook di un merge normale deve partire");
        }
        let target = run(&mac, &["rev-parse", "ahead"]);
        merge_fast_forward(&mac, &target).unwrap();
        assert!(!mac.join("hook-ran").exists(), "l'avanzamento automatico non deve eseguire gli hook");
        assert_eq!(run(&mac, &["rev-parse", "HEAD"]), target);
    }

    #[test]
    fn a_git_that_does_not_answer_stops_at_the_deadline() {
        // RV-G6: un git appeso non deve tenere la `SyncGuard` (e con lei i
        // salvataggi dell'editor) all'infinito. L'hook `reference-transaction`
        // fa da git lento: allo scadere il processo viene abbattuto e il
        // comando risponde con un errore invece di aspettarlo.
        let (_root, mac, _win) = pair();
        let hook = mac.join(".git/hooks/reference-transaction");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\ntouch hook-ran\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        // Controllo: l'hook gira su questa piattaforma. Se non gira (git senza
        // sh, o troppo vecchio per `reference-transaction`) non c'e' un modo
        // portabile di rallentare git qui: il ramo della scadenza resta
        // coperto dal test diretto di `turn_commit::capture_git_with_timeout`.
        git(&mac, &["update-ref", "refs/heads/prova-hook", "HEAD"]).unwrap();
        if !mac.join("hook-ran").exists() { return; }
        std::fs::write(&hook, "#!/bin/sh\nsleep 60\n").unwrap();
        {
            let mut configured = TEST_TIMEOUT.lock().unwrap();
            *configured = Some((mac.clone(), std::time::Duration::from_millis(300)));
        }
        let started = Instant::now();
        let error = git(&mac, &["update-ref", "refs/heads/scadenza", "HEAD"]).unwrap_err();
        let elapsed = started.elapsed();
        if let Ok(mut configured) = TEST_TIMEOUT.lock() { *configured = None; }
        assert!(error.contains("non ha risposto") || error.contains("did not answer"), "{error}");
        assert!(
            elapsed < std::time::Duration::from_secs(30),
            "la scadenza non e' scattata: {elapsed:?}"
        );
        assert!(
            git_optional(&mac, &["rev-parse", "--verify", "-q", "refs/heads/scadenza"]).unwrap().is_none(),
            "il riferimento non deve restare creato"
        );
    }

    #[test]
    fn two_branches_adding_a_changelog_line_merge_with_both_lines() {
        // R-MI-72: l'accettazione del requisito — Mac e Windows aggiungono
        // una riga sotto `## [Unreleased]` e l'unione porta entrambe le righe,
        // senza marcatori.
        let (_root, mac, win) = pair();
        commit(&mac, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n");
        sync(&win, &mac, &[]);
        run(&mac, &["add", "-A"]);
        commit(&mac, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n- dal mac\n");
        commit(&win, "CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n- dal win\n");
        let report = sync(&win, &mac, &[]);
        assert_eq!(report[0].state, BranchState::Merged, "{:?}", report[0].reason);
        let content = std::fs::read_to_string(win.join("CHANGELOG.md")).unwrap();
        assert!(content.contains("- dal mac"), "{content}");
        assert!(content.contains("- dal win"), "{content}");
        assert!(!content.contains("<<<<<<<"), "{content}");
        assert!(!content.contains(">>>>>>>"), "{content}");
    }

    // ── R-MI-71: un repository non resta mai a meta' ───────────────────────

    /// Le modifiche non committate come istantanea, esattamente come le mette
    /// da parte `sync.rs` prima di un pull (R-MI-71).
    fn snapshot_local(dir: &Path) -> LocalSnapshot {
        local_snapshot(dir).unwrap().expect("la cartella doveva essere sporca")
    }

    #[test]
    fn the_reapply_uses_the_declared_base_and_matches_the_deduced_one() {
        // Il filo dell'argomento: `--merge-base` va nella posizione giusta e
        // non cambia l'esito del caso normale, in cui la base e' gia' quella
        // che git dedurrebbe (R-MI-71).
        let (_root, mac, win) = pair();
        commit(&mac, "c.txt", "uno\ndue\ntre\n");
        sync(&win, &mac, &[]);
        commit(&mac, "c.txt", "uno\ndue\ntre\nquattro\n");
        std::fs::write(win.join("c.txt"), "zero\nuno\ndue\ntre\n").unwrap();

        let snapshot = snapshot_local(&win);
        clear_worktree(&win, &snapshot).unwrap();
        sync(&win, &mac, &[]);
        let head = run(&win, &["rev-parse", "HEAD"]);

        let declared = merge_tree_from(&win, Some(&snapshot.base), &head, &snapshot.commit)
            .expect("righe diverse si uniscono");
        let deduced = merge_tree(&win, &head, &snapshot.commit).expect("righe diverse si uniscono");
        assert_eq!(declared, deduced, "stessa base, stesso albero");
    }

    /// Un repository che segue `origin` (bare) con `main` in tracciamento.
    fn origin_pair() -> (TempPath, PathBuf, PathBuf) {
        let root = TempPath::new("");
        std::fs::create_dir_all(&root.0).unwrap();
        let origin = root.0.join("origin.git");
        run(&root.0, &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]);
        let work = root.0.join("work");
        std::fs::create_dir_all(&work).unwrap();
        run(&work, &["init", "-q", "-b", "main"]);
        autocrlf_off(&work);
        // Tre righe: una modifica locale e una remota possono stare su righe
        // diverse e unirsi, come in un vero file di codice.
        commit(&work, "a.txt", "l1\nl2\nl3\n");
        run(&work, &["remote", "add", "origin", origin.to_str().unwrap()]);
        run(&work, &["push", "-q", "-u", "origin", "main"]);
        (root, origin, work)
    }

    /// Un secondo clone, per pubblicare commit come farebbe un'altra persona.
    fn publisher(root: &Path, origin: &Path, name: &str) -> PathBuf {
        let dir = root.join(name);
        // Come per `pair`: il checkout del clone segue la config che passiamo.
        run(root, &["-c", "core.autocrlf=false", "clone", "-q", origin.to_str().unwrap(), dir.to_str().unwrap()]);
        autocrlf_off(&dir);
        dir
    }

    fn ff(report: &[UpstreamSync], branch: &str) -> (UpstreamState, Option<String>) {
        let entry = report.iter().find(|entry| entry.name == branch).unwrap();
        (entry.state, entry.reason.clone())
    }

    #[test]
    fn a_branch_only_behind_its_upstream_advances_to_it() {
        // R-MI-58: dopo la lettura di origin la copia avanza da sola.
        let (_root, origin, work) = origin_pair();
        let other = publisher(_root.0.as_path(), &origin, "other");
        let head = commit(&other, "b.txt", "b\n");
        run(&other, &["push", "-q"]);
        run(&work, &["fetch", "-q", "--prune"]);
        let report = fast_forward_upstream(&work, &[]).unwrap();
        assert_eq!(ff(&report, "main"), (UpstreamState::Advanced, None));
        assert_eq!(run(&work, &["rev-parse", "HEAD"]), head);
        assert_eq!(std::fs::read_to_string(work.join("b.txt")).unwrap(), "b\n");
        // Il giro dopo non ha piu' niente da fare.
        assert_eq!(ff(&fast_forward_upstream(&work, &[]).unwrap(), "main").0, UpstreamState::Equal);
    }

    #[test]
    fn a_dirty_file_the_upstream_does_not_touch_advances_and_keeps_the_change() {
        // R-MI-58 con R-MI-47: i file sporchi non toccati restano dove sono.
        let (_root, origin, work) = origin_pair();
        let other = publisher(_root.0.as_path(), &origin, "other");
        commit(&other, "b.txt", "b\n");
        run(&other, &["push", "-q"]);
        run(&work, &["fetch", "-q", "--prune"]);
        std::fs::write(work.join("a.txt"), "modifica locale\n").unwrap();
        let report = fast_forward_upstream(&work, &[]).unwrap();
        assert_eq!(ff(&report, "main"), (UpstreamState::Advanced, None));
        assert_eq!(std::fs::read_to_string(work.join("a.txt")).unwrap(), "modifica locale\n");
        assert!(work.join("b.txt").exists());
        assert_eq!(run(&work, &["status", "--porcelain"]), "M a.txt");
        assert_eq!(run(&work, &["diff", "--cached", "--name-only"]), "", "niente in stage");
    }

    #[test]
    fn a_dirty_file_the_upstream_touches_is_saved_and_reapplied() {
        // R-MI-58: il file toccato passa dall'istantanea, non dallo stash.
        let (_root, origin, work) = origin_pair();
        let other = publisher(_root.0.as_path(), &origin, "other");
        commit(&other, "a.txt", "dal remoto\nl2\nl3\n");
        run(&other, &["push", "-q"]);
        run(&work, &["fetch", "-q", "--prune"]);
        // `a.txt` era "l1\nl2\nl3\n": la mia ultima riga si unisce senza
        // conflitto con quella cambiata in cima.
        std::fs::write(work.join("a.txt"), "l1\nl2\nl3\nlocale\n").unwrap();
        let report = fast_forward_upstream(&work, &[]).unwrap();
        assert_eq!(ff(&report, "main"), (UpstreamState::Advanced, None));
        assert_eq!(std::fs::read_to_string(work.join("a.txt")).unwrap(), "dal remoto\nl2\nl3\nlocale\n");
        assert_eq!(run(&work, &["status", "--porcelain"]), "M a.txt");
        assert_eq!(run(&work, &["diff", "--cached", "--name-only"]), "", "modifica non in stage");
        assert_eq!(run(&work, &["ls-files", "-u"]), "");
    }

    #[test]
    fn a_conflicting_dirty_file_leaves_everything_untouched_and_names_the_file() {
        // R-MI-58: se la riapplicazione confligge la copia resta com'era.
        let (_root, origin, work) = origin_pair();
        let other = publisher(_root.0.as_path(), &origin, "other");
        commit(&other, "a.txt", "dal remoto\n");
        run(&other, &["push", "-q"]);
        run(&work, &["fetch", "-q", "--prune"]);
        // Stessa riga da entrambe le parti: la fusione anticipata confligge e
        // non deve toccare niente.
        std::fs::write(work.join("a.txt"), "solo locale\n").unwrap();
        let before = run(&work, &["rev-parse", "HEAD"]);
        let report = fast_forward_upstream(&work, &[]).unwrap();
        assert_eq!(ff(&report, "main"), (UpstreamState::Pending, Some("conflict:a.txt".into())));
        assert_eq!(run(&work, &["rev-parse", "HEAD"]), before);
        assert_eq!(std::fs::read_to_string(work.join("a.txt")).unwrap(), "solo locale\n");
        assert_eq!(run(&work, &["status", "--porcelain"]), "M a.txt");
    }

    #[test]
    fn a_branch_not_checked_out_moves_its_reference_only() {
        // R-MI-58: solo fast-forward, nessuna cartella da toccare.
        let (_root, origin, work) = origin_pair();
        let other = publisher(_root.0.as_path(), &origin, "other");
        run(&other, &["checkout", "-q", "-b", "feature"]);
        run(&other, &["push", "-q", "-u", "origin", "feature"]);
        // La branch locale segue `origin/feature` ma non e' in uso: main resta
        // il worktree della cartella.
        run(&work, &["fetch", "-q", "--prune"]);
        run(&work, &["branch", "--track", "feature", "origin/feature"]);
        let head = commit(&other, "f.txt", "f\n");
        run(&other, &["push", "-q"]);
        run(&work, &["fetch", "-q", "--prune"]);
        let report = fast_forward_upstream(&work, &[]).unwrap();
        assert_eq!(ff(&report, "feature"), (UpstreamState::Advanced, None));
        assert_eq!(run(&work, &["rev-parse", "refs/heads/feature"]), head);
        // La cartella di lavoro resta su main, senza il file della feature.
        assert_eq!(run(&work, &["symbolic-ref", "--short", "HEAD"]), "main");
        assert!(!work.join("f.txt").exists());
    }

    #[test]
    fn a_branch_ahead_and_behind_stays_diverged_and_untouched() {
        // R-MI-58: mai merge ne' rebase verso origin.
        let (_root, origin, work) = origin_pair();
        let other = publisher(_root.0.as_path(), &origin, "other");
        commit(&other, "b.txt", "b\n");
        run(&other, &["push", "-q"]);
        let mine = commit(&work, "c.txt", "c\n");
        run(&work, &["fetch", "-q", "--prune"]);
        let report = fast_forward_upstream(&work, &[]).unwrap();
        assert_eq!(ff(&report, "main"), (UpstreamState::Diverged, None));
        let entry = report.iter().find(|entry| entry.name == "main").unwrap();
        assert_eq!((entry.ahead, entry.behind), (1, 1));
        assert_eq!(run(&work, &["rev-parse", "HEAD"]), mine);
        assert!(!work.join("b.txt").exists());
        assert_eq!(run(&work, &["status", "--porcelain"]), "");
    }

    #[test]
    fn a_busy_folder_waits_instead_of_advancing() {
        // R-MI-58 con R-MI-57: la stessa regola della gemella.
        let (_root, origin, work) = origin_pair();
        let other = publisher(_root.0.as_path(), &origin, "other");
        let head = commit(&other, "b.txt", "b\n");
        run(&other, &["push", "-q"]);
        run(&work, &["fetch", "-q", "--prune"]);
        let report = fast_forward_upstream(&work, &[work.to_string_lossy().to_string()]).unwrap();
        assert_eq!(ff(&report, "main"), (UpstreamState::Pending, Some("busy".into())));
        assert_ne!(run(&work, &["rev-parse", "HEAD"]), head);
    }

    /// PERF-020: lo stato per branch viene da `%(upstream:track)` in un solo
    /// processo, con gli stessi esiti dei vecchi `rev-parse` + `rev-list`.
    /// Copre allineato, avanti, indietro, divergente e upstream sparita.
    #[test]
    fn l_esito_del_fast_forward_coincide_con_i_conteggi_di_track() {
        let (_root, origin, work) = origin_pair();
        let other = publisher(_root.0.as_path(), &origin, "other");
        for branch in ["behind", "div", "gone"] {
            run(&other, &["checkout", "-q", "-b", branch, "origin/main"]);
            if branch != "gone" {
                commit(&other, &format!("{branch}.txt"), &format!("{branch}\n"));
            }
            run(&other, &["push", "-q", "-u", "origin", branch]);
        }
        run(&other, &["checkout", "-q", "main"]);
        run(&work, &["fetch", "-q", "--prune"]);

        // Allineato e avanti seguono origin/main.
        run(&work, &["branch", "aligned", "main"]);
        run(&work, &["branch", "--set-upstream-to=origin/main", "aligned"]);
        run(&work, &["branch", "ahead", "main"]);
        run(&work, &["branch", "--set-upstream-to=origin/main", "ahead"]);
        run(&work, &["checkout", "-q", "ahead"]);
        commit(&work, "ahead-local.txt", "locale\n");
        run(&work, &["checkout", "-q", "main"]);
        // Indietro: base vecchia, upstream avanti di uno.
        run(&work, &["branch", "behind", "main"]);
        run(&work, &["branch", "--set-upstream-to=origin/behind", "behind"]);
        // Divergente: upstream avanti e locale avanti, su file diversi.
        run(&work, &["branch", "diverged", "main"]);
        run(&work, &["branch", "--set-upstream-to=origin/div", "diverged"]);
        run(&work, &["checkout", "-q", "diverged"]);
        commit(&work, "div-local.txt", "locale\n");
        run(&work, &["checkout", "-q", "main"]);
        // Upstream sparita: il rif remoto viene potato dopo la config.
        run(&work, &["branch", "gone", "main"]);
        run(&work, &["branch", "--set-upstream-to=origin/gone", "gone"]);
        run(&other, &["push", "-q", "origin", "--delete", "gone"]);
        run(&work, &["fetch", "-q", "--prune"]);

        let report = fast_forward_upstream(&work, &[]).unwrap();
        let entry = |name: &str| report.iter().find(|entry| entry.name == name).unwrap();
        assert_eq!((entry("main").state, entry("main").ahead, entry("main").behind), (UpstreamState::Equal, 0, 0));
        assert_eq!((entry("aligned").state, entry("aligned").ahead, entry("aligned").behind), (UpstreamState::Equal, 0, 0));
        assert_eq!((entry("ahead").state, entry("ahead").ahead, entry("ahead").behind), (UpstreamState::Ahead, 1, 0));
        assert_eq!((entry("behind").state, entry("behind").ahead, entry("behind").behind), (UpstreamState::Advanced, 0, 1));
        assert_eq!((entry("diverged").state, entry("diverged").ahead, entry("diverged").behind), (UpstreamState::Diverged, 1, 1));
        assert!(!report.iter().any(|entry| entry.name == "gone"), "upstream sparita omessa");
        assert_eq!(
            run(&work, &["rev-parse", "refs/heads/behind"]),
            run(&other, &["rev-parse", "refs/heads/behind"]),
            "la branch indietro e' avanzata alla cima remota"
        );
    }

    #[test]
    fn branches_without_an_upstream_are_not_touched_by_the_fast_forward() {
        let (_root, _origin, work) = origin_pair();
        run(&work, &["branch", "local-only"]);
        let report = fast_forward_upstream(&work, &[]).unwrap();
        assert_eq!(report.len(), 1, "solo main ha una upstream");
        assert_eq!(report[0].name, "main");
    }

    #[test]
    fn a_branch_not_in_use_moves_and_peer_only_branches_are_not_created() {
        let (_root, mac, win) = pair();
        run(&mac, &["branch", "feature"]);
        run(&win, &["branch", "feature"]);
        run(&mac, &["checkout", "-q", "feature"]);
        let head = commit(&mac, "f.txt", "f");
        run(&mac, &["branch", "only-mac"]);
        let report = sync(&win, &mac, &[]);
        let state = |name: &str| report.iter().find(|branch| branch.name == name).unwrap().state;
        assert_eq!(state("feature"), BranchState::Advanced);
        assert_eq!(state("only-mac"), BranchState::OnlyPeer);
        assert_eq!(run(&win, &["rev-parse", "refs/heads/feature"]), head);
        assert!(git(&win, &["rev-parse", "--verify", "refs/heads/only-mac"]).is_err());
    }

    #[test]
    fn a_lane_worktree_advances_in_its_own_folder_keeping_untouched_scratch_files() {
        let (root, mac, win) = pair();
        run(&mac, &["branch", "lane"]);
        let lane = root.0.join("win-lane");
        run(&win, &["worktree", "add", "-q", "-b", "lane", lane.to_str().unwrap()]);
        run(&mac, &["checkout", "-q", "lane"]);
        let head = commit(&mac, "l.txt", "l");
        // Un file nuovo che i commit in arrivo non toccano non ferma piu'
        // l'avanzamento (R-MI-47) e resta al suo posto.
        std::fs::write(lane.join("scratch.txt"), "wip").unwrap();
        let state = |report: &[BranchSync]| report.iter().find(|branch| branch.name == "lane").map(|branch| (branch.state, branch.reason.clone())).unwrap();
        assert_eq!(state(&sync(&win, &mac, &[])).0, BranchState::Advanced);
        assert_eq!(run(&lane, &["rev-parse", "HEAD"]), head);
        assert!(lane.join("l.txt").exists());
        assert_eq!(std::fs::read_to_string(lane.join("scratch.txt")).unwrap(), "wip");
    }

    #[test]
    fn a_win_ahead_of_mac_waits_for_mac_to_read() {
        let (_root, mac, win) = pair();
        commit(&win, "c.txt", "c");
        assert_eq!(sync(&win, &mac, &[])[0].state, BranchState::Ahead);
    }

    #[test]
    fn uncommitted_changes_move_with_a_snapshot_and_the_source_recovers_from_the_ref() {
        let (_root, mac, win) = pair();
        commit(&mac, "gone.txt", "x");
        sync(&win, &mac, &[]);
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        std::fs::write(mac.join("new.txt"), "new").unwrap();
        std::fs::remove_file(mac.join("gone.txt")).unwrap();

        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica da portare");
        assert_eq!((snap.branch.as_str(), snap.files), ("main", 3));
        let reference = format!("refs/studio/wip/{}", snap.id);
        // Il pacchetto WIP esce solo dal comando dedicato (A6).
        let bundle = transfer(create_wip_bundle(&mac, std::slice::from_ref(&reference), &local_tips(&win).unwrap()).unwrap(), true);
        fetch_bundle(&win, &bundle.0, &[format!("+{reference}:{reference}")]).unwrap();
        apply_snapshot(&win, &snap.base, &snap.commit).unwrap();
        assert_eq!(std::fs::read_to_string(win.join("a.txt")).unwrap(), "changed");
        assert_eq!(std::fs::read_to_string(win.join("new.txt")).unwrap(), "new");
        assert!(!win.join("gone.txt").exists());
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), "", "nothing staged");

        finish_snapshot(&mac, &snap.id).unwrap();
        assert_eq!(run(&mac, &["status", "--porcelain"]), "");
        // Lo stash dell'utente non viene toccato (M4): il recupero resta dal ref.
        assert!(!run(&mac, &["stash", "list"]).contains(&snap.id));
        assert_eq!(run(&mac, &["rev-parse", "--verify", &reference]), snap.commit);
    }

    #[test]
    fn the_source_is_not_cleaned_if_it_changed_after_the_snapshot() {
        let (_root, mac, _win) = pair();
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica da portare");
        std::fs::write(mac.join("a.txt"), "changed again").unwrap();
        assert!(finish_snapshot(&mac, &snap.id).is_err());
        assert_eq!(std::fs::read_to_string(mac.join("a.txt")).unwrap(), "changed again");
    }

    /// D-F4: uno stage parziale (`git add -p`) non si perde. L'istantanea
    /// registra l'indice, il disco torna a HEAD e lo stage resta quello di
    /// prima sulla copia di partenza.
    #[test]
    fn the_source_keeps_its_partial_stage_after_the_move() {
        let (_root, mac, win) = pair();
        std::fs::write(mac.join("a.txt"), "in stage").unwrap();
        run(&mac, &["add", "a.txt"]);
        std::fs::write(mac.join("a.txt"), "su disco").unwrap();
        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica su disco");
        // L'albero dell'indice e' quello vero, non quello del disco.
        assert_eq!(snap.index_tree, run(&mac, &["write-tree"]));
        assert_ne!(snap.index_tree, run(&mac, &["rev-parse", &format!("{}^{{tree}}", snap.commit)]));
        // Il secondo genitore non cambia la base dichiarata: l'arrivo la
        // verifica e applica solo il working tree.
        let reference = format!("refs/studio/wip/{}", snap.id);
        let bundle = transfer(create_wip_bundle(&mac, std::slice::from_ref(&reference), &local_tips(&win).unwrap()).unwrap(), true);
        fetch_bundle(&win, &bundle.0, &[format!("+{reference}:{reference}")]).unwrap();
        apply_snapshot(&win, &snap.base, &snap.commit).unwrap();
        assert_eq!(std::fs::read_to_string(win.join("a.txt")).unwrap(), "su disco");
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), "", "l'arrivo resta senza stage");

        finish_snapshot(&mac, &snap.id).unwrap();
        assert_eq!(std::fs::read_to_string(mac.join("a.txt")).unwrap(), "a", "il disco torna a HEAD");
        assert_eq!(run(&mac, &["show", ":a.txt"]), "in stage", "lo stage resta quello di prima");
        assert_eq!(run(&mac, &["diff", "--cached", "--name-only"]), "a.txt");
        assert_eq!(
            run(&mac, &["diff", "HEAD", "--name-only"]),
            "",
            "il disco torna a HEAD, non allo stage"
        );
    }

    /// G6: due chiamate consecutive a `copy_wip_finish` (la rete puo'
    /// ripetere) riescono senza toccare niente la seconda volta.
    #[test]
    fn finishing_the_same_snapshot_twice_is_idempotent() {
        let (_root, mac, _win) = pair();
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica da portare");
        finish_snapshot(&mac, &snap.id).unwrap();
        let status = run(&mac, &["status", "--porcelain"]);
        let head = run(&mac, &["rev-parse", "HEAD"]);
        finish_snapshot(&mac, &snap.id).expect("la seconda chiamata riesce senza fare nulla");
        assert_eq!(run(&mac, &["status", "--porcelain"]), status);
        assert_eq!(run(&mac, &["rev-parse", "HEAD"]), head);
        assert_eq!(run(&mac, &["rev-parse", "--verify", &format!("refs/studio/wip/{}", snap.id)]), snap.commit);
    }

    /// D-F4: `git rm --cached` lascia il file sul disco ma fuori dall'indice.
    /// L'istantanea si rifiuta subito, prima di creare commit o riferimenti,
    /// cosi' l'arrivo non ha niente da applicare; il contenuto resta.
    #[test]
    fn a_file_removed_from_the_index_stops_the_move() {
        let (_root, mac, _win) = pair();
        std::fs::write(mac.join("b.txt"), "da non perdere").unwrap();
        run(&mac, &["add", "b.txt"]);
        run(&mac, &["commit", "-qm", "b"]);
        std::fs::write(mac.join(".gitignore"), "b.txt\n").unwrap();
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        run(&mac, &["rm", "-q", "--cached", "b.txt"]);
        let head = run(&mac, &["rev-parse", "HEAD"]);

        let error = snapshot(&mac).expect_err("il file sparirebbe");
        assert!(
            error.contains("indice") || error.contains("index"),
            "messaggio inatteso: {error}"
        );
        assert!(error.contains("b.txt"), "il file che blocca deve comparire: {error}");
        assert_eq!(run(&mac, &["rev-parse", "HEAD"]), head);
        assert_eq!(std::fs::read_to_string(mac.join("b.txt")).unwrap(), "da non perdere");
        assert_eq!(run(&mac, &["ls-files", "b.txt"]), "", "resta fuori dall'indice");
        assert_eq!(
            run(&mac, &["for-each-ref", "refs/studio/wip"]),
            "",
            "nessuna istantanea creata"
        );

        // Anche lo svuotamento per pull e avanzamenti si rifiuta, con lo
        // stesso messaggio e senza toccare la cartella.
        let local = local_snapshot(&mac).unwrap().expect("c'e' uno stage diverso");
        let error = clear_worktree(&mac, &local).expect_err("il file sparirebbe");
        assert!(error.contains("b.txt"), "messaggio inatteso: {error}");
        assert_eq!(std::fs::read_to_string(mac.join("b.txt")).unwrap(), "da non perdere");
        assert_eq!(run(&mac, &["rev-parse", "HEAD"]), head);
    }

    /// D-F4: se il file esce dall'indice dopo l'istantanea, e' la pulizia
    /// finale a rifiutarsi: la partenza non perde il contenuto.
    #[test]
    fn a_file_removed_from_the_index_after_the_snapshot_stops_the_move() {
        let (_root, mac, _win) = pair();
        std::fs::write(mac.join("b.txt"), "da non perdere").unwrap();
        run(&mac, &["add", "b.txt"]);
        run(&mac, &["commit", "-qm", "b"]);
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        let snap = snapshot(&mac).unwrap().expect("a.txt e' cambiato");
        // L'utente toglie `b.txt` dall'indice mentre lo spostamento e' in corso.
        std::fs::write(mac.join(".gitignore"), "b.txt\n").unwrap();
        run(&mac, &["rm", "-q", "--cached", "b.txt"]);

        let error = finish_snapshot(&mac, &snap.id).expect_err("il file sparirebbe");
        assert!(error.contains("b.txt"), "messaggio inatteso: {error}");
        assert_eq!(std::fs::read_to_string(mac.join("b.txt")).unwrap(), "da non perdere");
        assert_eq!(
            std::fs::read_to_string(mac.join("a.txt")).unwrap(),
            "changed",
            "la cartella non si tocca"
        );
        assert_eq!(run(&mac, &["ls-files", "b.txt"]), "", "resta fuori dall'indice");
    }

    /// D-F4: con tutto in stage (`git add -A`) indice e disco coincidono ma
    /// non sono HEAD. Anche qui la partenza ritrova il suo stage: l'arrivo ha
    /// ricevuto le modifiche, il disco torna a HEAD e l'indice resta quello.
    #[test]
    fn the_source_keeps_a_fully_staged_change_after_the_move() {
        let (_root, mac, _win) = pair();
        std::fs::write(mac.join("a.txt"), "in stage").unwrap();
        run(&mac, &["add", "-A"]);
        let snap = snapshot(&mac).unwrap().expect("l'indice e' diverso da HEAD");
        assert_eq!(snap.index_tree, run(&mac, &["write-tree"]));
        assert_eq!(
            snap.index_tree,
            run(&mac, &["rev-parse", &format!("{}^{{tree}}", snap.commit)]),
            "indice e disco coincidono"
        );

        finish_snapshot(&mac, &snap.id).unwrap();
        assert_eq!(std::fs::read_to_string(mac.join("a.txt")).unwrap(), "a", "il disco torna a HEAD");
        assert_eq!(run(&mac, &["show", ":a.txt"]), "in stage", "lo stage resta quello di prima");
        assert_eq!(run(&mac, &["diff", "--cached", "--name-only"]), "a.txt");
        assert_eq!(run(&mac, &["diff", "HEAD", "--name-only"]), "");
    }

    /// D-F4: lo stesso rifiuto vale per l'avanzamento delle copie.
    #[test]
    fn a_file_removed_from_the_index_stops_the_advance() {
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        commit(&mac, "gone.txt", "x");
        std::fs::write(win.join("b.txt"), "da non perdere").unwrap();
        run(&win, &["add", "b.txt"]);
        run(&win, &["commit", "-qm", "b"]);
        std::fs::write(win.join(".gitignore"), "b.txt\n").unwrap();
        run(&win, &["rm", "-q", "--cached", "b.txt"]);
        let head = run(&win, &["rev-parse", "HEAD"]);

        let report = sync(&win, &mac, &[]);
        assert_eq!(report[0].state, BranchState::Pending);
        let reason = report[0].reason.clone().unwrap_or_default();
        assert!(reason.contains("b.txt"), "il file che blocca deve comparire: {reason}");
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), head, "HEAD non si muove");
        assert_eq!(std::fs::read_to_string(win.join("b.txt")).unwrap(), "da non perdere");
        assert_eq!(run(&win, &["for-each-ref", "refs/studio/pending-restore"]), "");
    }

    #[test]
    fn a_snapshot_never_lands_on_a_copy_with_other_changes_or_another_commit() {
        let (_root, mac, win) = pair();
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica da portare");
        let reference = format!("refs/studio/wip/{}", snap.id);
        let bundle = transfer(create_wip_bundle(&mac, std::slice::from_ref(&reference), &local_tips(&win).unwrap()).unwrap(), true);
        fetch_bundle(&win, &bundle.0, &[format!("+{reference}:{reference}")]).unwrap();
        std::fs::write(win.join("mine.txt"), "mine").unwrap();
        assert!(apply_snapshot(&win, &snap.base, &snap.commit).is_err());
        std::fs::remove_file(win.join("mine.txt")).unwrap();
        commit(&win, "other.txt", "o");
        assert!(apply_snapshot(&win, &snap.base, &snap.commit).is_err());
    }

    #[test]
    fn a_snapshot_that_cannot_start_leaves_the_users_files_alone() {
        let (_root, mac, win) = pair();
        std::fs::write(mac.join("new.txt"), "new").unwrap();
        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica da portare");
        let reference = format!("refs/studio/wip/{}", snap.id);
        let bundle = transfer(create_wip_bundle(&mac, std::slice::from_ref(&reference), &local_tips(&win).unwrap()).unwrap(), true);
        fetch_bundle(&win, &bundle.0, &[format!("+{reference}:{reference}")]).unwrap();
        // Un file ignorato dell'utente con lo stesso nome di un file nuovo
        // dell'istantanea, e un indice bloccato: `read-tree` fallisce prima di
        // toccare qualcosa, e il ripristino non deve cancellare quel file.
        std::fs::write(win.join(".git/info/exclude"), "new.txt\n").unwrap();
        std::fs::write(win.join("new.txt"), "user").unwrap();
        std::fs::write(win.join(".git/index.lock"), "").unwrap();
        assert!(apply_snapshot(&win, &snap.base, &snap.commit).is_err());
        assert_eq!(std::fs::read_to_string(win.join("new.txt")).unwrap(), "user");
    }

    #[test]
    fn names_from_the_other_machine_cannot_smuggle_options_or_refspecs() {
        for bad in ["-x", "a..b", "a:b", "a b", "x^", "@{1}", "a/", "/a", "a.lock"] {
            assert!(!valid_branch(bad), "{bad}");
        }
        assert!(valid_branch("feature/copy-sync"));
        assert!(create_bundle(Path::new("."), &["refs/tags/v1".into()], &[]).is_err());
    }

    /// Una versione di design come la scrive l'estensione: un commit su
    /// `refs/studio/design/<id>` che non tocca branch ne' cartella di lavoro.
    fn design_version(dir: &Path, id: &str, text: &str, parent: Option<&str>) -> String {
        let blob = String::from_utf8(git_raw(dir, &["hash-object", "-w", "--stdin"], &[], Some(text.as_bytes())).unwrap()).unwrap();
        let entry = format!("100644 blob {}\topenpaper.json\n", blob.trim());
        let tree = String::from_utf8(git_raw(dir, &["mktree"], &[], Some(entry.as_bytes())).unwrap()).unwrap();
        let mut args = vec!["-c", "user.name=t", "-c", "user.email=t@t", "commit-tree", tree.trim(), "-m", text];
        if let Some(parent) = parent { args.extend(["-p", parent]); }
        let commit = String::from_utf8(git_raw(dir, &args, &[], None).unwrap()).unwrap().trim().to_owned();
        run(dir, &["update-ref", &format!("refs/studio/design/{id}"), &commit]);
        commit
    }

    fn design_archive(dir: &Path) -> crate::design::Archive {
        crate::design::Archive {
            git_dir: dir.join(".git"),
            latest_dir: None,
        }
    }

    /// Il giro delle versioni dei design senza collegamento: cime, pacchetto a
    /// pezzi, import nei riferimenti dell'altra macchina, allineamento.
    fn sync_designs_into(target: &Path, source: &Path, machine: &str) {
        let peer: Vec<BranchHead> = crate::design::design_tips(&design_archive(source)).unwrap()
            .into_iter().map(|(name, commit)| BranchHead { name, commit }).collect();
        let prefix = design_tracking_prefix(machine);
        let missing: Vec<&BranchHead> = peer.iter().filter(|head| !has_commit(target, &head.commit)).collect();
        if !missing.is_empty() {
            let refs: Vec<String> = missing.iter().map(|head| format!("refs/studio/design/{}", head.name)).collect();
            let specs: Vec<String> = missing.iter().map(|head| format!("+refs/studio/design/{0}:{prefix}{0}", head.name)).collect();
            let ticket = create_design_bundle(&source.join(".git"), &refs, &local_tips(target).unwrap()).unwrap();
            let bundle = transfer(ticket, false);
            fetch_bundle(target, &bundle.0, &specs).unwrap();
        }
        reconcile_designs(&design_archive(target), &prefix, &peer).unwrap();
    }

    #[test]
    fn design_versions_travel_between_machines_and_none_is_lost() {
        let (_root, mac, win) = pair();
        let tip = |dir: &Path| run(dir, &["rev-parse", "refs/studio/design/coda"]);
        let v1 = design_version(&mac, "coda", "v1", None);
        sync_designs_into(&win, &mac, "mac");
        assert_eq!(tip(&win), v1, "un design nuovo arriva sull'altra macchina");
        let v2 = design_version(&mac, "coda", "v2", Some(&v1));
        sync_designs_into(&win, &mac, "mac");
        assert_eq!(tip(&win), v2, "una versione successiva avanza");
        // Due macchine salvano dalla stessa versione: restano entrambe.
        let on_win = design_version(&win, "coda", "v3-win", Some(&v2));
        let on_mac = design_version(&mac, "coda", "v3-mac", Some(&v2));
        sync_designs_into(&win, &mac, "mac");
        assert_eq!(tip(&win), on_win);
        assert_eq!(run(&win, &["rev-parse", "refs/studio/mac/design/coda"]), on_mac);
        // Nessuna branch e nessun file toccati.
        assert_eq!(run(&win, &["branch", "--format=%(refname:short)"]), "main");
        assert_eq!(run(&win, &["status", "--porcelain"]), "");
    }

    #[test]
    fn design_bundles_carry_only_design_versions() {
        let (_root, mac, _win) = pair();
        design_version(&mac, "coda", "v1", None);
        let git_dir = mac.join(".git");
        assert!(create_design_bundle(&git_dir, &["refs/studio/design/coda".into()], &[]).is_ok());
        assert!(create_design_bundle(&git_dir, &["refs/heads/main".into()], &[]).is_err());
        assert!(create_design_bundle(&git_dir, &["refs/studio/design/../x".into()], &[]).is_err());
        assert!(create_bundle(&mac, &["refs/studio/design/coda".into()], &[]).is_err());
        assert!(create_wip_bundle(&mac, &["refs/studio/design/coda".into()], &[]).is_err());
    }

    #[test]
    fn read_bundle_rejects_wip_but_wip_bundle_accepts_only_wip() {
        let (_root, mac, _win) = pair();
        // Lo scope read non deve esportare il WIP non committato (A6).
        assert!(create_bundle(&mac, &["refs/studio/wip/abc123".into()], &[]).is_err());
        assert!(create_bundle(&mac, &["refs/heads/main".into()], &[]).is_ok());
        // Il pacchetto dedicato al WIP accetta solo le istantanee.
        assert!(create_wip_bundle(&mac, &["refs/studio/wip/abc123".into()], &[]).is_err(), "wip id non valido come branch");
        assert!(create_wip_bundle(&mac, &["refs/heads/main".into()], &[]).is_err());
        let snap = {
            std::fs::write(mac.join("a.txt"), "changed").unwrap();
            snapshot(&mac).unwrap().expect("c'e' una modifica da portare")
        };
        let reference = format!("refs/studio/wip/{}", snap.id);
        assert!(create_wip_bundle(&mac, &[reference], &[]).is_ok());
    }

    #[test]
    fn a_detached_worktree_blocks_branch_advance() {
        let (_root, mac, win) = pair();
        run(&mac, &["branch", "feature"]);
        run(&win, &["branch", "feature"]);
        run(&mac, &["checkout", "-q", "feature"]);
        let head = commit(&mac, "f.txt", "f");
        run(&mac, &["checkout", "-q", "main"]);
        // win resta su main: la branch feature non e' in uso. Ora si stacca il
        // worktree principale di win: la regola conservativa (M2) lo tratta
        // come occupato per tutte le branch e non avanza feature via update-ref.
        run(&win, &["checkout", "-q", "--detach", "refs/heads/main"]);
        let report = sync(&win, &mac, &[]);
        let state = report.iter().find(|branch| branch.name == "feature")
            .map(|branch| (branch.state, branch.reason.clone())).unwrap();
        assert_eq!(state, (BranchState::Pending, Some("detached".into())));
        assert_ne!(run(&win, &["rev-parse", "refs/heads/feature"]), head);
        // Rimettendo main in uso l'avanzamento torna possibile.
        run(&win, &["checkout", "-q", "main"]);
        let state = sync(&win, &mac, &[]).iter().find(|branch| branch.name == "feature")
            .map(|branch| branch.state).unwrap();
        assert_eq!(state, BranchState::Advanced);
    }

    /// S11-S1: «nessuna modifica» e' `None`, non un errore. Il trasferimento
    /// WIP porta il working tree: con il solo stage cambiato non c'e' niente
    /// da muovere, e la partenza non perde il suo stage perche' senza
    /// istantanea non viene svuotata.
    #[test]
    fn a_clean_copy_has_no_snapshot_and_a_disk_change_does() {
        let (_root, mac, _win) = pair();
        assert!(
            snapshot(&mac).unwrap().is_none(),
            "cartella pulita: nessuna istantanea, nessun errore"
        );
        // Solo lo stage cambia: il disco torna al contenuto di HEAD.
        std::fs::write(mac.join("a.txt"), "in stage").unwrap();
        run(&mac, &["add", "a.txt"]);
        std::fs::write(mac.join("a.txt"), "a").unwrap();
        assert_eq!(run(&mac, &["diff", "HEAD", "--name-only"]), "", "disco come HEAD");
        assert_eq!(run(&mac, &["diff", "--cached", "--name-only"]), "a.txt");
        assert!(
            snapshot(&mac).unwrap().is_none(),
            "il disco è pulito: niente da portare, e lo stage resta dov'è"
        );
        // Una modifica su disco invece si porta.
        std::fs::write(mac.join("a.txt"), "su disco").unwrap();
        let snap = snapshot(&mac).unwrap().expect("il working tree ha una modifica");
        assert_eq!(snap.files, 1);
        assert_eq!(snap.base, run(&mac, &["rev-parse", "HEAD"]));
    }

    #[test]
    fn a_repo_without_commits_has_no_snapshot_head() {
        let root = TempPath::new("");
        std::fs::create_dir_all(&root.0).unwrap();
        run(&root.0, &["init", "-q", "-b", "main"]);
        autocrlf_off(&root.0);
        assert!(!has_head(&root.0));
        assert!(snapshot(&root.0).is_err());
        assert!(create_bundle(&root.0, &["refs/heads/main".into()], &[]).is_err());
    }

    #[test]
    fn machine_key_keeps_the_hex_id_intact() {
        // L'id e' esadecimale: nessun carattere da collassare, si conserva (M6).
        assert_eq!(machine_key("0123456789abcdef"), "0123456789abcdef");
        assert_eq!(machine_key("ABCDEF0123"), "ABCDEF0123");
    }

    #[test]
    fn a_snapshot_restores_the_repository_exactly_after_an_advanced_head() {
        // R-MI-71: se il pull era riuscito e solo la riapplicazione e'
        // confluita, HEAD e' gia' avanzato. Il ripristino deve riportare
        // indietro anche il riferimento, non solo i file.
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        // Il commit che arriva dall'altra copia tocca la prima riga di
        // `o.txt`, la stessa che ho modificato qui: la riapplicazione
        // confligge davvero.
        commit(&mac, "o.txt", "rem\nl2\nl3\n");
        fetch_into(&win, &mac, "mac");
        std::fs::write(win.join("o.txt"), "locale\nl2\nl3\n").unwrap();
        let base = run(&win, &["rev-parse", "HEAD"]);
        let snapshot = local_snapshot(&win).unwrap().expect("c'e' una modifica locale");
        assert_eq!(snapshot.base, base);
        // Si simula il pull riuscito: HEAD avanza al commit dell'altra copia.
        clear_worktree(&win, &snapshot).unwrap();
        run(&win, &["merge", "--ff-only", "refs/studio/mac/heads/main"]);
        assert_ne!(run(&win, &["rev-parse", "HEAD"]), base);
        // La riapplicazione confligge e nomina il file.
        let blocking = reapply_local_snapshot(&win, &snapshot).unwrap_err();
        assert_eq!(blocking, vec!["o.txt".to_string()]);
        // Si torna esattamente com'era, HEAD compreso.
        restore_local_snapshot(&win, &snapshot).unwrap();
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), base, "HEAD torna indietro");
        assert_eq!(std::fs::read_to_string(win.join("o.txt")).unwrap(), "locale\nl2\nl3\n");
        assert_eq!(run(&win, &["status", "--porcelain"]), "M o.txt");
        assert_eq!(run(&win, &["ls-files", "-u"]), "", "nessun conflitto in indice");
        assert_eq!(run(&win, &["stash", "list"]), "", "nessuno stash");
    }

    #[test]
    fn a_snapshot_round_trip_keeps_the_change_unstaged() {
        // R-MI-71: nessuno stash, e la modifica resta non in stage come dopo
        // un `git pull`.
        let (_root, mac, win) = pair();
        pair_with_shared_file(&mac, &win);
        std::fs::write(win.join("o.txt"), "l1\nl2\nlocale\n").unwrap();
        let snapshot = local_snapshot(&win).unwrap().expect("modifica locale");
        clear_worktree(&win, &snapshot).unwrap();
        assert_eq!(run(&win, &["status", "--porcelain"]), "", "cartella pulita per il pull");
        reapply_local_snapshot(&win, &snapshot).unwrap();
        assert_eq!(std::fs::read_to_string(win.join("o.txt")).unwrap(), "l1\nl2\nlocale\n");
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), "", "niente in stage");
        // Nessuno stash creato: il meccanismo non lo usa.
        assert_eq!(run(&win, &["stash", "list"]), "");
    }

    #[test]
    fn sync_guard_uses_the_canonical_path() {
        let (_root, mac, _win) = pair();
        let path = mac.to_string_lossy().to_string();
        let _guard = SyncGuard::acquire(&path).unwrap();
        // La stessa cartella con un'altra grafia non entra in parallelo (M7).
        let with_dot = format!("{path}/./");
        assert!(SyncGuard::acquire(&with_dot).is_err());
        // `try_acquire` dice «occupato» invece di fallire: e' la forma che il
        // frontend usa per riprovare senza mostrare un errore (S2-06, C2).
        assert!(SyncGuard::try_acquire(&with_dot).unwrap().is_none());
    }

    #[test]
    fn a_branch_without_a_common_ancestor_stays_diverged_and_keeps_its_commit() {
        // S2-01: due repository con `git init` indipendenti non hanno antenato
        // comune. `advance` spostava comunque il riferimento di una branch non
        // in uso: i commit locali restavano raggiungibili solo dal reflog.
        let root = TempPath::new("");
        std::fs::create_dir_all(&root.0).unwrap();
        let mine = root.0.join("mine");
        let theirs = root.0.join("theirs");
        std::fs::create_dir_all(&mine).unwrap();
        std::fs::create_dir_all(&theirs).unwrap();
        run(&mine, &["init", "-q", "-b", "main"]);
        run(&theirs, &["init", "-q", "-b", "main"]);
        autocrlf_off(&mine);
        autocrlf_off(&theirs);
        let local = commit(&mine, "mine.txt", "mio");
        // Anche l'altra macchina ha un commit: `git branch` su un repository
        // senza HEAD non risolve `main`, e questo test parla di storie
        // indipendenti, non di repository vuoti (S2-01).
        commit(&theirs, "theirs-base.txt", "base");
        // `feature` esiste su entrambe le macchine e non e' in uso qui.
        run(&mine, &["branch", "feature"]);
        run(&theirs, &["branch", "feature"]);
        run(&theirs, &["checkout", "-q", "feature"]);
        let peer = commit(&theirs, "theirs.txt", "altrui");
        run(&theirs, &["checkout", "-q", "main"]);
        let before = run(&mine, &["rev-parse", "refs/heads/feature"]);

        fetch_into(&mine, &theirs, "peer");
        let report = sync_as(&mine, &theirs, "peer", Some("zz-local"), &[]);
        let feature = report.iter().find(|branch| branch.name == "feature").unwrap();
        assert_eq!(feature.state, BranchState::Diverged);
        assert_eq!(feature.reason.as_deref(), Some("unrelated"));
        // `feature` nasce sulla cima di questa macchina e non si muove.
        assert_eq!(run(&mine, &["rev-parse", "refs/heads/feature"]), before);
        assert_eq!(before, local, "il riferimento e' ancora il commit locale");
        assert_ne!(before, peer);
    }

    #[test]
    fn advance_refuses_to_move_a_branch_that_would_lose_commits() {
        // S2-01, secondo strato: `advance` su una branch non in uso sposta il
        // riferimento con `update-ref`, che verifica solo il vecchio valore.
        // Se `to` non discende da `from` i commit locali sparirebbero.
        let (_root, mac, win) = pair();
        run(&mac, &["branch", "feature"]);
        run(&win, &["branch", "feature"]);
        run(&mac, &["checkout", "-q", "feature"]);
        let peer = commit(&mac, "f.txt", "loro");
        // Il commit dell'altra macchina deve esistere anche qui: `is_ancestor`
        // legge gli oggetti, e un'istantanea del giro di rete vero li porta
        // sempre con il pacchetto. Senza, l'errore sarebbe di git e non
        // «not-fast-forward».
        fetch_into(&win, &mac, "mac");
        run(&win, &["checkout", "-q", "feature"]);
        let mine = commit(&win, "g.txt", "mio");
        let error = advance(&win, "feature", &mine, &peer, None, false, &[]).unwrap_err();
        assert_eq!(error, "not-fast-forward");
        assert_eq!(run(&win, &["rev-parse", "refs/heads/feature"]), mine, "il riferimento non si e' mosso");
        // Un fast-forward vero invece passa: `feature` si sposta su un commit
        // che contiene la sua cima attuale (`mine`). Il commit si costruisce
        // su `mine` stesso, cosi' la parentela e' quella che il giro di rete
        // vera produrrebbe; la cartella resta su `main`, quindi `feature` non
        // e' in uso e `update-ref` puo' spostarla.
        run(&win, &["checkout", "-q", "main"]);
        run(&win, &["checkout", "-q", "-B", "ahead-branch", &mine]);
        let ahead = commit(&win, "h.txt", "avanti");
        run(&win, &["checkout", "-q", "main"]);
        run(&win, &["branch", "-q", "-D", "ahead-branch"]);
        advance(&win, "feature", &mine, &ahead, None, false, &[]).unwrap();
        assert_eq!(run(&win, &["rev-parse", "refs/heads/feature"]), ahead);
    }

    #[test]
    fn receive_snapshot_is_idempotent() {
        let (_root, mac, win) = pair();
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica da portare");
        let reference = format!("refs/studio/wip/{}", snap.id);
        let bundle = transfer(create_wip_bundle(&mac, std::slice::from_ref(&reference), &local_tips(&win).unwrap()).unwrap(), true);
        fetch_bundle(&win, &bundle.0, &[format!("+{reference}:{reference}")]).unwrap();
        receive_snapshot(&win, &snap.id, &snap.base, &snap.commit).unwrap();
        // Un secondo tentativo converge senza riapplicare (A3).
        receive_snapshot(&win, &snap.id, &snap.base, &snap.commit).unwrap();
        assert_eq!(std::fs::read_to_string(win.join("a.txt")).unwrap(), "changed");
        assert_eq!(run(&win, &["rev-parse", "--verify", &wip_applied_reference(&snap.id)]), snap.commit);
    }

    #[test]
    fn receive_converges_even_if_the_marker_was_never_written() {
        // Caduta dopo l'applicazione ma prima di scrivere
        // `refs/studio/wip-applied/<id>`: un nuovo tentativo deve riconoscere
        // l'istantanea gia' materializzata confrontando l'albero (A3) e non
        // fallire sulla copia «sporca».
        let (_root, mac, win) = pair();
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica da portare");
        let reference = format!("refs/studio/wip/{}", snap.id);
        let bundle = transfer(create_wip_bundle(&mac, std::slice::from_ref(&reference), &local_tips(&win).unwrap()).unwrap(), true);
        fetch_bundle(&win, &bundle.0, &[format!("+{reference}:{reference}")]).unwrap();
        apply_snapshot(&win, &snap.base, &snap.commit).unwrap();
        // Nessun marcatore, ma il working tree coincide con l'istantanea.
        assert!(git(&win, &["rev-parse", "--verify", "-q", &wip_applied_reference(&snap.id)]).is_err());
        receive_snapshot(&win, &snap.id, &snap.base, &snap.commit).unwrap();
        assert_eq!(std::fs::read_to_string(win.join("a.txt")).unwrap(), "changed");
    }

    #[test]
    fn snapshot_refuses_a_commit_with_a_different_parent() {
        // B2: il commit dichiarato deve avere `base` come genitore. Si
        // costruisce una catena di commit su win e si dichiara come istantanea
        // un commit il cui genitore non e' la base richiesta: l'applicazione
        // deve rifiutarlo, non forzare un albero arbitrario.
        let (_root, _mac, win) = pair();
        let base = run(&win, &["rev-parse", "HEAD"]);
        commit(&win, "b.txt", "b");
        commit(&win, "c.txt", "c");
        let wrong = run(&win, &["rev-parse", "HEAD"]);
        run(&win, &["checkout", "-q", &base]);
        let err = apply_snapshot(&win, &base, &wrong).unwrap_err();
        assert!(err.contains("Istantanea non basata") || err.contains("not based"), "{err}");
    }

    /// Byte che git non riesce a comprimere: il pacchetto pesa quanto il file.
    fn incompressible(len: usize) -> Vec<u8> {
        let mut state = 0x9E37_79B9_7F4A_7C15u64;
        (0..len).map(|_| { state ^= state << 13; state ^= state >> 7; state ^= state << 17; state as u8 }).collect()
    }

    #[test]
    fn a_commit_larger_than_one_piece_arrives_whole() {
        // Prima il pacchetto viaggiava in una sola risposta e oltre i 60 MB
        // falliva (R-MI-33): ora passa a pezzi, qui piu' di uno.
        let (_root, mac, win) = pair();
        std::fs::write(mac.join("big.bin"), incompressible(BUNDLE_CHUNK_SIZE + 1024 * 1024)).unwrap();
        run(&mac, &["add", "-A"]);
        run(&mac, &["commit", "-q", "-m", "big"]);
        let ticket = create_bundle(&mac, &["refs/heads/main".into()], &local_tips(&win).unwrap()).unwrap();
        assert!(ticket.size > BUNDLE_CHUNK_SIZE as u64, "il pacchetto deve stare in piu' pezzi");
        let synced = sync(&win, &mac, &[]);
        assert_eq!(synced[0].state, BranchState::Advanced);
        assert!(win.join("big.bin").exists());
    }

    #[test]
    fn a_damaged_bundle_is_refused_before_git() {
        let (_root, mac, win) = pair();
        commit(&mac, "b.txt", "b");
        let mut ticket = create_bundle(&mac, &["refs/heads/main".into()], &local_tips(&win).unwrap()).unwrap();
        let real = ticket.clone();
        ticket.sha256 = "0".repeat(64);
        let mut writer = BundleWriter::new(&ticket).unwrap();
        while writer.written < ticket.size {
            let chunk = read_bundle_chunk(&real.id, writer.written, false).unwrap();
            writer.push(&chunk).unwrap();
        }
        assert!(writer.finish().is_err());
    }

    #[test]
    fn wip_pieces_need_the_wip_command() {
        // Un peer in sola lettura usa il comando delle branch: anche con l'id
        // giusto non legge un pacchetto di modifiche non committate (A6).
        let (_root, mac, _win) = pair();
        std::fs::write(mac.join("a.txt"), "changed").unwrap();
        let snap = snapshot(&mac).unwrap().expect("c'e' una modifica da portare");
        let ticket = create_wip_bundle(&mac, &[format!("refs/studio/wip/{}", snap.id)], &[]).unwrap();
        assert!(read_bundle_chunk(&ticket.id, 0, false).is_err());
        assert!(read_bundle_chunk(&ticket.id, 0, true).is_ok());
    }

    #[test]
    fn branches_differing_only_by_case_are_reported_and_left_alone() {
        // R-MI-35: `Feature` sul Mac e `feature` qui finirebbero nello stesso
        // file di riferimento su macOS e Windows.
        let (_root, mac, win) = pair();
        run(&mac, &["branch", "Feature"]);
        run(&win, &["branch", "feature"]);
        let before = run(&win, &["rev-parse", "feature"]);
        let report = sync(&win, &mac, &[]);
        let conflict = report.iter().find(|branch| branch.name == "Feature").unwrap();
        assert_eq!(conflict.state, BranchState::CaseConflict);
        assert_eq!(conflict.reason.as_deref(), Some("feature"));
        assert_eq!(run(&win, &["rev-parse", "feature"]), before, "la branch di qui resta com'era");
        assert_eq!(run(&win, &["for-each-ref", &format!("{}Feature", tracking_prefix("mac"))]), "", "nessun riferimento di tracciamento");
    }

    #[test]
    fn the_move_estimate_counts_modified_new_and_deleted_files() {
        let (_root, mac, _win) = pair();
        commit(&mac, "gone.txt", "x");
        std::fs::write(mac.join("a.txt"), "12345").unwrap();
        std::fs::write(mac.join("new.txt"), "123").unwrap();
        std::fs::remove_file(mac.join("gone.txt")).unwrap();
        assert_eq!(estimate_wip(&mac).unwrap(), WipEstimate { files: 3, bytes: 8 });
    }

    // ── RV-G1: fine riga dell'utente ──────────────────────────────────────

    /// Repository con `core.autocrlf=true` e i file di testo in CRLF sul
    /// disco, HEAD in LF: e' lo stato di ogni installazione Windows di Git
    /// dopo un `git checkout`.
    fn crlf_repo() -> (TempPath, PathBuf) {
        let root = TempPath::new("");
        std::fs::create_dir_all(&root.0).unwrap();
        let dir = root.0.join("win");
        std::fs::create_dir_all(&dir).unwrap();
        run(&dir, &["init", "-q", "-b", "main"]);
        run(&dir, &["config", "core.autocrlf", "true"]);
        std::fs::write(dir.join("a.txt"), "uno\ndue\n").unwrap();
        std::fs::write(dir.join("b.txt"), "tre\nquattro\n").unwrap();
        run(&dir, &["add", "-A"]);
        run(&dir, &["commit", "-q", "-m", "base"]);
        // Come farebbe `git checkout`: i file sul disco diventano CRLF, HEAD
        // resta LF.
        std::fs::remove_file(dir.join("a.txt")).unwrap();
        std::fs::remove_file(dir.join("b.txt")).unwrap();
        run(&dir, &["checkout", "--", "a.txt", "b.txt"]);
        assert!(std::fs::read(dir.join("a.txt")).unwrap().contains(&b'\r'));
        (root, dir)
    }

    /// Il cuore di RV-G1: una cartella CRLF perfettamente pulita non e' una
    /// modifica, quindi non produce istantanea.
    #[test]
    fn una_cartella_crlf_pulita_non_produce_istantanea() {
        let (_root, dir) = crlf_repo();
        assert_eq!(run(&dir, &["status", "--porcelain"]), "", "la cartella e' pulita per l'utente");
        assert!(
            local_snapshot(&dir).unwrap().is_none(),
            "prima l'override autocrlf=false faceva sembrare sporca ogni riga"
        );
        // Il valore dell'override: senza, l'albero di lavoro coincide con HEAD.
        assert_eq!(
            worktree_tree(&dir).unwrap(),
            run(&dir, &["rev-parse", "HEAD^{tree}"])
        );
    }

    /// Una modifica vera su file CRLF diventa un blob LF: le due macchine
    /// vedono lo stesso contenuto, che era lo scopo dichiarato di M5.
    #[test]
    fn una_modifica_su_crlf_produce_un_blob_lf() {
        let (_root, dir) = crlf_repo();
        std::fs::write(dir.join("a.txt"), "uno\r\ndue cambiato\r\n").unwrap();
        let snapshot = local_snapshot(&dir).unwrap().expect("c'e' una modifica vera");
        let blob_file = run(&dir, &["show", &format!("{}:a.txt", snapshot.commit)]);
        assert!(!blob_file.contains('\r'), "blob con CRLF: {blob_file:?}");
        assert_eq!(blob_file, "uno\ndue cambiato");
        // E il diff contro HEAD tocca la sola riga cambiata.
        let diff = run(&dir, &["diff", "--numstat", &format!("HEAD..{}", snapshot.commit)]);
        assert_eq!(diff, "1\t1\ta.txt", "diff su piu' righe: {diff}");
    }

    /// Due copie con la stessa configurazione CRLF: nessuna modifica locale e
    /// l'avanzamento passa, senza falso `conflict:` (il guasto B1 del
    /// rapporto).
    #[test]
    fn una_copia_crlf_pulita_avanza_senza_conflitti() {
        let (_root, mac, win) = pair();
        for side in [&mac, &win] {
            run(side, &["config", "core.autocrlf", "true"]);
        }
        // Riscrive i file in CRLF come dopo un checkout su Windows.
        for side in [&mac, &win] {
            std::fs::remove_file(side.join("a.txt")).unwrap();
            run(side, &["checkout", "--", "a.txt"]);
        }
        commit(&mac, "b.txt", "b");
        let report = sync(&win, &mac, &[]);
        assert_eq!(
            (report[0].state, report[0].reason.clone()),
            (BranchState::Advanced, None)
        );
        assert!(win.join("b.txt").exists());
        assert_eq!(run(&win, &["status", "--porcelain"]), "");
    }

    /// Un merge dell'utente in corso ferma anche l'avanzamento delle copie:
    /// `read-tree --reset -u` butterebbe via gli stadi di conflitto (RV-G3).
    #[test]
    fn un_merge_in_corso_ferma_l_avanzamento_delle_copie() {
        let (_root, mac, win) = pair();
        let head = commit(&mac, "b.txt", "b");
        // Il commit dell'altra copia deve esistere qui: nel giro di rete vero
        // arriva col pacchetto (`fetch_into` fa la stessa cosa).
        fetch_into(&win, &mac, "mac");
        let before = run(&win, &["rev-parse", "HEAD"]);
        std::fs::write(
            git_path(&win, "MERGE_HEAD").unwrap(),
            run(&win, &["rev-parse", "HEAD"]),
        )
        .unwrap();
        let error = advance(&win, "main", &before, &head, Some(&win), false, &[]).unwrap_err();
        assert!(
            error.contains("merge") || error.contains("Operazione non eseguita"),
            "{error}"
        );
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), before, "HEAD non si muove");
        // Tolto il merge, l'avanzamento torna possibile.
        std::fs::remove_file(git_path(&win, "MERGE_HEAD").unwrap()).unwrap();
        advance(&win, "main", &before, &head, Some(&win), false, &[]).unwrap();
        assert_eq!(run(&win, &["rev-parse", "HEAD"]), head);
    }

    /// Il prodotto con `autocrlf=true` non deve vedere modifiche fantasma
    /// dopo una riapplicazione: la cartella scritta da `read-tree -m -u`
    /// segue la configurazione dell'utente (CRLF), quindi `git status` deve
    /// dire solo «questo file e' cambiato» e il diff deve toccare la sola
    /// riga locale. E' la proprieta' che conta al posto del confronto byte
    /// per byte dei test deterministici.
    #[test]
    fn una_riapplicazione_con_autocrlf_lascia_lo_stato_giusto() {
        let (_root, mac, win) = pair();
        // Un file di tre righe: una modifica locale e una remota stanno su
        // righe diverse e si uniscono davvero.
        commit(&mac, "o.txt", "l1\nl2\nl3\n");
        sync(&win, &mac, &[]);
        for side in [&mac, &win] {
            run(side, &["config", "core.autocrlf", "true"]);
            // Riscrive i file come dopo un checkout Windows: CRLF sul disco,
            // LF in HEAD.
            std::fs::remove_file(side.join("o.txt")).unwrap();
            run(side, &["checkout", "--", "o.txt"]);
            assert!(std::fs::read(side.join("o.txt")).unwrap().contains(&b'\r'));
        }
        // Nessuna modifica fantasma: la cartella e' pulita per git, e
        // l'istantanea non ha niente da mettere da parte (RV-G1).
        assert_eq!(run(&win, &["status", "--porcelain"]), "");
        assert!(local_snapshot(&win).unwrap().is_none());

        // L'altra copia cambia la prima riga, qui si cambia la terza.
        commit(&mac, "o.txt", "remoto\nl2\nl3\n");
        std::fs::write(win.join("o.txt"), "l1\r\nl2\r\nlocale\r\n").unwrap();
        let report = sync(&win, &mac, &[]);
        assert_eq!(
            (report[0].state, report[0].reason.clone()),
            (BranchState::Advanced, None),
            "la modifica locale doveva riapplicarsi"
        );
        assert_eq!(
            run(&win, &["status", "--porcelain"]),
            "M o.txt",
            "git deve vedere solo o.txt modificato"
        );
        // Il contenuto sul disco e' la fusione, nella forma che l'utente
        // aspetta, e il diff tocca solo la riga locale.
        let disk = std::fs::read_to_string(win.join("o.txt")).unwrap();
        assert!(disk.contains("remoto") && disk.contains("locale"), "{disk:?}");
        // Una riga locale sostituita: un `+` e un `-`, non l'intero file.
        let diff = run(&win, &["diff", "--numstat"]);
        assert_eq!(diff, "1\t1\to.txt", "il diff tocca piu' righe: {diff}");
        assert_eq!(run(&win, &["diff", "--cached", "--name-only"]), "", "niente in stage");
    }

    // ── RV-G10: impronta dei file sporchi ─────────────────────────────────

    /// Correggere la riga in conflitto cambia dimensione e data del file:
    /// l'impronta deve cambiare, altrimenti l'esito negativo resta in cache.
    #[test]
    fn l_impronta_cambia_quando_cambia_il_contenuto_di_un_file_gia_sporco() {
        let (_root, mac, _win) = pair();
        std::fs::write(mac.join("a.txt"), "prima\n").unwrap();
        let before = dirty_fingerprint(&mac).unwrap();
        // Stessa riga di `status`, contenuto diverso: senza la stat dei file
        // questa era la stessa impronta (RV-G10).
        std::fs::write(mac.join("a.txt"), "seconda versione\n").unwrap();
        let after = dirty_fingerprint(&mac).unwrap();
        assert_ne!(before, after, "l'impronta deve seguire il contenuto");
        // Un file nuovo cambia l'impronta anche lui.
        std::fs::write(mac.join("nuovo.txt"), "x").unwrap();
        assert_ne!(after, dirty_fingerprint(&mac).unwrap());
    }

    // ── RV-G8: una guardia per repository ─────────────────────────────────

    /// La corsia e' un worktree dello stesso repository: la guardia della
    /// cartella principale e quella della corsia sono lo stesso diritto.
    #[test]
    fn la_guardia_e_per_repository_non_per_cartella() {
        let (root, mac, _win) = pair();
        let lane = root.0.join("corsia");
        run(&mac, &["worktree", "add", "-q", "-b", "corsia", lane.to_str().unwrap()]);
        let main_guard = SyncGuard::acquire(&mac.to_string_lossy()).unwrap();
        assert!(
            SyncGuard::try_acquire(&lane.to_string_lossy()).unwrap().is_none(),
            "la corsia condivide il repository con la principale"
        );
        drop(main_guard);
        assert!(SyncGuard::try_acquire(&lane.to_string_lossy()).unwrap().is_some());
        // Due repository diversi restano indipendenti.
        let other = root.0.join("altro");
        std::fs::create_dir_all(&other).unwrap();
        run(&other, &["init", "-q", "-b", "main"]);
        autocrlf_off(&other);
        let _first = SyncGuard::acquire(&mac.to_string_lossy()).unwrap();
        assert!(SyncGuard::try_acquire(&other.to_string_lossy()).unwrap().is_some());
    }

    /// L'indice temporaneo parte dall'indice vero: una modifica gia' in stage
    /// non si perde, e i file non toccati non vengono riletti.
    #[test]
    fn l_istantanea_parte_dall_indice_vero_e_tiene_lo_stage() {
        let (_root, mac, _win) = pair();
        std::fs::write(mac.join("staged.txt"), "in stage\n").unwrap();
        run(&mac, &["add", "staged.txt"]);
        let tree = worktree_tree(&mac).unwrap();
        let listed = run(&mac, &["ls-tree", "--name-only", &tree]);
        assert!(listed.contains("staged.txt"), "{listed}");
        // L'indice vero non e' stato toccato.
        assert!(run(&mac, &["diff", "--cached", "--name-only"]).contains("staged.txt"));
    }
}
