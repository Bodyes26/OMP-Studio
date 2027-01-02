# Compatibilità RPC OMP 19.9.0

Fonte comune, 2026-12-22: «Ok, procedi con l'implementazione completa, non fermarti finché non hai finito tutto.» Approvato il piano OMP-00…07 in `docs/PLAN.md`. Requisiti attivi; approvazione distinta dalle prove.

| ID | Scenario richiesto |
|---|---|
| OMP-00 | Passando fra motori vecchi e nuovi, anche remoti, solo le funzioni supportate sono attive. |
| OMP-01 | Un subagente modifica o svuota le attività: la chat si aggiorna subito, anche con una risposta di stato in volo. |
| OMP-02 | Due sessioni usano preset diversi senza riscrivere i ruoli globali (FREE-001/004, SUB-002/003). |
| OMP-03 | Loop, obiettivo, intervista e piano hanno un solo gestore; ripresa nativa senza duplicazioni, guardie Studio mantenute. |
| OMP-04 | Cambiando modello Fast distingue preferenza, effetto e disponibilità. |
| OMP-05 | L'utente può togliere il vincolo del padre senza modificare il tetto assoluto (SUB-004…006). |
| OMP-06 | **Rimosso il 2027-01-02.** Registrazione locale con livello, annullamento e testo nella sola bozza d'origine, senza invio. |
| OMP-07 | Un riepilogo è salvato senza compattazione, chiamate al provider o cambio chat. |

Fonte OMP-08…10, 2026-12-30: «farei l'aggiornamento del pannello del contesto per avere già i dati strutturati visto che ci sono, e anche le altre migliorie facoltative li farei». Attivi.

| ID | Scenario richiesto |
|---|---|
| OMP-08 | Il pannello del contesto usa `get_context_breakdown`: le categorie sommano al totale, senza stima. Con un motore precedente, anche sull'altro computer, resta la lettura di `/context`. |
| OMP-09 | Ogni chat mostra la propria soglia di compattazione automatica, segnata sulla barra, e il preset attivo. Se omp non le comunica, Studio non le deduce. |
| OMP-10 | Un file audio, video o 3D generato con `media.*` si ascolta, si guarda o si ruota sotto il lavoro dell'agente, senza aprire il gruppo. Si leggono solo file del progetto o della cartella temporanea di omp, fino a 60 MB. |

Fonte OMP-11, 2026-12-31: «Ok, adesso mi è chiaro, allora si serve applicare questa correzione». Attivo.

| ID | Scenario richiesto |
|---|---|
| OMP-11 | Quando scatta una regola automatica di omp (`ttsr_triggered`), la chat mostra «Regola applicata» con il nome di ogni regola, mai «nessuna». |

Rimozione OMP-06, 2027-01-02, richiesta e confermata dall'utente: «togliamolo, è una funzione che non voglio per il momento». Tolti pulsante e indicatore nel composer, comandi RPC, permesso Microfono dell'app e relativa riga in Studio Doctor. Nessuna sostituzione. Il ruolo `dictation` resta riconosciuto perché appartiene alla configurazione di omp.

## Verifiche

- 2027-01-02, rimozione OMP-06: `npm run verify:changed` (272 file di test, tipi, Cargo check) e test Rust `rpc::hub` e `mac_permissions` superati; nessun riferimento alla cattura vocale nel codice di Studio. App desktop non provata.

- 2026-12-31, OMP-11: sessione simulata con il formato `Rule[]` documentato da omp 19.9.1 (`test/agent-session-recovery.test.ts`). App desktop non provata.

- 2026-12-30, OMP-08/09: omp 19.9.0 vero in `rpc-ui` isolato con modello finto. `get_context_breakdown` risponde, soglia 85% e preparazione 74%; dopo `/modelpreset switch review` lo stato riporta il preset. Sessione simulata: un motore senza i campi nuovi riceve ancora `/context` (`test/agent-session-recovery.test.ts`). Pannello visto in WebKit.
- 2026-12-30, OMP-10: componenti reali in WebKit con la CSP dell'app: MP3, MP4, GLB con texture, STL, file rotto, mancante e USDZ. Confini di lettura provati in Rust. Non provati: generazione vera con un provider, FBX, app desktop, chat su un altro computer. Remote non mostra queste anteprime.

- 2026-12-22, OMP-00/01/03/04/07: sessioni JSONL isolate con i binari GitHub macOS arm64 19.7.0, 19.8.3, 19.8.7, 19.8.9, SHA-256 verificati. Ripresa, `get_available_commands`, `get_state`, `set_todos` e svuotamento riusciti. Fast assente nella 19.7.0; da 19.8.3 Piano on/off e file di handoff con richiesta originale, stesso transcript e sessione. Da 19.8.7 ricevuti i due eventi attività, `/loop 2` gestito da Studio senza ciclo RPC parallelo. Su 19.8.9 provati anche ciclo nativo senza estensione, `--no-ui` senza `/plan` e handoff nullo a chat vuota. Prova: matrice RPC in questa sessione di implementazione.
- 2026-12-22, OMP-04/05/06: smoke WebKit su Vite, composer e scheda subagenti reali con IPC e cattura simulati. Fast sempre attivo, limite del padre disattivato con massimo High invariato, livello 65%, «Prova locale» inserito una volta senza invio. Prova: screenshot di questa sessione.
- 2026-12-29, OMP-03 con omp 19.8.16: da 19.8.15 `/reload` ricrea le estensioni nello stesso processo. Sessione `rpc-ui` isolata con provider finto: prima della correzione il vecchio motore di `/loop` inviava ancora un giro e `studio_plan_submit` diventava un comando `bash`; anche un avvio con `OMP_LAB_SESSION=1` lo montava così. Correzione: `session_shutdown` stacca il motore, lo strumento è `loadMode: "essential"`. App desktop non provata.
- Restano distinti dalle prove simulate i casi con microfono fisico, permessi del dispositivo, peer reale, ruoli attivi di due chat e sforzo effettivo di subagenti con un provider. L'RPC 19.8.9 non espone i ruoli effettivi della sessione: il pannello non li deduce dai file.
