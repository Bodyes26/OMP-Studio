use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    println!("cargo:rustc-check-cfg=cfg(omp_apple_model)");
    compile_apple_model_bridge();

    let mut attributes = tauri_build::Attributes::new();

    // tauri-build collega il manifest di Windows (Common Controls v6) solo
    // all'eseguibile: i binari di `cargo test` che toccano codice di Tauri
    // caricano comctl32 v5, che non esporta TaskDialogIndirect, e non partono
    // (STATUS_ENTRYPOINT_NOT_FOUND, tauri-apps/tauri#13419). Lo stesso
    // manifest di tauri-build si incorpora quindi dal linker in ogni artefatto.
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env == "msvc" {
        attributes = attributes
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        let manifest = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap())
            .join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }

    tauri_build::try_build(attributes).expect("tauri-build fallito");
}

/// Compila il ponte Swift di FoundationModels solo per macOS Apple Silicon e
/// solo quando l'SDK locale ha il framework (macOS 26+). Negli altri casi il
/// binario resta valido e `apple_model` risponde false/None: cosi' la build
/// universale (lo slice x86_64), gli altri OS e i toolchain precedenti non si
/// rompono. La libreria e' statica: a runtime non serve il CLI Swift.
fn compile_apple_model_bridge() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default();
    if target_os != "macos" || target_arch != "aarch64" {
        return;
    }
    // Cambiare toolchain (Xcode 26+) deve rifare la build del ponte.
    println!("cargo:rerun-if-env-changed=DEVELOPER_DIR");
    println!("cargo:rerun-if-env-changed=TOOLCHAINS");

    let manifest_dir =
        PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR mancante"));
    let source = manifest_dir.join("swift").join("apple_model.swift");
    println!("cargo:rerun-if-changed={}", source.display());

    let Some(sdk) = command_stdout("xcrun", &["--sdk", "macosx", "--show-sdk-path"]) else {
        println!("cargo:warning=xcrun non trova l'SDK macOS: ponte Apple Intelligence disattivato");
        return;
    };
    let framework = Path::new(&sdk).join("System/Library/Frameworks/FoundationModels.framework");
    if !framework.is_dir() {
        println!(
            "cargo:warning=SDK macOS senza FoundationModels (serve Xcode/CLT con SDK 26+): ponte Apple Intelligence disattivato"
        );
        return;
    }

    let Some(swiftc) = command_stdout("xcrun", &["--find", "swiftc"]) else {
        println!("cargo:warning=swiftc non trovato: ponte Apple Intelligence disattivato");
        return;
    };
    let swiftc = PathBuf::from(swiftc);
    // Non risolvere il symlink swiftc: il driver sceglie la modalita' da argv[0].
    // Le librerie di compatibilita' Swift (concorrenza per macOS 11) stanno
    // accanto al toolchain, non nell'SDK: il linker le cerca qui.
    let swift_lib = swiftc
        .parent()
        .and_then(Path::parent)
        .map(|usr| usr.join("lib").join("swift").join("macosx"));
    let Some(swift_lib) = swift_lib.filter(|dir| dir.is_dir()) else {
        println!(
            "cargo:warning=librerie runtime Swift non trovate accanto a swiftc: ponte Apple Intelligence disattivato"
        );
        return;
    };

    let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR mancante"));
    let library = out_dir.join("libomp_apple_model.a");
    let output = Command::new(&swiftc)
        .args([
            "-parse-as-library",
            "-emit-library",
            "-static",
            "-target",
            "arm64-apple-macos11.0",
            "-sdk",
            &sdk,
            "-O",
            "-swift-version",
            "5",
            "-module-name",
            "OmpAppleModel",
            "-o",
        ])
        .arg(&library)
        .arg(&source)
        .output()
        .unwrap_or_else(|error| panic!("avvio di swiftc fallito: {error}"));
    if !output.status.success() {
        panic!(
            "compilazione Swift di apple_model fallita:\n{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=omp_apple_model");
    println!("cargo:rustc-link-search=native={}", swift_lib.display());
    // libswift_Concurrency e' weak-link con @rpath: senza questa rpath il
    // caricatore non lo trova sui macOS moderni.
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    println!("cargo:rustc-cfg=omp_apple_model");
}

fn command_stdout(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8(output.stdout).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}
