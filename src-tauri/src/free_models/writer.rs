//! Scrittura del pool nella configurazione di omp (FREE-001, FREE-004, FREE-005,
//! FREE-021, FREE-023).
//!
//! Studio possiede solo queste chiavi di `config.yml`: `modelRoles.free`,
//! `modelRoles.free-auto`, `retry.fallbackChains.free`, `retry.fallbackChains.free-auto`,
//! gli `task.agentModelOverrides` dei tipi di subagente che l'utente sposta su `@free`,
//! la voce `free` di `task.disabledAgents` e le voci del pool aggiunte a
//! `task.perCallModelAllow`. Possiede anche `agents/free.md`. Ricorda l'ultimo valore
//! scritto: se l'utente cambia a mano una chiave, Studio non la sovrascrive e chiede.

use crate::models_ops::{mutation_lock, read_yaml_mapping, yaml_key};
use serde::{Deserialize, Serialize};
use serde_yaml::{Mapping, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const FREE_ROLE: &str = "free";
pub const FREE_AUTO_ROLE: &str = "free-auto";
pub const FREE_AGENT_NAME: &str = "free";
pub const OWNED_ROLES: [&str; 2] = [FREE_ROLE, FREE_AUTO_ROLE];
const AGENT_FILE_NAME: &str = "free.md";
const AGENT_MARKER: &str = "<!-- omp-studio:free-models -->";
const ROLE_DEPTH: usize = 4;

const AGENT_TEMPLATE: &str = "---
name: free
description: General-purpose subagent on free models kept up to date by OMP Studio. Use it for well-scoped, self-contained work (research, reading code, summaries, mechanical edits) when cost matters more than speed. Free models are slower and less reliable than the main ones, and free providers may log prompts.
model: \"@free\"
thinking-level: medium
---

You are a general-purpose engineering subagent. Complete the assigned task end to end with the tools you have.

- Read before you change anything; follow the conventions of the surrounding code.
- Touch only what the task asks for. Never commit, push, reset or discard changes you did not make.
- Base every claim on what you actually read or ran, with file paths and line numbers; mark anything you did not verify.
- If the task is blocked or ambiguous, stop and say exactly what is missing instead of guessing.

End with a short report: what you did, what you found, what remains.

<!-- omp-studio:free-models -->
";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrittenConfig {
    /// Ruoli scritti da Studio; un ruolo assente e' stato tolto da Studio.
    #[serde(default)]
    pub roles: BTreeMap<String, String>,
    #[serde(default)]
    pub chains: BTreeMap<String, Vec<String>>,
    /// Tipi di subagente spostati su `@free`.
    #[serde(default)]
    pub overrides: BTreeMap<String, String>,
    /// Valore che l'override aveva prima di Studio (`null` = nessun override), da
    /// rimettere quando l'utente spegne l'interruttore o il pool si svuota.
    #[serde(default)]
    pub previous_overrides: BTreeMap<String, serde_json::Value>,
    /// Studio ha aggiunto `free` a `task.disabledAgents` perche' il pool e' vuoto.
    #[serde(default)]
    pub disabled_free_agent: bool,
    /// Voci aggiunte a `task.perCallModelAllow`.
    #[serde(default)]
    pub allow_added: Vec<String>,
    /// Contenuto di `agents/free.md` scritto da Studio.
    #[serde(default)]
    pub agent_file: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictItem {
    /// Chiave in notazione puntata (`modelRoles.free`) o file (`agents/free.md`).
    pub key: String,
    pub expected: Option<String>,
    pub found: Option<String>,
}

pub struct Desired<'a> {
    pub enabled: bool,
    pub free_agent: bool,
    pub subagent_overrides: &'a [String],
    pub pool: &'a [String],
    /// Selettori concreti del ruolo `tiny`, in coda alla catena di `free-auto`.
    pub tiny: &'a [String],
}

pub enum WriteResult {
    Written(Option<WrittenConfig>),
    Conflict(Vec<ConflictItem>),
}

pub fn config_path(agent_dir: &Path) -> PathBuf {
    crate::setup::config_write_path(agent_dir)
}

fn agent_file_path(agent_dir: &Path) -> PathBuf {
    agent_dir.join("agents").join(AGENT_FILE_NAME)
}

fn as_mapping<'m>(mapping: &'m Mapping, key: &str) -> Option<&'m Mapping> {
    mapping.get(yaml_key(key)).and_then(Value::as_mapping)
}

fn nested<'m>(mapping: &'m Mapping, path: &[&str]) -> Option<&'m Value> {
    let (last, parents) = path.split_last()?;
    let mut current = mapping;
    for parent in parents {
        current = as_mapping(current, parent)?;
    }
    current
        .get(yaml_key(last))
        .or_else(|| mapping.get(yaml_key(&path.join("."))))
}

fn nested_mut<'m>(mapping: &'m mut Mapping, parents: &[&str]) -> &'m mut Mapping {
    let mut current = mapping;
    for parent in parents {
        let key = yaml_key(parent);
        if !current.get(&key).is_some_and(Value::is_mapping) {
            current.insert(key.clone(), Value::Mapping(Mapping::new()));
        }
        current = current
            .get_mut(&key)
            .and_then(Value::as_mapping_mut)
            .expect("appena inserito");
    }
    current
}

/// Toglie una chiave annidata e i dizionari rimasti vuoti, senza creare nulla.
fn remove_nested(mapping: &mut Mapping, path: &[&str]) {
    match path {
        [] => {}
        [last] => {
            mapping.remove(yaml_key(last));
        }
        [first, rest @ ..] => {
            let key = yaml_key(first);
            if let Some(child) = mapping.get_mut(&key).and_then(Value::as_mapping_mut) {
                remove_nested(child, rest);
                if child.is_empty() {
                    mapping.remove(&key);
                }
            }
        }
    }
}

fn string_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Sequence(items)) => items
            .iter()
            .filter_map(|item| item.as_str().map(str::to_string))
            .collect(),
        Some(Value::String(text)) => vec![text.clone()],
        _ => Vec::new(),
    }
}

fn value_text(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(text) => Some(text.clone()),
        Value::Sequence(items) => Some(
            items
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(", "),
        ),
        Value::Null => None,
        other => serde_yaml::to_string(other).ok().map(|t| t.trim().to_string()),
    }
}

fn role_value(mapping: &Mapping, role: &str) -> Option<String> {
    value_text(nested(mapping, &["modelRoles", role]))
}

fn chain_value(mapping: &Mapping, role: &str) -> Option<Vec<String>> {
    nested(mapping, &["retry", "fallbackChains", role]).map(|v| string_list(Some(v)))
}

/// Chiavi delle catene dell'utente che puntano a un modello o a un provider.
pub fn user_chain_keys(mapping: &Mapping) -> Vec<String> {
    nested(mapping, &["retry", "fallbackChains"])
        .and_then(Value::as_mapping)
        .map(|chains| {
            chains
                .keys()
                .filter_map(Value::as_str)
                .filter(|key| key.contains('/'))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

pub fn disabled_providers(mapping: &Mapping) -> Vec<String> {
    string_list(mapping.get(yaml_key("disabledProviders")))
}

pub fn fallback_on(mapping: &Mapping) -> String {
    value_text(nested(mapping, &["retry", "fallbackOn"])).unwrap_or_else(|| "any".to_string())
}

pub fn per_call_model(mapping: &Mapping) -> String {
    value_text(nested(mapping, &["task", "perCallModel"])).unwrap_or_else(|| "off".to_string())
}

/// Selettori concreti di un ruolo, seguendo i riferimenti `@ruolo`. `tiny` assente
/// vale `smol`, e `smol` assente vale `default`, come per omp.
pub fn resolve_role(mapping: &Mapping, role: &str) -> Vec<String> {
    fn walk(mapping: &Mapping, role: &str, depth: usize, out: &mut Vec<String>) {
        if depth > ROLE_DEPTH || OWNED_ROLES.contains(&role) {
            return;
        }
        let Some(value) = role_value(mapping, role) else {
            match role {
                "tiny" => walk(mapping, "smol", depth + 1, out),
                "smol" => walk(mapping, "default", depth + 1, out),
                _ => {}
            }
            return;
        };
        for part in value.split(',').map(str::trim).filter(|p| !p.is_empty()) {
            if let Some(inner) = part.strip_prefix('@') {
                walk(mapping, inner, depth + 1, out);
            } else if !out.iter().any(|s| s == part) {
                out.push(part.to_string());
            }
        }
    }
    let mut out = Vec::new();
    walk(mapping, role, 0, &mut out);
    out
}

pub fn read_config(agent_dir: &Path) -> Result<Mapping, String> {
    Ok(read_yaml_mapping(&config_path(agent_dir))?.unwrap_or_default())
}

fn conflicts(
    mapping: &Mapping,
    snapshot: Option<&WrittenConfig>,
    agent_file: Option<&str>,
    desired: &Desired<'_>,
) -> Vec<ConflictItem> {
    let empty = WrittenConfig::default();
    let snapshot = snapshot.unwrap_or(&empty);
    let mut items = Vec::new();
    for role in OWNED_ROLES {
        let expected = snapshot.roles.get(role).cloned();
        let found = role_value(mapping, role);
        if expected != found {
            items.push(ConflictItem {
                key: format!("modelRoles.{role}"),
                expected,
                found,
            });
        }
        let expected = snapshot.chains.get(role).cloned();
        let found = chain_value(mapping, role);
        if expected != found {
            items.push(ConflictItem {
                key: format!("retry.fallbackChains.{role}"),
                expected: expected.map(|c| c.join(", ")),
                found: found.map(|c| c.join(", ")),
            });
        }
    }
    for (agent, value) in &snapshot.overrides {
        let found = value_text(nested(mapping, &["task", "agentModelOverrides", agent]));
        if found.as_deref() != Some(value.as_str()) {
            items.push(ConflictItem {
                key: format!("task.agentModelOverrides.{agent}"),
                expected: Some(value.clone()),
                found,
            });
        }
    }
    let wants_file = desired.enabled && desired.free_agent;
    if (wants_file || snapshot.agent_file.is_some()) && snapshot.agent_file.as_deref() != agent_file {
        items.push(ConflictItem {
            key: format!("agents/{AGENT_FILE_NAME}"),
            expected: snapshot.agent_file.as_ref().map(|_| AGENT_MARKER.to_string()),
            found: agent_file.map(|text| {
                text.lines()
                    .find(|l| l.starts_with("model:"))
                    .unwrap_or("…")
                    .to_string()
            }),
        });
    }
    items
}

fn set_role(mapping: &mut Mapping, role: &str, value: Option<String>) {
    match value {
        Some(value) => {
            nested_mut(mapping, &["modelRoles"]).insert(yaml_key(role), Value::String(value));
        }
        None => remove_nested(mapping, &["modelRoles", role]),
    }
    mapping.remove(yaml_key(&format!("modelRoles.{role}")));
}

fn set_chain(mapping: &mut Mapping, role: &str, chain: Option<Vec<String>>) {
    match chain {
        Some(chain) => {
            let list = Value::Sequence(chain.into_iter().map(Value::String).collect());
            nested_mut(mapping, &["retry", "fallbackChains"]).insert(yaml_key(role), list);
        }
        None => remove_nested(mapping, &["retry", "fallbackChains", role]),
    }
}

fn set_task_list(mapping: &mut Mapping, key: &str, list: Vec<String>) {
    mapping.remove(yaml_key(&format!("task.{key}")));
    if list.is_empty() {
        remove_nested(mapping, &["task", key]);
    } else {
        let value = Value::Sequence(list.into_iter().map(Value::String).collect());
        nested_mut(mapping, &["task"]).insert(yaml_key(key), value);
    }
}

fn set_override(mapping: &mut Mapping, agent: &str, value: Option<Value>) {
    let dotted = yaml_key("task.agentModelOverrides");
    if let Some(Value::Mapping(flat)) = mapping.remove(&dotted) {
        let target = nested_mut(mapping, &["task", "agentModelOverrides"]);
        for (k, v) in flat {
            target.entry(k).or_insert(v);
        }
    }
    match value {
        Some(value) => {
            nested_mut(mapping, &["task", "agentModelOverrides"]).insert(yaml_key(agent), value);
        }
        None => remove_nested(mapping, &["task", "agentModelOverrides", agent]),
    }
}

fn dedup_chain(items: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for item in items {
        if !out.contains(&item) {
            out.push(item);
        }
    }
    out
}

/// Applica lo stato desiderato. Con `force` sovrascrive anche le modifiche a mano.
pub fn apply(
    agent_dir: &Path,
    snapshot: Option<&WrittenConfig>,
    desired: Desired<'_>,
    force: bool,
) -> Result<WriteResult, String> {
    let _guard = mutation_lock()?;
    let path = config_path(agent_dir);
    let original = read_yaml_mapping(&path)?.unwrap_or_default();
    let agent_path = agent_file_path(agent_dir);
    let agent_file = std::fs::read_to_string(&agent_path).ok();

    if !desired.enabled {
        let Some(snapshot) = snapshot else {
            return Ok(WriteResult::Written(None));
        };
        // Spegnere toglie solo cio' che e' ancora come Studio l'ha lasciato.
        let mut mapping = original.clone();
        for role in OWNED_ROLES {
            if snapshot.roles.get(role).cloned() == role_value(&mapping, role) {
                set_role(&mut mapping, role, None);
            }
            if snapshot.chains.get(role).cloned() == chain_value(&mapping, role) {
                set_chain(&mut mapping, role, None);
            }
        }
        for (agent, value) in &snapshot.overrides {
            let found = value_text(nested(&mapping, &["task", "agentModelOverrides", agent]));
            if found.as_deref() == Some(value.as_str()) {
                let previous = snapshot
                    .previous_overrides
                    .get(agent)
                    .filter(|v| !v.is_null())
                    .and_then(|v| serde_yaml::to_value(v).ok());
                set_override(&mut mapping, agent, previous);
            }
        }
        if snapshot.disabled_free_agent {
            let mut disabled = string_list(nested(&mapping, &["task", "disabledAgents"]));
            disabled.retain(|a| a != FREE_AGENT_NAME);
            set_task_list(&mut mapping, "disabledAgents", disabled);
        }
        if !snapshot.allow_added.is_empty() {
            let mut allow = string_list(nested(&mapping, &["task", "perCallModelAllow"]));
            allow.retain(|s| !snapshot.allow_added.contains(s));
            set_task_list(&mut mapping, "perCallModelAllow", allow);
        }
        write_if_changed(&path, &original, &mapping)?;
        if snapshot.agent_file.is_some() && snapshot.agent_file == agent_file {
            let _ = std::fs::remove_file(&agent_path);
        }
        return Ok(WriteResult::Written(None));
    }

    if !force {
        let items = conflicts(&original, snapshot, agent_file.as_deref(), &desired);
        if !items.is_empty() {
            return Ok(WriteResult::Conflict(items));
        }
    }

    let previous = snapshot.cloned().unwrap_or_default();
    let mut next = WrittenConfig {
        previous_overrides: previous.previous_overrides.clone(),
        ..Default::default()
    };
    let mut mapping = original.clone();
    let has_pool = !desired.pool.is_empty();

    if has_pool {
        let joined = desired.pool.join(", ");
        let auto_chain = dedup_chain(
            desired
                .pool
                .iter()
                .cloned()
                .chain(desired.tiny.iter().cloned()),
        );
        next.roles.insert(FREE_ROLE.into(), joined.clone());
        next.roles.insert(FREE_AUTO_ROLE.into(), joined);
        next.chains.insert(FREE_ROLE.into(), desired.pool.to_vec());
        next.chains.insert(FREE_AUTO_ROLE.into(), auto_chain);
    } else if !desired.tiny.is_empty() {
        // Pool vuoto: le automazioni proseguono su `tiny` (FREE-021).
        next.roles.insert(FREE_AUTO_ROLE.into(), desired.tiny.join(", "));
        next.chains.insert(FREE_AUTO_ROLE.into(), desired.tiny.to_vec());
    }
    for role in OWNED_ROLES {
        set_role(&mut mapping, role, next.roles.get(role).cloned());
        set_chain(&mut mapping, role, next.chains.get(role).cloned());
    }

    // Override dei subagenti: sospesi con il pool vuoto (FREE-005).
    let wanted: Vec<&String> = if has_pool {
        desired.subagent_overrides.iter().collect()
    } else {
        Vec::new()
    };
    for agent in previous.overrides.keys() {
        if !wanted.contains(&agent) {
            let restore = next
                .previous_overrides
                .remove(agent)
                .filter(|v| !v.is_null())
                .and_then(|v| serde_yaml::to_value(v).ok());
            set_override(&mut mapping, agent, restore);
        }
    }
    for agent in wanted {
        if !previous.overrides.contains_key(agent) {
            let before = nested(&mapping, &["task", "agentModelOverrides", agent])
                .and_then(|v| serde_json::to_value(v).ok())
                .unwrap_or(serde_json::Value::Null);
            next.previous_overrides.insert(agent.clone(), before);
        }
        let value = format!("@{FREE_ROLE}");
        set_override(&mut mapping, agent, Some(Value::String(value.clone())));
        next.overrides.insert(agent.clone(), value);
    }

    // Agente `free`: sospeso con il pool vuoto, tolto se l'utente lo spegne.
    let mut disabled = string_list(nested(&mapping, &["task", "disabledAgents"]));
    let user_disabled_free = disabled.iter().any(|a| a == FREE_AGENT_NAME) && !previous.disabled_free_agent;
    disabled.retain(|a| a != FREE_AGENT_NAME);
    if desired.free_agent && !has_pool && !user_disabled_free {
        next.disabled_free_agent = true;
    }
    if next.disabled_free_agent || user_disabled_free {
        disabled.push(FREE_AGENT_NAME.into());
    }
    if previous.disabled_free_agent || next.disabled_free_agent {
        set_task_list(&mut mapping, "disabledAgents", disabled);
    }

    // Modelli ammessi per singola chiamata: i ruoli globali sono gia' ammessi; con un
    // elenco esplicito dell'utente servono i selettori del pool (FREE-005).
    let stored_allow = string_list(nested(&mapping, &["task", "perCallModelAllow"]));
    let had_entries = !stored_allow.is_empty();
    let mut allow = stored_allow.clone();
    allow.retain(|s| !previous.allow_added.contains(s));
    if had_entries && allow.is_empty() {
        // L'elenco salvato conteneva solo voci aggiunte da Studio: toglierle lo
        // svuoterebbe e per omp una lista assente ammette tutti i modelli. La
        // chiave resta com'e' e quelle voci restano riconosciute come di Studio.
        next.allow_added = stored_allow
            .into_iter()
            .filter(|s| previous.allow_added.contains(s))
            .collect();
    } else {
        if has_pool && per_call_model(&mapping) != "off" && !allow.is_empty() {
            for selector in desired.pool {
                if !allow.contains(selector) {
                    allow.push(selector.clone());
                    next.allow_added.push(selector.clone());
                }
            }
        }
        if !previous.allow_added.is_empty() || !next.allow_added.is_empty() {
            set_task_list(&mut mapping, "perCallModelAllow", allow);
        }
    }

    write_if_changed(&path, &original, &mapping)?;

    if desired.free_agent {
        if agent_file.as_deref() != Some(AGENT_TEMPLATE) {
            if let Some(parent) = agent_path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            crate::fs_atomic::atomic_write(&agent_path, AGENT_TEMPLATE.as_bytes())?;
        }
        next.agent_file = Some(AGENT_TEMPLATE.to_string());
    } else if previous.agent_file.is_some() && previous.agent_file == agent_file {
        let _ = std::fs::remove_file(&agent_path);
    }
    Ok(WriteResult::Written(Some(next)))
}

fn write_if_changed(path: &Path, original: &Mapping, mapping: &Mapping) -> Result<(), String> {
    if original == mapping {
        return Ok(());
    }
    let serialized = serde_yaml::to_string(&Value::Mapping(mapping.clone()))
        .map_err(|error| error.to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    crate::fs_atomic::atomic_write(path, serialized.as_bytes())
}

/// Toglie un provider da `disabledProviders`. Solo su richiesta esplicita dell'utente
/// (FREE-006): i suoi modelli tornano anche nel selettore.
pub fn enable_provider(agent_dir: &Path, provider: &str) -> Result<(), String> {
    let _guard = mutation_lock()?;
    let path = config_path(agent_dir);
    let original = read_yaml_mapping(&path)?.unwrap_or_default();
    let mut mapping = original.clone();
    let mut disabled = disabled_providers(&mapping);
    disabled.retain(|p| p != provider);
    mapping.insert(
        yaml_key("disabledProviders"),
        Value::Sequence(disabled.into_iter().map(Value::String).collect()),
    );
    write_if_changed(&path, &original, &mapping)
}

/// Tipi di subagente che l'utente puo' spostare su `@free`: quelli inclusi in omp
/// 19.6 e quelli definiti dall'utente in `agents/`, tranne l'agente `free`.
pub fn subagent_names(agent_dir: &Path) -> Vec<(String, bool)> {
    const BUNDLED: &[&str] = &["task", "sonic", "scout", "reviewer", "security-reviewer"];
    let mut names: Vec<(String, bool)> = BUNDLED.iter().map(|n| (n.to_string(), true)).collect();
    if let Ok(entries) = std::fs::read_dir(agent_dir.join("agents")) {
        let mut user: Vec<String> = entries
            .filter_map(Result::ok)
            .filter_map(|entry| {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) != Some("md") {
                    return None;
                }
                let text = std::fs::read_to_string(&path).ok()?;
                let from_frontmatter = text
                    .strip_prefix("---")
                    .and_then(|rest| rest.split("\n---").next())
                    .and_then(|front| {
                        front.lines().find_map(|line| {
                            line.trim()
                                .strip_prefix("name:")
                                .map(|n| n.trim().trim_matches(['"', '\'']).to_string())
                        })
                    });
                from_frontmatter.or_else(|| {
                    path.file_stem().and_then(|s| s.to_str()).map(str::to_string)
                })
            })
            .filter(|name| !name.is_empty() && name != FREE_AGENT_NAME)
            .collect();
        user.sort();
        for name in user {
            if !names.iter().any(|(n, _)| *n == name) {
                names.push((name, false));
            }
        }
    }
    names
}

/// Sovrapposizione per un progetto escluso (FREE-023): `@free` vale il ruolo `smol`
/// dell'utente, `free-auto` vale `tiny`, l'agente `free` e' sospeso e i modelli del
/// pool escono dai modelli ammessi. Le liste sostituiscono quelle globali, quindi
/// ripetono le voci dell'utente.
pub fn exclusion_overlay(mapping: &Mapping, pool: &[String]) -> Mapping {
    let mut overlay = Mapping::new();
    let smol = resolve_role(mapping, "smol");
    let tiny = resolve_role(mapping, "tiny");
    if !smol.is_empty() {
        set_role(&mut overlay, FREE_ROLE, Some(smol.join(", ")));
        let chain = chain_value(mapping, "smol")
            .or_else(|| chain_value(mapping, "default"))
            .unwrap_or_else(|| smol.clone());
        set_chain(&mut overlay, FREE_ROLE, Some(chain));
    }
    if !tiny.is_empty() {
        set_role(&mut overlay, FREE_AUTO_ROLE, Some(tiny.join(", ")));
        set_chain(&mut overlay, FREE_AUTO_ROLE, Some(tiny));
    }
    let mut disabled = string_list(nested(mapping, &["task", "disabledAgents"]));
    if !disabled.iter().any(|a| a == FREE_AGENT_NAME) {
        disabled.push(FREE_AGENT_NAME.into());
    }
    set_task_list(&mut overlay, "disabledAgents", disabled);
    let allow = string_list(nested(mapping, &["task", "perCallModelAllow"]));
    if !allow.is_empty() {
        let narrowed: Vec<String> = allow.into_iter().filter(|s| !pool.contains(s)).collect();
        set_task_list(&mut overlay, "perCallModelAllow", narrowed);
    }
    overlay
}

/// Sovrapposizione per un'automazione o un lavoro in background su `free-auto`:
/// riattiva il ripiego (le sessioni di automazione lo spengono) con la catena
/// `free-auto`, cioe' il pool e poi `tiny` (FREE-021). Anche `free` ha la stessa
/// catena, cosi' i subagenti di quel lavoro finiscono a loro volta su `tiny`.
///
/// `include_tiny: false` toglie `tiny` dalla catena (FREE-021 + AUT-026): in
/// un'automazione che vieta il pay-as-you-go il ripiego deve restare nel pool
/// gratuito, e Studio non puo' dimostrare che `tiny` non sia a consumo.
pub fn free_auto_overlay(mapping: &Mapping, include_tiny: bool) -> Option<Mapping> {
    let mut chain = chain_value(mapping, FREE_AUTO_ROLE).filter(|c| !c.is_empty())?;
    if !include_tiny {
        let tiny = resolve_role(mapping, "tiny");
        chain.retain(|selector| !tiny.contains(selector));
        if chain.is_empty() {
            return None;
        }
    }
    let mut overlay = Mapping::new();
    let retry = nested_mut(&mut overlay, &["retry"]);
    retry.insert(yaml_key("enabled"), Value::Bool(true));
    retry.insert(yaml_key("modelFallback"), Value::Bool(true));
    retry.insert(yaml_key("fallbackOn"), Value::String("any".into()));
    set_chain(&mut overlay, FREE_AUTO_ROLE, Some(chain.clone()));
    set_chain(&mut overlay, FREE_ROLE, Some(chain));
    Some(overlay)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "omp-studio-free-writer-{name}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn read(dir: &Path) -> Mapping {
        read_config(dir).unwrap()
    }

    const USER_CONFIG: &str = "modelRoles:\n  default: cursor/opus\n  smol: '@tiny'\n  tiny: openrouter/openrouter/free\ntheme:\n  dark: night\nretry:\n  fallbackOn: any\n  fallbackChains:\n    default:\n    - openai/gpt\ntask:\n  perCallModel: on\n  perCallModelAllow:\n  - openai/gpt\n  agentModelOverrides:\n    scout: '@smol'\n";

    fn desired<'a>(pool: &'a [String], tiny: &'a [String], overrides: &'a [String]) -> Desired<'a> {
        Desired {
            enabled: true,
            free_agent: true,
            subagent_overrides: overrides,
            pool,
            tiny,
        }
    }

    #[test]
    fn scrive_ruoli_catene_override_e_li_toglie_rimettendo_i_valori_precedenti() {
        let dir = temp_dir("ciclo");
        std::fs::write(dir.join("config.yml"), USER_CONFIG).unwrap();
        let pool = vec!["kilo/a:free".to_string(), "openrouter/b:free".to_string()];
        let tiny = resolve_role(&read(&dir), "tiny");
        assert_eq!(tiny, ["openrouter/openrouter/free"]);
        let overrides = vec!["scout".to_string()];

        let WriteResult::Written(Some(snapshot)) =
            apply(&dir, None, desired(&pool, &tiny, &overrides), false).unwrap()
        else {
            panic!("scrittura attesa");
        };
        let m = read(&dir);
        assert_eq!(role_value(&m, "free").unwrap(), "kilo/a:free, openrouter/b:free");
        assert_eq!(chain_value(&m, "free").unwrap(), pool);
        assert_eq!(
            chain_value(&m, "free-auto").unwrap(),
            ["kilo/a:free", "openrouter/b:free", "openrouter/openrouter/free"]
        );
        assert_eq!(
            value_text(nested(&m, &["task", "agentModelOverrides", "scout"])).unwrap(),
            "@free"
        );
        let allow = string_list(nested(&m, &["task", "perCallModelAllow"]));
        assert_eq!(allow, ["openai/gpt", "kilo/a:free", "openrouter/b:free"]);
        assert_eq!(value_text(nested(&m, &["theme", "dark"])).unwrap(), "night");
        assert!(dir.join("agents/free.md").exists());

        // Pool vuoto: override sospeso, agente sospeso, free-auto su tiny.
        let WriteResult::Written(Some(empty)) =
            apply(&dir, Some(&snapshot), desired(&[], &tiny, &overrides), false).unwrap()
        else {
            panic!("scrittura attesa");
        };
        let m = read(&dir);
        assert!(role_value(&m, "free").is_none());
        assert_eq!(role_value(&m, "free-auto").unwrap(), "openrouter/openrouter/free");
        assert_eq!(
            value_text(nested(&m, &["task", "agentModelOverrides", "scout"])).unwrap(),
            "@smol"
        );
        assert_eq!(string_list(nested(&m, &["task", "disabledAgents"])), ["free"]);
        assert_eq!(string_list(nested(&m, &["task", "perCallModelAllow"])), ["openai/gpt"]);

        // Spento: tutto come prima.
        let off = Desired { enabled: false, ..desired(&[], &tiny, &overrides) };
        apply(&dir, Some(&empty), off, false).unwrap();
        let m = read(&dir);
        assert_eq!(m, serde_yaml::from_str::<Mapping>(USER_CONFIG).unwrap());
        assert!(!dir.join("agents/free.md").exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn modifica_a_mano_diventa_conflitto_e_si_puo_forzare() {
        let dir = temp_dir("conflitto");
        std::fs::write(dir.join("config.yml"), USER_CONFIG).unwrap();
        let pool = vec!["kilo/a:free".to_string()];
        let WriteResult::Written(Some(snapshot)) =
            apply(&dir, None, desired(&pool, &[], &[]), false).unwrap()
        else {
            panic!("scrittura attesa");
        };
        let text = std::fs::read_to_string(dir.join("config.yml")).unwrap();
        std::fs::write(dir.join("config.yml"), text.replace("free: kilo/a:free", "free: mio/modello")).unwrap();

        let pool2 = vec!["kilo/b:free".to_string()];
        let WriteResult::Conflict(items) =
            apply(&dir, Some(&snapshot), desired(&pool2, &[], &[]), false).unwrap()
        else {
            panic!("conflitto atteso");
        };
        assert_eq!(items[0].key, "modelRoles.free");
        assert_eq!(items[0].found.as_deref(), Some("mio/modello"));
        assert_eq!(role_value(&read(&dir), "free").unwrap(), "mio/modello");

        apply(&dir, Some(&snapshot), desired(&pool2, &[], &[]), true).unwrap();
        assert_eq!(role_value(&read(&dir), "free").unwrap(), "kilo/b:free");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn allowlist_con_soli_selettori_del_pool_non_diventa_tutti_ammessi() {
        let dir = temp_dir("allowlist-pool");
        std::fs::write(dir.join("config.yml"), USER_CONFIG).unwrap();
        let pool = vec!["kilo/a:free".to_string()];
        let WriteResult::Written(Some(snapshot)) =
            apply(&dir, None, desired(&pool, &[], &[]), false).unwrap()
        else {
            panic!("scrittura attesa");
        };
        assert_eq!(
            string_list(nested(&read(&dir), &["task", "perCallModelAllow"])),
            ["openai/gpt", "kilo/a:free"]
        );
        assert_eq!(snapshot.allow_added, ["kilo/a:free"]);

        // L'utente toglie il proprio modello e salva il solo gratuito di Studio.
        let mut mapping = read(&dir);
        set_task_list(
            &mut mapping,
            "perCallModelAllow",
            vec!["kilo/a:free".to_string()],
        );
        let path = config_path(&dir);
        std::fs::write(
            &path,
            serde_yaml::to_string(&Value::Mapping(mapping)).unwrap(),
        )
        .unwrap();

        let WriteResult::Written(Some(snapshot)) =
            apply(&dir, Some(&snapshot), desired(&pool, &[], &[]), false).unwrap()
        else {
            panic!("scrittura attesa");
        };
        assert_eq!(
            string_list(nested(&read(&dir), &["task", "perCallModelAllow"])),
            ["kilo/a:free"],
            "la restrizione salvata dall'utente non deve diventare 'tutti i modelli'"
        );
        assert_eq!(snapshot.allow_added, ["kilo/a:free"]);

        // Anche se il pool si svuota la chiave non sparisce da sola.
        let WriteResult::Written(_) =
            apply(&dir, Some(&snapshot), desired(&[], &[], &[]), false).unwrap()
        else {
            panic!("scrittura attesa");
        };
        assert_eq!(
            string_list(nested(&read(&dir), &["task", "perCallModelAllow"])),
            ["kilo/a:free"]
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn ruolo_free_gia_presente_chiede_prima_di_scrivere() {
        let dir = temp_dir("preesistente");
        std::fs::write(dir.join("config.yml"), "modelRoles:\n  free: mio/gratis\n").unwrap();
        let pool = vec!["kilo/a:free".to_string()];
        assert!(matches!(
            apply(&dir, None, desired(&pool, &[], &[]), false).unwrap(),
            WriteResult::Conflict(_)
        ));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn sovrapposizioni_per_progetto_escluso_e_automazioni() {
        let mut mapping: Mapping = serde_yaml::from_str(USER_CONFIG).unwrap();
        let pool = vec!["kilo/a:free".to_string()];
        let overlay = exclusion_overlay(&mapping, &pool);
        assert_eq!(role_value(&overlay, "free").unwrap(), "openrouter/openrouter/free");
        assert_eq!(string_list(nested(&overlay, &["task", "disabledAgents"])), ["free"]);
        assert_eq!(string_list(nested(&overlay, &["task", "perCallModelAllow"])), ["openai/gpt"]);

        assert!(free_auto_overlay(&mapping, true).is_none(), "senza catena free-auto nessuna sovrapposizione");
        set_chain(&mut mapping, FREE_AUTO_ROLE, Some(vec!["kilo/a:free".into(), "openrouter/openrouter/free".into()]));
        let auto = free_auto_overlay(&mapping, true).unwrap();
        assert_eq!(chain_value(&auto, "free").unwrap(), ["kilo/a:free", "openrouter/openrouter/free"]);
        assert_eq!(value_text(nested(&auto, &["retry", "modelFallback"])).unwrap(), "true");
        // Con il pay-as-you-go vietato il `tiny` dell'utente esce dalla catena.
        let senza_tiny = free_auto_overlay(&mapping, false).unwrap();
        assert_eq!(chain_value(&senza_tiny, "free").unwrap(), ["kilo/a:free"]);
    }
}
