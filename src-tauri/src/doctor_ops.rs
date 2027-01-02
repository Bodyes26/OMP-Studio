//! Studio Doctor — Autodiagnostica dell'ambiente e dei provider AI.
//!
//! Esegue un checkup in tempo reale di tutti i prerequisiti operativi di Studio:
//! 1. Eseguibile `omp` (PATH, percorso assoluto, versione, compatibilita' RPC-UI).
//! 2. Shell e Git (Git Bash su Windows, versione di git, stato del repository aperto).
//! 3. Terminale nativo (ConPTY su Windows, POSIX openpty su macOS/Linux).
//! 4. Database locali SQLite (lettura non distruttiva con `PRAGMA query_only = ON`).
//! 5. Connettivita' e stato di autenticazione dei provider AI configurati.

use portable_pty::{native_pty_system, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
#[cfg(target_os = "windows")]
use std::path::PathBuf;
use std::process::Command;
use std::time::Instant;
use tauri::command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorItemDto {
    pub id: String,
    pub category: String, // "omp", "shell_git", "pty", "sqlite", "providers", "permissions"
    pub name: String,
    pub status: String, // "ok", "warn", "error"
    pub value: String,
    pub recommendation: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfoDto {
    pub os: String,
    pub arch: String,
    pub os_version: String,
    /// Versione del sistema come la conosce chi lo usa (`27.3` su macOS).
    pub product_version: Option<String>,
    pub studio_version: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorReportDto {
    pub system: SystemInfoDto,
    pub items: Vec<DoctorItemDto>,
    pub overall_status: String, // "ok", "warn", "error"
    pub elapsed_ms: u64,
    pub markdown_report: String,
}

/// Sostituisce i percorsi personali dell'utente con placeholder per rendere
/// il report condivisibile in sicurezza su issue o chat pubbliche.
pub fn anonymize_text(text: &str) -> String {
    let mut clean = text.to_string();

    let user_home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    if !user_home.is_empty() {
        clean = clean.replace(&user_home, "~");
        let forward_home = user_home.replace('\\', "/");
        clean = clean.replace(&forward_home, "~");
    }

    let username = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_default();
    if !username.is_empty() && username.len() > 2 {
        clean = clean.replace(&format!("/{}", username), "/<USER>");
        clean = clean.replace(&format!("\\{}", username), "\\<USER>");
    }

    clean
}

fn get_os_version() -> String {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("cmd.exe");
        cmd.args(["/c", "ver"]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(output) = cmd.output() {
            let out = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !out.is_empty() {
                return out;
            }
        }
        crate::tr!(
            "Windows (versione non determinata)",
            "Windows (version not determined)"
        )
        .to_string()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = Command::new("uname");
        cmd.args(["-srm"]);
        if let Ok(output) = cmd.output() {
            let out = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !out.is_empty() {
                return out;
            }
        }
        std::env::consts::OS.to_string()
    }
}

/// `sw_vers -productVersion`: `uname` direbbe la versione di Darwin.
fn get_product_version() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("/usr/bin/sw_vers")
            .arg("-productVersion")
            .output()
            .ok()?;
        let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
        (!version.is_empty()).then_some(version)
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

/// Permessi di macOS nel referto: un consigliato mancante e' un avviso.
fn permission_items() -> Vec<DoctorItemDto> {
    use crate::mac_permissions::PermissionState;
    crate::mac_permissions::read_permissions()
        .into_iter()
        .map(|permission| {
            let name = match permission.id {
                "screen" => crate::tr!("Registrazione schermo", "Screen Recording"),
                "disk" => crate::tr!("Accesso completo al disco", "Full Disk Access"),
                "accessibility" => crate::tr!("Accessibilità", "Accessibility"),
                "microphone" => crate::tr!("Microfono", "Microphone"),
                "notifications" => crate::tr!("Notifiche", "Notifications"),
                _ => crate::tr!("Rete locale", "Local network"),
            };
            let value = match permission.state {
                PermissionState::Granted => crate::tr!("Attivo", "On"),
                PermissionState::Denied => crate::tr!("Non attivo", "Off"),
                PermissionState::Ask => crate::tr!("Non ancora chiesto", "Not asked yet"),
                PermissionState::Unknown => {
                    crate::tr!("macOS non lo comunica", "macOS does not say")
                }
            };
            let missing = permission.state == PermissionState::Denied
                && matches!(permission.id, "screen" | "disk");
            DoctorItemDto {
                id: format!("permission_{}", permission.id),
                category: "permissions".to_string(),
                name: name.to_string(),
                status: if missing { "warn" } else { "ok" }.to_string(),
                value: value.to_string(),
                recommendation: None,
            }
        })
        .collect()
}

/// Controlli eseguibile `omp` (PATH, percorso assoluto, versione, RPC).
fn check_omp_items() -> Vec<DoctorItemDto> {
    let mut items = Vec::new();
    let omp_path_opt = crate::setup::omp_binary_if_present();

    match omp_path_opt {
        Some(path) => {
            let path_str = path.to_string_lossy().to_string();
            items.push(DoctorItemDto {
                id: "omp_binary".to_string(),
                category: "omp".to_string(),
                name: crate::tr!("Eseguibile omp", "omp executable").to_string(),
                status: "ok".to_string(),
                value: anonymize_text(&path_str),
                recommendation: None,
            });

            let version = crate::setup::read_omp_version(&path);
            let has_valid_version = version.is_some();
            let version_label = version.unwrap_or_else(|| {
                crate::tr!("Sconosciuta", "Unknown").to_string()
            });

            items.push(DoctorItemDto {
                id: "omp_version".to_string(),
                category: "omp".to_string(),
                name: crate::tr!("Versione omp", "omp version").to_string(),
                status: if has_valid_version {
                    "ok".to_string()
                } else {
                    "warn".to_string()
                },
                value: version_label,
                recommendation: if has_valid_version {
                    None
                } else {
                    Some(
                        crate::tr!(
                            "Verifica che il binario omp risponda correttamente a `omp --version`",
                            "Check that the omp binary answers correctly to `omp --version`"
                        )
                        .to_string(),
                    )
                },
            });

            let rpc_compat = test_omp_rpc_support(&path);
            items.push(DoctorItemDto {
                id: "omp_rpc".to_string(),
                category: "omp".to_string(),
                name: crate::tr!("Protocollo RPC-UI", "RPC-UI protocol").to_string(),
                status: if rpc_compat.0 {
                    "ok".to_string()
                } else {
                    "error".to_string()
                },
                value: rpc_compat.1,
                recommendation: if rpc_compat.0 {
                    None
                } else {
                    Some(
                        crate::tr!(
                            "Aggiorna omp a una versione compatibile con la modalita' `--mode rpc-ui`",
                            "Update omp to a version compatible with the `--mode rpc-ui` mode"
                        )
                        .to_string(),
                    )
                },
            });
        }
        None => {
            items.push(DoctorItemDto {
                id: "omp_binary".to_string(),
                category: "omp".to_string(),
                name: crate::tr!("Eseguibile omp", "omp executable").to_string(),
                status: "error".to_string(),
                value: crate::tr!("Non trovato nel PATH di sistema", "Not found in the system PATH")
                    .to_string(),
                recommendation: Some(
                    crate::tr!(
                        "Installa omp eseguendo `npm install -g @oh-my-pi/pi-coding-agent` o aggiungilo al PATH",
                        "Install omp by running `npm install -g @oh-my-pi/pi-coding-agent` or add it to the PATH"
                    )
                    .to_string(),
                ),
            });
            items.push(DoctorItemDto {
                id: "omp_version".to_string(),
                category: "omp".to_string(),
                name: crate::tr!("Versione omp", "omp version").to_string(),
                status: "error".to_string(),
                value: crate::tr!(
                    "Non rilevabile (eseguibile assente)",
                    "Not detectable (executable missing)"
                )
                .to_string(),
                recommendation: Some(
                    crate::tr!(
                        "Installare omp per rilevare la versione",
                        "Install omp to detect the version"
                    )
                    .to_string(),
                ),
            });
            items.push(DoctorItemDto {
                id: "omp_rpc".to_string(),
                category: "omp".to_string(),
                name: crate::tr!("Protocollo RPC-UI", "RPC-UI protocol").to_string(),
                status: "error".to_string(),
                value: crate::tr!("Non disponibile", "Not available").to_string(),
                recommendation: Some(
                    crate::tr!(
                        "Installare omp per abilitare il runtime delle sessioni",
                        "Install omp to enable the session runtime"
                    )
                    .to_string(),
                ),
            });
        }
    }

    items
}

fn test_omp_rpc_support(binary: &Path) -> (bool, String) {
    let ext = binary.extension().and_then(|e| e.to_str()).unwrap_or("");
    let mut cmd = if cfg!(target_os = "windows")
        && (ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
    {
        let mut c = Command::new("cmd.exe");
        c.args(["/c", &binary.to_string_lossy(), "--help"]);
        c
    } else {
        let mut c = Command::new(binary);
        c.arg("--help");
        c
    };

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(out) => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            // omp espone --mode rpc-ui o la modalita rpc
            if combined.contains("--mode") || combined.contains("rpc") {
                (
                    true,
                    crate::tr!(
                        "Supportato (interfaccia stdio NDJSON conforme)",
                        "Supported (conforming stdio NDJSON interface)"
                    )
                    .to_string(),
                )
            } else {
                (
                    false,
                    crate::tr!(
                        "Flag `--mode rpc-ui` non rilevato nell'output di aiuto",
                        "Flag `--mode rpc-ui` not found in the help output"
                    )
                    .to_string(),
                )
            }
        }
        Err(err) => (
            false,
            crate::tr!(
                format!("Errore invocazione test RPC: {}", err),
                format!("RPC test invocation error: {}", err)
            ),
        ),
    }
}

/// Versione minima di git per l'integrazione delle corsie: usa
/// `git merge-tree --write-tree`, introdotto in Git 2.38.
const LANES_MIN_GIT: (u32, u32) = (2, 38);

/// Estrae (major, minor) da `git --version` ("git version 2.43.0.windows.1").
fn parse_git_version(raw: &str) -> Option<(u32, u32)> {
    let version = raw.trim().strip_prefix("git version ")?.trim();
    let mut parts = version.split('.');
    let major = parts.next()?.trim().parse().ok()?;
    let minor_raw = parts.next()?;
    let digits: String = minor_raw
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    let minor = digits.parse().ok()?;
    Some((major, minor))
}

/// Controllo "Integrazione corsie": senza Git 2.38+ l'integrazione di una corsia
/// fallisce solo al momento del merge, meglio saperlo prima.
fn lanes_git_item(git_version_output: Option<&str>) -> DoctorItemDto {
    let required = format!("{}.{}", LANES_MIN_GIT.0, LANES_MIN_GIT.1);
    let (status, value, recommendation) = match git_version_output {
        None => (
            "warn",
            crate::tr!(
                format!("Non disponibile: richiede Git {required}+"),
                format!("Not available: requires Git {required}+")
            ),
            Some(crate::tr!(
                format!("Installa Git {required} o successivo per integrare le corsie"),
                format!("Install Git {required} or later to merge lanes")
            )),
        ),
        Some(raw) => match parse_git_version(raw) {
            Some(found) if found >= LANES_MIN_GIT => (
                "ok",
                crate::tr!(
                    format!("Supportata (Git {}.{})", found.0, found.1),
                    format!("Supported (Git {}.{})", found.0, found.1)
                ),
                None,
            ),
            Some(found) => (
                "warn",
                crate::tr!(
                    format!(
                        "Richiede Git {required}+ (rilevato {}.{})",
                        found.0, found.1
                    ),
                    format!(
                        "Requires Git {required}+ (found {}.{})",
                        found.0, found.1
                    )
                ),
                Some(crate::tr!(
                    format!(
                        "Aggiorna Git ad almeno la versione {required}: l'integrazione delle corsie usa `git merge-tree --write-tree`"
                    ),
                    format!(
                        "Update Git to at least version {required}: lane merging uses `git merge-tree --write-tree`"
                    )
                )),
            ),
            None => (
                "warn",
                crate::tr!(
                    format!("Versione di Git non riconosciuta: richiede Git {required}+"),
                    format!("Unrecognized Git version: requires Git {required}+")
                ),
                Some(crate::tr!(
                    format!("Verifica che `git --version` riporti almeno {required}"),
                    format!("Check that `git --version` reports at least {required}")
                )),
            ),
        },
    };
    DoctorItemDto {
        id: "git_lanes_merge".to_string(),
        category: "shell_git".to_string(),
        name: crate::tr!("Integrazione corsie", "Lane merging").to_string(),
        status: status.to_string(),
        value,
        recommendation,
    }
}

/// Controlli Shell e Git.
fn check_shell_and_git_items(project_path: Option<&str>) -> Vec<DoctorItemDto> {
    let mut items = Vec::new();

    let mut git_cmd = Command::new("git");
    git_cmd.arg("--version");
    crate::git_env::sanitize(&mut git_cmd);

    match git_cmd.output() {
        Ok(output) if output.status.success() => {
            let ver = String::from_utf8_lossy(&output.stdout).trim().to_string();
            items.push(DoctorItemDto {
                id: "git_version".to_string(),
                category: "shell_git".to_string(),
                name: "Git CLI".to_string(),
                status: "ok".to_string(),
                value: ver.clone(),
                recommendation: None,
            });
            items.push(lanes_git_item(Some(&ver)));
        }
        Ok(_) | Err(_) => {
            items.push(DoctorItemDto {
                id: "git_version".to_string(),
                category: "shell_git".to_string(),
                name: "Git CLI".to_string(),
                status: "error".to_string(),
                value: crate::tr!("Non trovato o non funzionante", "Not found or not working")
                    .to_string(),
                recommendation: Some(
                    crate::tr!(
                        "Installa Git e assicurati che sia disponibile nel PATH",
                        "Install Git and make sure it is available in the PATH"
                    )
                    .to_string(),
                ),
            });
            items.push(lanes_git_item(None));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let bash_paths = [
            PathBuf::from(r"C:\Program Files\Git\bin\bash.exe"),
            PathBuf::from(r"C:\Program Files (x86)\Git\bin\bash.exe"),
        ];

        let mut found_bash = None;
        for candidate in &bash_paths {
            if candidate.exists() {
                found_bash = Some(candidate.clone());
                break;
            }
        }

        if found_bash.is_none() {
            let mut where_cmd = Command::new("where.exe");
            where_cmd.arg("bash.exe");
            where_cmd.creation_flags(CREATE_NO_WINDOW);
            if let Ok(out) = where_cmd.output() {
                if out.status.success() {
                    let text = String::from_utf8_lossy(&out.stdout);
                    if let Some(first) = text.lines().next().map(|l| l.trim()) {
                        if !first.is_empty() {
                            found_bash = Some(PathBuf::from(first));
                        }
                    }
                }
            }
        }

        match found_bash {
            Some(p) => {
                items.push(DoctorItemDto {
                    id: "shell_bash".to_string(),
                    category: "shell_git".to_string(),
                    name: "Git Bash (bash.exe)".to_string(),
                    status: "ok".to_string(),
                    value: anonymize_text(&p.to_string_lossy()),
                    recommendation: None,
                });
            }
            None => {
                items.push(DoctorItemDto {
                    id: "shell_bash".to_string(),
                    category: "shell_git".to_string(),
                    name: "Git Bash (bash.exe)".to_string(),
                    status: "warn".to_string(),
                    value: crate::tr!(
                        "Non rilevato nei percorsi standard",
                        "Not found in the standard paths"
                    )
                    .to_string(),
                    recommendation: Some(
                        crate::tr!(
                            "Installa Git for Windows con i componenti bash per consentire l'esecuzione degli script agent",
                            "Install Git for Windows with the bash components to run agent scripts"
                        )
                        .to_string(),
                    ),
                });
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut sh_cmd = Command::new("which");
        sh_cmd.arg("bash");
        match sh_cmd.output() {
            Ok(out) if out.status.success() => {
                let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
                items.push(DoctorItemDto {
                    id: "shell_bash".to_string(),
                    category: "shell_git".to_string(),
                    name: "Shell Bash".to_string(),
                    status: "ok".to_string(),
                    value: p,
                    recommendation: None,
                });
            }
            _ => {
                items.push(DoctorItemDto {
                    id: "shell_bash".to_string(),
                    category: "shell_git".to_string(),
                    name: "Shell Bash".to_string(),
                    status: "warn".to_string(),
                    value: crate::tr!("bash non rilevata in PATH", "bash not found in PATH")
                        .to_string(),
                    recommendation: Some(
                        crate::tr!(
                            "Verifica che /bin/bash sia installata e accessibile",
                            "Check that /bin/bash is installed and accessible"
                        )
                        .to_string(),
                    ),
                });
            }
        }
    }

    if let Some(raw_path) = project_path.filter(|p| !p.trim().is_empty()) {
        let repo_dir = Path::new(raw_path);
        if repo_dir.exists() {
            let mut is_repo_cmd = Command::new("git");
            is_repo_cmd.current_dir(repo_dir);
            is_repo_cmd.args(["rev-parse", "--is-inside-work-tree"]);
            crate::git_env::sanitize(&mut is_repo_cmd);

            match is_repo_cmd.output() {
                // Il solo codice d'uscita non basta: `rev-parse
                // --is-inside-work-tree` esce con 0 anche in un repository nudo,
                // stampando `false`. Guardando solo il successo, un bare repo
                // arrivava al `git status` sotto, che falliva con «this
                // operation must be run in a work tree»: il conteggio restava 0
                // e la voce diceva «working tree pulito» invece di segnalare che
                // non e' una cartella di lavoro. Stessa forma di
                // `projects::is_git_worktree`.
                Ok(out) if out.status.success() && out.stdout.trim_ascii() == b"true" => {
                    let mut branch_cmd = Command::new("git");
                    branch_cmd.current_dir(repo_dir);
                    branch_cmd.args(["rev-parse", "--abbrev-ref", "HEAD"]);
                    crate::git_env::sanitize(&mut branch_cmd);

                    let branch_name = branch_cmd
                        .output()
                        .ok()
                        .map(|b| String::from_utf8_lossy(&b.stdout).trim().to_string())
                        .unwrap_or_else(|| "HEAD".to_string());

                    let mut status_cmd = Command::new("git");
                    status_cmd.current_dir(repo_dir);
                    status_cmd.args(["status", "--porcelain"]);
                    crate::git_env::sanitize(&mut status_cmd);

                    // Un `git status` fallito non e' «zero modifiche»: senza il
                    // filtro sul codice d'uscita un errore di git (indice
                    // bloccato, cartella non piu' raggiungibile) diventava
                    // «working tree pulito».
                    let mod_count = status_cmd
                        .output()
                        .ok()
                        .filter(|s| s.status.success())
                        .map(|s| {
                            String::from_utf8_lossy(&s.stdout)
                                .lines()
                                .filter(|l| !l.trim().is_empty())
                                .count()
                        })
                        .unwrap_or(0);

                    let desc = if mod_count == 0 {
                        crate::tr!(
                            format!("Ramo `{}` · working tree pulito", branch_name),
                            format!("Branch `{}` · clean working tree", branch_name)
                        )
                    } else {
                        crate::tr!(
                            format!(
                                "Ramo `{}` · {} file modificati non committati",
                                branch_name, mod_count
                            ),
                            format!(
                                "Branch `{}` · {} uncommitted modified files",
                                branch_name, mod_count
                            )
                        )
                    };

                    items.push(DoctorItemDto {
                        id: "git_repo_status".to_string(),
                        category: "shell_git".to_string(),
                        name: crate::tr!("Repository aperto", "Open repository").to_string(),
                        status: "ok".to_string(),
                        value: desc,
                        recommendation: None,
                    });
                }
                _ => {
                    items.push(DoctorItemDto {
                        id: "git_repo_status".to_string(),
                        category: "shell_git".to_string(),
                        name: crate::tr!("Repository aperto", "Open repository").to_string(),
                        status: "warn".to_string(),
                        value: crate::tr!(
                            "La cartella attiva non è un repository Git",
                            "The active folder is not a Git repository"
                        )
                        .to_string(),
                        recommendation: Some(
                            crate::tr!(
                                "Inizializza un repository con `git init` se desideri il tracciamento",
                                "Initialize a repository with `git init` if you want tracking"
                            )
                            .to_string(),
                        ),
                    });
                }
            }
        }
    } else {
        items.push(DoctorItemDto {
            id: "git_repo_status".to_string(),
            category: "shell_git".to_string(),
            name: crate::tr!("Repository aperto", "Open repository").to_string(),
            status: "ok".to_string(),
            value: crate::tr!(
                "Nessun progetto aperto in primo piano",
                "No project open in the foreground"
            )
            .to_string(),
            recommendation: None,
        });
    }

    items
}

/// Controlli Terminale Nativo (ConPTY / POSIX).
fn check_pty_backend() -> DoctorItemDto {
    let pty_system = native_pty_system();
    let res = pty_system.openpty(PtySize {
        rows: 24,
        cols: 80,
        pixel_width: 0,
        pixel_height: 0,
    });

    match res {
        Ok(_pair) => {
            #[cfg(target_os = "windows")]
            let backend_name = crate::tr!(
                "ConPTY operativo (backend pseudo-terminale nativo Windows)",
                "ConPTY working (native Windows pseudo-terminal backend)"
            );
            #[cfg(not(target_os = "windows"))]
            let backend_name = crate::tr!(
                "POSIX openpty operativo (backend Unix PTY)",
                "POSIX openpty working (Unix PTY backend)"
            );

            DoctorItemDto {
                id: "pty_backend".to_string(),
                category: "pty".to_string(),
                name: crate::tr!(
                    "Backend Terminale Nativo (PTY)",
                    "Native Terminal Backend (PTY)"
                )
                .to_string(),
                status: "ok".to_string(),
                value: backend_name.to_string(),
                recommendation: None,
            }
        }
        Err(err) => {
            #[cfg(target_os = "windows")]
            let rec = crate::tr!(
                "Verifica che il sistema supporti ConPTY (Windows 10 versione 1809 o successiva)",
                "Check that the system supports ConPTY (Windows 10 version 1809 or later)"
            );
            #[cfg(not(target_os = "windows"))]
            let rec = crate::tr!(
                "Verifica i permessi sui descrittori pseudo-terminale (/dev/pts)",
                "Check the permissions on the pseudo-terminal descriptors (/dev/pts)"
            );

            DoctorItemDto {
                id: "pty_backend".to_string(),
                category: "pty".to_string(),
                name: crate::tr!(
                    "Backend Terminale Nativo (PTY)",
                    "Native Terminal Backend (PTY)"
                )
                .to_string(),
                status: "error".to_string(),
                value: crate::tr!(
                    format!("Inizializzazione PTY fallita: {}", err),
                    format!("PTY initialization failed: {}", err)
                ),
                recommendation: Some(rec.to_string()),
            }
        }
    }
}

/// Helper per verificare l'integrita' e la lettura di un database SQLite con PRAGMA query_only = ON.
fn test_sqlite_db_read(db_name: &str, title: &str) -> DoctorItemDto {
    let db_path_opt = crate::omp_ops::open_readonly_db(db_name);

    match db_path_opt {
        Ok(conn) => {
            let query_only_active: Result<bool, _> =
                conn.query_row("PRAGMA query_only;", [], |row| row.get(0));

            let is_query_only = query_only_active.unwrap_or(false);

            let table_count: Result<i64, _> = conn.query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table';",
                [],
                |row| row.get(0),
            );

            if !is_query_only {
                DoctorItemDto {
                    id: format!("sqlite_{}", db_name.replace('.', "_")),
                    category: "sqlite".to_string(),
                    name: title.to_string(),
                    status: "warn".to_string(),
                    value: crate::tr!(
                        "Aperto ma PRAGMA query_only non attivo",
                        "Open but PRAGMA query_only is not active"
                    )
                    .to_string(),
                    recommendation: Some(
                        crate::tr!(
                            "Assicurarsi che la connessione al DB imponga la sola lettura",
                            "Make sure the DB connection enforces read-only access"
                        )
                        .to_string(),
                    ),
                }
            } else {
                let tables = table_count.unwrap_or(0);
                DoctorItemDto {
                    id: format!("sqlite_{}", db_name.replace('.', "_")),
                    category: "sqlite".to_string(),
                    name: title.to_string(),
                    status: "ok".to_string(),
                    value: crate::tr!(
                        format!(
                            "Integrità verificata · PRAGMA query_only = ON ({} tabelle)",
                            tables
                        ),
                        format!(
                            "Integrity verified · PRAGMA query_only = ON ({} tables)",
                            tables
                        )
                    ),
                    recommendation: None,
                }
            }
        }
        Err(err) => {
            // Se il file non esiste ancora, non e' un errore critico per history o stats.
            // Il confronto copre entrambe le lingue: il messaggio arriva da
            // `open_readonly_db`, che risponde nella lingua dell'interfaccia.
            if err.contains("non esiste") || err.contains("does not exist") {
                DoctorItemDto {
                    id: format!("sqlite_{}", db_name.replace('.', "_")),
                    category: "sqlite".to_string(),
                    name: title.to_string(),
                    status: "ok".to_string(),
                    value: crate::tr!(
                        "Non ancora creato (verrà inizializzato automaticamente da omp)",
                        "Not created yet (omp initializes it automatically)"
                    )
                    .to_string(),
                    recommendation: None,
                }
            } else {
                DoctorItemDto {
                    id: format!("sqlite_{}", db_name.replace('.', "_")),
                    category: "sqlite".to_string(),
                    name: title.to_string(),
                    status: "error".to_string(),
                    value: crate::tr!(
                        format!("Errore apertura: {}", anonymize_text(&err)),
                        format!("Opening error: {}", anonymize_text(&err))
                    ),
                    recommendation: Some(crate::tr!(
                        format!("Verifica i permessi o l'integrità del file {}", db_name),
                        format!("Check the permissions or the integrity of the file {}", db_name)
                    )),
                }
            }
        }
    }
}

/// Controlli Database Locali SQLite.
fn check_sqlite_items() -> Vec<DoctorItemDto> {
    vec![
        test_sqlite_db_read(
            "history.db",
            crate::tr!(
                "Database Cronologia (history.db)",
                "History database (history.db)"
            ),
        ),
        test_sqlite_db_read(
            "stats.db",
            crate::tr!(
                "Database Statistiche (stats.db)",
                "Statistics database (stats.db)"
            ),
        ),
        test_sqlite_db_read(
            "agent.db",
            crate::tr!(
                "Database Agente & Credenziali (agent.db)",
                "Agent & Credentials database (agent.db)"
            ),
        ),
    ]
}

/// Endpoint noto di un provider integrato per il test rapido di connettivita'.
/// None per i provider sconosciuti: pingare un endpoint a caso (prima
/// api.openai.com) diceva "raggiungibile" per provider che non lo erano affatto.
fn known_provider_endpoint(provider_id: &str) -> Option<&'static str> {
    Some(match provider_id {
        "anthropic" => "https://api.anthropic.com",
        "openai" | "openai-codex" => "https://api.openai.com",
        "google" | "google-antigravity" => "https://generativelanguage.googleapis.com",
        "openrouter" => "https://openrouter.ai",
        "groq" => "https://api.groq.com",
        "mistral" => "https://api.mistral.ai",
        "perplexity" => "https://api.perplexity.ai",
        "cerebras" => "https://api.cerebras.ai",
        "xai" => "https://api.x.ai",
        "tavily" => "https://api.tavily.com",
        "ollama-cloud" => "https://ollama.com",
        "ollama" => "http://127.0.0.1:11434",
        "llama.cpp" => "http://127.0.0.1:8080",
        "lm-studio" => "http://127.0.0.1:1234",
        _ => return None,
    })
}

/// Dove verificare la connettivita' di un provider.
#[derive(Debug, Clone, PartialEq, Eq)]
enum ProviderEndpoint {
    /// URL da pingare.
    Url(String),
    /// Provider personalizzato senza `baseUrl` valida nella config modelli di omp.
    MissingBaseUrl,
    /// Provider integrato che Studio non sa dove raggiungere.
    Unknown,
}

/// La `baseUrl` dichiarata in models.yml/models.json ha la precedenza (anche su un
/// provider integrato ridefinito); poi l'endpoint noto; altrimenti non verificabile.
fn resolve_provider_endpoint(
    provider_id: &str,
    custom: &std::collections::HashMap<String, crate::models_ops::CustomProviderDef>,
) -> ProviderEndpoint {
    if let Some(def) = custom.get(provider_id) {
        let base = def.base_url.trim();
        if base.starts_with("http://") || base.starts_with("https://") {
            return ProviderEndpoint::Url(base.to_string());
        }
        if let Some(known) = known_provider_endpoint(provider_id) {
            return ProviderEndpoint::Url(known.to_string());
        }
        return ProviderEndpoint::MissingBaseUrl;
    }
    match known_provider_endpoint(provider_id) {
        Some(known) => ProviderEndpoint::Url(known.to_string()),
        None => ProviderEndpoint::Unknown,
    }
}

/// Esito del ping: il Doctor non invia credenziali, quindi anche un 2xx dice solo
/// che l'endpoint risponde. Un 401/403 in particolare NON e' un'autenticazione
/// riuscita: e' il server che rifiuta una richiesta anonima.
fn reachability_status_and_label(http_status: Option<u16>) -> (&'static str, &'static str) {
    match http_status {
        Some(code) if code >= 500 => (
            "warn",
            crate::tr!(
                "Raggiungibile, ma il server risponde con un errore",
                "Reachable, but the server answers with an error"
            ),
        ),
        _ => ("ok", crate::tr!("Raggiungibile", "Reachable")),
    }
}

/// Esito di un ping: latenza e codice HTTP, oppure l'errore di rete.
struct PingResult {
    reachable: bool,
    latency_ms: u128,
    http_status: Option<u16>,
    detail: String,
}

/// Esegue un ping HTTP rapido (HEAD o GET) con timeout stretto (1.5s).
async fn ping_endpoint(client: &reqwest::Client, url: &str) -> PingResult {
    let start = Instant::now();
    let head_res = client.head(url).send().await;

    let response = match head_res {
        Ok(resp) => Ok(resp),
        // Riprova con un GET leggero se HEAD e' rifiutato da alcuni provider
        Err(_) => client.get(url).send().await,
    };
    let latency_ms = start.elapsed().as_millis();
    match response {
        Ok(resp) => {
            let code = resp.status().as_u16();
            PingResult {
                reachable: true,
                latency_ms,
                http_status: Some(code),
                detail: format!("HTTP {code}"),
            }
        }
        Err(err) => PingResult {
            reachable: false,
            latency_ms,
            http_status: None,
            detail: err.to_string(),
        },
    }
}

/// Controlli Connettivita' e Quote Provider AI.
async fn check_provider_items() -> Vec<DoctorItemDto> {
    let mut items = Vec::new();

    let accounts_res = crate::models_ops::get_auth_accounts(None).await;
    let custom_providers_res = crate::models_ops::get_custom_providers().await;

    let mut configured_providers: HashSet<String> = HashSet::new();
    let mut disabled_causes: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();

    if let Ok(accounts) = accounts_res {
        for acc in accounts {
            if acc.provider.starts_with("mcp_")
                || acc.provider.starts_with("mcp:")
                || acc.provider.contains("://")
            {
                continue;
            }
            configured_providers.insert(acc.provider.clone());
            if let Some(cause) = acc.disabled_cause {
                disabled_causes.insert(acc.provider, cause);
            }
        }
    }

    let custom_defs = custom_providers_res
        .map(|custom| custom.providers)
        .unwrap_or_default();
    for key in custom_defs.keys() {
        configured_providers.insert(key.clone());
    }

    if configured_providers.is_empty() {
        items.push(DoctorItemDto {
            id: "provider_none".to_string(),
            category: "providers".to_string(),
            name: crate::tr!("Provider AI Configurato", "Configured AI provider").to_string(),
            status: "warn".to_string(),
            value: crate::tr!(
                "Nessun provider configurato in Studio",
                "No provider configured in Studio"
            )
            .to_string(),
            recommendation: Some(
                crate::tr!(
                    "Configura almeno un provider (es. Anthropic, OpenAI, Google) nelle Impostazioni > Provider",
                    "Configure at least one provider (e.g. Anthropic, OpenAI, Google) in Settings > Providers"
                )
                .to_string(),
            ),
        });
        return items;
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(1500))
        .user_agent("omp-studio-doctor")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let mut tasks = Vec::new();
    let mut sorted_providers: Vec<String> = configured_providers.into_iter().collect();
    sorted_providers.sort();

    for provider_id in &sorted_providers {
        let endpoint = resolve_provider_endpoint(provider_id, &custom_defs);
        let client_clone = client.clone();
        let pid = provider_id.clone();
        tasks.push(async move {
            let res = match &endpoint {
                ProviderEndpoint::Url(url) => Some(ping_endpoint(&client_clone, url).await),
                _ => None,
            };
            (pid, endpoint, res)
        });
    }

    let results = futures_util::future::join_all(tasks).await;

    for (provider_id, endpoint, ping) in results {
        let disabled_cause = disabled_causes.get(&provider_id);

        let friendly_name = crate::models_ops::provider_display_name(&provider_id, false);
        let display_name = crate::tr!(
            format!("Provider {}", friendly_name),
            format!("{} provider", friendly_name)
        );

        let Some(ping) = ping else {
            // Nessun endpoint da verificare: lo si dice, invece di inventarne uno.
            let (status, value, recommendation) = match endpoint {
                ProviderEndpoint::MissingBaseUrl => (
                    "warn",
                    crate::tr!(
                        "Non verificabile: baseUrl mancante nella configurazione modelli",
                        "Cannot be verified: baseUrl missing in the model configuration"
                    )
                    .to_string(),
                    Some(crate::tr!(
                        format!(
                            "Indica la baseUrl del provider {provider_id} in models.yml (Impostazioni > Provider)"
                        ),
                        format!(
                            "Set the baseUrl of provider {provider_id} in models.yml (Settings > Providers)"
                        )
                    )),
                ),
                _ => (
                    "ok",
                    crate::tr!(
                        "Configurato · connettività non verificabile (endpoint non noto a Studio)",
                        "Configured · connectivity cannot be verified (endpoint unknown to Studio)"
                    )
                    .to_string(),
                    None,
                ),
            };
            items.push(DoctorItemDto {
                id: format!("provider_{}", provider_id),
                category: "providers".to_string(),
                name: display_name,
                status: if disabled_cause.is_some() {
                    "warn"
                } else {
                    status
                }
                .to_string(),
                value: match disabled_cause {
                    Some(cause) => crate::tr!(
                        format!("Disabilitato: {cause}"),
                        format!("Disabled: {cause}")
                    ),
                    None => value,
                },
                recommendation,
            });
            continue;
        };
        let PingResult {
            reachable,
            latency_ms,
            http_status,
            detail,
        } = ping;
        let endpoint = match &endpoint {
            ProviderEndpoint::Url(url) => url.as_str(),
            _ => "",
        };

        if let Some(cause) = disabled_cause {
            items.push(DoctorItemDto {
                id: format!("provider_{}", provider_id),
                category: "providers".to_string(),
                name: display_name,
                status: "warn".to_string(),
                value: crate::tr!(
                    format!("Disabilitato: {} (endpoint: {} ms)", cause, latency_ms),
                    format!("Disabled: {} (endpoint: {} ms)", cause, latency_ms)
                ),
                recommendation: Some(crate::tr!(
                    format!(
                        "Riconnetti o riabilita il provider {} nelle Impostazioni > Provider",
                        provider_id
                    ),
                    format!(
                        "Reconnect or re-enable provider {} in Settings > Providers",
                        provider_id
                    )
                )),
            });
        } else if reachable {
            let (status, label) = reachability_status_and_label(http_status);
            items.push(DoctorItemDto {
                id: format!("provider_{}", provider_id),
                category: "providers".to_string(),
                name: display_name,
                status: status.to_string(),
                value: format!("{label} ({} ms, {})", latency_ms, detail),
                recommendation: None,
            });
        } else {
            items.push(DoctorItemDto {
                id: format!("provider_{}", provider_id),
                category: "providers".to_string(),
                name: display_name,
                status: "error".to_string(),
                value: crate::tr!(
                    format!("Endpoint non raggiungibile: {} ({})", endpoint, detail),
                    format!("Endpoint unreachable: {} ({})", endpoint, detail)
                ),
                recommendation: Some(
                    crate::tr!(
                        "Verifica la connessione internet, proxy o limitazioni firewall aziendali",
                        "Check the internet connection, proxy or corporate firewall restrictions"
                    )
                    .to_string(),
                ),
            });
        }
    }

    items
}

/// Genera un sommario anonimizzato in formato Markdown pronto da incollare in una issue o in chat.
pub fn generate_markdown_report(report: &DoctorReportDto) -> String {
    let mut md = String::new();
    md.push_str(crate::tr!(
        "### 🩺 Report diagnostico di Studio Doctor\n\n",
        "### 🩺 Studio Doctor Diagnostic Report\n\n"
    ));
    md.push_str(&format!(
        "- **{}** `{}`\n",
        crate::tr!("Versione di OMP Studio:", "OMP Studio Version:"),
        report.system.studio_version
    ));
    md.push_str(&format!(
        "- **{}** `{} ({})` — `{}`\n",
        crate::tr!("Sistema operativo:", "OS:"),
        report.system.os,
        report.system.arch,
        report.system.os_version
    ));
    md.push_str(&format!(
        "- **{}** `{}`\n",
        crate::tr!("Data e ora:", "Timestamp:"),
        report.system.timestamp
    ));
    md.push_str(&format!(
        "- **{}** `{}` ({} {} ms)\n\n",
        crate::tr!("Stato complessivo:", "Overall Status:"),
        report.overall_status.to_uppercase(),
        crate::tr!("eseguito in", "ran in"),
        report.elapsed_ms
    ));

    md.push_str(crate::tr!(
        "| Controllo | Stato | Valore Rilevato | Suggerimento |\n",
        "| Check | Status | Observed Value | Suggestion |\n"
    ));
    md.push_str("| :--- | :---: | :--- | :--- |\n");

    for item in &report.items {
        let status_icon = match item.status.as_str() {
            "ok" => "✅ OK",
            "warn" => "⚠️ WARN",
            "error" => "❌ ERR",
            _ => "ℹ️ INFO",
        };
        let rec = item.recommendation.as_deref().unwrap_or("—");
        md.push_str(&format!(
            "| {} | {} | {} | {} |\n",
            item.name, status_icon, item.value, rec
        ));
    }

    md.push_str(crate::tr!(
        "\n---\n*Report generato automaticamente da OMP Studio Doctor.*\n",
        "\n---\n*Report generated automatically by OMP Studio Doctor.*\n"
    ));
    md
}

/// Esegue l'autodiagnostica completa di Studio e restituisce il report dettagliato.
#[command]
pub async fn run_studio_doctor(project_path: Option<String>) -> Result<DoctorReportDto, String> {
    let start = Instant::now();

    // I controlli locali lanciano processi (omp, git, bash) e aprono database:
    // fuori dal runtime async, per non bloccare gli altri comandi di Studio.
    let (os_version, product_version, mut items) = tokio::task::spawn_blocking(move || {
        let os_version = get_os_version();
        let product_version = get_product_version();
        let mut items = Vec::new();

        items.extend(check_omp_items());

        items.extend(check_shell_and_git_items(project_path.as_deref()));

        items.push(check_pty_backend());

        items.extend(check_sqlite_items());

        items.extend(permission_items());

        (os_version, product_version, items)
    })
    .await
    .map_err(|e| {
        crate::tr!(
            format!("Task diagnostica: {e}"),
            format!("Diagnostics task: {e}")
        )
    })?;

    let sys_info = SystemInfoDto {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        os_version,
        product_version,
        studio_version: env!("CARGO_PKG_VERSION").to_string(),
        timestamp: crate::lab::util::now_iso8601(),
    };

    // 5. Providers (con ping HTTP concorrenti)
    let provider_items = check_provider_items().await;
    items.extend(provider_items);

    // Valutazione complessiva
    let has_errors = items.iter().any(|i| i.status == "error");
    let has_warns = items.iter().any(|i| i.status == "warn");
    let overall_status = if has_errors {
        "error".to_string()
    } else if has_warns {
        "warn".to_string()
    } else {
        "ok".to_string()
    };

    let elapsed_ms = start.elapsed().as_millis() as u64;

    let mut report = DoctorReportDto {
        system: sys_info,
        items,
        overall_status,
        elapsed_ms,
        markdown_report: String::new(),
    };

    // Il referto si condivide: si ripulisce per intero, non solo i percorsi noti.
    report.markdown_report = anonymize_text(&generate_markdown_report(&report));

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_anonymize_text() {
        let home = std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .unwrap_or_default();
        if !home.is_empty() {
            let sample = format!("{}\\AppData\\Local\\omp", home);
            let cleaned = anonymize_text(&sample);
            assert!(cleaned.starts_with('~'));
            assert!(!cleaned.contains(&home));
        }
    }

    #[test]
    fn git_version_parsing_and_lanes_check() {
        assert_eq!(parse_git_version("git version 2.43.0"), Some((2, 43)));
        assert_eq!(
            parse_git_version("git version 2.38.1.windows.1"),
            Some((2, 38))
        );
        assert_eq!(
            parse_git_version("git version 2.39.3 (Apple Git-146)"),
            Some((2, 39))
        );
        assert_eq!(parse_git_version("qualcosa"), None);

        assert_eq!(lanes_git_item(Some("git version 2.38.0")).status, "ok");
        assert_eq!(lanes_git_item(Some("git version 3.0.0")).status, "ok");
        let old = lanes_git_item(Some("git version 2.37.9"));
        assert_eq!(old.status, "warn");
        assert!(old.value.contains("2.38"));
        assert_eq!(lanes_git_item(None).status, "warn");
    }

    #[test]
    fn provider_endpoint_usa_baseurl_e_non_inventa_openai() {
        let mut custom = std::collections::HashMap::new();
        custom.insert(
            "mio-llm".to_string(),
            crate::models_ops::CustomProviderDef {
                base_url: "https://llm.azienda.example/v1".to_string(),
                api_key: None,
                api: None,
                models: Vec::new(),
                ..Default::default()
            },
        );
        custom.insert(
            "senza-url".to_string(),
            crate::models_ops::CustomProviderDef {
                base_url: String::new(),
                api_key: None,
                api: None,
                models: Vec::new(),
                ..Default::default()
            },
        );
        assert_eq!(
            resolve_provider_endpoint("mio-llm", &custom),
            ProviderEndpoint::Url("https://llm.azienda.example/v1".to_string())
        );
        assert_eq!(
            resolve_provider_endpoint("senza-url", &custom),
            ProviderEndpoint::MissingBaseUrl
        );
        assert_eq!(
            resolve_provider_endpoint("provider-ignoto", &custom),
            ProviderEndpoint::Unknown
        );
        assert_eq!(
            resolve_provider_endpoint("anthropic", &custom),
            ProviderEndpoint::Url("https://api.anthropic.com".to_string())
        );
    }

    #[test]
    fn risposta_401_e_raggiungibile_non_autenticato() {
        for code in [200, 401, 403, 404] {
            let (status, label) = reachability_status_and_label(Some(code));
            assert_eq!(status, "ok");
            // L'etichetta segue la lingua dell'interfaccia: si confronta con
            // entrambi i testi invece di fissare l'italiano.
            assert!(
                label == "Raggiungibile" || label == "Reachable",
                "etichetta inattesa: {label}"
            );
        }
        assert_eq!(reachability_status_and_label(Some(503)).0, "warn");
    }

    #[test]
    fn test_generate_markdown_report() {
        let report = DoctorReportDto {
            system: SystemInfoDto {
                os: "windows".to_string(),
                arch: "x86_64".to_string(),
                os_version: "Windows 11".to_string(),
                product_version: None,
                studio_version: "0.2.0".to_string(),
                timestamp: "2026-09-30T10:00:00.000Z".to_string(),
            },
            items: vec![DoctorItemDto {
                id: "test".to_string(),
                category: "omp".to_string(),
                name: "Test Check".to_string(),
                status: "ok".to_string(),
                value: "Tutto ok".to_string(),
                recommendation: None,
            }],
            overall_status: "ok".to_string(),
            elapsed_ms: 42,
            markdown_report: String::new(),
        };

        let md = generate_markdown_report(&report);
        // Le intestazioni seguono la lingua dell'interfaccia: si accettano
        // entrambe invece di fissare l'inglese.
        assert!(
            md.contains("Studio Doctor Diagnostic Report")
                || md.contains("Report diagnostico di Studio Doctor")
        );
        assert!(md.contains("Test Check"));
        assert!(md.contains("✅ OK"));
    }

    #[tokio::test]
    async fn test_run_studio_doctor_end_to_end() {
        let report_res = run_studio_doctor(None).await;
        assert!(report_res.is_ok(), "run_studio_doctor should succeed");
        let report = report_res.unwrap();
        assert!(!report.items.is_empty(), "Doctor items should not be empty");
        assert!(report.items.iter().any(|i| i.category == "omp"));
        assert!(report.items.iter().any(|i| i.category == "shell_git"));
        assert!(report.items.iter().any(|i| i.category == "pty"));
        assert!(report.items.iter().any(|i| i.category == "sqlite"));
        assert!(report.items.iter().any(|i| i.category == "providers"));
        assert!(!report.markdown_report.is_empty());
        println!(
            "\n=== Doctor Report ({} ms) ===\n{}",
            report.elapsed_ms, report.markdown_report
        );
    }
}
