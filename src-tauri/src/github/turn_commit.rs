//! Commit automatici di Studio sul repository: il lavoro dell'agente a fine
//! turno (R-MI-73) e le modifiche in sospeso di una copia per «Allinea tutto»
//! (R-MI-74).
//!
//! R-MI-73 non committa «tutto quello che e' sporco»: confronta lo stato del
//! working tree all'inizio del turno (istantanea presa da
//! `git_turn_snapshot`) con quello alla fine e prende solo i file cambiati in
//! quel mezzo. Un file gia' modificato a mano prima del turno e non toccato
//! dall'agente resta fuori dal commit, e anche un file nuovo creato prima del
//! turno. Il commit e' path-scoped come quello del diario (R-MI-46): gli altri
//! file sporchi dell'utente restano non committati.
//!
//! Le operazioni si serializzano per repository con il `SyncGuard` della serie
//! delle copie (`copies.rs`): due `git commit` paralleli sullo stesso indice
//! finirebbero in `index.lock`, e la stessa guardia tiene gia' fuori i giri di
//! sincronizzazione. Chi la trova occupata riprova per un paio di secondi e
//! poi risponde `busy` invece di far fallire il turno.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

// `no_hooks_path` vive in `copies`: la usano anche gli avanzamenti automatici
// delle copie, e una sola definizione evita che le due regole divergano.
use super::copies::{is_busy_in_backend, no_hooks_path, operation_in_progress, SyncGuard};

/// Quante volte si riprova un git che scrive prima di dichiarare l'indice
/// occupato. Con l'attesa sotto sono un paio di secondi.
const LOCK_ATTEMPTS: u32 = 12;
const LOCK_WAIT: Duration = Duration::from_millis(200);

/// Oltre questo tempo un git di questo modulo e' appeso (RV-G6). Due minuti:
/// un commit con hook e' gia' fuori dalla norma, un blocco vero non finisce
/// da solo.
const GIT_TIMEOUT: Duration = Duration::from_secs(120);

/// Identita' dei commit di Studio: le stesse variabili che usa l'unione delle
/// copie, cosi' un repository senza `user.name` configurato non fa fallire il
/// commit di fine turno con un errore grezzo di git.
const STUDIO_IDENTITY: [(&str, &str); 4] = [
    ("GIT_AUTHOR_NAME", "OMP Studio"),
    ("GIT_AUTHOR_EMAIL", "studio@omp.local"),
    ("GIT_COMMITTER_NAME", "OMP Studio"),
    ("GIT_COMMITTER_EMAIL", "studio@omp.local"),
];

/// Voce dell'istantanea: un file sporco o nuovo non ignorato e l'impronta del
/// suo contenuto (`git hash-object`). Per un file cancellato l'impronta e'
/// vuota: non c'e' contenuto da confrontare, la cancellazione e' il cambiamento.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SnapshotEntry {
    pub path: String,
    pub hash: String,
}

/// Esito del commit di fine turno (R-MI-73).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TurnCommit {
    /// File entrati nel commit, in ordine di percorso.
    pub committed: Vec<String>,
    pub commit: Option<String>,
    /// Perche' non si e' committato, quando non si e' committato.
    pub skipped: Option<String>,
}

/// Esito del commit di «Allinea tutto» (R-MI-74).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PendingCommit {
    pub commit: Option<String>,
    pub skipped: Option<String>,
    /// Percorsi lasciati fuori dal commit perche' avevano modifiche sia in
    /// stage sia fuori (`git add -p`). `commit --only` prenderebbe il
    /// contenuto del working tree e appiattirebbe lo stage: la scelta
    /// dell'utente su cosa committare andrebbe persa. Restano sporchi e
    /// vengono nominati nel risultato. Vuoto (e assente dal JSON) quando non
    /// ce ne sono: il contratto con la finestra resta `commit`/`skipped`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub partial: Vec<String>,
}

/// Un file sporco secondo `git status --porcelain=v2 -z`.
#[derive(Debug, Clone)]
struct DirtyFile {
    path: String,
    /// Cancellato nel working tree: non ha un contenuto da calcolare.
    deleted: bool,
    /// Modificato sia in stage sia fuori (`git add -p`): l'indice ha una
    /// versione che il working tree non ha piu'. Serve a «Allinea tutto» per
    /// non appiattire la scelta dell'utente.
    partial: bool,
}

// ── git ────────────────────────────────────────────────────────────────────

fn git_env(extra: &[(&str, &str)], read: bool) -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = vec![
        ("LC_ALL".into(), "C".into()),
        ("LANGUAGE".into(), "C".into()),
        // Mai una richiesta di credenziali a meta' di un commit automatico.
        ("GIT_TERMINAL_PROMPT".into(), "0".into()),
    ];
    // RV-G12: i percorsi di questo modulo sono nomi di file, non glob. Senza
    // questa variabile `src/routes/[slug]/+page.svelte` e' un modello e
    // `add`/`commit --only`/`ls-files` possono prendere anche file che
    // l'agente non ha toccato (o dire «tracciato» per il file sbagliato).
    // Vale per tutti i comandi del modulo: nessuno passa un percorso che debba
    // essere interpretato come modello.
    env.push(("GIT_LITERAL_PATHSPECS".into(), "1".into()));
    if read {
        // Le sole letture non devono prendere `index.lock`: altrimenti lo
        // stato letto mentre l'agente scrive blocca il commit che segue.
        env.push(("GIT_OPTIONAL_LOCKS".into(), "0".into()));
    }
    for (key, value) in extra {
        env.push(((*key).to_string(), (*value).to_string()));
    }
    env
}

fn run_git(
    dir: &Path,
    args: &[&str],
    extra: &[(&str, &str)],
    read: bool,
    stdin: Option<&[u8]>,
) -> Result<Vec<u8>, String> {
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut cmd = Command::new("git");
    // Prima di ogni `env`: toglie gli override ereditati senza cancellare le
    // variabili che il chiamante passa in `extra`.
    crate::git_env::sanitize(&mut cmd);
    // Nessun override di `core.autocrlf` (RV-G2): forzarlo a `false` faceva
    // memorizzare i byte CRLF del working tree come blob. Su Windows, dove Git
    // nasce con `autocrlf=true`, ogni file toccato dall'agente finiva nel
    // repository con gli a capo CRLF, e il diff mostrava ogni riga come
    // cambiata. Con la configurazione dell'utente `add` normalizza in LF.
    // Resta `core.filemode=false`: il bit di esecuzione non esiste su Windows
    // e senza questa opzione ogni file eseguibile del Mac sembrerebbe
    // modificato qui.
    cmd.current_dir(dir)
        .args(["-c", "core.filemode=false"])
        .args(args)
        .envs(git_env(extra, read))
        .stdin(if stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Il timeout serve ai commit lanciati dall'utente o dall'agente con hook o
    // firma (RV-G6): oltre due minuti il commit e' appeso a una richiesta di
    // credenziali che nessuno vedra' mai, e il `SyncGuard` resta preso. La
    // scadenza e' oltre qualunque commit reale: quelli automatici non hanno
    // hook (D2), gli altri li ha chiesti l'utente e non hanno fretta.
    //
    // La scadenza vale anche per il ramo con stdin (S11-G4): `hash-object
    // --stdin-paths`, `add` e `commit` passano i percorsi da li'. Prima quel
    // ramo aspettava `wait_with_output` senza limite, e un git appeso teneva
    // la guardia del repository per sempre.
    let timeout = git_timeout(dir);
    let out = match capture_git_with_timeout(&mut cmd, stdin, timeout) {
        Ok(Some(out)) => out,
        Ok(None) => return Err(timeout_error(args, timeout)),
        Err(error) => return Err(format!("git {}: {error}", args.join(" "))),
    };
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("git {} failed", args.join(" "))
        } else {
            stderr
        });
    }
    Ok(out.stdout)
}

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    run_git(dir, args, &[], true, None).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

/// La scadenza dei git di questo modulo. In produzione e' `GIT_TIMEOUT`; i
/// test la abbassano per una sola cartella, cosi' provano il ramo della
/// scadenza senza aspettare due minuti e senza accorciare i git degli altri
/// test che girano in parallelo.
fn git_timeout(dir: &Path) -> Duration {
    #[cfg(test)]
    if let Ok(configured) = TEST_TIMEOUT.lock() {
        if let Some((path, timeout)) = configured.as_ref() {
            if dir.starts_with(path) {
                return *timeout;
            }
        }
    }
    let _ = dir;
    GIT_TIMEOUT
}

#[cfg(test)]
static TEST_TIMEOUT: std::sync::Mutex<Option<(PathBuf, Duration)>> = std::sync::Mutex::new(None);

/// Messaggio di una git che non ha risposto entro la scadenza (RV-G6).
fn timeout_error(args: &[&str], timeout: Duration) -> String {
    crate::tr!(
        format!("git {} non ha risposto entro {} secondi", args.join(" "), timeout.as_secs()),
        format!("git {} did not answer within {} seconds", args.join(" "), timeout.as_secs())
    )
    .to_string()
}

/// Aspetta la fine del processo fino alla scadenza. `None` significa scadenza
/// (o `try_wait` fallito): l'albero e' gia' stato abbattuto e raccolto, cosi'
/// nessun processo resta vivo quando il chiamante lascia la guardia.
#[cfg(target_os = "windows")]
fn wait_with_deadline(
    child: &mut std::process::Child,
    deadline: Instant,
    job: Option<&crate::process_tree::WindowsJob>,
) -> Option<std::process::ExitStatus> {
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            Ok(None) | Err(_) => {
                if let Some(job) = job {
                    job.terminate();
                }
                crate::process_tree::kill_process_tree(Some(child.id()), job);
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// Come sopra, senza Job Object: su Unix si abbatte il process group creato
/// con `process_group(0)`.
#[cfg(not(target_os = "windows"))]
fn wait_with_deadline(
    child: &mut std::process::Child,
    deadline: Instant,
) -> Option<std::process::ExitStatus> {
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            Ok(None) | Err(_) => {
                crate::process_tree::kill_process_tree(Some(child.id()));
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// Esegue `cmd` con pipe drenate e una scadenza che vale anche per la
/// scrittura di stdin e per la chiusura dell'albero (RV-G6, S11-G4).
///
/// `input` alimenta stdin (`None` = stdin chiuso, come una lettura). Alla
/// scadenza l'albero viene abbattuto (Job Object su Windows, process group su
/// Unix) e solo dopo l'uscita si raccolgono stdin, stdout e stderr: al ritorno
/// non resta nessun processo ne' thread, quindi la guardia del repository si
/// libera davvero. `hash-object --stdin-paths`, `add` e `commit` passano i
/// percorsi su stdin; senza questa scadenza un git bloccato teneva presa la
/// `SyncGuard`.
pub(crate) fn capture_git_with_timeout(
    cmd: &mut Command,
    input: Option<&[u8]>,
    timeout: Duration,
) -> std::io::Result<Option<std::process::Output>> {
    use std::io::{Read, Write};

    cmd.stdin(if input.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }

    let mut child = cmd.spawn()?;
    #[cfg(target_os = "windows")]
    let job = crate::process_tree::WindowsJob::create_for_process(child.id()).ok();

    // stdin si scrive su un thread: un git che smette di leggerlo non blocca
    // la scadenza. La chiusura della pipe (drop) e' l'EOF che git aspetta.
    let writer = child.stdin.take().map(|mut pipe| {
        let input = input.unwrap_or_default().to_vec();
        std::thread::spawn(move || {
            let _ = pipe.write_all(&input);
        })
    });

    // Le pipe si drenano su thread dedicati: riempiendosi bloccherebbero il
    // figlio prima ancora che la scadenza potesse scattare.
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();
    let stdout_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(pipe) = stdout_pipe.as_mut() {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });
    let stderr_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(pipe) = stderr_pipe.as_mut() {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + timeout;
    #[cfg(target_os = "windows")]
    let status = wait_with_deadline(&mut child, deadline, job.as_ref());
    #[cfg(not(target_os = "windows"))]
    let status = wait_with_deadline(&mut child, deadline);

    if let Some(writer) = writer {
        let _ = writer.join();
    }
    let stdout = stdout_reader.join().unwrap_or_default();
    let stderr = stderr_reader.join().unwrap_or_default();
    Ok(status.map(|status| std::process::Output {
        status,
        stdout,
        stderr,
    }))
}

fn git_write(dir: &Path, args: &[&str]) -> Result<String, String> {
    run_git(dir, args, &[], false, None).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

// ── stato del working tree ─────────────────────────────────────────────────

/// Divide una riga `--porcelain=v2` nei suoi campi e restituisce il percorso.
/// I percorsi possono contenere spazi, quindi si taglia dopo un numero fisso
/// di campi invece di dividere tutta la riga.
fn path_after(record: &str, fields: usize) -> Option<&str> {
    let parts: Vec<&str> = record.splitn(fields + 1, ' ').collect();
    if parts.len() <= fields {
        return None;
    }
    Some(parts[fields])
}

/// File sporchi o nuovi non ignorati, con il flag «da mettere in stage».
/// `-z` separa con NUL e non mette virgolette: i nomi con spazi o caratteri
/// non ASCII arrivano intatti.
fn dirty_files(dir: &Path) -> Result<Vec<DirtyFile>, String> {
    let raw = run_git(
        dir,
        &["status", "--porcelain=v2", "-z", "--untracked-files=all"],
        &[],
        true,
        None,
    )?;
    let text = String::from_utf8_lossy(&raw);
    let mut entries = text.split('\0').filter(|entry| !entry.is_empty());
    let mut files = Vec::new();
    while let Some(entry) = entries.next() {
        let kind = entry.as_bytes().first().copied();
        match kind {
            // `? <percorso>`: non tracciato, non ignorato.
            Some(b'?') => {
                if let Some(path) = path_after(entry, 1) {
                    files.push(DirtyFile {
                        path: path.to_owned(),
                        deleted: false,
                        partial: false,
                    });
                }
            }
            // `1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <percorso>`
            // `2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <percorso>`
            // `u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <percorso>`
            Some(b'1') | Some(b'2') | Some(b'u') => {
                let fields = match kind {
                    Some(b'1') => 8,
                    Some(b'2') => 9,
                    _ => 10,
                };
                let Some(path) = path_after(entry, fields) else {
                    continue;
                };
                let xy = entry.split(' ').nth(1).unwrap_or("");
                // La lettera di sinistra e' l'indice, quella di destra il
                // working tree: una rinomina sta in una delle due a seconda di
                // dove e' stata fatta, e in entrambi i casi conta.
                let bytes = xy.as_bytes();
                let renamed = bytes.first() == Some(&b'R') || bytes.get(1) == Some(&b'R');
                // `D` nel working tree: cancellato, nessun contenuto da
                // confrontare.
                let deleted = bytes.get(1) == Some(&b'D');
                // `X` (indice) e `Y` (working tree) entrambe impegnate: parte
                // del file e' in stage e parte no. E' esattamente lo stage
                // parziale di `git add -p`, che un `commit --only` del
                // working tree appiattirebbe. In `--porcelain=v2` il lato
                // pulito e' `.` (non lo spazio di `--porcelain`).
                let changed = |letter: Option<&u8>| letter.is_some_and(|value| *value != b'.' && *value != b' ');
                let partial = changed(bytes.first()) && changed(bytes.get(1));
                files.push(DirtyFile {
                    path: path.to_owned(),
                    deleted,
                    partial,
                });
                // Rinomina e copia portano il percorso di origine
                // nell'elemento successivo, separato da NUL. In una rinomina
                // l'origine non esiste piu' e fa parte dello stesso
                // cambiamento: senza, un commit path-scoped lascerebbe il
                // vecchio file al suo posto. In una copia l'origine resta e
                // non si tocca: trascinarla nel commit prenderebbe anche
                // modifiche che l'agente non ha fatto li'.
                if kind == Some(b'2') {
                    if let Some(origin) = entries.next() {
                        // In una copia (`C`) l'origine esiste ancora e non fa
                        // parte del cambiamento: conta solo il percorso nuovo.
                        if renamed {
                            // Stessa scelta dello stage del percorso nuovo: se
                            // quello resta fuori dal commit, nemmeno l'origine
                            // puo' entrare (il commit cancellerebbe il file
                            // vecchio lasciando il nuovo non committato).
                            files.push(DirtyFile {
                                path: origin.to_owned(),
                                deleted: true,
                                partial,
                            });
                        }
                    }
                }
            }
            _ => {}
        }
    }
    Ok(files)
}

/// Impronta del contenuto di ogni file che esiste sul disco, in un solo
/// processo git (`--stdin-paths`). I file cancellati restano senza impronta:
/// sono un cambiamento anche senza contenuto da confrontare.
fn content_hashes(dir: &Path, files: &[DirtyFile]) -> Result<Vec<SnapshotEntry>, String> {
    // Un percorso puo' comparire due volte (una rinomina porta il percorso
    // nuovo e quello di origine): vale una voce sola, e la cancellazione vince
    // sul contenuto. `BTreeMap` tiene gia' l'ordine dei percorsi.
    let mut state: std::collections::BTreeMap<&str, bool> = std::collections::BTreeMap::new();
    for file in files {
        let deleted = state.entry(file.path.as_str()).or_insert(false);
        *deleted = *deleted || file.deleted;
    }
    let present: Vec<&str> = state
        .iter()
        .filter(|(path, deleted)| !**deleted && dir.join(path).is_file())
        .map(|(path, _)| *path)
        .collect();
    let mut hashes: std::collections::HashMap<&str, String> = std::collections::HashMap::new();
    if !present.is_empty() {
        // `--stdin-paths` legge percorsi separati da newline: un nome con
        // newline non e' rappresentabile qui, ma e' anche un caso che git
        // stesso non gestisce nei percorsi quotati.
        if present.iter().any(|path| path.contains('\n')) {
            return Err("Unsupported path with newline".into());
        }
        let stdin = format!("{}\n", present.join("\n"));
        let raw = run_git(
            dir,
            &["hash-object", "--stdin-paths"],
            &[],
            true,
            Some(stdin.as_bytes()),
        )?;
        let values: Vec<String> = String::from_utf8_lossy(&raw)
            .lines()
            .map(|line| line.trim().to_owned())
            .collect();
        if values.len() != present.len() {
            return Err("Unexpected hash-object output".into());
        }
        for (path, hash) in present.iter().copied().zip(values) {
            hashes.insert(path, hash);
        }
    }
    Ok(state
        .into_iter()
        .map(|(path, deleted)| SnapshotEntry {
            // Un file cancellato non ha contenuto: l'impronta vuota e' la firma
            // della cancellazione, e cambiarla non la distingue piu'.
            hash: if deleted {
                String::new()
            } else {
                hashes.get(path).cloned().unwrap_or_default()
            },
            path: path.to_owned(),
        })
        .collect())
}

fn snapshot(dir: &Path) -> Result<Vec<SnapshotEntry>, String> {
    let files = dirty_files(dir)?;
    content_hashes(dir, &files)
}

// ── condizioni che fermano il commit ───────────────────────────────────────

// `operation_in_progress` vive in `copies.rs` (RV-G3): la serve anche alla
// pull, e due copie divergerebbero.

/// Solo per i test: finge un'altra sessione con un turno aperto nella stessa
/// cartella. Il registro vero vive in `rpc`, che qui non e' costruibile; il
/// ramo che conta e' pero' questo, e la sua decisione si prova davvero.
/// E' globale e non `thread_local` perche' il comando gira su
/// `spawn_blocking`, cioe' su un altro thread: un solo test lo alza.
#[cfg(test)]
static OTHER_TURN_RUNNING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// I test girano in parallelo: chi alza `OTHER_TURN_RUNNING` prende questo
/// lucchetto, cosi' un altro test non vede il turno finto. E' un mutex
/// asincrono perche' la guardia attraversa l'`await` del comando.
#[cfg(test)]
async fn other_turn_gate() -> tokio::sync::MutexGuard<'static, ()> {
    static GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    GATE.lock().await
}

/// Vero se un'altra sessione ha un turno aperto nella stessa cartella
/// (RV-G7). Il turno chiamante e' gia' chiuso quando il commit parte
/// (`agent_end` prima di `onTurnEnd`), quindi ogni turno che risulta aperto e'
/// di un'altra chat: non serve escludere la propria sessione.
fn another_turn_running(dir: &Path) -> bool {
    #[cfg(test)]
    if OTHER_TURN_RUNNING.load(std::sync::atomic::Ordering::Relaxed) {
        return true;
    }
    is_busy_in_backend(dir)
}

fn detached_head(dir: &Path) -> bool {
    git(dir, &["symbolic-ref", "-q", "HEAD"]).is_err()
}

/// Il repository ha gia' un commit. Su un repository senza commit `HEAD` non
/// risolve e `git commit --only` fallisce con un errore grezzo che all'utente
/// non dice niente: si salta, come gia' fa l'istantanea delle copie (M3).
fn has_head(dir: &Path) -> bool {
    git(dir, &["rev-parse", "--verify", "-q", "HEAD"]).is_ok()
}

/// Un prototipo del Laboratorio non si committa mai (R-MI-73): le revisioni le
/// gestisce il Laboratorio con i propri comandi.
fn inside_lab(dir: &Path) -> bool {
    let Some(root) = crate::lab::paths::lab_root() else {
        return false;
    };
    let root = std::fs::canonicalize(&root).unwrap_or(root);
    let target = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    target.starts_with(root)
}

fn canonical_or_self(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Vero solo per una cartella di lavoro git. `rev-parse
/// --is-inside-work-tree` esce con 0 anche in un repository nudo, stampando
/// `false`: guardare il solo codice di uscita farebbe passare un bare repo, e
/// il `git status` che segue fallirebbe con «this operation must be run in a
/// work tree» al posto di un salto pulito.
fn is_repository(dir: &Path) -> bool {
    git(dir, &["rev-parse", "--is-inside-work-tree"]).is_ok_and(|out| out == "true")
}

/// Prende la guardia del repository aspettando un giro in corso: fra
/// l'istantanea e il commit la sincronizzazione delle copie puo' averla in
/// mano per qualche centinaio di millisecondi. Passata l'attesa si risponde
/// `None`: il commit lo riprende il turno dopo (o il giro delle copie), non e'
/// un errore.
fn take_guard(dir: &Path) -> Result<Option<SyncGuard>, String> {
    SyncGuard::acquire_waiting(&dir.to_string_lossy())
}

// ── commit ─────────────────────────────────────────────────────────────────

/// L'errore di git dice che un altro processo tiene l'indice. Succede se la
/// sincronizzazione delle copie (o un git dell'utente) sta scrivendo adesso:
/// non e' un errore da mostrare, e' un «riprova fra un istante».
fn index_locked(error: &str) -> bool {
    let lower = error.to_lowercase();
    lower.contains("index.lock")
        || lower.contains("unable to create")
        || lower.contains("another git process")
}

/// Git non ha trovato nulla da registrare: i file che l'istantanea dava per
/// cambiati erano tornati al contenuto di HEAD, oppure un altro processo li ha
/// gia' committati. Non e' un errore, e' un commit che non serve.
fn is_nothing_to_commit(error: &str) -> bool {
    let lower = error.to_lowercase();
    lower.contains("nothing to commit")
        || lower.contains("nothing added to commit")
        || lower.contains("no changes added")
        || lower.contains("nothing specified")
}

/// Elenca i file da committare e li committa con un commit path-scoped
/// (R-MI-46): solo i percorsi indicati, gli altri file sporchi restano
/// dell'utente. Restituisce i file entrati nel commit.
fn commit_paths(dir: &Path, wanted: &[String], message: &str) -> Result<Vec<String>, String> {
    if wanted.is_empty() {
        return Err("nothing to commit".into());
    }
    // Un file nuovo creato e poi cancellato nello stesso turno non e' ne'
    // tracciato ne' sul disco: `git add`/`commit --only` fallirebbero sul
    // pathspec, e non c'e' niente da registrare.
    //
    // RV-G5: conta anche cio' che sta in HEAD. Una cancellazione (`git rm`) o
    // l'origine di una rinomina (`git mv`) non e' nell'indice e non e' sul
    // disco: senza questo ramo il percorso spariva dall'elenco, e il commit
    // lasciava il vecchio file dov'era in HEAD con la cancellazione in stage
    // per sempre. `commit --only` parte da HEAD, quindi registra la
    // cancellazione se il percorso e' nell'elenco.
    let mut paths: Vec<&str> = Vec::with_capacity(wanted.len());
    let mut untracked: Vec<&str> = Vec::new();
    for path in wanted.iter().map(String::as_str) {
        if git(dir, &["ls-files", "--error-unmatch", "--", path]).is_ok() {
            paths.push(path);
        } else if dir.join(path).exists() {
            paths.push(path);
            untracked.push(path);
        } else if in_head(dir, path) {
            paths.push(path);
        }
    }
    if paths.is_empty() {
        return Err("nothing to commit".into());
    }
    if !untracked.is_empty() {
        // Come il commit: i percorsi su stdin, non sulla riga di comando, e
        // `GIT_LITERAL_PATHSPECS=1` dall'ambiente (RV-G12).
        add_with_lock_retry(dir, &untracked)?;
    }
    commit_with_lock_retry(dir, paths.as_slice(), message)
        .map(|_| paths.iter().map(|path| (*path).to_owned()).collect())
        .map_err(|error| {
            // L'aggiunta appena fatta non deve restare in stage: si toglie solo
            // l'indice dei file nuovi, che restano sul disco.
            if !untracked.is_empty() {
                let mut reset: Vec<String> = vec!["rm".into(), "-q".into(), "--cached".into(), "--".into()];
                reset.extend(untracked.iter().map(|path| (*path).to_owned()));
                let _ = git_write(dir, &reset.iter().map(String::as_str).collect::<Vec<_>>());
            }
            if index_locked(&error) {
                "busy".into()
            } else {
                error
            }
        })
}

/// Vero se il percorso esiste in HEAD: una cancellazione in stage o l'origine
/// di una rinomina non sono ne' nell'indice ne' sul disco, ma HEAD le ha
/// ancora.
fn in_head(dir: &Path, path: &str) -> bool {
    git(dir, &["cat-file", "-e", &format!("HEAD:{path}")]).is_ok()
}

/// Ripete un git che scrive finche' l'indice e' di qualcun altro. L'attesa e'
/// breve di proposito: se l'altro processo e' lungo, il commit si salta e lo
/// riprende il turno successivo (o il giro delle copie), non si resta appesi.
fn retry_on_lock<T>(mut run: impl FnMut() -> Result<T, String>) -> Result<T, String> {
    let mut last = Err("nothing attempted".to_string());
    for attempt in 0..LOCK_ATTEMPTS {
        match run() {
            Err(error) if index_locked(&error) && attempt + 1 < LOCK_ATTEMPTS => {
                std::thread::sleep(LOCK_WAIT);
                last = Err(error);
            }
            other => return other,
        }
    }
    last
}

fn add_with_lock_retry(dir: &Path, paths: &[&str]) -> Result<String, String> {
    let mut input = Vec::with_capacity(paths.iter().map(|path| path.len() + 1).sum());
    for path in paths {
        input.extend_from_slice(path.as_bytes());
        input.push(0);
    }
    // Anche `git add` esegue un hook (`post-index-change`): un progetto puo'
    // metterci codice che legge o muove file mentre il turno sta ancora
    // lavorando, quindi il processo punta `core.hooksPath` a una cartella che
    // non esiste pure qui, non solo nel commit (G3).
    let hooks = no_hooks_path(dir);
    let args = ["-c", hooks.as_str(), "add", "--pathspec-from-file=-", "--pathspec-file-nul"];
    retry_on_lock(|| {
        run_git(dir, &args, &[], false, Some(&input))
            .map(|out| String::from_utf8_lossy(&out).trim().to_string())
    })
}

/// Committa i soli percorsi indicati. I percorsi vanno su stdin con
/// `--pathspec-from-file=- --pathspec-file-nul` (RV-G12): migliaia di file
/// (uno scaffold, «Allinea tutto») supererebbero il limite di circa 32 KB
/// della riga di comando su Windows, e il commit fallirebbe senza dire perche'.
/// Il separatore NUL rende innocui anche i nomi con spazi o virgolette.
///
/// D2: niente hook ne' firma. Un `pre-commit` di lint-staged o una firma SSH
/// che apre una finestra di sistema bloccherebbero il turno (e il
/// `SyncGuard`) per un commit che l'utente non ha chiesto. `--no-verify` salta
/// gli hook, `commit.gpgsign=false` la firma; `--no-verify` pero' non salta
/// `post-commit`, quindi il processo punta `core.hooksPath` a una cartella che
/// non esiste (S11-G4). Vale solo per questo processo: i commit espliciti
/// dell'utente conservano hook e firma.
fn commit_with_lock_retry(dir: &Path, paths: &[&str], message: &str) -> Result<String, String> {
    let mut input = Vec::with_capacity(paths.iter().map(|path| path.len() + 1).sum());
    for path in paths {
        input.extend_from_slice(path.as_bytes());
        input.push(0);
    }
    let hooks = no_hooks_path(dir);
    let args = [
        "-c",
        "commit.gpgsign=false",
        "-c",
        hooks.as_str(),
        "commit",
        "--only",
        "--no-verify",
        "-m",
        message,
        "--pathspec-from-file=-",
        "--pathspec-file-nul",
    ];
    retry_on_lock(|| {
        run_git(dir, &args, &STUDIO_IDENTITY, false, Some(&input))
            .map(|out| String::from_utf8_lossy(&out).trim().to_string())
    })
}

fn head_commit(dir: &Path) -> Option<String> {
    git(dir, &["rev-parse", "HEAD"])
        .ok()
        .filter(|value| !value.is_empty())
}

/// File cambiati rispetto alla baseline: i nuovi, i modificati e i cancellati.
/// Un file gia' sporco prima del turno e rimasto identico non entra.
fn changed_since(baseline: &[SnapshotEntry], now: &[SnapshotEntry]) -> Vec<String> {
    let before: std::collections::HashMap<&str, &str> = baseline
        .iter()
        .map(|entry| (entry.path.as_str(), entry.hash.as_str()))
        .collect();
    let current: std::collections::HashSet<&str> =
        now.iter().map(|entry| entry.path.as_str()).collect();
    let mut changed: Vec<String> = now
        .iter()
        .filter(|entry| {
            !before
                .get(entry.path.as_str())
                .is_some_and(|hash| *hash == entry.hash.as_str())
        })
        .map(|entry| entry.path.clone())
        .collect();
    // Un file sporco all'inizio e pulito alla fine e' tornato al contenuto di
    // HEAD durante il turno: e' un cambiamento anche se `status` non lo
    // elenca piu'. Nel commit path-scoped non registra nulla (o registra il
    // ritorno a HEAD se l'indice era diverso), quindi includerlo non porta
    // dentro lavoro altrui.
    changed.extend(
        baseline
            .iter()
            .filter(|entry| !current.contains(entry.path.as_str()))
            .map(|entry| entry.path.clone()),
    );
    changed.sort();
    changed.dedup();
    changed
}

/// Impronta di un percorso in un'istantanea: `None` quando il file e' pulito
/// (o non esiste), perche' l'istantanea elenca solo cio' che e' sporco.
fn snapshot_hash<'a>(entries: &'a [SnapshotEntry], path: &str) -> Option<&'a str> {
    entries
        .iter()
        .find(|entry| entry.path == path)
        .map(|entry| entry.hash.as_str())
}

/// I percorsi da committare a fine turno. Senza `end` sono quelli cambiati
/// dalla baseline. Con `end` (fotografia presa quando il primo tentativo ha
/// trovato la cartella occupata) resta solo cio' che ha ancora lo stesso stato
/// di allora: un file toccato dopo la fine del turno e' lavoro dell'utente, o
/// di un'altra chat, e non deve viaggiare con il messaggio del turno
/// (R-MI-73).
fn turn_paths(baseline: &[SnapshotEntry], end: Option<&[SnapshotEntry]>, now: &[SnapshotEntry]) -> Vec<String> {
    let mut wanted = changed_since(baseline, now);
    if let Some(end) = end {
        let at_end: std::collections::HashMap<&str, &str> =
            end.iter().map(|entry| (entry.path.as_str(), entry.hash.as_str())).collect();
        // Entrambe assenti = pulito sia allora sia adesso: il percorso era
        // tornato a HEAD e resta un cambiamento del turno senza contenuto da
        // registrare (come senza `end`).
        wanted.retain(|path| at_end.get(path.as_str()).copied() == snapshot_hash(now, path));
    }
    wanted
}

/// Divide i file in sospeso per «Allinea tutto» in due gruppi: quelli
/// committabili e quelli con lo stage parziale di `git add -p`, che vanno
/// lasciati fuori (vedi `PendingCommit::partial`).
fn split_pending(files: &[DirtyFile]) -> (Vec<String>, Vec<String>) {
    let mut safe: Vec<String> = Vec::new();
    let mut partial: Vec<String> = Vec::new();
    for file in files {
        if file.partial {
            partial.push(file.path.clone());
        } else {
            safe.push(file.path.clone());
        }
    }
    safe.sort();
    safe.dedup();
    partial.sort();
    partial.dedup();
    (safe, partial)
}

// ── comandi ────────────────────────────────────────────────────────────────

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

/// Istantanea dei file sporchi o nuovi non ignorati (R-MI-73). La prende la
/// finestra all'inizio del turno e la ripassa al commit: senza, «cambiato
/// dall'agente» non si distingue da «sporco da prima».
#[tauri::command]
pub async fn git_turn_snapshot(project_path: String) -> Result<Vec<SnapshotEntry>, String> {
    blocking(move || {
        let dir = canonical_or_self(Path::new(&project_path));
        if !is_repository(&dir) {
            return Ok(Vec::new());
        }
        snapshot(&dir)
    })
    .await
}

/// Committa i soli file cambiati dall'inizio del turno (R-MI-73).
///
/// `end` e' la fotografia del working tree alla fine del turno, presa dalla
/// finestra quando un primo tentativo ha risposto `busy`: i tentativi
/// rimandati non possono usare la sola `baseline`, perche' fra la fine del
/// turno e il loro commit passa anche un minuto, e in quel tempo l'utente (o
/// un'altra chat) puo' aver toccato altri file. Con `end` entra solo cio' che
/// ha ancora lo stesso contenuto di allora; il resto resta nel working tree.
#[tauri::command]
pub async fn git_turn_commit(
    project_path: String,
    baseline: Vec<SnapshotEntry>,
    message: String,
    end: Option<Vec<SnapshotEntry>>,
) -> Result<TurnCommit, String> {
    let skipped = |reason: &str| TurnCommit {
        committed: Vec::new(),
        commit: None,
        skipped: Some(reason.to_owned()),
    };
    blocking(move || {
        let dir = canonical_or_self(Path::new(&project_path));
        if !is_repository(&dir) {
            return Ok(skipped("notGit"));
        }
        if inside_lab(&dir) {
            return Ok(skipped("lab"));
        }
        if operation_in_progress(&dir) {
            return Ok(skipped("merging"));
        }
        if detached_head(&dir) {
            return Ok(skipped("detached"));
        }
        if !has_head(&dir) {
            return Ok(skipped("noCommit"));
        }
        let Some(_guard) = take_guard(&dir)? else {
            return Ok(skipped("busy"));
        };
        // RV-G7: un'altra chat sta lavorando nella stessa cartella. Il suo
        // lavoro a meta' finirebbe in questo commit («cambiato dalla mia
        // baseline» comprende qualunque file scritto nel frattempo), che e'
        // esattamente il «commit a metà turno» che R-MI-73 vieta.
        //
        // D-F2: `busy` non consuma niente. Indice, working tree e baseline
        // restano quelli; e' il frontend che tiene la base e riprova con
        // attesa crescente (2, 5, 15, 30, 60 s, poi a ogni fine del giro delle
        // copie), unendo la base vecchia a quella del turno nuovo. Se intanto
        // parte un altro turno, i file non ancora committati restano coperti
        // dalla sua baseline: nessun file esce dall'auto-commit.
        //
        // Qui il turno chiamante e' gia' chiuso (il commit parte dopo
        // `agent_end`), quindi la sola sessione che risulta in corso e' quella
        // di un'altra chat.
        if another_turn_running(&dir) {
            return Ok(skipped("busy"));
        }
        // Lo stato si rilegge sotto la guardia: fra l'istantanea e il commit
        // puo' essere passato del tempo, ma la baseline resta quella del turno.
        // Con `end` (tentativo rimandato) conta anche che il contenuto non sia
        // cambiato dopo la fine del turno: `turn_paths` scarta il resto.
        let now = snapshot(&dir)?;
        let wanted = turn_paths(&baseline, end.as_deref(), &now);
        if wanted.is_empty() {
            return Ok(skipped("nothing"));
        }
        match commit_paths(&dir, &wanted, &message) {
            Ok(committed) => Ok(TurnCommit {
                committed,
                commit: head_commit(&dir),
                skipped: None,
            }),
            Err(error) if is_nothing_to_commit(&error) => Ok(skipped("nothing")),
            Err(error) => Err(error),
        }
    })
    .await
}

/// Committa tutte le modifiche in sospeso di questa copia (R-MI-74): tracciate
/// e nuove non ignorate. Non parte con un agente al lavoro nella cartella ne'
/// durante un'unione: in quei casi la copia si nomina e si aspetta.
#[tauri::command]
pub async fn copy_commit_pending(
    project_path: String,
    message: String,
) -> Result<PendingCommit, String> {
    let skipped = |reason: &str, partial: &[String]| PendingCommit {
        commit: None,
        skipped: Some(reason.to_owned()),
        partial: partial.to_vec(),
    };
    blocking(move || {
        let dir = canonical_or_self(Path::new(&project_path));
        if !is_repository(&dir) {
            return Ok(skipped("notGit", &[]));
        }
        if inside_lab(&dir) {
            return Ok(skipped("lab", &[]));
        }
        if operation_in_progress(&dir) {
            return Ok(skipped("merging", &[]));
        }
        if detached_head(&dir) {
            return Ok(skipped("detached", &[]));
        }
        if !has_head(&dir) {
            return Ok(skipped("noCommit", &[]));
        }
        // Occupazione e guardia insieme: l'agente puo' partire fra il
        // controllo e il commit, e il controllo va rifatto dentro la serie
        // serializzata per repository (A1, A2).
        let Some(_guard) = take_guard(&dir)? else {
            return Ok(skipped("busy", &[]));
        };
        if is_busy_in_backend(&dir) {
            return Ok(skipped("busy", &[]));
        }
        // I file con lo stage parziale di `git add -p` restano fuori: il commit
        // li prenderebbe dal working tree e appiattirebbe la scelta dell'utente
        // (e la parte gia' in stage finirebbe in questo commit comunque). Se
        // l'unica cosa in sospeso e' quella, la copia si nomina (`partial`)
        // invece di dirsi «niente da fare». Il campo `partial` dice quali
        // percorsi sono rimasti fuori.
        let (wanted, partial) = split_pending(&dirty_files(&dir)?);
        if wanted.is_empty() {
            return Ok(skipped(if partial.is_empty() { "nothing" } else { "partial" }, &partial));
        }
        match commit_paths(&dir, &wanted, &message) {
            Ok(_) => Ok(PendingCommit {
                commit: head_commit(&dir),
                skipped: None,
                partial,
            }),
            Err(error) if is_nothing_to_commit(&error) => Ok(skipped("nothing", &partial)),
            Err(error) => Err(error),
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempRepo(PathBuf);
    impl TempRepo {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("studio-turn-{}", uuid::Uuid::new_v4().simple()));
            std::fs::create_dir_all(&path).unwrap();
            let repo = Self(path);
            repo.run(&["init", "-q", "-b", "main"]);
            // Fine riga deterministico (RV-G1): su Windows il gitconfig di
            // sistema nasce con `core.autocrlf=true`, e dopo D1 il prodotto lo
            // rispetta, quindi i file del working tree diventano CRLF. Questi
            // test confrontano i byte scritti e riletti; i test dedicati al
            // CRLF riaccendono l'opzione di proposito.
            repo.run(&["config", "core.autocrlf", "false"]);
            repo
        }
        fn run(&self, args: &[&str]) -> String {
            let mut cmd = Command::new("git");
            cmd.current_dir(&self.0).args(args).envs(STUDIO_IDENTITY);
            crate::git_env::sanitize(&mut cmd);
            let out = cmd.output().unwrap();
            assert!(
                out.status.success(),
                "git {args:?}: {}",
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        }
        fn write(&self, file: &str, content: &str) {
            if let Some(parent) = self.0.join(file).parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(self.0.join(file), content).unwrap();
        }
        fn commit_all(&self, message: &str) {
            self.run(&["add", "-A"]);
            self.run(&["commit", "-q", "-m", message]);
        }
        fn tracked(&self, commit: &str) -> Vec<String> {
            // `--no-renames`: una rinomina deve mostrare sia il percorso
            // cancellato sia quello nuovo, cioe' tutto cio' che il commit tocca.
            let raw = self.run(&["show", "--name-only", "--no-renames", "--pretty=format:", commit]);
            raw.lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(str::to_owned)
                .collect()
        }
    }
    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Il cuore di R-MI-73: sporco prima del turno e non toccato resta fuori;
    /// nuovo e modificato entrano; cancellato entra.
    #[test]
    fn il_commit_di_fine_turno_prende_solo_il_lavoro_del_turno() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.write("b.txt", "b");
        repo.write("c.txt", "c");
        repo.write("mano.txt", "mano");
        repo.commit_all("base");
        // Sporco prima del turno: modificato a mano e mai toccato dall'agente.
        repo.write("mano.txt", "mano, modificato prima");
        let baseline = snapshot(&repo.0).unwrap();
        assert!(baseline.iter().any(|entry| entry.path == "mano.txt"));

        // Il turno: modifica `a.txt`, cancella `b.txt`, crea `nuovo.txt`.
        repo.write("a.txt", "a, cambiato");
        std::fs::remove_file(repo.0.join("b.txt")).unwrap();
        repo.write("nuovo.txt", "nuovo");

        let now = snapshot(&repo.0).unwrap();
        let wanted = changed_since(&baseline, &now);
        assert_eq!(
            wanted,
            vec![
                "a.txt".to_string(),
                "b.txt".to_string(),
                "nuovo.txt".to_string()
            ]
        );
        let committed = commit_paths(&repo.0, &wanted, "Studio · Mac · chat").unwrap();
        assert_eq!(committed.len(), 3);

        let head = head_commit(&repo.0).unwrap();
        let mut files = repo.tracked(&head);
        files.sort();
        assert_eq!(
            files,
            vec![
                "a.txt".to_string(),
                "b.txt".to_string(),
                "nuovo.txt".to_string()
            ]
        );
        // Il file sporco di prima resta fuori dal commit e sporco.
        assert!(!files.contains(&"mano.txt".to_string()));
        assert!(git(&repo.0, &["status", "--porcelain"])
            .unwrap()
            .contains("mano.txt"));
    }

    /// Il caso che ha generato R-MI-73: un file scritto a mano prima del turno
    /// e uno nuovo creato prima del turno restano fuori, anche se l'agente
    /// tocca altri file nella stessa cartella.
    #[test]
    fn lavoro_a_mano_prima_del_turno_resta_fuori() {
        let repo = TempRepo::new();
        repo.write("tracciato.txt", "tracciato");
        repo.commit_all("base");
        repo.write("tracciato.txt", "a mano");
        repo.write("nuovo-a-mano.txt", "a mano");
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("agente.txt", "agente");
        let wanted = changed_since(&baseline, &snapshot(&repo.0).unwrap());
        assert_eq!(wanted, vec!["agente.txt".to_string()]);
        commit_paths(&repo.0, &wanted, "Studio · Windows · chat").unwrap();
        let status = git(&repo.0, &["status", "--porcelain"]).unwrap();
        assert!(status.contains("tracciato.txt"));
        assert!(status.contains("nuovo-a-mano.txt"));
    }

    /// Rinomina: il percorso vecchio e quello nuovo sono lo stesso
    /// cambiamento, e il commit path-scoped deve portare entrambi.
    #[test]
    fn una_rinomina_porta_anche_il_percorso_di_origine() {
        let repo = TempRepo::new();
        repo.write("vecchio.txt", "contenuto");
        repo.commit_all("base");
        let baseline = snapshot(&repo.0).unwrap();
        std::fs::rename(repo.0.join("vecchio.txt"), repo.0.join("nuovo.txt")).unwrap();
        let now = snapshot(&repo.0).unwrap();
        let wanted = changed_since(&baseline, &now);
        assert_eq!(
            wanted,
            vec!["nuovo.txt".to_string(), "vecchio.txt".to_string()]
        );
        commit_paths(&repo.0, &wanted, "Studio · Mac · chat").unwrap();
        let head = head_commit(&repo.0).unwrap();
        let mut files = repo.tracked(&head);
        files.sort();
        assert_eq!(
            files,
            vec!["nuovo.txt".to_string(), "vecchio.txt".to_string()]
        );
        assert!(dirty_files(&repo.0).unwrap().is_empty());
    }

    /// Il lavoro dell'utente gia' in stage non entra nel commit del turno e
    /// resta in stage: `commit --only` registra i soli percorsi indicati, non
    /// l'indice intero (S11-G4, R-MI-73).
    #[test]
    fn un_file_in_stage_estraneo_resta_in_stage() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.write("b.txt", "b");
        repo.commit_all("base");
        // L'utente mette in stage una modifica prima del turno.
        repo.write("b.txt", "b, utente in stage");
        repo.run(&["add", "b.txt"]);
        let baseline = snapshot(&repo.0).unwrap();

        repo.write("a.txt", "a, agente");
        let wanted = changed_since(&baseline, &snapshot(&repo.0).unwrap());
        assert_eq!(wanted, vec!["a.txt".to_string()]);
        commit_paths(&repo.0, &wanted, "Studio · Mac · chat").unwrap();

        let head = head_commit(&repo.0).unwrap();
        assert_eq!(repo.tracked(&head), vec!["a.txt".to_string()]);
        // Lo stage dell'utente e' ancora li', non consumato ne' perso.
        assert_eq!(
            repo.run(&["diff", "--cached", "--name-only"]),
            "b.txt",
            "lo stage estraneo e' stato toccato"
        );
        assert_eq!(repo.run(&["status", "--porcelain"]), "M  b.txt");
    }

    /// La guardia del repository e' una sola anche quando arriva con una
    /// grafia diversa del percorso: due commit in parallelo sullo stesso
    /// indice non devono correre.
    #[test]
    fn la_guardia_riconosce_lo_stesso_repository() {
        let repo = TempRepo::new();
        let first = SyncGuard::acquire(&repo.0.to_string_lossy()).unwrap();
        assert!(SyncGuard::acquire(&repo.0.to_string_lossy()).is_err());
        drop(first);
        assert!(SyncGuard::acquire(&repo.0.to_string_lossy()).is_ok());
    }

    /// Un file gia' sporco e cambiato di nuovo dall'agente entra nel commit.
    #[test]
    fn un_file_gia_sporco_e_cambiato_ancora_entra() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        repo.write("a.txt", "sporco");
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "sporco, piu' il turno");
        let now = snapshot(&repo.0).unwrap();
        assert_eq!(changed_since(&baseline, &now), vec!["a.txt".to_string()]);
    }

    /// Nessun cambiamento rispetto alla baseline: niente commit.
    #[test]
    fn senza_cambiamenti_non_si_committa() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        repo.write("a.txt", "sporco");
        let baseline = snapshot(&repo.0).unwrap();
        assert!(changed_since(&baseline, &snapshot(&repo.0).unwrap()).is_empty());
    }

    /// Un'unione, un rebase o un cherry-pick in corso ferma il commit.
    #[test]
    fn un_unione_in_corso_ferma_il_commit() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        assert!(!operation_in_progress(&repo.0));
        std::fs::write(crate::github::copies::git_path(&repo.0, "MERGE_HEAD").unwrap(), "0000").unwrap();
        assert!(operation_in_progress(&repo.0));
    }

    /// Un repository nudo non e' una cartella di lavoro: `rev-parse
    /// --is-inside-work-tree` esce comunque con 0, quindi il solo codice di
    /// uscita lo farebbe passare e `git status` fallirebbe dopo, con un errore
    /// grezzo. Serve la parola `true`, non l'assenza di errore.
    #[test]
    fn un_repository_nudo_non_e_una_cartella_di_lavoro() {
        let dir =
            std::env::temp_dir().join(format!("studio-bare-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut init_cmd = crate::git_env::command(&dir);
        init_cmd.args(["init", "-q", "--bare"]);
        assert!(init_cmd.output().unwrap().status.success());
        // Il comando esce con 0 e stampa `false`: e' il caso che ingannava.
        assert!(!is_repository(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Un repository senza commit non si tocca: `git commit --only` fallirebbe
    /// con un errore grezzo (M3).
    #[test]
    fn un_repository_senza_commit_non_si_committa() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        assert!(!has_head(&repo.0));
        assert!(dirty_files(&repo.0)
            .unwrap()
            .iter()
            .any(|file| file.path == "a.txt"));
        repo.commit_all("base");
        assert!(has_head(&repo.0));
    }

    /// Un file modificato durante il turno e riportato al contenuto di HEAD
    /// resta nell'elenco dei cambiati: l'impronta e' diversa da quella di
    /// partenza. Che `git commit` non trovi nulla da registrare non e' un
    /// errore da mostrare, e' un `nothing` (e il prossimo turno riparte da
    /// un'istantanea pulita).
    #[test]
    fn un_file_riportato_al_contenuto_di_head_resta_un_cambiamento() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        repo.write("a.txt", "sporco a mano");
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "a");
        assert_eq!(
            changed_since(&baseline, &snapshot(&repo.0).unwrap()),
            vec!["a.txt".to_string()]
        );
    }

    /// Le parole con cui git dice «non c'e' niente da committare» sono le
    /// sole che il comando traduce in `nothing`: un errore vero non lo e'.
    #[test]
    fn solo_i_messaggi_di_nulla_da_committare_sono_nothing() {
        assert!(is_nothing_to_commit(
            "nothing to commit, working tree clean"
        ));
        assert!(is_nothing_to_commit("no changes added to commit"));
        assert!(is_nothing_to_commit("Nothing specified, nothing added"));
        assert!(!is_nothing_to_commit(
            "fatal: unable to create '.git/index.lock': File exists"
        ));
        assert!(!is_nothing_to_commit(
            "error: pathspec 'a.txt' did not match any file(s) known to git"
        ));
    }

    /// Working tree pulito: «Allinea tutto» non ha niente da committare e lo
    /// dice con `nothing`, invece di far fallire git su un commit vuoto.
    #[test]
    fn un_working_tree_pulito_non_ha_niente_da_committare() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let (wanted, partial) = split_pending(&dirty_files(&repo.0).unwrap());
        assert!(wanted.is_empty() && partial.is_empty());
        // Un file ignorato non e' «in sospeso»: non entra nel commit ne'
        // nell'istantanea.
        repo.write(".gitignore", "ignorato.log");
        repo.commit_all("ignora");
        repo.write("ignorato.log", "rumore");
        let (wanted, partial) = split_pending(&dirty_files(&repo.0).unwrap());
        assert!(wanted.is_empty() && partial.is_empty());
    }

    /// R-MI-74: «Allinea tutto» committa tutto cio' che e' in sospeso.
    #[test]
    fn il_commit_di_allineamento_prende_tutto_il_pendente() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        repo.write("a.txt", "cambiato");
        repo.write("nuovo.txt", "nuovo");
        let files = dirty_files(&repo.0).unwrap();
        let (wanted, partial) = split_pending(&files);
        assert_eq!(wanted, vec!["a.txt".to_string(), "nuovo.txt".to_string()]);
        assert!(partial.is_empty(), "{partial:?}");
        commit_paths(&repo.0, &wanted, "Studio · Mac · allineamento").unwrap();
        let head = head_commit(&repo.0).unwrap();
        let mut tracked = repo.tracked(&head);
        tracked.sort();
        assert_eq!(tracked, vec!["a.txt".to_string(), "nuovo.txt".to_string()]);
        assert!(dirty_files(&repo.0).unwrap().is_empty());
    }

    /// R-MI-74: lo stage parziale di `git add -p` non si appiattisce. Il
    /// percorso con parte in stage e parte fuori resta fuori dal commit (il
    /// risultato lo nomina in `partial`), il resto entra: `commit --only`
    /// prenderebbe il contenuto del working tree, portando nel commit anche la
    /// parte che l'utente non aveva messo in stage.
    #[tokio::test]
    async fn allineamento_non_appiattisce_lo_stage_parziale() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.write("parziale.txt", "uno\ndue\n");
        repo.commit_all("base");
        // `git add -p`: la prima modifica va in stage, la seconda resta fuori.
        repo.write("parziale.txt", "uno\nDUE\n");
        repo.run(&["add", "parziale.txt"]);
        repo.write("parziale.txt", "uno\nDUE\ntre\n");
        repo.write("a.txt", "a, in sospeso");

        let result = copy_commit_pending(
            repo.0.to_string_lossy().to_string(),
            "Studio · Mac · allineamento".to_string(),
        )
        .await
        .unwrap();
        assert!(result.commit.is_some(), "{result:?}");
        assert_eq!(result.skipped, None);
        assert_eq!(result.partial, vec!["parziale.txt".to_string()]);
        let head = head_commit(&repo.0).unwrap();
        assert_eq!(repo.tracked(&head), vec!["a.txt".to_string()]);
        // Lo stage dell'utente e' ancora quello che ha scelto, e il working
        // tree non e' stato toccato.
        assert_eq!(git(&repo.0, &["show", ":parziale.txt"]).unwrap(), "uno\nDUE");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("parziale.txt")).unwrap(),
            "uno\nDUE\ntre\n"
        );
        assert_eq!(repo.run(&["status", "--porcelain"]), "MM parziale.txt");
    }

    /// Con il solo stage parziale non c'e' niente da committare, ma non e'
    /// nemmeno «niente in sospeso»: la copia si nomina con `partial`, cosi'
    /// l'allineamento non la dichiara a posto.
    #[tokio::test]
    async fn allineamento_con_il_solo_stage_parziale_nomina_la_copia() {
        let repo = TempRepo::new();
        repo.write("parziale.txt", "uno\ndue\n");
        repo.commit_all("base");
        repo.write("parziale.txt", "uno\nDUE\n");
        repo.run(&["add", "parziale.txt"]);
        repo.write("parziale.txt", "uno\nDUE\ntre\n");
        let before = head_commit(&repo.0);

        let result = copy_commit_pending(
            repo.0.to_string_lossy().to_string(),
            "Studio · Mac · allineamento".to_string(),
        )
        .await
        .unwrap();
        assert!(result.commit.is_none(), "{result:?}");
        assert_eq!(result.skipped.as_deref(), Some("partial"));
        assert_eq!(result.partial, vec!["parziale.txt".to_string()]);
        assert_eq!(head_commit(&repo.0), before, "nessun commit");
        assert_eq!(repo.run(&["status", "--porcelain"]), "MM parziale.txt");
    }

    // ── RV-G2: fine riga dell'utente nei commit ───────────────────────────

    /// Repository Windows: `core.autocrlf=true`, file CRLF sul disco, HEAD in
    /// LF. Il commit dell'agente deve memorizzare LF, cioe' il diff deve
    /// toccare solo la riga cambiata.
    fn crlf_repo() -> TempRepo {
        let repo = TempRepo::new();
        repo.run(&["config", "core.autocrlf", "true"]);
        repo.write("a.txt", "uno\ndue\ntre\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "base"]);
        // Come dopo un checkout su Windows: sul disco diventano CRLF.
        std::fs::remove_file(repo.0.join("a.txt")).unwrap();
        repo.run(&["checkout", "--", "a.txt"]);
        assert!(std::fs::read(repo.0.join("a.txt")).unwrap().contains(&b'\r'));
        repo
    }

    /// Il cuore di RV-G2: il blob committato e' LF e il diff e' sulla sola
    /// riga toccata. Prima l'override `autocrlf=false` memorizzava CRLF e ogni
    /// riga sembrava cambiata.
    #[test]
    fn il_commit_di_un_file_crlf_memorizza_un_blob_lf() {
        let repo = crlf_repo();
        let baseline = snapshot(&repo.0).unwrap();
        assert!(baseline.is_empty(), "cartella CRLF pulita: niente da committare");
        // L'agente cambia la seconda riga; il file resta CRLF sul disco.
        repo.write("a.txt", "uno\r\ndue cambiato\r\ntre\r\n");
        let now = snapshot(&repo.0).unwrap();
        let wanted = changed_since(&baseline, &now);
        assert_eq!(wanted, vec!["a.txt".to_string()]);
        commit_paths(&repo.0, &wanted, "Studio · Windows · chat").unwrap();

        let head = head_commit(&repo.0).unwrap();
        let blob = repo.run(&["cat-file", "-p", &format!("{head}:a.txt")]);
        assert_eq!(blob, "uno\ndue cambiato\ntre", "blob con CRLF");
        // Un solo - e un solo +: la riga cambiata.
        let numstat = repo.run(&["diff", "--numstat", "HEAD~1", "HEAD"]);
        assert_eq!(numstat, "1\t1\ta.txt", "il diff tocca piu' righe: {numstat}");
    }

    // ── RV-G5: `git rm` e `git mv` ────────────────────────────────────────

    /// `git mv` dell'agente: il commit porta la rinomina e la cartella resta
    /// pulita. Prima il percorso di origine veniva scartato (`ls-files` non lo
    /// trova e non e' sul disco), quindi rimaneva in HEAD con la cancellazione
    /// in stage per sempre.
    #[test]
    fn una_rinomina_in_stage_entra_nel_commit() {
        let repo = TempRepo::new();
        repo.write("vecchio.txt", "contenuto");
        repo.commit_all("base");
        let baseline = snapshot(&repo.0).unwrap();
        repo.run(&["mv", "vecchio.txt", "nuovo.txt"]);
        // La rinomina e' in stage: il working tree e' pulito, il cambiamento
        // sta nell'indice.
        let now = snapshot(&repo.0).unwrap();
        let wanted = changed_since(&baseline, &now);
        assert!(wanted.contains(&"nuovo.txt".to_string()), "{wanted:?}");
        commit_paths(&repo.0, &wanted, "Studio · Mac · chat").unwrap();
        let head = head_commit(&repo.0).unwrap();
        let files = repo.run(&["ls-tree", "-r", "--name-only", &head]);
        assert!(files.contains("nuovo.txt"), "{files}");
        assert!(!files.contains("vecchio.txt"), "il vecchio percorso resta in HEAD: {files}");
        assert_eq!(repo.run(&["status", "--porcelain"]), "", "la cartella deve restare pulita");
    }

    /// `git rm` dell'agente: la cancellazione in stage entra nel commit.
    #[test]
    fn una_cancellazione_in_stage_entra_nel_commit() {
        let repo = TempRepo::new();
        repo.write("gone.txt", "x");
        repo.write("keep.txt", "k");
        repo.commit_all("base");
        let baseline = snapshot(&repo.0).unwrap();
        repo.run(&["rm", "-q", "gone.txt"]);
        let now = snapshot(&repo.0).unwrap();
        let wanted = changed_since(&baseline, &now);
        assert!(wanted.contains(&"gone.txt".to_string()), "{wanted:?}");
        commit_paths(&repo.0, &wanted, "Studio · Mac · chat").unwrap();
        let head = head_commit(&repo.0).unwrap();
        let files = repo.run(&["ls-tree", "-r", "--name-only", &head]);
        assert!(!files.contains("gone.txt"), "{files}");
        assert!(files.contains("keep.txt"));
        assert_eq!(repo.run(&["status", "--porcelain"]), "");
    }

    /// Lascia un segno in `.git` e rifiuta il commit: se gira, il test lo vede.
    const HOOK_CHE_FALLISCE: &str = "#!/bin/sh\ntouch .git/hook-ran\nexit 1\n";

    // ── RV-G6: hook e firma nei commit automatici ─────────────────────────

    /// Un `pre-commit` che fallirebbe non blocca il commit automatico:
    /// `--no-verify` lo salta. Il commit passa e la guardia torna libera.
    #[test]
    fn un_hook_pre_commit_viene_saltato() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let hook = repo.0.join(".git/hooks/pre-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, HOOK_CHE_FALLISCE).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "cambiato");
        let result = blocking_commit(&repo.0, &baseline, "Studio · Mac · chat");
        assert!(result.is_ok(), "{result:?}");
        assert!(!repo.0.join(".git/hook-ran").exists(), "l'hook e' stato eseguito");
        assert_eq!(
            repo.run(&["status", "--porcelain"]),
            "",
            "il commit doveva passare"
        );
        // La guardia e' tornata libera: nessun thread appeso a un hook.
        assert!(
            SyncGuard::try_acquire(&repo.0.to_string_lossy()).unwrap().is_some(),
            "la guardia del repository e' rimasta presa"
        );
    }

    /// `--no-verify` non salta `post-commit`: senza `core.hooksPath` vuoto
    /// l'hook partirebbe, e un commit automatico eseguirebbe codice scelto dal
    /// progetto (S11-G4). Vale per tutti gli hook, non solo per i due che
    /// `--no-verify` conosce.
    #[test]
    fn un_hook_post_commit_non_parte() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let hooks = repo.0.join(".git/hooks");
        std::fs::create_dir_all(&hooks).unwrap();
        for name in ["pre-commit", "post-commit"] {
            let hook = hooks.join(name);
            std::fs::write(&hook, HOOK_CHE_FALLISCE).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "cambiato");
        let result = blocking_commit(&repo.0, &baseline, "Studio · Mac · chat");
        assert!(result.is_ok(), "{result:?}");
        assert!(
            !repo.0.join(".git/hook-ran").exists(),
            "un hook e' stato eseguito dal commit automatico"
        );
        assert_eq!(repo.run(&["status", "--porcelain"]), "");
    }

    /// I commit espliciti dell'utente non passano da questo modulo: hook e
    /// firma restano quelli configurati (S11-G4). La prova non tocca le
    /// impostazioni git: un commit normale con lo stesso hook deve eseguirlo.
    #[test]
    fn un_commit_esplicito_esegue_ancora_gli_hook() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let hook = repo.0.join(".git/hooks/pre-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, HOOK_CHE_FALLISCE).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        repo.write("a.txt", "cambiato");
        repo.run(&["add", "a.txt"]);
        let mut cmd = Command::new("git");
        cmd.current_dir(&repo.0)
            .args(["commit", "-m", "commit dell'utente"])
            .envs(STUDIO_IDENTITY);
        crate::git_env::sanitize(&mut cmd);
        let out = cmd.output().unwrap();
        assert!(!out.status.success(), "l'hook doveva fermare il commit dell'utente");
        assert!(
            repo.0.join(".git/hook-ran").exists(),
            "l'hook dell'utente non e' stato eseguito"
        );
    }

    /// G3: `git add` del turno esegue `post-index-change`. Il processo punta
    /// `core.hooksPath` a una cartella inesistente anche per l'aggiunta, non
    /// solo per il commit, quindi l'hook non parte.
    #[test]
    fn un_hook_post_index_change_non_parte_dal_git_add_del_turno() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let hook = repo.0.join(".git/hooks/post-index-change");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, HOOK_CHE_FALLISCE).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("nuovo.txt", "nuovo");
        let result = blocking_commit(&repo.0, &baseline, "Studio · Mac · chat");
        assert!(result.is_ok(), "{result:?}");
        assert!(
            !repo.0.join(".git/hook-ran").exists(),
            "post-index-change e' stato eseguito dal git add del turno"
        );
        assert_eq!(repo.run(&["status", "--porcelain"]), "");
    }

    /// Un processo che legge stdin e poi resta fermo deve scadere anche sul
    /// ramo con stdin (S11-G4), e al ritorno non resta niente di vivo: senza
    /// questa scadenza un `add` o un `commit` appeso teneva la `SyncGuard` per
    /// sempre. Il processo e' scelto per sistema invece di usare git: qui si
    /// prova il meccanismo, non un comando git particolare.
    #[test]
    fn un_processo_bloccato_scade_anche_con_stdin() {
        let repo = TempRepo::new();
        let guard = take_guard(&repo.0).unwrap().expect("guardia libera");
        let mut cmd = if cfg!(windows) {
            let mut cmd = Command::new("cmd");
            // `more` legge stdin fino all'EOF, poi `ping` tiene vivo il figlio.
            cmd.args(["/C", "more >NUL & ping -n 60 127.0.0.1 >NUL"]);
            cmd
        } else {
            let mut cmd = Command::new("sh");
            cmd.args(["-c", "cat >/dev/null; sleep 60"]);
            cmd
        };
        let started = Instant::now();
        let result = capture_git_with_timeout(&mut cmd, Some(b"percorso.txt\n"), Duration::from_millis(500));
        let timed_out = matches!(&result, Ok(None));
        assert!(timed_out, "atteso un timeout, ottenuto {result:?}");
        assert!(
            started.elapsed() < Duration::from_secs(30),
            "la scadenza non e' scattata: {:?}",
            started.elapsed()
        );
        // Uscita del processo raccolta: la guardia e' di nuovo prendibile.
        drop(guard);
        assert!(
            SyncGuard::try_acquire(&repo.0.to_string_lossy()).unwrap().is_some(),
            "la guardia e' rimasta presa dopo la scadenza"
        );
    }

    /// La scadenza vera di un comando git (S11-G4): `core.fsmonitor` e' un
    /// hook che `git status` esegue, e qui dorme oltre la scadenza del giro.
    /// Il comando deve tornare in errore senza tenere presa la guardia, e il
    /// commit successivo deve poter passare.
    #[tokio::test]
    async fn un_git_bloccato_scade_e_la_guardia_torna_libera() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "cambiato");
        // Lo script sta in `.git`, fuori dal working tree: dentro diventerebbe
        // un file del turno, committato con `core.filemode=false` come 100644,
        // e su Unix lo `status` finale vedrebbe il bit di esecuzione cambiato.
        let monitor = repo.0.join(".git/blocca-status.sh");
        std::fs::write(&monitor, "#!/bin/sh\nsleep 45\nexit 1\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&monitor, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        // Percorso con barre in avanti: git su Windows lo esegue lo stesso, e
        // il valore di configurazione non dipende dal separatore della shell.
        let monitor_path = monitor.to_string_lossy().replace('\\', "/");
        repo.run(&["config", "core.fsmonitor", &monitor_path]);
        // Il comando canonicalizza la cartella prima di eseguire git (su
        // Windows `\\?\C:\...`): anche il percorso della scadenza va
        // canonicalizzato, altrimenti il confronto non lo riconosce.
        // Cinque secondi: i git di contorno (rev-parse, symbolic-ref) sotto
        // carico possono superare il secondo, e un falso timeout darebbe
        // `noCommit`; il solo `status` resta bloccato oltre.
        *TEST_TIMEOUT.lock().unwrap() =
            Some((canonical_or_self(&repo.0), Duration::from_secs(5)));
        let _gate = other_turn_gate().await;
        let started = Instant::now();
        let out = git_turn_commit(
            repo.0.to_string_lossy().to_string(),
            baseline.clone(),
            "Studio · Mac · chat".to_string(),
            None,
        )
        .await;
        let elapsed = started.elapsed();
        *TEST_TIMEOUT.lock().unwrap() = None;
        let error = out.expect_err("la scadenza doveva fermare git status");
        assert!(error.contains("git status"), "{error}");
        // L'abbattimento e' completo: i lettori non restano appesi al figlio
        // dell'hook (che dorme 45 s). Senza teardown il comando tornava solo
        // alla fine del sonno.
        assert!(
            elapsed < Duration::from_secs(40),
            "la scadenza non ha liberato in fretta: {elapsed:?}"
        );

        // Lo stesso comando, senza il monitor lento: la guardia non e' rimasta
        // presa dal processo abbattuto.
        repo.run(&["config", "--unset", "core.fsmonitor"]);
        let committed = git_turn_commit(
            repo.0.to_string_lossy().to_string(),
            baseline,
            "Studio · Mac · chat".to_string(),
            None,
        )
        .await
        .unwrap();
        assert!(committed.commit.is_some(), "{committed:?}");
        assert_eq!(repo.run(&["status", "--porcelain"]), "");
    }

    /// Un comando con stdin che finisce subito non deve perdere il suo input:
    /// la variante con scadenza legge i percorsi come prima.
    #[test]
    fn la_scadenza_con_stdin_non_taglia_un_comando_veloce() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let mut cmd = Command::new("git");
        cmd.current_dir(&repo.0).args(["hash-object", "--stdin-paths"]);
        crate::git_env::sanitize(&mut cmd);
        let out = capture_git_with_timeout(&mut cmd, Some(b"a.txt\n"), Duration::from_secs(30))
            .unwrap()
            .expect("nessun timeout");
        assert!(out.status.success());
        assert!(!out.stdout.is_empty());
    }

    /// Lo stesso con il comando vero: il turno finisce, l'esito e' visibile e
    /// la guardia e' libera subito.
    #[tokio::test]
    async fn un_commit_automatico_lascia_la_guardia_libera() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let hook = repo.0.join(".git/hooks/pre-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, HOOK_CHE_FALLISCE).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "cambiato");
        // Il turno finto di un altro test non deve arrivare qui.
        let _gate = other_turn_gate().await;
        let result = git_turn_commit(
            repo.0.to_string_lossy().to_string(),
            baseline,
            "Studio · Mac · chat".to_string(),
            None,
        )
        .await
        .unwrap();
        // L'hook fallisce sempre e lascia un segno: commit fatto e nessun
        // segno vogliono dire «saltato», senza cronometri che sotto il carico
        // della suite su Windows superavano i 20 s.
        assert!(result.commit.is_some(), "{result:?}");
        assert!(!repo.0.join(".git/hook-ran").exists(), "l'hook e' stato eseguito");
        assert!(
            SyncGuard::try_acquire(&repo.0.to_string_lossy()).unwrap().is_some(),
            "la guardia e' rimasta presa dopo il comando"
        );
    }

    /// Un `commit.gpgsign=true` senza chiave farebbe fallire o chiedere una
    /// passphrase: nei commit automatici la firma si spegne.
    #[test]
    fn la_firma_non_viene_chiesta() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        repo.run(&["config", "commit.gpgsign", "true"]);
        // Una chiave inesistente: senza `commit.gpgsign=false` git fallirebbe
        // (o aprirebbe una finestra di sistema) invece di committare.
        repo.run(&["config", "user.signingkey", "0000000000000000"]);
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "cambiato");
        let result = blocking_commit(&repo.0, &baseline, "Studio · Mac · chat");
        assert!(result.is_ok(), "{result:?}");
        let head = head_commit(&repo.0).unwrap();
        // Senza firma: il comando `cat-file commit` non deve avere un blocco
        // `gpgsig`.
        let raw = repo.run(&["cat-file", "commit", &head]);
        assert!(!raw.contains("gpgsig"), "il commit e' firmato: {raw}");
    }

    /// Il piccolo aiuto: prende l'istantanea e committa i cambiamenti come fa
    /// `git_turn_commit`, senza passare da Tauri.
    fn blocking_commit(dir: &Path, baseline: &[SnapshotEntry], message: &str) -> Result<usize, String> {
        let Some(_guard) = take_guard(dir)? else { return Err("busy".into()) };
        let now = snapshot(dir)?;
        let wanted = turn_paths(baseline, None, &now);
        if wanted.is_empty() { return Ok(0); }
        commit_paths(dir, &wanted, message).map(|committed| committed.len())
    }

    // ── RV-G12: percorsi letterali ────────────────────────────────────────

    /// Un percorso con parentesi quadre e' un glob per git. Con
    /// `GIT_LITERAL_PATHSPECS=1` il commit prende il solo file dell'agente e
    /// non anche quello dell'utente che il modello catturerebbe.
    #[test]
    fn un_percorso_con_parentesi_quadre_e_letterale() {
        let repo = TempRepo::new();
        repo.write("src/routes/[slug]/+page.svelte", "a");
        repo.write("src/routes/s/+page.svelte", "b");
        repo.commit_all("base");
        // L'utente ha gia' sporco il file omonimo PRIMA del turno: la baseline
        // lo contiene, quindi non entra in `wanted`. L'agente tocca quello con
        // le parentesi.
        repo.write("src/routes/s/+page.svelte", "b, utente");
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("src/routes/[slug]/+page.svelte", "a, agente");
        let wanted = changed_since(&baseline, &snapshot(&repo.0).unwrap());
        assert_eq!(wanted, vec!["src/routes/[slug]/+page.svelte".to_string()]);

        commit_paths(&repo.0, &wanted, "Studio · Mac · chat").unwrap();
        let head = head_commit(&repo.0).unwrap();
        let files = repo.tracked(&head);
        assert_eq!(
            files,
            vec!["src/routes/[slug]/+page.svelte".to_string()],
            "il modello ha preso anche il file dell'utente"
        );
        // Il file dell'utente resta sporco, com'era.
        assert_eq!(
            repo.run(&["status", "--porcelain"]),
            "M src/routes/s/+page.svelte"
        );
    }

    // ── RV-G7: un'altra chat al lavoro ────────────────────────────────────

    /// Un'altra sessione sta lavorando nella stessa cartella: il commit si
    /// salta, perche' prenderebbe anche il suo lavoro a meta'. Il lavoro resta
    /// nel working tree e lo committa la sua fine turno.
    #[tokio::test]
    async fn un_turno_altrui_in_corso_ferma_il_commit() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        repo.write("a.txt", "lavoro dell'altra chat");
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "lavoro dell'altra chat, ancora in corso");
        let before = head_commit(&repo.0);
        // D-F2: `busy` non consuma niente, indice compreso.
        let index_before = repo.run(&["ls-files", "-s"]);

        let _gate = other_turn_gate().await;
        OTHER_TURN_RUNNING.store(true, std::sync::atomic::Ordering::Relaxed);
        let result = git_turn_commit(
            repo.0.to_string_lossy().to_string(),
            baseline.clone(),
            "Studio · Mac · chat".to_string(),
            None,
        )
        .await
        .unwrap();
        OTHER_TURN_RUNNING.store(false, std::sync::atomic::Ordering::Relaxed);

        assert_eq!(result.skipped.as_deref(), Some("busy"));
        assert!(result.commit.is_none());
        assert_eq!(head_commit(&repo.0), before, "nessun commit mentre l'altra chat scrive");
        assert_eq!(
            repo.run(&["ls-files", "-s"]),
            index_before,
            "l'indice resta quello di prima: busy non consuma niente"
        );
        assert_eq!(
            repo.run(&["status", "--porcelain"]),
            "M a.txt",
            "il lavoro dell'altra chat resta nel working tree"
        );
    }

    /// Fine dell'ultimo turno: il lavoro rimasto viene committato li'.
    #[test]
    fn all_ultimo_turno_il_lavoro_rimasto_entra_nel_commit() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.commit_all("base");
        let baseline = snapshot(&repo.0).unwrap();
        repo.write("a.txt", "lavoro rimasto");
        assert!(blocking_commit(&repo.0, &baseline, "Studio · Mac · chat").unwrap() > 0);
        assert_eq!(repo.run(&["status", "--porcelain"]), "");
    }

    /// D-F2 + R-MI-73: il tentativo rimandato dopo un `busy` non deve
    /// committare cio' che l'utente salva dopo la fine del turno. La
    /// fotografia di fine turno (`end`) e' presa dalla finestra quando il
    /// primo tentativo risponde `busy`; qui arriva al comando come nei
    /// tentativi successivi. `b.txt` (toccato dopo) e `nuovo.txt` (creato
    /// dall'agente e poi ritoccato dall'utente) restano nel working tree.
    #[tokio::test]
    async fn il_tentativo_rimandato_non_committa_i_file_toccati_dopo_il_turno() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a");
        repo.write("b.txt", "b");
        repo.commit_all("base");
        let baseline = snapshot(&repo.0).unwrap();
        // Il turno dell'agente: modifica `a.txt` e crea `nuovo.txt`.
        repo.write("a.txt", "a, agente");
        repo.write("nuovo.txt", "nuovo");
        let end = snapshot(&repo.0).unwrap();
        // A turno finito l'utente salva a mano.
        repo.write("b.txt", "b, utente dopo il turno");
        repo.write("nuovo.txt", "nuovo, utente dopo il turno");

        let _gate = other_turn_gate().await;
        let result = git_turn_commit(
            repo.0.to_string_lossy().to_string(),
            baseline,
            "Studio · Mac · chat".to_string(),
            Some(end),
        )
        .await
        .unwrap();
        assert!(result.commit.is_some(), "{result:?}");
        assert_eq!(result.committed, vec!["a.txt".to_string()]);
        let head = head_commit(&repo.0).unwrap();
        assert_eq!(repo.tracked(&head), vec!["a.txt".to_string()]);
        let status = repo.run(&["status", "--porcelain"]);
        assert!(status.contains("b.txt"), "{status}");
        assert!(status.contains("nuovo.txt"), "{status}");
    }

    /// La regola del tentativo rimandato senza passare da git: resta solo cio'
    /// che alla fine del turno aveva lo stesso contenuto. Una cancellazione
    /// (`hash` vuoto) resta una cancellazione; un file creato o modificato
    /// dopo la fine del turno esce, anche se la baseline non lo conosceva.
    #[test]
    fn il_confronto_con_la_fine_del_turno_lascia_fuori_chi_e_cambiato_dopo() {
        let baseline = vec![SnapshotEntry {
            path: "sporco.txt".to_string(),
            hash: "h0".to_string(),
        }];
        let end = vec![
            SnapshotEntry {
                path: "a.txt".to_string(),
                hash: "h1".to_string(),
            },
            SnapshotEntry {
                path: "cancellato.txt".to_string(),
                hash: String::new(),
            },
        ];
        let now = vec![
            SnapshotEntry {
                path: "a.txt".to_string(),
                hash: "h1".to_string(),
            },
            SnapshotEntry {
                path: "cancellato.txt".to_string(),
                hash: String::new(),
            },
            // Creato dopo la fine del turno: non c'era in `end`.
            SnapshotEntry {
                path: "dopo.txt".to_string(),
                hash: "h9".to_string(),
            },
            // Sporco prima ed estraneo al turno: non e' nemmeno un candidato.
            SnapshotEntry {
                path: "sporco.txt".to_string(),
                hash: "h0".to_string(),
            },
        ];
        assert_eq!(
            turn_paths(&baseline, Some(&end), &now),
            vec!["a.txt".to_string(), "cancellato.txt".to_string()]
        );
        // Senza `end` la regola resta quella di prima (prima prova del turno).
        assert_eq!(
            turn_paths(&baseline, None, &now),
            vec![
                "a.txt".to_string(),
                "cancellato.txt".to_string(),
                "dopo.txt".to_string()
            ]
        );
    }

    // ── RV-G1: l'istantanea non dipende dal fine riga ─────────────────────

    /// Cartella Windows pulita (CRLF sul disco, LF in HEAD): nessuna modifica.
    #[test]
    fn una_cartella_crlf_pulita_non_ha_cambiamenti() {
        let repo = crlf_repo();
        assert_eq!(repo.run(&["status", "--porcelain"]), "");
        assert!(snapshot(&repo.0).unwrap().is_empty());
    }
}

#[cfg(test)]
mod debug_probe {
    use super::*;
    #[test]
    fn probe() {
        let dir = std::env::temp_dir().join(format!("studio-probe-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let g = |args: &[&str]| { let mut c = Command::new("git"); c.current_dir(&dir).args(args).envs(STUDIO_IDENTITY); crate::git_env::sanitize(&mut c); let o = c.output().unwrap(); String::from_utf8_lossy(&o.stdout).trim().to_string() };
        g(&["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("vecchio.txt"), "contenuto").unwrap();
        g(&["add", "-A"]); g(&["commit", "-q", "-m", "base"]);
        std::fs::rename(dir.join("vecchio.txt"), dir.join("nuovo.txt")).unwrap();
        let raw = run_git(&dir, &["status", "--porcelain=v2", "-z", "--untracked-files=all"], &[], true, None).unwrap();
        eprintln!("RAW={:?}", String::from_utf8_lossy(&raw));
        eprintln!("FILES={:?}", dirty_files(&dir).unwrap().iter().map(|f| format!("{}{}", f.path, if f.deleted {" (del)"} else {""})).collect::<Vec<_>>());
        eprintln!("SNAP={:?}", snapshot(&dir).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
