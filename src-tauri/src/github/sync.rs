use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;
use std::process::Command;
use std::sync::mpsc;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitSummary {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub author: String,
    pub date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitUpstreamStatus {
    pub is_git: bool,
    pub branch: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub incoming_commits: Vec<CommitSummary>,
    pub outgoing_commits: Vec<CommitSummary>,
    pub has_uncommitted: bool,
    /// Identità del repository condivisa fra le macchine (R-MI-12): `owner/repo`
    /// in minuscolo quando l'origin è GitHub, altrimenti `None`. Due copie con
    /// la stessa identità sono lo stesso progetto, anche su sistemi diversi.
    /// Viaggia con questo comando perché è già instradato e in cache per
    /// progetto: una seconda chiamata git per ogni tessera sarebbe sprecata.
    pub repo_slug: Option<String>,
    /// Primo commit del repository: identifica le copie senza origin condiviso.
    pub root_commit: Option<String>,
    /// Commit corrente della copia: due copie sullo stesso branch con HEAD
    /// diversi divergono (R-MI-22). Gratis da `branch.oid`, nessun git in più.
    #[serde(default)]
    pub head_commit: Option<String>,
    /// File con modifiche non committate, per il riassunto della divergenza.
    #[serde(default)]
    pub changed_files: u32,
    /// L'upstream e' configurato ma il suo rif non esiste piu' (branch
    /// cancellato sul remoto). Porcelain v2 omette `branch.ab`: senza il
    /// campo la barra mostrava «Aggiornato» (P1-2).
    #[serde(default)]
    pub upstream_gone: bool,
}

pub(crate) fn run_git_in(dir: &Path, args: &[&str]) -> Result<String, String> {
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut cmd = Command::new("git");
    cmd.current_dir(dir);
    cmd.args(args);
    // Le letture in polling (status, rev-list, for-each-ref) non devono
    // contendere `index.lock` con gli agenti che committano nello stesso
    // repository (S8-08); fetch, push e pull lo lasciano.
    if read_only(args) {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }
    crate::git_env::sanitize(&mut cmd);

    let out = cmd
        .output()
        .map_err(|e| {
            crate::tr!(
                format!("Esecuzione git {:?} fallita: {e}", args),
                format!("Running git {:?} failed: {e}", args)
            )
        })?;
    if !read_only(args) {
        crate::git_state::invalidate(dir);
    }
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).to_string();
        return Err(if !err.is_empty() { err } else { stdout });
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Comandi git che leggono soltanto. `GIT_OPTIONAL_LOCKS=0` vale per loro: le
/// letture non hanno nulla da aggiornare e non devono prendere l'indice.
fn read_only(args: &[&str]) -> bool {
    match args.first().copied() {
        Some("cat-file" | "diff" | "for-each-ref" | "log" | "ls-files" | "merge-base" | "rev-list"
            | "rev-parse" | "show" | "status" | "symbolic-ref") => true,
        // `remote get-url` legge, `remote add`/`remote remove` scrivono.
        Some("remote") => matches!(args.get(1).copied(), Some("get-url")),
        _ => false,
    }
}

/// Esito grezzo di un comando git: serve quando anche un exit 0 va interpretato
/// (un pull che lascia un rebase a meta' non cambia il codice di uscita).
struct GitRawOutput {
    success: bool,
    stdout: String,
    stderr: String,
}

impl GitRawOutput {
    fn combined(&self) -> String {
        let mut text = self.stdout.trim().to_string();
        let err = self.stderr.trim();
        if !err.is_empty() {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(err);
        }
        text
    }
}

/// Esegue git con messaggi in inglese (LC_ALL/LANGUAGE=C), cosi' un errore
/// riportato all'utente non cambia lingua a meta' frase con le impostazioni
/// di sistema.
fn run_git_raw(dir: &Path, args: &[&str]) -> Result<GitRawOutput, String> {
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));
    let mut cmd = Command::new("git");
    crate::git_env::sanitize(&mut cmd);
    cmd.current_dir(dir);
    cmd.args(args);
    crate::git_env::english(&mut cmd);
    crate::git_env::no_terminal_prompt(&mut cmd);
    if read_only(args) {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }
    let out = cmd
        .output()
        .map_err(|e| {
            crate::tr!(
                format!("Esecuzione git {:?} fallita: {e}", args),
                format!("Running git {:?} failed: {e}", args)
            )
        })?;
    Ok(GitRawOutput {
        success: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).to_string(),
    })
}

/// Vero se nella gitdir del worktree e' rimasto un rebase interrotto.
/// `--git-path` risolve la gitdir giusta anche per i worktree collegati.
fn rebase_in_progress(dir: &Path) -> bool {
    ["rebase-merge", "rebase-apply"].iter().any(|name| {
        run_git_in(dir, &["rev-parse", "--git-path", name])
            .map(|raw| {
                let candidate = Path::new(raw.trim());
                let full = if candidate.is_absolute() {
                    candidate.to_path_buf()
                } else {
                    dir.join(candidate)
                };
                full.exists()
            })
            .unwrap_or(false)
    })
}

/// File che bloccano un pull fallito. Con un'unione ferma li da' l'indice
/// (`--diff-filter=U`); con un rebase fermo git li nomina in una riga
/// `CONFLICT (content): Merge conflict in <file>`, perche' in quel momento
/// nell'indice non ci sono ancora. Si legge prima di annullare: dopo
/// `merge --abort` / `rebase --abort` non c'e' piu' niente da leggere.
fn unmerged_files(dir: &Path, output: &str) -> Vec<String> {
    let mut files: Vec<String> = run_git_in(dir, &["diff", "--name-only", "--diff-filter=U", "-z"])
        .map(|raw| raw.split('\0').filter(|name| !name.is_empty()).map(str::to_owned).collect())
        .unwrap_or_default();
    for line in output.lines() {
        let Some((_, rest)) = line.split_once("Merge conflict in ") else { continue };
        let name = rest.trim().trim_end_matches(['.', '\'']);
        if !name.is_empty() { files.push(name.to_owned()); }
    }
    files.sort_unstable();
    files.dedup();
    files
}

/// Quanto si concede a un pull o a un fetch di rete (RV-G4). Senza limite un
/// ssh che chiede la passphrase o una rete morta tenevano il thread e il
/// `SyncGuard` per sempre, e i giri delle copie rispondevano `busy` a vuoto.
/// Dieci minuti: oltre, un repository cosi' grande o una linea cosi' lenta non
/// stanno comunque finendo da soli.
///

// Solo per i test: la scadenza di rete si prova davvero, ma con una durata
// breve. E' `thread_local` perche' i test girano in parallelo e un valore
// globale li renderebbe intermittenti.
#[cfg(test)]
thread_local! {
    static NETWORK_TIMEOUT_OVERRIDE: std::cell::Cell<Option<Duration>> = const { std::cell::Cell::new(None) };
}

fn network_timeout() -> Duration {
    #[cfg(test)]
    if let Some(override_value) = NETWORK_TIMEOUT_OVERRIDE.with(|value| value.get()) {
        return override_value;
    }
    // Unica scadenza di rete dell'app: quella di `git_env` (P1-13).
    crate::git_env::NETWORK_TIMEOUT
}

/// Durata in forma breve per i messaggi: «45 secondi», «10 minuti».
fn human_duration(timeout: Duration) -> String {
    let secs = timeout.as_secs();
    if secs >= 60 {
        crate::tr!(
            format!("{} minuti", secs / 60),
            format!("{} minutes", secs / 60)
        )
    } else {
        crate::tr!(
            format!("{secs} secondi"),
            format!("{secs} seconds")
        )
    }
}

/// Esegue un git di rete con la scadenza di `network_timeout()`. `Ok(None)`
/// vuol dire «terminato allo scadere»: il processo e' gia' raccolto.
fn run_git_network(dir: &Path, args: &[&str]) -> Result<Option<GitRawOutput>, String> {
    // La rete puo' cambiare i rif (fetch) o il remoto (push): la cache dello
    // stato non deve sopravvivere, esito compreso (P0-3).
    let outcome = run_git_network_inner(dir, args);
    crate::git_state::invalidate(dir);
    outcome
}

fn run_git_network_inner(dir: &Path, args: &[&str]) -> Result<Option<GitRawOutput>, String> {
    // Rete avviata dall'utente: nessun prompt su terminale (senza TTY git
    // aspetterebbe per sempre), messaggi in inglese e una scadenza esplicita.
    // La finestra grafica dei credential helper resta ammessa: l'utente e'
    // presente e puo' rispondere (P1-13).
    let mut cmd = crate::git_env::command(dir);
    cmd.args(args);
    crate::git_env::english(&mut cmd);
    crate::git_env::no_terminal_prompt(&mut cmd);
    let out = crate::github::auth::capture_with_timeout(&mut cmd, network_timeout())
        .map_err(|e| format!("git {}: {e}", args.join(" ")))?;
    Ok(out.map(|out| GitRawOutput {
        success: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).to_string(),
    }))
}

/// Fetch dal remoto con la scadenza di rete e senza prompt: per i flussi che
/// devono procurarsi un commit prima di usarlo (link remoto).
pub(crate) fn fetch_remote_with_timeout(dir: &Path, args: &[&str]) -> Result<(), String> {
    match run_git_network(dir, args) {
        Ok(Some(out)) if out.success => Ok(()),
        Ok(Some(out)) => {
            let text = out.combined();
            Err(if text.trim().is_empty() {
                format!("git {} failed", args.join(" "))
            } else {
                text
            })
        }
        Ok(None) => Err(crate::tr!(
            format!(
                "git {} non ha risposto entro {} secondi",
                args.join(" "),
                human_duration(network_timeout())
            ),
            format!(
                "git {} did not answer within {} seconds",
                args.join(" "),
                human_duration(network_timeout())
            )
        )
        .to_string()),
        Err(error) => Err(error),
    }
}

/// Messaggio per un'operazione dell'utente in corso (RV-G3).
///
/// S11-G3: la precondizione e' una sola per pull, avanzamenti, unioni
/// automatiche e recupero — `copies::mutation_refusal` legge gli stessi
/// marcatori (`MERGE_HEAD`, `rebase-*`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`)
/// tramite `copies::operation_name`, e nessuno annulla l'operazione. Qui il
/// testo dice che a fermarsi e' la pull, perche' e' quello che l'utente ha
/// chiesto.
fn operation_refusal(dir: &Path) -> Option<String> {
    let name = crate::github::copies::operation_name(dir)?;
    let what = match name {
        "merge" => crate::tr!("un merge", "a merge"),
        "rebase" => crate::tr!("un rebase", "a rebase"),
        "cherry-pick" => crate::tr!("un cherry-pick", "a cherry-pick"),
        _ => crate::tr!("un revert", "a revert"),
    };
    Some(
        crate::tr!(
            format!(
                "Pull non eseguito: nel repository c'è già {what} in corso. Completalo o annullalo prima di sincronizzare."
            ),
            format!(
                "Pull not run: {what} is already in progress in the repository. Complete or abort it before syncing."
            )
        )
        .to_string(),
    )
}

/// Pull che non lascia mai il repository a meta' (R-MI-71).
///
/// La versione precedente usava `git pull --rebase --autostash`: con un
/// conflitto lasciava i marcatori nei file e le modifiche locali nello stash
/// (caso del 28/11: `CHANGELOG.md` in conflitto). Qui le modifiche non
/// committate si mettono da parte con lo stesso meccanismo a istantanea di
/// R-MI-47 (indice temporaneo, commit temporaneo, nessuno stash), la cartella
/// resta pulita per il rebase, e alla fine l'istantanea si riapplica a tre vie.
/// Se la riapplicazione confligge si torna esattamente allo stato iniziale —
/// ramo compreso — e l'errore nomina i file che bloccano.
///
/// `ff_only` e' l'azione «Aggiorna» delle copie indietro (R-MI-58): si accetta
/// solo il fast-forward, mai un rebase; le modifiche non committate che i
/// commit in arrivo non toccano restano comunque dove sono.
///
/// G1: la rete si fa *prima* di toccare la cartella. Prima la pull univa e
/// scaricava con la cartella gia' svuotata; un agente che scriveva durante il
/// fetch perdeva la scrittura. Ora si rifiuta se l'agente o un'automazione
/// sono al lavoro, si fa il fetch dell'upstream con `run_git_network`, e solo
/// dopo si prende l'istantanea, si svuota e si fa il merge/rebase *locale*
/// verso `@{u}`. Il rollback e il riferimento `pending-restore` restano quelli
/// di S11-G1/RV-G4.
fn pull_with_snapshot(dir: &Path, ff_only: bool) -> Result<String, String> {
    // RV-G3: qualunque operazione dell'utente in corso ferma la pull subito,
    // prima di toccare la cartella. Prima si controllava solo il rebase, poi
    // `clear_worktree` buttava via gli stadi di conflitto e il ramo di errore
    // eseguiva `merge --abort`: il merge in corso dell'utente spariva, e un
    // commit successivo perdeva il secondo genitore (R-MI-71).
    if let Some(refusal) = operation_refusal(dir) {
        return Err(refusal);
    }
    if run_git_in(dir, &["symbolic-ref", "--short", "-q", "HEAD"]).is_err() {
        return Err(crate::tr!(
            "Pull non eseguito: la copia non è su una branch.",
            "Pull not run: the copy is not on a branch."
        )
        .to_string());
    }
    pull_with_snapshot_for_turn(dir, ff_only, crate::github::copies::is_busy_in_backend(dir))
}

/// Il corpo di `pull_with_snapshot` con l'occupazione gia' letta: cosi' il
/// rifiuto per un agente o un'automazione al lavoro (G1) si prova senza
/// accendere una sessione vera.
fn pull_with_snapshot_for_turn(dir: &Path, ff_only: bool, busy: bool) -> Result<String, String> {
    if busy {
        return Err(crate::tr!(
            "Pull non eseguito: la copia è occupata da un agente o un'automazione. Riprova a turno finito.",
            "Pull not run: the copy is busy with an agent or an automation. Retry when it finishes."
        )
        .to_string());
    }
    // RV-G4/D3: un'istantanea rimasta da una pull interrotta si riapplica prima
    // di tutto, se la cartella e' pulita. Se non lo e', il lavoro resta al suo
    // posto e il riferimento pure: la pull non parte sopra due lavori.
    let leftover = crate::github::restore::recover(dir)?;
    if !leftover.kept.is_empty() {
        return Err(crate::tr!(
            "Pull non eseguito: c'è un'istantanea di modifiche locali da recuperare. Il repository non è stato toccato.",
            "Pull not run: a snapshot of local changes is still pending recovery. The repository was left untouched."
        )
        .to_string());
    }
    // G1: l'upstream si risolve e si scarica adesso. Nessuna scrittura sulla
    // cartella: se la rete non risponde il repository e' ancora com'era, e
    // l'istantanea non serve. Un ramo senza upstream si ferma qui, come prima
    // faceva `git pull` (che pero' arrivava dopo lo svuotamento).
    let upstream = match run_git_in(dir, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]) {
        Ok(value) if !value.trim().is_empty() => value.trim().to_string(),
        _ => return Err(crate::tr!(
            "Pull non eseguito: la copia non ha un upstream configurato. Il repository non è stato toccato.",
            "Pull not run: the copy has no upstream configured. The repository was left untouched."
        )
        .to_string()),
    };
    match run_git_network(dir, &["-c", "gc.auto=0", "fetch", "--prune", "--no-auto-gc"]) {
        Ok(Some(out)) if out.success => {}
        Ok(Some(out)) => {
            let text = out.combined();
            let base = crate::tr!(
                "Pull non eseguito: il fetch dell'upstream è fallito. Il repository non è stato toccato.",
                "Pull not run: fetching the upstream failed. The repository was left untouched."
            );
            return Err(if text.trim().is_empty() { base.to_string() } else { format!("{base}\n{text}") });
        }
        // Stessa scadenza di rete di RV-G4, stessa frase: il processo e' gia'
        // terminato e qui non c'e' ancora niente da ripristinare.
        Ok(None) => return Err(crate::tr!(
            format!("Pull interrotto dopo {}: la rete o le credenziali non hanno risposto. Il repository è com'era.", human_duration(network_timeout())),
            format!("Pull stopped after {}: the network or the credentials did not answer. The repository is as it was.", human_duration(network_timeout()))
        ).to_string()),
        Err(error) => return Err(error),
    }
    let snapshot = crate::github::copies::local_snapshot_for(dir, "pull")?;
    // Le modifiche locali non viaggiano nello stash: sono gia' nel commit
    // temporaneo, quindi la cartella resta pulita per il rebase. Se lo
    // svuotamento si ferma a meta' il repository torna com'era: da qui in poi
    // ogni uscita passa da `restore_local_snapshot` (R-MI-71).
    //
    // Il riferimento `refs/studio/pending-restore/<id>` tiene vivo il commit
    // mentre la cartella e' vuota (RV-G4, S11-G2): senza, un crash o uno
    // spegnimento durante la pull lasciavano il lavoro raggiungibile solo da
    // `git fsck`. Il suo commit dichiara base, indice, working tree e worktree.
    let pending = match &snapshot {
        // Il riferimento si scrive prima dello svuotamento: se cade in mezzo,
        // all'avvio si trova qualcosa da recuperare.
        Some(snapshot) => Some(crate::github::restore::begin(dir, snapshot)?),
        None => None,
    };
    if let Some(snapshot) = &snapshot {
        if let Err(error) = crate::github::copies::clear_worktree(dir, snapshot) {
            // Lo svuotamento si e' fermato a meta': si riporta il repository
            // com'era e si consuma il riferimento solo se la verifica riesce.
            // Un rifiuto esplicito (D-F4) non scrive nulla: lo stato e' ancora
            // quello dell'istantanea e il backup si puo' consumare.
            let verified = crate::github::copies::state_matches(dir, &snapshot.index_tree, &snapshot.worktree_tree)
                || crate::github::copies::restore_local_snapshot(dir, snapshot).is_ok();
            let hint = pending
                .as_ref()
                .and_then(|marker| crate::github::restore::settle(dir, marker, verified));
            return Err(match hint { Some(hint) => format!("{error}\n{hint}"), None => error });
        }
    }
    // La scelta e' esplicita e locale (G1): l'upstream e' gia' scaricato, qui
    // si sposta solo HEAD. `autoStash=false` impedisce a git di rimettere
    // qualcosa nello stash (il caso del 28/11): la cartella e' gia' pulita,
    // quindi non c'e' niente da mettere da parte.
    let had_merge = crate::github::copies::git_path(dir, "MERGE_HEAD").is_some_and(|path| path.exists());
    let had_rebase = rebase_in_progress(dir);
    let mut args: Vec<&str> = vec!["-c", "rebase.autoStash=false", "-c", "merge.autoStash=false"];
    if ff_only {
        args.extend(["merge", "--ff-only", "--quiet", &upstream]);
    } else {
        // `--fork-point` esplicito (G1): e' il comportamento di
        // `git pull --rebase` dopo un force-push dell'upstream. Senza, un
        // `rebase.forkPoint=false` nelle impostazioni rigiocherebbe i commit
        // remoti riscritti e la pull confliggerebbe su file che l'utente non
        // ha toccato.
        args.extend(["rebase", "--fork-point", "--quiet", &upstream]);
    }
    let outcome = run_git_raw(dir, &args);
    // Unione con conflitti: si annulla prima di riportare la cartella com'era,
    // cosi' non restano ne' marcatori ne' `MERGE_HEAD`. I file in conflitto si
    // leggono prima: dopo `merge --abort` / `rebase --abort` l'informazione
    // non c'e' piu' (R-MI-71).
    //
    // RV-G3: si annulla solo quello che ha creato la nostra pull. Uno stato
    // che c'era gia' prima (ripulito dal controllo in testa) non si tocca; il
    // confronto e' comunque una cintura in piu' contro una pull concorrente
    // sfuggita al controllo.
    let failed = match &outcome {
        Ok(out) if out.success => None,
        Ok(out) => {
            let combined = out.combined();
            let conflicts = unmerged_files(dir, &combined);
            let merge_created = !had_merge
                && crate::github::copies::git_path(dir, "MERGE_HEAD").is_some_and(|path| path.exists());
            let rebase_created = !had_rebase && rebase_in_progress(dir);
            if merge_created {
                let _ = run_git_raw(dir, &["merge", "--abort"]);
            }
            if rebase_created {
                let _ = run_git_raw(dir, &["rebase", "--abort"]);
            }
            Some((combined, conflicts))
        }
        Err(error) => Some((error.clone(), Vec::new())),
    };
    // Sul pull riuscito si riapplicano entrambe le versioni (indice e disco)
    // sul nuovo HEAD (S11-G1); se una delle due confligge il repository torna
    // com'era.
    let blocking = match (&failed, &snapshot) {
        (None, Some(snapshot)) => crate::github::copies::reapply_local_snapshot(dir, snapshot).err(),
        _ => None,
    };
    let work_back = failed.is_none() && blocking.is_none();
    // `restore_local_snapshot` verifica indice, working tree e HEAD: torna Ok
    // solo se lo stato e' esattamente quello di prima (S11-G2).
    let rolled_back = if work_back {
        true
    } else {
        match &snapshot {
            Some(snapshot) => crate::github::copies::restore_local_snapshot(dir, snapshot).is_ok(),
            None => true,
        }
    };
    // Il lavoro e' tornato al suo posto (o non era mai stato messo da parte):
    // il riferimento si consuma solo a stato verificato. Se il ripristino o la
    // verifica falliscono resta li', e l'errore dice dove si trova il lavoro.
    let hint = pending
        .as_ref()
        .and_then(|marker| crate::github::restore::settle(dir, marker, work_back || rolled_back));
    let with_hint = |error: String| match &hint {
        Some(hint) => format!("{error}\n{hint}"),
        None => error,
    };
    if let Some(files) = blocking {
        if files.is_empty() {
            return Err(with_hint(crate::tr!(
                "Pull annullato: le modifiche locali non si riapplicano. Il repository è com'era.",
                "Pull cancelled: the local changes could not be reapplied. The repository is as it was."
            ).to_string()));
        }
        // RV-G11: messaggio localizzato. Prima qui usciva il token
        // `blocked_by_local_changes:` che nessuno nel frontend sapeva leggere:
        // l'utente vedeva una stringa inglese non tradotta, senza sapere cosa
        // fare. Il ramo dei conflitti qui sotto faceva gia' cosi'.
        let list = files.join(", ");
        let tail = failed.as_ref().map(|(text, _)| text.as_str()).unwrap_or_default();
        return Err(with_hint(crate::tr!(
            format!("Pull annullato: le modifiche locali a {list} non si riapplicano. Il repository è com'era.\n{tail}"),
            format!("Pull cancelled: the local changes to {list} could not be reapplied. The repository is as it was.\n{tail}")
        ).to_string()));
    }
    if let Some((text, conflicts)) = failed {
        // Un conflitto vero fra i due lati non e' «modifiche locali»: il
        // messaggio di git pero' e' lungo e in inglese, quindi si antepone
        // l'elenco dei file che bloccano in una riga sola.
        if !conflicts.is_empty() {
            let files = conflicts.join(", ");
            return Err(with_hint(crate::tr!(
                format!("Pull annullato: conflitto su {files}. Il repository è com'era.\n{text}"),
                format!("Pull cancelled: conflict on {files}. The repository is as it was.\n{text}")
            ).to_string()));
        }
        return Err(with_hint(if text.trim().is_empty() { crate::tr!("Pull non riuscito", "Pull failed").to_string() } else { text }));
    }
    let out = outcome.expect("esito del pull");
    let stdout = out.stdout.trim();
    Ok(if stdout.is_empty() {
        crate::tr!("Pull completato", "Pull completed").to_string()
    } else {
        stdout.to_string()
    })
}

fn append_batch_mode_flag(cmd: &str) -> String {
    let lower = cmd.to_lowercase();
    // Se ha già BatchMode=yes o -batch (plink/tortoise), non duplicare
    if lower.contains("batchmode=yes") || lower.contains("-batch") {
        return cmd.to_string();
    }

    if lower.contains("plink") {
        format!("{cmd} -batch")
    } else {
        format!("{cmd} -o BatchMode=yes")
    }
}

fn resolve_ssh_batch_command(dir: &Path) -> String {
    // 1. Controlla la variabile d'ambiente GIT_SSH_COMMAND
    let env_ssh_cmd = std::env::var("GIT_SSH_COMMAND").ok().and_then(|val| {
        let trimmed = val.trim().to_string();
        if !trimmed.is_empty() {
            Some(trimmed)
        } else {
            None
        }
    });

    // 2. Se assente, controlla la configurazione git core.sshCommand (locale o globale)
    let git_cfg_ssh = env_ssh_cmd.or_else(|| {
        run_git_in(dir, &["config", "--get", "core.sshCommand"])
            .ok()
            .and_then(|val| {
                let trimmed = val.trim().to_string();
                if !trimmed.is_empty() {
                    Some(trimmed)
                } else {
                    None
                }
            })
    });

    // 3. Se assente, controlla GIT_SSH
    let base_cmd = git_cfg_ssh.or_else(|| {
        std::env::var("GIT_SSH")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .map(|path| format!("\"{path}\""))
    });

    match base_cmd {
        Some(cmd) => append_batch_mode_flag(&cmd),
        None => "ssh -o BatchMode=yes".to_string(),
    }
}

fn run_git_fetch_background_with_timeout(dir: &Path, timeout: Duration) -> Result<String, String> {
    let ssh_cmd = resolve_ssh_batch_command(dir);
    let ssh_cfg_arg = format!("core.sshCommand={ssh_cmd}");
    // PF-G3: un fetch non deve avviare una raccolta automatica (su Windows
    // costa secondi e contende la cartella con l'agente che lavora).
    let args = ["-c", "gc.auto=0", "-c", &ssh_cfg_arg, "fetch", "--prune", "--no-auto-gc"];
    let _span = crate::perf_trace::span("git", crate::perf_trace::command_label("git", args));

    // Fetch in background: nessun prompt di alcun tipo, nemmeno la finestra
    // grafica dei credential helper, che comparirebbe senza che l'utente
    // l'abbia chiesta.
    let mut cmd = crate::git_env::command(dir);
    cmd.env("GIT_SSH_COMMAND", &ssh_cmd);
    crate::git_env::no_prompt_at_all(&mut cmd);
    cmd.args(args);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd.stdin(std::process::Stdio::null());
    cmd.stdout(std::process::Stdio::piped());
    cmd.stderr(std::process::Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| {
            crate::tr!(
                format!("Esecuzione git fetch in background fallita: {e}"),
                format!("Background git fetch could not start: {e}")
            )
        })?;

    let pid = child.id();
    #[cfg(target_os = "windows")]
    let job = crate::process_tree::WindowsJob::create_for_process(pid).ok();

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let (stdout_tx, stdout_rx) = mpsc::channel();
    let (stderr_tx, stderr_rx) = mpsc::channel();

    let _stdout_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stdout_pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        let _ = stdout_tx.send(buf);
    });

    let _stderr_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stderr_pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        let _ = stderr_tx.send(buf);
    });

    let deadline = Instant::now() + timeout;
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    #[cfg(target_os = "windows")]
                    crate::process_tree::kill_process_tree(Some(pid), job.as_ref());
                    #[cfg(not(target_os = "windows"))]
                    crate::process_tree::kill_process_tree(Some(pid));
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                #[cfg(target_os = "windows")]
                crate::process_tree::kill_process_tree(Some(pid), job.as_ref());
                #[cfg(not(target_os = "windows"))]
                crate::process_tree::kill_process_tree(Some(pid));
                let _ = child.kill();
                let _ = child.wait();
                return Err(crate::tr!(
                    format!("Attesa processo git fetch in background fallita: {e}"),
                    format!("Waiting for the background git fetch failed: {e}")
                ));
            }
        }
    };

    if timed_out {
        return Err(crate::tr!(
            format!(
                "Operazione git fetch in background terminata per timeout ({}s)",
                timeout.as_secs()
            ),
            format!(
                "Background git fetch timed out after {}s",
                timeout.as_secs()
            )
        ));
    }

    let status = status.ok_or_else(|| {
        crate::tr!(
            "Processo git terminato in modo anomalo",
            "The git process ended abnormally"
        )
        .to_string()
    })?;

    // Un helper che eredita i pipe non deve trasformare un fetch fallito in un successo.
    let drain_timeout =
        Duration::from_secs(3).min(deadline.saturating_duration_since(Instant::now()));
    let output = stdout_rx.recv_timeout(drain_timeout).and_then(|stdout| {
        let remaining =
            Duration::from_secs(3).min(deadline.saturating_duration_since(Instant::now()));
        stderr_rx
            .recv_timeout(remaining)
            .map(|stderr| (stdout, stderr))
    });
    let (stdout_bytes, stderr_bytes) = match output {
        Ok(output) => output,
        Err(error) => {
            #[cfg(target_os = "windows")]
            crate::process_tree::kill_process_tree(Some(pid), job.as_ref());
            #[cfg(not(target_os = "windows"))]
            crate::process_tree::kill_process_tree(Some(pid));
            return Err(crate::tr!(
                format!("Lettura output git fetch in background fallita: {error}"),
                format!("Reading the background git fetch output failed: {error}")
            ));
        }
    };

    if !status.success() {
        let err = String::from_utf8_lossy(&stderr_bytes).trim().to_string();
        let stdout = String::from_utf8_lossy(&stdout_bytes).trim().to_string();
        return Err(if !err.is_empty() { err } else { stdout });
    }

    let out = String::from_utf8_lossy(&stdout_bytes).trim().to_string();
    Ok(if out.is_empty() {
        crate::tr!("Fetch completato con successo", "Fetch completed successfully").to_string()
    } else {
        out
    })
}

fn run_git_fetch_background(dir: &Path) -> Result<String, String> {
    const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);
    let outcome = run_git_fetch_background_with_timeout(dir, DEFAULT_TIMEOUT);
    // P0-3: il fetch ha aggiornato i rif remoti; senza invalidazione
    // `git_upstream_status` continuerebbe a dire «0 indietro».
    crate::git_state::invalidate(dir);
    outcome
}

pub(crate) fn parse_commit_log(raw: &str) -> Vec<CommitSummary> {
    let mut list = Vec::new();
    for line in raw.lines() {
        let parts: Vec<&str> = line.split('\u{1f}').collect();
        if parts.len() >= 5 {
            list.push(CommitSummary {
                hash: parts[0].to_string(),
                short_hash: parts[1].to_string(),
                subject: parts[2].to_string(),
                author: parts[3].to_string(),
                date: parts[4].to_string(),
            });
        }
    }
    list
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GitPorcelainV2BranchInfo {
    pub branch: String,
    pub upstream: Option<String>,
    /// Upstream configurato ma senza rif: porcelain v2 omette `branch.ab`
    /// proprio in questo caso (P1-2).
    pub upstream_gone: bool,
    pub ahead: u32,
    pub behind: u32,
    pub has_uncommitted: bool,
    pub head_commit: Option<String>,
    pub changed_files: u32,
}

/// Parsing di `git status --porcelain=v2 --branch`.
/// Le righe header iniziano con '# ':
/// - '# branch.head <head>' indica il branch corrente o '(detached)'
/// - '# branch.upstream <upstream>' indica il branch remoto tracciato
/// - '# branch.ab +<ahead> -<behind>' indica il disallineamento numerico
///
/// Qualsiasi riga non vuota che non inizi con '#' rappresenta modifiche
/// al working tree (modificati, untracked, conflitti, rinomine).
pub(crate) fn parse_porcelain_v2_branch(raw: &str) -> GitPorcelainV2BranchInfo {
    let mut branch = String::new();
    let mut upstream = None;
    let mut ahead = 0;
    let mut behind = 0;
    let mut has_ab = false;
    let mut has_uncommitted = false;
    let mut head_commit = None;
    let mut changed_files = 0u32;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix('#') {
            let header = rest.trim_start();
            if let Some(oid) = header.strip_prefix("branch.oid ") {
                // `(initial)` su un repository senza commit: nessun HEAD.
                let oid = oid.trim();
                if !oid.is_empty() && !oid.starts_with('(') {
                    head_commit = Some(oid.to_string());
                }
            } else if let Some(b) = header.strip_prefix("branch.head ") {
                branch = b.trim().to_string();
            } else if let Some(u) = header.strip_prefix("branch.upstream ") {
                let u_clean = u.trim();
                if !u_clean.is_empty() {
                    upstream = Some(u_clean.to_string());
                }
            } else if let Some(ab) = header.strip_prefix("branch.ab ") {
                has_ab = true;
                for part in ab.split_whitespace() {
                    if let Some(a) = part.strip_prefix('+') {
                        ahead = a.parse::<u32>().unwrap_or(0);
                    } else if let Some(b) = part.strip_prefix('-') {
                        behind = b.parse::<u32>().unwrap_or(0);
                    }
                }
            }
        } else {
            // Qualsiasi voce fuori dagli header (#) segnala file modificati,
            // aggiunti, rimossi o untracked nel working tree
            has_uncommitted = true;
            changed_files += 1;
        }
    }

    if branch.is_empty() {
        branch = "HEAD".to_string();
    }

    GitPorcelainV2BranchInfo {
        branch,
        // Senza `branch.ab` un upstream configurato non ha piu' il suo rif:
        // git omette il confronto invece di stampare zeri (P1-2).
        upstream_gone: upstream.is_some() && !has_ab,
        upstream,
        ahead,
        behind,
        has_uncommitted,
        head_commit,
        changed_files,
    }
}

/// Identità del repository: l'origin GitHub normalizzato, altrimenti il primo
/// commit (R-MI-12). Serve anche a trovare la copia dello stesso progetto su
/// un'altra macchina (R-MI-36).
///
/// PF-Q1: la cache vive in `git_state` con un TTL di dieci minuti e l'impronta
/// della cartella Git risolta (nei worktree `.git` è un file); configurazione
/// e `shallow` si leggono dal disco, il primo commit con gix. Prima erano tre
/// processi ogni due secondi per ogni progetto aperto.
pub(crate) fn repo_identity(path: &Path) -> (Option<String>, Option<String>) {
    crate::git_state::identity(path)
}

/// Stato upstream della copia. PF-G1: è una proiezione dello stato unico del
/// repository (`git_state`), quindi barra superiore, pannello Git e peer
/// leggono gli stessi numeri senza processi in più.
#[tauri::command]
pub async fn git_upstream_status(project_path: String) -> Result<GitUpstreamStatus, String> {
    tokio::task::spawn_blocking(move || upstream_status_blocking(&project_path))
        .await
        .map_err(|e| {
            crate::tr!(
                format!("Lettura dello stato upstream interrotta: {e}"),
                format!("Reading the upstream status was interrupted: {e}")
            )
        })?
}

pub(crate) fn upstream_status_blocking(project_path: &str) -> Result<GitUpstreamStatus, String> {
    let path = Path::new(project_path);
    if !path.exists() {
        return Err(crate::tr!(
            format!("Percorso '{project_path}' non trovato"),
            format!("Path '{project_path}' not found")
        ));
    }
    let state = crate::git_state::snapshot_blocking(path, false)?;
    Ok(GitUpstreamStatus {
        is_git: state.is_git,
        branch: state.branch,
        upstream: state.upstream,
        ahead: state.ahead,
        behind: state.behind,
        incoming_commits: state.incoming_commits,
        outgoing_commits: state.outgoing_commits,
        has_uncommitted: state.has_uncommitted,
        repo_slug: state.repo_slug,
        root_commit: state.root_commit,
        head_commit: state.head_commit,
        changed_files: state.changed_files,
        upstream_gone: state.upstream_gone,
    })
}

#[tauri::command]
pub async fn git_sync_repo(project_path: String, action: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&project_path);
        if !path.exists() {
            return Err(crate::tr!(
                format!("Percorso '{project_path}' non trovato"),
                format!("Path '{project_path}' not found")
            ));
        }

        // R-MI-59/R-MI-72: ogni operazione git di Studio che puo' unire o
        // riapplicare (pull, rebase, merge, stash) trova il diario, i changelog
        // e i documenti di progetto gia' in unione per righe. Anche
        // `fetch-background`, cosi' ogni repository la riceve entro un giro. Se
        // gli attributi non si possono scrivere (`.git` in sola lettura) si
        // prosegue: non e' una condizione per lavorare.
        let _ = crate::github::copies::ensure_journal_union(path);

        let act = action.trim().to_lowercase();
        if act != "fetch"
            && act != "fetch-background"
            && crate::automations::is_project_locked(&project_path, None)
        {
            return Err(crate::tr!(
                format!(
                    "Operazione git sync non consentita: il progetto '{}' e' occupato da un'automazione attiva (AUT-042)",
                    project_path
                ),
                format!(
                    "git sync not allowed: project '{}' is busy with a running automation (AUT-042)",
                    project_path
                )
            ));
        }
        // Le azioni che spostano HEAD o il working tree passano dalla stessa
        // guardia del giro delle copie: un avanzamento delle copie e una
        // «Sincronizza» simultanei sullo stesso repository si sfarinano su
        // `index.lock`, e R-MI-71 non potrebbe piu' garantire il ritorno allo
        // stato di prima. La guardia si prende dopo il controllo delle
        // automazioni, come fa `copy_sync`, cosi' l'ordine dei due lock e'
        // sempre lo stesso e non c'e' attesa circolare.
        let mut guard = if matches!(act.as_str(), "pull" | "pull-ff" | "sync") {
            match crate::github::copies::SyncGuard::acquire_waiting(&project_path)? {
                Some(guard) => Some(guard),
                // Il giro delle copie dura poche centinaia di millisecondi e
                // qui si e' gia' aspettato il suo tempo: si dice all'utente di
                // riprovare invece di restituire l'errore di git.
                None => return Err(crate::tr!(
                    "Operazione Git già in corso per questo progetto: riprova fra un istante.",
                    "Another Git operation is already running for this project: retry in a moment."
                ).to_string()),
            }
        } else { None };
        match act.as_str() {
            "fetch" => {
                // RV-G4: anche il fetch e' rete, quindi ha la sua scadenza.
                match run_git_network(path, &["-c", "gc.auto=0", "fetch", "--prune", "--no-auto-gc"])? {
                    Some(out) if out.success => Ok(crate::tr!(
                        "Fetch completato con successo",
                        "Fetch completed successfully"
                    )
                    .to_string()),
                    Some(out) => Err(if out.stderr.trim().is_empty() {
                        crate::tr!("Fetch non riuscito", "Fetch failed").to_string()
                    } else {
                        out.stderr.trim().to_string()
                    }),
                    None => Err(crate::tr!(
                        format!("Fetch interrotto dopo {}: la rete o le credenziali non hanno risposto.", human_duration(network_timeout())),
                        format!("Fetch stopped after {}: the network or the credentials did not answer.", human_duration(network_timeout()))
                    ).to_string()),
                }
            }
            "fetch-background" => run_git_fetch_background(path),
            // R-MI-71: anche «Aggiorna» (solo fast-forward) non lascia mai il
            // repository a meta'. Le modifiche non committate che i commit in
            // arrivo non toccano restano dove sono; quelle che li toccano
            // passano dall'istantanea e, se la riapplicazione confligge, il
            // repository torna com'era con i file che bloccano nel messaggio.
            "pull-ff" => pull_with_snapshot(path, true),
            "pull" => pull_with_snapshot(path, false),
            "push" => push_with_network(path),
            "sync" => {
                // 1. Pull che o riesce del tutto o non tocca niente
                // (R-MI-71): il fetch dell'upstream e la scadenza di rete sono
                // dentro `pull_with_snapshot` (G1), quindi la rete si fa una
                // volta sola. Se non e' riuscito non si pubblica nulla.
                pull_with_snapshot(path, false)?;

                // 2. Push. G2: la guardia si lascia prima della rete, cosi' un
                // push lento non tiene occupato il repository e i giri delle
                // copie non rispondono `busy` a vuoto.
                drop(guard.take());
                let push_res = push_with_network(path)?;
                Ok(crate::tr!(
                    format!("Sincronizzazione completata: {push_res}"),
                    format!("Sync completed: {push_res}")
                ))
            }
            _ => Err(crate::tr!(
                format!("Azione di sincronizzazione sconosciuta: '{action}'"),
                format!("Unknown sync action: '{action}'")
            )),
        }
    })
    .await
    .map_err(|e| {
        crate::tr!(
            format!("Sincronizzazione git interrotta: {e}"),
            format!("Git sync interrupted: {e}")
        )
    })?
}

/// Push con la scadenza di rete (G2): un remoto che non risponde non tiene
/// appeso il comando (e la propria `SyncGuard`, che qui non e' piu' presa).
/// Il testo di successo e' quello di prima, cosi' «Sincronizza» non cambia.
fn push_with_network(dir: &Path) -> Result<String, String> {
    let out = match run_git_network(dir, &["push"])? {
        Some(out) => out,
        None => return Err(crate::tr!(
            format!("Push interrotto dopo {}: la rete o le credenziali non hanno risposto.", human_duration(network_timeout())),
            format!("Push stopped after {}: the network or the credentials did not answer.", human_duration(network_timeout()))
        ).to_string()),
    };
    if !out.success {
        let text = out.combined();
        return Err(if text.trim().is_empty() {
            crate::tr!("Push non riuscito", "Push failed").to_string()
        } else {
            text
        });
    }
    execute_pending_remote_deletions(dir);
    let stdout = out.stdout.trim();
    Ok(if stdout.is_empty() {
        crate::tr!("Push completato con successo", "Push completed successfully").to_string()
    } else {
        stdout.to_string()
    })
}

pub(crate) fn execute_pending_remote_deletions(repo_dir: &Path) {
    let output = match run_git_in(
        repo_dir,
        &["config", "--local", "--get-all", "omp-studio.pendingRemoteDelete"],
    ) {
        Ok(out) => out,
        Err(_) => return,
    };
    let branches: Vec<String> = output
        .lines()
        .map(|l| l.trim_end_matches('\r').trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    if branches.is_empty() {
        return;
    }

    let mut remaining = Vec::new();
    for branch in branches {
        // P1-13: era un `run_git_in` senza prompt disattivati e senza
        // scadenza, e la finestra di credenziali poteva comparire dopo che
        // l'utente aveva gia' letto «push completato». Stesso percorso di rete
        // degli altri push, con la sua scadenza.
        let failure = match run_git_network(repo_dir, &["push", "origin", "--delete", &branch]) {
            Ok(Some(out)) if out.success => None,
            Ok(Some(out)) => Some(out.combined()),
            Ok(None) => Some(crate::tr!(
                format!(
                    "git push --delete {branch} non ha risposto entro {} secondi",
                    human_duration(network_timeout())
                ),
                format!(
                    "git push --delete {branch} did not answer within {} seconds",
                    human_duration(network_timeout())
                )
            ).to_string()),
            Err(err) => Some(err),
        };
        if let Some(err) = failure {
            let err_lower = err.to_ascii_lowercase();
            if err_lower.contains("remote ref does not exist")
                || (err_lower.contains("unable to delete") && err_lower.contains("remote ref"))
            {
                // Branch gia' rimosso sul remote
            } else {
                eprintln!("Warning: eliminazione remota differita fallita per '{branch}': {err}");
                remaining.push(branch);
            }
        }
    }

    let _ = run_git_in(
        repo_dir,
        &["config", "--local", "--unset-all", "omp-studio.pendingRemoteDelete"],
    );
    for branch in remaining {
        let _ = run_git_in(
            repo_dir,
            &["config", "--local", "--add", "omp-studio.pendingRemoteDelete", &branch],
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::OnceLock;

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);
    static SEED_FIXTURE_PATH: OnceLock<PathBuf> = OnceLock::new();

    const FIXTURE_BARE_CONFIG: &str = "\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n";

    fn append_repo_config(git_config_path: &Path, content: &str) {
        let existing = fs::read_to_string(git_config_path).unwrap_or_default();
        fs::write(git_config_path, format!("{existing}{content}"))
            .expect("impossibile scrivere la configurazione git del fixture");
    }

    fn set_writable_recursive(path: &Path) {
        if let Ok(entries) = fs::read_dir(path) {
            for entry in entries.flatten() {
                let p = entry.path();
                if let Ok(meta) = p.metadata() {
                    let mut perms = meta.permissions();
                    if perms.readonly() {
                        // Su Windows toglie il readonly; su Unix aggiunge solo il bit di scrittura del proprietario evitando world-writable.
                        #[cfg(windows)]
                        #[allow(clippy::permissions_set_readonly_false)]
                        perms.set_readonly(false);
                        #[cfg(unix)]
                        {
                            use std::os::unix::fs::PermissionsExt;
                            let mode = perms.mode();
                            perms.set_mode(mode | 0o200);
                        }
                        let _ = fs::set_permissions(&p, perms);
                    }
                    if meta.is_dir() {
                        set_writable_recursive(&p);
                    }
                }
            }
        }
    }

    fn remove_dir_all_force(path: &Path) {
        if !path.exists() {
            return;
        }
        if fs::remove_dir_all(path).is_err() {
            set_writable_recursive(path);
            let _ = fs::remove_dir_all(path);
        }
    }

    fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
        fs::create_dir_all(dst)?;
        for entry in fs::read_dir(src)? {
            let entry = entry?;
            let ty = entry.file_type()?;
            let dest_path = dst.join(entry.file_name());
            if ty.is_dir() {
                copy_dir_all(&entry.path(), &dest_path)?;
            } else {
                fs::copy(entry.path(), &dest_path)?;
                if let Ok(meta) = fs::metadata(&dest_path) {
                    let mut perms = meta.permissions();
                    if perms.readonly() {
                        // Su Windows toglie il readonly; su Unix aggiunge solo il bit di scrittura del proprietario evitando world-writable.
                        #[cfg(windows)]
                        #[allow(clippy::permissions_set_readonly_false)]
                        perms.set_readonly(false);
                        #[cfg(unix)]
                        {
                            use std::os::unix::fs::PermissionsExt;
                            let mode = perms.mode();
                            perms.set_mode(mode | 0o200);
                        }
                        let _ = fs::set_permissions(&dest_path, perms);
                    }
                }
            }
        }
        Ok(())
    }

    #[test]
    fn test_append_batch_mode_flag_preserves_custom_ssh() {
        assert_eq!(
            append_batch_mode_flag("ssh -i ~/.ssh/id_rsa"),
            "ssh -i ~/.ssh/id_rsa -o BatchMode=yes"
        );
        assert_eq!(
            append_batch_mode_flag("ssh -o BatchMode=yes -i ~/.ssh/id_rsa"),
            "ssh -o BatchMode=yes -i ~/.ssh/id_rsa"
        );
        assert_eq!(
            append_batch_mode_flag("plink.exe -i key.ppk"),
            "plink.exe -i key.ppk -batch"
        );
        assert_eq!(
            append_batch_mode_flag("plink.exe -batch -i key.ppk"),
            "plink.exe -batch -i key.ppk"
        );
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

    fn run_git_test_cmd(cwd: &Path, args: &[&str]) -> std::process::Output {
        let mut command = Command::new("git");
        command.current_dir(cwd).args(args);
        crate::git_env::sanitize(&mut command);
        let output = command
            .output()
            .expect("git deve essere disponibile nell'ambiente di test");
        assert!(
            output.status.success(),
            "git {:?} fallito in {:?}:\nstdout: {}\nstderr: {}",
            args,
            cwd,
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        output
    }

    fn run_git_test_cmd_with_stdin(cwd: &Path, args: &[&str], stdin_data: &[u8]) -> std::process::Output {
        use std::io::Write;
        let mut command = Command::new("git");
        command.current_dir(cwd).args(args);
        command.stdin(std::process::Stdio::piped());
        command.stdout(std::process::Stdio::piped());
        command.stderr(std::process::Stdio::piped());
        crate::git_env::sanitize(&mut command);
        let mut child = command
            .spawn()
            .expect("git deve essere disponibile nell'ambiente di test");
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(stdin_data).expect("scrittura stdin git");
        }
        let output = child
            .wait_with_output()
            .expect("attesa completamento comando git");
        assert!(
            output.status.success(),
            "git {:?} fallito in {:?}:\nstdout: {}\nstderr: {}",
            args,
            cwd,
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        output
    }

    struct TestGitSetup {
        container: PathBuf,
        work_a: PathBuf,
        work_b: PathBuf,
    }

    impl Drop for TestGitSetup {
        fn drop(&mut self) {
            remove_dir_all_force(&self.container);
        }
    }

    fn fast_rev_parse(dir: &Path, rev: &str) -> Option<String> {
        let dot_git = dir.join(".git");
        if !dot_git.is_dir() {
            return None;
        }
        if rev == "HEAD" {
            let head_file = dot_git.join("HEAD");
            let head = fs::read_to_string(head_file).ok()?;
            let trimmed = head.trim();
            if trimmed.len() == 40 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
                return Some(trimmed.to_string());
            }
            if let Some(ref_rel) = trimmed.strip_prefix("ref: ") {
                let ref_path = dot_git.join(ref_rel.trim());
                if let Ok(c) = fs::read_to_string(ref_path) {
                    let sha = c.trim();
                    if sha.len() == 40 && sha.chars().all(|c| c.is_ascii_hexdigit()) {
                        return Some(sha.to_string());
                    }
                }
            }
        } else if rev == "origin/main" || rev == "refs/remotes/origin/main" {
            let ref_path = dot_git.join("refs").join("remotes").join("origin").join("main");
            if let Ok(c) = fs::read_to_string(ref_path) {
                let sha = c.trim();
                if sha.len() == 40 && sha.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Some(sha.to_string());
                }
            }
        }
        None
    }

    fn test_rev_parse(dir: &Path, rev: &str) -> String {
        fast_rev_parse(dir, rev).unwrap_or_else(|| run_git_in(dir, &["rev-parse", rev]).unwrap())
    }

    fn get_seed_fixture_path() -> &'static Path {
        SEED_FIXTURE_PATH.get_or_init(|| {
            let seed_container = std::env::temp_dir().join(format!(
                "omp-studio-sync-seed-{}",
                std::process::id()
            ));
            remove_dir_all_force(&seed_container);
            fs::create_dir_all(&seed_container).expect("creazione cartella seed git");

            // 1. Inizializza remote bare con branch iniziale main
            let remote_bare = seed_container.join("remote.git");
            fs::create_dir_all(&remote_bare).expect("creazione remote.git seed");
            run_git_test_cmd(
                &remote_bare,
                &[
                    "-c",
                    "init.defaultRefFormat=files",
                    "init",
                    "--bare",
                    "--initial-branch=main",
                    "--object-format=sha1",
                ],
            );
            append_repo_config(&remote_bare.join("config"), FIXTURE_BARE_CONFIG);

            // 2. Importa il commit iniziale con git fast-import (singolo processo batch nativo)
            const FAST_IMPORT_STREAM: &[u8] = b"commit refs/heads/main\ncommitter OMP Studio Test <test@coldiretti.invalid> 1700000000 +0000\ndata 15\ninitial commit\nM 644 inline initial.txt\ndata 3\nv1\n\n";
            run_git_test_cmd_with_stdin(&remote_bare, &["fast-import", "--quiet"], FAST_IMPORT_STREAM);

            // 3. work_a: copia indipendente del remote.git bare dentro work_a/.git
            let work_a = seed_container.join("work_a");
            let work_a_git = work_a.join(".git");
            copy_dir_all(&remote_bare, &work_a_git).expect("copia bare in work_a/.git");

            // Scrive il tracking ref refs/remotes/origin/main corrispondente
            let head_commit = fs::read_to_string(work_a_git.join("refs").join("heads").join("main"))
                .expect("lettura commit main");
            let origin_remotes = work_a_git.join("refs").join("remotes").join("origin");
            fs::create_dir_all(&origin_remotes).expect("creazione refs/remotes/origin");
            fs::write(origin_remotes.join("main"), head_commit.trim_end().to_string() + "\n")
                .expect("scrittura refs/remotes/origin/main");

            // Configurazione completa in batch per work_a: bare=false, user, maintenance, origin, branch tracking
            const WORKTREE_FULL_CONFIG: &str = "[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = false\n\tlogallrefupdates = true\n\tautocrlf = false\n[user]\n\tname = OMP Studio Test\n\temail = test@coldiretti.invalid\n[commit]\n\tgpgsign = false\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n[remote \"origin\"]\n\turl = ../remote.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch \"main\"]\n\tremote = origin\n\tmerge = refs/heads/main\n";
            fs::write(work_a_git.join("config"), WORKTREE_FULL_CONFIG)
                .expect("scrittura config work_a");

            // Materializza index e working tree in work_a con un singolo reset --hard HEAD
            run_git_test_cmd(&work_a, &["reset", "--hard", "HEAD"]);

            // 4. work_b: copia indipendente di work_a (zero processi Git)
            let work_b = seed_container.join("work_b");
            copy_dir_all(&work_a, &work_b).expect("copia indipendente work_b seed");

            seed_container
        }).as_path()
    }

    fn setup_test_repos() -> TestGitSetup {
        let seed = get_seed_fixture_path();
        let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let container = std::env::temp_dir().join(format!(
            "omp-studio-sync-test-{}-{}-{}",
            std::process::id(),
            seq,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        remove_dir_all_force(&container);
        copy_dir_all(seed, &container).expect("copia fixture seed git");

        TestGitSetup {
            work_a: container.join("work_a"),
            work_b: container.join("work_b"),
            container,
        }
    }

    #[tokio::test]
    async fn test_detect_remote_advancement_only_after_background_fetch() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        // 1. Commit e push su work_a
        fs::write(setup.work_a.join("feature.txt"), "feature content\n").unwrap();
        run_git_test_cmd(&setup.work_a, &["add", "."]);
        run_git_test_cmd(&setup.work_a, &["commit", "-m", "feat: new remote commit"]);
        run_git_test_cmd(&setup.work_a, &["push", "origin", "main"]);

        // 2. Prima del fetch, work_b non vede il commit remoto
        let status_before = git_upstream_status(path_b_str.clone()).await.unwrap();
        assert_eq!(
            status_before.behind, 0,
            "Non deve vedere commit incoming prima del fetch"
        );
        assert!(status_before.incoming_commits.is_empty());

        // 3. Esegui fetch-background
        let fetch_res = git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await;
        assert!(
            fetch_res.is_ok(),
            "fetch-background deve avere successo: {:?}",
            fetch_res
        );

        // 4. Dopo il fetch in background, work_b rileva l'avanzamento del remote
        let status_after = git_upstream_status(path_b_str).await.unwrap();
        assert_eq!(
            status_after.behind, 1,
            "Deve vedere 1 commit incoming dopo fetch-background"
        );
        assert_eq!(status_after.incoming_commits.len(), 1);
        assert_eq!(
            status_after.incoming_commits[0].subject,
            "feat: new remote commit"
        );
    }

    #[tokio::test]
    async fn test_successful_clean_ff_pull() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        // Commit su work_a e push su remote
        fs::write(setup.work_a.join("new_file.txt"), "clean fast forward\n").unwrap();
        run_git_test_cmd(&setup.work_a, &["add", "."]);
        run_git_test_cmd(&setup.work_a, &["commit", "-m", "feat: pull me"]);
        run_git_test_cmd(&setup.work_a, &["push", "origin", "main"]);

        // Fetch background per aggiornare refs
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string())
            .await
            .unwrap();

        // Esegui pull-ff con albero pulito
        let pull_res = git_sync_repo(path_b_str.clone(), "pull-ff".to_string()).await;
        assert!(
            pull_res.is_ok(),
            "pull-ff su albero pulito deve riuscire: {:?}",
            pull_res
        );

        // Verifica che il file esista e il contenuto sia corretto
        assert!(setup.work_b.join("new_file.txt").exists());
        assert_eq!(
            fs::read_to_string(setup.work_b.join("new_file.txt")).unwrap(),
            "clean fast forward\n"
        );

        // Verifica che lo stato upstream sia allineato
        let status = git_upstream_status(path_b_str).await.unwrap();
        assert_eq!(status.behind, 0);
        assert_eq!(status.ahead, 0);
    }

    #[tokio::test]
    async fn test_pull_ff_keeps_untracked_and_tracked_local_changes() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        // Commit su work_a e push su remote
        fs::write(setup.work_a.join("remote_file.txt"), "from remote\n").unwrap();
        run_git_test_cmd(&setup.work_a, &["add", "."]);
        run_git_test_cmd(&setup.work_a, &["commit", "-m", "remote commit"]);
        run_git_test_cmd(&setup.work_a, &["push", "origin", "main"]);

        // Fetch background
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string())
            .await
            .unwrap();

        // CASO 1: file non tracciato. R-MI-71: il pull non si ferma, il file
        // non viene toccato e la copia avanza.
        let untracked_path = setup.work_b.join("untracked_file.txt");
        fs::write(&untracked_path, "precious untracked data").unwrap();

        let pull = git_sync_repo(path_b_str.clone(), "pull-ff".to_string()).await;
        assert!(pull.is_ok(), "pull-ff deve riuscire: {pull:?}");
        assert!(
            untracked_path.exists(),
            "Il file non tracciato deve essere preservato"
        );
        assert_eq!(
            fs::read_to_string(&untracked_path).unwrap(),
            "precious untracked data"
        );
        assert!(setup.work_b.join("remote_file.txt").exists());

        // CASO 2: modifica non committata a file tracciato che il commit in
        // arrivo non tocca: resta dove com'era, non in stage.
        let tracked_path = setup.work_b.join("initial.txt");
        fs::write(&tracked_path, "modified locally without commit\n").unwrap();

        let pull2 = git_sync_repo(path_b_str, "pull-ff".to_string()).await;
        assert!(pull2.is_ok(), "pull-ff deve riuscire: {pull2:?}");
        assert_eq!(
            fs::read_to_string(&tracked_path).unwrap(),
            "modified locally without commit\n",
            "Il file tracciato modificato deve preservare il contenuto locale"
        );
        let status = String::from_utf8_lossy(&run_git_test_cmd(&setup.work_b, &["status", "--porcelain"]).stdout).trim().to_string();
        assert!(status.contains("M initial.txt"), "modifica locale non in stage: {status}");
        assert!(status.contains("?? untracked_file.txt"), "il file nuovo resta nuovo: {status}");
        assert!(stash_list(&setup.work_b).is_empty(), "niente nello stash");
    }

    #[tokio::test]
    async fn test_divergence_refusal_preserving_head() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        // 1. Commit su work_a e push su remote (commit X)
        fs::write(setup.work_a.join("commit_x.txt"), "commit X on remote\n").unwrap();
        run_git_test_cmd(&setup.work_a, &["add", "."]);
        run_git_test_cmd(&setup.work_a, &["commit", "-m", "commit X"]);
        run_git_test_cmd(&setup.work_a, &["push", "origin", "main"]);

        // 2. Commit divergente locale su work_b (commit Y)
        fs::write(setup.work_b.join("commit_y.txt"), "commit Y locally\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "."]);
        run_git_test_cmd(&setup.work_b, &["commit", "-m", "commit Y"]);

        // Albero di lavoro in work_b è pulito (tutto committato), ma diverso da upstream
        let head_before = test_rev_parse(&setup.work_b, "HEAD");

        // 3. fetch-background rileva la divergenza
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string())
            .await
            .unwrap();

        let status = git_upstream_status(path_b_str.clone()).await.unwrap();
        assert_eq!(status.ahead, 1, "Deve essere ahead di 1");
        assert_eq!(status.behind, 1, "Deve essere behind di 1");

        // 4. pull-ff deve rifiutare perché non è un fast-forward
        let pull_res = git_sync_repo(path_b_str.clone(), "pull-ff".to_string()).await;
        assert!(pull_res.is_err(), "pull-ff deve rifiutare rami divergenti");

        // 5. Verifica che HEAD sia preservato inalterato
        let head_after = test_rev_parse(&setup.work_b, "HEAD");
        assert_eq!(
            head_before, head_after,
            "HEAD deve essere rigorosamente preservato"
        );
        assert!(
            setup.work_b.join("commit_y.txt").exists(),
            "I commit locali devono restare intatti"
        );
    }

    #[tokio::test]
    async fn test_pull_ff_restores_head_when_a_dirty_file_would_conflict() {
        // R-MI-71 anche per «Aggiorna» (R-MI-58): il fast-forward sposta HEAD,
        // poi la riga non committata che il commit in arrivo tocca non si
        // riapplica. Il repository deve tornare esattamente com'era — HEAD
        // compreso — e l'errore deve nominare il file.
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        push_remote_change(&setup, "initial.txt", "versione remota\n", "remote edit");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        fs::write(setup.work_b.join("initial.txt"), "modifica locale\n").unwrap();
        let head_before = test_rev_parse(&setup.work_b, "HEAD");
        let stash_before = stash_list(&setup.work_b);

        let err = git_sync_repo(path_b_str, "pull-ff".to_string())
            .await
            .expect_err("la riapplicazione in conflitto va segnalata");
        // RV-G11: messaggio localizzato, non piu' il token grezzo. Il file che
        // blocca resta nominato.
        assert!(err.contains("initial.txt"), "il file che blocca manca: {err}");
        assert!(
            !err.contains("blocked_by_local_changes"),
            "il token grezzo non deve arrivare all'utente: {err}"
        );
        assert_eq!(test_rev_parse(&setup.work_b, "HEAD"), head_before, "HEAD torna dov'era");
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "modifica locale\n"
        );
        assert_eq!(
            String::from_utf8_lossy(&run_git_test_cmd(&setup.work_b, &["status", "--porcelain"]).stdout).trim(),
            "M initial.txt",
            "modifica ancora non in stage"
        );
        assert_eq!(stash_list(&setup.work_b), stash_before, "lo stash non cambia");
        assert!(!setup.work_b.join(".git/MERGE_HEAD").exists(), "nessun merge in corso");
    }

    fn push_remote_change(setup: &TestGitSetup, file: &str, content: &str, message: &str) {
        fs::write(setup.work_a.join(file), content).unwrap();
        run_git_test_cmd(&setup.work_a, &["add", "."]);
        run_git_test_cmd(&setup.work_a, &["commit", "-m", message]);
        run_git_test_cmd(&setup.work_a, &["push", "origin", "main"]);
    }

    fn stash_list(dir: &Path) -> String {
        String::from_utf8_lossy(
            &run_git_test_cmd(dir, &["stash", "list", "--format=%H %gs"]).stdout,
        )
        .trim()
        .to_string()
    }

    #[tokio::test]
    async fn test_pull_with_only_untracked_keeps_preexisting_stash() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        // Stash preesistente dell'utente su work_b
        fs::write(setup.work_b.join("initial.txt"), "lavoro parcheggiato\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["stash", "push", "-m", "stash utente"]);
        let stash_before = stash_list(&setup.work_b);
        assert!(stash_before.contains("stash utente"));

        push_remote_change(&setup, "remote.txt", "dal remoto\n", "remote commit");

        // Solo un file non tracciato: il vecchio stash manuale non creava nulla e
        // il pop applicava lo stash dell'utente.
        let untracked = setup.work_b.join("bozza.txt");
        fs::write(&untracked, "non tracciato\n").unwrap();

        let res = git_sync_repo(path_b_str, "pull".to_string()).await;
        assert!(res.is_ok(), "pull deve riuscire: {res:?}");

        assert_eq!(
            stash_list(&setup.work_b),
            stash_before,
            "lo stash utente deve restare intatto"
        );
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "v1\n",
            "lo stash utente non deve essere applicato"
        );
        assert_eq!(fs::read_to_string(&untracked).unwrap(), "non tracciato\n");
        assert!(setup.work_b.join("remote.txt").exists());
    }

    #[tokio::test]
    async fn test_pull_preserves_tracked_changes() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        push_remote_change(&setup, "remote.txt", "dal remoto\n", "remote commit");

        // Commit locale divergente + modifica tracciata non committata su un altro file
        fs::write(setup.work_b.join("local.txt"), "commit locale\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "."]);
        run_git_test_cmd(&setup.work_b, &["commit", "-m", "local commit"]);
        fs::write(setup.work_b.join("initial.txt"), "v1 modificato\n").unwrap();

        let res = git_sync_repo(path_b_str.clone(), "pull".to_string()).await;
        assert!(res.is_ok(), "pull deve riuscire: {res:?}");

        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "v1 modificato\n"
        );
        assert!(setup.work_b.join("remote.txt").exists());
        assert!(setup.work_b.join("local.txt").exists());
        assert!(
            stash_list(&setup.work_b).is_empty(),
            "nessuno stash: le modifiche passano dall'istantanea (R-MI-71)"
        );
        let status = git_upstream_status(path_b_str).await.unwrap();
        assert_eq!(status.behind, 0);
        assert_eq!(status.ahead, 1);
    }

    #[tokio::test]
    async fn test_pull_conflict_aborts_rebase_and_restores_tree() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        push_remote_change(&setup, "initial.txt", "versione remota\n", "remote edit");

        // Commit locale in conflitto con il remoto + modifica non committata
        fs::write(setup.work_b.join("initial.txt"), "versione locale\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["commit", "-am", "local edit"]);
        fs::write(setup.work_b.join("other.txt"), "tracciato\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "other.txt"]);
        run_git_test_cmd(&setup.work_b, &["commit", "-m", "other"]);
        fs::write(setup.work_b.join("other.txt"), "modifica in corso\n").unwrap();
        fs::write(setup.work_b.join("untracked.txt"), "nuovo\n").unwrap();
        let head_before = test_rev_parse(&setup.work_b, "HEAD");

        let res = git_sync_repo(path_b_str.clone(), "pull".to_string()).await;
        let err = res.expect_err("il pull in conflitto deve fallire");
        // R-MI-71: l'errore nomina il file che blocca, e il repository resta
        // esattamente com'era (niente rebase a meta', niente marcatori).
        assert!(err.contains("initial.txt"), "messaggio inatteso: {err}");
        assert!(!err.contains("<<<<<<<"), "nessun marcatore nel messaggio: {err}");

        assert!(
            !rebase_in_progress(&setup.work_b),
            "nessun rebase deve restare in corso"
        );
        assert_eq!(
            test_rev_parse(&setup.work_b, "HEAD"),
            head_before
        );
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "versione locale\n"
        );
        assert_eq!(
            fs::read_to_string(setup.work_b.join("other.txt")).unwrap(),
            "modifica in corso\n"
        );
        assert_eq!(
            fs::read_to_string(setup.work_b.join("untracked.txt")).unwrap(),
            "nuovo\n"
        );
        assert!(stash_list(&setup.work_b).is_empty());

        // sync non deve pubblicare nulla se il pull fallisce
        let remote_head = test_rev_parse(&setup.work_a, "HEAD");
        let sync = git_sync_repo(path_b_str, "sync".to_string()).await;
        assert!(sync.is_err());
        let remote_after = test_rev_parse(&setup.work_b, "origin/main");
        assert_eq!(
            remote_after, remote_head,
            "sync non deve fare push dopo un pull fallito"
        );
    }

    #[tokio::test]
    async fn test_pull_does_not_abort_user_rebase() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        // Rebase dell'utente fermo su un conflitto
        push_remote_change(&setup, "initial.txt", "versione remota\n", "remote edit");
        fs::write(setup.work_b.join("initial.txt"), "versione locale\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["commit", "-am", "local edit"]);
        run_git_test_cmd(&setup.work_b, &["fetch"]);
        let mut rebase_cmd = crate::git_env::command(&setup.work_b);
        rebase_cmd.args(["rebase", "origin/main"]);
        let rebase = rebase_cmd.output().unwrap();
        assert!(
            !rebase.status.success(),
            "il rebase deve fermarsi sul conflitto"
        );
        assert!(rebase_in_progress(&setup.work_b));

        let err = git_sync_repo(path_b_str, "pull".to_string())
            .await
            .expect_err("il pull deve rifiutarsi");
        assert!(err.contains("rebase in corso") || err.contains("rebase is already in progress"), "{err}");
        assert!(
            rebase_in_progress(&setup.work_b),
            "il rebase dell'utente non va annullato"
        );
    }

    #[tokio::test]
    async fn test_pull_with_dirty_journal_leaves_nothing_in_the_stash() {
        // R-MI-59 e R-MI-72: la riga di diario non committata e quella
        // arrivata da origin stanno nello stesso file; senza l'attributo di
        // unione la riapplicazione confliggerebbe, con l'attributo restano
        // entrambe nel working tree e lo stash resta vuoto.
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        // La regola nasce in `<git-common-dir>/info/attributes` come per il
        // diario vero: `ensure_journal_union` la scrive alla prima operazione.
        let journal = "CHANGELOG.md";
        fs::write(setup.work_a.join(journal), "# Changelog\n\n## [Unreleased]\n").unwrap();
        run_git_test_cmd(&setup.work_a, &["add", "."]);
        run_git_test_cmd(&setup.work_a, &["commit", "-m", "changelog base"]);
        run_git_test_cmd(&setup.work_a, &["push", "origin", "main"]);
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        run_git_test_cmd(&setup.work_b, &["pull", "--ff-only"]);

        // Una voce per parte, nello stesso punto del file (R-MI-72).
        fs::write(setup.work_a.join(journal), "# Changelog\n\n## [Unreleased]\n- dal mac\n").unwrap();
        run_git_test_cmd(&setup.work_a, &["commit", "-am", "voce dal mac"]);
        run_git_test_cmd(&setup.work_a, &["push", "origin", "main"]);
        fs::write(setup.work_b.join(journal), "# Changelog\n\n## [Unreleased]\n- da qui\n").unwrap();
        let stash_before = stash_list(&setup.work_b);

        let res = git_sync_repo(path_b_str, "pull".to_string()).await;
        assert!(res.is_ok(), "la pull deve riuscire: {res:?}");
        let content = fs::read_to_string(setup.work_b.join(journal)).unwrap();
        assert!(content.contains("- dal mac"), "{content}");
        assert!(content.contains("- da qui"), "{content}");
        assert!(!content.contains("<<<<<<<"), "{content}");
        assert_eq!(stash_list(&setup.work_b), stash_before, "niente nello stash");
        assert_eq!(
            String::from_utf8_lossy(&run_git_test_cmd(&setup.work_b, &["status", "--porcelain"]).stdout).trim(),
            format!("M {journal}"),
            "la riga locale resta non committata"
        );
    }

    #[tokio::test]
    async fn a_local_line_and_an_incoming_line_leave_the_repository_exactly_as_it_was() {
        // R-MI-71, accettazione: riga non committata e commit in arrivo sulla
        // stessa riga. Il pull non lascia marcatori, non lascia voci nello
        // stash, e il repository resta esattamente com'era; l'errore e'
        // strutturato e nomina il file.
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();

        push_remote_change(&setup, "initial.txt", "versione remota\n", "remote edit");
        fs::write(setup.work_b.join("initial.txt"), "modifica locale\n").unwrap();
        let head_before = test_rev_parse(&setup.work_b, "HEAD");
        let stash_before = stash_list(&setup.work_b);

        let err = git_sync_repo(path_b_str, "pull".to_string())
            .await
            .expect_err("la riapplicazione in conflitto va segnalata");
        // RV-G11: messaggio localizzato, non piu' il token grezzo.
        assert!(err.contains("initial.txt"), "il file che blocca manca: {err}");
        assert!(
            !err.contains("blocked_by_local_changes"),
            "il token grezzo non deve arrivare all'utente: {err}"
        );
        // Repository identico a prima: HEAD, file e indice.
        assert_eq!(test_rev_parse(&setup.work_b, "HEAD"), head_before);
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "modifica locale\n"
        );
        assert_eq!(
            String::from_utf8_lossy(&run_git_test_cmd(&setup.work_b, &["status", "--porcelain"]).stdout).trim(),
            "M initial.txt"
        );
        // Niente stash, niente marcatori, niente operazione a meta'.
        assert_eq!(stash_list(&setup.work_b), stash_before, "lo stash non cambia");
        assert!(!rebase_in_progress(&setup.work_b));
        assert!(!setup.work_b.join(".git/MERGE_HEAD").exists(), "nessun merge in corso");
    }

    #[tokio::test]
    async fn test_fixture_seed_independent_copies_isolation() {
        let setup1 = setup_test_repos();
        let setup2 = setup_test_repos();

        assert_ne!(setup1.container, setup2.container);
        assert_ne!(setup1.work_a, setup2.work_a);
        assert_ne!(setup1.work_b, setup2.work_b);

        fs::write(setup1.work_a.join("mutated_a.txt"), "mutazione a\n").unwrap();
        run_git_test_cmd(&setup1.work_a, &["add", "."]);
        run_git_test_cmd(&setup1.work_a, &["commit", "-m", "mutation on setup1 work_a"]);
        fs::write(setup1.work_b.join("mutated_b.txt"), "mutazione b\n").unwrap();

        assert!(!setup2.work_a.join("mutated_a.txt").exists());
        assert!(!setup2.work_b.join("mutated_b.txt").exists());
        assert!(!setup1.work_a.join("mutated_b.txt").exists());
        assert!(!setup1.work_b.join("mutated_a.txt").exists());

        let status2_a = run_git_test_cmd(&setup2.work_a, &["status", "--porcelain"]);
        assert!(status2_a.stdout.is_empty());
        let status2_b = run_git_test_cmd(&setup2.work_b, &["status", "--porcelain"]);
        assert!(status2_b.stdout.is_empty());
    }

    #[tokio::test]
    async fn test_pull_ff_fails_closed_on_non_git_dir() {
        let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp =
            std::env::temp_dir().join(format!("omp-not-a-git-repo-{}-{}", std::process::id(), seq));
        let _ = fs::remove_dir_all(&temp);
        fs::create_dir_all(&temp).unwrap();

        let res = git_sync_repo(temp.to_str().unwrap().to_string(), "pull-ff".to_string()).await;
        let _ = fs::remove_dir_all(&temp);

        assert!(
            res.is_err(),
            "pull-ff su cartella non git deve fallire chiuso"
        );
    }

    #[test]
    fn test_parse_porcelain_v2_upstream_ahead_behind() {
        let raw = "\
# branch.oid 881a25b3e1fa841ed15c654789cc993158a08c45
# branch.head feature/login
# branch.upstream origin/feature/login
# branch.ab +3 -2
";
        let info = parse_porcelain_v2_branch(raw);
        assert_eq!(info.branch, "feature/login");
        assert_eq!(info.upstream, Some("origin/feature/login".to_string()));
        assert_eq!(info.ahead, 3);
        assert_eq!(info.behind, 2);
        assert!(!info.has_uncommitted);
    }

    #[test]
    fn test_parse_porcelain_v2_detached_head() {
        let raw = "\
# branch.oid 881a25b3e1fa841ed15c654789cc993158a08c45
# branch.head (detached)
";
        let info = parse_porcelain_v2_branch(raw);
        assert_eq!(info.branch, "(detached)");
        assert_eq!(info.upstream, None);
        assert_eq!(info.ahead, 0);
        assert_eq!(info.behind, 0);
        assert!(!info.has_uncommitted);
    }

    #[test]
    fn test_parse_porcelain_v2_no_upstream() {
        let raw = "\
# branch.oid 881a25b3e1fa841ed15c654789cc993158a08c45
# branch.head main
";
        let info = parse_porcelain_v2_branch(raw);
        assert_eq!(info.branch, "main");
        assert_eq!(info.upstream, None);
        assert_eq!(info.ahead, 0);
        assert_eq!(info.behind, 0);
        assert!(!info.has_uncommitted);
    }

    #[test]
    fn test_parse_porcelain_v2_initial_unborn_branch() {
        let raw = "\
# branch.oid (initial)
# branch.head main
";
        let info = parse_porcelain_v2_branch(raw);
        assert_eq!(info.branch, "main");
        assert_eq!(info.upstream, None);
        assert_eq!(info.ahead, 0);
        assert_eq!(info.behind, 0);
        assert!(!info.has_uncommitted);
    }

    #[test]
    fn test_parse_porcelain_v2_dirty_vs_clean() {
        let raw_clean = "\
# branch.oid 881a25b3e1fa841ed15c654789cc993158a08c45
# branch.head main
# branch.upstream origin/main
# branch.ab +0 -0
";
        let info_clean = parse_porcelain_v2_branch(raw_clean);
        assert!(!info_clean.has_uncommitted);

        let raw_dirty = "\
# branch.oid 881a25b3e1fa841ed15c654789cc993158a08c45
# branch.head main
# branch.upstream origin/main
# branch.ab +0 -0
1 .M N... 100644 100644 100644 123 456 src/main.rs
? untracked.txt
";
        let info_dirty = parse_porcelain_v2_branch(raw_dirty);
        assert!(info_dirty.has_uncommitted);
        assert_eq!(info_dirty.changed_files, 2);
        assert_eq!(info_dirty.head_commit.as_deref(), Some("881a25b3e1fa841ed15c654789cc993158a08c45"));
        assert_eq!(parse_porcelain_v2_branch("# branch.oid (initial)\n# branch.head main\n").head_commit, None);
    }

    #[test]
    fn test_parse_porcelain_v2_fallback_head() {
        let raw = "";
        let info = parse_porcelain_v2_branch(raw);
        assert_eq!(info.branch, "HEAD");
        assert_eq!(info.upstream, None);
        assert_eq!(info.ahead, 0);
        assert_eq!(info.behind, 0);
        assert!(!info.has_uncommitted);
    }

    /// P1-2: con l'upstream sparito porcelain v2 omette `branch.ab` e il
    /// parser riportava zero indietro, cioe' «Aggiornato». Il caso si prova
    /// su un repository vero: un clone con tracking, poi il rif remoto
    /// cancellato a mano (come quando il branch sparisce sul remoto).
    #[test]
    fn test_upstream_sparito_non_e_allineato() {
        let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!(
            "omp-studio-sync-gone-{}-{seq}",
            std::process::id()
        ));
        remove_dir_all_force(&root);
        fs::create_dir_all(&root).unwrap();
        let remote = root.join("remote.git");
        let work = root.join("work");

        run_git_test_cmd(
            &root,
            &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()],
        );
        run_git_test_cmd(
            &root,
            &["clone", "-q", remote.to_str().unwrap(), work.to_str().unwrap()],
        );
        run_git_test_cmd(&work, &["config", "user.email", "prova@example.com"]);
        run_git_test_cmd(&work, &["config", "user.name", "Prova"]);
        fs::write(work.join("file.txt"), "contenuto\n").unwrap();
        run_git_test_cmd(&work, &["add", "file.txt"]);
        run_git_test_cmd(&work, &["commit", "-qm", "base"]);
        run_git_test_cmd(&work, &["push", "-q", "-u", "origin", "main"]);

        let before = parse_porcelain_v2_branch(&run_git_in(
            &work,
            &["status", "--porcelain=v2", "--branch"],
        )
        .unwrap());
        assert_eq!(before.upstream.as_deref(), Some("origin/main"));
        assert!(!before.upstream_gone, "con il rif presente non e' sparito");

        run_git_test_cmd(&work, &["update-ref", "-d", "refs/remotes/origin/main"]);
        let after = parse_porcelain_v2_branch(&run_git_in(
            &work,
            &["status", "--porcelain=v2", "--branch"],
        )
        .unwrap());
        assert_eq!(after.upstream.as_deref(), Some("origin/main"));
        assert!(after.upstream_gone, "l'upstream sparito deve essere segnalato");
        assert_eq!((after.ahead, after.behind), (0, 0));

        let status = upstream_status_blocking(work.to_str().unwrap()).unwrap();
        assert!(status.upstream_gone, "anche il DTO deve portare il segnale");
        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn test_shallow_repo_has_no_root_commit_identity() {
        let setup = setup_test_repos();
        // Trasforma work_b in un clone shallow del remote, cosi' la radice vera
        // non e' presente (M3): `--is-shallow-repository` e' true e il primo
        // commit non deve essere usato come identita'.
        let shallow = setup.container.join("work_shallow");
        // `file://` evita l'ottimizzazione del clone locale, che ignora
        // `--depth` e non produrrebbe un repository shallow.
        let source = format!("file://{}", setup.work_b.join(".git").to_str().unwrap());
        run_git_test_cmd(&setup.container, &[
            "clone", "--quiet", "--depth", "1", &source, shallow.to_str().unwrap(),
        ]);
        let shallow_str = shallow.to_str().unwrap().to_string();
        let status = git_upstream_status(shallow_str).await.unwrap();
        assert!(status.is_git);
        assert_eq!(
            run_git_in(&shallow, &["rev-parse", "--is-shallow-repository"]).unwrap(),
            "true"
        );
        assert_eq!(status.root_commit, None, "un clone shallow non deve esporre la radice come identita'");
    }

    // ── RV-G1: pull su una cartella Windows pulita ────────────────────────

    /// Il guasto B1 del rapporto: con `core.autocrlf=true` e la cartella
    /// pulita, ogni file di testo sembrava modificato e la pull falliva con
    /// «modifiche locali che non si riapplicano» anche senza una sola modifica
    /// dell'utente.
    #[tokio::test]
    async fn test_pull_su_cartella_crlf_pulita_riesce() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        // Come un'installazione Windows di Git, con i file riscritti in CRLF
        // dal checkout.
        run_git_test_cmd(&setup.work_b, &["config", "core.autocrlf", "true"]);
        run_git_test_cmd(&setup.work_b, &["rm", "-q", "--cached", "-r", "."]);
        run_git_test_cmd(&setup.work_b, &["reset", "--hard", "--quiet"]);
        let checked = fs::read_to_string(setup.work_b.join("initial.txt")).unwrap();
        assert!(checked.contains('\r'), "il file doveva essere CRLF: {checked:?}");

        push_remote_change(&setup, "initial.txt", "dal remoto\r\n", "modifica remota");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string())
            .await
            .unwrap();
        let pull = git_sync_repo(path_b_str, "pull-ff".to_string()).await;
        assert!(pull.is_ok(), "pull su cartella pulita fallita: {pull:?}");
        let after = fs::read_to_string(setup.work_b.join("initial.txt")).unwrap();
        assert!(after.contains("dal remoto"), "{after:?}");
        assert_eq!(
            String::from_utf8_lossy(&run_git_test_cmd(&setup.work_b, &["status", "--porcelain"]).stdout).trim(),
            "",
            "dopo la pull la cartella deve restare pulita"
        );
    }

    // ── RV-G3: un'operazione dell'utente in corso non si tocca ────────────

    /// Un merge in conflitto aperto: la pull si rifiuta e lascia tutto
    /// intatto. Prima `clear_worktree` e `merge --abort` cancellavano il merge
    /// dell'utente, e il commit successivo perdeva il secondo genitore.
    #[tokio::test]
    async fn test_pull_durante_un_merge_in_corso_rifiuta_e_lascia_il_merge() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        // Il lato remoto cambia `initial.txt` e lo pubblica.
        push_remote_change(&setup, "initial.txt", "dal remoto\n", "lato remoto");
        // Il lato locale fa un commit che tocca la stessa riga, senza unire.
        fs::write(setup.work_b.join("initial.txt"), "dal locale\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["commit", "-aqm", "lato locale"]);
        run_git_test_cmd(&setup.work_b, &["fetch", "--quiet"]);
        // `merge` senza `--abort` lascia MERGE_HEAD e gli stadi di conflitto,
        // esattamente come l'utente a meta' della risoluzione.
        let mut merge_cmd = crate::git_env::command(&setup.work_b);
        merge_cmd.args(["merge", "origin/main"]);
        let merge = merge_cmd.output().unwrap();
        assert!(!merge.status.success(), "il merge doveva confliggere");
        let merge_head = setup.work_b.join(".git/MERGE_HEAD");
        assert!(merge_head.exists());
        let unmerged_before = run_git_in(&setup.work_b, &["ls-files", "-u"]).unwrap();
        assert!(!unmerged_before.is_empty());
        let unmerged_content = fs::read_to_string(setup.work_b.join("initial.txt")).unwrap();
        assert!(unmerged_content.contains("<<<<<<<"), "{unmerged_content}");

        let error = git_sync_repo(path_b_str.clone(), "pull-ff".to_string())
            .await
            .expect_err("la pull deve rifiutarsi");
        // Il messaggio nomina l'operazione in corso, localizzato o in inglese.
        assert!(
            error.contains("merge") || error.contains("Merge"),
            "messaggio inatteso: {error}"
        );

        assert!(merge_head.exists(), "MERGE_HEAD cancellato dalla pull");
        assert_eq!(
            run_git_in(&setup.work_b, &["ls-files", "-u"]).unwrap(),
            unmerged_before,
            "gli stadi di conflitto devono restare intatti"
        );
        // I marcatori di conflitto restano: sono il merge dell'utente, che la
        // pull non deve aver toccato.
        let after = fs::read_to_string(setup.work_b.join("initial.txt")).unwrap();
        assert_eq!(after, unmerged_content, "la cartella non si tocca");
    }

    /// Un cherry-pick in corso ferma la pull allo stesso modo.
    #[tokio::test]
    async fn test_pull_durante_un_cherry_pick_rifiuta() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        // Un commit da un'altra branch, applicato con `cherry-pick -n` e
        // lasciato a meta' (CHERRY_PICK_HEAD scritto a mano: e' quanto basta
        // per la condizione che qui conta).
        fs::write(setup.work_b.join(".git/CHERRY_PICK_HEAD"), "0000000000000000000000000000000000000000").unwrap();
        let error = git_sync_repo(path_b_str, "pull".to_string())
            .await
            .expect_err("la pull deve rifiutarsi");
        assert!(error.contains("cherry-pick"), "messaggio inatteso: {error}");
        assert!(setup.work_b.join(".git/CHERRY_PICK_HEAD").exists());
    }

    // ── RV-G4: istantanea con un riferimento, e scadenza ──────────────────

    /// Il riferimento si crea durante la pull e non resta dopo: il lavoro e'
    /// tornato al suo posto.
    #[tokio::test]
    async fn test_la_pull_scrive_e_toglie_il_riferimento_dell_istantanea() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        push_remote_change(&setup, "remote.txt", "dal remoto\n", "remote commit");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        // Una modifica locale che il commit in arrivo non tocca: passa
        // dall'istantanea e viene riapplicata.
        fs::write(setup.work_b.join("initial.txt"), "locale\n").unwrap();
        let res = git_sync_repo(path_b_str, "pull-ff".to_string()).await;
        assert!(res.is_ok(), "{res:?}");
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            "",
            "nessun riferimento deve restare dopo un pull riuscito"
        );
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "locale\n"
        );
    }

    /// Un remoto che non risponde: la pull scade, il lavoro torna al suo posto
    /// e il riferimento sparisce. Il remoto e' un `ext::` che dorme, cosi' il
    /// test non dipende dalla rete.
    ///
    /// Test sincrono di proposito: la scadenza ridotta e' `thread_local`, e un
    /// `#[tokio::test]` puo' riprendere su un altro thread dopo un `await`.
    #[test]
    fn test_la_pull_che_non_risponde_scade_e_ripristina() {
        let setup = setup_test_repos();
        run_git_test_cmd(&setup.work_b, &["config", "protocol.ext.allow", "always"]);
        run_git_test_cmd(
            &setup.work_b,
            &["remote", "set-url", "origin", "ext::sh -c sleep% 600"],
        );
        fs::write(setup.work_b.join("initial.txt"), "lavoro locale\n").unwrap();
        let head_before = test_rev_parse(&setup.work_b, "HEAD");

        NETWORK_TIMEOUT_OVERRIDE.with(|value| value.set(Some(Duration::from_millis(1500))));
        let outcome = pull_with_snapshot(&setup.work_b, true);
        NETWORK_TIMEOUT_OVERRIDE.with(|value| value.set(None));

        let error = outcome.expect_err("la pull appesa deve scadere");
        assert!(
            error.contains("Pull interrotto") || error.contains("Pull stopped"),
            "messaggio inatteso: {error}"
        );
        // Il repository e' esattamente com'era, e il riferimento non resta.
        assert_eq!(test_rev_parse(&setup.work_b, "HEAD"), head_before);
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "lavoro locale\n"
        );
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            ""
        );
        assert_eq!(
            String::from_utf8_lossy(&run_git_test_cmd(&setup.work_b, &["status", "--porcelain"]).stdout).trim(),
            "M initial.txt"
        );
    }

    // ── S11-G1: indice e working tree restano due stati ───────────────────

    /// Stesso file con la versione A in stage e la versione B su disco, piu'
    /// un file nuovo in stage. La pull riapplica entrambe sul nuovo HEAD senza
    /// accorparle.
    #[tokio::test]
    async fn test_la_pull_tiene_distinti_stage_e_disco() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        push_remote_change(&setup, "remote.txt", "dal remoto\n", "commit remoto");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        let head_before = test_rev_parse(&setup.work_b, "HEAD");
        // A in stage, B diverso su disco, e un file nuovo in stage.
        fs::write(setup.work_b.join("initial.txt"), "in stage\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "initial.txt"]);
        fs::write(setup.work_b.join("initial.txt"), "su disco\n").unwrap();
        fs::write(setup.work_b.join("nuovo.txt"), "nuovo\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "nuovo.txt"]);

        let res = git_sync_repo(path_b_str, "pull-ff".to_string()).await;
        assert!(res.is_ok(), "pull con modifiche locali: {res:?}");
        assert_ne!(test_rev_parse(&setup.work_b, "HEAD"), head_before, "HEAD avanza");
        assert_eq!(
            run_git_in(&setup.work_b, &["diff", "--cached", "--name-only"]).unwrap(),
            "initial.txt\nnuovo.txt",
            "lo stage resta quello dell'utente"
        );
        assert_eq!(
            run_git_in(&setup.work_b, &["diff", "--name-only"]).unwrap(),
            "initial.txt",
            "su disco resta la sua versione"
        );
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "su disco\n"
        );
        assert_eq!(run_git_in(&setup.work_b, &["show", ":initial.txt"]).unwrap(), "in stage");
        assert_eq!(run_git_in(&setup.work_b, &["show", ":nuovo.txt"]).unwrap(), "nuovo");
        // Il backup si consuma solo a stato verificato (S11-G2).
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            ""
        );
    }

    /// Se una delle due versioni non si riapplica, la pull torna esattamente
    /// allo stato iniziale: HEAD, diff in stage, diff su disco e contenuti.
    #[tokio::test]
    async fn test_la_pull_in_conflitto_riporta_stage_e_disco_come_prima() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        // Il remoto tocca la stessa riga che qui e' in stage e su disco.
        push_remote_change(&setup, "initial.txt", "dal remoto\n", "remoto");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        fs::write(setup.work_b.join("initial.txt"), "in stage\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "initial.txt"]);
        fs::write(setup.work_b.join("initial.txt"), "su disco\n").unwrap();
        fs::write(setup.work_b.join("nuovo.txt"), "nuovo\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "nuovo.txt"]);
        let head_before = test_rev_parse(&setup.work_b, "HEAD");

        let error = git_sync_repo(path_b_str, "pull-ff".to_string())
            .await
            .expect_err("la riapplicazione confligge");
        assert!(
            error.contains("Pull annullato") || error.contains("Pull cancelled"),
            "messaggio inatteso: {error}"
        );
        assert_eq!(test_rev_parse(&setup.work_b, "HEAD"), head_before, "HEAD torna indietro");
        assert_eq!(
            run_git_in(&setup.work_b, &["diff", "--cached", "--name-only"]).unwrap(),
            "initial.txt\nnuovo.txt"
        );
        assert_eq!(run_git_in(&setup.work_b, &["diff", "--name-only"]).unwrap(), "initial.txt");
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "su disco\n"
        );
        assert_eq!(run_git_in(&setup.work_b, &["show", ":initial.txt"]).unwrap(), "in stage");
        assert_eq!(
            run_git_in(&setup.work_b, &["show", ":nuovo.txt"]).unwrap(),
            "nuovo",
            "il file nuovo in stage resta in stage"
        );
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            "",
            "a stato verificato il backup non resta"
        );
    }

    /// Windows con `core.autocrlf=true`: la versione in stage e quella su
    /// disco restano distinte e il fine riga non diventa una modifica finta.
    #[tokio::test]
    async fn test_la_pull_su_windows_crlf_tiene_stage_e_disco() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        run_git_test_cmd(&setup.work_b, &["config", "core.autocrlf", "true"]);
        run_git_test_cmd(&setup.work_b, &["rm", "-q", "--cached", "-r", "."]);
        run_git_test_cmd(&setup.work_b, &["reset", "--hard", "--quiet"]);
        assert!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap().contains('\r'),
            "il checkout Windows deve produrre CRLF"
        );
        // Il commit remoto tocca un altro file, con le righe LF del repository:
        // la prova riguarda il fine riga locale, non un blob misto.
        push_remote_change(&setup, "remote.txt", "dal remoto\n", "commit remoto");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        fs::write(setup.work_b.join("initial.txt"), "in stage\r\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "initial.txt"]);
        fs::write(setup.work_b.join("initial.txt"), "su disco\r\n").unwrap();
        fs::write(setup.work_b.join("nuovo.txt"), "nuovo\r\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "nuovo.txt"]);

        let res = git_sync_repo(path_b_str, "pull-ff".to_string()).await;
        assert!(res.is_ok(), "pull con CRLF: {res:?}");
        let disk = fs::read_to_string(setup.work_b.join("initial.txt")).unwrap();
        assert_eq!(disk, "su disco\r\n", "il file torna con il fine riga di Windows");
        assert_eq!(
            run_git_in(&setup.work_b, &["diff", "--cached", "--name-only"]).unwrap(),
            "initial.txt\nnuovo.txt"
        );
        assert_eq!(
            run_git_in(&setup.work_b, &["diff", "--numstat"]).unwrap(),
            "1\t1\tinitial.txt",
            "solo la riga cambiata, nessuna conversione raccontata come modifica"
        );
    }

    /// L'accettazione chiede la stessa prova in un worktree di corsia: la pull
    /// gira nella cartella della corsia, indice e disco restano distinti e la
    /// copia principale non si muove.
    #[tokio::test]
    async fn test_la_pull_in_una_corsia_tiene_distinti_stage_e_disco() {
        let setup = setup_test_repos();
        let lane = setup.container.join("lane");
        run_git_test_cmd(
            &setup.work_b,
            &["worktree", "add", "-q", "-b", "lane", lane.to_str().unwrap()],
        );
        run_git_test_cmd(&lane, &["branch", "--set-upstream-to=origin/main", "lane"]);
        let lane_str = lane.to_str().unwrap().to_string();
        let main_before = test_rev_parse(&setup.work_b, "HEAD");
        push_remote_change(&setup, "remote.txt", "dal remoto\n", "commit remoto");
        let head_before = test_rev_parse(&lane, "HEAD");
        fs::write(lane.join("initial.txt"), "in stage\n").unwrap();
        run_git_test_cmd(&lane, &["add", "initial.txt"]);
        fs::write(lane.join("initial.txt"), "su disco\n").unwrap();
        fs::write(lane.join("nuovo.txt"), "nuovo\n").unwrap();
        run_git_test_cmd(&lane, &["add", "nuovo.txt"]);

        let res = git_sync_repo(lane_str, "pull-ff".to_string()).await;
        assert!(res.is_ok(), "pull nella corsia: {res:?}");
        assert_ne!(test_rev_parse(&lane, "HEAD"), head_before, "la corsia avanza");
        assert_eq!(
            run_git_in(&lane, &["diff", "--cached", "--name-only"]).unwrap(),
            "initial.txt\nnuovo.txt"
        );
        assert_eq!(run_git_in(&lane, &["diff", "--name-only"]).unwrap(), "initial.txt");
        assert_eq!(fs::read_to_string(lane.join("initial.txt")).unwrap(), "su disco\n");
        assert_eq!(
            run_git_in(&lane, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            ""
        );
        // La copia principale non e' stata toccata.
        assert_eq!(test_rev_parse(&setup.work_b, "HEAD"), main_before);
        assert_eq!(run_git_in(&setup.work_b, &["status", "--porcelain"]).unwrap(), "");
    }

    /// F1: un link nuovo non tracciato (verso un file e verso una cartella)
    /// non impedisce la pull. Il confronto per tipo di voce lo riconosce,
    /// svuota la cartella e la riapplicazione lo rimette al suo posto.
    #[tokio::test]
    async fn test_la_pull_con_un_symlink_non_tracciato_riesce() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        push_remote_change(&setup, "remote.txt", "dal remoto\n", "commit remoto");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        fs::create_dir_all(setup.work_b.join("cartella")).unwrap();
        fs::write(setup.work_b.join("cartella/x.txt"), "x\n").unwrap();
        let link_file = setup.work_b.join("link-file");
        let link_dir = setup.work_b.join("link-cartella");
        if !make_symlink(Path::new("initial.txt"), &link_file, false) {
            return;
        }
        if !make_symlink(Path::new("cartella"), &link_dir, true) {
            return;
        }
        fs::write(setup.work_b.join("initial.txt"), "lavoro locale\n").unwrap();
        let res = git_sync_repo(path_b_str, "pull-ff".to_string()).await;
        assert!(res.is_ok(), "pull con symlink: {res:?}");
        assert_eq!(link_text(&link_file), "initial.txt", "il link al file e' rimasto");
        assert_eq!(link_text(&link_dir), "cartella", "il link alla cartella e' rimasto");
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "lavoro locale\n"
        );
        assert_eq!(
            fs::read_to_string(setup.work_b.join("remote.txt")).unwrap(),
            "dal remoto\n"
        );
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            ""
        );
    }

    /// F1: con un conflitto la pull torna esattamente allo stato iniziale,
    /// link compresi: il rollback deve rimetterli sul disco.
    #[tokio::test]
    async fn test_la_pull_in_conflitto_ripristina_anche_i_symlink() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        push_remote_change(&setup, "initial.txt", "versione remota\n", "remote edit");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        let link_file = setup.work_b.join("link-file");
        if !make_symlink(Path::new("initial.txt"), &link_file, false) {
            return;
        }
        fs::write(setup.work_b.join("initial.txt"), "modifica locale\n").unwrap();
        let head_before = test_rev_parse(&setup.work_b, "HEAD");
        let error = git_sync_repo(path_b_str, "pull-ff".to_string())
            .await
            .expect_err("la riapplicazione confligge");
        assert!(
            error.contains("Pull annullato") || error.contains("Pull cancelled"),
            "messaggio inatteso: {error}"
        );
        assert_eq!(test_rev_parse(&setup.work_b, "HEAD"), head_before, "HEAD torna indietro");
        assert_eq!(link_text(&link_file), "initial.txt", "il link torna al suo posto");
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "modifica locale\n"
        );
        assert_eq!(run_git_in(&setup.work_b, &["diff", "--name-only"]).unwrap(), "initial.txt");
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            ""
        );
    }

    // ── RV-G11: il messaggio delle modifiche che bloccano ─────────────────

    /// Un file che non si riapplica produce un messaggio localizzato, non il
    /// token `blocked_by_local_changes:` che il frontend non sapeva leggere.
    #[tokio::test]
    async fn test_il_blocco_delle_modifiche_locali_e_localizzato() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        push_remote_change(&setup, "initial.txt", "versione remota\n", "remote edit");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        fs::write(setup.work_b.join("initial.txt"), "modifica locale\n").unwrap();
        let err = git_sync_repo(path_b_str.clone(), "pull-ff".to_string())
            .await
            .expect_err("la riapplicazione confligge");
        assert!(
            !err.starts_with("blocked_by_local_changes:"),
            "token non tradotto: {err}"
        );
        // La lingua del backend e' globale e i test girano in parallelo: si
        // accetta una delle due forme, purche' sia una frase e non il token.
        assert!(
            err.contains("Pull annullato") || err.contains("Pull cancelled"),
            "messaggio non localizzato: {err}"
        );
        assert!(err.contains("initial.txt"), "il file che blocca deve comparire: {err}");
    }

    // ── G1: rete prima della cartella, e cartella occupata ────────────────

    /// Con un agente o un'automazione al lavoro la pull si rifiuta subito e
    /// non tocca niente: nessuna istantanea, nessun riferimento, HEAD e file
    /// come prima.
    #[tokio::test]
    async fn test_la_pull_con_un_turno_in_corso_si_rifiuta() {
        let setup = setup_test_repos();
        push_remote_change(&setup, "remote.txt", "dal remoto\n", "remote commit");
        let head = test_rev_parse(&setup.work_b, "HEAD");
        fs::write(setup.work_b.join("initial.txt"), "lavoro locale\n").unwrap();

        let error = pull_with_snapshot_for_turn(&setup.work_b, false, true)
            .expect_err("la cartella e' occupata");
        assert!(
            error.contains("occupata") || error.contains("busy"),
            "messaggio inatteso: {error}"
        );
        assert_eq!(test_rev_parse(&setup.work_b, "HEAD"), head, "HEAD non si muove");
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "lavoro locale\n",
            "i file non si toccano"
        );
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            "",
            "nessuna istantanea lasciata indietro"
        );
        assert!(!setup.work_b.join("remote.txt").exists());
    }

    /// G1: il fetch e' lento e l'agente scrive durante la rete. La scrittura
    /// resta su disco: la pull non ha ancora toccato la cartella.
    #[tokio::test]
    async fn test_la_pull_fa_la_rete_prima_di_toccare_la_cartella() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        push_remote_change(&setup, "remote.txt", "dal remoto\n", "remote commit");

        // Un trasporto `ext::` che dorme e poi serve davvero il repository:
        // il fetch e' lento ma riesce, senza dipendere dalla rete vera.
        run_git_test_cmd(&setup.work_b, &["config", "protocol.ext.allow", "always"]);
        // Percorso relativo alla copia, come l'origin della fixture: i backslash
        // di un percorso assoluto Windows diventerebbero escape per Git Bash.
        run_git_test_cmd(
            &setup.work_b,
            &["remote", "set-url", "origin", "ext::sh -c sleep% 2;% exec% git-upload-pack% ../remote.git"],
        );

        // La scrittura arriva mentre il fetch dorme, prima dell'istantanea.
        let target = setup.work_b.join("durante.txt");
        let writer = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(500));
            fs::write(&target, "scritto durante il fetch\n").unwrap();
        });
        let res = git_sync_repo(path_b_str, "pull-ff".to_string()).await;
        writer.join().unwrap();

        assert!(res.is_ok(), "pull con remoto lento: {res:?}");
        assert_eq!(
            fs::read_to_string(setup.work_b.join("durante.txt")).unwrap(),
            "scritto durante il fetch\n",
            "la scrittura fatta durante il fetch non si perde"
        );
        assert_eq!(
            fs::read_to_string(setup.work_b.join("remote.txt")).unwrap(),
            "dal remoto\n"
        );
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            ""
        );
    }

    /// D-F4: un file tolto dall'indice con `git rm --cached` (e ignorato) non
    /// si perde in una pull. Prima `read-tree --reset -u` lo sovrascriveva.
    #[tokio::test]
    async fn test_la_pull_si_rifiuta_se_un_file_tracciato_non_e_piu_nell_indice() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        push_remote_change(&setup, "remote.txt", "dal remoto\n", "remote commit");
        run_git_test_cmd(&setup.work_b, &["rm", "-q", "--cached", "initial.txt"]);
        let head = test_rev_parse(&setup.work_b, "HEAD");

        let error = git_sync_repo(path_b_str, "pull-ff".to_string())
            .await
            .expect_err("il file sparirebbe");
        assert!(
            error.contains("indice") || error.contains("index"),
            "messaggio inatteso: {error}"
        );
        assert!(error.contains("initial.txt"), "il file che blocca deve comparire: {error}");
        assert_eq!(test_rev_parse(&setup.work_b, "HEAD"), head, "HEAD non si muove");
        assert_eq!(
            fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(),
            "v1\n",
            "il contenuto sul disco resta"
        );
        assert_eq!(
            run_git_in(&setup.work_b, &["ls-files", "initial.txt"]).unwrap(),
            "",
            "resta fuori dall'indice"
        );
        assert!(!setup.work_b.join("remote.txt").exists());
        assert_eq!(
            run_git_in(&setup.work_b, &["for-each-ref", "refs/studio/pending-restore"]).unwrap(),
            "",
            "il rifiuto non lascia un riferimento da recuperare"
        );
    }

    // ── G2: push con scadenza, e guardia libera prima della rete ──────────

    /// Un remoto che non risponde al push non tiene appeso il comando: la
    /// scadenza di rete lo interrompe.
    #[test]
    fn test_il_push_che_non_risponde_scade() {
        let setup = setup_test_repos();
        run_git_test_cmd(&setup.work_b, &["config", "protocol.ext.allow", "always"]);
        run_git_test_cmd(
            &setup.work_b,
            &["remote", "set-url", "origin", "ext::sh -c sleep% 600"],
        );

        NETWORK_TIMEOUT_OVERRIDE.with(|value| value.set(Some(Duration::from_millis(1500))));
        let error = push_with_network(&setup.work_b).expect_err("il push appeso deve scadere");
        NETWORK_TIMEOUT_OVERRIDE.with(|value| value.set(None));

        assert!(
            error.contains("Push interrotto") || error.contains("Push stopped"),
            "messaggio inatteso: {error}"
        );
    }

    /// G2: durante il push di «Sincronizza» la guardia e' gia' libera, quindi
    /// i giri delle copie non rispondono `busy` per tutta la durata della rete.
    #[cfg(unix)]
    #[tokio::test]
    async fn test_il_push_di_sincronizza_non_tiene_la_guardia() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        // Un commit locale da pubblicare: senza, git non invoca `pre-push`.
        fs::write(setup.work_b.join("locale.txt"), "locale\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "."]);
        run_git_test_cmd(&setup.work_b, &["commit", "-qm", "locale"]);

        // L'hook scrive un marcatore e dorme: il push e' in corso e fermo.
        let marker = setup.container.join("push-started");
        let hook = setup.work_b.join(".git/hooks/pre-push");
        fs::write(
            &hook,
            format!("#!/bin/sh\n: > \"{}\"\nsleep 2\n", marker.display()),
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();

        let sync = tokio::spawn(git_sync_repo(path_b_str.clone(), "sync".to_string()));
        let deadline = Instant::now() + Duration::from_secs(20);
        while !marker.exists() {
            assert!(Instant::now() < deadline, "il push non e' partito");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let guard = crate::github::copies::SyncGuard::try_acquire(&path_b_str).unwrap();
        assert!(guard.is_some(), "la guardia e' ancora presa durante il push");
        drop(guard);

        let result = tokio::time::timeout(Duration::from_secs(30), sync)
            .await
            .expect("sincronizzazione appesa")
            .unwrap();
        assert!(result.is_ok(), "{result:?}");
        let remote_head = String::from_utf8_lossy(
            &run_git_test_cmd(&setup.container.join("remote.git"), &["rev-parse", "main"]).stdout,
        )
        .trim()
        .to_string();
        assert_eq!(
            remote_head,
            test_rev_parse(&setup.work_b, "HEAD"),
            "il commit locale e' arrivato sul remoto"
        );
    }

    /// Dopo un force-push dell'upstream la pull riprende solo i commit locali,
    /// come `git pull --rebase`, anche con `rebase.forkPoint=false`: il
    /// `--fork-point` esplicito evita di rigiocare i commit remoti riscritti.
    #[tokio::test]
    async fn test_la_pull_dopo_un_force_push_riprende_solo_i_commit_locali() {
        let setup = setup_test_repos();
        let path_b_str = setup.work_b.to_str().unwrap().to_string();
        // R1 sul remoto, poi work_b si allinea e crea il suo commit.
        push_remote_change(&setup, "initial.txt", "v2\n", "R1");
        git_sync_repo(path_b_str.clone(), "fetch-background".to_string()).await.unwrap();
        run_git_test_cmd(&setup.work_b, &["merge", "-q", "--ff-only", "origin/main"]);
        fs::write(setup.work_b.join("local.txt"), "locale\n").unwrap();
        run_git_test_cmd(&setup.work_b, &["add", "."]);
        run_git_test_cmd(&setup.work_b, &["commit", "-qm", "L"]);
        // L'altra copia riscrive R1 e forza il push. Con l'impostazione
        // utente spenta, senza il flag la pull rigiocherebbe R1 e
        // confliggerebbe su initial.txt, che qui nessuno ha toccato.
        run_git_test_cmd(&setup.work_b, &["config", "rebase.forkPoint", "false"]);
        fs::write(setup.work_a.join("initial.txt"), "v3\n").unwrap();
        run_git_test_cmd(&setup.work_a, &["commit", "-q", "--amend", "-am", "R1p"]);
        run_git_test_cmd(&setup.work_a, &["push", "-q", "-f", "origin", "main"]);

        let res = git_sync_repo(path_b_str, "pull".to_string()).await;
        assert!(res.is_ok(), "pull dopo force-push: {res:?}");
        assert_eq!(fs::read_to_string(setup.work_b.join("initial.txt")).unwrap(), "v3\n");
        assert_eq!(fs::read_to_string(setup.work_b.join("local.txt")).unwrap(), "locale\n");
        let subjects = run_git_in(&setup.work_b, &["log", "--format=%s", "-3"]).unwrap();
        assert_eq!(subjects.lines().next(), Some("L"), "il commit locale resta sopra");
    }
}
