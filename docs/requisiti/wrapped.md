# Studio Wrapped — registro dei requisiti

## Fonti

- Utente, 2026-12-03: «aggiungere una funzione wrapped per studio, come spotify-wrapped»; «questa può essere una funzione in stile overdrive».
- Scelta confermata nella stessa sessione: «Titoli di testa» (capitoli a tutta superficie, pi greco animato, senza requisito GPU speciale) e cartolina PNG di soli aggregati, senza nomi di progetto, percorsi o prompt.

## Requisiti attivi

| ID | Requisito | Scenario |
| --- | --- | --- |
| WRP-001 | Da Impostazioni → Statistiche si apre su richiesta una superficie Wrapped. Non si apre da sola e non altera il lavoro in corso. | Si entra in Wrapped e se ne esce; si torna a Statistiche. |
| WRP-002 | Ogni anno selezionabile racconta l'attività conservata dalle statistiche locali di omp: richieste, token, giorni attivi, serie di giorni, andamento mensile e modelli più usati. Il calendario è UTC, l'anno corrente è in corso e gli eventuali dati non aggiornati sono dichiarati. Nessun dato remoto o nuovo tracciamento. | Si cambia anno con richieste a cavallo di Capodanno, giorni consecutivi e anni vuoti; errori di lettura non diventano zeri. |
| WRP-003 | Capitoli in stile titoli di testa: il pi di Studio si ricompone al cambio di scena; il percorso è manuale e navigabile da tastiera, compresa la chiusura. Rispetta il movimento ridotto del sistema e quello di Studio. | Si percorrono e si rivedono i capitoli con pulsanti e frecce. Con movimento ridotto il racconto rimane leggibile senza animazioni. |
| WRP-004 | L'ultimo capitolo mostra e salva in Download una cartolina PNG localizzata, con anno e soli contatori pubblicabili. Niente nomi di progetto, percorsi, prompt o nomi dei modelli; nessuna condivisione automatica. | Si salva il PNG e si confrontano i suoi aggregati con il riepilogo selezionato. Due salvataggi non sovrascrivono un file già esistente. |

## Verifica

| Data | ID | Scenario eseguito ed esito |
| --- | --- | --- |
| 2026-12-03 | WRP-001 | In Chromium e WebKit, dal pannello Statistiche reale: Wrapped resta chiuso finché non viene aperto; Esc lo chiude. In Chromium, prova esplicita del ritorno del focus al pulsante d'ingresso. |
| 2026-12-03 | WRP-002 | `cargo test --manifest-path src-tauri/Cargo.toml --lib wrapped_ops`: confini UTC, esclusione dei dati futuri, anno bisestile, serie, graduatoria stabile, anni vuoti e schema/file corrotti. In Chromium, trasporto IPC con fixture: anni diversi, salto del cast senza modelli, storico mancante, errore con recupero, dati non aggiornati anche dopo cambio anno. |
| 2026-12-03 | WRP-003 | Chromium e WebKit: capitoli e navigazione reale. In Chromium: frecce, ritorno all'inizio, focus e reset dello scroll, italiano a 390 px con tema chiaro; sia movimento ridotto del sistema sia interruttore di Studio verificati separatamente. |
| 2026-12-03 | WRP-004 | Chromium e WebKit: render della cartolina e click Salva PNG su IPC di prova; PNG 1080 × 1080 identico al canvas, aggregati corretti e nessun nome. Errore di scrittura e nuovo tentativo in Chromium. Il test Rust verifica che il file venga scritto senza sovrascrivere una cartolina esistente. App Tauri installata non riavviata per il test. |
