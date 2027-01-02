# OMP Studio — Piano di lavoro

Documento operativo. Traccia l'evoluzione del prodotto, il piano di stabilizzazione della 1.2.1 e i criteri di accettazione necessari prima di ogni release stabile.

**Leggere prima:** `PRODUCT.md` (visione e perimetro), `DESIGN.md` (sistema visivo e token), `ARCHITECTURE.md` (architettura tecnica).

---
## Piano — Compatibilità OMP 19.8.9 (2026-12-22)

**Stato: approvato il 2026-12-22.** [Requisiti e prove](requisiti/omp-rpc.md). Perimetro: sette interventi dal confronto 19.7.0 → 19.8.9. Fonte: [pacchetto npm 19.8.9](https://registry.npmjs.org/@oh-my-pi/pi-coding-agent/-/pi-coding-agent-19.8.9.tgz), `CHANGELOG.md`, `rpc-types`, `rpc-wire.generated` e `rpc-mode`. Nessun aumento della versione minima, nessuna sostituzione delle modalità Studio. `/reload` già aggiornato, 12/12 impronte del setup coincidenti: non rigenerarle per il solo numero di versione.

### OMP-00 — Prerequisiti e compatibilità

- Prima del codice registrare gli scenari approvati con ID, fonte e data in `docs/requisiti/`, collegando i registri esistenti. Gli ID OMP qui sono passi di lavoro, non attestazioni di approvazione. Registrare separatamente implementazione e prove.
- Acquisire scambi RPC reali anonimizzati con 19.7.0, 19.8.3, 19.8.7 e 19.8.9. Confrontare avvio, `get_state`, `get_available_commands` e ripresa con le estensioni di Studio caricate. Verificare anche `--no-ui` per `/plan`. Controllare i comandi effettivi, non dedurli dal solo catalogo.
- Centralizzare nel protocollo di Studio i nuovi campi opzionali e gli eventi. Usare le capacità del motore della sessione, non la versione dell'app o del PC che mostra la chat. Distinguere assente, falso e lista vuota; invalidare lo stato al cambio motore/sessione. Per operazioni con effetti diversi sui vecchi runtime usare una versione verificata se manca una capacità esplicita. Mai sondarle eseguendole.
- Verificare il passaggio degli eventi dal processo al riduttore, anche su ripresa e collegamenti remoti. Non replicare eventi effimeri in cronologia. Conservare il comportamento precedente dove il nuovo contratto manca.

### Prima fase — Correttezza della sessione

**OMP-01 · Attività.** In `src/lib/agent/session.svelte.ts` far convergere `todo_updated.phases` e `get_state.todoPhases` sulla stessa sostituzione dell'elenco, senza accodare né perdere fasi o ordine. Mantenere `todo_auto_clear`, promemoria e recupero per motori precedenti. Una risposta di stato avviata prima di un evento non deve annullarlo. Aggiornare le viste già collegate senza interrogare il motore a ogni evento.

**Prova:** un subagente cambia un'attività mentre la chat principale è aperta; la variazione appare prima della fine del turno. Ripetere con `/todo done`, `/todo drop`, elenco vuoto, evento duplicato, risposta tardiva, cambio chat e riapertura. Nessun promemoria residuo a lavoro concluso.

**OMP-02 · Ruoli e preset.** Separare le impostazioni salvate da quelle effettive della chat. Verificare precedenza e persistenza upstream di `modelRoles`, `modelPreset`, configurazione del progetto e `modelRoleStorage: session`. In `src-tauri/src/models_ops.rs` e nel pannello Modelli distinguere origine, destinazione di scrittura e valori ereditati. Per i ruoli di sessione usare solo operazioni supportate da OMP: se il dato effettivo non è esposto, indicarlo come non disponibile e non spacciare il file globale per stato della chat. Non scrivere nei transcript. Aggiornare dopo cambio preset, clear, ripresa e cambio progetto. Preservare ruoli personalizzati, liste ordinate, catene e chiavi sconosciute (FREE-001, FREE-004, SUB-002, SUB-003).

**Prova:** due chat dello stesso progetto con preset diversi, una modifica locale e una globale, riavvio e nuova chat. Confrontare il modello realmente scelto da OMP con quello indicato; verificare che una modifica di sessione lasci invariato il file globale. Coprire preset mancante, override di progetto e ruolo `free`.

**OMP-03 · Un solo gestore per comando.** Tracciare `slashRouter.ts`, catalogo, invio dal composer, pulsanti, estensioni e ripresa. Per ogni ingresso registrare chi esegue il comando e chi pubblica lo stato. Conservare i percorsi Studio; non inoltrare al builtin un comando già consumato. Distinguere uno stato nativo ripreso da una nuova richiesta locale.

| Comando | Comportamento da conservare e verifica |
|---|---|
| `/loop` | Mantenere `studio-loop.ts` e le opzioni Studio, incluso reset dove disponibile. Per un loop nativo leggere `get_state.loop` e `loop_updated`, gestire pausa, termine (`null`) e cambio chat. Mai avviare un secondo ciclo; provare conteggio, durata, `--while`, `--until` e interruzione. |
| `/goal` | Distinguere avvio da `set`, `show`, `pause`, `resume`, `drop`, `budget`. Verificare un solo primo turno, nessuna prosecuzione duplicata dopo pausa o durante un loop. |
| `/guided-goal` | Conservare intervista, bozza e conferma della GUI. Provare avvio con e senza idea, annullamento e ripresa: una sola domanda e un solo obiettivo alla conferma. |
| `/plan` | Conservare revisione, approvazione e vincoli di Piano e Laboratorio. Verificare `on`, `off`, richiesta con testo e `planModeEnabled` senza doppia approvazione né aggiramento delle guardie. Con `--no-ui` non offrire il builtin assente. |

**Uscita:** ripetere da tastiera e da controlli grafici dove presenti, contando richieste e turni. Se emerge una differenza funzionale, documentarla prima di cambiare instradamento. Nessuna rimozione implicita: un eventuale passaggio ai builtin richiede tabella di impatto per ID e conferme dedicate.

### Seconda fase — Controlli del modello

**OMP-04 · Fast.** Leggere `fastModeSupported` insieme a `fastModeEnabled` e `fastModeActive`. Mostrare l'effetto reale separatamente dalla preferenza. Se il controllo non ha effetto, disabilitarlo con spiegazione anche quando Fast è sempre attivo; applicare lo stesso criterio a barra, menu e scorciatoie. Se il campo manca mantenere il comportamento precedente. Riallineare dopo cambio modello e ripresa.

**Prova:** modello commutabile, sempre Fast, non compatibile e runtime senza campo. Cambiare modello durante una richiesta: niente stato vecchio e nessun `set_fast_mode` inutile.

**OMP-05 · Sforzo dei subagenti.** Estendere `get_subagent_model_settings`, `set_subagent_model_settings` e `SubagentModelCard.svelte` (SUB-004…006). Da 19.8.7 esporre `task.capEffortAtParent`, attivo per impostazione predefinita. Spiegare che disattivarlo non rimuove `task.maxEffort`. Non riscrivere il valore assente all'apertura né alterare allowlist e override. In 19.8.5 il limite è fisso: non offrire un interruttore inefficace.

**Prova:** padre con sforzo basso, figlio configurato più alto, limite attivo e disattivo, poi `maxEffort` più restrittivo; verificare lo sforzo risolto dal motore, anche con padre `auto` e `off`. Riaprire le impostazioni e confrontare il file salvato.

### Terza fase — Nuove azioni

**OMP-06 · Dettatura.** *Rimossa il 2027-01-02 su richiesta dell'utente (`docs/requisiti/omp-rpc.md`).* Verificare prima chi acquisisce l'audio: `dictation_levels` misura la cattura RPC di OMP, non un microfono indipendente. Se il composer non usa già tale percorso, integrare l'intero ciclo RPC di avvio, trascrizione, arresto, annullamento ed errore. Abilitare solo con disponibilità confermata e microfono sulla macchina prevista; non avviare implicitamente una registrazione sull'host remoto. Associare livello e trascrizione alla cattura corrente tramite `captureId`. Aggiornare solo l'indicatore, al ritmo degli eventi (massimo 10 Hz), senza salvare livelli o audio. Conservare la bozza, inserire il risultato una volta senza inviare, azzerare l'indicatore alla chiusura.

**Prova:** microfono reale, silenzio, voce, permesso negato, annullamento, seconda cattura con eventi tardivi della prima, scollegamento e cambio chat. Nessun testo nella chat sbagliata. Stato di registrazione leggibile anche senza animazione.

**OMP-07 · Handoff locale.** Aggiungere «Salva riepilogo locale» accanto al passaggio di consegne ordinario. Da 19.8.3 inviare `handoff` con `local: true` solo su motore compatibile. Separare il percorso da `AgentSession.handoff()` che gestisce compattazione e cambio sessione. Mostrare `savedPath` e consentire apertura o copia del percorso sulla macchina corretta. Gestire risposta nulla, nessun contenuto ed errore di scrittura. Nessun ripiego automatico sull'handoff ordinario.

**Prova:** aprire il file generato e verificarne il contenuto; stessa sessione, cronologia e bozza, nessuna richiesta al provider né compattazione. Ripetere con cartella non scrivibile, chat vuota e runtime vecchio. Verificare separatamente l'handoff ordinario.

### Integrazione e chiusura

1. Ordine: OMP-00 → OMP-01…03 → OMP-04…05 → OMP-06…07. Ogni intervento deve poter essere verificato da solo. Per le superfici condivise controllare anche Companion e Remote senza aggiungere controlli non pertinenti.
2. Aggiornare testi IT/EN, catalogo, aiuto e documentazione dei comportamenti visibili. Aggiungere ai due changelog in `[Unreleased]` solo funzioni consegnate, con gli ID dei requisiti coinvolti.
3. Prove mirate di protocollo, riduttore, instradamento e persistenza; `npm run check`, `npm run check:commands`, `npm run check:setup-flow`, `npm test` e, per il backend modificato, `cargo check --manifest-path src-tauri/Cargo.toml` e test Rust pertinenti. Verifica visiva via Vite; prove native nell'istanza esistente, senza avviarne una seconda.
4. Registrare per ID data, runtime, scenario, risultato e prova. Lasciare aperti i casi non eseguiti. Solo dopo le verifiche proporre la pubblicazione; questo piano non autorizza commit di codice, bump o rilascio.

## Piano — Chiusura della review pre-1.11.0 (2026-12-10)

**Stato:** approvato il 2026-12-10 con il modulo della sessione (D-R1…D-R6 come proposte, D-R4 sostituita dalla risposta dell'utente, D-R1 rivista dopo la misura); esecuzione in sequenza nel working tree principale. Fasi 1–4 implementate e verificate con i test il 2026-12-10; restano RV11-27 (prova dell'utente da Hermes sulla Nightly) e la fase 5. **Fonte:** richiesta dell'utente («prepara un plan per risolvere tutti i punti che hai indicato, non solo i più critici») sulla review dei commit `e6915f44..645aae5d` (accesso agenti, ripresa della sessione, prestazioni, omp 19.4.3, DOMPurify). Gate di partenza: `npm run verify:nightly -- --full` verde su macOS (230 s) sul commit `645aae5d`.

**Regole.** Niente stabile finché ogni riga RV11 non ha la sua prova. Le fasi 1, 2 e 3 toccano file distinti e possono andare in tre corsie parallele; la fase 4 integra, la fase 5 pubblica. Le correzioni riguardano funzioni non ancora rilasciate: si aggiornano le voci esistenti di `[Unreleased]` (IT/EN), non si aggiungono voci `Fixed`.

### Decisioni da approvare

| ID | Domanda | Proposta |
|---|---|---|
| D-R1 | Controllo di sicurezza Git dei progetti remoti (H3): oggi una richiesta `git_state_fingerprint` ogni 5 min per progetto, ≈2,2/min con 11 progetti contro 0,2 di PERF-004. | ~~Batch per macchina ogni 10 min~~: il test di budget ha mostrato 17 richieste/ora con 11 progetti, perché il controllo completo delle copie (N×5 min) usa già tutto il budget con 2+ progetti. **Rivista e approvata il 2026-12-10:** l'impronta dei file Git e la salute del watcher viaggiano nel battito (`git-state-beat/1`, campo opzionale `state` di `HeadsAnnounce`): zero richieste; la gemella che non lo annuncia riceve il poll per progetto al massimo ogni 10 min (R-MI-10). |
| D-R2 | R-AGA-24: Principale a terminale con input in sospeso. Oggi il lavoro va in un worktree, il registro chiede un worktree solo se lavora un altro agente. | `blocked` con motivo `terminal_input_pending`, come la quota: niente worktree, il lavoro resta in coda. |
| D-R3 | Ripresa della sessione: i tab ripristinati si aggiungono a quelli aperti, e oggi l'unione finisce nel ricordo della sessione (B2). | Restano aperti accanto agli altri (nessuna modifica non salvata a rischio), ma i tab ereditati da prima della ripresa non entrano nel ricordo finché l'utente non li riapre o li attiva. Alternativa: sostituire i tab chiudendo solo quelli senza modifiche. |
| D-R4 | Accesso agenti nella 1.11.0: R-AGA-17, 18, 20…24 sono «non provati nell'app». | **Risposta dell'utente (2026-12-10):** «l'ho provato già da hermes l'altro giorno, mi manca solo provare a creare nuovi progetti o roba simile, tanto per questo fix faremo un'altra build nightly quindi lo testerò poi con quella e se va bene faccio release 1.11». La prova di RV11-27 la esegue l'utente da Hermes sulla Nightly con le correzioni; l'esito decide la stabile. |
| D-R5 | Tetto delle cartelle osservate dal watcher Git (H4). | 4.096 cartelle per worktree. Oltre il tetto il progetto passa in modalità degradata: niente watch per cartella, controllo completo ogni minuto finché è attivo, segnalato una volta nel log. |
| D-R6 | `GitSafetyClock.hasFocus` mai usato (L4). | Rimuoverlo: con il watcher la distinzione «visibile ma non a fuoco» non serve e il budget di PERF-003 resta più basso. |

### Fase 1 — Git e prestazioni (`bd9b83f7`, `8c03ae44`)

| ID | Problema | Intervento | Prova | Requisiti |
|---|---|---|---|---|
| RV11-01 | H1: su Windows `normalize_for_compare` porta i percorsi in minuscolo e `relative_looks_like_state` (`git_state.rs:1143-1158`) confronta con `HEAD`, `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `REBASE_HEAD`: gli eventi su HEAD si perdono. | Confronto con `eq_ignore_ascii_case` sul primo componente e sul nome finale dei worktree. | Test Rust su tutte le piattaforme con percorsi già in minuscolo (`head`, `worktrees/x/merge_head`) e in forma originale; `git symbolic-ref` dal terminale su Windows: tessera aggiornata entro 1 s. | PERF-001, PERF-003 |
| RV11-02 | H2: l'impronta (`git_state.rs:720-745`) non copre `refs/remotes`, `FETCH_HEAD` né l'albero di lavoro; a watcher morto la tessera resta ferma. | Impronta estesa a `refs/remotes/**` e `FETCH_HEAD`. Salute del watcher esposta al frontend: watcher assente o fallito ⇒ lettura piena a ogni giro di sicurezza invece del solo confronto d'impronta. | Test: `git fetch` che sposta `origin/main` cambia l'impronta; watcher simulato morto + file modificato ⇒ visibile al giro successivo; contatore processi nel budget di PERF-003. | PERF-001, PERF-003, PERF-015 |
| RV11-03 | H3: budget del collegamento sfondato dal controllo di sicurezza dei progetti remoti; giro sequenziale che scarta in silenzio i trigger (`safetyRunning`). | Secondo D-R1 rivista: `beat_state` nel battito, `link:git-state-beat` alla barra solo per le radici cambiate; `GitSafetyRound` salta le gemelle col battito, controlla le altre in parallelo al massimo ogni 10 min e registra il giro saltato. `git_state_fingerprints` resta solo locale (una chiamata per tutti i progetti). | `test/link-budget.test.ts`: 11 progetti remoti, un'ora con fuoco ogni minuto ⇒ nessuna richiesta di sicurezza, budget rispettato; gemella vecchia ⇒ giri distanti almeno 10 min. Rust `the_beat_state_triggers_one_safety_read_per_change`. | PERF-004, PERF-015, R-MI-10 |
| RV11-04 | H4: ogni evento di cartella nuova rifà la visita completa del worktree e registra di nuovo tutte le watch (`git_state.rs:886-1092`), O(n²) e senza tetto. | Coda con debounce (250 ms) delle cartelle nuove; insieme delle cartelle già osservate, si registrano solo le nuove; tetto e modalità degradata secondo D-R5. Verificare quale backend usa `notify` in `NonRecursive` su macOS (FSEvents o kqueue) e annotarlo nel codice. | Test: 200 cartelle create in una raffica ⇒ una visita e 200 `watch`; superamento del tetto ⇒ modalità degradata senza errore di `git_state_watch`. | PERF-003 |
| RV11-05 | M1-perf: `watch()` fallito viene ritentato a ogni `load()` (`gitState.svelte.ts:172-210`). | Backoff per percorso (5 s → 5 min), azzerato al primo successo. | Test con orologio finto: 20 `load()` dopo un fallimento ⇒ tentativi solo alle scadenze del backoff. | PERF-003 |
| RV11-06 | M2-perf: `an_advance_that_cannot_reapply_the_staged_version_rolls_back` è fallito sulla Nightly di `8c03ae44` (`refs/studio/pending-restore/*` rimasto); il verde su `645aae5d` è casuale. `clear` (`restore.rs:256`) ignora l'errore di `update-ref -d`. | **Causa trovata:** `worktree_tree` copiava l'indice con una data nuova; con la versione in stage e quella su disco della stessa dimensione e scritte nello stesso tick (orologio grossolano dei runner Linux) git le riteneva «racily clean» e non rileggeva il file, quindi la verifica del ritorno indietro falliva e il backup restava. `copy_index` conserva la data; `settle` registra l'errore di `clear` e riprova una volta. | Test deterministico `a_racily_clean_file_is_read_on_the_index_copy` (date forzate, `core.checkStat=minimal`); riproduzione con git: copia senza data ⇒ contenuto in stage, con data ⇒ contenuto su disco. | R-MI (integrità Git, F11) |
| RV11-07 | M3-perf: la coalescenza di 2 s di `sessions_list`/`sessions_search` (`session_index.rs:282-301`) nasconde una chat appena creata. | `studio-sessions-refresh` segna le sessioni cambiate; la lettura successiva passa `fresh` e salta l'accorpamento (anche sulla gemella, campo opzionale). | Test Rust `una_sessione_nuova_scavalca_l_accorpamento`: dieci aperture ⇒ una scansione, `fresh` ⇒ scansione. | PERF-009 |
| RV11-08 | M4-perf: `interactive_admission` (`automations/mod.rs:84-110`) attende fino a 60 s con un condvar dentro `async fn` (`pty/mod.rs:1150`; `rpc/mod.rs:3048` gira gia' dentro `spawn_blocking`, la review lo segnalava per errore). | `interactive_admission_async`: a motore pronto sul thread chiamante, altrimenti in `spawn_blocking`; usata dal terminale. | `cargo check`; nessun test dedicato (servirebbe toccare lo stato globale del motore delle automazioni). | PERF-008 |
| RV11-09 | L1: `identity_read` (`git_state.rs:379`) lancia `git remote get-url origin` per ogni repo senza origin a ogni commit/checkout. | Distinguere «origin assente» (risposta certa di gix) da «non leggibile»: ripiego CLI solo nel secondo caso. | Test: repo senza origin ⇒ zero processi `git` nel contatore. | PERF-001, PERF-003 |
| RV11-10 | L2: `write_extension` (`pty/mod.rs:409`) scrive con `fs::write` mentre `prepare_open_prerequisites` (`rpc/mod.rs:2027`) scrive gli stessi file in parallelo. | `fs_atomic::atomic_write` e un lock unico per confronto e scrittura. | `cargo check`; nessun test dedicato (`write_extension` scrive nella cartella vera delle estensioni; l'atomicita' e' quella gia' provata di `atomic_write`). | PERF-008 |
| RV11-11 | L3: `session_index::init` esegue `DROP TABLE IF EXISTS session_folders` a ogni apertura (`session_index.rs:338`). | Migrazione legata a `PRAGMA user_version`. | Test: seconda apertura senza scritture di schema; database vecchio migrato una volta. | PERF-009 |
| RV11-12 | L4: `hasFocus` di `GitSafetyClock` (`gitPoll.ts:20,52`) mai usato. | Secondo D-R6. | `npm run check`; `test/git-poll-cadence.test.ts` verde. | — |

### Fase 2 — Ripresa della sessione (`51f3197c`)

| ID | Problema | Intervento | Prova | Requisiti |
|---|---|---|---|---|
| RV11-13 | B2: l'effetto di `+page.svelte:4030-4048` salva sotto la sessione ripresa l'unione dei tab già aperti e di quelli ripristinati; i tab si accumulano a ogni ripresa. | Logica estratta in un modulo puro testabile accanto a `sessionOpenItems.ts`; durante `restoreSessionOpenItems` il ricordo è sospeso; tab ereditati gestiti secondo D-R3. | Test: corsia `[a]`, ripresa di B salvata `[c]` ⇒ ricordo di B resta `[c]`; chiusura di un tab dopo la ripresa ⇒ ricordo aggiornato; dieci riprese alternate ⇒ nessuna crescita. | da registrare (RV11-17) |
| RV11-14 | M1-ripresa: `+page.svelte:4060` chiama `closeLaneSurface` senza guardare la superficie e chiude browser interno o diagramma. | Chiudere solo se la superficie corrente è `preview`. | Test sul modulo: superficie `browser` o `diagram` invariata dopo la ripresa; `preview` chiusa se la sessione non ne aveva una. | da registrare |
| RV11-15 | M2-ripresa: il ricordo è indicizzato solo per `sessionId`; una sessione ripresa in un'altra corsia o macchina riapre percorsi della radice sbagliata. | Il ricordo porta `laneId`, percorso del workspace e macchina; ripristino solo se coincidono, altrimenti niente tab (la trascrizione riparte comunque). Copre anche la nota bassa sui progetti remoti. | Test: sessione nata in un worktree ripresa sulla Principale ⇒ nessun tab aperto; stessa corsia ⇒ ripristino. | da registrare |
| RV11-16 | M3-ripresa: la firma viene consumata prima del controllo `if (sessionId)` (`+page.svelte:4045-4047`); il primo cambio a sessione non ancora risolta si perde. | Aggiornare la firma solo quando si scrive. | Test: cambio di tab prima della registrazione della sessione, poi registrazione ⇒ cambio ricordato. | da registrare |
| RV11-17 | M4-ripresa: funzione senza registro dei requisiti; lo sfratto delle 200 voci segue l'ordine di scrittura, non d'uso (`sessionOpenItems.ts:80-99`). | Nuovo registro `docs/requisiti/ripresa-sessione.md` con la citazione dell'utente dalla sessione d'origine di `51f3197c` (archivio delle sessioni) e i comportamenti di RV11-13…16; `get` aggiorna l'ordine d'uso. Voce di changelog IT/EN allineata («ultime 200 sessioni usate»). | Test: sessione letta di recente sopravvive a 200 scritture di altre sessioni; registro con una riga di verifica per ogni ID. | §7 di `AGENTS.md` |

### Fase 3 — Accesso agenti (`c1d689ca`…`0217b538`)

| ID | Problema | Intervento | Prova | Requisiti |
|---|---|---|---|---|
| RV11-18 | Deviazione da R-AGA-24: `laneBlockedBy` (`laneOrchestrator.svelte.ts:391`) esce `null` se la superficie non è `gui`. | Secondo D-R2: Principale a terminale con input in sospeso ⇒ `blocked` col motivo; `test/lanes-dispatch.test.ts:115-130`, che oggi fissa `prompt`, aggiornato al nuovo esito. | Test: avvio senza finestra con terminale in sospeso ⇒ `main_blocked`, lavoro in coda, nessun worktree; terminale fermo ⇒ Principale. | R-AGA-24 |
| RV11-19 | Spegnere l'accesso o revocare un client non ferma un comando già consegnato alla WebView (`server.rs:38-41,137-142`; `start` attende fino a 90 s). | Connessioni in un `JoinSet` del ciclo di accettazione (muoiono con `stop()`). I comandi in attesa portano il client: revoca e spegnimento li chiudono (`studio_unavailable`, `unknown`); la WebView chiede `agent_access_command_alive` prima di accodare, avviare, interrompere, presentare, aprire, creare o chiudere. | Rust `revoking_or_disabling_cancels_commands_in_flight`; TS: revoca fra accodamento e avvio ⇒ nessun avvio, nessuna consegna, nessuna chiusura. | R-AGA-04, R-AGA-12 |
| RV11-20 | Lo snapshot genera e trasmette sempre l'HTML statico (`setup.ts:246`, `handler.ts:669-708`); sopra i 12 MB la risposta fallisce e si perde il PNG. | `includeHtml` propagato fino al render host; se la risposta supera il tetto, HTML tolto con `htmlOmitted: "too_large"` e PNG conservato. | Test: snapshot senza `includeHtml` ⇒ nessun HTML generato; DOM da 13 MB ⇒ PNG presente, HTML omesso. | R-AGA-18 |
| RV11-21 | `retainedResults` e `dispatchChoices` (`handler.ts:190-199`) crescono senza limite. | LRU di 200 lavori per mappa (sono indicizzate per lavoro, non per client); nessuna pulizia esplicita alla chiusura: il tetto basta. | Nessun test dedicato (stato interno del handler); il resto del handler resta verde. | R-AGA-13 |
| RV11-22 | `studio_list_projects` con ambito «tutti» restituisce solo i progetti aperti (`handler.ts:368-372`), contro R-AGA-20 e `docs/AGENT-ACCESS.md:29`. | Includere i progetti chiusi registrati, con stato `open`/`closed`, senza percorsi assoluti. | Test: ambito «tutti» con un progetto chiuso ⇒ elencato come `closed`; elenco ristretto invariato. | R-AGA-20, R-AGA-22 |
| RV11-23 | I comandi Tauri delle identità (`mod.rs:1083-1138`) non controllano la finestra, mentre `frontend_ready`/`command_result` sì; la capability vale anche per `companion`. | `main_window_only` su stato, interruttore, creazione, modifica, revoca e `command_alive`. | `cargo check`; nessun test (un `tauri::Webview` non si costruisce nei test unitari). | R-AGA-04 |
| RV11-24 | `projectId` scritto grezzo nel log di audit (`mod.rs:875-884`): un agente può iniettare righe o sequenze ANSI. | Validazione all'ingresso come per i nomi dei client (niente caratteri di controllo, lunghezza massima) ⇒ `invalid_argument` senza effetti. | Test: `projectId` con `\n` o `\x1b` rifiutato; log invariato. | R-AGA-05 |
| RV11-25 | Il timeout restituisce `outcome: unknown` anche per le letture (`mod.rs:929-938`). | `unknown` solo per le operazioni mutanti; `none` per `status`, `list_*`, `get_job`, `get_preview_snapshot`. | Test per ciascuna famiglia di operazioni. | R-AGA-13 |
| RV11-26 | Token da 244 bit (due UUIDv4, `mod.rs:351-359`) contro i 256 del registro. | 32 byte da `getrandom`, codificati come oggi; i token emessi restano validi (si confronta l'impronta). | Test: nuovo token di 256 bit; token vecchio ancora accettato. | R-AGA-03 |
| RV11-27 | R-AGA-17, 18, 20…24 «non provati» nell'app; l'unica prova dal vivo dello snapshot ha dato `render_failed`. | Secondo D-R4, sulla Nightly con le fasi 1–3: client di prova creato dall'utente in Impostazioni, `agent-mcp/smoke.mjs` dal terminale contro lo Studio in esecuzione per elenco, accodamento, avvio sulla Principale, Principale occupata ⇒ worktree, presentazione, snapshot PNG, revoca. Su Windows: interruttore disabilitato e nessun socket. | Righe di verifica datate in `docs/requisiti/accesso-agenti.md` con l'output dello smoke; domanda aperta chiusa. | R-AGA-17, 18, 20…24 |

### Fase 4 — Igiene del rilascio

| ID | Intervento | Prova |
|---|---|---|
| RV11-28 | Voce DOMPurify in `CHANGELOG.md`/`CHANGELOG.en.md`: la libreria filtra anche i moduli ask e i diagrammi Mermaid, non solo le anteprime SVG. | Diff dei due changelog allineato. |
| RV11-29 | Voci di `[Unreleased]` dell'accesso agenti e della ripresa della sessione allineate al comportamento finale (D-R2, D-R3, D-R4), con gli ID dei requisiti. | Confronto voce ↔ codice, stesse posizioni nei due file. |
| RV11-30 | `docs/progetto/domande-aperte.md`, registri `prestazioni.md` e `accesso-agenti.md` aggiornati con le prove delle fasi 1–3. | Ogni ID toccato ha una riga di verifica datata. |

### Fase 5 — Verifica e rilascio

| ID | Passo | Prova |
|---|---|---|
| RV11-31 | `npm run verify:nightly -- --full` su Mac; `cargo test` e `npm test` su Windows con `macchina_esegui` (copre RV11-01 e le console di `645aae5d`). | Entrambi verdi. |
| RV11-32 | Nightly (protocollo di `AGENTS.md` §2), poi 48 ore d'uso su Mac e Windows; `scripts/perf-report.mjs` sui `perf-trace.log` di un'ora di quiete. | PERF-003 ≤1 `git`/min, PERF-004 ≤12 richieste/ora per macchina, nessun errore di watcher nel log. Chiude la domanda aperta sul confronto prima/dopo. |
| RV11-33 | Aggiornamento reale 1.10.0 → Nightly con installer Windows e portachiavi macOS. | R-MI-66 verificato (domanda aperta del 2026-11-30). |
| RV11-34 | `npm run release -- 1.11.0` e pipeline stabile (`AGENTS.md` §3). | Installer di tutte le piattaforme nella release `v1.11.0`. |

---
## Piano — Prestazioni ×100 (2026-12-10)

**Stato:** approvato il 2026-12-10 con il modulo della sessione (D-P1…D-P6 come proposte). Lavoro nel working tree principale; la proposta di corsia isolata è scaduta senza scelta. **Fonte:** richiesta dell'utente («punta a rendere studio 100 volte più veloce, all'avvio, nella gestione di multi-istanza, nel recupero delle sessioni, nelle anteprime, nella gestione git. Non introdurre recessioni, non togliere funzionalità»); log di partenza di Mac e Windows, raccolti senza rilanciare Studio, e indagine su avvio, collegamento, sessioni, anteprime e Git.

**Requisiti:** `docs/requisiti/prestazioni.md`, PERF-001…015 (approvati il 2026-12-10). Misure di partenza nello stesso registro.

**Dove puntare al ×100.** Eliminare lavoro inutile a riposo e chiamate che l'interfaccia può sostituire con un dato già aggiornato. Tenere separati «primo contenuto visibile» e «operazione realmente conclusa»: mostrare prima una scheda, una trascrizione o un dato Git ricevuto non accelera la WebView, il processo `omp`, il server Git o la rete. Il successo si misura per percorso, non con un unico moltiplicatore.

**Regole comuni.**
- Prima misura, poi ottimizza (PERF-002): ogni intervento ha lo span che lo misura e il confronto prima/dopo su Mac **e** Windows (con Sophos un `git.exe` costa molto più che su macOS; il guadagno maggiore è lì).
- Equivalenza prima di sostituzione (PERF-001): ogni lettura nuova (cache, notifica, `gix`) ha un test che confronta il risultato con il percorso attuale sugli stessi repository di prova.
- Collegamento compatibile (R-MI-10): una macchina che non annuncia la nuova capacità continua a ricevere e servire i poll di oggi.
- Interruttore per gli interventi a rischio medio/alto (D-P5): il percorso vecchio resta raggiungibile per una Nightly, poi si toglie con un taglio pulito.
- I budget diventano test (PERF-015): contatori di processi e richieste con orologio finto.

### Decisioni (approvate il 2026-12-10)

| ID | Domanda | Proposta |
|---|---|---|
| D-P1 | Letture Git in processo con `gix` (gitoxide) invece di lanciare `git`? Nuova dipendenza Rust, build più lunga. | Sì, solo per letture (rif, identità, rami, HEAD, configurazione); scritture, fetch, merge, rebase restano sulla CLI. Test differenziale `gix` ↔ CLI. |
| D-P2 | React, ReactDOM, Babel, Tailwind e lucide delle anteprime spediti dentro Studio (≈4 MB) invece che da unpkg/cdn.tailwindcss.com? | Sì: servono dal server di anteprima con cache immutabile, funzionano offline; Babel solo come ripiego quando la precompilazione fallisce. |
| D-P3 | R-MI-57: sostituire la rilettura ogni 10 s delle cime con l'annuncio della gemella e l'impronta nel battito? | Sì, mantenendo il limite «entro 10 s» e un controllo completo ogni 10 minuti. |
| D-P4 | All'avvio tutti i progetti aprono subito la sessione omp (oggi) o solo l'attivo e gli altri dopo? | Tutti, come oggi (auto-avvio, programmati e coda ne dipendono), ma con priorità: prima l'attivo, poi gli altri con concorrenza limitata e senza contesa sul primo. |
| D-P5 | Interruttori di ritorno al percorso vecchio? | Sì per PF-G4, PF-L2, PF-L3, PF-S3, PF-A2: impostazione nascosta in `settings.json`, tolta dopo una Nightly senza segnalazioni. |
| D-P6 | Misura su Windows | Fase 0 lanciata sul PC con `macchina_esegui` (lettura di `perf-trace.log` dopo un'ora di quiete e dieci avvii), senza azioni manuali. |

### Fase 0 — Strumentazione e misure di partenza (PERF-002)

| ID | Intervento | Prova |
|---|---|---|
| PF-0.1 | Origine dell'orologio in `main()` (oggi `STARTED` parte dentro `setup`, `perf_trace.rs:24`); span per ogni modulo di `setup` (`lib.rs:707`: log, automazioni/SQLite, presenza, watcher, remote, link, agent_access); marche web `layout mount`, `settings ready`, `projects ready`, `tabs painted`, `session requested`, `rpc_open returned`, `ready frame`, `transcript page k`, `composer ready` (esiste), `terminal ready`. | Riga di avvio completa in `perf-trace.log` su Mac e PC. |
| PF-0.2 | Span di comando intero (non solo del processo) per `git_diff_stats`, `project_git_status`, `git_upstream_status`, `copy_sync_heads`, `sessions_list`, `sessions_search`, `parse_session_file`, `studio_preview_publish`, `lab_workspace_snapshot`, compilazione Lab; contatori di cache colpita/mancata. | Ogni intervento delle fasi 1–5 ha la sua riga. |
| PF-0.3 | Fasi del collegamento in `invoke_inner`/`call_peer_body`: apertura dello stream sulla connessione esistente, invio, primo byte, corpo; lato host separare `dispatch` ed esecuzione. | Correlare la stessa richiesta sui due host. Nei campioni disponibili la p50 di esecuzione su Windows (~910 ms) è vicina alla p50 totale osservata dal Mac (~933 ms), ma le finestre temporali non coincidono: non attribuire la differenza al trasporto. |
| PF-0.4 | Anteprime: dall'evento `preview://new` all'apertura, `load`→conferma dell'iframe, byte scaricati dalla rete dentro l'iframe; Laboratorio: montaggio di `LabPreview` con il motivo. | Tempo dell'anteprima scomposto. |
| PF-0.5 | Script `scripts/perf-report.mjs` (solo lettura del log): riassunto per ambito/etichetta, tappe di avvio, budget al minuto. Rapporto di partenza in `ricerca/prestazioni/` su Mac e PC (D-P6). | Due rapporti con gli stessi campi. |

### Fase 1 — Guadagni immediati a basso rischio

| ID | Requisiti | Intervento | Prova |
|---|---|---|---|
| PF-Q1 | PERF-003 | Identità del repository: TTL da 2 s a 10 min (`github/sync.rs:872`); l'impronta usa la cartella Git risolta (nei worktree `.git` è un file e oggi l'impronta resta a zero) e include `packed-refs`/rif del ramo per la radice. Letture `.git/config`/`shallow` dirette invece di due processi. | Test Rust: cambio di origin, clone reso shallow, worktree di corsia → identità aggiornata; −9.500 processi ogni 12 h. |
| PF-Q2 | PERF-014 | Quota: TTL della cache (`omp_ops.rs:664`, 60 s) allineato al poll (`quota.svelte.ts:127`, 90 s) e lettura dopo fine turno che invalida; le due chiamate `usage` in un solo giro single-flight. | Test della cache con orologio finto; −2 processi omp ogni 90 s. |
| PF-Q3 | PERF-004 | Poll del collegamento dichiarati `background` (`copySync.svelte.ts:395`, `TopBar.svelte:464`, `lab/api.ts:80-113`): non occupano posti dei gesti e non accendono il chip «Macchine», e `heldByGesture` non sospende più i giri per colpa dei poll stessi. | `test/pending-calls.test.ts`, `test/backend-router.test.ts`. |
| PF-Q4 | PERF-013 | Laboratorio: il runtime vive con la corsia, non con il montaggio di `LabPreview` (`LabPreview.svelte:331-339`, `runtime.svelte.ts:371-379`): niente più 500 cicli `watch_start`+snapshot+ricompilazione in 12 ore. | Test del ciclo di vita del runtime; contatore di montaggi. |
| PF-Q5 | PERF-003 | `git_last_commit` con un solo `log -1 --name-status --numstat` invece di tre processi (`projects/mod.rs:2026-2060`). | Test di equivalenza sul parser esistente. |
| PF-Q6 | PERF-012 | Server di anteprima: cache immutabile per `/_vendor/**` e risorse con hash, `no-store` solo sul documento (`lab/preview_server.rs:329,360,381`). | Test Rust delle intestazioni. |
| PF-Q7 | PERF-008 | Avvio: un solo caricamento di `settings.json` condiviso da tema, impostazioni, progetti e aggiornamenti (oggi 4); `omp update --check` e `omp usage` dopo il primo `composer ready`, non durante; `external_route` in un solo lotto. | Marche di avvio prima/dopo. |
| PF-Q8 | PERF-009 | Storico sessioni: una query con `LEFT JOIN` al posto di una `get_title_for_session` per riga (`omp_ops.rs:1750-1786`). | Test Rust su `session_index`. |
| PF-Q9 | PERF-011 | `content-visibility: auto` con dimensione intrinseca sulle righe della trascrizione (`Transcript.svelte`). | Profilo della WebView su sessione lunga; `transcript-index.test.ts`. |
| PF-Q10 | — | `studio.log`: 46.842 righe `INFO link` per `rpc_send` e simili passano a livello debug o a un riassunto al minuto. | Un'ora di log: righe `link` per minuto. |

### Fase 2 — Git: uno stato per repository, aggiornato da eventi (PERF-001, 003, 005)

| ID | Intervento | Prova |
|---|---|---|
| PF-G1 | Servizio Rust `GitState` per repository: una lettura combinata (`status --porcelain=v2 --branch -z`, `diff HEAD --numstat -M`, rif locali) con coalescenza (più chiamanti nello stesso istante → una lettura) e generazione numerata. TopBar, pannello Git, albero file e `gitDiffStore` leggono lo stesso stato invece di quattro letture separate. Le differenze di semantica di oggi (`-u` normale contro `-uall`, `-M`) si mappano esattamente. | Test di equivalenza campo per campo con i comandi attuali su repository di prova; `tm-git-panel-snapshot.test.ts`, test `git_diff_stats_*`. |
| PF-G2 | Watcher `notify` su cartella Git risolta (`HEAD`, `index`, `refs/**`, `packed-refs`, `MERGE_HEAD`, `rebase-*`) e sull'albero di lavoro (rispettando `.gitignore`, come `file_watch.rs`), debounce 200 ms: invalida `GitState` ed emette `git://state` al frontend. I poll di 15/60 s diventano un controllo di sicurezza: ogni 5 minuti e al fuoco per il progetto attivo; per gli altri un confronto dell'impronta dei file Git (mtime, nessun processo) che lancia `git` solo se cambiata. | Test Rust: commit, checkout, add, modifica e creazione di un file, merge in corso → evento entro 300 ms; nessun evento a riposo; watcher perso (cartella rinominata) → il controllo di sicurezza recupera. |
| PF-G3 | `fetch` con `-c gc.auto=0 --no-auto-gc`; nessun fetch se l'ultimo ha meno di 5 minuti e la cima remota annunciata dalla gemella non è cambiata. | Test di `backgroundJobs`. |
| PF-G4 | (D-P1) Letture in processo con `gix`: rif e cime (`for-each-ref`, `copy_sync_heads`), identità, elenco rami, `rev-parse`, `worktree list`, `is-inside-work-tree`. La CLI resta per tutte le scritture e per `status`/`diff` finché `gix` non è equivalente sui casi di prova. | Test differenziale `gix` ↔ CLI su: worktree, packed-refs, shallow, HEAD staccato, rami con maiuscole (R-MI-35), submodule, repository grandi. Su Windows: processi `git` per minuto prima/dopo. |
| PF-G5 | Opzionale, per comando: `-c core.untrackedCache=true` sulle letture di stato (nessuna scrittura della configurazione dell'utente); `core.fsmonitor` solo se l'utente lo ha già. | Misura di `status` su repository grande. |

Invarianti da non toccare: `SyncGuard` di `copies.rs`, `GIT_OPTIONAL_LOCKS=0` sulle letture, riconciliazione delle cime in `copy_sync`, guardie di `advance`/`git_fast_forward_upstream` (R-MI-27, 47, 57, 58, 71).

### Fase 3 — Collegamento fra macchine: annunci invece di domande (PERF-004, 005, 006)

| ID | Intervento | Prova |
|---|---|---|
| PF-L1 | Capacità `git-state/1` annunciata all'hello. Senza capacità sull'altra macchina tutto resta come oggi (R-MI-10). | Test Rust di negoziazione con peer vecchio. |
| PF-L2 | (D-P3) L'host pubblica `git://state` (cime + stato riassunto) per i progetti condivisi sul flusso `WatchState` esistente (`host.rs:262-337`, `Reply::Event`, `Resync` sul ritardo), aggiunto a `HOST_EVENTS`/`REMOTE_EVENTS` con il confinamento delle radici. Il chiamante tiene uno specchio per (macchina, progetto): tessera, pannello e `copySync` leggono lo specchio. `copy_sync` parte solo quando le cime annunciate differiscono. | Commit sul PC → tessera sul Mac entro 10 s senza richieste; `copy-round`, `copy-busy`, `copy-sync-retry`, `copy-align`. |
| PF-L3 | Impronta delle cime (hash di 8 byte) nel battito di 10 s già esistente (`mod.rs:191`): se diverge dallo specchio, una sola lettura. Controllo completo ogni 10 minuti, al fuoco, al ritorno in linea, dopo `Resync`. | Annuncio perso simulato → recupero entro 10 s. |
| PF-L4 | Letture instradate senza passare dalla WebView dell'host (`dispatch`, `mod.rs:1892-1913`, oggi `webview.on_message`): tabella diretta per i comandi Rust con `scope` `read` del catalogo, stessi controlli di autorizzazione e confinamento di oggi, in una sola funzione condivisa con il percorso attuale (niente doppioni dell'ACL). I comandi che vivono nel frontend dell'host restano sul percorso attuale. | `acl-coverage.test.ts`, test `link::`; latenza oltre il trasporto < 20 ms (PF-0.3). |
| PF-L5 | Laboratorio remoto: con PF-Q4 il runtime non si riavvia; `lab_workspace_snapshot` incrementale per percorsi cambiati (l'evento `lab://changed` li porta già e oggi sono ignorati, `runtime.svelte.ts:124-131`); `lab_git_log` solo a fine turno. | Contatori di richieste Lab per ora. |
| PF-L6 | Specchio delle sessioni remote (elenco) aggiornato da evento come PF-L2, invece di una lettura completa per copia a ogni apertura dello storico. | `test/session-copies.test.ts`. |

### Fase 4 — Avvio e recupero delle sessioni (PERF-007…011)

| ID | Intervento | Prova |
|---|---|---|
| PF-A1 | Istantanea delle schede (ordine, nomi, macchina, stato ultimo noto) in `localStorage` scritta a ogni cambio: il primo frame mostra le schede, poi si riconcilia con `settings.json`. Mai il setup su uno stato vuoto transitorio (requisito di `setup.md`). | `project-identity-startup.test.ts`, `tasks-store`, `lanes-store`; marca `tabs painted`. |
| PF-A2 | (D-P4) Apertura delle sessioni con priorità: il progetto attivo per primo, gli altri con concorrenza limitata (misurata: 2–3) dopo il suo `ready`, senza `open_gate` che serializzi il primo dietro agli altri. Preparazione una volta per avvio, fuori dal percorso di apertura: binario omp, overlay ed estensioni verificate (oggi `stat` per estensione a ogni apertura, `rpc/mod.rs:2018-2070`). | `rpc-open-lifecycle.test.ts`; dieci avvii: PERF-008. |
| PF-A3 | `setup` Rust: SQLite delle automazioni, vassoio e letture di configurazione fuori dal thread principale dove non servono alla finestra; `quota::request_usage_refresh` dopo il primo `composer ready`. | Span di `setup` (PF-0.1). |
| PF-A4 | Indice delle sessioni: `sessions_list` legge solo l'indice; la sincronizzazione delle cartelle avviene nel lavoro di fondo e, in linea, solo per la cartella il cui mtime è cambiato. | `session_index` `test_incremental_refresh`; nuova chat visibile alla riapertura (PERF-009). |
| PF-S1 | Ripresa con trascrizione dalla coda del JSONL: Rust legge le ultime N voci del file della sessione (percorso già noto) e le passa a `mapHistory`; l'interfaccia le mostra subito, poi la trascrizione di omp sostituisce quella provvisoria quando coincide (stessi id di voce). | Test di equivalenza fra trascrizione dal file e da `get_messages_page` sulle sessioni di prova (strumenti, sotto-agenti, diramazioni, compattazioni); `agent-session-recovery.test.ts`. |
| PF-S2 | `rebuildTranscript`: prima pagina dalla coda (più recente) e pagine successive in parallelo al disegno invece di 64 messaggi in serie (`session.svelte.ts:530,2597`). | Sessione di 1.000 messaggi: numero di giri e tempo. |
| PF-S3 | `reopen` della sessione già aperta non chiude e rilancia omp (`session.svelte.ts:1425-1443`); `session_move_redirect` negativo ricordato per sessione. | `rpc-open-lifecycle`, `session-move-safety`. |
| PF-S4 | Finestra di trascrizione virtuale misurata (sopra PF-Q9) se il profilo mostra ancora frame oltre 16 ms; ricerca, ancoraggio e copia come oggi. | Profilo della WebView; test della finestra. |
| PF-S5 | Flusso del canale RPC: i frame di avanzamento (`tool_execution_update`, `subagent_progress`) si fondono in Rust per id prima del canale Tauri, l'ultimo vince. I rapporti `rpc-hang-*.json` del 27/11 mostrano il canale fermo con 31.884 frame in coda. Da verificare se è già risolto (nessun rapporto dopo il 27/11); se sì, resta solo un test di non regressione. | Burst di 50.000 frame in test: memoria e ritardo limitati. |

### Fase 5 — Anteprime (PERF-012, 013)

| ID | Intervento | Prova |
|---|---|---|
| PF-P1 | (D-P2) Librerie delle anteprime spedite in `static/` e servite da `/_vendor/` (PF-Q6), CSP `'self'` dove oggi c'è la rete (`prototype/wrapper.ts:42,101,128-131`). | Anteprima a rete spenta; test del wrapper. |
| PF-P2 | Un solo disegno per anteprima: l'iframe visibile e quello nascosto della conferma (`PreviewRenderHost.svelte:63-135`) condividono il documento per hash; la conferma viene dall'iframe che l'utente vede quando è montato, dall'host nascosto solo quando non lo è (ANT-009, «anche se l'utente guarda un'altra superficie»). | `preview-refresh.test.ts`, `preview-harness.test.ts`. |
| PF-P3 | TSX precompilato con esbuild-wasm (già nel Laboratorio) in un worker persistente; Babel nell'iframe solo come ripiego. Errori con riga e colonna del file come oggi. | Test con errori di sintassi JSX: stessa posizione di Babel. |
| PF-P4 | Conferma all'estensione tramite evento invece della lettura di `<id>.ack.json` ogni 150 ms (`extensions/studio-diagram.ts:748-767`), file come ripiego; pulizia di ack e JSON di scambio a tempo, non a ogni conferma (`previews.rs:335`). Attesa di quiete dell'harness (400 ms, `harness.ts:180-200`) ridotta in base ai segnali reali (nessun fetch o timer in corso). | `studio-preview.test.ts`; tempo di conferma. |
| PF-P5 | Laboratorio: worker di compilazione persistente con `context()` incrementale (oggi un `new Worker` per compilazione, `lab/compiler.ts:395`); iframe aggiornato senza `{#key publishSeq}` quando cambia solo il bundle. | `lab-indica.test.ts`; PERF-013. |
| PF-P6 | `PreviewViewer`: al fuoco della finestra rilegge il file solo se mtime/hash è cambiato (oggi rilegge sempre, anche dall'altra macchina). | `file-reload-decision.test.ts`. |

### Fase 6 — Budget come test e verifica finale (PERF-015)

- Test Rust con contatore dei processi in `run_git_in`/`run_git_network` e orologio finto: un'ora simulata a riposo sotto PERF-003.
- Test TS dei poll (orologio finto) per collegamento, quota, TopBar, copie: sotto PERF-004 e PERF-014.
- `scripts/perf-report.mjs --since <epoch_ms> --until <epoch_ms> --check`: confronta un'ora di quiete dopo il riscaldamento delle due build. I tracciati storici sono un riferimento, non il confronto controllato. Per i gesti ripetibili registrare p50/p95 su fixture identiche e separare prima apertura e aperture successive; per l'avvio usare una sola istanza, con prova separata su profilo vuoto e profilo con più progetti.
- Verificare anche utilizzo CPU e memoria a riposo, memoria con progetti/anteprime aperti, volume IPC, dimensione del pacchetto e tempo di risposta a tastiera. Nessuna promozione se uno scenario funzionale fallisce, un permesso cambia o una metrica protetta peggiora oltre la variabilità della misura.
- Prima del rilascio, `npm run verify:nightly -- --full`; sulla Nightly, prova d'uso Mac↔Windows e matrice con solo un peer aggiornato. Esercitare anche riconnessione, commit esterno, ripristino di un conflitto, ripresa con domanda in corso e anteprima di un server di sviluppo inoltrata (R-MI-40). Il server di sviluppo e Browser Studio non cambiano percorso senza un collo di bottiglia misurato.
- Le notifiche fra gemelle non sostituiscono il fetch da `origin` (R-MI-58): un push da un terzo computer non cambia l'impronta di nessuna gemella. Misurare il costo di `origin` separatamente, ma includerlo nel budget totale PERF-003; non diradare il fetch per far risultare verde il budget.
- Set di prova: profilo vuoto e profilo con 12 progetti (copie locali, gemelle in linea e spente); chat breve e chat lunga con compattazione e diramazione; anteprima HTML, TSX, snapshot e modifica nel Lab; Git con modifica esterna, worktree e `origin` remoto. Registrare per ogni gesto prima risposta visibile ed esito effettivo, escludendo dai percentili solo prove interrotte e riportandole a parte. Il segnale misurato nel browser isolato non chiude i requisiti dell'app desktop.

### Ordine e dipendenze

1. Fase 0 (tutto il resto si misura con essa).
2. Fase 1, in una sola fetta: interventi indipendenti, rischio basso.
3. Fase 2 prima della 3: lo specchio remoto pubblica lo stato di `GitState`.
4. Fasi 4 e 5 in parallelo alle 2–3 (file diversi: `session*`, `rpc/`, `prototype/`, `lab/`). File condivisi: `+page.svelte` (avvio e anteprime) e `link/mod.rs` (PF-L4 e PF-0.3): un solo proprietario per fase.
5. Fase 6 e prova a due macchine.

### Traguardi attesi

| Grandezza | Oggi (Mac) | Obiettivo | Fattore |
|---|---|---|---|
| Processi `git` a riposo | ≈42/min in totale | ≤1/min in totale | ≈40× (più alto su Windows, dove ogni `git.exe` costa di più) |
| Richieste del collegamento a riposo | ≈15/min | ≤0,2/min | ≈75× |
| Stato Git di una copia remota | 933 ms (p95 3,1 s) | <16 ms dallo specchio | >50× |
| Processi `omp usage` | 2 ogni 90 s | ≤2 ogni 5 min a riposo | ≈3× |
| Schede all'avvio | dopo `projects.ready` (da misurare) | primo frame | da misurare |
| Prima sessione pronta | 2,2–3,5 s | ≤1,2 s | 2–3× |
| Tutte le sessioni pronte (12 progetti) | 8,5–30 s | ≤5 s | 2–6× |
| Ultimi messaggi di una sessione riaperta | avvio omp + pagine (da misurare) | <100 ms | 10–30× (stima) |
| Anteprima React | CDN ×2 iframe + Babel + 400 ms (da misurare) | <600 ms offline | da misurare |
| Cicli del runtime Lab a riposo | 500 in 12 h | 0 | — |

### Esito dell'implementazione

- Nel working tree: stato Git condiviso e invalidato da eventi, letture Git in processo ove compatibili, notifiche delle gemelle con percorso precedente per peer non aggiornati, priorità alla chat attiva, transcript provvisorio separato dallo storico autorevole, anteprime con librerie locali e compilatore Lab riutilizzato. Gli interruttori `perfLegacy` si leggono all'avvio, prima della negoziazione fra peer.
- Preflight Nightly verde su Mac, con `omp` 19.4.10 isolato: catalogo e setup allineati, tipi, Clippy, 2.272 smoke test e 918 test Rust superati (3 ignorati), build frontend e controlli relay superati. Prove Chromium con sandbox e CSP reali: React offline, PNG, errore immediato e ritardato con posizione, aggiornamento del Lab. Dettagli nel [registro](requisiti/prestazioni.md#verifiche).
- Si conservano la CLI se la lettura in processo non è equivalente, la lettura di `origin` di R-MI-58 e il controllo del file di conferma quando il watcher non consegna l'evento. Nessuna virtualizzazione aggiuntiva oltre `content-visibility` senza profilo della WebView (PF-S4); PF-G5 resta un esperimento opzionale.
- **Non chiuso:** confronto prima/dopo su build installate Mac↔Windows, freschezza con versione mista e annunci persi, budget totali con i fetch da `origin`, soglie di avvio e recupero. Con molti repository le impronte del battito ruotano: verificare la soglia di R-MI-57 per un annuncio perso fuori dalla finestra del battito. Le prove in fixture non attestano un ×100 end-to-end.

---

## Piano di stabilizzazione 1.11.0 — quarta review (2026-12-03)

**Stato:** approvato il 2026-12-03 con il modulo della sessione (D-F1, D-F2, D-F4 come proposte; **D-F3 con l'alternativa «permesso File»**), implementazione di tutte le fette autorizzata. Nessun bump, tag, push o Nightly senza autorizzazione separata. **Fonte:** review di `v1.10.0..40cf94ff` (157 commit) con cinque reviewer paralleli (link/RPC, copie Git, frontend multi-macchina, updater/setup, funzioni nuove) più CI e preflight, poi richiesta dell'utente del 2026-12-03 «prepara un plan completo per sistemare tutti gli errori riscontrati non solo i blocker e high». I punti marcati ✔︎ sono stati riletti nel codice dal coordinatore; gli altri vengono dalla lettura dei reviewer e la prima mossa della fetta è confermarli con un test che fallisce.

**Esito dell'implementazione (2026-12-03).** Tutti i 33 punti F11 sono nel working tree, con i test elencati in `docs/requisiti/{multi-istanza,setup,file-esterni,installer-windows}.md`. Un secondo reviewer indipendente ha letto il diff e trovato regressioni, corrette in un secondo giro: la lista di header ammessi di L1 bloccava gli allegati della chat remota (ora si toglie solo `x-studio-authenticated-peer`); la base del turno di G3 perdeva i file del turno precedente; G4 rifiutava dopo che la destinazione aveva già applicato le modifiche e non conservava lo stage completo; il rebase di G1 senza `--fork-point`; «Annulla» della scheda inerte durante lo spostamento (S2/S3); L3 non chiudeva subito l'altro schermo; E4 smetteva di osservare i file a ogni riconnessione; U4 rilanciava il binario rotto a ogni ricerca; U8 metteva `--nightly` dentro le virgolette. **Verifica:** `npm run verify:nightly -- --full` verde su Mac con il nuovo gate `relay` (JS 2155 test, relay 203, Rust 851 superati, 3 ignorati; clippy pulito). Restano le prove reali di § 9 e la verifica su Windows.

**Punto di partenza:** `npm run verify:nightly -- --full` verde su Mac (182 s); `npm run release -- --check` allineato a 1.10.0; changelog IT/EN con stessi titoli e 179 voci in `[Unreleased]`. Rosso il workflow «Immagine del relay» da tre push (`check:web`), che il preflight non esegue. Nessuno dei difetti sotto è coperto da test.

**Perimetro:** tutti i punti P0…P3 della quarta review. Prefisso **F11**; priorità P0 = blocco del rilascio, P1 = alta, P2 = media, P3 = bassa. Requisiti esistenti mantenuti, nessuna rimozione (AGENTS §7). Le correzioni di funzioni nate dopo la 1.10.0 non diventano voci `Fixed` (D-T6): si corregge il testo della voce `Added` solo dove oggi promette qualcosa di falso.

### Decisioni (approvate il 2026-12-03)

| ID | Domanda | Proposta |
|---|---|---|
| D-F1 | Abbinamento in rete locale: come protegge la macchina che avvia? | Conferma delle 6 cifre su **entrambi** gli schermi: la macchina che sceglie mostra le cifre con «Coincidono» / «Annulla» e chiama `add_peer` solo dopo il sì; il rifiuto chiude anche l'altro lato. Alternativa scartata: salvare l'altra macchina in sola Lettura fino a una promozione manuale (cambia il flusso e la voce R-MI-53). |
| D-F2 | Commit di fine turno trovato `busy`: cosa succede? | Il frontend conserva la base del turno e ritenta con attesa crescente (2, 5, 15, 30, 60 s, poi a ogni fine del giro delle copie); se intanto parte un nuovo turno, la base vecchia resta valida per i percorsi non ancora committati (unione delle basi), così nessun file esce dall'auto-commit. Alternativa scartata: il backend aspetta il guard fino a 900 s (blocca la fine del turno). |
| D-F3 | Comandi di anteprima Lab (`lab_preview_publish*`, `lab_preview_unpublish`, `studio_preview_publish`) dall'altra macchina? | **Approvata l'alternativa:** restano instradabili ma richiedono il permesso File (`["routed","files"]`), con un limite di dimensione per pubblicazione valido anche in locale. Proposta non scelta: solo locali. |
| D-F4 | Stato solo nell'indice durante «Porta qui le modifiche», pull e avanzamento | L'istantanea WIP conserva anche `index_tree`; a fine spostamento la partenza torna a HEAD sul disco ma con l'indice di prima, come promette la voce «le modifiche già in stage restano sulla copia di partenza». Rifiuto esplicito, prima di ogni `read-tree --reset -u`, se un percorso tracciato nella base manca dall'indice ma esiste su disco (`git rm --cached`). |

### 1. Rilascio e CI

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| F11-P1 · P0 ✔︎ | R-MI-13, R-REM-19 | `relay/web/src/multiMachine.ts:434`: il ramo `unavailable` di `TaskRunTarget` usa `TaskStartReason` (da `autoDispatchGate.ts:128`, che ora include `selected`) invece dell'unione scritta a mano; la PWA dà a `selected` la stessa etichetta del desktop. | `cd relay && bun run check:web` 0 errori, `bun test` verde, workflow «Immagine del relay» verde sul commit candidato. |
| F11-P2 · P1 | — | `scripts/verify-nightly.mjs`: nuovo gate `relay` (`bun test` e `bun run check:web` in `relay/`), riusato con le stesse regole di cache degli altri. Così il preflight non passa più con la PWA rotta. | `verify:nightly -- --full` fallisce se si reintroduce l'errore di F11-P1, passa dopo la correzione. |

### 2. Collegamento fra macchine e permessi

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| F11-L1 · P0 ✔︎ | R-MI-09, R-MI-16, R-MI-17, R-MI-39 | `link/mod.rs:1522` (`serve_request`): prima di inserire `x-studio-authenticated-peer`, togliere dagli header del peer tutto ciò che non è ammesso (deadline, priorità), confrontando i nomi senza distinguere maiuscole; `dispatch` (`:1773`) rifiuta nomi duplicati dopo la normalizzazione. | Test Rust: un peer in sola Lettura manda `X-Studio-Authenticated-Peer: <altra macchina>` (e varianti di maiuscole) su `link_host_action`, `fs_browse`, `omp_sync_apply`, `exec_status` → l'identità vista dal comando è sempre il mittente, la richiesta è rifiutata per permesso e il registro R-MI-39 nomina il mittente. |
| F11-L2 · P1 ✔︎ | R-MI-36, R-MI-37 | `link/exec.rs:537-542` (`prune_host_jobs`): passare come vivi gli id presenti in `HOST_JOBS` e `only_stale = true`, come `start_orphan_cleanup`; la pulizia totale resta solo all'avvio. | Test Rust: job A finito con artefatti, poi avvio di job B sullo stesso host → `exec_artifact_chunk` di A riesce; cartelle di un avvio precedente tolte all'avvio. |
| F11-L3 · P2 | R-MI-53 | Secondo D-F1: `link/mod.rs:1146-1185` attende la conferma locale prima di `add_peer`; `AddDevice.svelte` mostra le cifre e i due pulsanti anche a chi avvia; nuove chiavi IT/EN. | Test Rust: risposta `accept` dell'altro lato senza conferma locale → nessun peer salvato; rifiuto locale → l'altro lato riceve l'annullamento. Prova reale Mac + PC in rete locale. |
| F11-L4 · P2 | R-MI-17, R-MI-34 | `link/mod.rs:940-976`, `:1040-1046`, `:2378-2382`: `persist` prende `save_gate`, rilegge la configurazione corrente sotto il lock e salva quella; `revoke`, `propagated_revoke`, `link_permissions`, `add_peer` e `link_configure` passano tutti da `persist`. | Test Rust: snapshot preso da `touch_peer`, poi revoca, poi `persist` del vecchio snapshot → su disco la macchina resta revocata; stesso schema per un permesso tolto. |
| F11-L5 · P2 | R-MI-09 | Secondo D-F3: `src/lib/backend/commands.json:205-209` portano i quattro comandi di anteprima a `["routed","files"]`; `lab/preview_server.rs` rifiuta pubblicazioni oltre il limite, in locale e da remoto. | `test/acl-coverage` aggiornato; test Rust: un peer con sola Lettura che invoca `lab_preview_publish_shared` riceve il rifiuto per permesso, con File passa; pubblicazione oltre il limite rifiutata. |
| F11-L6 · P3 | R-MI-54 | `link/depot.rs:36-44`: codice breve da 8 byte di `getrandom`/`OsRng`, non da un UUID v4 (il nibble di versione toglie un bit). | Test Rust: distribuzione dei caratteri su 10.000 codici senza posizioni ristrette; la documentazione dice 40 bit. |

### 3. Integrità Git

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| F11-G1 · P1 ✔︎ | R-MI-47, R-MI-71 | `github/sync.rs:311-360` e `git_sync_repo` (`:960-990`): (1) rifiuto se `copies::is_busy_in_backend(dir)` (agente o editor al lavoro), come `ensure_free`; (2) fase di rete prima di toccare la cartella: `fetch` dell'upstream con `run_git_network`; (3) solo dopo istantanea, `restore::begin`, svuotamento, `merge --ff-only @{u}` o `rebase @{u}` locali e riapplicazione. Il percorso di rollback e il riferimento `pending-restore` restano quelli di S11-G1/RV-G4. | Test Rust: pull con remoto lento (hook `upload-pack` che dorme) e scrittura di un file durante il fetch → la scrittura resta su disco e la pull riesce o si ripristina senza perderla; pull con turno in corso → rifiuto esplicito senza toccare la cartella; i test `github::sync` e `github::restore` esistenti restano verdi. |
| F11-G2 · P2 | R-MI-71 | `github/sync.rs:1019`, `:1039`: il push di «Sincronizza» passa da `run_git_network` (scadenza e `GIT_TERMINAL_PROMPT=0`) e il SyncGuard si rilascia dopo `pull_with_snapshot`, prima del push. | Test Rust: remoto che non risponde al push → errore entro la scadenza, guard libero, `copy_sync` successivo non torna `busy`. |
| F11-G3 · P1 | R-MI-73 | Secondo D-F2: `src/lib/stores/turnCommit.ts` (`onTurnEnd`) gestisce `skipped === 'busy'` con base conservata e nuovi tentativi; `turn_commit.rs:834-848` restituisce l'esito senza consumare la base e aggiorna il commento. | `test/turn-commit.test.ts`: primo tentativo `busy`, secondo riuscito → commit con i file del turno; nuovo turno partito prima del successo → il commit successivo contiene anche i file del turno precedente. Test Rust: `busy` non tocca indice né base. |
| F11-G4 · P2 | R-MI-28, R-MI-63, S11-G1 | Secondo D-F4: `copies.rs` `snapshot()` registra `index_tree`, `finish_snapshot` (`:1936-1956`) lo ripristina; controllo `rm --cached` prima di `read-tree --reset -u` in `finish_snapshot`, `clear_worktree` (`:1215-1219`) e nel rollback. Aggiornare il commento di `:1814`. | Test Rust: `git add -p` parziale poi spostamento → la partenza conserva la versione in stage; file tolto con `rm --cached` e ignorato → spostamento, pull e avanzamento rifiutano con messaggio, contenuto su disco intatto. |
| F11-G5 · P2 | EXT/clone (RV-G9) | `github/repos.rs:378`: `process_group(0)` su Unix prima di `spawn`, come `sync.rs:529`; dopo l'annullamento le letture di stdout/stderr hanno un limite d'attesa. | Test Rust su Unix: clone verso un server che non risponde, annullamento → la funzione torna entro pochi secondi e la cartella parziale non esiste più. |
| F11-G6 · P3 | R-MI-28 | `copies.rs:1938-1943`: `finish_snapshot` restituisce `Ok(())` se la cartella è già pulita a `head` ed esiste `refs/studio/wip/<id>`. | Test Rust: due chiamate consecutive a `copy_wip_finish` → la seconda riesce senza modificare nulla. |

### 4. Spostamento della chat e coda

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| F11-S1 · P1 | R-MI-14 (F29) | `sessionMove.ts:1413`, `:1327`, `:390`: con `plan.model` presente nessuna ripresa automatica (`answer = null`) e, sciolto un blocco, ritorno alla vista dei fatti con il selettore del modello; `MoveDecisionCard.svelte:29` e `:37` reagiscono al cambio di `decision.id` (precedente letto con `untrack`), non a ogni aggiornamento. | `test/session-move-safety.test.ts`: spostamento prenotato con modello assente sulla destinazione → card con avviso, nessuna ripresa; scelta del modello X, blocco offline, «Riprova» → parte con X; il focus non torna alla card a ogni passo. |
| F11-S2 · P2 | R-MI-62 | `sessionMove.ts:1516` (`continueSessionOn`) controlla `running.has(laneKey)` prima di `cancelMachineSwitch` e restituisce `'pending'`; `cancelMachineSwitch` (`:201-207`) salta le voci in fase `running`; il ritorno anticipato di `:1043` chiude la propria voce. | Test: spostamento prenotato in corsa, poi Ctrl+Alt+↓ → la card del passo resta, nessuna seconda card bloccata, nessun secondo trasferimento. |
| F11-S3 · P2 | R-MI-62 (S11-S3) | Annulla della card (`sessionMove.ts:365`) passa da `cancelMachineSwitch`, che toglie `pendingSwitches` e l'avviso `deferred`. | Test: «Annulla attesa» dalla card → nessun «Annulla» residuo sotto il composer. |
| F11-S4 · P2 | R-MI-28 | `sessionMove.ts:798`, `:818`: le copie di andata e ritorno si cercano per percorso **e** macchina, includendo i `workspacePath` delle corsie (`laneStore.lanesFor`). | Test: due macchine con lo stesso percorso e spostamento di una corsia → «Annulla» controlla l'occupazione della copia giusta e rifiuta se un agente ci lavora. |
| F11-S5 · P2 | R-MI-14, R-MI-63 | `sessionMove.ts:611`, `:629` (`syncCopy`): con `report.skipped === 'busy'` attesa e nuovo tentativo con `GUARD_RETRIES`/`GUARD_WAIT_MS`; tolto il confronto con la stringa `sync already running` che il backend non produce più. | Test: primo `copy_sync` → `skipped: 'busy'`, secondo → rapporto vero; lo spostamento prosegue senza la card «copie non sullo stesso commit». |
| F11-Q1 · P2 | R-MI-15, S11-Q3 | `tasks.svelte.ts:552-559`: rimettere il timbro solo ai task che `holdOverdueSchedules` ha cambiato (`task !== current[index]`). | `test/tasks-store.test.ts`: task A `missed` toccato sull'host, task B modificato qui offline con orario passato → alla consegna resta la scelta dell'host su A. |

### 5. Setup e aggiornamenti

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| F11-U1 · P1 ✔︎ | SET-010 | `setupFlow.svelte.ts:212-216` (`phaseFor`): `ompBroken` prima di `!ompInstalled`. | Test `check-setup-flow` o store: stato `{ompInstalled:false, ompBroken:true}` → fase `broken` con «Ripara». |
| F11-U2 · P1 ✔︎ | SET-012 | `RolesStep` scrive la proposta caricata in `setupFlow.roleProposal`; `SetupExperience.svelte:68` accetta anche una proposta con il ruolo `default` valorizzato; il salvataggio dei ruoli usa la proposta quando `rolePicks` è vuoto. | Test: profilo nuovo, Anthropic collegato, nessuna scelta manuale → «Continua» attivo e `modelRoles.default` scritto. |
| F11-U3 · P2 | SET-020, SET-021 | `setupFlow.svelte.ts:261-264` (`saveProgress`): `completed` resta vero una volta vero; in modalità `return` l'uscita non riscrive il progresso. | Test: setup completato, riaperto dal chip, Esc → al riavvio simulato il setup non si apre. |
| F11-U4 · P2 | SET-010, SET-020 | `omp_ops.rs:95,116` e `setup.rs:448`: `get_omp_binary` sceglie il primo candidato che risponde a `--version`; se nessuno risponde resta il primo esistente per la diagnosi `NotRunnable`. | Test Rust con due candidati finti (il primo non eseguibile) → dopo «Ripara» Studio usa `~/.omp/bin/omp`. |
| F11-U5 · P3 | SET-012 | `SetupExperience.svelte:184-195`: se `saveRoles` restituisce `false` errore visibile e nessun `markStepDone`. | Test: `saveConfig` che fallisce → il passo non risulta fatto e compare l'errore. |
| F11-U6 · P3 | R-MI-69 | `ompPeerUpdate.svelte.ts:341`: `phase('waiting', reasons)` a ogni giro, così il battito non scade dopo 15 minuti. | `test/omp-peer-update.test.ts`: attesa oltre 15 minuti simulati → una seconda richiesta è rifiutata. |
| F11-U7 · P3 | R-MI-38, R-MI-64 | `peerUpdate.svelte.ts:103,369,391`: il follow continua finché lo stato remoto è `waiting` o `downloading`; scade solo per silenzio o macchina spenta. | `test/peer-update.test.ts`: attesa remota di 60 minuti simulati → la riga «in attesa che finisca …» resta. |
| F11-U8 · P3 | Installer Windows | `README.md:72`, `README.it.md`, `scripts/install-windows.cmd:4`: virgolette su `%TEMP%\omp-studio-install.cmd` in download ed esecuzione (`call "…"`). | Prova su PC con `macchina_esegui` impostando `TEMP` a una cartella con spazi: lo script scarica e parte. |

### 6. File esterni ed editor

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| F11-E1 · P2 | EXT-003, EXT-008 | `externalOpen.svelte.ts:136`: radici di `external_route` solo dai progetti locali (`projectStore.localProjects` o filtro `!isRemote`). | `test/external-files.test.ts`: progetto remoto con lo stesso percorso di un file aperto da Finder → il file si apre nello spazio «File esterni» o nel progetto locale, mai nella tessera remota. |
| F11-E2 · P3 | EXT-003 | `projects.svelte.ts:581` (`openExternal`): `!this.isRemote(p) &&` nella ricerca, come `openProject`. | Stesso test di F11-E1 sul ramo `openExternal`. |
| F11-E3 · P3 | EXT-011 | `Editor.svelte:353-362`, `:418-427`, `:448-455`: «cancellato» solo per l'errore di file inesistente; per gli altri errori (macchina spenta, file bloccato) la scheda resta com'è e indica «non verificabile». | Test: lettura che fallisce con errore di rete → nessuno stato `deleted` né conflitto vuoto. |
| F11-E4 · P3 | EXT-011 | `file_watch.rs:266-276`: proprietari legati alla finestra o al peer; pulizia allo stacco della WebView (`detach_window`) e alla disconnessione o revoca di un peer. | Test Rust: proprietario di un peer disconnesso → i suoi percorsi escono dall'osservazione. |
| F11-E5 · P3 | D-C5 | `projects/browse.rs:93-96`: confrontare le radici canonicalizzate con il percorso richiesto canonicalizzato e senza prefisso `\\?\`, così su Windows il rifiuto dice `path_outside_roots` e non «attiva File». | Test Rust con prefisso `\\?\` simulato; prova su PC con una junction che esce dal progetto. |

### 7. Changelog, registri e documenti

- **F11-C1 — Voci.** Nessuna voce `Fixed` nuova (D-T6). Da rileggere dopo le correzioni: abbinamento in rete locale (R-MI-53, conferma su entrambi gli schermi dopo F11-L3), commit a fine turno (R-MI-73, dopo F11-G3), «Porta qui le modifiche» e limite sullo stage (dopo F11-G4), «Annulla clonazione» (dopo F11-G5). Il limite di 125.000 caratteri delle note resta.
- **F11-C2 — Registri.** Righe F11 con data, scenario ed esito in `docs/requisiti/{multi-istanza,setup,external-files,installer-windows}.md`; D-F1…D-F4 in `DECISIONS.md` una volta approvate; diario di progetto a fine lavoro.

### 8. Fette di lavoro e proprietà dei file

| Fetta | ID | File di sua proprietà |
|---|---|---|
| W1 Collegamento | F11-L1…L6 | `src-tauri/src/link/{mod,exec,depot}.rs`, `src-tauri/src/lab/preview_server.rs`, `src/lib/backend/commands.json`, `src/lib/components/settings/devices/AddDevice.svelte`, `test/acl-coverage*` |
| W2 Git | F11-G1…G6 | `src-tauri/src/github/{sync,copies,restore,turn_commit,repos}.rs`, `src/lib/stores/{turnCommit.ts,copyMove.ts}`, `test/turn-commit.test.ts` |
| W3 Chat e coda | F11-S1…S5, F11-Q1 | `src/lib/agent/sessionMove.ts`, `src/lib/agent/components/MoveDecisionCard.svelte`, `src/lib/stores/tasks.svelte.ts` (solo consegna), `test/{session-move-safety,tasks-store}.test.ts` |
| W4 Setup e aggiornamenti | F11-U1…U8 | `src/lib/stores/setupFlow.svelte.ts`, `src/lib/components/setup/**`, `src-tauri/src/{omp_ops,setup}.rs`, `src/lib/backend/{ompPeerUpdate,peerUpdate}.svelte.ts`, `scripts/install-windows.cmd`, `README*.md` (solo comando Windows), relativi test |
| W5 File esterni | F11-E1…E5 | `src/lib/externalOpen.svelte.ts`, `src/lib/stores/projects.svelte.ts` (solo `openExternal`), `src/lib/editor/Editor.svelte`, `src-tauri/src/file_watch.rs`, `src-tauri/src/projects/browse.rs`, `test/external-files.test.ts` |
| Integrazione | F11-P1, P2, C1, C2 | `relay/web/**`, `scripts/verify-nightly.mjs`, `messages/{it,en}.json` (le fette mandano le chiavi), changelog, registri, `PLAN.md`, `DECISIONS.md` |

W1…W5 sono indipendenti e partono insieme. Unico punto di contatto: F11-S5 (W3) si appoggia al `skipped: "busy"` già prodotto da `copies.rs:2156`, che W2 non cambia; F11-G3 (W2) non tocca `sessionMove.ts`. F11-P1 va per primo perché sblocca la CI.

### 9. Ordine e criteri di uscita

1. **Subito:** F11-P1 e F11-P2 (integrazione), poi W1…W5 in parallelo; ogni fetta parte da un test che riproduce il difetto e chiude con i soli test del proprio modulo.
2. **Gate sul candidato:** `npm run verify:nightly -- --full` su Mac con il nuovo gate `relay`; su Windows `bun install --frozen-lockfile && npm test && cargo test --manifest-path src-tauri/Cargo.toml --lib` con `macchina_esegui`; workflow «Immagine del relay» verde.
3. **Nightly** (con autorizzazione) per le prove reali.
4. **Prove reali** (utente, Mac + PC), con esito nei registri:
   - pull mentre un agente scrive nella stessa cartella e con remoto lento (F11-G1);
   - fine turno durante un giro delle copie → il commit arriva (F11-G3);
   - «Porta qui le modifiche» con stage parziale (F11-G4);
   - abbinamento in rete locale con conferma sui due schermi (F11-L3);
   - `macchina_esegui` con due job di fila e recupero degli artefatti del primo (F11-L2);
   - setup su profilo pulito e con link di omp rotto (F11-U1, U2);
   - cambio macchina con modello assente sulla destinazione e prenotato a turno in corso (F11-S1…S3);
   - comando d'installazione Windows con spazi in `%TEMP%` (F11-U8).
5. **Pubblicazione:** note IT/EN allineate ai comportamenti provati, poi la domanda di pubblicazione. Senza risposta niente bump né tag.

---

## Piano — Tempi morti fra macchine (2026-12-03)

**Stato:** approvato il 2026-12-03 con il modulo della sessione (decisioni D-TM1…D-TM4 come proposte); **implementato il 2026-12-03** (fasi 1–5, TM-1…TM-13). Verifica statica e unitaria fatta (`npm run check` 0 errori, `npm test` verde, `cargo test link::` 78 e `github::copies` 72 superati); resta la fase 6 a due macchine. **Fonte:** richiesta dell'utente del 2026-12-03 («voglio che fai più analisi e ricerche sui tempi morti dove l'utente preme qualcosa o fa qualche azione e non c'è feedback»), ondate 1–5 scelte con il modulo dello stesso giorno; rapporto in locale `ricerca/multi-istanza/2026-12-03-tempi-morti.md` (circa 35 punti con file e riga, misure da `perf-trace.log`).

**Requisiti:** `docs/requisiti/multi-istanza.md`, R-MI-82…90 (approvati il 2026-12-03, F37); precisano R-MI-62, R-MI-63, R-MI-76, R-MI-79, R-MI-81.

**Regola comune:** entro 100 ms da un gesto qualcosa cambia dove l'utente ha cliccato; un'attesa oltre i 400 ms dice su quale macchina e che cosa; nessuna attesa resta senza limite.

### Decisioni (approvate il 2026-12-03)

| ID | Domanda | Proposta |
|---|---|---|
| D-TM1 | Dopo quanto una lettura instradata si arrende? | 15 s, con «‹macchina› non risponde» e «Riprova». Le azioni lunghe (git, trasferimenti, aggiornamenti) restano a 60/300 s ma dopo 5 s dicono «ancora in corso su ‹macchina›». |
| D-TM2 | Aprire un progetto diverso che vive sull'altra macchina: velo intero? | No: il velo resta per il passaggio fra copie dello stesso progetto. Per un progetto diverso la colonna chat dice «Apro la sessione su ‹macchina›» fino alla sessione pronta. |
| D-TM3 | Dove si vedono le chiamate in corso? | Nel chip «Macchine» della barra di stato, dopo 400 ms: punto pulsante e, al passaggio, macchina, numero di richieste e la più vecchia. |
| D-TM4 | «Ultimo dato noto» al posto del vuoto: fino a quando vale? | In memoria per la sessione di Studio, mostrato attenuato con «in lettura»; niente su disco. |

### Fase 1 — Misure e limiti (R-MI-82, R-MI-83, R-MI-84)

| ID | Requisiti | Intervento | Prova |
|---|---|---|---|
| TM-1 | R-MI-82 | Span `link` in `perf_trace`: chiamante in `Runtime::invoke` e `call_peer_with_timeout` (`link/mod.rs:1332`, `:1386`) con macchina, comando, durata, esito; host in `serve_request` (`mod.rs:1196-1267`) con attesa del posto e esecuzione separate; azioni host (`host.rs:139`) e apertura stream (`streams.rs:398`). Lato web `perfSpan('link', …)` in `ipc.invoke`. | Test Rust del formato; apertura di una sessione sul PC: righe `link` su entrambe le macchine. |
| TM-2 | R-MI-83, D-TM1 | Scadenza per categoria in `invoke_timeout` (`mod.rs:71-80`): letture (`scope` `read` di `commands.json`) 15 s con codice stabile `link_timeout` tradotto (R-MI-79); azioni lunghe invariate con stato «ancora in corso» dopo 5 s via il registro di TM-3. | Test Rust con un peer finto che non risponde: errore entro 15 s, nessun posto occupato dopo. |
| TM-3 | R-MI-84, D-TM3 | Registro delle chiamate in volo per macchina in `ipc.ts` (avvio, comando, etichetta leggibile), letto dal chip «Macchine» (`StatusBarChips.svelte`) e da chi vuole uno stato locale. | Test puro del registro (soglia, più vecchia, pulizia su errore); verifica visiva. |

### Fase 2 — Arrivi su un'altra macchina (R-MI-85, R-MI-86)

| ID | Requisiti | Intervento | Prova |
|---|---|---|---|
| TM-4 | R-MI-85 | Un solo ingresso per il passaggio fra copie, costruito su `switchCopy` (`+page.svelte:1757`) con destinazione opzionale (corsia, sessione da riprendere, file): «Nuove chat su» (`ProjectPopover.svelte:344-353`), scheda di corsia sull'altra copia (`LaneStrip.svelte:818-830`), ripresa dallo storico (`switchToCopyMachine`, `+page.svelte:1688`, fasi redirect/recover/apertura nel velo), «Già aperto» (`openItems.ts:57-70`). | Test della scelta dell'ingresso; scenario: modifiche sul Mac, «Nuove chat su PC» → velo e modifiche portate. |
| TM-5 | R-MI-86, D-TM2 | Stato di apertura nella colonna chat (`Chat.svelte`) quando la sessione non è pronta da oltre 250 ms: «Apro la sessione su ‹macchina›», secondi dopo i primi tre, mini-flusso ASCII della scena del velo; il composer resta scrivibile e l'invio si accoda come oggi. Vale per tessera, cambio corsia, Terminale ↔ Chat (`laneOrchestrator.svelte.ts:544-630`). | Verifica visiva in Vite; scenario: tessera di un progetto del PC. |

### Fase 3 — Stati vuoti onesti (R-MI-87)

| ID | Requisiti | Intervento | Prova |
|---|---|---|---|
| TM-6 | R-MI-87, D-TM4 | Stato «non ancora letto» distinto dal vuoto e ultimo dato noto per progetto: pannello Git (`GitPanel.svelte:185-265,563`), menu modello con elenco chiesto appena la sessione è pronta (`Composer.svelte:334-352`, `ModelPickerList.svelte:239`), righe «in lettura» per macchina nel selettore (`ProjectPicker.svelte:284-296`), striscia delle copie in stato «controllo» (`CopyDivergenceStrip.svelte:80-130`). | Test puri delle cache; verifica visiva: nessun «Albero pulito» né «Nessun modello trovato» prima dei dati. |

### Fase 4 — Azioni con stato (R-MI-88)

| ID | Requisiti | Intervento | Prova |
|---|---|---|---|
| TM-7 | R-MI-88 | Avvio di un task sull'altra macchina: riga «Avvio su ‹macchina›…» dal clic all'esito anche quando l'editor si chiude; il `fetch` dell'origine solo sulla copia che esegue (`gitPreflight.svelte.ts:78-112`). | `test/copy-task-start.test.ts` esteso. |
| TM-8 | R-MI-88 | «Apri su ‹macchina›»: riga in attesa nel selettore e tessera provvisoria «in apertura» fino allo stato dell'host (`ProjectPicker.svelte:298-306`); «Chiudi progetto» sulle altre macchine: tessera nascosta subito, ripristinata se fallisce (`ProjectPopover.svelte:377-395`). | Test dello store dei progetti provvisori. |
| TM-9 | R-MI-88 | File: crea, rinomina, cestina con la voce aggiornata subito e riallineata dopo (`FileTree.svelte:576-750`); branch: menu chiuso al clic e nome di destinazione «in corso» (`GitPanel.svelte:328-338`); salvataggio con segno sulla scheda dell'editor e Push con la fase nel pulsante, non solo sotto il composer. | Test puri delle voci provvisorie. |
| TM-10 | R-MI-88 | Corsie: `laneCreations` anche da `LaneStrip` e `ProjectLanesView` (scheda in creazione); conferme remote con `responding` visibile (`remoteConfirmations.svelte.ts:63-81`); aggiornamenti delle altre macchine con la riga «avvio» scritta prima della chiamata (`peerUpdate.svelte.ts`, `ompPeerUpdate.svelte.ts`); Dispositivi: permessi, revoca, disconnessione, interruttori e risposta all'abbinamento con stato in corso e doppio clic ignorato. | Test degli store toccati; verifica visiva. |

### Fase 5 — Collegamento (R-MI-89, R-MI-90)

| ID | Requisiti | Intervento | Prova |
|---|---|---|---|
| TM-11 | R-MI-89 | Le chiamate di fondo si dichiarano (`ipc.invoke(..., { background: true })`: `copySync`, quota, stato upstream periodico) e viaggiano con un'intestazione; sull'host posti separati per gesti e fondo (`mod.rs:390`, `:1231`); il chiamante sospende i giri di fondo verso una macchina mentre un gesto la aspetta da oltre 300 ms. | Test Rust: con i posti di fondo pieni un gesto passa; test puro della sospensione. |
| TM-12 | R-MI-90 | Peer morto in pochi secondi: un gesto senza risposta da 3 s fa partire un Ping con scadenza 3 s, il fallimento chiude la connessione (`mod.rs:82-89`, `live_connection` `:1034`). Riconnessione immediata al risveglio del sistema, al cambio di rete e al ritorno della finestra in primo piano (oggi solo giri da 5 s, `mod.rs:565-576`). | Test Rust con peer che smette di rispondere: offline entro ~6 s; prova a due macchine col PC in sospensione. |
| TM-13 | R-MI-89 | `copy_sync` a pezzi più piccoli e con priorità bassa rispetto ai comandi (`github/copies.rs:51`, `:2059-2075`). | Misura con TM-1: comando durante un giro di sincronizzazione grande. |

### Fase 6 — Verifica a due macchine

Con le righe `link` di TM-1 su entrambe: scenari di accettazione di R-MI-82…90; confronto dei tempi prima e dopo per apertura sessione, avvio task, Git e selettore.

---
## Piano — Comunicazioni dentro Studio e attrito multi-istanza (2026-12-02)

**Stato:** approvato il 2026-12-02 con il modulo della sessione corrente; **implementato il 2026-12-02** (fasi 1–5 e pulizia C-13: plugin dialog tolto da Studio, resta solo nell'installer Windows separato `src-tauri/installer`, fuori perimetro). Verifica statica e unitaria fatta (`npm run check` 0 errori, `npm test` verde, `cargo test --lib` 804 superati); restano la prova d'interfaccia e la sessione a due macchine della fase 6. **Fonte:** richiesta dell'utente del 2026-12-02, proposta interattiva `proto/native-dialogs.html` (17 casi) approvata con la correzione del caso 1; indagini dei subagenti `RemoteTaskLaunch` (avvio di un task da Windows al Mac) e `MultiInstanceFriction` (audit multi-istanza, F1…F18), con rapporti completi in locale in `ricerca/multi-istanza/2026-12-02-*.md`.

**Requisiti:** `docs/requisiti/comunicazioni.md` (COM-001…COM-018); `docs/requisiti/multi-istanza.md` (R-MI-06, 07, 09, 10, 13, 24, 31 già attivi; R-MI-75…79 approvati il 2026-12-02, F35).

**Perimetro:** togliere ogni finestra del sistema operativo usata per chiedere, confermare, avvisare o scegliere file, con una soluzione per caso (COM-001); chiudere gli attriti multi-istanza P0 e P1 dell'audit; P2 come coda dello stesso piano. Nessuna rimozione di requisiti. Le notifiche di sistema restano (COM-018).

**Ordine:** prima i P0 multi-istanza (oggi l'avvio remoto e le anteprime sono rotti), poi le primitive comuni, poi le comunicazioni caso per caso, poi P1 e P2. Due corsie parallele possibili dopo la fase 1: **A** comunicazioni (frontend), **B** multi-istanza (link, `+page.svelte`, Rust). File condivisi fra le due: `src/routes/+page.svelte` e `src/lib/agent/sessionMove.ts`; B integra per prima, A si riallinea.

### Decisioni (approvate il 2026-12-02)

| ID | Domanda | Decisione |
|---|---|---|
| D-C1 | Avvio manuale di un task **non assegnato**: dove parte? | Sulla macchina scelta nel selettore sotto il composer per quel progetto (utente: «il computer che ho selezionato sotto il composer nella gui»), cioè la copia attiva della tessera; se è spenta vale D-T1. Precisa D-T1 e T11-Q6. La PWA (`relay/web/src/multiMachine.ts`) si allinea dove ha lo stesso concetto. |
| D-C2 | Anteprime e diagrammi prodotti su una macchina: dove si aprono? | Sulla macchina usata per ultima (regola di `notificationPresence.ts`), nel dubbio su entrambe; l'ack resta sempre della macchina che esegue. |
| D-C3 | Automazioni su un progetto dell'altra macchina | Instradate alla macchina del progetto, come i modelli. |
| D-C4 | Bozze libere del Laboratorio dell'altra macchina | Restano escluse; l'esclusione si registra in R-MI-06. |
| D-C5 | Sfogliatore di cartelle su una macchina abbinata fuori dalle radici dei progetti | Solo con il permesso File del collegamento e solo cartelle; senza permesso solo le radici dei progetti. |
| D-C6 | `Ctrl+O` e upload del browser: collegamento «Sfoglia nel sistema…»? | No; resta il trascinamento dal file manager. |

### Requisiti multi-istanza (approvati il 2026-12-02)

| ID | Requisito | Frizioni |
|---|---|---|
| R-MI-75 | Un avvio remoto esegue dove arriva: un `run_task` ricevuto da un peer non viene rivalutato né rimbalzato; l'assegnazione esplicita resta autoritativa. | F3 |
| R-MI-76 | Esiti e attese degli avvii remoti sempre visibili: blocco, errore, conferma e scadenza hanno una frase con il nome della macchina; nessuna attesa muta oltre il minuto. | F4, F14 |
| R-MI-77 | Anteprime e diagrammi dell'agente si aprono nella finestra in uso, con gli id rimappati sulla copia giusta; mai in un progetto locale omonimo. | F1, F2, F16, F17 |
| R-MI-78 | Le conferme di avvio si vedono e si rispondono da qualunque macchina desktop, come dalla PWA. | F5 |
| R-MI-79 | Errori del collegamento con codici stabili e frasi tradotte (permessi, versione, revoca, scadenza, percorso fuori radice); lo stato del collegamento non resta in un campo mai mostrato. | F12, F13 |

### Fase 1 — Multi-istanza P0 (corsia B)

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| MI-1 · P0 | R-MI-75, D-C1, R-MI-13 | `+page.svelte`: `RunTaskOptions.anchorHere`; l'executor del collegamento (`runTask`, ~2062) e `respondDispatch` (~2101) lo passano; `handleRunTask` salta la decisione fra copie quando è impostato e rifiuta un `anchorHere` su una tessera remota. Il flag si conserva nelle conferme (`confirmLaneDispatch`, `confirmLaneProfile`). `chooseTaskStart` (`autoDispatchGate.ts:147-207`) riceve la copia cliccata secondo D-C1. | `test/frontend-auto-dispatch.test.ts`: copie con ultimo uso incrociato → nessun secondo `run_task`; assegnazione ad altra macchina → rifiuto; copia cliccata in linea → parte lì. |
| MI-2 · P0 | R-MI-76 | Esiti segnalati **dentro** `handleRunTask` con `notifyTaskStartBlocked` (blocked, failed, needs_confirmation), salvo `quiet` per TopBar/ProjectQueueView che già li mostrano e per l'executor remoto. Su avvio remoto riuscito: «Avviato su ‹macchina› · ‹corsia›» via `machineFeedback`. Stato «in corso» anche nel cassetto e nella colonna Agente (`QueueDrawer.svelte`, `AgentPanel.svelte`). | `test/copy-task-start.test.ts` esteso; nessun avviso doppio dal popover della tessera. |
| MI-3 · P0 | R-MI-06, R-MI-13 | Cancello della coda per le copie remote: funzione pura `remoteAutomationGate` in `automationGate.ts` (offline, incompatibile, permesso Agenti spento, altrimenti pronto con «Parte su ‹macchina›»), usata da `QueueDrawer` e `AgentPanel` al posto della sessione locale. | `test/automation-gate.test.ts` esteso. |
| MI-4 · P0 | R-MI-77, D-C2 | Anteprime e diagrammi attraverso il collegamento: `preview://new` in `HOST_EVENTS` (`link/host.rs:6`) con validazione delle radici; evento `link:surface-event`; helper puro `src/lib/remote/surfaceEvents.ts` che rimappa `project_id` in `‹macchina›::‹id›` solo se la copia è nota (altrimenti scarta); contesto di instradamento con le corsie remote (`+page.svelte:906-926`); `DiagramViewer.svelte:256-265` senza il confronto per id host; apertura secondo D-C2. Allowlist eventi unica o confrontata da un test (F18). `previews.rs:140-158` emette tutti i file nuovi del debounce. | Test Rust in `link/host.rs` e `previews.rs`; nuovo `test/remote-surface-events.test.ts` (un solo progetto locale con `main` non cattura l'evento remoto); `test/lanes-surfaces.test.ts` con corsie remote. |

### Fase 2 — Primitive comuni (corsia A)

Motori condivisi, ciascuno ospitato dalla superficie che lo usa (COM-001 esclude una finestra unica). Tutti seguono `DESIGN.md` (rv-lift, tray-in/out, `--radius-lg`, fuoco su Annulla nelle azioni distruttive) e `anchoredPopover`.

| ID | Intervento | Prova |
|---|---|---|
| C-P1 | `src/lib/ui/AnchoredConfirm.svelte`: popover di conferma ancorato a un elemento (titolo, testo, azione primaria o distruttiva, stato «in corso», esito d'errore con Riprova nello stesso popover). | Usato da COM-003, COM-004, COM-010. |
| C-P2 | `src/lib/ui/OutcomeRow.svelte`: riga d'esito persistente (info, ambra, rosso, con testo e azioni), archiviabile. | Usato da COM-008 e dai blocchi di avvio remoto (MI-2). |
| C-P3 | Sfogliatore `src/lib/ui/PathBrowser.svelte` + store: macchina, percorso digitabile con completamento, briciole, cartelle e file, selezione multipla, repository git segnati. Backend: comando instradato `fs_browse(path, kind)` limitato alle radici (D-C5), con permesso del collegamento e test Rust su traversal e link simbolici. Sostituisce anche i `tree_read` ad hoc di `ProjectPicker.svelte:308` e `ProjectsStep.svelte:40`. | Test Rust `fs_browse` (fuori radice rifiutato, `..` e symlink); test TS dello store (navigazione, selezione). |
| C-P4 | Messaggi IT/EN in `messages/it.json` e `messages/en.json` per tutte le nuove frasi; testi esistenti riusati dove già giusti. | `npm run check`. |

### Fase 3 — Comunicazioni caso per caso (corsia A)

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| C-1 | COM-002 | `QueueTaskItem.svelte:167`: conferma nella riga (stato `confirming` nel componente, `Canc` sulla riga, `Esc`/clic fuori), anche nella vista card e nel cassetto globale della coda. | Agente → Coda: menu → Elimina mostra la domanda nella riga; Elimina la piega; un task in esecuzione non offre Elimina. |
| C-2 | COM-003 | `TopBar.svelte:183` + `laneActions.ts:290`: popover C-P1 sulla scheda del prototipo, con conteggio revisioni e file; errore nello stesso popover. | Eliminazione con file bloccato: errore nel popover, Riprova. |
| C-3 | COM-004 | `laneOrchestrator.svelte.ts:529`: la richiesta passa alla testata, che apre C-P1 sotto lo switch con il nome del lavoro vivo (`hasLiveSessionOrProcess` restituisce cosa gira). | Processo vivo: popover; nessun processo: cambio immediato. |
| C-4 | COM-005, COM-007 | `sessionMove.ts`: `continueSessionOn` non chiama più `ask`/`message`; restituisce una richiesta di decisione e i blocchi come dati (`SwitchBlocked`, macchina assente, modello assente), resi da una scheda decisione al posto del composer (`MoveDecisionCard.svelte`, sagoma di `AskCard`). Attesa dell'agente al lavoro con «Annulla attesa». `+page.svelte:1665` usa la stessa scheda. | `test/session-move-safety.test.ts`: le asserzioni su `plugin:dialog|message` diventano asserzioni sugli esiti restituiti; scenario a due macchine 15. |
| C-5 | COM-008, COM-009 | Esiti dello spostamento (`sessionMove.ts:419, 434, 676, 681, 699, 714, 746, 758, 770, 831, 842`, `+page.svelte:1680`) come C-P2 nella chat di destinazione o di origine secondo il caso; riquadro della chat spostata (`+page.svelte:3446, 3451`) con l'errore sotto il pulsante. | Test degli esiti in `session-move-safety.test.ts`; scenario 16. |
| C-6 | COM-006 | `pendingRestore.ts`: le porte `ask` diventano uno stato osservabile per progetto, reso come avviso nella colonna Git (punto ambra con «Più tardi»), errore nello stesso avviso. | `test/pending-restore.test.ts` aggiornato sulle nuove porte. |
| C-7 | COM-010 | `laneActions.ts:340, 363`: scheda in creazione nella riga corsie; errore come scheda rossa con C-P1 (Riprova, Scarta). | Errore simulato in test dello store delle corsie. |
| C-8 | COM-011 | `Composer.svelte:595`: palette con C-P3 sulla macchina della sessione, selezione multipla, allegati come oggi da percorso. | Allegato da Download; sessione remota: disco della macchina remota. |
| C-9 | COM-012 | `+page.svelte:5068`: palette di apertura rapida sui file del progetto (indice già usato dalla palette `@`), percorso assoluto → C-P3. | `Ctrl+O`, «totals», Invio apre il file. |
| C-10 | COM-013, COM-014, COM-015 | `ProjectPicker.svelte:438`, `GeneralSection.svelte:22`, `ProjectsStep.svelte:31`: C-P3 nel popover, sotto il campo, dentro il passo. | Apertura di un progetto del PC abbinato dal selettore. |
| C-11 | COM-016 | `LabPreview.svelte:483`: destinazione precompilata e ricordata per progetto; esito con «Mostra nel Finder / Esplora risorse» (`opener`, già ammesso). | Seconda esportazione senza scelte. |
| C-12 | COM-017 | `browser_live.rs:758`: il comando non apre più il selettore; emette la richiesta (origine, accept, multiple) al frontend, che mostra il pannello C-P3 in fondo a `BrowserViewer.svelte` e risponde con i percorsi scelti o vuoto. Restano invariati i controlli che fanno entrare un percorso solo dalla scelta dell'utente. | Test Rust della risposta (vuota, multipla, fuori radice rifiutata); pagina con `<input type=file accept=.pdf>`. |
| C-13 | COM-001 | Pulizia: tolti `@tauri-apps/plugin-dialog` (`package.json`), `tauri-plugin-dialog` (`Cargo.toml`, registrazione del plugin) e `dialog:default` (`capabilities/default.json`). | `npm run check`, `cargo check`, `rg plugin-dialog src src-tauri` vuoto. |

### Fase 4 — Multi-istanza P1 (corsia B)

| ID | Requisiti | Intervento | Prova |
|---|---|---|---|
| MI-5 · P1 | R-MI-78 | Conferme remote sul desktop: store derivato da `linkStore.hosts[m].state.projects[].dispatchConfirmations`; `LaneDispatchDialog`/`LaneProfileDialog` con il nome della macchina; risposta con `respond_dispatch`; chip «Conferma su ‹macchina›» nella riga della coda. | Nuovo `test/remote-confirmations.test.ts`; `test/remote-multimachine.test.ts`. |
| MI-6 · P1 | R-MI-13 | Dove parte il task: funzione pura `startTargetFor` usata per il chip «Su ‹macchina›» nelle righe della coda e per «Auto → partirà su …» nel Task Editor; coda unificata per repository in `QueueDrawer` (`projectOrder.groups`, task fusi per id) e badge della tessera che conta tutte le copie. | Nuovo `test/task-start-target.test.ts`; `test/remote-queue.test.ts`. |
| MI-7 · P1 | R-MI-24, R-MI-31 | Notifiche per gruppo di copie con `groupAgentState` e ack di gruppo; corsie remote non principali incluse. | `test/notification-presence.test.ts`. |
| MI-8 · P1 | R-MI-06 | `studio_headsup` delle corsie remote in background: riepilogo per corsia (`headsUp`, `agentState`, attenzione) nel `DesktopHostSnapshot`, usato da badge e notifiche. | Test della proiezione; scenario 12. |
| MI-9 · P1 | R-MI-79, R-MI-10 | Codici d'errore stabili dal backend del collegamento e `linkErrorText(error, machine)`; `linkStore.error` mostrato in Dispositivi e come avviso; macchina incompatibile distinta da spenta (`+page.svelte:3090, 3113-3117`). | Nuovo `test/link-errors.test.ts`; test Rust sui codici. |

### Fase 5 — Multi-istanza P2

| ID | Intervento |
|---|---|
| MI-10 | Automazioni secondo D-C3. |
| MI-11 | Bozze Lab secondo D-C4 (registro o proiezione). |
| MI-12 | Scadenze per tipo di comando (`run_task` 30–60 s invece di 300 s) e attesa visibile con `machineFeedback`; «esito non noto» alla scadenza. |
| MI-13 | `RemoteOpenItems.svelte:38, 50`: errori delle aperture remote mostrati. |
| MI-14 | `PreviewViewer.svelte` ricarica anche su `studio://file-changed` e resync. |

### Fase 6 — Verifica

1. Statica e unitaria, dopo ogni fase: `npm run check`, i test elencati sopra, `cargo test` dei moduli toccati; a fine piano `npm run verify:nightly -- --full`.
2. Interfaccia: ogni caso COM provato nella superficie reale con Vite (`npm run dev`) dove possibile, su macOS e Windows; i casi a due macchine nella sessione del punto 3.
3. **Sessione a due macchine** (Windows e Mac, build Nightly uguale): scenari 1–14 dell'audit `MultiInstanceFriction` (anteprima, diagramma, progetto non aperto, avvio remoto non assegnato e assegnato, ping-pong, auto-avvio, conferme, coda unificata, permessi, macchina spenta e incompatibile, notifiche e heads-up, automazioni e Lab, nessuna regressione locale) più: 15 spostamento della chat bloccato per ciascun motivo di COM-007; 16 esiti di COM-008 forzati; 17 sfogliatore sulla macchina abbinata con e senza permesso File.
4. **Secondo lavoro in parallelo durante la sessione a due macchine:** un subagente in sola lettura raccoglie gli attriti multi-istanza ancora presenti (log `studio.log` delle due macchine, eventi `link`, esiti scartati, attese) e propone come toglierli; i risultati entrano come nuove righe MI di questo piano, non come correzioni fuori piano.
5. Registro: righe di verifica in `docs/requisiti/comunicazioni.md` e `docs/requisiti/multi-istanza.md` con data, scenario, esito e prova.

**Rilascio:** cambio di comportamento visibile → minor. Voci di changelog IT/EN per fase, con gli ID COM e R-MI.

---
## Piano di stabilizzazione 1.11.0 — terza review e omp 19.4 (2026-12-01)

**Stato:** approvato il 2026-12-01 con il modulo della sessione `01a22e36`, in corso di implementazione. Decisioni: **D-T1** avvio manuale di un task non assegnato con titolare spento → copia in linea più recente, preferendo questa macchina; **D-T2** carte `<booldeck>` supportate; **D-T3** Mermaid disegnato nel modulo ask, sorgente come ripiego; **D-T4** secret macOS impostati dall'utente con la procedura preparata dall'agente; **D-T5** riduzione confermata: niente moduli ask sotto omp 19.2.0; **D-T6** voci Fixed di funzioni nuove unite alle Added e limite di 125.000 caratteri in `release.mjs`; **D-T7** prova Argon2id funzionale nella suite, misura del tempo ignorata. **Fonte:** review di `5ddc92bf..ad5957dd` con cinque reviewer (sessione `01a22e36`); rapporti con evidenze `file:riga` in `ricerca/review-1.11/terza/` (locale, fuori da git). Richiesta: «prepara un piano completo per risolvere tutti i punti, non solo P0 e P1, così allineiamo anche omp 19.4» (2026-12-01).

**Punto di partenza:** su Mac `verify:nightly --full` passa tutti i gate tranne `setupFlow` (impronta ferma a omp 19.3.0, installato 19.4.0); su Windows `bun install --frozen-lockfile && npm test && cargo test --lib` è verde (736 test Rust); relay `bun test` 195 e `check:web` puliti. I difetti sotto non sono coperti da test.

**Perimetro:** tutti i punti P0…P3 della terza review e l'allineamento a omp 19.4. Requisiti esistenti mantenuti; RV-F6 resta alla 1.11.1. Nessuna rimozione senza la domanda dedicata di AGENTS §7. Nessun bump, tag, push o modifica dei secret senza autorizzazione separata.

### 1. Pipeline di rilascio e firma

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| T11-P1 · P0 | S11-R1, IWN | `release.yml:95`: `--bundles app,dmg --target universal-apple-darwin`, come `nightly.yml:123`. Lo staging continua a copiare solo `*.dmg`. | «Release multipiattaforma» in **Solo build**: il job macOS arriva a `codesign --verify` sull'`.app` e produce il DMG. |
| T11-P2 · P0 | R-MI-66, S11-R1 | Secret `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` con il certificato Apple Development del Team `XTU68E98BM` al posto del self-signed (D-T4). Nightly cloud e locale firmano così con la stessa identità. | Log della build: `TeamIdentifier=XTU68E98BM`; il controllo `release.yml:211-215` passa. |
| T11-P3 · P2 | — | `link/depot.rs:262-267`: separare la prova funzionale dell'indice Argon2id dal limite di tempo (D-T7). | Nessun test a cronometro nei job `cargo test` di `release.yml` e `nightly.yml`. |
| T11-P4 · P3 | Sito | Verificare se `CLOUDFLARE_PAGES_DEPLOY_HOOK` esiste a livello di organizzazione; se manca, chiederlo all'utente. | Il passo di rebuild del sito non viene saltato in silenzio. |
| T11-P5 · P3 | — | `DECISIONS.md`: segnare il Gate R13 (promozione RC→stabile) come superato da S11-R1, perché `release.yml` ricompila sempre. | Nessuna decisione attiva descrive una pipeline che non esiste. |

**Stato dell'integrazione (2026-12-01).** T11-P1, P3 e P5 sono applicati. T11-P4: `Bodyes26` è un account utente, non un'organizzazione, e fra i secret del repository `CLOUDFLARE_PAGES_DEPLOY_HOOK` non c'è, quindi oggi una stabile non ricompila il sito. Per T11-P2, `scripts/ci-import-macos-cert.sh` importa anche l'intermedio Apple WWDR G3 che emette il certificato Apple Development: il `.p12` esportato dal portachiavi porta solo la foglia.

**T11-P2 applicato (2026-12-12).** Su autorizzazione dell'utente, presente al Mac per il consenso del portachiavi, l'agente ha esportato la sola identità «Apple Development: apple@maurizioactis.it (PRF667R7JB)» (Team `XTU68E98BM`, Team personale senza account developer a pagamento: firma sì, notarizzazione no) in `ricerca/firma-macos/apple-development.p12` e caricato i tre secret `APPLE_*`. Il certificato scade il 2027-04-18: va rinnovato da Xcode e ricaricato prima di quella data.

**Procedura per l'utente (T11-P2, T11-P4).** Da eseguire sul Mac, nella cartella del repository:

1. Accesso Portachiavi → Portachiavi «login» → Certificati personali → «Apple Development: apple@maurizioactis.it (PRF667R7JB)» (Team `XTU68E98BM`, scade il 2027-04-18) → clic destro → Esporta → formato `.p12` in `ricerca/firma-macos/apple-development.p12`, con una password nuova.
2. Caricare i secret; la password e il file non passano dalla chat:
   ```bash
   base64 -i ricerca/firma-macos/apple-development.p12 | gh secret set APPLE_CERTIFICATE
   gh secret set APPLE_CERTIFICATE_PASSWORD          # chiede la password del .p12
   gh secret set APPLE_SIGNING_IDENTITY --body "Apple Development: apple@maurizioactis.it (PRF667R7JB)"
   ```
3. Sito: Cloudflare → Workers & Pages → progetto del sito → Impostazioni → Build → Deploy hooks → nuovo hook sul branch di produzione; poi `gh secret set CLOUDFLARE_PAGES_DEPLOY_HOOK` incollando l'URL.
4. Dirlo all'agente: avvia la «Solo build» e controlla nel log `TeamIdentifier=XTU68E98BM`.

### 2. omp 19.4

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| T11-O1 · P0 | SET-043 | Il setup upstream cambia solo per lo spostamento di `findNode` in `src/ui/node-tree.ts`. `npm run check:setup-flow -- --update`; riga di verifica SET-043 in `docs/requisiti/setup.md`; `docs/COMMANDS.md:204` → 19.4.0. Nessuna modifica a `src/lib/components/setup/`. | `npm run check:setup-flow` verde con omp 19.4.0. |
| T11-O2 · P1 | ASK-001…, D-T3 | Il parser 19.4 produce il blocco `mermaid`. Aggiungerlo a `FormBlock` (`extensions/studio-ask.ts`), al modello e a `block()` di `src/lib/agent/askForm.ts`, e disegnarlo in `AskForm.svelte` con un renderer passato dal contenitore (desktop `MermaidDiagram.svelte`, PWA il suo) e il sorgente come ripiego se il diagramma non compila. Un blocco sconosciuto non deve più cadere nell'editor JSON generico (`session.svelte.ts:4937`): `studio-ask.ts` lo rifiuta prima di aprire il modulo con un errore esplicito per l'agente. | Test: una richiesta con `<pre class="mermaid">` e con `<pre><code class="language-mermaid">` diventa un modulo; un blocco ignoto produce un errore leggibile, non l'editor. Prova reale su desktop, Companion e Studio Remote. |
| T11-O3 · P2 | ASK, D-T2 | `<booldeck><card name=…>`: oggi il modulo arriva vuoto e conta tutte le carte come saltate. Supportare le carte in `askForm.ts`, nelle bozze e in `AskForm.svelte` (sì/no per carta, tastiera, risposta booleana per nome), oppure rifiutarle in `studio-ask.ts`, secondo D-T2. | Test: un modulo con sole carte restituisce `{nome: true/false}`; un modulo misto mantiene campi e carte; nessun «tutte saltate» se l'utente ha risposto. |
| T11-O4 · P3 | — | omp 19.4 imposta `task.maxRecursionDepth = 1` in rpc. Verificare che corsie, Laboratorio, Piano e «Allinea tutto» non chiedano subagenti annidati; se qualcuno li chiede, adeguare il prompt o documentare il limite. | Ricerca nei prompt e nelle estensioni di Studio registrata nel registro `ask.md` o `setup.md`. |
| T11-O5 · P3 | SET-010 | Il passo Motore mostra «Update to 19.2.0» ma installa l'ultima versione: etichetta «Aggiorna omp». Commenti fermi a 18.18.3 (`notices.ts:77`, `studio-ask.ts:18`) aggiornati. | Testo IT/EN coerente con l'azione. |

### 3. Integrità Git

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| T11-G1 · P1 | R-MI-47, R-MI-71 | `copies.rs:1573-1612` (`remove_snapshot_additions`, `disk_matches_blob`): confrontare per tipo di voce. Per la modalità 120000 confrontare `read_link` con il testo del blob, anche per link a cartelle; per i file regolari usare l'hash. Un'unica lettura `ls-tree -r -z` dell'istantanea e un unico `hash-object --stdin-paths` per tutti i percorsi, con scadenza (copre anche il costo P2 di migliaia di processi). | Test con symlink non tracciato verso file e verso cartella, più una modifica tracciata: pull e avanzamento riescono; con conflitto il rollback lascia disco e indice come prima. Su Windows il test si salta se il sistema non permette di creare symlink. |
| T11-G2 · P2 | R-MI-61, R-MI-71 | `restore.rs:451-461`: riapplicare da solo un backup solo se la branch corrente coincide con `meta.branch` e la base è antenata di HEAD. Altrimenti tenere il riferimento e proporre il recupero esplicito. | Test: backup di `main`, utente passato a `feature` o con commit nuovi; il recupero automatico non tocca niente e il dialogo propone il ripristino. |
| T11-G3 · P3 | R-MI-71 | Raccolta: `mutation_refusal` nomina la cartella della corsia; un errore del ripristino esplicito si mostra nel dialogo e usa il percorso attuale del progetto se la cartella registrata non esiste più (`pendingRestore.ts:84-94`); l'avviso del backup non finisce nell'elenco dei file in conflitto; il `git add` del commit di fine turno disattiva anche gli hook (`post-index-change`); un backup del vecchio formato si ripristina con un'unione a tre vie su HEAD pulito, senza pretendere HEAD sulla base. | Un test per punto nei moduli `github::{copies,restore,turn_commit}` e in `test/` per `pendingRestore`. |

### 4. «Allinea tutto» e «Risolvi»

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| T11-A1 · P1 | R-MI-61, R-MI-74 | `copyConflictTask.ts:77-83`: il task di unione nasce assegnato a questa macchina (id assoluto), così `chooseTaskStart` non lo manda al titolare dell'auto-avvio. L'esito `blocked` non si perde più in `emit(...).catch`: l'utente vede perché non è partito. | Test: auto-avvio acceso su un'altra macchina, il task di unione parte qui. Prova reale con Mac e PC. |
| T11-A2 · P2 | S11-G5 | `copyAlign.svelte.ts:264-282`: scrivere l'elenco delle copie in attesa prima della fase di scambio; `CopyDivergenceStrip.svelte` mostra anche l'esito finale «In attesa di …» quando l'elenco non è vuoto. | Test: copia spenta e copia occupata nominate a giro concluso. |

### 5. Coda e consegna dei task rinviati

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| T11-Q1 · P1 | R-MI-15, R-REM-22 | `tasks.svelte.ts:919-1006`: serializzare per progetto la lettura-modifica-scrittura delle consegne, ricalcolando coda e ricevute dentro la sezione critica. | Test sullo store reale: due consegne simultanee allo stesso progetto; entrambe in coda, su disco e nelle ricevute. |
| T11-Q2 · P1 | R-MI-15, S11-Q1 | `relay/src/sockets.ts:713`: togliere la riga solo con `ok:true` o con un errore definitivo (rifiuto, validazione). Con un errore transitorio (progetto non ancora caricato, `disabled`, I/O) liberare la consegna in volo e ritentare con attesa crescente. L'host manda un codice d'errore classificabile. | Test relay: `ok:false` transitorio → la riga resta e viene riconsegnata; errore definitivo → riga tolta e telefono avvisato. |
| T11-Q3 · P1 | R-MI-15, S11-Q1 | Consegne in volo con scadenza che le libera senza cancellare la riga (`sockets.ts:558-575`); pulizia per socket e non solo per l'host attivo (`:297`); chiusura della PWA che libera la chiave (`:339`). Lato host, nessun comando prima che il listener del frontend sia registrato: Rust trattiene i comandi finché la finestra non dichiara di essere pronta (`remote/mod.rs:275`, `remote/commands.ts:861`). | Test relay per scadenza, socket sostituito e PWA chiusa; test Rust/TS per l'avvio a freddo: il comando arrivato prima del listener viene eseguito una volta. |
| T11-Q4 · P2 | S11-Q3 | `TaskEditor.svelte:306`, `tasks.svelte.ts:1178-1185`, `taskCommands.ts:538`: timbrare `content` e `options` solo se cambiano davvero. | Test: offline il telefono cambia il modello e il PC corregge il testo; alla riconnessione restano entrambe le modifiche. |
| T11-Q5 · P2 | R-MI-13 | `+page.svelte:3142` (`ensureTaskOnCopy`): mandare la coda della tessera da cui parte l'avvio, non lo specchio della copia remota. | Test: task appena creato e avviato subito su un'altra copia; nessun «task non trovato». |
| T11-Q6 · P2 | R-MI-13, F20, D-T1 | `autoDispatchGate.ts:174,182`: comportamento dell'avvio manuale di un task **non assegnato** quando il titolare dell'auto-avvio o l'ultima copia usata è spenta, secondo D-T1. Lo stato esplicito resta per la macchina assegnata spenta. | Test aggiornato secondo la decisione; desktop e PWA decidono allo stesso modo. |
| T11-Q7 · P2 | R-MI-12 | `queueReplication.ts:128`, `taskSerialization.ts:186`: per una voce scritta da una versione senza metadati (`updatedAt` più recente di `fieldVersions.meta`) usare `updatedAt` come istante di vita, così una ripresa fatta da una 1.10.0 non resta rimossa sulle copie 1.11. | Test con una 1.10.0 che riprende un task rimosso. |
| T11-Q8 · P3 | S11-L1 | Lacune di test: `deliverQueuedTask` con marca `missed`, scrittura fallita, ricevuta persa da uno scrittore vecchio; test sul collegamento con un peer «Lettura» che chiama `file_git_rev`. | Test presenti e verdi. |

### 6. Spostamento della chat («Continua su…»)

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| T11-S1 · P1 | R-MI-14, R-MI-62 | `session_move.rs:343-353`: se la destinazione ha già una versione più lunga della stessa chat o un arrivo attivo, non rispondere con un rifiuto certo; la partenza resta congelata (`sessionMove.ts:678-680`). | Test Rust «destinazione avanti» e test TS: nessun `clearMarker`, la partenza resta in sola lettura. |
| T11-S2 · P2 | R-MI-14 | `session_move.rs:268`: nel ritorno la nota d'arrivo cita sia la provenienza sia l'origine quando differiscono dalla cartella attuale. | Test W→M→W: la nota mappa i percorsi Mac sulla cartella Windows. |
| T11-S3 · P2 | R-MI-14 | `session_move.rs:298-337`: la partenza invia l'origine del proprio arrivo già verificato; la destinazione la accetta solo se coincide con l'intestazione del transcript. Insieme, l'identità `.transfer` oggi scritta e mai letta viene trasmessa e verificata dalla destinazione per riconoscere un nuovo tentativo dello stesso trasferimento. | Test W→M→L e test di nuovo tentativo con stessa e diversa identità. |
| T11-S4 · P2 | R-MI-62 | `sessionMove.ts:498-518`: se nessun tentativo è partito (tutti `BackendRouteError` prima dell'invio), l'esito è un rifiuto e la partenza torna scrivibile. | Test: destinazione spenta durante il congelamento → la chat si sblocca. |
| T11-S5 · P3 | R-MI-62 | `sessionMove.ts:133-140`: «Annulla» sparisce quando la corsia passa a un'altra chat. | Test con cambio di sessione nella stessa corsia. |

### 7. Aggiornamenti di Studio

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| T11-U1 · P2 | R-MI-38, R-MI-64 | `studio_updater.rs:1043-1049`, `peerUpdate.svelte.ts:292,403-407`: segno di vita anche per l'attesa locale di `installWhenIdle` e per un pacchetto lasciato su «Più tardi» finché la finestra è viva; un'operazione locale con pacchetto pronto non scade dopo 15 minuti. | Test Rust: attesa locale oltre 15 minuti, poi richiesta remota → stato esplicito «già in preparazione», nessuna sostituzione. |
| T11-U2 · P2 | R-MI-38 | `studioUpdater.svelte.ts:148`, `peerUpdate.svelte.ts:126-131`: un aggiornamento chiesto da un'altra macchina imposta l'operazione nello store, così qui tornano barra, «Annulla download» e il pulsante «Scarica» disattivato. | Test TS sull'integrazione di `installWhenIdle` remoto. |
| T11-U3 · P3 | — | Errori dell'updater in IT/EN da chiavi di traduzione (`peerUpdate.svelte.ts:232,371`) e codici dal backend invece di testi fissi. | Nessun testo fisso nei rami d'errore. |

### 8. Changelog, registri e documenti

- **T11-C1 · P1 — Voci superate.** In `CHANGELOG.md` e `CHANGELOG.en.md` riscrivere le voci che i fix S11 hanno reso false: push e merge automatici (riga 53), «Porta qui le modifiche» senza domande (54), unione per campo invece di «vince l'ultima modifica» (57), «Dispositivi» invece di «Altre istanze» (63, 222), controllo completo dell'altra istanza già disponibile (109), portachiavi macOS (121, scritta solo dopo la prova di T11-P2), ask con soglia 19.2.0 (223), «allineato a omp 19.4» (86). Togliere la 108, che parla di CI. Aggiungere i limiti noti: copie con lo stesso percorso testuale (RV-F6, 1.11.1) e modifiche solo in stage che non viaggiano con «Porta qui le modifiche».
- **T11-C2 · P2 — Dimensione delle note (D-T6).** Oggi 114.710 caratteri su 125.000. Le voci `Fixed` che correggono funzioni nate dopo la 1.10.0 confluiscono nelle relative voci `Added`, perché chi aggiorna dalla 1.10.0 non ha mai visto quei difetti. `release.mjs` rifiuta il bump se le note bilingui superano 125.000 caratteri.
- **T11-C3 — Conferma della riduzione (AGENTS §7, D-T5).** Le domande HTML non funzionano più su omp precedenti alla 19.2.0: la chat resta utilizzabile, compaiono l'avviso e «Aggiorna omp». Serve la conferma dedicata prima di pubblicare la voce.
- **T11-C4 — Registri.** Righe T11 in `docs/requisiti/{multi-istanza,ask,setup,remote-mobile,installer-windows}.md` con data, scenario ed esito; decisioni D-T1…D-T7 in `DECISIONS.md`; `docs/progetto` aggiornato a fine lavoro.

### 9. Fette di lavoro e proprietà dei file

| Fetta | ID | File di sua proprietà |
|---|---|---|
| W1 Git | T11-G1…G3 | `src-tauri/src/github/{copies,restore,sync,turn_commit}.rs`, `src/lib/stores/pendingRestore.ts` e il suo dialogo |
| W2 Allinea | T11-A1, A2 | `src/lib/stores/{copyConflictTask.ts,copyAlign.svelte.ts}`, `CopyDivergenceStrip.svelte`, `test/copy-align.test.ts` |
| W3 Coda | T11-Q1…Q8 | `relay/src/**`, `relay/test/**`, `src/lib/stores/{tasks.svelte.ts,queueReplication.ts,taskSerialization.ts,autoDispatchGate.ts}`, `src/lib/remote/{commands,taskCommands}.ts`, `src-tauri/src/remote/**`, `TaskEditor.svelte`, `+page.svelte` (solo `ensureTaskOnCopy`), `src-tauri/src/projects/mod.rs` (solo test di `file_git_rev`) |
| W4 Chat | T11-S1…S5 | `src-tauri/src/session_move.rs`, `src/lib/agent/sessionMove.ts`, `test/session-move-safety.test.ts` |
| W5 Updater | T11-U1…U3, O5 | `src-tauri/src/studio_updater.rs`, `src/lib/backend/peerUpdate*.ts`, `src/lib/stores/studioUpdater.svelte.ts`, `EngineStep.svelte` |
| W6 omp 19.4 | T11-O1…O4 | `extensions/studio-ask.ts`, `src/lib/agent/{askForm.ts,session.svelte.ts}` (solo ramo ask), `AskForm.svelte`, `relay/web/src/components/AttentionCard.svelte`, `scripts/omp-setup-flow.lock.json`, `notices.ts` |
| Integrazione | P1…P5, C1…C4 | `.github/workflows/*`, `link/depot.rs`, `messages/{it,en}.json` (le fette mandano le chiavi), changelog, registri, `PLAN.md`, `DECISIONS.md`, `COMMANDS.md` |

W1…W6 sono indipendenti e partono insieme. W3 e W6 toccano entrambe `relay/`: W6 solo `relay/web/src/components/AttentionCard.svelte`, W3 nient'altro in `relay/web`.

**Esito dell'implementazione (2026-12-01).** Tutti i T11 sono nel working tree, con i test elencati nei registri (`docs/requisiti/{multi-istanza,ask,remote-mobile,setup}.md`). Fette chiuse: W1 (symlink e recupero), W2 (Allinea tutto e avviso di avvio bloccato), W3 (consegna rinviata, avvio e coda per campo), W4 (spostamento chat, export invariato sul filo più `session_move_manifest` locale), W5 (identità dell'aggiornamento, errori IT/EN, etichetta del Motore), W6 (Mermaid e carte sì/no di omp 19.4). Integrazione: `release.yml` con `app,dmg`, intermedio WWDR G3 nell'import del certificato, misura Argon2id ignorata, impronta del setup a omp 19.4, limite di 125.000 caratteri in `release.mjs`, changelog riscritto (Added 62, Changed 44, Fixed 51, Removed 1, note bilingui 79.380 caratteri), decisioni D-T1…D-T7 in `DECISIONS.md`.

**Verifiche eseguite:** `npm run verify:nightly -- --full` verde su Mac (versions, icons, commands, setupFlow, preparation, types, clippy, tests, frontend, rust: 773 test Rust, 0 falliti, 3 ignorati) dopo aver tolto un `return` superfluo in `studio_updater.rs` che clippy segnalava; `cd relay && bun test` 203 passati, `bun run check:web` 0 errori, `bun run check` pulito; test JS mirati delle sei fette verdi (`copy-align`, `copy-task-start`, `session-move-safety`, `peer-update`, `pending-restore`, `tasks-store`, `queue-replication`, `remote-queue`, `remote-multimachine`, `frontend-auto-dispatch`, `ask-form-*`, `studio-ask-*`, `release-changelog`, `acl-coverage`). Su Windows `bun install --frozen-lockfile && npm test && cargo test --lib` è la prova di accettazione finale. **Nota del 2026-12-01:** il primo giro su PIE-CN-LTC13 è verde (736 test Rust, exit 0) ma copre il commit `ad5957dd`, perché `macchina_esegui` sposta la copia all'ultimo commit e non porta le modifiche non committate: il codice T11 va riprovato su Windows dopo il commit. Sul Mac i 773 test Rust sono quelli con il codice T11.

### 10. Ordine e criteri di uscita

1. **Correzioni:** W1…W6 in parallelo, con i test mirati della fetta dopo l'ultima modifica. Intanto l'integrazione fa T11-P1, P3, P5, O1 e prepara T11-C1…C3.
2. **Gate sul candidato:** `npm run verify:nightly -- --full` su Mac, setupFlow compreso; `cd relay && bun test && bun run check:web`; su Windows `bun install --frozen-lockfile && npm test && cargo test --manifest-path src-tauri/Cargo.toml --lib` con `macchina_esegui`.
3. **Nightly** (con autorizzazione) per avere su Mac e PC la build delle prove reali.
4. **Firma:** T11-P2 con l'utente, poi «Release multipiattaforma» in **Solo build** sul commit candidato; registrare SHA, versione e checksum degli installer.
5. **Prove reali** (utente, Mac + PC + telefono), con esito nei registri:
   - pull e fine turno su Windows con CRLF; symlink non tracciato più una modifica (T11-G1);
   - merge aperto in una corsia; tre copie con conflitti; «Allinea tutto» con l'auto-avvio acceso sull'altra macchina (T11-A1);
   - task assegnato all'altra macchina; due lavori rinviati allo stesso PC spento, poi acceso a freddo (T11-Q1, Q3);
   - chat Windows→Mac→Windows e nuovo tentativo dopo una riapertura fallita (T11-S1);
   - `ask` con diagramma Mermaid e con carte (T11-O2, O3), con reload e da Studio Remote; soglia su omp 19.1/19.2/19.4;
   - abbinamento in rete locale dopo 60 s; revoca di un telefono con lavori rinviati;
   - aggiornamento chiesto dall'altra macchina mentre qui lavora un agente (T11-U1, U2);
   - installer Windows: installazione pulita, upgrade da 1.10.0 (`/S`, interfaccia, `install-windows.cmd`);
   - due build macOS firmate di fila con «Consenti sempre» che resta valido (R-MI-66).
6. **Pubblicazione:** note IT/EN allineate ai comportamenti provati e sotto il limite; poi la domanda di pubblicazione. Senza risposta niente bump né tag.

---

## Piano di stabilizzazione 1.11.0 — seconda review (2026-11-30)

**Stato:** implementato il 2026-11-30 (sette fette parallele, un responsabile per la transazione Git e per il formato della coda); verifica automatica e prove reali sotto «Ordine e criteri di uscita». Nessuna pubblicazione autorizzata. **Fonte:** review statica `v1.10.0...5ddc92bf` ([diario](diario/2026-11.md), sessione `01a22cc8`), poi richiesta «prepara un piano per risolvere tutti i problemi che hai individuato». La Nightly di `11bd6ad` non verifica quel candidato.

**Perimetro:** tutti i P1 e P2 della seconda review entrano nella 1.11.0. Requisiti esistenti mantenuti; il rinvio di RV-F6 alla 1.11.1 non cambia. Non anticipare il tag, rimuovere funzioni, cambiare le impostazioni Git dell'utente o toccare repository e profili reali nei test. Nessun commit di release, bump o pubblicazione senza autorizzazione separata.

### 1. Integrità Git e autorizzazioni

| ID | Requisiti | Intervento | Prova di accettazione |
|---|---|---|---|
| S11-G1 · P1 | R-MI-47, R-MI-71 | In `github/{copies,sync,restore}.rs`, conservare separatamente indice e working tree prima di modificare l'uno o l'altro. Al rollback ripristinare entrambi, insieme a HEAD e ai file nuovi rimossi dall'operazione. Sul percorso riuscito riapplicare le modifiche sul nuovo HEAD senza accorpare una versione in stage a quella su disco; se non si possono riapplicare entrambe, fare rollback. Non usare lo stash dell'utente. | Stesso file: A in stage, B diverso su disco; più un file nuovo. Confrontare `HEAD`, diff in stage, diff non in stage e contenuto dopo successo e dopo conflitto; nel rollback coincidono con lo stato iniziale. Ripetere su Windows con `core.autocrlf=true` e su un worktree di corsia. |
| S11-G2 · P1 | R-MI-27, R-MI-61, R-MI-71 | Usare il recupero persistente anche per gli avanzamenti e le unioni automatiche che svuotano il worktree. Prima della prima scrittura registrare backup, base e identità del worktree effettivo. Non consumare il riferimento se ripristino o verifica falliscono; non applicarlo a un altro worktree o sopra nuove modifiche. Per i vecchi riferimenti senza un proprietario certo, esporre il recupero esplicito anziché indovinare dal commit di base. | Interrompere dopo registrazione, svuotamento e avanzamento; riaprire prima una corsia pulita sulla stessa base e poi l'originale. Solo l'originale riceve le modifiche. Se lo svuotamento o il ripristino falliscono, il backup resta raggiungibile e l'errore indica come recuperarlo. |
| S11-G3 · P1 | R-MI-27, R-MI-61, R-MI-71 | Condividere la precondizione di mutazione fra pull, fast-forward, merge automatico e recupero: sotto la guardia del repository, risolvere il worktree effettivo e controllare lì merge, rebase, cherry-pick o revert. Non annullare un'operazione che Studio non ha avviato. | Con la principale libera e un merge in conflitto nella corsia, provocare sia fast-forward sia divergenza con file sovrapposti. Indice, marker Git e file della corsia restano invariati; la UI nomina la corsia che blocca. |
| S11-G4 · P1 | R-MI-73, R-MI-74, D2 | In `turnCommit.ts` contare identità di macchina distinte nel gruppo, anche per un progetto aperto da remoto. In `turn_commit.rs` disattivare tutti gli hook e la firma **solo** nel processo di commit automatico; applicare il timeout anche con stdin e liberare la guardia solo dopo l'uscita del processo. | Progetto con una sola copia remota: nessun commit. Due copie: commit con i soli file del turno, stage estraneo intatto; hook `pre-commit` e `post-commit` di prova non partono. Un processo bloccato scade e un'altra operazione Git può proseguire. I commit espliciti dell'utente conservano hook e firma. |
| S11-G5 · P1 | R-MI-74 | In `copyAlign*.svelte.ts` identificare una copia con macchina e percorso proprio di quella macchina. Serializzare i confronti che condividono la guardia; leggere un rapporto del giro corrente prima di dichiarare la copia allineata o passare i suoi conflitti all'agente. Nominare copie spente/occupate e fallimenti senza trattarli come successo. | Due copie con lo stesso percorso testuale committano entrambe; con tre copie e due conflitti il compito dell'agente contiene entrambi. Una risposta `busy` o vecchia non conta come copia controllata. La copia occupata dall'agente non viene toccata. |
| S11-L1 · P1 | R-MI-09, R-MI-26, A6 | In `file_git_rev`, separare percorso relativo, selezione della revisione e lettura del blob. Risolvere solo branch ammessi o commit raggiungibili dalla storia permessa; risolvere il genitore richiesto dall'editor lato host. Non trattare input remoto come opzioni Git né dare accesso a oggetti o riferimenti interni WIP. Adeguare insieme `Editor.svelte` e `LaneReviewModal.svelte`. | Un peer con sola Lettura vede il diff di un commit e il confronto di corsia; riferimenti privati, revisioni non ammesse e percorsi fuori progetto vengono rifiutati. Il flusso WIP autorizzato continua a funzionare con «File e Git». |
| S11-L2 · P2 | R-MI-52, RV-R1 | Far passare revoca da Studio, revoca dalla PWA e logout dallo stesso percorso di invalidazione del dispositivo nel relay: sessioni, push, lavori rinviati e anteprime. Evitare che una risposta di anteprima già in volo la ricrei dopo la revoca. Non cambiare la titolarità della revoca. | Salvare un URL di anteprima, revocare il telefono da Studio e verificare che l'URL non sia più servito dal relay, anche con una risposta in volo. Il telefono revocato non consegna lavori rinviati; un altro telefono resta connesso. |

### 2. Spostamento della chat

- **S11-S1 · P1 — Chat pulita (R-MI-14, 62, 63).** In `copyMove.ts`, `copies.rs` e `sessionMove.ts` distinguere «nessuna modifica» da un errore vero. Un worktree pulito prosegue senza istantanea WIP; un errore Git o un cambio di base non viene scambiato per «pulito». **Prova:** spostare una chat non vuota tra due copie pulite, sia dalla principale sia da una corsia; ripetere con file nuovi e verificare che la partenza si ripulisca solo dopo la ricezione.
- **S11-S2 · P1 — Andata, ritorno e nuovo tentativo (R-MI-14, 62).** In `session_move.rs` e `sessionMove.ts` lasciare il JSONL invariato e registrare separatamente workspace corrente, provenienza e identità del trasferimento. Verificare l'appartenenza anche per un transcript già importato. Sotto la guardia di apertura, un nuovo tentativo può riusare un import solo se corrisponde alla stessa versione del transcript; se l'origine è proseguita, aggiornare la copia inattiva solo se è un predecessore verificato. Non sovrascrivere due storie divergenti. La partenza resta protetta finché non si sa se la destinazione è diventata scrivibile; in caso di esito incerto riprendere dallo stesso trasferimento, senza aprire due scrittori. **Prova:** Windows → Mac, nuovo turno, Mac → Windows con tutta la storia; poi import riuscito + riapertura fallita, ripresa all'origine e secondo trasferimento. Controllare marker e storico dopo un'interruzione tra import e riapertura.
- **S11-S3 · P2 — «Annulla» sempre disponibile finché prenotato (R-MI-62).** Legare il comando alla prenotazione, non al timer dell'avviso informativo. Nasconderlo quando l'utente annulla, il trasferimento parte o la prenotazione non è più valida. **Prova:** turno o domanda in attesa oltre 30 secondi; annullare, finire il turno e verificare che non parta alcun trasferimento.

### 3. Coda desktop e mobile

- **S11-Q1 · P1 — Lavori scaduti alla consegna (R-MI-15, R-REM-22).** In `relay/src/{sockets,store}.ts` e `taskCommands.ts` distinguere una consegna rinviata, attestata dal relay, da un comando nuovo con orario invalido. Se l'orario è già passato, salvare il task con la programmazione marcata `missed` prima di renderlo visibile allo scheduler: togliere semplicemente l'orario lo renderebbe candidabile all'auto-avvio ordinario. Legare i ritentativi alla stessa identità di consegna persistita con il task; il relay elimina la voce dopo conferma di salvataggio, non dopo la sola scrittura sul socket. Mantenere ordine, annullamento e revoca; negoziare il nuovo esito senza rompere il collegamento con gli host che non lo supportano. **Prova:** PC offline oltre l'orario, PWA chiusa, PC riacceso con auto-avvio acceso; il task ricompare una volta, non parte e resta avviabile a mano. Ripetere con disconnessione dopo il salvataggio ma prima della conferma, orario ancora futuro e telefono revocato.
- **S11-Q2 · P1 — Identità e routing della macchina (R-MI-13, R-REM-19, 20).** Scrivere l'ID assoluto da desktop e PWA prima della prima replica; convertire un vecchio `local` solo quando si conosce la macchina che lo ha scritto, mai rispetto a chi lo riceve. Usare la stessa decisione per l'avvio manuale da desktop e PWA: macchina assegnata; se assente, titolare dell'auto-avvio; altrimenti ultima copia usata. Una macchina assegnata ma spenta produce uno stato esplicito, non un avvio altrove. Da PWA «Avvia ora» usa l'assegnazione appena confermata, non quella precedente o una replica ancora in ritardo. Conservare il criterio di auto-avvio esclusivo di F20. **Prova:** assegnare da telefono al Mac sul Mac; avviare dalla vista Windows con auto-avvio acceso su Windows e osservare un solo avvio sul Mac. Ripetere invertendo le macchine, con cambio di assegnazione e avvio nello stesso gesto e con la macchina assegnata spenta.
- **S11-Q3 · P2 — Conflitti per campo (R-MI-12/F19).** In `queueReplication.ts`, serializzazione e ingressi di scrittura, registrare l'istante logico per campo modificabile più un criterio stabile di spareggio; tenere atomici i gruppi di campi che formano una sola scelta. Conservare rimozioni e stati di avvio come transizioni del task: una modifica di contenuto non lo fa risorgere o ripartire. Prima di cambiare il formato censire lettori/scrittori desktop, relay/PWA, tool e automazioni; per una voce precedente senza metadati usare il suo `updatedAt` di partenza, mantenendo `updatedAt` come sintesi per ordinamento e proiezione. **Prova:** offline, una copia cambia prompt e l'altra programmazione; alla riconnessione entrambe le modifiche sopravvivono su entrambe le copie. Due scritture sullo stesso campo convergono anche a parità di istante; modifica contro avvio o cancellazione non ricrea un task in coda.

### 4. Updater, runtime e pacchetti stabili

- **S11-U1 · P2 — Un aggiornamento mantiene la propria identità (R-MI-38, 64).** In `studio_updater.rs` e `peerUpdate.svelte.ts`, associare richiesta, versione, pacchetto verificato, eventi e azione di installazione alla stessa operazione. Download locale o remoto successivo non sostituisce il pacchetto mentre il primo aspetta; una seconda richiesta valida riceve uno stato esplicito. Solo abbandono verificato o esito terminale libera l'operazione: quindici minuti con lo stesso lavoro attivo non bastano. Eventi tardivi di un'altra richiesta non cambiano lo stato né installano altro. **Prova:** A scarica mentre un agente lavora; dopo oltre la soglia attuale arrivano B remoto e un download locale. Alla fine del lavoro si installa soltanto A; annullamento, reload e ritorno della macchina non riusano un pacchetto o un esito vecchio.
- **S11-O1 · P1 — Versione minima di omp (SET-010, SET-021, ASK-001, ASK-004).** Raccomandazione: soglia non bloccante `19.2.0` per la piena funzionalità, coerente nel setup, chip, messaggio di `ask` e changelog bilingue. Mantenere la chat utilizzabile su runtime precedenti e proporre l'aggiornamento prima della prima domanda; non reintrodurre l'import rimosso che rompe omp 19.3. **Prova:** su 19.1 avviso con azione «Aggiorna omp» senza apertura forzata del setup; su 19.2 e 19.3 un modulo reale si apre e consegna una sola risposta. Ripetere con reload e da Studio Remote.
- **S11-R1 — Firma e upgrade (R-MI-66, IWN-001/002/003/004/008/010/011).** Prima di distribuire verificare l'identità di firma usata **in CI** per macOS; se è ancora la vecchia firma senza Team ID, predisporre l'identità approvata e aggiornare i secret solo con autorizzazione. Verificare due build cloud consecutive: dopo l'eventuale prima migrazione e «Consenti sempre», quella successiva apre la stessa identità della macchina senza nuove richieste. Firma e notarizzazione sono verifiche distinte. Su Windows usare il wrapper prodotto dalla pipeline stabile: installazione pulita, aggiornamento da 1.10.0 nella cartella già in uso, `/S` e `install-windows.cmd`, avvio finale e ripiego senza WebView2 in ambiente isolato. Verificare nomi, versioni e checksum di `.exe`, `.dmg` universale, `.deb`, `.AppImage` e versione dell'immagine relay.

### Stato della verifica (2026-11-30)

- **Preflight completo:** `node scripts/verify-nightly.mjs --full` verde su tutti i gate — versions, icons, commands, setupFlow, preparation, types, clippy, tests, frontend, rust — in 1616 s, eseguito da solo sul working tree finale. Il gate `rust` ha compilato i test in 197 s ed eseguito 736 test in 1290 s (0 falliti, 3 ignorati). Due tentativi precedenti erano falliti per una closure `redundant_closure` di clippy (`session_move.rs`), corretta, e per una compilazione lanciata mentre una fetta stava ancora scrivendo i file.
- **Relay e PWA:** `cd relay && bun test` 195 passati; 6 fallimenti solo nel `rmSync` di `afterAll` su Windows (`EBUSY` su cartelle temporanee, anche in suite non toccate). `bun run check:web` 0 errori. Il gate cloud su Linux resta quello che conta per la pulizia delle fixture.
- **Test mirati:** `cargo test --lib` (736), `test/{session-move-safety,copy-align,turn-commit,queue-replication,peer-update,remote-multimachine,remote-task-commands,frontend-auto-dispatch,remote-queue}.test.ts`; `npm run check` 0 errori e 5 warning preesistenti.
- **Prove reali ancora da fare (S11-R1):** Windows+Mac+telefono per pull/fine turno con CRLF, merge aperto in corsia, spostamento chat andata/ritorno e nuovo tentativo, task scaduto consegnato a PC spento, avvio su macchina assegnata, tre copie con conflitti. Per gli installer: avviare «Release multipiattaforma» con **Solo build** dopo il push, provare installazione pulita e upgrade da 1.10.0 (`/S` e interfaccia grafica) e due build firmate consecutive sul Mac per il portachiavi. Niente di tutto questo è eseguibile dall'agente o prima di un commit/push autorizzato.
- **Limiti noti e accettati:** un riferimento di un worktree cancellato non si ripristina da solo (rifiuto esplicito, il backup resta); le modifiche solo in stage non viaggiano con «Porta qui le modifiche», che sposta il working tree come prima.

### Ordine e criteri di uscita

1. **Prima la sicurezza dei dati:** integrare S11-G1…G3 come un solo percorso Git transazionale. Poi S11-G4/G5 e S11-S1…S3, che dipendono dai contratti di occupazione, sincronizzazione e WIP. S11-L1/L2, S11-U1 e S11-O1 non dipendono dalla riscrittura Git. Per la coda, concordare prima formato e identità di S11-Q2/Q3, poi collegare consegna e conferma di S11-Q1: un solo responsabile integra le modifiche comuni allo store e al relay.
2. **Prove mirate dopo l'ultima modifica di ciascuna fetta:** fixture Git isolate (`github::{copies,sync,restore,turn_commit}` e `link`), `session_move` e `test/session-move-safety.test.ts`; `test/{copy-align,turn-commit,queue-replication,frontend-auto-dispatch,remote-task-commands,peer-update}.test.ts`, test interessati del relay/PWA e quelli dei chiamanti. Usare errori indotti, clock controllato e riapertura degli store; non sostituire le prove dei comportamenti con controlli sul sorgente. Annotare requisito, revisione, scenario ed esito nei registri. Prima del tag, eseguire una volta `npm run verify:nightly -- --full` sul candidato finale, più test e typecheck relay/PWA.
3. **Accettazione su macchine reali:** Windows + Mac e telefono, repository di prova; usare una terza copia per S11-G5 (il test mirato può usare una fixture per il terzo host). Oltre agli scenari qui sopra, chiudere le prove ancora aperte del piano del 28 novembre: pull e fine turno con CRLF, merge in corso, `ask` con reload/attach, abbinamento LAN dopo 60 s e revoca con lavori in attesa. Nessuna seconda istanza sul desktop operativo; usare macchine o profili di prova oppure l'installazione già aperta con l'utente.
4. **Candidato e autorizzazione:** tutti gli S11, inclusi i P2, devono avere esito. Usare i job di build e firma della stabile per ottenere gli installer di prova senza pubblicare la stabile; una RC non dimostra da sola il percorso del feed stabile. Identificare commit, versione e checksum dei pacchetti sottoposti a prova e non dare per scontata una promozione di artefatti che il workflow corrente non esegue. Allineare le note IT/EN ai comportamenti verificati, inclusi soglia omp, merge per campo e portachiavi. Solo allora chiedere la scelta di pubblicazione; senza autorizzazione non eseguire bump, tag, push o upload.

---

## Correzioni pre-1.11.0 dalla review completa (2026-11-28)

**Data:** 2026-11-28. **Stato:** piano approvato dall'utente con il modulo della stessa sessione (perimetro P0+P1+P2, decisioni D1–D8, D6 rimandata a 1.11.1) e implementato lo stesso giorno; `verify:nightly --full` verde, prove su due macchine reali ancora da fare. Piano con le evidenze `file:riga`: `ricerca/review-1.11/PIANO.md` (locale, fuori da git); rapporti per fetta in `ricerca/review-1.11/rapporti/`.

**Richiesta:** «fai una code review completa per valutare primo passaggio per bump versione stabile 1.11», poi «prepara un piano completo per implementare tutti questi fix» (2026-11-28).

**Esito della review:** gate `verify:nightly --full` verdi, ma la release non è pronta: fine riga su Windows nelle istantanee e nei commit automatici, merge dell'utente cancellato da una pull, task programmati fermi a copia unica, cloni locali fusi in una tessera, chiavi dei provider leggibili da una macchina abbinata, comandi rinviati di un telefono revocato.

| Fetta | Contenuto | ID | Requisiti |
|---|---|---|---|
| G | Git delle copie: fine riga (D1), operazioni in corso, istantanea con ref e recupero (D3), commit automatici senza hook (D2), guardia per repository, clone (D7) | RV-G1…G12 | R-MI-26, 27, 28, 47, 71, 73, 74 |
| F | Code, progetti, auto-avvio: programmati a copia unica, cloni locali, macchina assoluta nei task, interruttore remoto, doppio avvio, uscita | RV-F1…F8 (F6 → 1.11.1) | TPR-016, R-MI-12, 13, 15, 18, 45 |
| A | Chat: ask dopo reload/attach, spostamento chat con export fallito, SVG, bozze tardive | RV-A1…A5 | ASK-003, 007, 009, R-MI-28, 62 |
| L/U | Link e updater: chiavi dei provider, abbinamento LAN, `lab_export`, artefatti exec, hash dell'updater, aggiornamento omp remoto, patch tao in CI | RV-L1…L7, RV-U1…U5 | R-MI-09, 36, 37, 38, 54, 68, 69 |
| R | Relay e PWA: revoche, avvio rinviato, mailbox Argon2id (D4), README (D5) | RV-R1…R7 | R-REM-17…25, R-MI-55 |
| C | Changelog (una sola `### Fixed`, voci esistenti corrette: D8), registro, stringhe | RV-C1…C6 | — |
| X | Review delle aree non coperte (setup, modelli, automazioni, script nightly, sito) | RV-X1, RV-X2 | — |

**Verifiche da fare sulle due macchine reali:** pull e fine turno su Windows con `core.autocrlf=true`; pull con merge in conflitto aperto; task assegnato a una macchina dall'altra; ask aperto + reload e apertura remota; abbinamento LAN confermato dopo 60 s; revoca di un telefono con comandi rinviati.

---
## Polish di stabilità dopo la multi-istanza (2026-11-28)

**Data:** 2026-11-28. **Stato:** piano approvato dall'utente con il modulo della stessa sessione (tutti i flussi W1–W10, decisioni D1–D10) e implementato; attrito git fra le macchine aggiunto dopo (W11, F34, R-MI-71…74). Piano completo con le evidenze `file:riga`: `ricerca/polish-2026-11-28/PIANO.md` (locale, fuori da git), rapporti per fetta in `ricerca/polish-2026-11-28/rapporti/`.

**Richiesta:** «abbiamo aggiunto un sacco di roba con la multi istanza e ora trovo tutto molto più instabile di prima [...] Voglio tornare ad avere un prodotto super stabile» (2026-11-28).

**Cause trovate:** `link:status` emesso ogni 5 s senza cambiamenti (22.348 `get_omp_version` in 30 h); omp 19.2.1 esegue i comandi in una fila e accoda le risposte dietro i progressi dei subagenti, e Studio trasformava i timeout in chat vuote, avvisi e falsi «Channel stalled»; gare nella ricostruzione della chat; ripresa remota per solo numero di sessione; storie senza antenato che perdevano commit; automazioni comando che non partivano mai.

| Flusso | Contenuto | ID |
|---|---|---|
| W1 | Collegamento senza polling a vuoto, costo git e log | S2-03…07, S2-14/15, S3-01…04, S3-07, S3-10, S3-29, S5-07, S7-04/05, S8-08, S8-11 |
| W2 | Sessioni remote, ripresa e trasporto | S1-rpc-01/02/03/07/08/09/10, S2-02, S2-08, S2-16…18, S3-05, S3-06, S8-02/03, S8-12, S14-06 |
| W3 | Sessione agente | S4-01…17, S1-rpc-04/06, S3-09, S3-17…19 |
| W4 | Avvisi (D1, D4) | S4-03, S1-rpc-05, S13-05, S3-08, S3-11…16, S3-20, S3-22, S3-25…28, S2-09, S6-04 |
| W5 | Guscio, pannelli, animazioni | S6-01…20 (S6-06 rimandato, S6-14 non approvato), S5-01…05, S5-08, S8-13 |
| W6 | Dati e persistenza | S2-01, S7-01…03, S7-08/09, S9-08, S8-05 |
| W7 | Backend: processi, automazioni, uscita (D3) | S9-01…13, S8-01, S8-04, S8-06/07, S8-09, S8-15…19, S2-10…13 |
| W8 | Estensioni e relay | S10-02…04, S10-07…09 (S10-01 solo nota: relay sempre dietro proxy) |
| W9 | Test (D5) | S11-01, S11-04…07, S11-09…13, S11-16, S4-16 |
| W10 | Codice morto (D6, D8) | S12-01…20, focus-trace, 3 comandi `automations_*`, chiavi i18n senza uso |
| W11 | Attrito git zero (F34) | R-MI-71, R-MI-72, R-MI-73, R-MI-74 |

**Verifiche da fare sulle due macchine reali:** un'ora di log a macchine ferme senza `get_omp_version` ogni 5 s; ricarica con chat remota aperta; riavvio del PC con chat remota aperta dal Mac; commit dal Mac con Windows in primo piano; scenari di accettazione di R-MI-71…74.

---
## Nightly locale Windows — accelerazione delle verifiche e del rilascio

**Data:** 2026-11-05. **Stato:** implementazione approvata dall'utente («ok procedi pure») e in corso; nessuna autorizzazione a pubblicare. Registro: [NLC-001…010](requisiti/nightly-locale.md).

### Obiettivo, perimetro e invarianti

Ridurre l'attesa locale completa, non soltanto il tempo di `npm run nightly`: includere i controlli eseguiti dall'agente prima del commit e il tempo fino alla disponibilita dell'installer Windows. Priorita ai processi Git e ai test Rust sulla workstation con Sophos. Nessuna promessa di durata prima dei confronti.

- Non cambiare i workflow cloud o le piattaforme pubblicate, non disabilitare Sophos e non aggiungere esclusioni antivirus.
- Non estendere l'intervento al comportamento Git di produzione, al polling dell'app o a una riscrittura del backend.
- Non togliere scenari Git/worktree, non aggiungere skip per velocizzare e non trasformare failure in warning.
- Non usare il diario reale, gli archivi personali delle sessioni o repository operativi come fixture.
- Non avviare una seconda istanza desktop; non cancellare target o eseguibili in uso per simulare una cache fredda.
- Non fare bump, commit, push, tag o upload senza autorizzazione esplicita. Il lavoro parcheggiato resta intatto.

### Punto di partenza e flusso da correggere

Misure locali del 2026-11-05: suite JS 73,0 s (55,1 s in sources del diario); controllo tipi 89,7 s; catalogo comandi 4,4 s; sola compilazione lib-test Rust 55,4 s. Sources con archivio temporaneo isolato: 135 ms. Non sono misure dell'intero rilascio. La suite JS ha un fallimento noto sul percorso Windows lungo/8.3; il controllo tipi ha 6 warning e la compilazione lib-test 16: separarli dalle regressioni introdotte.

Il protocollo dell'agente richiede verifiche prima della pubblicazione. `scripts/publish-nightly.mjs` ripete il catalogo comandi, controlla le icone, applica la versione temporanea e avvia Tauri: frontend, Rust con profilo nightly, NSIS e upload. Non esegue direttamente `cargo test`. Il profilo dei test e quello dell'installer sono distinti. Il runner Rust e gia parallelo; il runner JS passa invece un solo aggregatore a Node.

### Contratto operativo proposto

- Nuovo comando **`npm run verify:nightly`**, implementato in `scripts/verify-nightly.mjs`: sola verifica, nessuna pubblicazione; utilizzabile sul working tree non committato.
- **`npm run verify:nightly -- --full`**: forza tutte le verifiche senza riuso di esiti precedenti. Resta la via diagnostica e di accettazione finale.
- `npm run check`, `npm test`, `npm run check:commands` e i comandi Cargo individuali restano funzionanti autonomamente; il runner non deve richiamare se stesso tramite questi comandi.
- `npm run nightly` usa lo stesso preflight prima delle mutazioni di versione. Se esiste una prova valida, riusa solo i gate equivalenti e dichiara quali; altrimenti li esegue. Non aggiungere un generico `--skip-tests`.
- Esiti per gate: **eseguito / riusato con prova / fallito / non avviato**. Nessun «tutto passato» se un controllo non e stato eseguito o riusato legittimamente.
- File locale ignorato, proposto `.omp/cache/nightly-verification.json`: solo fingerprint, versione dello schema, comandi, durate, ambiente rilevante e risultati; niente credenziali o contenuti di documenti/sessioni. Non e una firma di sicurezza e non sostituisce il gate completo della stabile.
- Una sola verifica/pubblicazione locale per workspace alla volta, con lock e recupero sicuro dopo interruzione; non interferire con i lock dei progetti aperti in Studio.

### Mappa di conservazione dei requisiti

| ID | Destinazione | Esito del piano |
|---|---|---|
| NLC-001, NLC-010 | NL0, NL1, NL8 | Mantenuti: tempi completi e confronto locale |
| NLC-002 | NL1, NL6, NL7 | Mantenuto: comando standard, niente ripetizioni equivalenti |
| NLC-003 | NL2 | Mantenuto: test della funzione Diario, non del diario del progetto |
| NLC-004 | NL3 | Mantenuto: meno processi Git nelle sole fixture |
| NLC-005 | NL4, NL5 | Mantenuto: parallelismo controllato, niente competizione Cargo |
| NLC-006 | NL6 | Mantenuto: riuso nativo solo con input identici e prova completa |
| NLC-007 | Tutte le fasi | Mantenuto: copertura ed errori bloccanti |
| NLC-008, NLC-009 | NL0, NL7, NL8 | Mantenuti: perimetro locale e pubblicazione protetta |

Nessuna rimozione di requisito. La sostituzione dell'aggregatore JS non elimina test; eventuali rimozioni di controlli che non risultino realmente equivalenti richiedono decisione separata, non questa tabella.

### Fasi operative

#### NL0 — Baseline riproducibile e inventario degli input (NLC-001, 007…010)

- Leggere il registro NLC e controllare le modifiche utente nei percorsi coinvolti. Inventariare i gate reali e i caller di runner, publisher e script npm, inclusi i test e la documentazione operativa.
- Registrare toolchain, feature/target, cache calda o fredda e contesa di altri processi; non attribuire un tempo a Sophos senza prova specifica. Il vincolo operativo resta quello segnalato dall'utente.
- Per Rust separare preparazione lib-test e runtime usando il percorso dell'harness emesso da Cargo, non un nome hash fisso. Il programma desktop non deve mai essere lanciato.
- Per gli scenari Git usare Trace2 verso file temporanei locali, contando anche processi figli e distinguendo setup, operazione verificata, assert e cleanup. Non contare soltanto gli spawn espliciti nel codice.
- Non rieseguire una suite lenta solo per riconfermare la segnalazione: partire dalle evidenze note e raccogliere la baseline mancante durante il primo confronto necessario; misure storiche e attuali restano distinte.
- **Uscita:** elenco dei controlli, input da invalidare, scenari rappresentativi e baseline con limiti espliciti. Nessun numero storico spacciato per risultato corrente.

#### NL1 — Orchestratore standard e tempi per fase (NLC-001, 002, 009, 010)

- Aggiungere `scripts/verify-nightly.mjs` e il comando npm; usare Node e argomenti strutturati, nessuna dipendenza nuova o PowerShell.
- Prima implementare il percorso completo equivalente all'attuale, senza cache di esiti e senza ridurre controlli. Distinguere gate frontend, catalogo/icone, versioni e gate nativi.
- Non anteporre automaticamente `cargo check` a `cargo test` se target e feature coperti sono equivalenti; mantenere separatamente ogni verifica aggiuntiva realmente necessaria emersa nell'inventario.
- Raccogliere tempi monotoni per gate e durata totale; log distinti e limitati per job, exit code corretto, errore di spawn esplicito, annullamento dei figli e nessuna prova verde dopo interruzione.
- **Uscita:** il comando reale su una copia temporanea del progetto rileva un errore deliberato in un gate e termina non-zero; il percorso valido esegue tutti i gate previsti una sola volta. Copia temporanea dentro `ricerca/`, nessuna pubblicazione.

#### NL2 — Isolamento del Diario e confronto dei percorsi Windows (NLC-003, 007)

- In `test/studio-docs.test.ts` assegnare `PI_CODING_AGENT_DIR` a una cartella temporanea per la fixture, ripristinando l'ambiente anche in caso di errore; usare archivi e sessioni sintetici, senza leggere quelli reali.
- Coprire sources con documenti e sessioni appartenenti a due progetti: include quelle giuste, esclude quelle estranee, non modifica file. Dimostrare che un archivio personale configurato esternamente non viene aperto.
- Canonicalizzare entrambi i lati del confronto sul worktree Windows; verificare l'identita della directory, non eliminare l'asserzione o imporre un formato testuale incidentale.
- Non modificare il contenuto del diario del progetto ne il comportamento della funzione in produzione per aggirare il test.
- **Uscita:** scenario funzionale isolato e worktree lungo/8.3 verdi; confronto del tempo di sources; archivio reale non consultato.

#### NL3 — Meno avvii Git nelle fixture Rust (NLC-004, 007, 008, 010)

- Partire da `src-tauri/src/github/sync.rs` e `src-tauri/src/projects/worktrees.rs`. Ci sono gia seed OnceLock, configurazioni batch e manutenzione automatica disabilitata nelle fixture: misurare cio che resta.
- Sostituire letture separate solo quando un comando strutturato restituisce davvero gli stessi dati: ad esempio status porcelain v2 con branch oppure for-each-ref con piu campi. Usare delimitatori robusti per nomi con spazi e Unicode; non introdurre parsing dell'output destinato all'utente.
- Evitare processi `git config` per chiave; impostare branch iniziale in init e parametri per la singola invocazione dove equivalenti. Non scrivere configurazioni globali.
- Riutilizzare seed immutabili per processo di test e copie indipendenti; ridurre file e commit del setup al minimo necessario. Non condividere worktree mutabili o usare hard link sugli oggetti senza una prova d'isolamento.
- Non usare shell/alias per fingere un batch: add, commit e push restano processi distinti. Non sostituire Git reale nelle operazioni che il test deve verificare.
- Un helper comune solo se elimina duplicazione reale tra le due fixture, senza framework generale di test o refactoring dei comandi di produzione.
- **Uscita:** meno processi nella preparazione degli scenari scelti e confronto wall-time; pull reale, rifiuto dirty/untracked, modifiche preservate, creazione/elenco/rimozione, unborn/detached e worktree concorrenti mantengono gli stessi esiti. Misurare setup e scenario completo: non occultare il costo del seed.

#### NL4 — Test JS isolati per file e preparazione condivisa (NLC-002, 005, 007)

- In `scripts/run-smoke-tests.mjs` scoprire automaticamente i file di test e passarli a `node:test`, preservando loader alias e shim rune per ogni processo.
- Migrare eventuale setup dell'aggregatore; rimuovere solo l'aggregatore reso obsoleto. Nessun file eseguito due volte o dimenticato; conservare la copertura della scoperta automatica.
- Preparare traduzioni e Svelte Kit una sola volta prima dei consumatori. I comandi standalone restano autosufficienti; il preflight invoca lo stesso codice condiviso senza rigenerare file mentre altri job li leggono.
- Confrontare 1, 2 e 4 processi sullo stesso insieme di test. Scegliere il limite con misure, non con il numero di core; se peggiora, conservare il valore piu basso. Non parallelizzare nello stesso processo suite che mutano window, document, environment e store.
- **Uscita:** stessi test selezionati/esiti, nuova scoperta automatica funzionante, nessuna dipendenza dall'ordine e miglioramento locale dimostrato oppure configurazione seriale mantenuta con motivazione.

#### NL5 — Sovrapposizione controlli indipendenti e costo Cargo (NLC-001, 005, 007, 010)

- Dopo la preparazione comune, sovrapporre un ramo frontend e uno Rust; catalogo/icone possono stare nel ramo leggero senza aggiungere altri job pesanti indiscriminatamente.
- Non eseguire Cargo check/test/build contemporaneamente sulla stessa target directory. Compilazione test e installer restano sequenziali; non duplicare target directory per mascherare un lock.
- Mantenere la cache Cargo locale, senza clean. Valutare il costo debug/link del profilo test (anche simboli di debug ridotti) con un confronto dedicato, senza cambiare ottimizzazione o comportamento dell'app distribuita e senza applicare modifiche al profilo solo per supposizione.
- Misurare la concorrenza Rust corrente e limiti conservativi sugli scenari con molti processi Git: meno thread puo essere piu veloce sotto scansione; non forzare la serializzazione dell'intera suite senza confronto.
- **Uscita:** nessuna contesa Cargo o rigenerazione i18n; tempi separati e wall-time end-to-end; configurazione scelta documentata. Nessuna promessa di sommare linearmente i risparmi delle singole fasi.

#### NL6 — Riuso conservativo delle verifiche riuscite (NLC-002, 006, 007, 009)

- Definire fingerprint per gate, calcolati dai contenuti effettivi del working tree inclusi file non tracciati rilevanti, non da mtime o solo dall'ultimo commit.
- Inventariare input Rust: sorgenti/test, moduli e include esterni, manifest/lock, build.rs, configurazione Cargo/Tauri/capability/risorse lette dalla build, target/feature, compiler/linker/SDK e variabili rilevanti. Quando la dipendenza non e classificabile, invalidare conservativamente; nessuna assunzione «solo .rs».
- Per il gate JS includere test, runner/loader, moduli consumati, messaggi/configurazione i18n e lock/toolchain; nessun riuso del catalogo live tra invocazioni senza un'identita verificabile del binario/configurazione omp. In prima implementazione rieseguire quel controllo economico.
- Salvare atomicamente solo risultati completi riusciti, in directory ignorata da Git; hash prima e dopo l'esecuzione. Mutazione durante il gate, schema sconosciuto, file mancante/corrotto, errore o annullamento invalidano il riuso.
- Una prova puo sopravvivere al commit dello stesso contenuto, non a un cambiamento dei suoi input. Nessun riuso attraverso la mutazione di versione Nightly senza equivalenza esplicitamente dimostrata: non escludere globalmente i file versione dai fingerprint.
- **Uscita:** modifica frontend riusa il gate Rust solo se input invariati; modifica Rust, test, dipendenza, build.rs, include, feature, toolchain o configurazione lo riesegue; `--full` ignora la prova. Scenari fail-closed e corruzione coperti da test comportamentali.

#### NL7 — Integrazione nel publisher e allineamento del protocollo (NLC-002, 007…009)

- Collegare `scripts/publish-nightly.mjs` al preflight comune prima di cambiare versioni, compilare o pubblicare; mantenere working tree pulito per l'installer pubblicato, ripristino versioni, checksum e identita commit.
- Evitare il doppio catalogo comandi/icone nella stessa esecuzione; eliminare codice duplicato dopo migrazione, senza usare come scorciatoia i flag di emergenza esistenti.
- Il preflight sul lavoro non committato non committa. Dopo autorizzazione, commit e push, il publisher rivalida gli input: riusa solo prove ancora valide sul contenuto finale.
- Aggiornare istruzioni operative e regole dell'agente insieme al cutover, per sostituire la sequenza manuale con il comando standard; usare la skill writing-for-agents prima di modificare le regole. Le regole correnti restano valide fino al cutover.
- Stabile e CI mantengono i propri gate completi: nessun bypass della release stabile. Lasciare invariati i workflow e il completamento automatico degli altri OS.
- **Uscita:** dry-run reale su copia temporanea del repo sotto `ricerca/`, con versioni temporanee ma senza upload; fallimento o Ctrl+C non pubblicano e ripristinano lo stato. Nessuna modifica a eseguibili dell'app in uso.

#### NL8 — Accettazione integrata e consegna (NLC-001…010)

- Eseguire una sola verifica completa sullo stato finale (`--full`), senza distribuire suite globali ripetute tra subagenti; prima restano necessari gli scenari mirati degli interventi.
- Confrontare: verifica completa senza riuso; seconda verifica identica; modifica soltanto frontend; modifica nativa; modifica toolchain/configurazione; prova corrotta; interruzione. Le mutazioni di prova vivono solo nella copia temporanea.
- Report con durate per fase e totale, processi Git setup/scenario, cache/prove riusate, esiti, warning preesistenti e limiti. Nessuna soglia «sotto 5 secondi» non dimostrata.
- Non misurare upload o dichiarare il rilascio completo senza autorizzazione: il dry-run prova fino all'installer; il primo rilascio autorizzato aggiunge la misura della disponibilita dell'asset Windows.
- Aggiornare registro NLC con le prove, istruzioni di uso e diario. Changelog IT/EN solo per cambiamenti rivolti all'utente dell'app; sole modifiche di tooling/documentazione non richiedono bump o voce secondo le regole del repo.
- **Uscita:** tutti i requisiti verificati oppure limite esplicito non dichiarato chiuso; nessuno scenario funzionale rimosso; nessuna regressione nascosta. La decisione di pubblicazione e separata dal completamento tecnico.

### Ordine e parallelismo del lavoro

NL0 → NL1 → NL2/NL3 → NL4 → NL5 → NL6 → NL7 → NL8. Dopo l'inventario, NL2 (fixture Diario) e NL3 (fixture Git) sono indipendenti e possono essere implementati da agenti distinti; un solo proprietario integra runner, package.json e publisher. I moduli di fixture non devono essere riscritti contemporaneamente da piu agenti. Nessuna build/lint/suite globale nei lavori delegati; verifica integrata una volta dopo l'integrazione.

### Criterio di successo complessivo

La Nightly locale richiede meno attesa misurata, soprattutto quando il backend e gia stato verificato e cambia solo il frontend. I miglioramenti devono derivare da meno I/O/processi e da riuso provato, non dalla scomparsa di test o dai gate saltati. Se una tecnica non migliora il tempo o rende l'invalidazione incerta, non viene attivata; si conserva il percorso completo corretto e si registra il motivo.

---


## Piano di stabilizzazione 1.2.1 — audit NO-GO

**Stato:** pianificato. La pubblicazione stabile resta bloccata finche tutti i P0 e P1 sono chiusi, la matrice di verifica e verde e il secondo audit non rileva blocker.

Le fasi 0-9 piu sotto restano come storico dell'implementazione. Le loro spunte non sostituiscono i gate correnti: le dichiarazioni non piu vere vengono riallineate nello step S30.

### Metodo di esecuzione

- Un solo step e attivo alla volta. Ogni step termina con il proprio test comportamentale mirato prima di passare al successivo.
- `Main` mantiene ownership dei file condivisi e integra ogni risultato. Uno step marcato `Subagente` puo essere implementato in worktree isolato; il subagente non esegue suite globali.
- Gli step che condividono `setup.rs`, `session.svelte.ts`, `TopBar.svelte`, `AskCard.svelte`, `tauri.conf.json` o i workflow sono sempre serializzati.
- Nessuna failure viene trasformata in default distruttivo, warning ignorato o fallback implicito.
- Nessun bump, commit, push o tag durante la remediation. Changelog, decisione di pubblicazione e pipeline arrivano solo dopo la chiusura tecnica completa.

### Definition of done per step

1. La causa radice e corretta senza alias, shim o percorso legacy rimasto attivo.
2. Tutti i caller coinvolti sono migrati.
3. Esiste un test solo quando protegge un contratto osservabile o una regressione plausibile.
4. Il test mirato e lo smoke del percorso modificato passano.
5. Errori, rollback e stato persistito sono verificati, non solo il percorso felice.
6. Il diff non introduce nuovi warning, permessi o dipendenze non giustificati.

### Fase A — P0: integrita, dati e pipeline

- [x] **S01 — Installer OMP fail-closed** (`Main`, review sicurezza)
  Intervenire in `src-tauri/src/setup.rs` e `SetupModal.svelte`: rendere obbligatorio un digest attendibile prima dell'installazione, scaricare nello stesso filesystem della destinazione, verificare SHA-256, sostituire atomicamente e avviare OMP solo dopo la verifica. La UI deve distinguere download, verifica e installazione.
  **Accettazione:** hash assente, manifest irraggiungibile, mismatch e asset inatteso non modificano l'eseguibile esistente; hash valido installa e avvia; test per tutti e quattro i casi.

- [x] **S02 — Configurazioni lossless e atomiche** (`Main`, review sicurezza)
  Rifattorizzare `src-tauri/src/models_ops.rs`: distinguere file assente da errore di lettura, rifiutare YAML/JSON invalido, preservare campi sconosciuti, serializzare una sola volta e sostituire con temp file, flush e rename atomico. Applicare lo stesso contratto ai provider custom e impedire write concorrenti.
  **Accettazione:** config invalida o illeggibile resta byte-per-byte invariata; campi estranei sopravvivono; una failure di replace conserva il file precedente; test di concorrenza e rollback.

- [x] **S03 — Smoke test realmente multipiattaforma** (`Subagente`)
  Rendere esplicita la piattaforma nei helper di `test/context-menu-and-tree.test.ts` e coprire semantica Windows case-insensitive e POSIX case-sensitive senza dipendere dal runner.
  **Accettazione:** lo stesso test passa su macOS, Windows e Linux; il job `resolve` della release non fallisce prima della build.

**Gate A:** S01-S03 completati; relativi test Rust/TS verdi; nessun percorso fail-open o test dipendente da `process.platform`.

### Fase B — P1: confini di sicurezza

- [x] **S04 — Rimuovere `cmd /C` dai launcher Windows** (`Subagente`, review sicurezza)
  In `src-tauri/src/external.rs` avviare editor e terminali direttamente con argomenti strutturati. Non concatenare mai path in un linguaggio shell.
  **Accettazione:** cartelle contenenti spazio, `&`, `|`, `^`, parentesi e Unicode vengono aperte letteralmente; nessun comando aggiuntivo viene interpretato.

- [x] **S05 — Confinare Apply Rule contro symlink** (`Subagente`, review sicurezza)
  Riutilizzare il resolver canonico di `projects` in `rules_ops.rs`; rifiutare symlink foglia e target canonici fuori dalla root.
  **Accettazione:** traversal e symlink esterno falliscono senza modificare il target; file regolare interno continua a funzionare.

- [x] **S06 — Allowlist dei protocolli esterni** (`Main`)
  Centralizzare l'apertura URL della sessione agente: consentire automaticamente solo `https:` e `http:`; bloccare URI malformati e richiedere un flusso esplicito per qualunque schema aggiuntivo realmente necessario.
  **Accettazione:** `file:`, `javascript:`, `data:` e custom scheme non vengono aperti da eventi RPC; URL web validi restano funzionanti.

- [x] **S07 — Chiudere le vulnerabilita runtime frontend** (`Subagente`, review sicurezza)
  Aggiornare DOMPurify e le dipendenze che ne fissano copie vulnerabili, rigenerare il lockfile e valutare separatamente gli advisory non raggiungibili nella build Tauri statica.
  **Accettazione:** nessun advisory high/moderate raggiungibile nel runtime distribuito; i test di sanitizzazione SVG/HTML/Mermaid continuano a passare.

**Gate B:** test ostili su path, symlink, URL e sanitizzazione verdi; `bun audit` senza vulnerabilita high/moderate applicabili al runtime.

### Fase C — setup e adattamento piattaforma

- [x] **S08 — Window chrome nativo su macOS** (`Subagente UI`, integrazione `Main`)
  Rendere la shell platform-aware: controlli custom minimize/maximize/close solo su Windows; traffic light, drag region, fullscreen e double-click titlebar conformi a macOS. Usare configurazione Tauri specifica per piattaforma invece di un unico `decorations: false`.
  **Accettazione:** screenshot e smoke reali su entrambe le piattaforme; nessun controllo Windows su macOS; snap/maximize Windows e fullscreen macOS funzionanti.

- [x] **S09 — Attendere l'idratazione dei progetti** (`Main`)
  Esporre uno stato/promise `ready` dallo store progetti e serializzare `checkSetupContract` dopo il caricamento persistito.
  **Accettazione:** un utente con progetti salvati non vede mai il setup per uno stato vuoto transitorio; primo avvio reale continua ad aprirlo.

- [x] **S10 — Copy e percorsi setup per piattaforma** (`Subagente UI`)
  Eliminare `%LOCALAPPDATA%` dal testo macOS e derivare copy e destinazioni dallo stato restituito dal backend, senza stringhe di percorso duplicate nel frontend.
  **Accettazione:** ogni piattaforma mostra il percorso effettivo; nessun riferimento Windows compare su macOS.

- [x] **S11 — Installazione font nativa per piattaforma** (`Main`)
  Separare Windows e macOS: su macOS usare la directory font utente e il meccanismo di registrazione supportato dal sistema, senza `~/.local/share/fonts` o `fc-cache`.
  **Accettazione:** font disponibile in una nuova sessione dell'app senza logout; failure di registrazione e mostrata e non dichiarata come successo.

- [x] **S12 — PATH OMP sicuro nelle shell Unix** (`Main`)
  Rendere `~/.omp/bin` utilizzabile anche nei terminali esterni supportati, con modifica idempotente e delimitata dei profili shell oppure con un meccanismo nativo meno invasivo. Non alterare righe utente esistenti.
  **Accettazione:** nuova shell zsh trova `omp`; seconda esecuzione non duplica il blocco; rollback documentato e testato con HOME temporanea.

- [x] **S13 — Fallback editor basato sull'exit status** (`Subagente`)
  Considerare riuscito `open -a` solo dopo un exit code positivo; provare il fallback successivo su errore reale.
  **Accettazione:** app assente attiva il fallback; app presente apre la directory una sola volta.

**Gate C:** setup pulito e setup di ritorno provati su macOS; smoke equivalente Windows in CI; nessuna mutazione del profilo utente usato dai test.

### Fase D — interazioni Ask e protocollo RPC

- [x] **S14 — Vietare risposte Ask implicite** (`Subagente Agent UI`)
  Spostare formattazione e validazione in un modulo di dominio importabile; nessuna domanda senza scelta e nessun `Other` vuoto puo avanzare o essere inviato.
  **Accettazione:** Next/Confirm/Submit riflettono la validita; zero fallback alla prima opzione; multi-question e custom answer coperti.

- [x] **S15 — Queue delle risposte request-scoped** (`Main`)
  Associare ogni risposta accodata all'ID della richiesta e cambiare stato solo dopo conferma RPC. Su errore ripristinare richiesta, selezioni e focus; non riutilizzare mai la risposta con un evento successivo.
  **Accettazione:** failure sulla prima risposta non auto-risponde la seconda; retry esplicito invia gli stessi dati una sola volta.

**Gate D:** test end-to-end del wizard con domande parziali, `Other`, failure RPC, retry e nuova richiesta.

### Fase E — release engineering e trust degli installer

- [ ] **S16 — Firma e notarizzazione macOS** (`Main`, prerequisito esterno — workflow e verifiche configurati)
  Integrare Developer ID, hardened runtime, notarizzazione e stapling nel workflow. I secret devono essere solo GitHub Actions secrets e mai scritti nel repository.
  **Accettazione:** `codesign --verify --deep --strict`, `spctl --assess` e verifica notarizzazione passano sul DMG scaricato. Richiede certificato/account Apple disponibili.

- [ ] **S17 — Firma Authenticode Windows** (`Main`, prerequisito esterno — workflow e verifiche configurati)
  Integrare firma timestamped dell'installer NSIS e verifica post-upload.
  **Accettazione:** `Get-AuthenticodeSignature` restituisce `Valid` sull'asset pubblicato. Richiede certificato di code signing disponibile.

- [x] **S18 — Gate CI completi prima del packaging** (`Subagente workflow`, integrazione `Main`)
  Aggiungere al workflow typecheck, smoke TS, test Rust, Clippy, audit dipendenze, version check e diff hygiene prima dei job di build. Evitare duplicazioni tra Nightly, RC e stable tramite script condivisi gia presenti o un unico job riusabile.
  **Accettazione:** ogni gate viene fatto fallire intenzionalmente in una prova controllata e impedisce la pubblicazione.

- [x] **S19 — Pin delle GitHub Actions a SHA** (`Subagente workflow`)
  Sostituire tag mobili con commit SHA verificati, mantenendo il numero di versione in commento per leggibilita.
  **Accettazione:** nessun `uses:` di terze parti resta su tag o branch mobile.

- [x] **S20 — Ridurre CSP e capability Tauri** (`Main`, review sicurezza)
  Inventariare codice che richiede `unsafe-inline`, `unsafe-eval`, opener e core permissions; rimuovere cio che non e indispensabile e restringere scope/comandi. Mantenere il test di copertura ACL.
  **Accettazione:** app completa funzionante con policy minima documentata; test ACL verde; nessun allargamento wildcard.

**Gate E:** pipeline produce installer firmati verificabili e non pubblica se un gate precedente fallisce.

### Fase F — correttezza filesystem e durabilita

- [x] **S21 — Rinomina case-only su macOS** (`Subagente`)
  Gestire filesystem case-insensitive con rename in due passi tramite nome temporaneo collision-safe e rollback.
  **Accettazione:** `foo` → `Foo` funziona su APFS predefinito; collisioni reali falliscono; nessun file temporaneo resta dopo errore.

- [x] **S22 — Persistenza task crash-safe su Windows** (`Subagente Rust`)
  Sostituire il fallback remove-then-rename con una primitive di replace sicura o una strategia con backup e rollback nello stesso filesystem.
  **Accettazione:** failure in ogni punto conserva almeno una copia valida della coda; test fault-injection dove possibile.

- [x] **S23 — Errori resume tipizzati** (`Main`)
  Verificare il contratto OMP disponibile e centralizzare la classificazione degli errori. Preferire code/eventi strutturati; se OMP espone solo stderr, isolare un parser versionato e testato invece del confronto letterale nel componente.
  **Accettazione:** variazioni innocue di quoting, prefisso e whitespace non rompono il recupero; errori diversi non vengono confusi con sessione assente.

- [x] **S24 — Target `contenteditable` annidati** (`Subagente frontend`)
  Rilevare l'editing tramite `closest()` e percorso evento, mantenendo il menu nativo per qualsiasi discendente editabile.
  **Accettazione:** click destro su testo e child element annidato conserva cut/copy/paste nativi; aree non editabili usano il menu Studio.

**Gate F:** suite filesystem e menu contestuale verde su piattaforme supportate.

### Fase G — accessibilita e performance

- [x] **S25 — Semantica e tastiera Ask** (`Subagente accessibilita`)
  Implementare `listbox/option` coerenti, `aria-selected`, `aria-multiselectable` quando serve e roving tabindex; in alternativa usare controlli radio/checkbox nativi mantenendo il layout visuale.
  **Accettazione:** Arrow, Home, End, Space/Enter e annunci screen reader funzionano; una sola opzione e nel tab order.

- [x] **S26 — Tablist dei progetti** (`Subagente accessibilita`)
  Applicare `tablist/tab/tabpanel`, `aria-selected`, relazione al pannello e navigazione roving senza rompere drag, reorder e shortcut.
  **Accettazione:** switch completo solo tastiera, focus visibile e ordine coerente dopo riordino.

- [x] **S27 — File tree accessibile** (`Subagente accessibilita`)
  Implementare `tree/treeitem/group`, livelli, espansione, selezione, roving tabindex e tasti Arrow/Home/End/Enter. Preservare lazy loading e menu contestuale.
  **Accettazione:** navigazione completa senza mouse su albero profondo; focus stabile dopo rename, delete e refresh.

- [x] **S28 — Code splitting delle superfici pesanti** (`Subagente performance`)
  Misurare i chunk, caricare Monaco, Mermaid e worker solo all'apertura delle rispettive superfici e rimuovere preload involontari.
  **Accettazione:** Monaco/Mermaid assenti dal percorso iniziale; nessun chunk iniziale non-worker supera 1 MiB senza giustificazione; editor e diagrammi restano funzionali.

**Gate G:** audit tastiera/screen reader sui tre widget e confronto bundle prima/dopo allegato alla review.

### Fase H — test, lint e documentazione

- [x] **S29 — Test Ask contro codice di produzione** (`Subagente test`)
  Estrarre helper puri usati dal componente e importarli nei test; eliminare copie del comportamento dentro `test/ask-tool.test.ts`.
  **Accettazione:** la regressione della risposta implicita fa fallire il test; nessuna implementazione duplicata.

- [x] **S30 — Riallineare gate e architettura documentata** (`Subagente documentazione`)
  Correggere `PLAN.md` e `ARCHITECTURE.md` affinche decorazioni finestra, CSP, setup, accessibilita e gate riflettano il codice verificato, distinguendo storico e stato corrente.
  **Accettazione:** nessuna voce `SUPERATO` o `[x]` contraddice configurazione o test correnti.

- [x] **S31 — Clippy a zero warning** (`Subagente meccanico`, integrazione `Main`)
  Correggere i 16 finding senza `allow` generici e senza cambiare semantica o drop order non verificato.
  **Accettazione:** `cargo clippy --all-targets -- -D warnings` passa.

- [x] **S32 — Diff hygiene** (`Subagente meccanico`)
  Rimuovere il trailing whitespace rilevato e impedire recidive nel gate CI.
  **Accettazione:** `git diff --check v1.2.0..HEAD` e il diff della remediation passano.

- [x] **S33 — Compatibilita automatica del contratto setup** (`Main`)
  Versionare fixture/contratto OMP e aggiungere uno smoke che valida la minima e la corrente versione supportata, inclusi asset name, setup status e chiavi di configurazione.
  **Accettazione:** una variazione incompatibile dell'output o della config OMP fallisce prima del packaging con errore diagnostico.

**Gate H:** typecheck, lint, test e documentazione coerenti; zero warning ignorati.

### Fase I — verifica, candidate e stable

- [ ] **S34 — Matrice multipiattaforma completa** (`Main`)
  Eseguire su macOS arm64 locale e Windows x64 CI: setup pulito e di ritorno, topbar/windowing, Ask failure/retry, file operations, editor/terminal opener, updater, resume, firme e installazione reale.
  **Accettazione:** evidenza per ogni scenario; nessuno skip salvo test che mutano intenzionalmente un profilo temporaneo.

- [ ] **S35 — Secondo audit finding-per-finding** (`Main` + reviewer)
  Rieseguire sicurezza, accessibilita, performance, packaging e regressioni usando questa lista come matrice di tracciabilita.
  **Accettazione:** zero P0/P1, nessun finding chiuso solo per inferenza, ogni chiusura punta a test o smoke osservato.

- [ ] **S36 — Changelog utente finale** (`Main`)
  Aggiungere sotto `[Unreleased]` voci italiane concise per sicurezza del setup, affidabilita configurazione, integrazione macOS/Windows, Ask, accessibilita e performance.
  **Accettazione:** descrive cosa cambia per l'utente, non file o dettagli interni; nessuna voce duplicata.

- [ ] **S37 — Pubblicazione controllata 1.2.1** (`Main`, decisione utente obbligatoria)
  Chiedere tramite `ask` la strategia prevista dalle regole di progetto. Prima validare una Nightly/RC multipiattaforma dello stesso commit; poi eseguire bump con `npm run release -- 1.2.1`, commit, tag, push e promozione/verifica degli asset firmati.
  **Accettazione:** tag stable e candidate puntano allo stesso commit; release contiene DMG universale notarizzato, EXE x64 firmato, checksum e note corrette.

### Matrice finale obbligatoria

```text
npx svelte-check --tsconfig ./tsconfig.json
bun run build
npm run test:smoke
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
bun audit
npm run release -- --check
git diff --check
```

Oltre ai comandi, la verifica richiede l'avvio dell'app reale e l'esercizio delle superfici modificate. Un rendering browser senza IPC Tauri non vale come smoke desktop.

---

## 0. Stato di avanzamento e prerequisiti verificati

| Elemento | Stato | Dettagli |
|---|---|---|
| `omp` | **18.x / 17.x** | Eseguibile nativo in `%LOCALAPPDATA%\omp\omp.exe` o PATH di sistema |
| WebView2 Runtime / WebKit | Presente | Windows 11 x64 (WebView2 148+) e macOS (WebKit WKWebView) |
| Toolchain Rust | Installata | `stable-x86_64-pc-windows-msvc` / `stable-aarch64-apple-darwin` (Tauri 2.11.5) |
| Runtime JS & Build | Installati | Node v22.x, Bun 1.3.14, npm 11.x |
| Dati `omp` disponibili | Verificati | `stats.db`, `history.db` (FTS5), `agent.db` (quote snapshot) |
| Protocollo RPC OMP | Verificato | `omp --mode rpc-ui` (NDJSON Protocol v2, chunking, streaming) |
| Piattaforme supportate | Verificate | Windows 11 x64 (NSIS `.exe`) e macOS universale (`.dmg`) |

---

## Fase 0 — Toolchain e scheletro

**Obiettivo:** finestra Tauri funzionante con token di design, font locali e configurazione CSP ermetica.

- [x] Configurazione toolchain Rust e Tauri 2 con template Svelte 5 (`svelte-ts`).
- [x] Registrazione plugin nell'ordine corretto (`single-instance` per primo, poi `store`, `dialog`, `window-state`, `opener`, `notification`).
- [x] Implementazione `src/app.css` con token cromatici a contrasto WCAG AA, font monospazio `StudioMonoNF-Regular.woff2` e Inter incorporati.
- [x] CSP restrittiva in `tauri.conf.json`.

---

## Fase 1 — Finestra e windowing nativo (Gate R1)

**Obiettivo:** garantire affidabilità assoluta del windowing, ridimensionamento e snap layout.

- [x] **Gate R1 eseguito:** la configurazione senza decorazioni (`decorations: false`) presentava difetti di snap layout e resize diagonale (`tauri #8519`).
- [x] **Decisione applicata:** mantenuta la finestra con decorazioni native di sistema (`"decorations": true`), spostando la topbar progetti appena sotto la barra di sistema.
- [x] Attivato `tauri-plugin-window-state` per la persistenza di coordinate e massimizzazione.

---

## Fase 2 — Terminale PTY e trasporto ad alte prestazioni (Gate R6, R8)

**Obiettivo:** la TUI di `omp` gira dentro l'app indistinguibile dal terminale nativo, senza ritardi né perdite di frame.

- [x] Backend PTY in Rust con `portable-pty` 0.9.0 (ConPTY su Windows, POSIX su macOS).
- [x] Thread di lettura dedicato da 64 KiB con coalescenza a **8 ms** (~120 fps) e trasporto su `tauri::ipc::Channel` con byte grezzi (`Vec<u8>`).
- [x] Frontend con `@xterm/xterm` 6.0.0 e `@xterm/addon-canvas` 0.7.0 (renderer Canvas stabile con pieno supporto legature tipografiche e glifi Nerd Font).
- [x] **Gate R8 superato:** rilevamento dello stato dell'agente tramite OSC 0 (`/^\u03c0 ([>:!])/`) con overlay generato `tui.titleState: true`.
- [x] **Gate R6 superato:** throughput misurato a oltre **26 MB/s** senza perdita di frame o byte.

---

## Fase 3 — Multi-progetto e TopBar reattiva

**Obiettivo:** gestione di workspace multi-progetto, switch istantaneo non animato e persistenza di processo.

- [x] Registry progetti in Rust con calcolo colore identità dall'hash del percorso.
- [x] `PtyManager` multi-sessione: le sessioni PTY dei progetti non attivi restano montate e nascoste (`visibility: hidden`), prevenendo perdite di stato o de-sincronizzazioni di `FitAddon`.
- [x] Barra dei progetti con ordine manuale stabile (`fixed`), supporto MRU, priorità task e alfabetico.
- [x] Indicatore attivo non invasivo in `--brand`, badge contatore dei task in coda con quattro stili configurabili.
- [x] Persistenza layout e dimensioni colonne per-progetto in `settings.json`.

---

## Fase 4 — Albero file, Git panel ed Editor Monaco

**Obiettivo:** ispezione, diff e modifica del codice sul posto senza uscire dall'applicazione.

- [x] `tree_read` pigro con `resolve_path` in Rust (validazione `canonicalize` per bloccare directory traversal fuori radice).
- [x] Pannello Git: visualizzazione branch, file modificati con conteggio righe, commit recenti e visualizzazione diff affiancato nell'editor.
- [x] Monaco Editor 0.56.0: istanza singola multi-modello con diff editor, syntax highlighting esteso (.sql, .yaml, .toml, .py, .csproj, script di shell) e persistenza della posizione cursore/scroll per file.

---

## Fase 5 — Quote AI, usage e storico sessioni

**Obiettivo:** monitoraggio in tempo reale dei consumi e ripresa rapida delle sessioni.

- [x] Query protette SQLite su `stats.db`, `history.db` e `agent.db` aperte in sola lettura effettiva (`PRAGMA query_only = ON`, `OpenFlags::SQLITE_OPEN_READONLY`) su `tokio::task::spawn_blocking`.
- [x] Chip topbar e popover consumi: visualizzazione quote peggiori, countdown al reset, trend 24h, stima velocità (tok/s) e gestione resiliente degli stati offline.
- [x] Storico sessioni unificato con ricerca full-text FTS5 e ripresa in-place nello stesso PTY tramite `/resume <sessionId>`.
- [x] Gestione avanzata dei modelli e ruoli (`Ctrl+Alt+M`): catalogo modelli, slider reasoning a gradini, raccomandazione intelligente Tier 1/Zero-Cost e catene di fallback.

---

## Fase 6 — Whiteboard diagrammi, sandbox prototipi e rifinitura

**Obiettivo:** strumenti visuali contestuali per l'agente e chat temporanea.

- [x] Chat temporanea scratchpad con `omp --no-session` (`Ctrl+Alt+S`).
- [x] Tool `studio_diagram`: rendering automatico e interattivo di diagrammi Mermaid nella colonna centrale.
- [x] Tool `studio_preview`: anteprima live di componenti e prototipi UI HTML/SVG con switch responsivo del viewport (Desktop, Tablet, Mobile).
- [x] Set di scorciatoie globali su modificatore sicuro `Ctrl+Alt`.

---

## Fase 7 — Coda task persistente, TaskEditor avanzato e Auto-Dispatch (Gate R12, R14)

**Obiettivo:** pianificazione e accodamento dei prompt per progetto con opzioni avanzate ed esecuzione coordinata.

- [x] Disaccoppiamento dello stato dei task su `tasks.json` dedicato via Tauri store (`Gate R14`).
- [x] `TaskEditor.svelte`: composer a sezioni con textarea ad auto-dimensionamento, selezione del profilo di ruolo (`smol`, `default`, `slow`, `plan`), slider del thinking effort, toggle per direttive speciali (Piano, Discussione `/grill-me`, Minimale `/ponytail`, Ricerca Online) e supporto allegati visivi (screenshot da clipboard o drag & drop).
- [x] Autocompletamento contestuale dei comandi slash (`/`) e censimento automatico delle skill dell'agente.
- [x] Vista aggregata delle code di tutti i progetti (`QueueDrawer.svelte`, `Ctrl+Alt+T`) con avvio diretto.
- [x] Meccanismo di auto-dispatch per singolo progetto con lock anti-race e convalida delle condizioni di prontezza dell'agente (`Gate R12`).

---

## Fase 8 — Primo avvio guidato (Gate R11)

**Obiettivo:** onboarding completo a zero attrito senza uscire dall'applicazione.

- [x] Rilevamento semantico dello stato (`setup_status`): verifica binario, credenziali provider attive, modello predefinito e cartella progetti.
- [x] Download e installazione automatica di `omp` con calcolo e verifica nativa dell'impronta crittografica SHA-256 da GitHub Releases.
- [x] Configurazione automatica di Git Bash come shell predefinita (`shellPath`).
- [x] Installazione del font monospazio Nerd nel profilo utente Windows/macOS.
- [x] Wizard nativo di configurazione `omp setup` ospitato all'interno di una scheda terminale PTY dedicata nel modal, sincronizzando automaticamente il tema scelto con il guscio di Studio.
- [x] Rilevamento automatico della cartella radice con maggior numero di repository Git.

---

## Fase 9 — Seconda superficie nativa GUI via RPC, accessibilità e sicurezza (Gate R10, R15, R16, R17)

**Obiettivo:** chat nativa Svelte 5 con streaming fluido, accessibilità WCAG AA, isolamento sandbox e notifiche OS.

- [x] **Seconda superficie GUI (`Gate R10`):** integrazione di `omp --mode rpc-ui` su stdio NDJSON Protocol v2; riassemblaggio frame fino a 64 MiB; coalescenza delta di streaming a 8 ms; handoff di sessione trasparente via `--resume`.
- [x] **Raggruppamento semantico e transcript (`Gate R16`):** componente `ToolGroup` che unifica sequenze di tool e blocchi di ragionamento (`thinking`); 30+ card renderer specializzate; cronometro live tabulare; autoscroll fluido ancorato in fondo.
- [x] **Accessibilità completa:** chiusura criticità audit Impeccable, conformità WCAG AA per contrasti (>= 4.5:1), etichette `aria-label`, gestione focus trap con `roving tabindex` su `AskCard` e annunci `aria-live`.
- [x] **Difesa in profondità sandbox SVG/HTML (`Gate R15`):** rendering in `<iframe>` con `sandbox=""` privo di script, origine `null`, CSP `default-src 'none'` e sanitizzazione DOMPurify.
- [x] **Notifiche OS e avvisi di stato (`Gate R17`):** registrazione AUMID Windows `sh.omp.studio`, toast nativi OS, pallino rosso/flash su taskbar Windows e badge numerico/bounce su Dock macOS.
- [x] **Contenimento processi:** Windows Job Objects (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) per terminazione ad albero deterministica all'uscita.

---

## Ordine dei lavori e dipendenze

```mermaid
graph LR
  F0["Fase 0<br/>Toolchain"] --> F1["Fase 1<br/>Finestra (R1)"]
  F1 --> F2["Fase 2<br/>Terminale PTY (R6, R8)"]
  F2 --> F3["Fase 3<br/>Multi-progetto"]
  F3 --> F4["Fase 4<br/>Albero + Editor + Git"]
  F3 --> F5["Fase 5<br/>Usage + Storico"]
  F4 --> F6["Fase 6<br/>Whiteboard + Sandbox"]
  F5 --> F6
  F5 --> F7["Fase 7<br/>Coda Task (R12, R14)"]
  F6 --> F7
  F7 --> F8["Fase 8<br/>Primo Avvio (R11)"]
  F8 --> F9["Fase 9<br/>GUI RPC + Sicurezza<br/>+ Accessibilità (R10, R15, R16, R17)"]
  F9 --> REL["Pipeline di Rilascio<br/>Promozione RC -> Stabile (R13)"]
```

---

## Pipeline di Rilascio — Promozione da Release Candidate (RC) a Stabile (Gate R13)

Per azzerare il rischio di discrepanze tra il codice testato e quello distribuito agli utenti finali, il processo di rilascio adotta la promozione diretta degli stessi artefatti binari già validati in pre-release, invece di ricompilare da zero al momento del rilascio stabile.

### Principi operativi

1. **Allineamento rigido dei 4 file di versione.** Prima di qualunque operazione di bump o pubblicazione, `npm run release -- --check` valida che `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` e `src-tauri/Cargo.lock` dichiarino esattamente la stessa versione. Qualsiasi disallineamento blocca la pipeline.
2. **Verifica crittografica di consistenza del commit.** Quando viene creato un tag stabile (`vX.Y.Z`) o avviato il workflow di release indicando una Release Candidate sorgente (`vX.Y.Z-rc.N`), il workflow `.github/workflows/release.yml` confronta i commit SHA dei due tag:
   - Se i commit coincidono, gli artefatti testati della RC (NSIS `.exe` per Windows e DMG universale per macOS) vengono riutilizzati direttamente nella release stabile, calcolando i checksum `SHA256SUMS.txt`.
   - Se i commit divergono, il workflow fallisce bloccando il rilascio con errore esplicito, impedendo che modifiche non testate vengano spacciate per la RC validata.
3. **Workflow Nightly locale e rapido.** Il comando `npm run nightly` (`scripts/publish-nightly.mjs`) compila in locale per il sistema operativo in uso, aggiorna `nightly.json` e la prerelease GitHub associata al tag mobile `nightly`, senza chiudere la sezione `[Unreleased]` del changelog.
4. **Fallback controllato.** In assenza di RC o impostando `force_rebuild: true`, il workflow esegue la compilazione multipiattaforma completa e pubblica con le note estratte dall'annotazione del tag o da `CHANGELOG.md`.

---

## Piano Browser Studio — Gate R23

**Chiuso il 2026-12-23:** pannello rimosso dall'app. Gli step restano come storia; requisiti e cutover in
[`requisiti/browser-studio.md`](requisiti/browser-studio.md).

**Stato:** pianificato. Gli step sono strettamente sequenziali e fanno riferimento
alla specifica canonica [`BROWSER-STUDIO.md`](BROWSER-STUDIO.md). Il sorgente
upstream `can1357/oh-my-pi` non e presente in questo workspace: gli step runtime
richiedono un checkout separato e un commit/PR identificabile; il runtime non va
vendorizzato in `omp-studio-app`.

**Regola documentale per ogni step:** prima di lavorare leggere
`BROWSER-STUDIO.md`; al termine aggiornare le sezioni interessate, aggiungere una
riga al registro implementativo, registrare eventuali scostamenti in
`DECISIONS.md` e aggiornare questo piano. La documentazione deve descrivere il
comportamento osservato, non quello ancora aspirazionale.

- [x] **S38 — Contratto versionato `browser-live-v1`** (`Main`, runtime OMP + Studio)
  Definire capability negotiation, identita progetto/chat/sessione/tab, messaggi
  di stato, errori, token monouso e fixture di compatibilita. Il contratto deve
  preservare `tool_execution_start/update/end` e il renderer screenshot quando
  una parte non supporta il live.
  **Accettazione:** schema e fixture sono consumati da entrambi i repository;
  combinazioni runtime/Studio vecchie e nuove falliscono chiuse o degradano al
  comportamento attuale senza tentare endpoint non negoziati.
  **Fatto:** `src/lib/agent/browser-live.ts` (Studio) e
  `packages/coding-agent/src/modes/rpc/browser-live.ts` (runtime, checkout
  separato `../oh-my-pi-upstream`, branch `feat/s38-browser-live-v1-contract`)
  implementano lo stesso algoritmo di intersezione; il frame `ready` porta le
  capability solo con un provider registrato, `negotiate_capabilities` e
  `browser_live_ticket` falliscono chiusi senza negoziazione e la fixture
  `test/fixtures/browser-live-v1.json` e byte a byte identica nei due
  repository, con confronto verificato dai test di Studio. Scostamenti in
  `DECISIONS.md`, dettaglio tecnico nelle sezioni 5, 7, 8 e 18 di
  `BROWSER-STUDIO.md`.

- [x] **S39 — BrowserSessionBroker e Chromium gestito** (`Main`, runtime OMP)
  Implementare lifecycle lazy, profilo persistente per progetto, tab indirizzate
  da chat e nome, CDP posseduto dal broker e terminazione senza processi orfani.
  Managed mode non deve creare finestre desktop ne esporre il CDP al client.
  **Accettazione:** due progetti non condividono storage, due chat con tab `main`
  non collidono, close/crash revocano sessioni e il browser puo essere riaperto
  conservando i dati del solo progetto.
  **Fatto:** `packages/coding-agent/src/tools/browser/session-broker.ts`
  (checkout separato `../oh-my-pi-upstream`, branch
  `feat/s39-browser-session-broker`, commit `73c8181` su base `e0e1a9d`)
  implementa `BrowserSessionBroker` con profili isolati sotto
  `~/.omp/browser-profiles/<projectId>` (`projectId = hashPath(cwd)`),
  daemon `omp.browser.managed` windowless avviato lazy, tab indirizzate da
  chiave opaca `chatSessionId::tabName` con nome ergonomico separato,
  cancellazione esplicita via `/browser clear-data` e provider `browser-live`
  registrato in `runRpcMode`. I sei scenari di accettazione sono osservati
  verdi sullo smoke reale `scripts/s39-managed-browser-smoke.ts` su Windows 11;
  19 nuovi test in `test/tools/browser-session-broker.test.ts`. Scostamenti e
  decisioni registrati in `DECISIONS.md` e nelle sezioni 5, 6, 8, 9, 10, 17 e
  18 di `BROWSER-STUDIO.md`.
- [x] **S40 — Stream live binario e backpressure** (`Main`, runtime OMP + Studio backend)
  Esporre un canale loopback autenticato con frame CDP, metadati viewport/DPI,
  ack e politica `newest frame wins`; separare lo stream dal transcript RPC.
  **Accettazione:** una tab dinamica resta fluida senza crescita non limitata di
  memoria, un client lento non accumula frame obsoleti e gli screenshot tool
  mantengono le dimensioni reali del viewport.
  **Implementato:** canale loopback WebSocket autenticato con riscatto ticket a
  presentazione singola; wire format binario `BLF1` con lunghezza prefissata e zero
  overhead base64; buffering limitato a un singolo frame per client con scarto
  deterministico dei frame obsoleti; backpressure hardware via `Page.screencastFrameAck`
  e backpressure client via ack di sequenza; modulo backend Studio `src-tauri/src/browser_live.rs`
  con isolamento dei segreti e inoltro via IPC Channel; 5/5 scenari verificati sullo smoke
  reale `scripts/s40-live-stream-smoke.ts` su Windows 11; 10 nuovi test di streaming in upstream
  (67 test browser totali) e 272 test smoke/contratto verdi in Studio.

- [x] **S41 — BrowserViewer nella colonna centrale** (`Subagente UI`, integrazione `Main`)
  Aggiungere la superficie Browser distinta da Preview/File, apertura automatica
  su `browser open`, toolbar, tab, URL, viewport e rendering live con mapping
  input in pixel CSS. Non implementare ancora takeover o inspector avanzato.
  **Accettazione:** la stessa tab guidata dall'agente e visibile in Studio; resize,
  scroll e DPI scaling non disallineano coordinate e screenshot; PreviewViewer
  conserva sandbox e comportamento precedenti.
  **Implementato:** superficie centrale dedicata `src/lib/components/BrowserViewer.svelte`
  con toolbar completa (URL, back, forward, reload, selettore tab, modalità, viewport desktop/tablet/mobile,
  badge controller agente/utente/privato, cattura screenshot); apertura automatica reattiva
  alla creazione di tab live con preservazione dello stato Monaco e delle anteprime;
  mapping geometrico delle coordinate `mapClientToViewportCoords` e normalizzazione rotellina
  `mapWheelToViewportScroll` in pixel CSS del viewport Chromium invariante rispetto a resize,
  scroll e DPI zoom; 284 test unitari e di contratto verdi in Studio (`npm test`) e 0 errori/warning `svelte-check`.
- [x] **S42 — Control epochs e takeover privato** (`Main`, review concorrenza e sicurezza)
  Rendere esclusivi i controller agente/utente, bufferizzare il primo input umano,
  invalidare atomicamente l'epoch agente, restituire `CONTROL_INTERRUPTED` e
  richiedere rilascio esplicito. In modalita privata solo il BrowserViewer locale
  continua a ricevere frame.
  **Implementato:** implementato arbitraggio esclusivo dei controller (`agent`, `user`, `private-user`) regolato da `controlEpoch` incrementale su `BrowserSessionBroker`; acquisizione e verifica dell'epoch prima e dopo ogni comando broker/CDP con abort fail-closed delle azioni in corso (`CONTROL_INTERRUPTED`); takeover atomico al primo input umano (`click`, `down`, `key`, `wheel`) con bufferizzazione e dispatch singolo verso CDP; rilascio esplicito del controllo all'agente con nuovo snapshot semantico; takeover privato manuale o automatico con streaming video locale preservato su WebSocket loopback (`privacy: "private"`), blocco totale e bonifica di screenshot, DOM, console, rete e transcript per l'agente (`PRIVATE_TAKEOVER_ACTIVE`); handle bidirezionale `BrowserLiveStreamHandle` in TypeScript, backend Rust con `browser_live_send_message` e comandi dedicati in `BrowserViewer.svelte`. 309 test di fumo Studio e 141 test Cargo superati con successo.
- [x] **S43 — Origini, capability e redazione dati** (`Main`, security review)
  Applicare policy top-level loopback/remoto, consenso persistente per progetto,
  sospensione sui redirect non autorizzati, ticket fail-closed e redazione di
  cookie, authorization header, token, titoli e contenuti non attendibili.
  **Accettazione:** locale funziona senza prompt, ogni nuova origine remota
  richiede consenso, la revoca e immediata e nessun segreto compare in eventi,
  log, errori o artifact.
  **Implementato:** implementata policy top-level con autorizzazione automatica per loopback (`localhost`, `127.0.0.1`, `[::1]`, `about:blank`, `data:`, `blob:`); consenso preventivo esplicito per nuove origini remote con stato `pending` e blocco fail-closed `ORIGIN_NOT_ALLOWED`; persistenza per progetto tramite `Project.browserAllowedOrigins` e broker; monitoraggio redirect main frame su `Page.frameNavigated` con sospensione automatica dell'agente; revoca immediata di origini concesse con transizione a `denied` e abort fail-closed; netta separazione delle navigazioni top-level dalle subresource (immagini, stili, script, font, fetch e CDN esterni continuano a funzionare liberamente); redazione automatica di credenziali URL (`user:pass@`), header `Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, token Bearer e password in eventi, log, errori e artifact; completo isolamento del frontend Svelte da endpoint CDP grezzi e segreti interni; 317 smoke test Studio, 143 test Cargo e 80 test upstream passati.
- [x] **S44 — Inspector mirato** (`Subagente UI + runtime`, integrazione `Main`)
  Implementare element picker con contesto strutturato, Console e Network a ring
  buffer, timeline Actions, invio selettivo al prompt, screenshot e diagnostica
  derivati dalla stessa tab/viewport.
  **Accettazione:** un elemento selezionato produce ruolo, nome accessibile,
  selector, bounding box e ritaglio coerenti; console/rete sono filtrabili,
  limitate e redatte; nessun Chrome DevTools completo viene incorporato.
  **Implementato:** implementato Element Picker su coordinate viewport CSS con highlight overlay non invasivo e tooltip semantico (`tag`, `role`, `accessibleName`, `text`, `selector`, `boundingBox`, `computedStyles`, `component`, `crop` PNG); `ConsoleRingBuffer` bounded a 500 item con deduplicazione messaggi consecutivi (`count`), stack trace e redazione credenziali/token Bearer; `NetworkRingBuffer` bounded a 200 item con correlazione in-place per `requestId`, filtri per errori/lente/XHR, redazione header sensibili e fetch body on-demand; `ActionRingBuffer` timeline bounded a 100 item; dock retrattile inferiore con 4 tab (Elementi, Console, Rete, Actions), filtri e ricerca testuale istantanea, gestione tastiera protetta da intercettazione indebita dello stream e invio selettivo del contesto strutturato e screenshot ritagliato direttamente al `Composer` via evento `composer-insert-context`. 335 smoke test e 146 test Cargo passati.
- [x] **S45 — Dialoghi, popup, file e registrazione** (`Main`)
  Gestire `alert`, `confirm`, `prompt`, `beforeunload`, nuove tab della chat,
  download come artifact, upload autorizzati, clipboard/permessi e recording
  locale con stati espliciti.
  **Accettazione:** nessun dialogo blocca il supervisor senza stato visibile,
  popup e file rispettano ownership e origini, upload non concede accesso libero
  al filesystem e ogni registrazione ha lifecycle e percorso verificabili.
  **Implementato:** implementati stati espliciti `BrowserDialogState` per `alert`, `confirm`, `prompt`, `beforeunload` senza bloccare il supervisor (`BROWSER_DIALOG_OPEN` fail-closed immediato per run agente senza policy); adozione automatica popup `ownsPage: true` come tab possedute dalla stessa chat con `openerTabId`; download isolati in quarantena di progetto e promossi ad artifact di chat solo su consenso per origini remote (`BrowserDownloadState`, `DOWNLOAD_NOT_ALLOWED`); upload blindato da dialogo OS nativo con comando Tauri `browser_live_pick_upload_files` e gating fail-closed `UPLOAD_NOT_AUTHORIZED` per l'agente; 4 capability distinte W3C (`clipboard-read`, `clipboard-write`, `geolocation`, `notifications`) con default deny, persistenza per origine e riaffermazione atomica; registrazione video locale deterministica con `MjpegAviWriter` puro (RIFF/AVI, chunk `00dc`, index `idx1`) a 15 fps senza `ffmpeg`; UI completa in `BrowserViewer.svelte` con modale dialoghi, pila consensi e strip artifact; 10 nuovi codici di errore nel contratto condiviso; 361 test Studio (`npm test`), 146 unit test Rust (`cargo test`), 104 test browser nel runtime upstream e tutti i 16/16 scenari di smoke reale passati (`s45-dialogs-files-smoke.ts`).
- [x] **S46 — Chrome Relay su tab autorizzata** (`Main`, runtime OMP + Studio)
  Collegare una tab scelta del Chrome personale tramite ticket monouso, mostrarla
  nella stessa UI live e riusare control epochs, privacy e inspector senza
  copiare il profilo o enumerare implicitamente altre tab.
  **Accettazione:** soltanto il target autorizzato e controllabile, disconnect
  revoca subito stream e input, login/SSO restano disponibili e Studio non apre
  una nuova finestra Chrome.
  **Implementato:** picker esplicito con metadati minimi e temporanei; grant Relay
  a 256 bit monouso con TTL 30 s; connessione CDP `/studio/cdp` filtrata nel
  bridge su un solo target; probe scoped di screencast/input/DOM con diagnostica
  fail-closed; rendering nella stessa `BrowserViewer`; riuso di control epochs,
  takeover privato e picker elementi; revoca immediata che disconnette CDP e
  chiude frame/input senza chiudere la tab o il profilo Chrome personale.

- [x] **S47 — Hardening e matrice end-to-end multipiattaforma** (`Main` + reviewer)
  Coprire recovery, concorrenza multi-chat/progetto, performance, compatibilita,
  ContrattiImmobili su IIS/Windows Authentication e smoke sulle piattaforme
  supportate; eliminare scaffold e aggiornare definitivamente architettura,
  decisioni, prodotto e changelog.
  **Accettazione:** tutti i 14 scenari di `BROWSER-STUDIO.md` sono osservati o
  coperti da test comportamentali, il Gate R23 passa a SUPERATO e i documenti non
  descrivono moduli o garanzie non presenti nel codice.
  **Implementato:** completato l'hardening end-to-end con chiusura deterministica degli stream live alla terminazione o errore di sessione (`resetBrowserLive`), riconnessione automatica con ticket fresco e backoff limitato (max 5 tentativi), focus trap accessibile (`trapFocus`) su selettore Relay e dialoghi JS, abilitazione dei controlli di navigazione toolbar (`Indietro`, `Avanti`, `Ricarica` con scorciatoie standard), limiti ferrei di memoria e CPU (code messaggi a 128 elementi, max 32 sessioni live, ring buffer inspector e streaming $O(1)$ con backpressure CDP); eliminato lo scaffold; verificati tutti i 14 scenari §17 della specifica, probe locale IIS/ContrattiImmobili conforme alle regole del progetto e suite completa verde (374 test Studio, 146 unit test Rust, typecheck 916 file, build produzione Vite); Gate R23 marcato SUPERATO.
**Gate Browser Studio:** S38-S47 completati in ordine, compatibilita verificata con
runtime precedente, nessuna finestra esterna in managed mode e nessuna perdita di
isolamento o dati durante takeover.

### S48 — Remediation della review pre-1.5.0 (`Main` + reviewer)

La review di valutazione per la 1.5.0 stabile ha rilevato difetti che le spunte
S38-S47 non coprivano, perche' erano coperti da test che chiamavano API senza
chiamanti nel prodotto. Corretti, con test mirati:

- **P0 — consenso origini scollegato dal runtime.** `grantOrigin`/`revokeOrigin`
  del broker non avevano alcun chiamante fuori dai test: i pulsanti di Studio
  scrivevano solo nello store locale, quindi nessuna origine remota era
  navigabile e la revoca non fermava nulla. Aggiunto il comando RPC
  `browser_origin_decision` (runtime: `rpc-types.ts`, `rpc-mode.ts`; Studio:
  `wire.ts`, `session.svelte.ts`, `BrowserViewer.svelte`).
- **P0 — panic da pagina remota.** `redact_sensitive_string` calcolava l'indice
  su `to_lowercase()` e affettava la stringa originale: `alert("\u0130 Bearer ")`
  usciva dai limiti e, con `panic = "abort"`, terminava Studio. Riscritta con
  ricerca ASCII case-insensitive sugli stessi byte affettati.
- **P0 — tastiera muta dopo il rimontaggio.** Lo stato dello stream sostituiva il
  frame, smontando il nodo con il focus. Ora e' un overlay sopra l'ultimo frame,
  il focus viene restituito e i `key_up` partono sempre.
- **P1** — effetto di connessione ancorato all'oggetto tab (riconnessione e
  ticket bruciato a ogni `tab_state`) e scrittura di `currentTabId` dentro
  l'effetto che lo rilegge (due sessioni live per montaggio); errori per-azione
  trattati come fatali dal trasporto Tauri; parser severi mai applicati sul
  trasporto di produzione; redazione Bearer limitata al primo token; ritaglio del
  takeover privato allegabile al prompt; `authorize_upload` falsificabile dal
  webview; dialogo fantasma dopo la morte della tab; comandi silenziosamente
  persi a canale giu'.

**Residuo dichiarato (P2, non bloccante):** `isLocalOrigin` classifica come
locale qualunque host con prefisso `127.` e gli schemi `data:`/`blob:`/`about:`;
`browser_live_pick_upload_files` non verifica che esista un chooser pendente; i
frame non vengono confrontati con l'identita' del ticket riscattato; `checkTicket`
non impone un tetto alla TTL.

**Prerequisito del Gate R23:** lo smoke reale richiede un `omp` che espone
`browser_origin_decision`; con un runtime precedente Studio segnala che la
decisione non e' stata applicata invece di darla per fatta.

**Gate R23 sospeso (2026-11-12):** il runtime con `browser_origin_decision` non è
mai stato pubblicato ed è andato perso con il clone `../oh-my-pi-upstream`. Prossimo
passo: prova Tauri 3 + CEF in una corsia (`DECISIONS.md`, «Gate R23 sospeso»).

---

## Piano Laboratorio Prototipi Frontend — Gate R24 / Gate R30

Rifondato con il **Gate R30** (2026-09-24) come **corsia specializzata di progetto** (`kind: 'lab'`)
con anteprima via server loopback isolato (`127.0.0.1:0`), Git interno per le revisioni, indice locale
non versionato (`.omp/lab/prototypes.json`), supporto per bozze libere (scratchpad) e confinamento
rigido dell'agente tramite hook `tool_call`. Sostituisce l'architettura a vista separata del Gate R24.

**Nota storica (2026-10-28):** l'elenco seguente descrive il Gate R24, non la disponibilità attuale delle sue funzioni. Il Gate R30 ha eliminato anche i moduli di contesto e orchestrazione: le spunte degli Step 11 e 12 non attestano il funzionamento attuale. Il recupero dei requisiti è pianificato nel Gate R47, con fonte canonica in [requisiti/laboratorio.md](requisiti/laboratorio.md). La consegna oggi disponibile segue il Gate R43, non il vecchio modulo dello Step 14.

- [x] **Step 1 — Contratti tipizzati** (`src/lib/lab/contracts.ts`)
  Identità dei prototipi, collocazione progetto vs bozza, manifest, contratti delle revisioni
  con stati tipizzati (`rendering-ready`, `verified`, `interrupted`), eventi del renderer,
  comandi tipizzati e involucri per contesto e annotazioni visuali.
- [x] **Step 2 — Persistenza prototipi** (`src/lib/lab/storage.ts`)
  Struttura `proto/<id>/` nel progetto e `lab/drafts/<id>/` nell'archivio locale di Studio;
  scritture atomiche con file temporanei e rename crash-safe; validazione rigorosa dei percorsi.
- [x] **Step 3 — Revisioni locali** (`src/lib/lab/revisions.ts`)
  Apertura per richiesta, chiusura con esito esplicito, scatto di snapshot atomici dei soli file di
  testo del prototipo; ripristino senza cancellazione della storia; duplicazione con tracciamento
  della provenienza fuori da Git.
- [x] **Step 4 — Broker di scrittura confinata e allowlist tool** (`extensions/studio-lab.ts`)
  Estensione autonoma per OMP con hook `tool_call` fail-closed; allowlist di 8 soli tool
  (`lab_write_file`, `lab_read_file`, `lab_list_files`, `lab_delete_file`, `task`, `hub`, `todo`, `ask`);
  blocco di shell, interpreti, scritture arbitrarie, browser host, debugger e MCP; validazione su
  percorsi reali (`realpathSync`) contro traversal `..`, percorsi assoluti, root e symlink esterni.
- [x] **Step 5 — Prova adversariale permessi (GATE BLOCCANTE)**
  Verifica della tenuta dei confini: orchestratore, subagenti autori e discendenza rimangono confinati
  nel solo prototipo assegnato; tentativi di directory traversal, scritture fuori perimetro ed
  escalation dei permessi vengono categoricamente bloccati.
- [x] **Step 6 — Sessione Lab dedicata** (`src-tauri/src/rpc/mod.rs`, `client.ts`, `session.svelte.ts`)
  Canale RPC dedicato per il Laboratorio (`rpc_open_lab`) con sessione isolata e configurazione
  per-sessione; iniezione sicura dell'estensione `-e extensions/studio-lab.ts`.
- [x] **Step 7 — Concorrenza principale e Laboratorio (GATE BLOCCANTE)**
  Esecuzione simultanea nello stesso progetto; separazione ermetica di chiavi sessione, stream
  dei token, richieste interattive (`ask`), code comandi e segnali di abort (interrompere il Lab
  non tocca il principale e viceversa).
- [x] **Step 8 — Catalogo dipendenze e compiler locale** (`src/lib/lab/catalog.ts`, `compiler.ts`)
  Catalogo a versioni fissate (React 19.2.8, Tailwind v4.3.3, Lucide, Radix, Recharts, Motion);
  compilatore `esbuild-wasm` con resolver a VFS chiuso; bundle fidati precompilati in `static/lab/`
  per garantire riapertura ed esecuzione al 100% offline senza CDN esterna; compilazione in worker thread.
- [x] **Step 9 — Renderer Chromium gestito e policy di rete** (`src/lib/lab/renderer.ts`)
  Processo Chrome for Testing dedicato con profilo temporaneo isolato; origine virtuale `http://lab.virtual`;
  assenza di bridge `window.__TAURI__`; policy di rete CDP nel controller che intercetta e blocca
  `location.href` e richieste esterne con `BlockedByClient`; watchdog cicli infiniti con terminazione
  in meno di 2 ms (`Runtime.terminateExecution`) e riciclo del target.
- [x] **Step 10 — Selezione elementi e annotazioni legate alla revisione** (`src/lib/lab/visual-tools.ts`)
  Alternanza interazione/selezione; ispezione coordinate e bounding box con redazione automatica di
  password e token; annotazioni testuali vincolate all'ID revisione osservata; blocco categorico di
  riferimenti su revisioni obsolete.
- [x] **Step 11 — Contesto stabile dal progetto** (`src/lib/lab/context.ts`)
  Snapshot congelato del working tree (comprese modifiche non committate dell'utente); esclusione
  rigorosa di file segreti (`.env`, chiavi private, `.git`); verifica di coerenza su scritture concorrenti;
  rilevamento deriva (drift) e aggiornamento solo su richiesta esplicita senza rigenerazione automatica.
- [x] **Step 12 — Orchestrazione del prototipo** (`src/lib/lab/orchestration.ts`)
  Template tecnico di sistema istantaneo senza chiamate a modello; generazione 3-5 varianti o flussi
  multipagina; isolamento CSS tramite `data-variant`; subagenti autori pianificati su percorsi separati;
  anteprima disponibile come `rendering-ready` prima della fine della verifica mirata.
- [x] **Step 13 — Vista Laboratorio in Studio** (`src/lib/lab/LabView.svelte`, `LabVisualToolbar.svelte`, `LabContextPanel.svelte`)
  Interfaccia completa per la colonna centrale di Studio: canvas di anteprima con controlli responsive,
  chat contestuale per prototipo, timeline revisioni e cassetto per contesto, drift ed esportazione.
- [x] **Step 14 — Export autonomo e consegna al principale** (`src/lib/lab/export-handoff.ts`)
  Esportazione come progetto autonomo React standard con configurazione Vite + Tailwind v4; nessuna
  sovrascrittura accidentale; pacchetto di handoff strutturato per il principale con esplicitazione
  dei limiti delle simulazioni e rispetto dello stack target (anche Svelte) senza auto-merge.
- [x] **Step 15 — Migrazione preesistente e compatibilità legacy** (`src/lib/lab/migration.ts`)
  I vecchi prototipi HTML `proto/*.html` restano leggibili e apribili senza perdita; migrazione reversibile
  della regola `.gitignore` per consentire il versionamento di `proto/<id>/` senza toccare le righe dell'utente.
- [x] **Step 16 — GATE: Accettazione end-to-end e documentazione** (`test/lab-acceptance-e2e.test.ts`)
  Verifica rigorosa di tutti i 18 criteri della Sezione 11 del piano con misurazioni reali dei tempi di
  apertura (1096 ms), generazione (546 ms) e iterazione (535 ms); aggiornamento completo della documentazione.

**Gate Laboratorio Prototipi (Gate R24):** Tutti i 16 step completati con successo; 18 criteri osservabili
verificati su superficie reale; test suite verde (547 test passati); perimetro chiuso e confini rispettati.

---

## Piano Concorrenza Multi-Agente e Git Worktrees — Gate R27

**Stato:** attuato (W01-W14 verificati il 2026-09-23, pubblicazione Nightly). Attua l'ADR del Gate R27 per consentire l'esecuzione concorrente di più agenti autonomi su branch isolati dello stesso repository tramite Git Worktrees fratelli, garantendo l'integrità del working tree principale e la compatibilità con progetti enterprise ASP.NET e .NET Core.

### Principi architetturali del piano

1. **Disaccoppiamento `Project` vs `AgentLane` vs `TaskRun`:** la radice canonica del repository resta l'identità primaria; le corsie sono unità operative effimere con proprio workspace isolato; i task della coda comune si associano alle corsie al momento del lancio.
2. **Zero collisioni nel filesystem:** ogni agente opera nel proprio worktree allocato come cartella sorella (`<parent>/.omp-wt-<nome-repo>-<id>`). `bin/`, `obj/`, `.vs/` e `packages/` sono rigorosamente isolati senza junction.
3. **Switch atomico e layout stabile:** la corsia selezionata governa simultaneamente file tree, Git panel, editor Monaco, terminale/chat, browser e anteprima; le dimensioni e le sezioni del layout a tre colonne restano proprietà stabili del Progetto.
4. **Nessun auto-merge:** l'integrazione nel branch principale richiede sempre il passaggio dal wizard "Review & Integrate" con target branch pulito e strategia predefinita squash per obiettivo.

---

### Fase 1 — Fondazione di Dominio, Worktree Manager e Persistenza Rust

- [x] **W01 — Modello di dominio e tipi TypeScript per le corsie** (`src/lib/types/lanes.ts`, `src/lib/stores/projects.svelte.ts`)
  Definire le interfacce `AgentLane`, `LaneStatus` (`'active' | 'review_ready' | 'conflict' | 'integrating' | 'archived'`), `ProjectWorktreeProfile` e `TaskRunRecord`. Separare nel tipo `Project` l'identità stabile (`id`, `canonicalProjectPath`) dallo stato volatile di esecuzione, spostando file aperti, file attivo e superficie (`terminal` vs `gui`) dentro `AgentLane`.
  **Accettazione:** `npm run check` compila con i nuovi tipi senza rompere i progetti esistenti a corsia singola (retrocompatibilità trasparente con `lane: 'main'`).

- [x] **W02 — Modulo backend Rust `worktrees.rs`** (`src-tauri/src/projects/worktrees.rs`, `src-tauri/src/projects/mod.rs`)
  Implementare i comandi nativi Tauri per la gestione dei worktree Git tramite CLI o libgit2:
  - `worktree_create(project_path, base_commit, branch_name) -> WorktreeInfo`: crea la directory sorella `<parent>/.omp-wt-<nome-repo>-<id>`, genera il branch `omp/lane-<id>` ancorato a `base_commit` (SHA esplicito di `HEAD`) ed esegue `git worktree add`.
  - `worktree_list(project_path) -> Vec<WorktreeInfo>`: interroga `git worktree list --porcelain` e restituisce percorsi, commit e branch collegati.
  - `worktree_remove(project_path, worktree_path, force) -> Result<(), String>`: verifica l'assenza di processi Windows attivi, esegue `git worktree remove` e pulisce i metadati con `git worktree prune`.
  - Validazione di sicurezza: registrazione rigida delle sole radici create da Studio; blocco tassativo di directory traversal (`..`) o path esterni al parent del repository.
  **Accettazione:** test unitari Rust in `worktrees.rs` per creazione, listing, percorsi Windows/POSIX con spazi e rimozione sicura; fallimento controllato se la cartella target esiste già o è lockata.

- [x] **W03 — Store reattivo `lanes.svelte.ts` e crash recovery** (`src/lib/stores/lanes.svelte.ts`)
  Persistere corsie, titoli, branch target e profilo in `lanes.json` (directory dati dell'app). La scrittura e' `lanes_store_write_atomic`: il plugin store viene solo aperto e chiuso, perche' la sua save non e' atomica.
  All'inizializzazione di Studio, eseguire la riconciliazione tra `lanes.json` e l'output reale di `worktree_list`:
  - I worktree rimossi manualmente da riga di comando vengono marcati come `archived`;
  - I worktree ancora presenti su disco ma non registrati nello store vengono re-idratati come corsie recuperabili con opzione "Riprendi".
  **Accettazione:** chiusura forzata dell'app con corsia aperta; alla riapertura lo stato della corsia, il percorso del worktree e il branch vengono ripristinati senza perdite.

---

### Fase 2 — SessionRegistry Multi-Corsia, Routing Eventi e Lifecycle Processi

- [x] **W04 — Generalizzazione di `SessionRegistry` per corsie** (`src/lib/agent/sessionRegistry.ts`, `src/lib/agent/session.svelte.ts`)
  Estendere `SessionRegistry` per supportare chiavi di sessione strutturate:
  `laneSessionKey(projectKey, laneId) -> "lane:<projectKey>:<laneId>"`.
  Garantire l'avvio e l'arresto indipendente dei processi `omp` (PTY e RPC) per ciascuna corsia, vincolando ciascun processo al `workspacePath` del rispettivo worktree e agganciando l'albero processi a un Windows Job Object dedicato (`KILL_ON_JOB_CLOSE`).
  Mantenere per ogni singola corsia la doppia superficie (Terminale PTY e Chat GUI) con handoff trasparente via `--resume <sessionId>`.
  **Accettazione:** due corsie dello stesso progetto generano risposte contemporaneamente; l'arresto (`abort`) o il passaggio Terminale/GUI su una corsia non influenza minimamente l'altra.

- [x] **W05 — Routing esatto per PromptBus, Companion, Ask e notifiche OS** (`src/lib/agent/promptBus.ts`, `src/lib/components/companion/companionStore.ts`, `src/routes/+page.svelte`)
  Riformulare la risoluzione delle richieste interattive (`ask`, confirm, select):
  - Correlazione vincolante per `sessionId` e `laneId`; eliminazione definitiva del fallback "prima sessione del progetto con input pendente".
  - Isolamento delle interruzioni: una richiesta `ask` o il completamento di un task in una corsia in background **non ruba mai il focus** e non inietta testo o avvisi nella chat della corsia attiva.
  - Lo stato di attesa si riflette esclusivamente con l'anello respirante ambra sulla tab della corsia e con l'aggregazione sulla tessera progetto in TopBar. Notifiche desktop native inviate solo quando l'applicazione o il progetto non sono a fuoco.
  **Accettazione:** agente A su corsia 1 chiede una scelta con `ask` mentre l'utente digita nella chat della corsia Principale: nessun cambio di fuoco, nessun popup invasivo; la tab della corsia 1 pulsa in ambra; un clic sulla tab porta alla domanda intatta.

- [x] **W06 — Isolamento watcher per Browser Studio, diagrammi e anteprime** (`src-tauri/src/diagrams.rs`, `src-tauri/src/previews.rs`, `src/lib/components/BrowserViewer.svelte`)
  Sostituire il controllo `cwd.startsWith(projectPath)` (inadatto per worktree collocati come cartelle sorelle) con il controllo di appartenenza alla radice registrata della corsia attiva.
  Garantire che Browser Studio, diagrammi Mermaid (`studio_diagram`) e anteprime UI (`studio_preview`) generati da un agente in worktree vengano associati e visualizzati esclusivamente nella corsia di competenza.
  **Accettazione:** agente in worktree genera un diagramma Mermaid: la whiteboard della corsia Principale non subisce interferenze; commutando sulla corsia secondaria il diagramma compare immediatamente.

---

### Fase 3 — Workspace Switcher Atomico, UI Corsie e Coda Condivisa

- [x] **W07 — Riga contestuale delle corsie (`LaneStrip.svelte`) e TopBar** (`src/lib/components/LaneStrip.svelte`, `src/lib/components/TopBar.svelte`)
  Implementare il componente `LaneStrip.svelte` collocato sotto la TopBar:
  - Visibile esclusivamente quando il progetto attivo possiede almeno una corsia secondaria (zero rumore nello scenario ordinario).
  - Tab fissa `Principale` in prima posizione, seguita dalle tab delle corsie per obiettivo con nome sintetizzato, indicatore di stato (`working`, `idle`, `attention`, `review_ready`, `conflict`) e pulsante di chiusura/archiviazione.
  - Pulsante `+ Nuova corsia` per la creazione manuale immediata.
  - TopBar: la tessera progetto mostra lo stato aggregato peggiore (`attention` > `working` > `finished` > `idle`) e un chip con il conteggio delle corsie secondarie attive.
  **Accettazione:** navigazione rapida da tastiera tra corsie con scorciatoia dedicata (`Ctrl+Alt+Left` / `Ctrl+Alt+Right`); rispetto dei contrasti WCAG AA e delle animazioni ridotte (`prefers-reduced-motion`).

- [x] **W08 — Switch atomico del workspace su tre colonne** (`src/routes/+page.svelte`, `src/lib/components/FileTree.svelte`, `src/lib/components/GitPanel.svelte`, `src/lib/editor/Editor.svelte`)
  Implementare la commutazione atomica e istantanea di workspace:
  - Al cambio corsia, aggiornare sincronizzati: radice del FileTree (`projectPath` = `workspacePath`), stato del GitPanel (branch, diff, commit della corsia), modelli e tab aperti dell'editor Monaco, viewport dell'agente (chat o terminale ConPTY associato).
  - Preservare inalterata la geometria delle tre colonne (larghezza pannello sinistro, larghezza colonna centrale, stato editor aperto/chiuso), evitando layout shift.
  - Ripristino perfetto del contesto di lavoro: tornando alla corsia Principale o a una corsia secondaria, i file aperti e la posizione del cursore nell'editor tornano esattamente come lasciati.
  **Accettazione:** passare dalla corsia Principale a una corsia secondaria e viceversa richiede meno di 50 ms percepiti, senza salti visivi e mostrando i file corretti di ciascun albero.

- [x] **W09 — Routing deterministico della coda task e auto-dispatch coordinato** (`src/lib/lanes/queueDispatch.ts`, `src/lib/stores/tasks.svelte.ts`, `src/lib/components/AgentPanel.svelte`, `src/lib/components/LaneDispatchDialog.svelte`)
  Ancorare definitivamente il file `.omp/tasks.json` alla sola radice canonica del progetto principale:
  - Click su un task in coda: se `Principale` è inattiva, il task viene inviato a `Principale`; se `Principale` è al lavoro, compare il prompt *"Agente al lavoro. Avviare in una nuova corsia isolata?"*.
  - `Shift` + click su un task in coda: crea istantaneamente una nuova corsia ed esegue il task senza dialog.
  - Auto-dispatch (`autoDispatch`): consente al massimo **uno** slot worktree automatico per progetto; finché la corsia creata non viene archiviata (integrata o scartata), nessun ulteriore task parte automaticamente in worktree. Se l'utente crea corsie manuali, l'auto-avvio resta in pausa.
  - Soft-cap: all'avvio del 3° agente simultaneo nello stesso progetto, Studio mostra un warning di sicurezza con il riepilogo delle risorse/quote prima di confermare.
  **Accettazione:** 5 task in coda con auto-dispatch attivo: il primo parte su Principale; se occupato parte 1 worktree automatico; i restanti 3 attendono senza inondare il sistema di processi concorrenti.

---

### Fase 4 — Profilo di Progetto, Rilevamento Stack (.NET/Node) e Gestione File Locali

- [x] **W10 — Stack Detector e profilo worktree di progetto** (`src/lib/lanes/stackDetector.ts`, `src/lib/lanes/laneProfile.ts`, `src/lib/components/LaneProfileDialog.svelte`, `src-tauri/src/projects/worktrees.rs`)
  Analizzatore automatico dello stack alla prima creazione di corsia:
  - Comando nativo `worktree_profile_scan`: raccolta limitata delle evidenze (manifesti `.sln`, `.csproj`, `.vbproj`, `.fsproj`, `packages.config`, `package.json`, `vite.config.*`, `svelte.config.*`, `web.config`, `index.html` con SDK style, `PackageReference` e TargetFramework), cartelle rigenerabili presenti, stima di `packages/`, cache globale NuGet e candidati non versionati.
  - `stackDetector.ts` puro: classificazione per sottoprogetto (ASP.NET/.NET Framework, .NET SDK, Node, Vite, Svelte, frontend statico) con evidenza per manifesto, restore `package_reference` / `packages_config` / `mixed` e avvisi (stima disco per `packages.config`, cache NuGet assente, analisi parziale).
  - Divieto assoluto di junction o copie su `bin/`, `obj/`, `.vs/`, `packages/`, `node_modules/` e output: lo scan non li attraversa e `worktree_apply_allowlist` rifiuta ogni percorso che li contiene o che esce dalla radice.
  - Consenso una tantum sui file locali (`Parametri.ini`, `.env`, impostazioni locali): proposta con dimensione e regola, copia atomica nel worktree solo dopo conferma, decisione persistita in `lanes.json` come soli percorsi relativi piu' data.
  **Accettazione:** verificata con `cargo test` su repository fixture misto (progetto `.vbproj` legacy con `packages.config`, frontend Vite/Svelte, cartelle generate e file locali) e con i test del detector su fixture di scan; nessuna copia senza consenso e allowlist riusata dalle corsie successive.

- [x] **W11 — Supervisione dei processi runtime e pre-cleanup check** (`src/lib/lanes/processSupervisor.ts`, `src-tauri/src/process_tree.rs`)
  I processi avviati da PTY e RPC sono associati a `projectId` + `laneId` e restano confinati nel Job Object gia' posseduto dalla sessione, senza supervisori paralleli, lookup per nome o riscrittura di porte/configurazioni. La tab della corsia espone un indicatore discreto finche' il processo radice e' vivo.
  - `worktree_remove` esegue il pre-cleanup check sul registro nativo: con alberi vivi rifiuta la rimozione con `processes_active`; l'azione esplicita **Arresta processi e rimuovi** termina e attende soltanto gli alberi posseduti dalla corsia prima di invocare Git.
  - Principale e le altre corsie restano fuori dal perimetro di arresto. Un lock Windows o qualunque rifiuto di Git mantiene la corsia non archiviata in `cleanup_pending`, persistita e riprovabile: solo il successo della rimozione autorizza `archived`.
  - Nessuna riscrittura di porte, `launchSettings.json` o IIS Express: eventuali conflitti di bind restano visibili nell'output naturale del processo.
  **Accettazione:** smoke nativo con processo innocuo confinato e test di rimozione worktree: cleanup bloccato mentre vivo; conferma arresta la sola corsia bersaglio, attende l'uscita e rimuove il worktree senza toccare Principale.

---

### Fase 5 — Vista "Review & Integrate", Squash per Obiettivo e Risoluzione Conflitti

- [x] **W12 — Vista modale/dedicata "Review & Integrate"** (`src/lib/components/LaneReviewModal.svelte`, `src/lib/editor/Editor.svelte`)
  Realizzare la superficie di revisione prima dell'integrazione nel branch principale:
  - Differenze aggregate tra il branch della corsia (`omp/lane-<id>`) e il branch di destinazione (`targetBranch`) tramite diff Monaco side-by-side.
  - Elenco dei file modificati con badge numerico `+X / -Y` e filtro per file.
  - Quadro delle evidenze: commit eseguiti nella corsia e comandi di verifica/test estratti dal transcript con rispettivo exit code e durata.
  - Gate di sicurezza bloccanti: pulsante "Integra" disabilitato se il working tree di destinazione presenta modifiche non committate (target dirty) o se risultano processi attivi nel worktree.
  **Accettazione:** revisione ispezionabile senza toccare i file del branch principale; blocco immediato con spiegazione se l'utente ha modifiche non salvate sul main.

- [x] **W13 — Integrazione Squash e risoluzione conflitti confinata** (`src-tauri/src/projects/worktrees.rs`, `src/lib/stores/lanes.svelte.ts`)
  Implementare l'integrazione deterministica nel branch target:
  - Strategia predefinita: **Squash per obiettivo** che genera un unico commit pulito e tracciato sul branch di destinazione con il titolo del task e il riepilogo delle modifiche; opzione secondaria per preservare i commit singoli.
  - Gestione del drift e conflitti: se il branch principale è avanzato durante il lavoro della corsia, Studio non tocca il main ma esegue l'aggiornamento dentro la corsia (`git merge <targetBranch>`).
  - In presenza di conflitti Git, la corsia passa allo stato `conflict`: l'utente può risolverli manualmente nell'editor della corsia oppure inviare un prompt contestualizzato precompilato all'agente della corsia. Il branch principale non viene mai esposto a conflitti irrisolti.
  - Cleanup post-integrazione: rimozione automatica e sicura del worktree su disco (`git worktree remove`) e archiviazione del record in `lanes.json`.
  **Accettazione:** integrazione con squash completata con successo: il branch main riceve un commit pulito; il worktree sorella viene rimosso dal disco; il transcript della corsia resta consultabile nello storico con badge `WORKTREE`.

---

### Fase 6 — Test E2E, Regressioni e Accettazione

- [x] **W14 — Suite automatizzata di test e accettazione end-to-end** (`test/lanes-*.test.ts`, `src-tauri/src/projects/worktrees.rs`)
  Implementare i test automatici a protezione delle invarianti del Gate R27:
  1. Test percorsi: verifica generazione corretta dei percorsi sorella Windows (`C:\...\repos\.omp-wt-progetto-id`), normalizzazione path e assenza di conflitti `MAX_PATH`.
  2. Test routing task: click normale con Principale idle/busy, `Shift` + click, vincolo a slot singolo di auto-dispatch.
  3. Test isolamento code: verifica che le corsie leggano e scrivano esclusivamente sulla `.omp/tasks.json` canonica.
  4. Test stack .NET: verifica assenza di junction su `bin/obj` e corretta rilevazione di `PackageReference` vs `packages.config`.
  5. Test crash recovery: simulazione interruzione brutale di Studio e verifica riconciliazione coerente con `git worktree list --porcelain`.
  **Accettazione:** esecuzione di `npm test` verde; compilazione frontend `npm run check` con 0 errori; compilazione backend `cargo test` verde.

---

### Criteri di accettazione e verifica finale del Gate R27

| Criterio | Metrica osservabile | Metodo di verifica |
|---|---|---|
| **Isolamento working tree** | Modifiche concorrenti su 2 corsie non generano collisioni né sporcano il main | Creazione file omonimi in 2 corsie; verifica indipendenza dei diff |
| **Inviolabilità target** | Il branch principale non riceve alcuna modifica finché l'utente non preme "Integra" | Ispezione `git status` e `git log` sul main durante l'esecuzione del task |
| **Target dirty gate** | Integrazione rifiutata se il main contiene file modificati non committati | Tentativo di integrazione con file dirty sul main; blocco confermato |
| **Compatibilità .NET** | Compilazione concorrente di 2 corsie .NET senza lock né conflitti su `bin/obj` | Esecuzione contemporanea di `dotnet build` in Principale e in worktree |
| **Routing task deterministico** | Un task comune non viene assegnato alla corsia sbagliata | Test combinatorio di click, shift-click e auto-dispatch su code dense |
| **Assenza processi orfani** | Chiusura o abort di una corsia termina tutti i processi figli e runtime | Verifica da Process Explorer / Task Manager su Windows Job Object |
| **Riconciliazione crash** | Riavvio dopo SIGKILL ripristina le corsie e i transcript senza corruzione | Uccisione processo Studio, riapertura e verifica stato in `lanes.json` |

### Esito della verifica W14 (2026-09-23)

I nomi di file previsti in bozza (`lanes-worktree.test.ts`, `lanes-dotnet.test.ts`) non sono stati aggiunti: gli stessi contratti sono coperti dai test gia' presenti e dal test Rust `due_worktree_concorrenti_isolano_i_file_e_distinguono_i_profili_dotnet`.

| Controllo | Esito |
|---|---|
| Due worktree concorrenti, file distinti, main pulito, niente junction su `bin`/`packages` | test Rust sullo stesso repository temporaneo |
| PackageReference (`net8.0`) e `packages.config` (VB `v4.6.2`) nello stesso scan | stesso test, piu' `lanes-stack.test.ts` e `profila_stack_misto` |
| Click / Maiusc+click / uno slot di auto-dispatch / coda canonica | `test/lanes-dispatch.test.ts` |
| Crash: directory worktree rimossa a mano, Git la marca `prunable`, l'altra corsia resta | stesso test Rust; riconciliazione del registro in `test/lanes-store.test.ts` |
| Target dirty, squash idempotente, conflitto confinato al worktree | `review_inspect_e_update_from_target_non_mutano_il_target`, `squash_crea_un_commit_e_il_ritento_non_ne_crea_un_altro`, `drift_conflitto_e_checkout_sbagliato_non_toccano_il_target` |
| Cleanup processi: blocco, arresto della sola corsia, Principale viva | `w11_blocca_la_rimozione_finche_la_corsia_ha_processi_attivi` |
| UI: riga assente senza corsie secondarie, switch, stato aggregato, ask non intrusivo, Review | `LaneStrip` montata solo se `secondaryLanes.length > 0`; scorciatoia `Ctrl+Alt+←/→` condizionale; gate in `integrationGate.ts` |

Correzioni emerse dall'audit di chiusura e applicate prima della pubblicazione:

- `resolve_managed_worktree` accetta il workspace della corsia anche quando il progetto e' aperto in una sottocartella del repository (rimozione, revisione, aggiornamento e integrazione); test di regressione sulla rimozione tramite `workspace_path`.
- Il task perso all'avvio del processo omp rientra nella coda della radice canonica, mai in un `tasks.json` dentro il worktree.
- Recupero e rifiuto del blocco di quota, nuova chat, `/new`, `/resume` e ripresa sessione agiscono sulla corsia indicata, non sempre su quella attiva.
- Lo switch di corsia non attende la scrittura di `lanes.json` e lo snapshot della corsia uscente non registra piu' lo stato aggregato del progetto come stato proprio.
- Rimossi gli alias legacy `main:<progetto>` dal registro sessioni e i test che verificavano copie locali della logica invece del codice di produzione.

Comandi di chiusura (2026-09-23):

| Comando | Esito misurato |
|---|---|
| `npm run check` | 3042 file, 0 errori, 0 warning |
| `npm test` | 824 test superati, 0 falliti |
| `npm run build` | build completata (`Wrote site to "build"`) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | 200 superati, 1 ignorato |
| `cargo check --manifest-path src-tauri/Cargo.toml` | completato senza errori |

Smoke UI su Vite con un `__TAURI_INTERNALS__` simulato (un progetto, lanes.json e `git worktree list` finti): la riga corsie non compare con la sola Principale e compare con due corsie secondarie; il clic su una corsia la seleziona in 84 ms (due frame, build dev) mentre la scrittura di `lanes.json` e' rallentata a 1,5 s, e albero file, stato Git, badge diff e `rpc_open` passano al percorso del worktree; «Revisiona e integra» interroga `worktree_review_inspect` con radice canonica e worktree della corsia, mostra drift, file e commit, e con target sporco tiene spento «Integra» scrivendo il motivo; due worktree gestiti presenti in Git ma assenti da `lanes.json` tornano come corsie «Recuperata». Non verificati sulla superficie reale, perche' richiedono il binario desktop: la non intrusivita' delle Ask (coperta da `askFocus` in `lanes-routing.test.ts`) e la sopravvivenza dei processi allo switch.

---

## Piano Integrazione corsie in un clic — Gate R29

**Stato:** attuato (2026-09-23). Sostituisce il flusso W13 "aggiorna dal target, poi integra": vedi ADR `DECISIONS.md` Gate R29.

- [x] **W15 — Errori con motivo e corsia committata da Studio** (`LaneReviewModal.svelte`, `lane_integrate.rs`)
  Il modale mostra `detail` degli errori git; la pipeline committa il lavoro della corsia prima di qualunque merge.
  **Accettazione:** corsia con modifiche non committate e target avanzato sullo stesso file arriva a `conflicts` o `integrated`, mai a "Impossibile aggiornare la corsia".
- [x] **W16 — Pipeline `worktree_land` e `worktree_undo_land`** (`src-tauri/src/projects/worktrees/lane_integrate.rs`)
  Merge in memoria (`merge-tree --write-tree`), squash con `update-ref` confronta-e-scambia, checkout sporco disgiunto aggiornato con `read-tree -m -u`, esito `queued` se sovrapposto, annullamento con branch `omp/restored-<laneId>`.
  **Accettazione:** test Rust su corsia sporca + target avanzato, conflitto e ripresa dopo `git add`, target sporco disgiunto e sovrapposto, annullamento con e senza commit successivi.
- [x] **W17 — Canale loopback e tool `studio_lane_integrate`** (`src-tauri/src/lane_bridge.rs`, `extensions/studio-lanes.ts`, `rpc/mod.rs`, `pty/mod.rs`)
  Token per sessione nelle env, evento `lane-bridge://request`, risposta `lane_bridge_respond`, nessuna sessione Laboratorio esposta.
- [x] **W18 — Orchestrazione e card in chat** (`src/lib/lanes/laneLanding.svelte.ts`, `LaneLandingCard.svelte`, `LaneReviewModal.svelte`)
  Un solo pulsante "Integra"; card integrata/annulla, conflitti, conferma dopo conflitti, in coda; coda persistente con ripresa automatica; pulizia completa rimandata a fine turno se chiama l'agente della corsia.
- [x] **W19 — Verifica** `npm run check` 0 errori; `npm test` 829/829; `cargo test` 205 superati (escluso `test_init_windows_aumid_registers_registry_keys`, che su questa macchina termina con `STATUS_ASSERTION_FAILURE` e non tocca questo lavoro); il parser del canale è provato con richieste HTTP reali su loopback nei test `lane_bridge::tests`. Non verificato sul binario desktop: il percorso completo estensione → Studio → card in chat.

## Piano Chat v2 — Gate R32 (design "CodeAgent Flow")

**Stato:** pianificato (2026-09-28). Porta la chat GUI alla 2.0 seguendo il prototipo Lab
**CodeAgent Flow** (`p-20260925-dyyhe6`, revisione `fd3b4c2`). Il prototipo è React e resta in sola
lettura: si reimplementa in Svelte 5 con rune, token di tema e componenti di Studio, senza copiarne il codice.
Le scelte sotto sono state decise con l'utente il 2026-09-28; i vincoli di protocollo sono verificati su `omp` 18.4.1.

### Decisioni

| Tema | Decisione |
|---|---|
| Palette | Forme, spaziature e movimento del prototipo tradotti nei token esistenti (`--bg-*`, `--ink*`, `--line*`, `--brand`, `--warn`, `--success`, `--danger`): la chat segue tutti i temi omp, scuri e chiari. |
| Rivelazione del testo | Nuova impostazione `general.chatReveal` con tre valori: `blur` (blur-fade per frase del prototipo, predefinito), `stream` (token per token, senza animazioni), `final` (nessuna animazione, il messaggio compare intero a fine risposta). Sostituisce lag di 500 ms e rampa di opacità (`StreamTail`). |
| Ragionamento | "Sto pensando…" con shimmer mentre il modello ragiona; a blocco concluso resta una riga compatta "Ragionamento · N righe" espandibile. |
| Dettaglio dei tool | Righe compatte del prototipo; il clic su una riga apre sotto, nel flusso, il corpo del renderer esistente (diff, output, match). |
| Durante il lavoro | Si mantengono Stop, split steer/follow-up, `Alt+Enter` e le chip di coda, ridisegnati nello stile v2. |
| Domande (`ask`) | La scheda prende il posto del composer; nella chat resta il richiamo. `Esc` la riduce a una riga nel vassoio senza chiuderla. |
| Subagenti | Vassoio sopra il composer e traccia nella chat; il clic sul nome apre il `SubagentDrawer` esistente; il modale roster `SubagentPanel` viene rimosso. |
| Todo | Lista piatta del prototipo con intestazioni di fase solo se le fasi sono più di una; badge "bloccato" e ciclo di risveglio mantenuti; marcatori di passo `2/5 titolo` nel flusso. |
| Editor | `contenteditable` con badge `@file` e `/comando`; il cursore animato viene rimosso (caret nativo). |
| Allegati | Immagini inviate inline come oggi; gli altri file (PDF, video, archivi, testo) vengono salvati in una cartella della sessione e citati per percorso nel messaggio. |
| Finestra di contesto | Anello e pannello con il totale reale di omp più la stima locale del messaggio in scrittura; nessuna scomposizione inventata. |
| Ruoli | Come oggi: il ruolo è un preset modello + thinking per la sessione; il menu mostra "modello · thinking" di ogni ruolo; nessuna scrittura della configurazione dei ruoli. |
| Coda | La coda è di omp (`queuedMessages`/`queue_update`): modificabile, eliminabile, promuovibile dai chip; `Alt+↑` richiama l'ultimo messaggio nell'editor; lo Stop recupera l'input accodato. Lo split steer/follow-up resta la scelta all'invio. |
| Rilascio | Sostituzione diretta a fasi su `main`, senza flag né doppio codice; ogni step è pubblicabile in Nightly; a fine piano `2.0.0` via candidate. |

Scelte di default prese senza domanda esplicita (da contestare in revisione, se serve):

- larghezza `readable` della chat portata da 860 a 720 px (il prototipo usa 700 px + margini); `full` invariata;
- piè del turno dell'agente: "Copia · N chiamate · durata · modello · costo", una volta per turno invece che per messaggio;
- `Maiusc+Tab` cicla il thinking come nel prototipo e nella TUI di omp, in aggiunta ad `Alt+T`;
- la sezione Todo del vassoio resta visibile finché il turno è attivo o esistono todo incompleti; sparisce a turno concluso con tutto completato;
- `TaskEditor` e Companion restano con allegati solo immagine: la v2 riguarda la chat.

### Vincoli di protocollo verificati (`omp` 18.4.1)

- `prompt` accetta solo `message`, `images` e `streamingBehavior`: gli allegati non immagine passano per percorso.
- `ContextUsage` espone solo `tokens`, `contextWindow` e `percent`: niente scomposizione sistema/strumenti/conversazione.
- La modalità RPC di `omp` 18.4.1 ha 47 comandi e nessuno legge, toglie o modifica la coda. Da 18.4.4 il protocollo espone `queuedMessages` in `get_state`, l'evento `queue_update` e i comandi `remove_queued_message`/`promote_queued_message`/`abort_and_restore_queue`: lo Studio li adotta e non tiene più una coda locale. La TUI ha `app.message.dequeue` (`Alt+↑`/`Maiusc+↑`), che riporta nell'editor solo l'ultimo messaggio in coda.
- Lo strumento `ask` fallisce con "Ask tool requires interactive mode" senza interfaccia: **i subagenti non possono fare domande**. Le domande dei subagenti dello scenario 6 del prototipo non si implementano.
- `ask` ha etichette riservate `Other (type your own)` e `Chat about this`; la seconda restituisce all'agente "User chose to chat about this instead of answering" (`details.chatRedirect`). L'annullamento invece interrompe il turno ("Ask tool was cancelled by the user"). Il passaggio di `Chat about this` sul canale RPC è da verificare (C16).
- `AgentProgress` dei subagenti porta `lastIntent`, `recentTools`, `toolCount`, `tokens`, `cost`: bastano per le righe del vassoio. La lista completa delle chiamate resta nel drawer (`get_subagent_messages`).
- Gli argomenti delle chiamate arrivano a pezzi (`studio_delta` di tipo `toolcall`): la generazione progressiva delle domande si ricava da lì.
- `ModelInfo` di Studio oggi ha solo `id`, `name`, `provider`, `contextWindow`: capacità immagini e ragionamento vanno lette da `get_available_models` (C21).

### Cosa del prototipo non entra

Barra di intestazione "Agente", selettore degli scenari, pannello Parametri, pulsante "Riproduci", domande dai
subagenti, scomposizione del contesto in sistema e strumenti, dati e file finti, allegati d'esempio,
palette "stone" letterale.

### Cosa della v1 resta, ridisegnato

Finestra di rendering da 300 voci con "Carica precedenti", raggruppamento delle esecuzioni, gruppi di avvisi di
sistema, messaggi interni nascosti, chip del contesto editor e anteprima della selezione nel messaggio utente,
compattazione, retry, TTSR, messaggi IRC, risultati dei job asincroni, card di integrazione delle corsie, banner
di recupero quota, blocchi di codice Monaco con riconoscimento dei percorsi, modale immagini, pulsante "In fondo",
suggerimenti statici e dinamici, timeout delle domande, invio sequenziale delle risposte (`buildFlushPlan`),
superfici domanda in `ProjectPopover` e Companion, scorciatoie del composer, notifiche OS.

### Metodo

- Un solo step attivo alla volta; ogni step chiude con `npm run check`, `npm test` e prova sul banco C03.
- Il binario desktop non si avvia (regola di `AGENTS.md`): la prova visiva avviene in Vite (`npm run dev`) sul banco C03, con temi scuro e chiaro.
- Ogni step che cambia la chat aggiunge la sua voce in `[Unreleased]` in entrambi i changelog.
- Clean cutover: il componente v1 sostituito, i suoi test di dettaglio e le voci di documentazione obsolete si rimuovono nello stesso step.

### Fase 0 — Fondamenta

- [ ] **C01 — ADR Gate R32 e linguaggio visivo** (`docs/DECISIONS.md`, `docs/DESIGN.md`)
  Registrare le decisioni sopra; in `DESIGN.md` descrivere il linguaggio v2: blur-fade, lift, shimmer, ghost line, vassoio, righe compatte, durate e curve (`cubic-bezier(0.22, 0.61, 0.36, 1)`).
  **Accettazione:** ADR approvato; `DESIGN.md` non cita più componenti che la v2 elimina.
- [ ] **C02 — Primitive di movimento v2** (`src/app.css`, `src/lib/agent/motion.ts`)
  Classi `rv-blur`, `rv-lift`, `tray-in`/`tray-out`, `shimmer-text`, `ghost-line` con colori dai token; variabili `--dur`/`--blur`; annullate da `prefers-reduced-motion` e da `accessibility.animations = false`. Helper rune per l'uscita ritardata (equivalente di `useExit`) e per l'apertura automatica con scelta manuale (`useAutoOpen`).
  **Accettazione:** shimmer e ghost line leggibili in un tema scuro e uno chiaro (contrasto AA del testo a riposo); con animazioni disattivate nessuna classe anima.
- [ ] **C03 — Banco di prova in Vite** (`src/routes/chat-bench/`, `test/fixtures/chat-v2/`)
  Pagina di sviluppo che riproduce eventi RPC registrati (NDJSON) dentro una `AgentSession` reale, con velocità regolabile. Fixture registrate da sessioni `omp` vere per i sei scenari del prototipo (domanda singola, più domande, 30+ chiamate con parallele, todo, subagenti, combinazione). Esclusa dalla build di produzione.
  **Accettazione:** in `npm run dev` ogni fixture si riproduce fino in fondo con la chat attuale; la stessa pagina servirà a tutti gli step successivi.
- [ ] **C04 — Impostazione `chatReveal` e larghezza** (`src/lib/stores/settings.svelte.ts`, pagina Impostazioni, `messages/*.json`)
  `general.chatReveal: 'blur' | 'stream' | 'final'` (default `blur`), normalizzata come le altre; con animazioni disattivate `blur` si comporta come `stream`. `readable` a 720 px.
  **Accettazione:** il valore sopravvive al riavvio; un valore sconosciuto torna a `blur`.

### Fase 1 — Testo dell'agente

- [ ] **C05 — Motore di rivelazione per frasi** (`src/lib/agent/reveal.ts`, `AssistantText.svelte`)
  Modulo puro che divide i token `marked` in unità: frasi dentro paragrafi, voci di elenco e titoli; blocchi di codice, tabelle e citazioni come unità intere (`rv-lift`). L'ultima unità è completa solo se seguita da a capo fuori da un blocco di codice aperto, o a fine stream. Scheduler a rune: 140 ms tra le unità, intervallo dimezzato con arretrato > 2, conclusione dopo l'ultima animazione, poi resa statica. Ghost line (max 3) per il testo non ancora mostrato. Restano lexing a 20 fps e cache LRU. Modalità `stream` e `final` sullo stesso componente. Rimossi `StreamTail.svelte`, `REVEAL_LAG_MS`, `FLUSH_LAG_MS`.
  **Accettazione:** test su `reveal.ts` (fine frase con grassetto e codice inline, abbreviazioni seguite da minuscola, blocco di codice aperto, elenchi numerati); sul banco nessuna frase compare a metà, nessun salto di layout a fine stream; la ripresa di una sessione lunga si rende statica senza animazioni.
- [ ] **C06 — Ragionamento e attesa** (`ThinkingBlock.svelte`, `Transcript.svelte`)
  "Sto pensando…" durante il thinking e nelle pause del turno oltre 450 ms; a fine blocco riga "Ragionamento · N righe" espandibile, con la preferenza di espansione già memorizzata. L'indicatore di avvio del processo resta.
  **Accettazione:** nessun lampeggio sotto i 450 ms di pausa; la riga espansa mostra il ragionamento completo.
- [ ] **C07 — Piè del turno** (`Transcript.svelte`, nuovo `TurnFooter.svelte`)
  Un piè per turno (dal messaggio utente ad `agent_end`): Copia testo del turno, numero di chiamate, durata, modello, costo. Sostituisce il piè per messaggio.
  **Accettazione:** con più messaggi assistant nello stesso turno compare un solo piè con costo sommato.
- [ ] **C08 — Messaggio utente** (`UserMessage.svelte`)
  Bolla a destra, miniature sopra, badge file e comando identici a quelli del composer; chip del contesto editor e anteprima della selezione mantenute; attribuzione mostrata solo se diversa dall'utente.
  **Accettazione:** un messaggio con `@path`, `/skill`, immagini e contesto editor si rende con badge cliccabili che aprono il file.

### Fase 2 — Strumenti

- [ ] **C09 — Categorie e sintesi dei tool** (`src/lib/agent/tools/categories.ts`, `registry.ts`)
  Per ogni tool registrato e per il fallback MCP: categoria (lettura, ricerca, comando, modifica, web, altro), etichetta, dettaglio, meta, `+/−` ed errore, ricavati dalle stesse funzioni di sintesi dei renderer.
  **Accettazione:** test sulla sintesi di edit (conteggio `+/−` dal formato diff di omp), di bash fallito (motivo da `extractToolErrorReason`) e di un tool MCP sconosciuto.
- [ ] **C10 — Gruppo di chiamate v2** (`ToolGroup.svelte`)
  Dal vivo: "Al lavoro · N chiamate · durata", ultime 5 righe e contatore "⋯ N chiamate precedenti" con sfumatura; chiamate dello stesso messaggio raggruppate da una barra verticale (parallele). A fine gruppo: riga "✓ N chiamate · durata · conteggi per categoria · +a −d · k con errori", espandibile. Rimossi chip, `PixelGrid` e la cornice `ToolCard`.
  **Accettazione:** sul banco 34 chiamate con parallele restano entro 6 righe durante il lavoro; il riepilogo somma correttamente modifiche ed errori; il cronometro condiviso resta coerente con `tool-stopwatch.test.ts`.
- [ ] **C11 — Corpo inline delle chiamate** (`tools/renderers/*.svelte`, `tools/parts/*`)
  Clic su una riga (dal vivo o nel riepilogo) apre sotto il corpo del renderer esistente, ridisegnato con i token v2; Diff mantiene taglio a 400 righe e "mostra tutto".
  **Accettazione:** diff, output bash in streaming, risultati grep e immagini si aprono e chiudono senza spostare il resto del turno.

### Fase 3 — Todo e subagenti

- [ ] **C12 — Tracce dei todo nel flusso** (`src/lib/agent/todoTrace.ts`, renderer `Todo.svelte`)
  Funzione pura che, dalle chiamate `todo` del transcript, produce: riga "Lista di N todo · k completati" espandibile alla prima creazione; marcatore "2/5 titolo" quando cambia il todo attivo; "N di N todo completati" alla fine; intestazioni di fase se le fasi sono più di una. Gli aggiornamenti che non cambiano il todo attivo non producono righe.
  **Accettazione:** test su nuovo attivo, completamento, cambio di fase, todo bloccato, lista ricreata.
- [ ] **C13 — Vassoio sopra il composer** (nuovo `ComposerTray.svelte`, `Chat.svelte`)
  Sezioni: Todo (anello, `n/N`, todo corrente, lista con fasi, badge bloccato e risveglio), Subagenti (C14), Coda (C22), Domanda ridotta (C18). Una sola sezione aperta alla volta (subagenti prima dei todo); con una domanda aperta tutto si compatta; la scelta manuale vale finché non cambia la regola automatica; uscita con chiusura in altezza. Rimossi `TodoStrip.svelte` e `SubagentBar.svelte`; annunci `aria-live` mantenuti.
  **Accettazione:** sul banco combinato (todo + subagenti + domanda) le regole di apertura rispettano l'ordine; con animazioni disattivate le sezioni compaiono e spariscono senza transizione.
- [ ] **C14 — Subagenti** (`ComposerTray.svelte`, renderer `Task.svelte`, `SubagentResultCard.svelte`, `IrcMessageCard.svelte`)
  Nel vassoio una riga per subagente: stato, nome, chiamata in corso da `recentTools`/`lastIntent`, chiamate · durata; clic sul nome apre il drawer. Nel flusso: "N subagenti al lavoro · k di N completati", poi riepilogo espandibile con compito, esito, chiamate e durata. Job asincroni e messaggi IRC come righe della stessa famiglia. Rimosso `SubagentPanel.svelte`.
  **Accettazione:** con 3 subagenti in parallelo ogni riga cambia chiamata senza salti; il drawer si apre dal vassoio e dal riepilogo e declassa la sottoscrizione a `progress` alla chiusura.

### Fase 4 — Domande

- [ ] **C15 — Domande generate a pezzi** (`session.svelte.ts`, `askAnswers.ts`)
  Parser tollerante degli argomenti parziali di `ask` dai delta `toolcall`: domande e opzioni compaiono man mano; la scheda diventa rispondibile all'arrivo di `extension_ui_request`.
  **Accettazione:** test sul parser con JSON troncato in ogni punto; nessuna risposta inviata prima della richiesta di omp.
- [x] **C16 — Verifica di `Chat about this` via RPC** (spike, `test/fixtures/omp-contract.json`, `ricerca/c16-ask-rpc.md`)
  Provato originariamente con sessione reale su `omp` 18.4.1 (dove `askDialog` era assente via RPC). Con omp 18.8 (e da 18.4.9+) `set_ask_dialog` abilita il dialogo nativo via RPC, superando la ricostruzione sequenziale: `ask` arriva come unico frame `extension_ui_request {method:'ask', questions}` e si risponde con `extension_ui_response {answers}`. Confermato il comportamento di C18: se l'utente scrive un messaggio con domanda aperta, Studio chiude la richiesta pendente con `cancelled: true` e invia il messaggio come prompt ordinario. Fixture reali registrate e sanitizzate in `test/fixtures/chat-v2/` (`ask-real.ndjson`, `tools-real.ndjson`).
  **Accettazione:** comportamento documentato con trascrizioni reali in `ricerca/c16-ask-rpc.md`; fixture registrate e prive di dati sensibili; fallback C18 validato.
- [ ] **C17 — Scheda domanda v2 al posto del composer** (`AskCard.svelte` riscritto; `askAnswers.ts`, `askFocus.ts` mantenuti)
  Intestazione, schede per domanda con spunta, opzioni con tasto `1…N`, badge "Consigliata", scelta multipla, "Altro…" con campo in linea, nota (`N` o "Aggiungi una nota"), anteprima affiancata al passaggio del mouse, "Decidi tu" (inviato come risposta libera con testo convenzionale definito in `askAnswers.ts`), Indietro/Avanti/Invia, avanzamento solo con pulsante, Invio o Ctrl+Invio (mai selezionando un'opzione), conto alla rovescia del timeout. Nel flusso: richiamo mentre è aperta, riepilogo domanda → risposta dopo l'invio. Il composer resta montato e nascosto, con la bozza.
  **Accettazione:** `ask-tool.test.ts` verde senza modifiche di dominio; sul banco a 4 domande si risponde solo da tastiera; il timeout scaduto chiude la scheda come oggi.
- [ ] **C18 — `Esc` e messaggio con domanda aperta** (`AskCard.svelte`, `Composer.svelte`, `ComposerTray.svelte`)
  `Esc` riduce la scheda a una riga nel vassoio ("L'agente ha una domanda · Rispondi") e ridà il composer con la bozza; il clic sulla riga la riapre. Se l'utente invia un messaggio con la domanda aperta: risposta `Chat about this` e poi il messaggio come steer; se C16 esclude il canale: annullamento della domanda e poi il messaggio come prompt.
  **Accettazione:** test sulla funzione di decisione; sul banco la domanda ridotta resta rispondibile e l'invio di un messaggio non lascia richieste UI appese.

### Fase 5 — Composer

- [ ] **C19 — Editor a badge** (nuovo `ComposerEditor.svelte`, `src/lib/agent/composerDoc.ts`)
  `contenteditable` con badge non modificabili per `@file` e `/comando`; serializzazione verso il testo inviato (`@path`, virgolette con spazi, `/nome`), incollaggio come testo semplice, composizione IME, annulla nativo, `set_editor_text` di omp. Scorciatoie esistenti mantenute; aggiunto `Maiusc+Tab`. Rimossi cursore animato e `smooth-cursor.test.ts`.
  **Accettazione:** test di andata e ritorno su `composerDoc.ts` (percorsi con spazi, NBSP, a capo, badge adiacenti); `Invio` durante una composizione IME non invia.
- [ ] **C20 — Tendine `@` e `/`** (`fileMentionController.svelte.ts`, `FileMentionPalette.svelte`, `CommandPalette.svelte`, `commands.ts`)
  Punteggio attuale dei file (attivo, aperti, toccati nel transcript), ancoraggio sul rettangolo del `Range`, sezioni Recenti/File del progetto, lettere evidenziate. `/` solo a inizio messaggio; Comandi poi Skill; i comandi immediati si eseguono, gli altri diventano badge con striscia descrizione e argomenti sopra l'editor.
  **Accettazione:** `file-mention.test.ts` aggiornato al nuovo ancoraggio; una skill scelta dalla tendina arriva a omp come `/skill:nome` più argomenti.
- [ ] **C21 — Barra del composer** (`Composer.svelte`, `wire.ts`)
  Allegati, `@`, ruolo (con "modello · thinking" di ogni ruolo), modello (ricerca, gruppi per provider, icone immagini/ragionamento, finestra), thinking a barre, anello di contesto con pannello (totale reale, stima della bozza, "Compatta ora"), Invio/Stop con scelta steer/follow-up. Avviso quando il modello non legge immagini. Estensione di `ModelInfo` con capacità lette da `get_available_models`.
  **Accettazione:** ogni menu si apre verso l'alto, si chiude con `Esc` e clic fuori; lo split steer/follow-up e `Alt+Enter` si comportano come in v1.
- [ ] **C22 — Coda nativa di omp** (`session.svelte.ts`, `ComposerTray.svelte`, `QueueChips.svelte`)
  La coda e' di omp: i chip arrivano da `get_state.queuedMessages` e dall'evento `queue_update`. Modificabili (tornano nel composer con le immagini), eliminabili e promuovibili (`remove_queued_message`, `promote_queued_message`); `Alt+↑` a composer vuoto richiama l'ultimo. Stop invia `abort_and_restore_queue` e rimette nell'editor l'input ritirato. Lo split steer/follow-up e `Alt+Enter` restano la scelta all'invio. Rimossi coda locale, pausa/«Invia ora» e i moduli `localFollowUpQueue.ts`/`followUpDispatcher.ts`.
  **Accettazione:** test puri su `queueRestore.ts` (chip, ripristino accanto alla bozza, composizione dei ritirati); sul banco un chip modificato torna nell'editor e uno Stop recupera la coda.
- [ ] **C23 — Allegati non immagine** (`src-tauri/src/…` nuovo comando `stage_chat_attachment`, capability ACL, `images.ts`)
  Scrittura dei byte in `%LOCALAPPDATA%/omp-studio/attachments/<sessione>/` con nome sanificato e limite di dimensione; il messaggio inviato cita il percorso assoluto. Miniature: immagine, video (poster e durata da `<video>`), scheda file (estensione, dimensione, token stimati). Trascinamento sull'intera colonna chat con sovrapposizione "Rilascia per allegare", incolla da appunti. Pulizia della cartella con l'eliminazione della sessione.
  **Accettazione:** test Rust su nome sanificato, confinamento del percorso e limite; `acl-coverage.test.ts` verde; un PDF allegato viene letto dall'agente tramite il percorso.
- [ ] **C24 — Suggerimenti e stato vuoto** (`SuggestionChips.svelte`, `Transcript.svelte`)
  Pillole sopra il composer quando l'agente è fermo, `Alt+1…6` mantenuti; stato vuoto "Nuova sessione. Scrivi un messaggio, usa @ per citare un file o / per i comandi."
  **Accettazione:** suggerimenti dinamici e statici compaiono e spariscono con lo stato dell'agente.

### Fase 6 — Resto della chat, qualità, rilascio

- [ ] **C25 — Righe di sistema e card** (`NoticeRow`, `NoticeGroup`, `SystemChip`, `CompactionRow`, `RetryRow`, `TtsrRow`, `LaneLandingCard`, `AlertBanner` quota, `CodeBlock`, `Markdown`, `ImageModal`, `Chat.svelte`)
  Ridisegno nel linguaggio v2; tipografia 15/28 px; blocchi di codice con intestazione della lingua; scorrimento morbido verso il fondo (inseguimento proporzionale, rotella verso l'alto sblocca) unito agli osservatori attuali; pulsante "In fondo".
  **Accettazione:** nessun componente della chat usa ancora stili v1; la finestra da 300 voci e "Carica precedenti" mantengono la posizione.
- [ ] **C26 — Temi, accessibilità e movimento ridotto**
  Prova di ogni componente v2 su almeno due temi scuri e due chiari; contrasto AA del testo a riposo; tastiera e lettore di schermo su vassoio, scheda domanda e tendine; `prefers-reduced-motion` e animazioni disattivate.
  **Accettazione:** checklist firmata nel registro di questo piano.
- [ ] **C27 — Prestazioni**
  Banco con 1.000 voci, 30 chiamate parallele, 5 subagenti e stream a 45 token/s: nessun frame oltre 50 ms nel profilo; `filter: blur` solo sulle unità in animazione, resa statica dopo la conclusione; misure con `perfMark`.
  **Accettazione:** profilo registrato prima/dopo nel registro di questo piano.
- [ ] **C28 — Documentazione** (`ARCHITECTURE.md`, `DESIGN.md`, `SHORTCUTS.md`, `PRODUCT.md`)
  Descrivere il comportamento osservato; `SHORTCUTS.md` con `Maiusc+Tab`, `Alt+↑`, `Esc` sulla domanda; rimuovere i riferimenti a componenti eliminati.
  **Accettazione:** nessun riferimento a `StreamTail`, cursore animato, `SubagentPanel`, `TodoStrip`, `SubagentBar`.
- [ ] **C29 — Candidate e stabile 2.0.0**
  `2.0.0-rc.1` con la matrice finale obbligatoria e prova d'uso reale; promozione a `2.0.0` con gli stessi artefatti.
  **Accettazione:** installer pubblicati e verificati come da `AGENTS.md`.

```mermaid
graph LR
  C01 --> C02 --> C03 --> C04
  C04 --> C05 --> C06 --> C07 --> C08
  C08 --> C09 --> C10 --> C11
  C11 --> C12 --> C13 --> C14
  C14 --> C15 --> C16 --> C17 --> C18
  C18 --> C19 --> C20 --> C21 --> C22 --> C23 --> C24
  C24 --> C25 --> C26 --> C27 --> C28 --> C29
```

---

## Piano Controllo remoto — Gate R44

**Stato:** in corso (2026-10-14): fatti R1-R7, R9 e R10; restano le prove di rete di R0 dal PC di lavoro e dal telefono, R8, R11 e la parte di R12 legata al primo cambio di protocollo. Attua il Gate R44 di `DECISIONS.md`. Il repository contiene solo codice e guida generici: indirizzi, domini e configurazione di un'installazione concreta restano fuori (per lo sviluppo, negli appunti locali di `ricerca/`).

### Metodo

- Un solo step attivo alla volta; ogni step chiude con il proprio test comportamentale e, lato Studio, con `npm run check`, `npm test` e `cargo test`; lato relay con `bun test` e `bun run check` in `relay/`.
- Il binario desktop non si avvia (`AGENTS.md`): Studio si prova con `npm run dev` e con i test, il relay in locale e poi sul server di chi sviluppa.
- Nessun indirizzo predefinito nel codice, nei test o nella documentazione: gli esempi usano `localhost` o `relay.example.com`.

### Fase 0 — Relay di base e prova di rete

- [ ] **R0 — Relay di base, installazione e prova di rete** (`relay/`)
  Servizio Bun con `/healthz` e pagina `/diag` (WebSocket con battito ed eco, aperta solo con `RELAY_ADMIN_TOKEN`), Dockerfile, `compose.example.yml` sulla rete del reverse proxy senza porte pubblicate, guida d'installazione su un proprio server. Prove sul server di chi sviluppa: WebSocket aperta 30 minuti dal browser del Mac, del PC di lavoro (rete aziendale) e del telefono; raggiungibilità HTTPS diretta dal PC di lavoro, senza proxy, come farà il bridge Rust.
  **Accettazione:** `bun test` copre token mancante, errato, in ritardo e valido; gli esiti delle prove di rete sono annotati qui, senza indirizzi.
  **Esiti (2026-10-13):** relay installato su un VPS dietro Nginx Proxy Manager, nome in solo DNS. Dal Mac su rete domestica: HTTPS e CSP corretti, token errato chiuso con 4401, WebSocket tenuta 31 minuti senza cadute (74 battiti, RTT medio 64 ms, massimo 347 ms). Da fare: PC di lavoro (browser 30 minuti e `curl.exe` diretto) e telefono.

### Fase 1 — Fondamenta

- [x] **R1 — Abbinamento e ruoli** (`relay/`)
  Dispositivi e macchine, codici monouso a scadenza con tentativi limitati, sessioni in cookie, credenziali delle macchine legate all'`hostId`, revoca, ultimo stato per macchina, instradamento dei comandi con esito, SQLite su volume.
  **Accettazione:** una credenziale di macchina non manda comandi e non legge un'altra macchina; un codice usato o scaduto è rifiutato; l'ultimo stato sopravvive al riavvio del container.
  **Esito (2026-10-13):** `relay/src/` (store SQLite, API, socket, limiti); 52 test in `relay/test/`, compresi i sei casi della revisione di sicurezza (`hardening.test.ts`: socket pre-`hello` chiusi alla rotazione, codici di un dispositivo revocato, abbinamenti concorrenti, riconnessioni legittime mai bloccate da tentativi anonimi, ID di instradamento del relay, tetti a socket, comandi e codici).
- [x] **R2 — Bridge Rust e impostazioni** (`src-tauri/src/remote/`, Impostazioni)
  Interruttore, URL del relay senza valore predefinito, nome della macchina, abbinamento con codice, credenziale fuori da `settings.json`; connessione TLS, battito, riconnessione con attesa crescente e casuale, coda limitata; indicatore di collegamento.
  **Accettazione:** con l'interruttore spento non parte nessuna connessione; dopo una caduta di rete Studio si ricollega da solo.
  **Esito (2026-10-13):** test in-process con un relay locale (Bearer, `hello`, pong, comando consegnato una volta, stato rimandato dopo la riconnessione, 401 alla stretta → `revoked`, watchdog col solo traffico in uscita, abbinamento in volo che non riaccende dopo lo spegnimento, avvio fuori da un runtime Tokio); `clippy -D warnings` pulito. Proxy HTTP espliciti in uscita non gestiti.
- [x] **R3 — Protocollo condiviso** (`relay/src/protocol.ts`, alias `$remote-protocol` in Studio, import relativo nella PWA)
  Frame, negoziazione della versione con la gamma `MIN_HOST_PROTOCOL_VERSION`..`PROTOCOL.version`, istantanea completa numerata dello stato, comandi con esito, `/healthz` con versione e protocollo.
  **Accettazione:** test su versioni fuori gamma, istantanee vecchie scartate, comandi senza funzione negoziata.
- [ ] **R12 — Immagine pubblicata e aggiornamenti del relay** (`.github/workflows/`, `relay/Dockerfile`, `compose.example.yml`, updater di Studio) — *in parte*
  Workflow che costruisce e pubblica l'immagine multi-architettura sul registro dei pacchetti GitHub (`X.Y.Z` e `latest` ai tag stabili, `nightly` dal ramo principale quando cambia `relay/`), versione passata come argomento di build. `compose.example.yml` usa l'immagine; la guida spiega l'aggiornamento e la costruzione dai sorgenti. Manifest delle release (stabile e `nightly.json`) con il protocollo richiesto; il modal d'aggiornamento di Studio avvisa se il relay collegato non lo copre.
  **Accettazione:** un tag di prova pubblica l'immagine con la versione giusta in `/healthz`; con un relay simulato più vecchio il modal mostra l'avviso e il comando per aggiornarlo.
  **Fatto:** `relay-image.yml` (prova dell'immagine amd64 su `/healthz` prima della pubblicazione), Dockerfile multi-stadio con la PWA e la versione, `compose.example.yml` con immagine e volume, guida bilingue, versione e gamma del relay in `/healthz`, Studio e PWA. Prima pubblicazione il 2026-10-14 dal commit `85f61c3`: `nightly` per amd64 e arm64, pacchetto pubblico (pull anonimo verificato). **Manca:** protocollo richiesto nei manifest delle release e avviso nel modal d'aggiornamento, che servono solo dal primo cambio di versione del protocollo.

### Fase 2 — Quadro e comandi

- [x] **R4 — Proiezione in sola lettura** (`src/lib/remote/`, PWA)
  Progetti, stato di agenti e corsie, richieste di attenzione, code con programmazione, quote, costruiti dagli store esistenti come per la Companion. PWA: macchine, progetti per macchina, code, quote; ogni elemento porta il nome della macchina.
- [x] **R5 — Comandi**
  Rispondere alle domande (`promptBus`, vale la prima risposta), avviare un task, creare, modificare, programmare ed eliminare task, interrompere, scrivere alla sessione; registro delle azioni remote in Studio.
  **Accettazione:** una domanda risposta dal telefono si chiude anche in Studio e nella Companion.
  **Esito (2026-10-14):** `respond_ui` (solo sulla richiesta esatta), `run_task`, azioni di quota; `create_task`/`update_task`/`delete_task`/`move_task` (funzione `task_edit`, prompt fino a 20.000 caratteri, orari validati, reset risolto come nel menu dell'orologio, spostamento fra i soli task in coda); `abort` e `send_prompt` (funzione `session_control`: ad agente fermo un turno, mentre lavora `steer` o `follow_up` come il composer; Principale risolta in modo canonico, corsie del Laboratorio mai aperte senza la loro configurazione). Validazioni comuni in `handleRemoteCommand`, rifiuti con codice (`RemoteCommandFailure`), avviso locale col nome del dispositivo. Prove: test con contesti iniettati e PWA contro una macchina simulata.
- [x] **R6 — Chat dal vivo**
  Flusso degli eventi della sessione seguita e storico con `get_messages_page`.
  **Esito (2026-10-14):** funzione `chat`. Il relay tiene le iscrizioni per socket (al massimo 4 corsie), manda alla macchina `chat_watch` con l'elenco aggregato e inoltra `chat_event` solo a chi segue quella corsia. Studio emette `message`/`delta`/`reset` solo per le corsie seguite (costo nullo senza osservatori, delta accorpati a ~150 ms), storico a pagine con identita' stabili e tetto di 200 KB per pagina; Rust spezza i delta per stare sotto i 512 KB del frame. La PWA ricarica lo storico dopo ogni riconnessione e mostra un sottoinsieme sicuro di markdown. Le corsie su terminale rispondono `unsupported`. Prova: PWA con storico, streaming, invio e Stop contro una macchina simulata.
- [x] **R7 — Aprire e creare progetti**
  Elenco delle cartelle sotto la radice dei progetti; creazione con il flusso esistente di `github/repos.rs` (cartella + `git init`, repo GitHub facoltativo).
  **Esito (2026-10-14):** funzione `projects`. Apertura solo di figli diretti della radice, verificati prima sul testo e poi sul filesystem reale in Rust (`project_canonicalize_child_dir`: cartella esistente, symlink e junction risolti); nomi validati (separatori, `..`, nomi riservati di Windows); GitHub facoltativo se disponibile sulla macchina.

### Fase 3 — Artefatti, notifiche, Studio come client

- [ ] **R8 — Artefatti**
  Diagrammi; anteprime `studio_preview` e prototipi del Laboratorio sull'origine separata, con token a scadenza. Browser Live resta fuori da questo piano.
- [x] **R9 — Notifiche Web Push** (VAPID)
  Domande dell'agente, fine lavoro, blocco di quota; il testo nomina sempre la macchina.
  **Esito (2026-10-14):** chiavi VAPID generate al primo avvio e salvate in SQLite, cifratura RFC 8291 verificata sul vettore della specifica, firma RFC 8292. Eventi ricavati dalle istantanee che il relay riceve gia' (nessun avviso al riavvio), anti-ripetizione per richiesta, limite per dispositivo, niente invio ai dispositivi con la PWA aperta e visibile. Destinazioni ammesse solo verso i servizi push dei browser, senza redirect. Il clic sulla notifica porta alla macchina e al progetto. Consegna reale da provare sul telefono.
- [x] **R10 — «Altre macchine» in Studio (L1)**
  Finestra senza capability che carica l'URL del relay configurato, con navigazione bloccata a quell'origine.
  **Accettazione:** un test ACL fallisce se quella finestra riceve un permesso.
  **Esito (2026-10-14):** finestra `remote-machines` da Impostazioni > Controllo remoto e dal menu del chip; link esterni nel browser di sistema, altri schemi bloccati. Il test ACL legge tutte le capability e fallisce se una si applica all'etichetta (provato aggiungendola a `default.json`). Da provare sull'app reale: apertura, primo abbinamento, geometria ricordata.
- [ ] **R11 — Collaudo e documentazione**
  Matrice con due macchine, telefono e browser; `PRODUCT.md`, `ARCHITECTURE.md`, guida del relay in italiano e in inglese, changelog bilingue.

---

## Piano Laboratorio con brief — Gate R47

**Stato:** codice LB01–LB06 implementato il 2026-10-28; consegna Nightly richiesta senza suite di test. Le caselle restano aperte perché includono le prove di accettazione, non eseguite: non attestano codice mancante. LB07 non è dichiarato superato.
**Fonte di verità:** [requisiti/laboratorio.md](requisiti/laboratorio.md), R-LAB-01…08.
**Motivazione e impatto sui Gate precedenti:** Gate R47 in [DECISIONS.md](DECISIONS.md).

### Metodo

- Gli step elencano dipendenze reali; nessuna spunta si eredita dai Gate R24/R30. Chiudere uno step solo con la prova del comportamento e aggiornare il registro con l'evidenza.
- Riutilizzare il Piano del Gate R36, senza cambiare il comportamento delle chat non Lab. L'agente del prototipo acquisisce il proprio contesto; la Principale non è un prerequisito.
- Conservare confinamento del Lab, browser limitato all'anteprima, dati simulati, annotazioni e consegna esistenti. Nessuna scrittura o navigazione sull'app reale per le prove.
- Per questa Nightly l'utente ha esplicitamente escluso l'esecuzione dei test: non avviare suite locali né il completamento cloud che esegue `cargo test`. Pubblicare con `npm run nightly -- --no-cloud`; documentare compilazione e osservazioni limitate senza attribuire loro il valore di collaudo completo.

### Step operativi

- [ ] **LB01 — Identità e ricognizione del progetto** (R-LAB-01, R-LAB-07)
  In `rpc_open_lab`, preflight e contesto editor separare percorso ospite e workspace, comunicare il percorso reale senza segnaposto, fornire istruzioni di ricognizione mirata prima della costruzione. Leggere i documenti disponibili e i sorgenti della superficie, segnalando lacune invece di inventare il dominio.
  **Prova:** progetto senza storico, percorso con spazi e riferimento a un file ospite; l'agente individua il file e la superficie corretti. Verifica mirata del segnaposto irrisolto; prima parte dello scenario GestioneFlotta.

- [ ] **LB02 — Piano obbligatorio e guardia condivisa con il Lab** (R-LAB-02, R-LAB-08; dopo LB01)
  Abilitare nel Lab l'integrazione del Piano già esistente e il formato a sei sezioni del brief. Consentire la scrittura del documento di pianificazione senza aprire scritture applicative, shell o percorsi esterni. L'approvazione proviene dalla revisione del Piano, non da un file creato dall'agente. Verificare composizione degli hook e confinamento ereditato dai sottoagenti.
  **Prova:** scritture in sorgenti, configurazione e HTML negate prima dell'approvazione, anche delegate; «Chiedi modifiche» mantiene il blocco; approvazione esplicita lo rimuove solo per il workspace corretto.

- [ ] **LB03 — Persistenza del brief e ciclo di vita dell'approvazione** (R-LAB-01, R-LAB-02, R-LAB-08; dopo LB02)
  Salvare `.lab/brief.md` all'approvazione e includerlo nelle revisioni Git interne nonostante l'esclusione attuale di `.lab/`, mantenendo esclusi i file transitori. Gestire aggiornamenti successivi del brief e ripresa di una revisione pendente senza perdere la guardia. Prima del cutover definire e documentare l'ingresso nel nuovo flusso dei prototipi già esistenti senza brief, senza presumere un'approvazione mai avvenuta. Rendere il brief disponibile alla consegna con la revisione del prototipo.
  **Prova:** approvare, costruire, chiudere e riaprire; la revisione contiene il brief approvato. Riaprire durante la revisione non sblocca le scritture. Aggiornamento successivo versionato senza nuovo blocco automatico; consegna con brief e revisione coerenti.

- [ ] **LB04 — Revisione e due strade di esecuzione** (R-LAB-02, R-LAB-03; dopo LB02–LB03)
  Adattare card, sezioni, commenti e outline del Piano al brief Lab. Proporre soltanto «Compatta e continua», preselezionata, e «Continua così com'è»; conservare sessione, workspace e riferimenti necessari alla costruzione. Aggiornare i testi italiani e inglesi secondo il design system esistente.
  **Prova:** usare commenti e richiesta di modifica, poi eseguire entrambe le strade; nessuna nuova sessione o corsia, contesto utile conservato e normale revisione del Piano non Lab invariata.

- [ ] **LB05 — Intervista adattiva, screenshot e bozze** (R-LAB-04, R-LAB-08; dopo LB04)
  Guidare la ricognizione e l'intervista tramite gli strumenti esistenti. Chiedere lo screenshot manuale se manca per una superficie visiva, consentendo di proseguire senza e dichiarando il limite nel brief. Le bozze libere ricavano il brief dall'intervista senza ricercare un progetto inesistente.
  **Prova:** richiesta ambigua e richiesta già completa, con screenshot, senza screenshot e con rinuncia; bozza libera che passa dalla stessa approvazione senza accesso a un repository ospite.

- [ ] **LB06 — Ricette e autori delle varianti** (R-LAB-05, R-LAB-06; dopo LB04)
  Fornire le quattro ricette testuali del registro come istruzioni del runtime ufficiale; integrarle nel brief e nell'intervista. Per le varianti assegnare un autore distinto a ciascuna, dati e funzioni comuni, file separati e integrazione del Lab con selettore visibile. Nessun catalogo di codice precostruito.
  **Prova:** esercitare il contratto di ciascuna ricetta. Per tre varianti osservare tre autori, dati coincidenti, differenze sugli assi approvati, selettore utilizzabile e scritture ospiti negate anche ai delegati.

- [ ] **LB07 — Accettazione del caso reale e chiusura del Gate** (R-LAB-01…08; dopo LB01–LB06)
  Eseguire gli scenari del registro sul percorso completo: progetto mai aperto in Studio → nuovo prototipo → richiesta sul calendario della dashboard → ricognizione → intervista → revisione/correzione → approvazione → costruzione → confronto delle varianti. Osservare terminologia e funzioni del progetto nel risultato, non un calendario generico. Eseguire anche il percorso bozza libera.
  **Verifica:** prove comportamentali mirate di guardia, ripresa, contesto e varianti; `npm run check`, `npm test`, `npm run check:commands` e controlli Rust se coinvolto. Smoke della superficie in Vite nel browser, senza avviare una seconda istanza desktop. Registrare separatamente eventuali limiti della prova con runtime reale; non dichiarare completato uno scenario non esercitato. Aggiornare registro, documenti utente, piano e changelog bilingue con gli ID interessati soltanto per le funzionalità effettivamente consegnate.

**Chiusura del Gate:** tutti gli scenari R-LAB-01…08 hanno una prova registrata; nessun requisito è dato per soddisfatto dalla sola esistenza di un tool, di un campo o di una variabile d'ambiente. Le modifiche dell'utente e gli altri lavori parcheggiati restano preservati.

---

## Piano Studio Remote mobile — Gate R48

**Stato:** codice di RM01–RM13 scritto il 2026-11-01 in un unico passaggio, senza test nuovi né prove nel browser, per scelta esplicita dell'utente («non fare test»); per la Nightly del 2026-11-02 sono passati i controlli di tipo e le suite esistenti di Studio, Rust e relay. Le caselle restano aperte: comprendono le prove di accettazione, non eseguite. RM14 resta da fare per gli scenari; documenti utente e changelog sono aggiornati. Attua il Gate R48 di `DECISIONS.md`.
**Fonte di verità:** [requisiti/remote-mobile.md](requisiti/remote-mobile.md), R-REM-01…16.
**Anteprima di riferimento:** [requisiti/remote-mobile-anteprima.html](requisiti/remote-mobile-anteprima.html); i riferimenti «anteprima: …» indicano le funzioni del file che mostrano il comportamento. Dati e comandi del file sono simulati e non vanno copiati: si implementa in Svelte 5 con i componenti di `relay/web` e `#lib`.

### Metodo

- Un passo attivo alla volta, nell'ordine delle dipendenze; ogni passo chiude con la propria prova comportamentale. Lato Studio `npm run check` e `npm test`; lato relay e PWA `bun test`, `bun run check` e `bun run check:web` in `relay/`; `cargo check` solo se cambia `src-tauri/`.
- Il binario desktop non si avvia (`AGENTS.md`). La PWA si prova con `bun run dev:web` e un relay locale; le macchine si simulano con il client di prova del relay (`relay/test/`). Le prove con Studio reale come macchina sono indicate come «prova con l'utente» e si svolgono sulla Nightly.
- Nuove funzioni del protocollo dichiarate nel `hello` (`COMMAND_FEATURE`), senza alzare `PROTOCOL.version`; la PWA nasconde i controlli non supportati da una macchina.
- Cutover pulito: i componenti rimossi dal registro si cancellano con i loro testi, stili e test; niente alias o viste nascoste. I componenti condivisi (`RoleMenu`, `ModelPickerList`, `ReasoningSlider`, `ThinkingMeter`, `ProviderLogo`, `ComposerEditor`, `AttachmentThumb`) si riusano, non si duplicano.
- Ogni passo aggiorna la «Mappa dell'implementazione» del registro con file e funzioni.

### Fase 1 — Contratto e macchina (Studio, `relay/src/protocol.ts`)

- [ ] **RM01 — Progetti e corsie per la nuova vista** (R-REM-02, R-REM-03, R-REM-05, R-REM-08)
  `src/lib/remote/projection.svelte.ts` pubblica i progetti nell'ordine di `projectOrder.list` (oggi `projectStore.projects`). Verificare che ogni `RemoteLane` porti stato, tipo (Principale, worktree, Lab), provider, modello, ruolo e ragionamento (`RemoteAgent`), conteggi di subagenti e job (`RemoteLane.session`), e che le quote portino `account`. Nessun nuovo dato se già presente: solo test.
  **Prova:** `test/remote-projection.test.ts` copre ordine dei progetti, corsie Lab, provider per corsia e quote con account.

- [ ] **RM02 — Lavori in coda completi** (R-REM-11, R-REM-12)
  Nuova funzione `task_options`. `RemoteTask` aggiunge `role`, `modelSelector`, `thinkingLevel`, `directives` (id, nome, tag) e `images` (conteggio e miniature di pochi KB, come `imagePreviews` della chat). Il testo nell'istantanea resta un'anteprima; il nuovo comando `get_task` restituisce testo completo (fino a 20.000 caratteri) e immagini su richiesta, entro il tetto di 384 KiB già usato da `get_artifact`. `create_task` e `update_task` accettano `options` e immagini tramite riferimenti a `stage_attachment`; `src/lib/remote/taskCommands.ts` usa `taskStore.updateTask` preservando `prewalk`, `includeEditorContext`, `manualStartOnly` e le opzioni non inviate. Le direttive si salvano come istantanee del catalogo, come fa il TaskEditor.
  **Prova:** `test/remote-task-commands.test.ts`: testo di 15.000 caratteri modificato senza troncamento; aggiornamento di ruolo e direttive che conserva prewalk e immagini; immagine aggiunta e tolta; validazioni invariate. `relay/test/remote.test.ts`: una macchina senza `task_options` non riceve i nuovi comandi.

- [ ] **RM03 — Catalogo delle direttive** (R-REM-09, R-REM-12; dopo RM02)
  Il catalogo di `settingsStore.taskDirectives`, escluse le nascoste, entra in `RemoteComposerCatalog` con id, nome, descrizione e tag, dietro `task_options`.
  **Prova:** test del catalogo con direttive di fabbrica e dell'utente; direttiva nascosta assente.

- [ ] **RM04 — Avvio con destinazione e conferme dal telefono** (R-REM-09, R-REM-10, R-REM-12)
  Nuova funzione `dispatch_confirm`. `run_task` accetta `destination: 'auto' | 'new_lane'`, inoltrata a `handleRunTask` (`newLane`). `create_task` accetta `start: { destination }` per creare e avviare con un solo comando (Avvia ora di Nuovo lavoro). Le conferme oggi aperte solo come dialoghi desktop (`laneDispatchPrompt` in modalità `concurrency`, `laneProfilePrompt` con i file candidati) diventano conferme in sospeso pubblicate in `RemoteProject.dispatchConfirmations` (id, lavoro, tipo, rami attivi con modello, file con categoria e dimensione); il comando `respond_dispatch` le risolve con `confirmLaneDispatch`, `confirmLaneProfile` o annullamento. Una sola fonte di verità: rispondere su una superficie chiude il dialogo sull'altra. `commands.ts` restituisce l'id della conferma invece di rifiutare con «Conferma richiesta sulla macchina».
  **Prova:** `test/remote-commands.test.ts`: avvio in worktree con soglia superata → conferma pubblicata → risposta → avvio; annullo → nessun worktree; consenso ai file registrato nel profilo come dal dialogo desktop. Prova con l'utente sulla Nightly, con i dialoghi desktop aperti.

### Fase 2 — Struttura della PWA (`relay/web/src`)

- [ ] **RM05 — Pagina iniziale, foglio Macchine e rimozioni** (R-REM-01, R-REM-02, R-REM-16; dopo RM01)
  Nuova pagina iniziale (anteprima: `homeHTML`, `rowHTML`) con selettore della macchina e indicazione delle richieste altrove; foglio Macchine con elenco macchine, apri/crea progetto (`ProjectSheet`) e impostazioni (`SettingsSheet`). Ordinamento e contenuto della riga in funzioni pure testate (rivedere `projectSort.ts`). Rimuovere `Dashboard`, `InboxView`, `SessionRow`, `MiniMachine`, `FleetOverview`, `HostSection`, `ProjectCard`, la scheda `HistoryView` e `OperationalDetails`, con testi e stili; aggiornare `relay/web/test/logic.test.ts`.
  **Prova:** test dell'ordinamento richieste → al lavoro → fermi con ordine di Studio, dell'indicazione multi-macchina e della riga; build e `check:web` senza riferimenti ai componenti rimossi.

- [ ] **RM06 — Espansione del progetto e navigazione** (R-REM-03, R-REM-04, R-REM-15; dopo RM05)
  Funzione pura per la destinazione del tocco: richiesta unica, ramo unico senza coda, espansione (anteprima: `openProject`). Espansione con rami (Principale, worktree, Lab), coda (dopo RM12), Nuovo lavoro, Storico (anteprima: `expandHTML`). In `navigation.svelte.ts` chat e anteprima diventano voci della cronologia del browser: il gesto indietro chiude prima l'anteprima, poi la chat, e l'espansione resta com'era. Storico per progetto con `HistoryChatView` e la ricerca di `HistoryView`.
  **Prova:** test dei tre casi di apertura e della pila di navigazione; prova in browser a 390×844.

- [ ] **RM07 — Cornice della chat** (R-REM-04, R-REM-05, R-REM-13; dopo RM06)
  Intestazione su una riga (×, progetto, ramo ▾, `⋯`; anteprima: `barHTML`) e menu con Nuovo lavoro, Cambia ramo, Storico, Quote, Contesto e compattazione (`ContextControl` spostato). Riga dei passaggi compressi con subagenti e job; richiamo «Domanda in attesa» adattato; avviso sovrapposto per richieste altrove; stati «Ramo chiuso · sola lettura» con Vai a Principale e «Progetto chiuso su Studio» con Riapri. Rimuovere `ComposerTray` e la nuova sessione.
  **Prova:** transcript ≥ 700 px a 390×844 e ≥ 520 px a 375×667; chiusura del ramo e del progetto dal client di prova; arrivo di una richiesta altrove senza perdita di bozza o scorrimento.

- [ ] **RM08 — Composer compatto** (R-REM-06; dopo RM07)
  Il `Composer` esistente mostra a riposo solo allegati, campo e invio; al focus i chip ruolo e modello già presenti, con il pannello mobile di elenco, ragionamento e ricerca in basso, e «In coda | Reindirizza» con In coda predefinito (anteprima: `composerHTML`). Estrarre i due chip in un componente condiviso da chat e Nuovo lavoro, senza duplicare `RoleMenu` e `ModelPickerList`. Il chip modello mostra `ThinkingMeter` senza testo.
  **Prova:** altezza a riposo ≤ 64 px; cambio di ruolo, modello e ragionamento con i comandi `set_lane_*`; messaggio durante il lavoro inviato come `follow_up` salvo scelta Reindirizza.

- [ ] **RM09 — Quote** (R-REM-08; dopo RM05)
  Striscia dei provider in uso, ricavati dai provider delle corsie attive, e foglio di tutti i provider con account, finestre, azzeramento, uso per progetto, «Non in uso» e Aggiorna; percentuali nelle righe dei progetti (anteprima: `quotaHeader`, `quotaDetailHTML`). Soglie e `ProviderLogo` di Studio; `QuotaCard` sostituito.
  **Prova:** test della selezione dei provider in uso; foglio con un provider configurato e inattivo.

- [ ] **RM10 — Anteprime** (R-REM-07; dopo RM07)
  `PreviewSurface` a schermo intero con ‹ sul telefono e affiancata da 1024 px, con allargamento; stato conservato al ritorno (anteprima: `previewHTML`, `chatScreen`).
  **Prova:** in browser con un prototipo HTML del client di prova; ritorno con gesto indietro.

- [ ] **RM11 — Pannello Nuovo lavoro** (R-REM-09, R-REM-10; dopo RM02–RM04, RM08)
  Pannello che sostituisce `NewChatModal` e `NewTaskModal` (anteprima: `nwRender`): testo, immagini (staging di `remoteAttachments`), Direttive · N, Progetto e Nuovo worktree al 50%, riga ruolo | modello, spiegazione della destinazione con le regole di `queueDispatch.ts` applicate ai dati pubblicati, Metti in coda con programmazione e Avvia ora (`create_task` con `start`). Fogli di conferma per soglia agenti e file locali (`respond_dispatch`; anteprima: viste `concurrency`, `consent`). Accesso dalla pagina iniziale, dall'espansione e dal menu della chat. Rimuovere `NewChatModal`, `NewTaskModal` e i testi non più usati.
  **Prova:** test puro della spiegazione della destinazione; in browser: avvio in Principale, in worktree con entrambe le conferme, messa in coda al reset con ruolo, modello, direttive e immagine.

- [ ] **RM12 — Coda nel progetto e modifica** (R-REM-11, R-REM-12; dopo RM11)
  Sezione «Coda · N» nell'espansione (anteprima: `taskRowHTML`); il tocco carica il lavoro con `get_task` e apre il pannello come «Lavoro in coda» con Salva, Avvia ora e menu Programmazione, Sposta su/giù, Elimina con conferma (anteprima: `nwRender` con `n.edit`, azioni `taskSave`, `taskMove`, `taskDelete`). Rimuovere `TaskRow` e `TaskDetailModal`.
  **Prova:** in browser con il client di prova: modifica completa, riordino, eliminazione, avvio in worktree; test del salvataggio che non tronca il testo e conserva le opzioni di Studio.

- [ ] **RM13 — Schermi larghi, testi e accessibilità** (R-REM-14, R-REM-16; dopo RM05–RM12)
  Da 1024 px elenco a sinistra e chat a destra, stato vuoto «Scegli un progetto», anteprima affiancata (anteprima: `view`). Testi IT/EN in `i18n.ts` per ogni nuova stringa; tema di Studio chiaro e scuro; aree di tocco ≥ 44 px; fuoco visibile; `prefers-reduced-motion`; notifiche push che aprono progetto e ramo nella nuova navigazione.
  **Prova:** in browser a 320, 390, 768 e 1280 px, in chiaro e scuro; test di `notificationRouting.ts` aggiornato; una macchina simulata senza `task_options` e `dispatch_confirm` non mostra i relativi controlli.

### Fase 3 — Verifica e consegna

- [ ] **RM14 — Accettazione e documentazione** (R-REM-01…16; dopo RM01–RM13)
  Eseguire gli scenari di accettazione del registro con il client di prova e, con l'utente, con Studio reale sulla Nightly e su iPhone installato dalla schermata Home (tastiera, aree sicure, notifiche). Registrare data, scenario, esito e prova per ogni ID. Aggiornare `docs/ARCHITECTURE.md` §5.6 (sostituire «Fleet / Inbox» e «Lettura condivisa e dettagli operativi»), `docs/PRODUCT.md` dove descrive Remote e il changelog bilingue sotto `[Unreleased]` con gli ID e le voci `Removed` per le funzioni rimosse.
  **Verifica:** `npm run check`, `npm test`, `npm run check:commands`; in `relay/` `bun test`, `bun run check`, `bun run check:web`, `bun run build:web`.

**Chiusura del Gate:** ogni R-REM ha una prova registrata sul percorso reale; le funzioni rimosse non hanno residui di codice, testi o stili; i controlli che una macchina non supporta non compaiono.

---

## Piano Ask HTML — allineamento OMP 18.18.3

**Data:** 2026-11-09. **Stato:** implementazione completa autorizzata dall'utente (F8 in `docs/requisiti/ask.md`); codice scritto, test/build/smoke esplicitamente differiti alla build. Nessuna fase e' dichiarata verificata dalla sola implementazione; nessun commit o rilascio autorizzato.
**Registro:** `docs/requisiti/ask.md`, ASK-001…014. Scelte già confermate: modulo unico a sezioni (ASK-002), nessun invio automatico (ASK-003), risoluzione del blocco di risposta segnalato (ASK-004), piccole correzioni incluso setup 3 (ASK-005), «Aggiungi nota o immagine» per sezione (ASK-014). Screenshot del Laboratorio mantenuti (ASK-006 / R-LAB-04); consegna diretta nel risultato ask richiesta in ASK-013.

### Perimetro e principio di integrazione

- Contenuti, gruppi e campi decisi dall'agente tramite HTML; stile, sicurezza, controlli e ciclo di vita governati da Studio. Non è un motore per applicazioni HTML/JavaScript arbitrarie.
- Input standard `{ html }`, dati con i nomi e i tipi previsti dal runtime, risultati `details.answers[]`; niente tool parallelo con un nome diverso o secondo parser con semantica divergente.
- Chat principale, corsie, Laboratorio, Companion e Remote migrano insieme per i rispettivi percorsi già esistenti. Il terminale conserva il form nativo OMP, con la stessa policy di assenza auto-invio.
- Le prove statiche non dimostrano il successo del flusso dell'utente: «non riesco a rispondere» è il bug da risolvere, non una compatibilità da ridichiarare sulla fiducia.
- Tabella di cutover nel registro: note, immagini, delega esplicita, bozze, attenzione e storico mantenuti; vecchio wizard spostato nel modulo unico; auto-invio rimosso con conferma esplicita dell'utente. Nessun'altra rimozione approvata.

### ASKP00 — Provare il collegamento al runtime ufficiale

**Requisiti:** ASK-001, ASK-004, ASK-006, ASK-007, ASK-013.

- Prima scelta: estensione Studio per `ask` con riuso dei moduli upstream e richiesta/risposta dell'intero modulo sul canale `ctx.ui.editor`, già impiegato dalla revisione Piano. Il dettaglio della busta applicativa va definito dopo la prova, non dedotto dalla sola presenza del canale.
- Con un esperimento isolato sul binario stock verificare import effettivi del parser/dati form, precedenza della registrazione `ask`, schema esposto, consegna della richiesta completa, invio JSON con un allegato immagine nel risultato della stessa tool call e annullamento. Verificare che non venga generato un messaggio steer/follow-up o un elemento di coda. Distinguere il successo degli import in un checkout sorgente da quello nel binario distribuito.
- I wildcard export dei package non dimostrano un blocco ai percorsi annidati; resta da verificare il loader embedded. Lo stesso upstream prevede sostituzioni di tool con lo stesso nome, ma il flusso completo di Studio non è ancora provato.
- **Uscita:** prova riproducibile sul runtime reale, senza modificare l'exe installato o il profilo OMP dell'utente; nessun codice di prova entra nel prodotto. Non richiede una chiamata a pagamento per verificare gli import e il dialogo RPC.
- **Se la prova fallisce:** documentare esattamente l'anello mancante e la modifica RPC/export upstream necessaria. Le correzioni indipendenti restano attuabili, ma non dichiarare completo il nuovo ask con una demo o il ripiego seriale. Non scegliere un fork o la duplicazione del parser senza nuova decisione.

### ASKP01 — Contratto del modulo e ciclo di vita

**Requisiti:** ASK-001, ASK-004, ASK-007…011. **Dipendenza:** ASKP00.

- Definire un modulo di dominio condiviso per descrizione del form, valori, annotazioni e stato della richiesta; un solo percorso di validazione/consegna, non una nuova semantica per ciascuna finestra.
- Separare i valori nominati del form da note, immagini e azioni dell'utente. Nessun nome di campo riservato inserito nel JSON dell'agente; nessun cambio del valore di un campo numerico per trasportare una nota.
- Associare la richiesta a id, tool call, processo proprietario, progetto, corsia e sessione; accettare una risposta solo per quella richiesta ancora viva. Stati compilazione, invio, risolta, annullata e orfana distinguibili.
- Riusare `AgentSession`, `promptBus` e il percorso di risposta esistenti, eliminando dal percorso delle nuove chiamate la dipendenza da domande seriali o dal vecchio opt-in `set_ask_dialog`. I metodi generici di dialogo delle estensioni non vanno rimossi se ancora utilizzati.
- **Uscita:** contratto esercitabile attraverso l'interfaccia usata dai consumatori, con errori espliciti per risposta invalida, richiesta vecchia e processo terminato.

### ASKP02 — Nessun invio automatico, anche nel runtime

**Requisiti:** ASK-003, ASK-011.

- Applicare `ask.timeout: 0` negli overlay delle sessioni avviate da Studio che possono ricevere domande: GUI/corsie, PTY, Laboratorio e automazioni. Non modificare la configurazione globale.
- La policy deve sopravvivere alla riscrittura dell'overlay in `set_gui_overlay_prewalk` e agli altri cambi di configurazione della sessione.
- Togliere l'auto-cancel/auto-risposta della scheda alla scadenza: oggi `AskCard.svelte` chiama `cancelPendingUi(true)`. Non limitarsi a nascondere il conto alla rovescia.
- Distinguere la richiesta viva dalla pulizia di richieste orfane dopo la morte del processo. Conservare timeout tecnici di trasporto e controlli di disponibilità, che non autorizzano risposte.
- **Prova:** con scadenza breve e default globali contrari, lasciare il modulo inattivo oltre la vecchia scadenza; zero risposte o cancellazioni automatiche e agente ancora in attesa. Ripetere dopo un cambio prewalk e nei percorsi con overlay separati.

### ASKP03 — Modulo unico, sicuro e coerente con Studio

**Requisiti:** ASK-001, ASK-002, ASK-007, ASK-012. **Dipendenze:** ASKP01.

- Adattare `AskCard.svelte` o il suo modulo di presentazione ai campi eterogenei del form; sezioni tutte raggiungibili nello stesso modulo, senza obbligo di Avanti/Indietro. Preservare la vista vicino al composer, con corpo scorrevole ed espansione per richieste lunghe.
- Riutilizzare i controlli e i token di Studio; nessun inserimento libero di HTML nella WebView privilegiata, nessuno script/handler/action/stile arbitrario. Immagini e SVG attraverso un percorso controllato e compatibile con i client; non demandare ai client remoti l'accesso a file dell'host.
- Campi, valori iniziali, obbligatorietà e vincoli coerenti con il runtime. Default visibili non equivalgono a consenso; l'utente deve comunque inviare. Nessuna risposta inventata per soddisfare una validazione.
- Tastiera, focus, etichette, errori vicino ai campi, tema chiaro/scuro, IT/EN e movimento ridotto; Invio in textarea non conferma il modulo.
- **Prova:** form reale con scelte, checkbox, select, numero, testo, multilinea, spiegazione, immagine e diagramma; modifica del primo campo dopo l'ultimo; dati ricevuti dal runtime corretti e singolo invio deliberato.

### ASKP04 — Note, screenshot, bozze e delega esplicita

**Requisiti:** ASK-006, ASK-008, ASK-009, ASK-013, ASK-014; R-LAB-04. **Dipendenze:** ASKP01, ASKP03.

- Mantenere note e screenshot associati alla domanda/campo o sezione identificabile, con «Aggiungi nota o immagine» che apre l'area quando serve (scelta confermata); scelta da file, incolla, anteprima, rimozione e blocco invio durante preparazione.
- Preservare «Altro» dove previsto dalla semantica del form e «Decidi tu» esplicito dove già disponibile; la delega è un'azione distinta, non una risposta falsa a un campo obbligatorio.
- Conservare la bozza riducendo la scheda, cambiando progetto/corsia e tornando. Non promettere la ripresa di una richiesta su un nuovo processo dopo un riavvio.
- Portare dati e allegati attraverso una sola decisione autorevole di consegna. L'adattatore runtime restituisce un unico risultato ask con blocchi testo e immagine: il contratto `AgentToolResult` upstream lo supporta già. La busta UI trasporta dati, note e allegati validati/associati al proprietario senza mescolarli ai valori nominati del form.
- Non usare più `buildAskImageSteers` / `client.send({ type: 'steer', ... })` nel nuovo percorso delle risposte ask: oggi inviano il testo prima dell'immagine e spiegano il comportamento segnalato dall'utente. Nessuna risposta del solo testo se un allegato non è pronto, fallisce o non è supportato; errore esplicito e bozza conservata.
- **Prova:** screenshot del Laboratorio come blocco immagine nel risultato della stessa chiamata ask, associato alla domanda e disponibile all'agente prima della continuazione; zero steer, follow-up o elementi di coda creati dagli allegati. Note non confuse con valori/opzioni; annullamento, failure e risposte concorrenti senza invii nascosti, consegne parziali o duplicazioni.

### ASKP05 — Companion, Remote e risposte concorrenti

**Requisiti:** ASK-004, ASK-009, ASK-011; ATT-003, R-REM-05. **Dipendenze:** ASKP01…04.

- Aggiornare schema/serializzazione di `promptBus`, `sessionRegistry`, stato Companion e `CompanionAskBody`; portare il contratto nei comandi host Remote, `relay/src/protocol.ts` e `AttentionCard.svelte`.
- Riutilizzare regole di dominio e validazione; presentazioni adattate allo spazio desktop/mobile, senza riottenere uno schema domande diverso per ciascun client.
- Prima risposta valida accettata una volta per richiesta/processo; le altre superfici ricevono l'esito e non duplicano allegati o conferme. Un processo morto o una richiesta già risolta non può ricevere una risposta indirizzata alla nuova sessione.
- Preservare notifica, richiamo alla domanda, contesto progetto/corsia e bozze quando arriva una domanda altrove. Non cambiare la navigazione generale di Remote o Companion.
- **Prova:** invio concorrente tra GUI e Companion/Remote, annullamento da un'altra superficie, disconnessione prima e dopo consegna, richiesta orfana; un solo esito autorevole e nessuna perdita silenziosa dei dati.

### ASKP06 — Anteprima, storico e piccole correzioni collegate

**Requisiti:** ASK-005, ASK-010; ATT-003.

- Aggiornare `askStream.ts` / `AskStreamPreview.svelte` al nuovo input HTML: anteprima informativa finché il form non è completo e il runtime non apre la richiesta; nessuna interazione su markup parziale.
- Aggiornare `askResult.ts` / `AskTrace.svelte` a `details.answers[]`, preservando la lettura delle conversazioni legacy `questions/results`. Riepilogo con domande e risposte reali, note/allegati dove disponibili, distinzione tra invio esplicito e vecchio esito per timeout.
- Riallineare soglia setup 3 in `src-tauri/src/setup.rs` e riferimento al sorgente upstream spostato in `packages/tui/src/setup/setup-version.ts`. Verificare profili precedenti e correnti con fixture, senza cambiare profilo reale o attivare auto-update.
- Documentare i punti di compatibilità con la versione OMP e togliere soltanto codice/commenti resi realmente obsoleti dal cutover, senza cancellare dati o funzioni ancora usate.
- **Prova:** storico vecchio/nuovo dopo riapertura, anteprima durante streaming, profilo setup 2 pendente e 3 completo; nessuna credenziale o preferenza persa.

### ASKP07 — Accettazione, documentazione e rilascio separato

**Requisiti:** ASK-001…014; R-LAB-04, ATT-003, ATT-005, R-REM-05. **Dipendenze:** ASKP00…06.

- Eseguire gli scenari del registro sul percorso reale. Lo smoke browser via Vite prova UI e interazione; lo smoke RPC deve provare separatamente il runtime ufficiale; nessuna seconda istanza desktop di Studio.
- Test permanenti solo per comportamento, limiti, validazione, transizioni, concorrenza e preservazione dei dati; niente test sul testo sorgente, copie di oggetti o banali inoltri. Fixture isolate, nessuna scrittura al profilo utente.
- Controlli proporzionati ai moduli toccati: tipi frontend, test mirati, compilazione Rust se modificato, controlli relay se modificato. Il preflight completo appartiene al successivo rilascio autorizzato, non va ripetuto durante ogni passo.
- Registrare data, scenario, risultato e prova per requisito; aggiornare architettura, uso e changelog IT/EN dopo implementazione verificata. Nessun requisito è chiuso dal solo completamento di una casella.
- **Chiusura:** l'utente riesce a rispondere a un form completo, con screenshot quando necessari, e lo stesso agente riceve dati e immagini nel risultato di ask senza messaggi accodati dagli allegati; inattività e client concorrenti non causano invii; nessuna funzione mantenuta nel cutover è persa. Solo dopo si chiede separatamente cosa pubblicare.

**Aggiornamento 2026-11-09 (F8):** implementati adattatore sul builtin nativo, modulo e annotazioni, invio multimodale, bus owner/ack, superfici Companion/Remote, anteprima/storico e correzioni native. I passi di prova sopra restano criteri di accettazione da eseguire, non risultati acquisiti: su richiesta esplicita non sono eseguiti test, build, lint, typecheck o smoke prima della build. Dettaglio e mappa del codice nel registro ASK.

### Fuori scope

Nuove funzioni shell fuori contesto (`excludeFromContext`), comandi manutenzione `gc --strip`, cambi ai provider, delega o navigazione generale. I fix già forniti dal binario OMP non vanno reimplementati in Studio. Il piano non include bump, commit, push, pubblicazione o modifica del runtime installato.

---

## Piano 1.11 — correzioni della review prima della stabile

**Data:** 2026-11-09. **Stato:** da eseguire. Nessuna fase è verificata. Nessun commit, bump, tag o pubblicazione è incluso in questo piano.
**Origine:** review del diff da `v1.10.0` più il working tree, per decidere la stabile 1.11.0. Il numero di versione resta quello giusto per le funzioni già in `[Unreleased]`. Il tag resta fermo finché le fasi R11-1…R11-8 non hanno una prova.
**Si appoggia a:** `docs/requisiti/ask.md` (ASK-005, ASK-009, ASK-012, ASK-013), `docs/requisiti/file-esterni.md` (EXT-001, EXT-002, EXT-012, EXT-013), `docs/requisiti/colonne.md` (COL-002, COL-003, COL-007, COL-008) e alla chiusura ASKP07. Non rifà ASKP00…06: quel codice è già scritto. Questo piano chiude i difetti trovati dopo, poi esegue le prove che F8 aveva rinviato alla build.

### Perimetro e invarianti

Entra solo ciò che blocca la stabile o che la review ha indicato come da fare prima del tag.

- Non avviare una seconda istanza di Studio (`npm run tauri -- dev`, `cargo run`, l'eseguibile desktop). Gli scenari sull'app installata li esegue l'utente.
- Non usare PowerShell. Non scrivere sul profilo `omp` reale e non attivare gli aggiornamenti automatici.
- Non chiudere un requisito nel registro prima dello scenario sul percorso reale. Il changelog non guadagna voci «fatto» prima di quella prova; le voci già presenti si correggono se la prova le smentisce.
- Non fare stash, restore o reset del working tree. Il lavoro ask non committato resta dov'è.
- La tranche lasciata fuori dal tag (commenti, tooltip, documenti di design, codice morto) non si mescola a queste fasi. Si tocca solo se il file è già aperto per un punto di questo piano e la modifica è la stessa riga.

### Ordine

R11-1…R11-6 sono correzioni indipendenti e si possono fare in parallelo, tranne R11-2 e R11-3 che si incontrano su `projection.ts` e `AttentionCard.svelte`: li fa la stessa persona, R11-2 prima di R11-3. R11-7 parte solo quando R11-1…R11-6 sono nel tree. R11-8 aspetta R11-7 verde. R11-9 è dell'utente e può procedere in parallelo a R11-7 sull'installer e sulle colonne, non sul modulo ask prima delle correzioni. Nessuna pubblicazione esce da R11-9: si torna a chiedere Nightly, stabile 1.11.0 o parcheggio.

### R11-1 — Il test della soglia setup dice la verità (ASK-005)

`CURRENT_SETUP_VERSION` in `src-tauri/src/setup.rs` è 3. `wizard_pending` è vero quando `setup_version < 3`. Il test `config_facts_read_the_keys_omp_actually_writes` scrive `setupVersion: 2` e poi esige `assert!(!status.wizard_pending)`: con la costante nuova fallisce e blocca `cargo test`.

- Tenere la lettura di modello, tema e color blind sul fixture versione 2.
- Aspettarsi `wizard_pending == true` per la versione 2, e `missing` ancora limitato a binario, credenziali e modello. Un profilo con credenziali e modello non apre il wizard da solo: `checkSetupContract` guarda solo `missing`.
- Aggiungere un fixture `setupVersion: 3` con le stesse chiavi e aspettarsi `wizard_pending == false`.
- In `SetupModal.svelte` il commento dice ancora che `setupVersion` arriva a 2 uscendo con Esc. Aggiornarlo: la chiusura segue credenziali e modello, la soglia corrente è 3, e un profilo fermo a 2 è precedente senza riscrivere il file di configurazione.
- **Prova:** `cargo test --manifest-path src-tauri/Cargo.toml config_facts_read_the_keys -- --test-threads=8` verde, timeout lungo. Nessun `config.yml` dell'utente letto o scritto.

### R11-2 — Un modulo troppo grande non cancella lo stato del telefono (ASK-009)

`sanitizeFormProjection` copia `form.draft` dentro il form proiettato. Se la stima supera `REMOTE_ATTENTION_MAX_BYTES` (512 KiB) il codice azzera solo `formDraft` e spedisce comunque `form`. `snapshot_fits` in `src-tauri/src/remote/connection.rs` scarta l'intero JSON e i dispositivi restano sull'ultimo stato ricevuto. Il registro vieta l'invio parziale: errore esplicito e bozza conservata sul computer.

- In `mapAttention`, se form proiettato più bozza superano il tetto, la proiezione di quella richiesta non contiene il form né la bozza. Resta un codice stabile, proposto `remote_frame_too_large`, non una frase italiana.
- Non spedire un modulo senza immagini ma ancora inviabile dal telefono: chi è al telefono non deve poter confermare il solo testo mentre gli allegati sono rimasti sul computer.
- La bozza in `promptBus` e nella scheda desktop non si tocca. È la proiezione a essere ridotta.
- Se anche il solo modello, senza bozza, supera il tetto, stessa uscita: niente form, solo il codice.
- `relay/src/protocol.ts`: documentare il codice sul campo `frameError`. `AttentionCard.svelte` traduce il codice con `t()`, compreso il tetto in KiB. Una frase libera arrivata da una build precedente si mostra ancora, così uno stato già in volo non diventa una chiave grezza.
- **Prova:** test di `buildHostState` con un form sotto il tetto (arriva intero), uno con allegati sopra il tetto (form e bozza assenti, codice presente, bozza sorgente intatta) e uno il cui modello da solo supera il tetto. Nessun test che legge il sorgente della funzione.

### R11-3 — Niente italiano fisso sul percorso ask e remoto (ASK-012)

Con l'interfaccia in inglese queste stringhe restano italiane.

- `src/lib/remote/projection.ts`: la frase «La bozza della richiesta contiene allegati…» esce con R11-2. Non reintrodurla in un'altra lingua hardcoded.
- `activateFormUi` in `session.svelte.ts` usa `'Domanda'` se il titolo manca. Usare `m.chat_v2_ask_agent_question()` («Domanda dell'agente» / «Agent question»), già nei messaggi.
- `AttentionCard.svelte` fa `t('remoteFormImageBudgetExceeded') || \`La risposta con gli allegati…\``. `t()` non restituisce vuoto: il fallback italiano è morto e va tolto. Se il messaggio deve citare i KiB misurati, il parametro entra nelle due tabelle di `relay/web/src/i18n.ts`, non in una stringa di riserva.
- `t()` ricade sul dizionario italiano quando la chiave manca in inglese. Per le chiavi toccate qui la riga inglese deve esistere; non si aggiunge una chiave solo in italiano.
- **Prova:** test o lettura del risultato di proiezione in inglese che non contiene «bozza», «allegati», «Domanda». La scheda di attenzione, con lingua inglese, mostra la frase inglese del tetto.

### R11-4 — Il Laboratorio riceve la lingua della sessione (ASK-012)

`rpc_open` imposta `OMP_STUDIO_LOCALE` da `desktop_presence::get_current_locale`. `rpc_open_lab` carica `studio-ask.ts` con `OMP_STUDIO_ASK=1` e non imposta la variabile. `tr()` in `extensions/studio-ask.ts` ricade sull'inglese.

- Copiare lo stesso `if let Some(locale)` nel blocco `env` di `rpc_open_lab`, accanto a `OMP_STUDIO_ASK`. Non inventare una seconda fonte della lingua.
- Non caricare l'estensione ask in altri avvii in questo passo. Oggi gli unici due punti sono `rpc_open` e `rpc_open_lab`.
- **Prova:** test del comando di avvio del Laboratorio, se ne esiste già uno sul costruttore del `Command`; altrimenti un test mirato della funzione che compone gli env, con locale `it` presente e assente. Non lanciare il binario `omp`.

### R11-5 — Le due copie del base64 accettano le stesse immagini (ASK-013)

`extensions/studio-ask.ts` accetta `/^[a-z\d+/]*={0,2}$/i`. `src/lib/agent/askForm.ts` accetta `/^[a-z\d+/=\r\n]+$/i`. Un allegato con a capo passa dall'interfaccia e viene rifiutato dall'estensione. L'estensione è un file solo, copiato con `include_str`: non può importare `src/lib`, e un import fra file fratelli non è affidabile.

- In entrambe le copie: togliere spazi, `\r` e `\n`, poi applicare il criterio stretto del padding. Rifiutare il vuoto, i caratteri fuori alfabeto e un padding diverso da 0, 1 o 2 `=`.
- Commento in entrambi i file che indica l'altra copia e il perché della duplicazione. Nessun terzo parser HTML.
- **Prova:** test su `isAskFormImage` (o sulla funzione estratta in `askForm.ts`) con payload valido, valido dopo la normalizzazione, vuoto, carattere illegale, padding di tre `=`. La copia nell'estensione si allinea a quella funzione; non si aggiunge un test che confronta il testo dei due file.

### R11-6 — Il pull-to-refresh usa i token della PWA

In `relay/web/src/components/PullToRefresh.svelte` il colore è `var(--text-primary, #fff)`. `--text-primary` non esiste in `relay/web/src/app.css`, quindi l'icona resta bianca anche sul tema chiaro. La stessa regola usa `z-index: 1000` e un `box-shadow` letterale. Il foglio della PWA dice che l'elevazione è luminanza, non ombra, e ha la scala `--z-toast`.

- Colore `var(--ink)`. Strato `var(--z-toast)`. Niente ombra e niente `#fff` di riserva.
- **Prova:** la regola non contiene `--text-primary`, `#fff` né `box-shadow`. Controllo visivo sul tema chiaro e su quello scuro quando la PWA è già aperta per R11-8; non è un motivo per avviare Studio desktop.

### R11-7 — Verifica automatica, una volta, sull'albero intero

Dipende da R11-1…R11-6. Comando unico, timeout di 20 minuti: `npm run verify:nightly -- --full`. Copre tipi, test, catalogo e Cargo, compreso il test della soglia. Non si lancia la suite a pezzi prima per «vedere se va», e non si rilancia il full se il primo esito è già verde.

- Un fallimento si corregge e si ripete solo il gate fallito, poi di nuovo il full se il gate corretto non è l'ultimo della catena già coperta dal riuso. Non si cancellano test per farli passare.
- **Uscita:** esito eseguito, non riusato, su tutti i gate. Il diario di verifica locale non è una prova di pubblicazione.

### R11-8 — Scenari ask sul percorso reale (ASKP07, rinviato da F8)

Dipende da R11-7. Sono gli scenari del registro, non una demo generica. Lo smoke Vite prova l'interfaccia; il dialogo col runtime ufficiale si prova a parte. Nessuna seconda istanza desktop.

- Form con radio, checkbox, select, numero, testo e multilinea; un solo invio; i nomi dei campi tornano come li aspetta il runtime.
- Lasciare il modulo fermo oltre una scadenza di prova, anche dopo un cambio di prewalk: zero risposte e zero annullamenti.
- Ridurre la scheda e cambiare progetto: valori, note e immagine ancora presenti.
- Immagine nello stesso risultato di `ask`, nessun messaggio steer e nessun elemento in coda. Allegato in preparazione o modello senza visione: invio bloccato, bozza intatta.
- Studio, Companion e Remote sulla stessa richiesta: una sola risposta accettata. Annullamento distinto da invio.
- Profilo setup 2 segnalato precedente e profilo 3 completo, su fixture, senza toccare il profilo della macchina.
- **Uscita:** per ogni riga, data, esito e prova scritti in `docs/requisiti/ask.md`. Una riga fallita non si marca verificata.

### R11-9 — Ciò che solo l'app installata può dimostrare

L'agente non avvia Studio. Questi punti restano aperti finché l'utente non li esegue sulla Nightly o sulla build locale già installata, dopo R11-7.

- «Apri con» su Windows e su macOS, senza diventare il programma predefinito (EXT-001, EXT-012).
- Studio chiuso che si apre sul file, e Studio già aperto che viene in primo piano senza una seconda finestra (EXT-002).
- Chiudere l'ultimo file esterno, anche con «Chiudi tutti»: lo spazio sparisce, l'altra cartella esterna resta, i progetti ordinari restano, il processo agente di quella cartella termina (EXT-013).
- Impostazioni → Aspetto: i sei ordini, il cambio progetto che non li sposta, l'icona e l'animazione con la barra a destra, Automazioni che non segue l'ordine (COL-002, COL-003, COL-007, COL-008).
- Lo script `scripts/install-windows.cmd` su Windows, canale che si intende pubblicare. Il diario lo segna come non provato; il changelog lo dà già per funzionante. L'esito aggiorna la voce, in un senso o nell'altro.
- Usare per un giorno la Coda nella barra in basso. Il diario la lasciava in dubbio: si conferma o si riporta il pulsante dov'era, con una voce di changelog coerente.

### R11-10 — Changelog e domanda di pubblicazione

Solo dopo R11-7 e dopo le righe di R11-8 che riguardano le voci già scritte. R11-9 può restare aperto solo se la voce di changelog non promette quello scenario: oggi le voci di «Apri con», EXT-013, installer Windows e ask lo promettono, quindi quelle voci aspettano la prova corrispondente.

- Allineare `CHANGELOG.md` e `CHANGELOG.en.md`. Una riga per comportamento visibile all'utente, con gli ID. Nessuna riga che descrive un file.
- Poi chiedere, con il tool di scelta, Nightly, stabile 1.11.0, parcheggio o un altro numero. Senza risposta non si committa e non si tagga.

### Fuori da questo piano

Non bloccano il tag e non si fanno «già che ci siamo», salvo la riga già aperta da R11-1…R11-6:

- Commenti che raccontano il cosa in `rpc/mod.rs`, e l'accento nel commento nuovo di `session.svelte.ts`.
- `title` nativo al posto di `Tooltip` sui pulsanti di `AskForm.svelte`.
- `DESIGN.md` e `PRODUCT.md` che descrivono ancora l'ordine fisso delle colonne.
- `inFlightUploads` solo scritto, `deferredFormUiRequest.timeout` mai letto, `pub use crate::pty::ASK_EXTENSION_TS` non usato.
- Unificare le undici copie di `tr()`, i quattro overlay `ask.timeout: 0` e i parametri posizionali di `panelPlacement`.

---

## Cosa NON entra in questo piano

In linea con i principi di `PRODUCT.md`:
- Nessun debugger generico, compilatore esterno o pipeline di build complessa nell'app.
- Nessun marketplace di estensioni terze o plugin arbitrari.
- Nessun servizio cloud, server remoto obbligatorio o telemetria esterna: il funzionamento è al 100% locale e privato.
- Nessuna emulazione di modelli o prompt custom hardcoded: Studio è un guscio ergonomico e sicuro che dialoga esclusivamente con il runtime ufficiale di `omp`.

## Piano Multi-istanza — Gate R49

**Data:** 2026-11-12. **Stato:** MI00–MI07 chiusi il 2026-11-16 (un solo passo rimasto aperto prima della prova con l'utente è MI08). Trasporto: iroh con relay proprio (revisione del Gate R49), abbinamento e progetti remoti in barra già nell'app. Attua il Gate R49 di `DECISIONS.md`.
**Fonte di verità:** [requisiti/multi-istanza.md](requisiti/multi-istanza.md), R-MI-03…17 (R-MI-01/02 sostituiti da R-MI-16/17). Le domande aperte Q3–Q4 del registro bloccano i passi che le citano.

### Metodo

- Un passo attivo alla volta, nell'ordine delle dipendenze; ogni passo chiude con la propria prova comportamentale. `npm run check`, `npm test`, `cargo test` sui moduli toccati.
- I passi MI01–MI04 non usano la rete e non devono cambiare nulla per chi usa Studio su una sola macchina: la prova di ognuno comprende il comportamento locale invariato.
- Il binario desktop non si avvia (`AGENTS.md`). Le prove fra due macchine reali sono «prova con l'utente» sulla Nightly, Windows e Mac.
- L'interfaccia nuova (abbinamento, elenco macchine, badge) si approva su anteprima prima del codice (Q4).
- Ogni passo aggiorna il registro: stato di implementazione, mappa dei file, verifiche con data e prova.

### Fase 0 — Prove preliminari

- [x] **MI00 — Prova del collegamento** (R-MI-16, R-MI-17; ha deciso Q2)
  Programma di prova fuori dall'app che abbina due macchine con una chiave e scambia un flusso cifrato: stessa rete senza Internet, reti diverse con via diretta, reti diverse con ripiego. Confronto fra libreria con relay pubblici e servizio proprio. Comprende il PC di lavoro.
  **Prova:** tabella degli esiti per ogni combinazione di rete, con latenza e via usata.
  **Esiti (2026-11-16):** dalla rete dell'ufficio i relay pubblici di n0 sono bloccati dal DNS aziendale. Con un relay iroh proprio sul VPS (1.4.1 dietro Nginx Proxy Manager) il PC di lavoro si collega al Mac di casa: 531 ms per il collegamento, sempre via relay (nessuna via diretta), ping mediano 87,5 ms, 52 Mbit/s. Condizione necessaria: verificare il certificato del relay con l'archivio del sistema (`CaTlsConfig::system()`); con le radici Mozilla incorporate in iroh, il default, il collegamento dall'ufficio falliva senza arrivare al Mac. Indizio di ispezione HTTPS aziendale, emittente del certificato non controllato. Da fare: stessa rete (via diretta), Internet scollegato, rete mobile.
  **Chiuso il 2026-11-16:** Q2 risolta con iroh e relay proprio. Stessa rete e rete mobile non provate: assunte dall'utente, il caso dell'ufficio era il peggiore.

### Fase 1 — Finestra remota

- [x] **MI01 — Instradatore unico nella finestra** (R-MI-06)
  Ogni chiamata della finestra al backend passa da `src/lib/backend/ipc.ts`; `commands.ts` classifica i 258 comandi registrati. Il terzo argomento di `invoke` accetta la macchina di destinazione, predefinita locale. In questo passo esiste solo il trasporto locale: nessuna chiamata destinata a un'altra macchina viene eseguita per errore in locale.
  **Verifica (2026-11-16):** inventario confrontato con `generate_handler!`, tutti i 258 comandi presenti; nessun import diretto di `@tauri-apps/api/core` o `/event` fuori dall'instradatore. `npm run check`: 0 errori, 7 avvisi; segnala anche le dipendenze mancanti del sito separato (`@astrojs/svelte`). `npm test`: 1.460 test passati, inclusi i quattro nuovi in `test/backend-router.test.ts` (nessuna scrittura locale per una macchina remota irraggiungibile, nessun processo locale per una richiesta remota, allegati binari e header intatti, errori strutturati di Git intatti). Backend Rust invariato; nessuna seconda istanza desktop avviata.

- [x] **MI02 — Sessione agganciabile da più consumatori** (R-MI-07, R-MI-11)
  Il backend distribuisce gli eventi di una sessione a più consumatori, li numera, conserva quanto serve per la ripresa e offre l'aggancio a una sessione già viva.
  **Prova:** test Rust con due consumatori, uno dei quali si scollega e riprende senza buchi né duplicati; ricarica della finestra che ritrova la sessione in corso.
  **Fatto (2026-11-16):** `src-tauri/src/rpc/hub.rs` numera i frame, li consegna a tutti gli iscritti e ne tiene una coda limitata (4 MiB, 4096 frame). Chi riprende dall'ultimo numero visto riceve il seguito; oltre la coda riparte dal `ready` e si ricostruisce con `get_state` e `get_messages_page`, come all'avvio. Alla ricarica di una WebView (`on_page_load`) le sue iscrizioni cadono e le sessioni restano vive; `rpc_open`/`rpc_open_lab` con la stessa identità (corsia, cartella, conversazione) le riprendono invece di avviare un secondo omp. Una sessione che nessuno riprende si chiude dopo 10 minuti. Il client trattiene i frame arrivati prima dell'id e usa id di richiesta unici per finestra, perché le risposte arrivano a tutti gli iscritti. La ripresa per numero e l'uscita volontaria servono al collegamento fra istanze (MI06): oggi le usano solo i test.
  **Verifica (2026-11-16):** `cargo test` 503 passati (nuovi: due consumatori con ripresa senza buchi né duplicati, ripresa oltre la coda da `ready`, ricarica di una finestra con un altro consumatore attivo, consumatore morto tolto senza fermare gli altri, sessione ritrovata dopo la ricarica, identità richiesta per riprenderla, chiusura delle orfane dopo la tolleranza). `npm test` 1.462 passati (nuovi: `ready` arrivato prima dell'id, risposte di un'altra finestra che non chiudono le richieste di questa). `npm run check` 0 errori. Non provata sul binario desktop (regola del progetto): la ricarica reale resta da osservare con l'utente. Restano fuori: domande in attesa al momento della ricarica (MI04) e terminale (MI03).

- [x] **MI03 — Terminale condiviso** (R-MI-06, R-MI-07)
  Storia del terminale conservata nel backend, una sola dimensione concordata fra i consumatori, aggancio a un terminale già aperto.
  **Prova:** due consumatori di misura diversa senza corruzione; chi si aggancia dopo vede la storia.
  **Fatto (2026-11-16):** `src-tauri/src/pty/hub.rs` conserva 1 MiB di storia e lo schermo VT, distribuisce l'output a tutti gli iscritti, prende la misura più piccola fra i consumatori e la riallarga appena quello piccolo esce. Chi si aggancia riceve lo stato VT formattato, non byte tagliati; chi riprende da un offset non duplica né salta byte, e un resize obbliga uno snapshot. `pty_open` con la stessa identità (cartella, corsia, progetto, argomenti) riprende il terminale esistente invece di avviarne un secondo; dopo 10 minuti senza consumatori il processo si chiude.
  **Verifica (2026-11-16):** `cargo test` 523 passati (sei nuovi in `pty::hub`: storia agli iscritti tardivi, ripresa esatta, misura minima con ritorno, coda troncata ricostruita dallo schermo, resize fallito che non impone una misura sbagliata, resize durante lo scollegamento che impone lo snapshot). Non provato sul binario desktop né fra due macchine: resta la prova con l'utente.

- [x] **MI04 — Domande in attesa nel backend** (R-MI-07)
  Registro delle richieste interattive aperte; la prima risposta chiude la richiesta per tutti.
  **Prova:** un consumatore agganciato dopo vede la domanda; due risposte concorrenti producono un solo esito.
  **Fatto (2026-11-16):** `rpc/hub.rs` tiene le `extension_ui_request` in attesa con il loro numero di frame; chi si aggancia dopo le riceve in ordine di frame, insieme ai frame conservati. La prima risposta scrive su stdin e toglie la richiesta per tutti; una risposta fallita la lascia visibile e la si può ritentare; gli id già risposti restano in memoria per un intervallo limitato, così un doppione tardivo non riapre la domanda.
  **Verifica (2026-11-16):** `cargo test` 523 passati, inclusi i nuovi: risposta fallita ritentata, due risposte concorrenti con una sola scrittura, id vecchio rifiutato dopo lo scadere della memoria. Non provato con due finestre reali.

- [x] **MI05 — Collegamento e abbinamento** (R-MI-16, R-MI-17, R-MI-09; dopo Q4)
  Endpoint iroh nel backend Rust con relay proprio configurabile e certificati di sistema, chiavi dell'istanza, abbinamento con codice, elenco dei dispositivi con revoca, impostazione spenta per default.
  **Prova con l'utente:** scenari di accettazione di R-MI-16 e R-MI-17.
  **Fatto (2026-11-16):** `src-tauri/src/link/` (config, protocol, access, catalog, host, streams) apre un endpoint iroh con relay proprio e `CaTlsConfig::system()`, conserva identità e chiave dell'istanza, genera un codice di abbinamento monouso e collega l'altra macchina scambiando hello e permessi. La configurazione e l'elenco dispositivi vivono in «Impostazioni → Altre istanze» (`InstancesSection.svelte`), spenti per default. Revoca cancella l'abbinamento e chiude i collegamenti.
  **Verifica (2026-11-16):** `cargo test` 523 passati; abbinamento e trasporto provati fra PC Windows in ufficio e Mac di casa con il programma di prova MI00. Scenario completo dei due pannelli di Impostazioni non ancora eseguito su due installazioni reali: resta la prova con l'utente.

- [x] **MI06 — Backend raggiungibile dal collegamento** (R-MI-06, R-MI-09, R-MI-10; dopo MI05 e Q3)
  La macchina del progetto esegue le chiamate in arrivo con gli stessi gestori locali, entro i permessi dell'abbinamento, con registro delle azioni, indicatore di collegamento e controllo della versione.
  **Prova:** chiamata fuori permesso rifiutata e registrata; versione incompatibile rifiutata con messaggio; scenario di revoca di R-MI-09.
  **Fatto (2026-11-16):** un solo instradatore (`src/lib/backend/ipc.ts`) con il catalogo condiviso `commands.json` (258 comandi, ambiti `routed`/`stream`/`adapt`/`local`, permessi `read`/`agents`/`files`/`terminal`). `link_invoke`, `link_open_rpc` e `link_open_pty` eseguono sulla macchina proprietaria con i gestori locali; `link/access.rs` limita i percorsi alle radici dichiarate dallo snapshot, `host.rs` registra ogni azione e la esegue solo nella finestra della macchina del progetto. Versione diversa rifiutata con messaggio; il chip della barra di stato dice dove gira il progetto attivo.
  **Verifica (2026-11-16):** `cargo test` 523 passati; `npm test` 1.467 passati (nuovi 3 in `test/remote-projects.test.ts` per la proiezione dei progetti remoti); `npm run check` 0 errori. La revoca fra due istanze reali non è stata provata.

- [x] **MI07 — Progetti remoti in barra** (R-MI-03, R-MI-04; dopo MI01, MI02, MI06)
  Elenco dei progetti dell'altra macchina, apertura in barra con badge, chat, albero, editor, Git, corsie e coda sulla macchina remota.
  **Prova con l'utente:** scenari di R-MI-03 e R-MI-04.
  **Fatto (2026-11-16):** `linkStore.applyHost` proietta i progetti dell'altra macchina in `projectStore.projects` con `machineId` e `hostProjectId`; le copie remote non si persistono (né progetto né corsie né progetto attivo) e spariscono alla revoca. La tessera mostra il badge con il nome della macchina, spento e tratteggiato quando il collegamento cade; la chat, l'albero, l'editor, Git e il terminale passano dal `ProjectScope` della tessera, quindi girano sulla macchina del progetto. Il selettore progetti ha una sezione per macchina con le cartelle note all'altra istanza (anche non aperte), aperte con l'azione `open_project`.
  **Verifica (2026-11-16):** `test/remote-projects.test.ts` (materializzazione con badge, aggiornamento senza duplicati, dimenticanza alla revoca, copie locali separate). Scenario con due installazioni reali non eseguito: resta la prova con l'utente.

- [ ] **MI08 — Azioni che spettano alla finestra proprietaria** (R-MI-06, R-MI-07; dopo MI07)
  Avvio dei task, programmazioni, automazioni e integrazione delle corsie eseguiti solo dalla finestra della macchina del progetto, innescati anche da remoto. Dati di progetto oggi salvati per macchina (elenco delle corsie, origini dei task) resi leggibili da remoto.
  **Prova con l'utente:** scenario di R-MI-07 con avvio automatico della coda.

- [ ] **MI09 — Percorsi e file in ingresso** (R-MI-08; dopo MI07)
  Percorsi trattati secondo il sistema della macchina del progetto; file trascinati, scelti e incollati inviati come contenuto.
  **Prova con l'utente:** scenario di R-MI-08 da Windows verso Mac.

- [ ] **MI10 — Terminale, domande e ripresa da remoto** (R-MI-06, R-MI-11; dopo MI03, MI04, MI07)
  **Prova con l'utente:** scenario di R-MI-11 con rete interrotta per due minuti.

- [ ] **MI11 — Anteprime, Laboratorio, diagrammi, Browser Studio** (R-MI-06; dopo MI07)
  Contenuti oggi serviti da un indirizzo locale fatti passare dal collegamento.
  **Prova con l'utente:** un prototipo del Laboratorio e un'anteprima aperti da remoto.

- [ ] **MI12 — Creare e aggiungere progetti sull'altra macchina** (R-MI-05; dopo MI07)
  Navigatore delle cartelle remote, scelta della macchina alla creazione.
  **Prova con l'utente:** scenario di R-MI-05.

- [ ] **MI13 — Task registrati a macchina spenta** (R-MI-15; dopo MI08)
  I task scritti mentre la macchina del progetto non è raggiungibile restano sulla macchina di chi guarda e vengono consegnati alla coda al ritorno, una volta sola.
  **Prova:** test con consegna interrotta a metà e ripetuta senza duplicati. **Prova con l'utente:** scenario di R-MI-15.

- [ ] **MI14 — Chiusura della fase 1** (R-MI-06)
  Giro completo dell'elenco di R-MI-06 su un progetto remoto; eccezioni residue presentate all'utente per conferma; `PRODUCT.md`, documenti utente e changelog.

### Fase 2 — Progetto unico

- [ ] **MI20 — Identità di progetto e vista unita** (R-MI-12, R-MI-13; dopo la fase 1)
  Nessuna replica dei dati (Q1 risolta). Dettaglio dei passi da scrivere prima di iniziare la fase.
  **Stato (2026-11-16):** non iniziata. Oggi lo stesso repository presente su due macchine compare
  due volte, ciascuna con il badge della sua macchina: la fusione richiede un'identità di progetto
  condivisa (per esempio il remoto git o il percorso relativo alla radice) e una vista che unisca
  corsie, coda e storico delle due parti, con la scelta della macchina all'avvio di un lavoro.

- [x] **MI21 — Commit fra le copie e nuova regola di divergenza** (R-MI-26, R-MI-22; F25) — fatto il 2026-11-18, prova con due macchine da fare
  Comando di sola lettura sull'host che produce un bundle git incrementale delle branch richieste, al netto dei commit che chi chiede dichiara di avere (il collegamento porta già corpi binari fino a 64 MB, `link/protocol.rs`); comando locale che lo importa in `refs/studio/<macchina>/<branch>`. Ogni macchina tira per le proprie copie quando lo stato dell'altra cambia (HEAD dal riepilogo `git_upstream_status`). Confronto locale con `merge-base` per branch: allineata, indietro, avanti, divergente. Regola in `projectCopies.ts` e stato «da aggiornare» nel glifo e nel pannello. Oltre il limite di 64 MB (prima sincronizzazione di storie grandi) si propone di passare da `origin`.
  **Prova:** test Rust con due repository temporanei (incrementale, senza `origin`, storia divergente); test della regola; scenario di R-MI-26 con due macchine.

- [x] **MI22 — Avanzamento automatico** (R-MI-27; dopo MI21) — fatto il 2026-11-18, prova con due macchine da fare
  Solo fast-forward, deciso dalla finestra della macchina che possiede la copia (lei sa di editor, agenti e terminali): cartella pulita, nessun file non salvato, corsia ferma. Branch non in uso: aggiornamento del riferimento solo se discendente. Altrimenti «da aggiornare» e nuovo tentativo quando la corsia si libera. L'editor ricarica i file come per le modifiche esterne (EXT-011).
  **Prova:** test Rust su cartella pulita/sporca e su worktree di corsia; scenario di R-MI-27 con agente al lavoro.

- [x] **MI23 — «Porta qui le modifiche»** (R-MI-28; dopo MI22) — fatto il 2026-11-18, prova con due macchine da fare
  Istantanea delle modifiche come commit non collegato a una branch (indice temporaneo, file nuovi compresi) in `refs/studio/wip/…`, trasferita col bundle di MI21; applicazione sulla copia di arrivo allineata e pulita; pulizia della partenza solo dopo conferma, istantanea conservata su entrambe. Proposta nell'indicatore sotto il composer e su `Ctrl+Alt+↑/↓`.
  **Prova:** test Rust su modifiche, file nuovi, cancellazioni e fallimento a metà; scenario di R-MI-28 con due macchine.

### Fase 3 — Spostamento dell'esecuzione

- [ ] **MI30 — Spostamento a fine turno** (R-MI-14; dopo la fase 2)
  Scelte aperte e accettazione fissate il 2026-11-21 (F29, vedi R-MI-14). Nell'ordine di F30 viene dopo MI46.
  **Stato:** codice collegato a «Continua su…», con WIP Git, transcript intatto e storico in sola lettura. Accettazione non eseguita.

### Funzioni aggiunte il 2026-11-21 (F27–F30)

Ordine di lavoro approvato in F30. Il codice dei gate è in preparazione per la Nightly; le caselle attestano l'accettazione, non la presenza di codice. Per la prima Nightly si usa il Mac con `npm run nightly -- --no-remote`, lasciando Windows e Linux a GitHub Actions. La build distribuita fra i due computer si prova sulle Nightly successive. Nessun test o prova locale in questa sessione, su richiesta dell'utente.

- [ ] **MI40 — Registro delle azioni remote** (R-MI-39, R-MI-09)
  **Prova:** scenario di R-MI-39 con due macchine; test della scadenza a 30 giorni.

- [ ] **MI41 — Esegui su macchina** (R-MI-36; dopo MI40)
  Verbi del bridge locale (`lane_bridge.rs`) per script e tool `macchina_esegui`/`macchina_stato`/`macchina_risultato`; job in una cartella di lavoro per progetto spostata al commit; log in diretta, codice d'uscita, artefatti dichiarati a pezzi (meccanismo di R-MI-33); annullamento propagato; un job per progetto; sospensione impedita durante il job.
  **Prova:** scenario di R-MI-36 fra Mac e PC.

- [ ] **MI42 — Build Nightly distribuita** (R-MI-37; dopo MI41)
  `scripts/publish-nightly.mjs` dentro Studio: un `build_id`, build dell'altra piattaforma con MI41, pubblicazione unica (`nightly.json` fuso, tag una volta, cloud solo per Linux o per ripiego), dialogo di Studio se l'altra macchina manca.
  **Prova:** scenario di R-MI-37; Nightly reale pubblicata dal Mac con installer Windows dal PC.

- [ ] **MI43 — Aggiornamento dell'altra macchina con un clic** (R-MI-38, R-MI-10; dopo MI42)
  **Prova:** scenario di R-MI-38 con due versioni reali.

- [ ] **MI44 — Chiave sparita e decisioni condivise** (R-MI-43, R-MI-44)
  **Prova:** scenari di R-MI-43 e R-MI-44.

- [ ] **MI45 — Anteprima del server di sviluppo remoto** (R-MI-40)
  **Prova:** scenario di R-MI-40 con `npm run dev` sul Mac.

- [ ] **MI46 — Corsie su macchine diverse** (R-MI-41)
  **Prova:** scenario di R-MI-41.

- **MI30** (sopra): spostamento dell'agente, in questa posizione dell'ordine.

- [ ] **MI47 — Impostazioni di omp sincronizzate** (R-MI-42)
  **Prova:** scenario di R-MI-42.

### Attriti del progetto condiviso (F32, 2026-11-24)

Fonte: [requisiti/multi-istanza.md](requisiti/multi-istanza.md), R-MI-57…66 e «Correzioni del 2026-11-24». Un unico lavoro, una sola verifica finale (`npm run check`, `npm test`, `cargo test`, clippy).

- [x] **MI50 — Copie pronte** (R-MI-57; D1, D2, D6, D7, D8) — fatto il 2026-11-24, prova con due macchine da fare
  `busyPaths` limitato alle cartelle del progetto e al lavoro vero; giri al cambio di cima dell'altra macchina, al ritorno in linea, al primo piano, all'apertura del progetto e a fine turno; nuovi tentativi con attesa crescente e avviso persistente; sessioni remote aperte a collegamento pronto; coda remota ritentata; stato «in attesa di risposta» fino al primo stato dell'host.
  **Prova:** test puri su `busyPaths` e sulla regola dei tentativi; scenario di R-MI-57 con due macchine.
- [x] **MI51 — GitHub senza pull a mano** (R-MI-58, R-MI-65) — fatto il 2026-11-24, prova con due macchine da fare
  Fast-forward dalla upstream con le guardie di `copies.rs` dopo ogni fetch; fetch al primo piano e dopo un avanzamento dalla gemella; «Pubblica» che propone «Scarica e pubblica» quando il push sarebbe rifiutato.
  **Prova:** test Rust con repository e `origin` temporanei (pulito, file sporco non toccato, conflitto, branch non in uso); scenario di R-MI-58.
- [x] **MI52 — Diario senza attriti** (R-MI-59, R-MI-60) — fatto il 2026-11-24
  `merge=union` per `docs/diario/**` in `.git/info/attributes` prima di ogni operazione git di Studio; commit del diario a fine turno nell'estensione `studio-docs` (hook `agent_end`), sulla macchina che esegue.
  **Prova:** test Rust: autostash e riapplicazione con il diario sporco, commit a fine turno con altri file in stage.
- [x] **MI53 — Unione automatica delle copie** (R-MI-61; D4) — fatto il 2026-11-24, prova con due macchine da fare
  Unione con `merge-tree` per ogni divergenza senza conflitti, commit deterministico costruibile da qualunque macchina; «Risolvi» nella striscia con il compito per l'agente.
  **Prova:** test Rust: stesso commit di unione costruito dalle due parti, conflitto che non tocca nulla, diario; scenario di R-MI-61.
- [x] **MI54 — Cambio macchina senza attese** (R-MI-62, R-MI-63; D3) — fatto il 2026-11-24, prova con due macchine da fare
  Chat vuota che passa subito, allineamento nelle due direzioni, spostamento prenotato a fine turno con «Annulla», modifiche portate in automatico con «Annulla», motivo preciso quando il cambio è impedito.
  **Prova:** test puri della decisione di cambio; scenari di R-MI-62 e R-MI-63.
- [x] **MI55 — Aggiornamento delle altre macchine** (R-MI-64; D5) — fatto il 2026-11-24, prova con due macchine da fare
  Confronto di versione ordinato, richiesta automatica alle macchine più vecchie, righe per macchina nel modale di aggiornamento, avviso solo per versioni base incompatibili.
  **Prova:** test puri dell'ordinamento delle versioni e della regola di richiesta; scenario di R-MI-64.
- [ ] **MI56 — Portachiavi stabile** (R-MI-66)
  Firma macOS con un'identità Apple che porta un Team ID, così la partizione del portachiavi diventa `teamid:` e vale per tutte le build; richiede l'esportazione del certificato nei secret di GitHub da parte dell'utente.
  **Prova:** dopo «Consenti sempre» una Nightly successiva parte senza richieste.
