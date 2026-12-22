# Editor e codice - registro dei requisiti

**Origine:** task S59 (schede M580, M581, M582) e S60 (schede M533, M583, M586). **Approvazione:** questionario del 2026-12-22.

| ID | Stato | Requisito | Scenario |
| --- | --- | --- | --- |
| EDC-001 | Attivo, approvato il 2026-12-22 (M582, «Sì, con l'avviso dello spostamento») | Quando un file senza modifiche locali si ricarica dal disco, cursore, selezione e punto di lettura restano sulla stessa parte di codice e la cronologia di Annulla si conserva. | Due schede aperte; 50 righe aggiunte sopra la funzione: si resta sulla funzione, anche tornando sulla scheda in secondo piano. |
| EDC-002 | Attivo, stessa approvazione | Un avviso breve dice di quante righe si è spostato il codice. Se la funzione è stata rimossa lo dice, senza indicarne un'altra. Il fuoco non si sposta. | Funzione spostata, rinominata, rimossa mentre si scrive in chat. |
| EDC-003 | Attivo, approvato il 2026-12-22 (M580, «Solo la voce «Chiedi all'agente»») | Dal menu dell'editor si passa al composer con la selezione già allegata. Nessun secondo composer, nessuna chat per file. | Selezionare tre righe, «Chiedi all'agente»: fuoco nel composer, riferimento visibile. |
| EDC-004 | Attivo, approvato il 2026-12-22 (M583, «Sì, ricerca nel testo») | «Trova usi» mostra nell'albero solo i file che contengono il nome come parola intera, per cartella; da lì si apre ogni punto e si torna all'origine. La vista dice che la ricerca è nel testo e segnala un elenco incompleto. | Nome omonimo, import dinamico, file non tracciato, oltre 500 risultati. |
| EDC-005 | Attivo, approvato il 2026-12-22 (M533, «Sì, dentro «Controlla»») | «Controlla» elenca le dichiarazioni aggiunte nel turno senza altri usi nel testo e i nomi rimossi ancora citati nel codice. Nessun modello, nessuna eliminazione. Dice «nessun uso trovato nel testo», mai «inutilizzato»; se la ricerca non è completa non conclude. | Funzione nuova mai richiamata; funzione rinominata con un riferimento rimasto; dichiarazione esportata; funzione solo spostata. |

## Scartati

- M581 «Segui l'agente»: eliminato dall'utente il 2026-12-22 («Elimina: mi basta aprire i file dalla chat»).
- M580, riquadro dentro l'editor: sostituito da EDC-003.
- M586 «Il salto per intenzione»: proposta di rimozione nel questionario del 2026-12-22, senza obiezioni. «Controlla» collega già le richieste ai file toccati.

## Verifica

| Data | ID | Scenario ed esito |
| --- | --- | --- |
| 2026-12-22 | EDC-001, EDC-002 | `test/editor-relocate.test.ts` superato: 50 righe aggiunte, funzione spostata, rinominata, riscritta, rimossa; 3000 coppie casuali ricostruite. Monaco nel browser con IPC simulato: selezione e altezza a schermo invariate, due schede, fuoco rimasto nel campo di testo, avviso che scade, Annulla. |
| 2026-12-22 | EDC-003 | Menu nell'editor vero ed evento ricevuto dal composer nella chat vera, in due prove separate con dati simulati. |
| 2026-12-22 | EDC-004 | Test Rust `symbol_usages`: parola intera, import dinamico, file non tracciati, cartella senza Git, tetto, ricerca interrotta. Pannello nel browser: apertura di un uso, ritorno, chiusura. |
| 2026-12-22 | EDC-005 | `test/turn-names.test.ts` superato. Su 15 turni reali di 25 sessioni: 289 dichiarazioni aggiunte, nessuna segnalata a torto; 5 nomi tolti segnalati per omonimia, da cui la regola che esclude proprieta', variabili e alias omonimi. |
| — | Tutti | Da provare nell'app sulla Nightly, anche su un progetto di un'altra macchina. |
