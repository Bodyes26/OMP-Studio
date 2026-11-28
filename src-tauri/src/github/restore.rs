//! Istantanee di modifiche locali lasciate indietro da una pull interrotta
//! (RV-G4, decisione D3).
//!
//! `pull_with_snapshot` mette da parte le modifiche non committate in un
//! commit temporaneo e svuota la cartella prima di toccare la rete. Prima di
//! quel momento il commit non aveva alcun riferimento: se Studio si chiudeva,
//! andava in crash o la macchina si spegneva durante la pull, il lavoro
//! dell'utente restava raggiungibile solo con `git fsck` e poteva sparire a un
//! `gc`. Da qui il riferimento `refs/studio/pending-restore/<id>`: esiste
//! esattamente mentre la cartella e' svuotata, e sparisce quando il lavoro e'
//! tornato al suo posto.
//!
//! Se una pull non arriva in fondo il riferimento resta: all'avvio (o alla
//! prima operazione sul progetto) `recover` lo riapplica quando la cartella e'
//! pulita, altrimenti lo lascia li' e lo segnala. Non si riapplica mai sopra
//! modifiche nuove dell'utente.
use std::path::Path;
use std::process::Command;

use super::copies::{LocalSnapshot, SyncGuard};

/// Riferimento che tiene vivo il commit dell'istantanea durante la pull.
pub(crate) struct PendingRestore {
    pub reference: String,
}

/// Esito del recupero di un riferimento rimasto da un'istanza precedente.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRestoreReport {
    /// Riferimenti riapplicati nel working tree.
    pub applied: Vec<String>,
    /// Riferimenti rimasti: la cartella ha modifiche proprie o la
    /// riapplicazione confligge, e il lavoro dell'utente non si tocca.
    pub kept: Vec<String>,
    /// Testo da mostrare all'utente quando resta qualcosa da recuperare.
    pub notice: Option<String>,
}

/// Uno o piu' riferimenti rimasti da recuperare.
fn leftovers(dir: &Path) -> Result<Vec<String>, String> {
    let out = Command::new("git")
        .current_dir(dir)
        .args([
            "-c",
            "core.filemode=false",
            "for-each-ref",
            "--format=%(refname)",
            "refs/studio/pending-restore",
        ])
        .env("LC_ALL", "C")
        .env("LANGUAGE", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|error| format!("git for-each-ref: {error}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_owned)
        .collect())
}

/// Scrive il riferimento che tiene vivo il commit dell'istantanea.
///
/// Il nome porta un id casuale: due pull non si sovrascrivono e ogni
/// riferimento rimasto si nomina da solo nel messaggio all'utente.
pub(crate) fn begin(dir: &Path, snapshot: &LocalSnapshot) -> Result<PendingRestore, String> {
    let id = uuid::Uuid::new_v4().simple().to_string();
    let reference = format!("refs/studio/pending-restore/{id}");
    let out = Command::new("git")
        .current_dir(dir)
        .args([
            "-c",
            "core.filemode=false",
            "update-ref",
            &reference,
            &snapshot.commit,
        ])
        .env("LC_ALL", "C")
        .env("LANGUAGE", "C")
        .output()
        .map_err(|error| format!("git update-ref: {error}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(PendingRestore { reference })
}

/// Toglie il riferimento: il lavoro e' tornato al suo posto.
pub(crate) fn clear(dir: &Path, pending: &PendingRestore) -> Result<(), String> {
    let out = Command::new("git")
        .current_dir(dir)
        .args(["-c", "core.filemode=false", "update-ref", "-d", &pending.reference])
        .env("LC_ALL", "C")
        .env("LANGUAGE", "C")
        .output()
        .map_err(|error| format!("git update-ref -d: {error}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

/// Ripristina un riferimento rimasto: riapplica l'istantanea se la cartella e'
/// pulita, altrimenti lo lascia intatto. Restituisce `true` quando il
/// riferimento e' stato consumato.
fn recover_one(dir: &Path, reference: &str) -> Result<bool, String> {
    let commit = run_git(dir, &["rev-parse", "--verify", "-q", reference])?;
    let Some(commit) = commit.filter(|value| !value.is_empty()) else {
        // Riferimento punta a un oggetto sparito: non c'e' niente da salvare.
        let _ = run_git(dir, &["update-ref", "-d", reference]);
        return Ok(true);
    };
    // La base e' il genitore del commit dell'istantanea: `local_snapshot` lo
    // crea con un solo genitore, il commit da cui si e' partiti.
    let base = run_git(dir, &["rev-parse", &format!("{commit}^")])?.unwrap_or_default();
    if base.is_empty() {
        return Ok(false);
    }
    // Caduta a meta' ripristino: la cartella e' gia' esattamente l'istantanea
    // (che quindi e' «sporca» ma nel modo giusto). Si consuma il riferimento
    // senza riapplicare, come fa `receive_snapshot` (A3).
    if super::copies::worktree_matches(dir, &commit).unwrap_or(false) {
        clear(dir, &PendingRestore { reference: reference.to_owned() })?;
        return Ok(true);
    }
    // Cartella con modifiche proprie: non si riapplica niente sopra il lavoro
    // dell'utente. La decisione D3 chiede esattamente questo.
    if !run_git(dir, &["status", "--porcelain=v1", "-z", "--untracked-files=all"])?
        .unwrap_or_default()
        .is_empty()
    {
        return Ok(false);
    }
    let snapshot = LocalSnapshot { commit, base };
    match super::copies::reapply_local_snapshot(dir, &snapshot) {
        Ok(()) => {
            clear(
                dir,
                &PendingRestore { reference: reference.to_owned() },
            )?;
            Ok(true)
        }
        // Conflitto o errore: il riferimento resta, il lavoro non si perde e
        // l'utente lo vede nel messaggio.
        Err(_) => Ok(false),
    }
}

fn run_git(dir: &Path, args: &[&str]) -> Result<Option<String>, String> {
    let out = Command::new("git")
        .current_dir(dir)
        .args(["-c", "core.filemode=false"])
        .args(args)
        .env("LC_ALL", "C")
        .env("LANGUAGE", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .output()
        .map_err(|error| format!("git {}: {error}", args.join(" ")))?;
    if !out.status.success() {
        return Ok(None);
    }
    Ok(Some(String::from_utf8_lossy(&out.stdout).trim().to_string()))
}

/// Recupera i riferimenti rimasti da un'istanza precedente. Va chiamata
/// all'avvio per ogni progetto aperto (e comunque prima di una pull), sotto la
/// guardia del repository.
pub(crate) fn recover(dir: &Path) -> Result<PendingRestoreReport, String> {
    let mut report = PendingRestoreReport { applied: Vec::new(), kept: Vec::new(), notice: None };
    for reference in leftovers(dir)? {
        if recover_one(dir, &reference)? {
            report.applied.push(reference);
        } else {
            report.kept.push(reference);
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

/// Comando per la finestra: recupera le istantanee rimaste di un progetto.
/// La chiama l'avvio della finestra per ogni progetto aperto (D3).
#[tauri::command]
pub async fn git_recover_pending_restore(
    project_path: String,
) -> Result<PendingRestoreReport, String> {
    tokio::task::spawn_blocking(move || {
        let dir = std::path::PathBuf::from(&project_path);
        if !dir.join(".git").exists() && !dir.join("HEAD").exists() {
            return Ok(PendingRestoreReport { applied: Vec::new(), kept: Vec::new(), notice: None });
        }
        let Some(_guard) = SyncGuard::try_acquire(&project_path)? else {
            // Un'altra operazione tiene il repository: riprova piu' tardi.
            return Ok(PendingRestoreReport { applied: Vec::new(), kept: Vec::new(), notice: None });
        };
        recover(&dir)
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
        fn run(&self, args: &[&str]) -> String {
            let out = Command::new("git")
                .current_dir(&self.0)
                .args(args)
                .env("GIT_AUTHOR_NAME", "OMP Studio")
                .env("GIT_AUTHOR_EMAIL", "studio@omp.local")
                .env("GIT_COMMITTER_NAME", "OMP Studio")
                .env("GIT_COMMITTER_EMAIL", "studio@omp.local")
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "git {args:?}: {}",
                String::from_utf8_lossy(&out.stderr)
            );
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        }
        fn write(&self, file: &str, content: &str) {
            std::fs::write(self.0.join(file), content).unwrap();
        }
        fn head(&self) -> String {
            self.run(&["rev-parse", "HEAD"])
        }
    }
    impl Drop for TempRepo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Il riferimento nasce con la pull e sparisce a ripristino riuscito: il
    /// difetto di RV-G4 era un commit senza alcun riferimento.
    #[test]
    fn il_riferimento_nasce_e_sparisce_col_ripristino() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "base"]);
        repo.write("a.txt", "modificato\n");
        let snapshot = super::super::copies::local_snapshot(&repo.0)
            .unwrap()
            .expect("la cartella e' sporca");
        let pending = begin(&repo.0, &snapshot).unwrap();
        assert_eq!(leftovers(&repo.0).unwrap(), vec![pending.reference.clone()]);
        assert_eq!(
            repo.run(&["rev-parse", "--verify", &pending.reference]),
            snapshot.commit
        );
        // Il commento del riferimento sopravvive a un riavvio: e' nel ref.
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
        assert_eq!(repo.run(&["status", "--porcelain"]), "", "cartella vuota");

        let report = recover(&repo.0).unwrap();
        assert_eq!(report.applied, vec![pending.reference]);
        assert_eq!(repo.run(&["status", "--porcelain"]), "M a.txt");
        // La modifica c'e', nella forma del fine riga configurato.
        let disk = std::fs::read_to_string(repo.0.join("a.txt")).unwrap();
        assert!(disk.contains("due cambiato"), "{disk:?}");
        let diff = repo.run(&["diff", "--numstat"]);
        assert_eq!(diff, "1\t1\ta.txt", "il diff tocca piu' righe: {diff}");
    }

    /// Cartella con modifiche nuove: non si riapplica niente, il riferimento
    /// resta e l'utente lo vede.
    #[test]
    fn una_cartella_con_modifiche_proprie_non_viene_toccata() {
        let repo = TempRepo::new();
        repo.write("a.txt", "a\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "base"]);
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
        repo.write("a.txt", "a\n");
        repo.run(&["add", "-A"]);
        repo.run(&["commit", "-q", "-m", "base"]);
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
}
