//! Operazioni su file condivise dai test che lavorano su repository Git veri.

use std::fs;
use std::path::Path;

/// Git scrive gli oggetti in sola lettura: su Windows non si cancellano senza
/// togliere il flag. Su Unix basta il bit di scrittura del proprietario.
fn make_writable(path: &Path, meta: &fs::Metadata) {
    let mut perms = meta.permissions();
    if !perms.readonly() {
        return;
    }
    #[cfg(windows)]
    #[allow(clippy::permissions_set_readonly_false)]
    perms.set_readonly(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = perms.mode();
        perms.set_mode(mode | 0o200);
    }
    let _ = fs::set_permissions(path, perms);
}

fn set_writable_recursive(path: &Path) {
    for entry in fs::read_dir(path).into_iter().flatten().flatten() {
        let path = entry.path();
        if let Ok(meta) = path.metadata() {
            make_writable(&path, &meta);
            if meta.is_dir() {
                set_writable_recursive(&path);
            }
        }
    }
}

pub(crate) fn remove_dir_all_force(path: &Path) {
    if path.exists() && fs::remove_dir_all(path).is_err() {
        set_writable_recursive(path);
        let _ = fs::remove_dir_all(path);
    }
}

/// Copia ricorsiva indipendente, senza hard link o database di oggetti condivisi.
pub(crate) fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let to = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_all(&entry.path(), &to)?;
        } else {
            fs::copy(entry.path(), &to)?;
            if let Ok(meta) = fs::metadata(&to) {
                make_writable(&to, &meta);
            }
        }
    }
    Ok(())
}

/// Esegue git in `dir` e ne restituisce l'output; il test fallisce se git fallisce.
pub(crate) fn git(dir: &Path, args: &[&str]) -> String {
    let mut cmd = std::process::Command::new("git");
    cmd.current_dir(dir).args(args).env("GIT_OPTIONAL_LOCKS", "0");
    crate::git_env::sanitize(&mut cmd);
    let out = cmd.output().expect("git");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// Commit di `HEAD` letto dai file di una cartella `.git`, senza processi;
/// `None` se il ramo non ha un ref sciolto.
pub(crate) fn loose_head(git_dir: &Path) -> Option<String> {
    let is_sha = |text: &str| text.len() == 40 && text.chars().all(|c| c.is_ascii_hexdigit());
    let head = fs::read_to_string(git_dir.join("HEAD")).ok()?;
    let head = head.trim();
    if is_sha(head) {
        return Some(head.to_string());
    }
    let sha = fs::read_to_string(git_dir.join(head.strip_prefix("ref: ")?.trim())).ok()?;
    let sha = sha.trim();
    is_sha(sha).then(|| sha.to_string())
}
