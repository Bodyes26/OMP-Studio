//! Protezione dell'esecuzione unica per progetto e ramo (S69, R-MI-94).
//!
//! Il registro vive nel backend, non nella finestra: cosi' due avvii
//! simultanei sullo stesso host si serializzano sullo stesso lock e le azioni
//! di un peer arrivano direttamente a Rust, senza passare dalla WebView.
//! Ogni macchina tiene i propri reclami (`local`) e quelli ricevuti da ogni
//! peer abbinato (`remote`, rimpiazzati in blocco a ogni `sync` del peer
//! autenticato). Le scelte di conflitto sono indicizzate per chiave e vince
//! quella con l'istante piu' recente.
//!
//! La decisione «parti / riusa / chiedi conferma / conflitto» e' nel frontend
//! (`src/lib/stores/executionGuard.ts`): qui si conserva e si fonde lo stato,
//! senza mai fermare o unire lavori.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Tetto difensivo: un peer non deve poter far crescere lo stato senza limite.
const MAX_CLAIMS: usize = 256;
const MAX_TEXT: usize = 512;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExecutionClaim {
    pub id: String,
    /// Chiave progetto+ramo calcolata dal frontend (`executionKey`).
    pub key: String,
    #[serde(default)]
    pub project_key: String,
    #[serde(default)]
    pub branch: String,
    pub machine_id: String,
    #[serde(default)]
    pub machine_name: Option<String>,
    /// Macchina della finestra che ha pubblicato il reclamo: chi lo riceve
    /// non puo' spacciarlo per proprio, e la sua risposta non cancella
    /// quelli pubblicati da un'altra finestra.
    #[serde(default)]
    pub publisher: Option<String>,
    /// Scadenza della prenotazione (ms epoch): un lavoro vivo non la porta.
    #[serde(default)]
    pub lease_until: Option<i64>,
    #[serde(default)]
    pub lane_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub started_at: i64,
    #[serde(default)]
    pub forced: bool,
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExecutionChoice {
    pub key: String,
    pub execution_id: String,
    #[serde(default)]
    pub chosen_at: i64,
    #[serde(default)]
    pub machine_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GuardSnapshot {
    pub revision: u64,
    pub claims: Vec<ExecutionClaim>,
    pub choices: Vec<ExecutionChoice>,
}

#[derive(Default)]
struct Inner {
    local: Vec<ExecutionClaim>,
    remote: HashMap<String, Vec<ExecutionClaim>>,
    choices: HashMap<String, ExecutionChoice>,
}

#[derive(Default)]
pub(crate) struct ExecutionGuard {
    inner: Mutex<Inner>,
    revision: AtomicU64,
}

fn clean_text(value: Option<String>) -> Option<String> {
    let text = value?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(MAX_TEXT).collect())
}

fn clean_required(value: &str, field: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(format!("Missing {field}"));
    }
    if trimmed.chars().count() > MAX_TEXT {
        return Ok(trimmed.chars().take(MAX_TEXT).collect());
    }
    Ok(trimmed.to_owned())
}

fn sanitize_claim(mut claim: ExecutionClaim) -> Result<ExecutionClaim, String> {
    claim.id = clean_required(&claim.id, "claim id")?;
    claim.key = clean_required(&claim.key, "claim key")?;
    claim.machine_id = clean_required(&claim.machine_id, "machineId")?;
    claim.project_key = claim.project_key.trim().chars().take(MAX_TEXT).collect();
    claim.branch = claim.branch.trim().chars().take(MAX_TEXT).collect();
    claim.machine_name = clean_text(claim.machine_name);
    claim.lane_id = clean_text(claim.lane_id);
    claim.session_id = clean_text(claim.session_id);
    claim.task_id = clean_text(claim.task_id);
    claim.title = clean_text(claim.title);
    claim.source = clean_text(claim.source);
    Ok(claim)
}

fn sanitize_claims(claims: Vec<ExecutionClaim>) -> Result<Vec<ExecutionClaim>, String> {
    let mut clean = Vec::with_capacity(claims.len().min(MAX_CLAIMS));
    let mut seen = std::collections::HashSet::new();
    for claim in claims.into_iter().take(MAX_CLAIMS) {
        let claim = sanitize_claim(claim)?;
        if seen.insert(claim.id.clone()) {
            clean.push(claim);
        }
    }
    Ok(clean)
}

fn sanitize_choice(mut choice: ExecutionChoice) -> Result<ExecutionChoice, String> {
    choice.key = clean_required(&choice.key, "choice key")?;
    choice.execution_id = clean_required(&choice.execution_id, "executionId")?;
    choice.machine_id = clean_text(choice.machine_id);
    Ok(choice)
}

/// La scelta piu' recente vince; a pari istante vince l'id lessicograficamente
/// maggiore, cosi' due scelte simultanee convergono sullo stesso esito.
fn merge_choice(target: &mut HashMap<String, ExecutionChoice>, incoming: ExecutionChoice) {
    let replace = match target.get(&incoming.key) {
        None => true,
        Some(current) => {
            (incoming.chosen_at, incoming.execution_id.as_str())
                > (current.chosen_at, current.execution_id.as_str())
        }
    };
    if replace {
        target.insert(incoming.key.clone(), incoming);
    }
}

fn snapshot_of(inner: &Inner, revision: u64) -> GuardSnapshot {
    let mut claims: Vec<ExecutionClaim> = inner.local.clone();
    for entries in inner.remote.values() {
        claims.extend(entries.iter().cloned());
    }
    claims.sort_by(|a, b| {
        a.key
            .cmp(&b.key)
            .then(a.started_at.cmp(&b.started_at))
            .then(a.machine_id.cmp(&b.machine_id))
            .then(a.id.cmp(&b.id))
    });
    // Un id ripetuto (stesso lavoro pubblicato da due finestre) vale una
    // volta sola, anche se gli istanti di partenza differiscono.
    let mut seen = std::collections::HashSet::new();
    claims.retain(|claim| seen.insert(claim.id.clone()));
    let mut choices: Vec<ExecutionChoice> = inner.choices.values().cloned().collect();
    choices.sort_by(|a, b| a.key.cmp(&b.key).then(a.execution_id.cmp(&b.execution_id)));
    GuardSnapshot { revision, claims, choices }
}

impl ExecutionGuard {
    fn bump(&self) -> u64 {
        self.revision.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub(crate) fn snapshot(&self) -> GuardSnapshot {
        let inner = self.inner.lock();
        snapshot_of(&inner, self.revision.load(Ordering::SeqCst))
    }

    /// Azione locale della finestra proprietaria: `sync` (reclami locali
    /// completi, scelte note), `choose` (una scelta) o `state`.
    pub(crate) fn apply_local(&self, publisher: &str, action: &Value) -> Result<GuardSnapshot, String> {
        let op = action.get("op").and_then(Value::as_str).unwrap_or("state");
        match op {
            "state" => Ok(self.snapshot()),
            "sync" => {
                let claims = action.get("claims").cloned().unwrap_or_else(|| Value::Array(Vec::new()));
                let claims: Vec<ExecutionClaim> = serde_json::from_value(claims)
                    .map_err(|error| format!("Invalid guard claims: {error}"))?;
                let mut claims = sanitize_claims(claims)?;
                let publisher: String = publisher.trim().chars().take(MAX_TEXT).collect();
                if publisher.is_empty() { return Err("Missing publisher".into()); }
                for claim in &mut claims { claim.publisher = Some(publisher.clone()); }
                let incoming_choices: Vec<ExecutionChoice> = action
                    .get("choices")
                    .cloned()
                    .map(serde_json::from_value)
                    .transpose()
                    .map_err(|error| format!("Invalid guard choices: {error}"))?
                    .unwrap_or_default();
                let mut inner = self.inner.lock();
                inner.local = claims;
                for choice in incoming_choices.into_iter().take(MAX_CLAIMS) {
                    let choice = sanitize_choice(choice)?;
                    merge_choice(&mut inner.choices, choice);
                }
                let revision = self.bump();
                Ok(snapshot_of(&inner, revision))
            }
            "choose" => {
                let raw = action.get("choice").cloned().unwrap_or(Value::Null);
                let choice: ExecutionChoice = serde_json::from_value(raw)
                    .map_err(|error| format!("Invalid guard choice: {error}"))?;
                let choice = sanitize_choice(choice)?;
                let mut inner = self.inner.lock();
                merge_choice(&mut inner.choices, choice);
                let revision = self.bump();
                Ok(snapshot_of(&inner, revision))
            }
            other => Err(format!("Unknown execution guard action: {other}")),
        }
    }

    /// Azione arrivata da un peer autenticato: i suoi reclami sono
    /// autoritativi per intero (`sync`), la scelta si fonde per istante.
    pub(crate) fn apply_peer(&self, peer: &str, action: &Value) -> Result<GuardSnapshot, String> {
        let op = action.get("op").and_then(Value::as_str).unwrap_or("state");
        match op {
            "state" => Ok(self.snapshot()),
            "sync" => {
                let raw_claims = action.get("claims").cloned().unwrap_or_else(|| Value::Array(Vec::new()));
                let claims: Vec<ExecutionClaim> = serde_json::from_value(raw_claims)
                    .map_err(|error| format!("Invalid guard claims: {error}"))?;
                let mut claims = sanitize_claims(claims)?;
                let publisher: String = peer.trim().chars().take(MAX_TEXT).collect();
                for claim in &mut claims { claim.publisher = Some(publisher.clone()); }
                let incoming_choices: Vec<ExecutionChoice> = action
                    .get("choices")
                    .cloned()
                    .map(serde_json::from_value)
                    .transpose()
                    .map_err(|error| format!("Invalid guard choices: {error}"))?
                    .unwrap_or_default();
                let mut inner = self.inner.lock();
                if claims.is_empty() {
                    inner.remote.remove(peer);
                } else {
                    inner.remote.insert(peer.to_owned(), claims);
                }
                for choice in incoming_choices.into_iter().take(MAX_CLAIMS) {
                    let choice = sanitize_choice(choice)?;
                    merge_choice(&mut inner.choices, choice);
                }
                let revision = self.bump();
                Ok(snapshot_of(&inner, revision))
            }
            "choose" => {
                let raw = action.get("choice").cloned().unwrap_or(Value::Null);
                let choice: ExecutionChoice = serde_json::from_value(raw)
                    .map_err(|error| format!("Invalid guard choice: {error}"))?;
                let choice = sanitize_choice(choice)?;
                let mut inner = self.inner.lock();
                merge_choice(&mut inner.choices, choice);
                let revision = self.bump();
                Ok(snapshot_of(&inner, revision))
            }
            other => Err(format!("Unknown execution guard action: {other}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn claim(id: &str, machine: &str, key: &str, started_at: i64) -> ExecutionClaim {
        ExecutionClaim {
            id: id.into(),
            key: key.into(),
            project_key: "origin:acme/app".into(),
            branch: "main".into(),
            machine_id: machine.into(),
            machine_name: Some(machine.into()),
            publisher: None,
            lease_until: None,
            lane_id: Some("main".into()),
            session_id: None,
            task_id: None,
            title: Some("lavoro".into()),
            started_at,
            forced: false,
            source: Some("session".into()),
        }
    }

    #[test]
    fn due_avvii_simultanei_sullo_stesso_ramo_convivono_nel_registro_ma_restano_distinti() {
        let guard = ExecutionGuard::default();
        let first = guard
            .apply_local("mac", &json!({ "op": "sync", "claims": [claim("a", "mac", "k#main", 10)] }))
            .unwrap();
        assert_eq!(first.claims.len(), 1);
        // Il peer porta il proprio reclamo sullo stesso ramo: nessun
        // arresto automatico, entrambi restano distinguibili.
        let merged = guard
            .apply_peer("win", &json!({ "op": "sync", "claims": [claim("b", "win", "k#main", 10)] }))
            .unwrap();
        assert_eq!(merged.claims.len(), 2);
        assert_ne!(merged.claims[0].machine_id, merged.claims[1].machine_id);
        // Un ramo diverso non si tocca.
        let other = guard
            .apply_peer("win", &json!({
                "op": "sync",
                "claims": [
                    claim("b", "win", "k#main", 10),
                    claim("c", "win", "k#feature", 10)
                ]
            }))
            .unwrap();
        assert_eq!(other.claims.iter().filter(|c| c.key == "k#main").count(), 2);
        assert_eq!(other.claims.iter().filter(|c| c.key == "k#feature").count(), 1);
    }

    #[test]
    fn il_sync_di_un_peer_rimpiazza_i_suoi_reclami_e_toglie_quelli_finiti() {
        let guard = ExecutionGuard::default();
        guard
            .apply_peer("win", &json!({ "op": "sync", "claims": [claim("b", "win", "k#main", 10)] }))
            .unwrap();
        let released = guard
            .apply_peer("win", &json!({ "op": "sync", "claims": [] }))
            .unwrap();
        assert!(released.claims.is_empty());
    }

    #[test]
    fn la_scelta_di_conflitto_vince_per_istante_e_resta_condivisa() {
        let guard = ExecutionGuard::default();
        let first = guard
            .apply_local("mac", &json!({
                "op": "choose",
                "choice": { "key": "k#main", "executionId": "a", "chosenAt": 10, "machineId": "mac" }
            }))
            .unwrap();
        assert_eq!(first.choices[0].execution_id, "a");
        // Una scelta piu' vecchia non riporta indietro la decisione.
        let older = guard
            .apply_peer("win", &json!({
                "op": "choose",
                "choice": { "key": "k#main", "executionId": "b", "chosenAt": 5, "machineId": "win" }
            }))
            .unwrap();
        assert_eq!(older.choices[0].execution_id, "a");
        let newer = guard
            .apply_peer("win", &json!({
                "op": "choose",
                "choice": { "key": "k#main", "executionId": "b", "chosenAt": 20, "machineId": "win" }
            }))
            .unwrap();
        assert_eq!(newer.choices[0].execution_id, "b");
    }

    #[test]
    fn ingressi_malformati_o_troppi_reclami_vengono_rifiutati_o_limitati() {
        let guard = ExecutionGuard::default();
        assert!(guard.apply_local("mac", &json!({ "op": "sync", "claims": [{ "id": "x" }] })).is_err());
        let too_many: Vec<ExecutionClaim> = (0..(MAX_CLAIMS + 20))
            .map(|index| claim(&format!("c{index}"), "mac", "k#main", index as i64))
            .collect();
        let snapshot = guard.apply_local("mac", &json!({ "op": "sync", "claims": too_many })).unwrap();
        assert_eq!(snapshot.claims.len(), MAX_CLAIMS);
        assert!(guard.apply_local("mac", &json!({ "op": "boh" })).is_err());
    }
}
