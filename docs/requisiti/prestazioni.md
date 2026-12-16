# Prestazioni — registro dei requisiti

**Piano operativo:** «Piano — Prestazioni ×100 (2026-12-10)» in [PLAN.md](../PLAN.md).
**Stato generale:** requisiti approvati il 2026-12-10 (P2) con le decisioni D-P1…D-P6 come proposte; implementazione di tutte le fasi autorizzata, in corso.

Questo documento è la fonte di verità dei requisiti di prestazione. «Attivo» significa vincolante. Implementazione e verifica si registrano separatamente, con data, scenario, risultato e riferimento alla prova.

## Fonte

- **P1 — Obiettivo (2026-12-10):** «punta a rendere studio 100 volte più veloce, all'avvio, nella gestione di multi-istanza, nel recupero delle sessioni, nelle anteprime, nella gestione git. Non introdurre recessioni, non togliere funzionalità. Prepara un piano completo.»
- **P2 — Approvazione (2026-12-10):** nel modulo della stessa sessione l'utente approva tutte le proposte D-P1…D-P6 (gix per le sole letture, librerie delle anteprime dentro Studio, annunci al posto del poll di R-MI-57, tutte le sessioni all'avvio con priorità all'attiva, interruttori per una Nightly, misure Windows con `macchina_esegui`) e sceglie «Approva il piano e implementa tutte le fasi».

- **P4 — Cambio rapido di progetto (2026-12-16, S80):** «Ottimizzare il gesto A→B→C→D. La UI deve reagire subito e dare precedenza alla chat D. […] Invalida solo montaggi e anteprime speculative superati. Riusa l'ultima vista locale coerente, altrimenti struttura neutra; nessun contenuto del progetto sbagliato. Sessioni, salvataggi, eventi e lavori espliciti restano attivi.» Prova richiesta: tempo al primo contenuto di D e alla digitazione prima/dopo su fixture piccola, lettura di B ritardata che non copre D, bozza e output intatti tornando a B. Schede tenute il 15/12/2026: C50, M102, M178, M184 (proposte, non comportamenti accertati).

- **P3 — Fluidità (2026-12-12):** «rendi questa applicazione 100 volte più fluida, con animazioni, cambi di stato, controlla consistenza su tutte le schermate e interfacce, ogni voce menù, ogni interazione possibile, ogni variabile possibile».

## Misure di partenza (Mac, 2026-12-09 20:49 → 2026-12-10 08:35, 705 minuti, PC Windows abbinato)

Origine: `~/Library/Logs/sh.omp.studio/perf-trace.log` e `perf-trace.prev.log` (65.885 righe), `studio.log` (12 avvii dal 2026-12-03 al 2026-12-09).

| Grandezza | Valore misurato |
|---|---|
| Processi `git` lanciati | 29.664 (≈42 al minuto, Studio in gran parte fermo) |
| di cui identità del repository (`remote get-url origin`, `rev-parse --is-shallow-repository`, `rev-list --max-parents=0 HEAD`) | 9.558 (3.186 letture × 3), cache con TTL 2 s contro un poll di 15 s |
| `status --porcelain=v2`, `diff HEAD --numstat -M`, `ls-files --others` | 3.600 + 2.543 + 2.543 |
| `for-each-ref` | 5.704 (4.606 serviti al PC per `copy_sync_heads`) |
| `fetch` | 354, p50 926 ms |
| Richieste del collegamento partite dal Mac | ≈15 al minuto; `copy_sync_heads` 4.034 (p50 246 ms, p95 1,2 s), `git_upstream_status` remoto 2.818 (p50 933 ms, p95 3,1 s). La misura sull'host Windows è nel campione sotto, in un intervallo diverso. |
| Comandi del Laboratorio verso il PC | 500 cicli completi in 12 ore (`lab_meta_read` 1.000, `lab_git_log` p95 1,5 s, `lab_workspace_snapshot` 257 ms) |
| `omp usage --json` + `omp usage reset --json` | 472 + 472, ≈700 ms ciascuno (poll 90 s, cache 60 s: mai un riuso) |
| Poll della barra superiore | 2.415 giri, 106 ms |
| Avvio: finestra caricata | 0,50–1,21 s dall'avvio del processo |
| Avvio: prima sessione pronta («insediata») | 2,2–3,5 s |
| Avvio: tutte le sessioni pronte (11–13 progetti) | 8,5–29,7 s; un caso a 107 s con 4 progetti |

## Misure di partenza (PC Windows, 2026-12-10 04:07 → 09:30, 323 minuti, Mac abbinato)

Raccolte il 2026-12-10 con `macchina_esegui` (D-P6): copia di `%LOCALAPPDATA%\sh.omp.studio\logs` (37.838 righe di `perf-trace`, 8 avvii dal 2026-12-04 al 2026-12-10). Ogni processo costa 5–10 volte più che sul Mac: qui si concentra il guadagno.

| Grandezza | Valore misurato |
|---|---|
| Processi `git` lanciati | 19.513 (≈60 al minuto); p50 150–320 ms ciascuno (Mac 15–40 ms): circa 13 s di processi `git` per ogni minuto di quiete |
| `status --porcelain=v2` | 2.809, p50 244 ms, p95 1,46 s |
| Identità del repository (tre processi) | 2.612 letture, p50 171 + 162 + 320 ms |
| `fetch` | 510, p50 1,8 s, p95 4,7 s |
| Richieste servite al Mac | `copy_sync_heads` 2.014 (p95 1,37 s), `git_upstream_status` 1.286 (p50 910 ms, p95 3,7 s di sola esecuzione) |
| `omp usage` + `omp usage reset` | 216 + 216, p50 1,2 s e 1,1 s |
| Poll della barra superiore | progetto remoto «Generale»: p50 1,1 s, p95 5,1 s; giro di avvio fino a 14,9 s |
| `omp update --check` all'avvio | 10,8 s |
| Avvio: finestra caricata | 0,37–1,42 s |
| Avvio: prima sessione pronta | 3,0–7,4 s (`rpc_open->ready` 4,1–6,7 s per i progetti non attivi) |
| Avvio: tutte le sessioni pronte (10–11 progetti) | 20,6–115 s |
| Canale RPC bloccato | rapporti `rpc-hang-*.json` fino al 2026-12-09 (11 solo quel giorno): il problema di PF-S5 è attivo su Windows |

## Requisiti

| ID | Stato | Requisito | Scenario concreto |
|---|---|---|---|
| PERF-001 | attivo, approvato il 2026-12-10 (P1, P2) | Nessuna funzione esistente viene tolta o ridotta per guadagnare tempo. Ogni meccanismo sostituito (poll → notifica, CLI → lettura in processo) produce gli stessi dati, verificati da un test di equivalenza sullo stesso input. | Lo stato Git della tessera, del pannello Git e dell'albero file coincide, campo per campo, prima e dopo, sui repository di prova (worktree, shallow, HEAD staccato, merge in corso, packed-refs). |
| PERF-002 | attivo, approvato il 2026-12-10 (P1, P2) | Ogni percorso elencato nel piano ha una misura in `perf-trace.log` (span o marca) prima di essere ottimizzato, e il confronto prima/dopo usa la stessa misura su Mac e Windows. | La riga «avvio» contiene le tappe dal processo al composer; il rapporto della fase 0 riporta i valori per entrambe le macchine. |
| PERF-003 | attivo, approvato il 2026-12-10 (P1, P2) | A Studio fermo (nessun turno, nessun gesto) con progetti condivisi e la macchina abbinata in linea, i processi `git` lanciati sono al massimo 1 al minuto in totale (oggi ≈42). Un cambiamento fatto fuori da Studio (terminale, editor esterno) compare comunque entro 1 s. | Un'ora di `perf-trace.log` a macchine ferme: conteggio dell'ambito `git`; `git commit` da un terminale esterno: tessera aggiornata entro 1 s. |
| PERF-004 | attivo, approvato il 2026-12-10 (P1, P2) | A Studio fermo, le richieste del collegamento sono al massimo 0,2 al minuto per macchina, battito escluso (oggi ≈15). Un cambiamento sull'altra macchina arriva comunque entro 10 s, come chiede R-MI-57. | Commit sul PC a Studio fermo: la tessera sul Mac lo mostra entro 10 s; in un'ora di quiete l'ambito `link` registra al massimo 12 richieste. |
| PERF-005 | attivo, approvato il 2026-12-10 (P1, P2) | Lo stato Git di una copia remota si mostra dall'ultimo stato ricevuto, senza chiamata a ogni apertura: meno di 16 ms dal clic alla tessera aggiornata quando lo stato è già arrivato. | Apertura del pannello Git di un progetto del PC: nessuna riga `git_upstream_status` in `perf-trace.log`, contenuto immediato. |
| PERF-006 | attivo, approvato il 2026-12-10 (P1, P2) | Le letture instradate rimaste non passano dalla WebView dell'host: la latenza oltre il trasporto e l'esecuzione resta sotto i 20 ms, con gli stessi controlli di autorizzazione (R-MI-09). | Span `link` con fasi separate: trasporto, attesa del posto, esecuzione; `acl-coverage` invariato. |
| PERF-007 | attivo, approvato il 2026-12-10 (P1, P2) | All'avvio le schede dei progetti compaiono nel primo frame dell'interfaccia (meno di 100 ms dal caricamento della pagina) e il composer del progetto attivo accetta testo subito, come oggi, mentre omp si avvia. | Avvio con 12 progetti: marca `tabs painted` entro 100 ms da `layout mount`. |
| PERF-008 | attivo, approvato il 2026-12-10 (P1, P2) | Prima sessione pronta entro 1,2 s dall'avvio del processo su Mac (oggi 2,2–3,5 s); tutte le sessioni dei progetti aperti pronte entro 5 s con 12 progetti (oggi 8,5–30 s), senza rallentare il progetto attivo. | Dieci avvii consecutivi: mediana e massimo da `perf-trace.log`. |
| PERF-009 | attivo, approvato il 2026-12-10 (P1, P2) | Lo storico sessioni si apre in meno di 30 ms quando l'indice è aggiornato; la scansione delle cartelle non avviene a ogni apertura o fuoco. Una sessione appena creata compare comunque all'apertura successiva. | Apertura dello storico dieci volte di fila: una sola scansione; nuova chat creata, storico riaperto: la chat c'è. |
| PERF-010 | attivo, approvato il 2026-12-10 (P1, P2) | Riaprendo una sessione dallo storico, gli ultimi messaggi sono visibili in meno di 100 ms dal clic, prima che omp abbia finito di avviarsi; la trascrizione completa e la ripresa restano identiche a oggi. | Sessione di 1.000 messaggi: marca `first paint` entro 100 ms; a sessione pronta il contenuto coincide con quello attuale (test di equivalenza su `mapHistory`). |
| PERF-011 | attivo, approvato il 2026-12-10 (P1, P2) | Una trascrizione lunga non monta tutte le righe: lo scorrimento resta a 60 fps e l'arrivo di un delta non ricalcola le righe fuori schermo. Ricerca nella pagina, ancoraggio dello scorrimento e copia restano come oggi. | Sessione con 300 righe visibili e streaming attivo: nessun frame oltre 16 ms nel profilo della WebView. |
| PERF-012 | attivo, approvato il 2026-12-10 (P1, P2) | Un'anteprima `studio_preview` si mostra e conferma l'esito all'agente in meno di 300 ms per un documento HTML e meno di 600 ms per un componente React, senza rete. Errori, posizione e `snapshot` restano quelli di ANT-009 e ANT-010. | Anteprima offline (rete spenta): si vede e lo strumento riceve l'esito; un errore JSX torna con riga e colonna. |
| PERF-013 | attivo, approvato il 2026-12-10 (P1, P2) | Una modifica in un prototipo del Laboratorio si vede in meno di 300 ms; il runtime non si riavvia se la corsia non cambia e non rilegge l'intero spazio di lavoro. | Modifica di un file su un prototipo di 50 file: un solo file letto, nessun nuovo worker, iframe aggiornato. |
| PERF-014 | attivo, approvato il 2026-12-10 (P1, P2) | Il consumo di quota non lancia `omp usage` più spesso del necessario: una lettura serve tutti i chiamanti fino alla scadenza, e la lettura dopo un turno resta immediata. | Un'ora a Studio fermo: al massimo 12 coppie `usage`; fine turno: valore aggiornato entro 2 s. |
| PERF-015 | attivo, approvato il 2026-12-10 (P1, P2) | I traguardi di PERF-003, PERF-004 e PERF-014 sono protetti da test deterministici (contatori di processi e richieste con orologio finto), che falliscono se un nuovo poll li supera. | Un poll aggiunto per errore a 5 s fa fallire il test di budget. |
| PERF-017 | attivo (P4) | Scorrendo i progetti, tessere e chat del progetto raggiunto seguono ogni passo; albero, editor, superfici del centro, anteprime del Laboratorio e letture legate all'attivazione (rami, stato Git, coda, sottoscrizione dei subagenti, ritiro delle notifiche) partono solo per il progetto su cui ci si ferma: al rilascio del modificatore, dopo 350 ms di pausa con il modificatore tenuto, oppure dopo il disegno della chat con mouse e senza modificatore. Fino ad allora albero ed editor mostrano righe neutre. Una lettura arrivata tardi per un progetto lasciato non compare mai nelle viste di un altro. Sessioni, eventi, salvataggi e lavori espliciti non vengono fermati. Se il fuoco era nel composer, passa al composer della chat d'arrivo. | Ctrl tenuto, A→B→C→D a 110 ms l'uno, letture di B ritardate di 900 ms: nessuna lettura di albero, file, rami o subagenti per B e C; D mostra chat, albero ed editor propri e mai il file di B; la lettera scritta dopo il rilascio finisce nel composer di D; tornando a B bozza e transcript sono intatti. |
| PERF-016 | attivo (P3) | Il movimento segnala i cambiamenti senza accodare lavoro inutile. Con movimento ridotto l'interazione resta completa. | Passare rapidamente tra progetti e corsie, trascinare e rilasciare un divisore, aprire menu e cambiare selezione con mouse e tastiera. Ripetere con animazioni disattivate in Studio e nel sistema. Distinguere tempi misurati, durate grafiche e copertura statica: nessuno da solo dimostra il fattore 100 sull'app. |

## Cutover

Nessun requisito di altri registri viene rimosso. Precisazioni approvate (P2):

| Requisito | Esito | Destinazione |
|---|---|---|
| R-MI-57 (cime delle gemelle rilette ogni 10 s) | mantenuto, meccanismo precisato (D-P3) | Notifica sul cambiamento, impronte nel battito e ripiego periodico; con una versione precedente resta il poll. Il limite «entro 10 s» resta un criterio di accettazione, da provare anche con annunci persi e più progetti. |
| ANT-009, ANT-010 | mantenuti | Stesso esito, errori e snapshot. La conferma è ancora atomica su file: il watcher la rileva senza attendere il prossimo poll, che resta come ripiego. |

## Verifiche

2026-12-13 — PERF-002, misure parziali su Mac (mediana di cinque ripetizioni dopo riscaldamento, ms prima → dopo). Bun: 500 ricerche di un progetto fra 2 × 150 copie, 53,60 → 1,90; 1.000 frammenti su 2.500 messaggi, 12,38 → 5,29. Node: 200 coppie inizio/fine strumento con 12 KB di output senza ascoltatori Remote, 1,91 → 0,23. Misure isolate, non latenza complessiva della GUI né verifica Windows.

| Data | Requisiti | Scenario e risultato | Prova |
|---|---|---|---|
| 2026-12-16 | PERF-017, PERF-016 | Guscio reale via Vite in Chromium headless con ponte Tauri finto (4 progetti, chat di 24 messaggi, file di 400 righe), CPU ×4, 8 ripetizioni, mediane prima → dopo. Ctrl tenuto, A→B→C→D a 110 ms, letture di B ritardate di 900 ms: primo contenuto della chat D dal tasto 142 → 60 ms; albero D 142 → 142 ms; editor D 431 → 255 ms; keydown peggiore 264 → 96 ms; long task 706 → 167 ms; letture IPC di B/C 10/15 → 0/1; comandi RPC di B/C 4/3 → 0/0. Frame con contenuto di un altro progetto dopo il tasto di D 846 → 1 (il frame fra creazione e consegna del tasto). Prima la lettura ritardata di B sostituiva il file di D nell'editor (Monaco condiviso) e la lettera scritta dopo il cambio finiva nel filtro dei file; ora arriva nel composer di D in 13 ms (massimo 24). Tornando a B bozza e transcript sono intatti. Cambio singolo Ctrl+Tab: chat 97 → 70 ms, albero 97 → 165 ms, editor 1052 → 1151 ms (con i 900 ms simulati): albero ed editor arrivano dopo il rilascio di Ctrl. Clic su una tessera: chat e albero del progetto cliccato in 75 ms, nessuna riga neutra residua. | `ricerca/s80-cambio-rapido/` (locale: `measure.mjs`, `mock.js`, `result-*.json`); `test/project-settle.test.ts` 7/7; test mirati 74/74; `npm run check` 0 errori. Limiti: niente WKWebView/WebView2, IPC e omp simulati, Windows non misurato. |
| 2026-12-12 | PERF-016, COL-005 | Verifica parziale. Chromium: menu contestuale di 60 voci fino a Fine ed Esc, scelta saltando una voce disabilitata, digitazione, IME, taglia/incolla, pausa/ripresa, movimento ridotto di sistema e di Studio. Su 20 movimenti del divisore da 260 a 360 px, una sola scrittura al rilascio. In modalità mobile offline a 390 px i pulsanti restano visibili; Macchine e Quote si chiudono con Esc. | Banco temporaneo Vite con componenti reali e gestore del divisore isolato, PWA e 309 smoke test mirati. Il guscio completo non carica i progetti senza IPC Tauri; non verificati tutti gli stati nativi. |
| 2026-12-12 | PERF-016 | Microprova Node, 100 turni con avviso, 1.000 letture a storia stabile, mediana di 5 serie dopo riscaldamento: ricomposizione completa 58,70 ms, indice 0,92 ms, risultati uguali. Non misura il tempo di rendering dell'app. | Confronto in sessione fra `agentHeadsUp` per turno e `TranscriptIndex.headsUpByTurn`; invalidazione su testo e errore tardivi in `test/transcript-index.test.ts`. |
| 2026-12-10 | PERF-002 | Raccolti i log delle due piattaforme; il rapporto distingue budget rispettato, superato e traccia insufficiente. Il confronto controllato dopo la modifica non è ancora stato eseguito. | `scripts/perf-report.mjs`, log di questa sessione e rapporti locali `ricerca/prestazioni/`. |
| 2026-12-10 | PERF-012, ANT-009, ANT-010 | Chromium a rete esterna disabilitata, iframe opaco con CSP di Studio: React e snapshot PNG confermati in 221 ms; eccezione alla riga 4 in 186 ms; errore da timer di 300 ms riportato alla riga 4 in 399 ms. Campione singolo dal frame padre, non tempo dal tool nell'app. | Harness Node/Chromium effimero di questa sessione. |
| 2026-12-10 | PERF-013 | Compilatore reale su due file: prima compilazione 312 ms, ricompilazione 22 ms; nella stessa cornice sandbox passaggio «Prima» → «Dopo» in 57 ms dalla navigazione. Non include salvataggio, watcher, IPC e pubblicazione. | Harness Node/Chromium effimero di questa sessione. |
| 2026-12-10 | PERF-001, PERF-003, PERF-004, PERF-009, PERF-010, PERF-014, PERF-015 | Superati: equivalenza Git (worktree, packed refs, shallow, HEAD staccato, merge, submodule), creazione e modifica dall'esterno anche in una cartella appena creata, recupero dei file dopo conflitto, protocollo precedente, sessione riaperta senza duplicati, un'ora simulata di traffico e quota. I contatori simulati non chiudono i budget sulla coppia reale. | `npm run check` (0 errori, 5 avvisi); `npm run test:smoke` su 37 file (367/367, inclusi `link-budget`, `quota-poll-budget`, `agent-session-recovery`); `cargo check --lib` e test Rust mirati (426 passati, 1 ignorato; `git_state` e `omp_ops` ripetuti dopo la pulizia finale, 12/12 e 41/41). |
| 2026-12-10 | PERF-001 | Gate Nightly Mac superato. `omp` 19.4.10 e Bun 1.4.4 usati isolatamente per verificare il catalogo con `/perf`; nessuna modifica al motore installato. Il watcher verifica solo eventi del repository di prova anche in esecuzione concorrente. Ripristino su disco delle estensioni Diario e Heads-up dopo sostituzione o cancellazione. | `npm run verify:nightly`: 2.272 smoke test, 918 Rust passati e 3 ignorati, catalogo, setup, tipi, Clippy, frontend e relay verdi. |
| 2026-12-10 | PERF-001, PERF-003, PERF-004, PERF-009, PERF-015 | Chiusura della review pre-1.11.0 (RV11-01…12, `docs/PLAN.md`). Windows: `HEAD`/`MERGE_HEAD` riconosciuti senza cassa. Impronta con `refs/remotes` e `FETCH_HEAD`, rami annidati; watcher morto o degradato ⇒ lettura piena. Albero oltre 4.096 cartelle ⇒ modalità degradata senza errore e senza cache; cartelle nuove registrate una volta, a gruppi di 250 ms. Il controllo di sicurezza delle gemelle viaggia nel battito (`git-state-beat/1`): 11 progetti remoti, un'ora con fuoco ogni minuto ⇒ nessuna richiesta oltre le copie, budget rispettato; gemella vecchia al massimo un giro ogni 10 minuti. Backoff del watcher 5 s → 5 min. Chat appena creata visibile anche entro i 2 s dell'accorpamento. Identità senza origin: zero processi. Migrazione dell'indice una volta sola. Ritorno indietro con file «racily clean» verificato correttamente (causa del test instabile della Nightly). | `cargo test --lib` su `git_state`, `link`, `session_index`, `git_read`, copie (74 verdi); `test/link-budget.test.ts`, `test/git-poll-cadence.test.ts`; riproduzione git del caso racy (copia senza data: contenuto in stage; con data: contenuto su disco). Confronto reale Mac↔Windows ancora aperto (RV11-32). |
