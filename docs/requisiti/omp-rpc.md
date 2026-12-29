# Compatibilità RPC OMP 19.8.9

Fonte comune, 2026-12-22: «Ok, procedi con l'implementazione completa, non fermarti finché non hai finito tutto.» Approvato il piano OMP-00…07 in `docs/PLAN.md`. Requisiti attivi; approvazione distinta dalle prove.

| ID | Scenario richiesto |
|---|---|
| OMP-00 | Passando fra motori vecchi e nuovi, anche remoti, solo le funzioni supportate sono attive. |
| OMP-01 | Un subagente modifica o svuota le attività: la chat si aggiorna subito, anche con una risposta di stato in volo. |
| OMP-02 | Due sessioni usano preset diversi senza riscrivere i ruoli globali (FREE-001/004, SUB-002/003). |
| OMP-03 | Loop, obiettivo, intervista e piano hanno un solo gestore; ripresa nativa senza duplicazioni, guardie Studio mantenute. |
| OMP-04 | Cambiando modello Fast distingue preferenza, effetto e disponibilità. |
| OMP-05 | L'utente può togliere il vincolo del padre senza modificare il tetto assoluto (SUB-004…006). |
| OMP-06 | Registrazione locale con livello, annullamento e testo nella sola bozza d'origine, senza invio. |
| OMP-07 | Un riepilogo è salvato senza compattazione, chiamate al provider o cambio chat. |

## Verifiche

- 2026-12-22, OMP-00/01/03/04/07: sessioni JSONL isolate con i binari GitHub macOS arm64 19.7.0, 19.8.3, 19.8.7, 19.8.9, SHA-256 verificati. Ripresa, `get_available_commands`, `get_state`, `set_todos` e svuotamento riusciti. Fast assente nella 19.7.0; da 19.8.3 Piano on/off e file di handoff con richiesta originale, stesso transcript e sessione. Da 19.8.7 ricevuti i due eventi attività, `/loop 2` gestito da Studio senza ciclo RPC parallelo. Su 19.8.9 provati anche ciclo nativo senza estensione, `--no-ui` senza `/plan` e handoff nullo a chat vuota. Prova: matrice RPC in questa sessione di implementazione.
- 2026-12-22, OMP-04/05/06: smoke WebKit su Vite, composer e scheda subagenti reali con IPC e cattura simulati. Fast sempre attivo, limite del padre disattivato con massimo High invariato, livello 65%, «Prova locale» inserito una volta senza invio. Prova: screenshot di questa sessione.
- 2026-12-29, OMP-03 con omp 19.8.16: da 19.8.15 `/reload` ricrea le estensioni nello stesso processo. Sessione `rpc-ui` isolata con provider finto: prima della correzione il vecchio motore di `/loop` inviava ancora un giro e `studio_plan_submit` diventava un comando `bash`; anche un avvio con `OMP_LAB_SESSION=1` lo montava così. Correzione: `session_shutdown` stacca il motore, lo strumento è `loadMode: "essential"`. App desktop non provata.
- Restano distinti dalle prove simulate i casi con microfono fisico, permessi del dispositivo, peer reale, ruoli attivi di due chat e sforzo effettivo di subagenti con un provider. L'RPC 19.8.9 non espone i ruoli effettivi della sessione: il pannello non li deduce dai file.
