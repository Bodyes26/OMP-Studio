# Ask HTML — requisiti e piano condiviso

## Stato

Implementazione autorizzata il 2026-11-09 (F8), codice scritto per ASK-001…014. Lo stesso giorno l'utente ha provato il percorso sull'app e ha dichiarato: «ho provato tutto funziona». ASK-001…014 sono confermati su quella prova. È autorizzata la Nightly, non la versione stabile.

## Evoluzione S31–S34 — scelte del 2026-12-20

Fonte F9: risposte dell'utente nella sessione `01a29498-8f70-7185-8691-150cb7fec6b5` alle proposte su Ask ispirate a Tern. ASK-015…031 attivi, implementazione della 5D approvata il 2026-12-20 («Ok, secondo me ci siamo, puoi implementarlo»). Restano attivi ASK-001…014. L'approvazione non sostituisce le prove sulle singole superfici.

| ID | Fonte F9 / scelta | Scenario di accettazione |
| --- | --- | --- |
| ASK-015 | S31, vista compatta, ampia, con anteprima | Su cinque domande apro direttamente la quarta; le altre mostrano scelta, foto e anteprima della nota in due righe. Posso espandere tutto, ridurre la scheda per rileggere la chat e tornare allo stesso punto. |
| ASK-016 | S31, scelte singole, conserva i valori attuali verificabili | Un consiglio non è selezionato. Un'impostazione verificata è marcata «Attuale» e conservata; se la provenienza è incerta il campo parte vuoto. Le bozze restano. Riepilogo navigabile: un campo invalido o una foto in preparazione rimandano al punto che blocca l'invio. |
| ASK-017 | S32–33, scelta e nota insieme, tastiera mista | Dopo il clic la domanda resta aperta. N fuori dal testo apre la nota; Invio avanza, in una nota va a capo. Solo pulsante di invio o Ctrl/Cmd+Invio inviano. «B, ma lascia lo storico com'è» è una risposta unica: se impossibile, chiedere prima di procedere. |
| ASK-018 | S33, domanda rapida in due gesti e mazzo per idee indipendenti | Scelgo Sì e posso annotare prima dell'invio. Nel mazzo decido con pulsante o scorrimento, salto senza dire No, annullo, rivedo in elenco e invio esplicitamente. Non applicare ai permessi. |
| ASK-019 | S33, «chiedi chiarimenti dove però devo scrivere io cosa voglio», procedere sui punti indipendenti | Rispondo alle prime tre e sulla quarta scrivo perché B richieda una migrazione. Un solo invio distingue il dubbio obbligatorio da «Altro» e da una scelta. Nessun consenso sulla quarta o sui passi dipendenti; sono eseguibili solo lavori indipendenti già autorizzati. |
| ASK-020 | S33, confini espliciti | Su tre file indipendenti scelgo due. Per un permesso indivisibile rispondo No con la modifica richiesta: nessuna autorizzazione parziale dedotta da una nota. |
| ASK-021 | S34, spiegazione libera | L'agente spiega le alternative in prosa con riferimenti apribili, senza tabella imposta. Il consiglio non vincola la scelta. |
| ASK-022 | Utente, 2026-12-20: «Altro come opzione deve essere graficamente come le altre ma col testo "Altro..." come placeholder un pelo più trasparente» | Nel questionario a una domanda per volta «Altro...» ha lo stesso controllo delle scelte e testo attenuato. Scrivendo una risposta libera, il testo effettivo è leggibile come le altre opzioni. |
| ASK-023 | Utente, 2026-12-20: «una navigazione rapida da tastiera per gestire completamente il questionario» | Senza mouse si esplorano opzioni e domande, si sceglie, si scrivono note, risposte libere e chiarimenti, si corregge dal riepilogo e si invia deliberatamente. Spostare il fuoco non cambia la scelta; le scorciatoie non intercettano la scrittura. |
| ASK-024 | Utente, 2026-12-20, sulla v2: «ok mi sembra perfetto, mancano solo le animazioni e microinterazioni» | Cambiando rapidamente domanda da tastiera, la transizione segue l'ultima scelta senza bloccare il focus. La selezione e l'apertura dei campi danno riscontro; le carte seguono il gesto. Con movimento ridotto gli stessi stati restano leggibili senza animazioni. |
| ASK-025 | Utente, 2026-12-20: «non c'è una vera card graficata» e «non posso controllarlo solo con tastiera come per il questionario» | Ogni idea ha una carta riconoscibile. Senza mouse si vota, salta, annota, annulla, cambia carta, rivede e invia. I tasti di voto non agiscono mentre si scrive. |
| ASK-026 | Utente, 2026-12-20: «una bella animazione di fill quando si seleziona, ring focus integrato, in tema col tema scelto su studio, magari leggerissimi dither nei selezionati» | Si distingue il focus su una risposta dalla scelta effettuata su un’altra. Riempimento e spunta, trama discreta e contrasto seguono il tema, anche con movimento ridotto. Verificare il cambio di tema reale nell’app separatamente dalla simulazione in anteprima. |
| ASK-027 | Utente, 2026-12-20: «nelle card mi manca però poter annullare una risposta facilmente o tornare su modifica al riepilogo» | Dopo un voto annullo vicino ai comandi della carta. Dal riepilogo modifico o azzero una risposta specifica senza perdere note, foto o altre decisioni. Dopo la correzione torno alla stessa riga; nessun invio implicito. |
| ASK-028 | Utente, 2026-12-20: «su una riga ma è tutto troppo piccolo e vicino», «se premo ovunque sul blocco deve aprirsi sulle altre opzioni» | La rapida mantiene una riga dove c'è spazio, con Sì, No e Invia di uguali dimensioni e ben separati. Testo e spazi liberi aprono i dettagli senza perdere la scelta; i tre pulsanti agiscono senza aprirli. |
| ASK-029 | Utente, 2026-12-20: «un riepilogo che si vede mentre voto le card, con le opzioni che rispondo man mano», «divisa sotto le card» | Il riepilogo progressivo sotto il mazzo mostra i voti e le carte saltate, permette correzioni e non riduce la larghezza della carta. Confrontare la variante 5C con la 5B prima dell'integrazione. |
| ASK-030 | Utente, 2026-12-20: «Togli il pallino dall'opzione selezionata nella rapida che sposta il testo, lascia solo il colore, ricordati il dither come sfondo» | Nella rapida si passa da Sì a No senza spostare le etichette: la scelta è segnalata dal colore e dalla trama, senza pallino. |
| ASK-031 | Utente, 2026-12-20: «Quando voto l'ultima card e ho votato tutto, dovrebbe aprirmi allora il riepilogo un po' più esteso» | Alla chiusura dell'ultima carta ancora aperta, anche fuori ordine o con una carta saltata, si passa al riepilogo completo modificabile, senza rianimare la carta o inviare le scelte. |
| ASK-032 | Utente, 2026-12-24: «non mi piace che metta ring focus [...] dove si può scrivere nella text box. Se hai già selezionato, voglio che sia, solo quello il focus» e «Devo poter cliccare ovunque sull'opzione per poter iniziare a scrivere» | Con «Altro...» scelto, un clic in qualsiasi punto della riga porta il cursore nel testo, senza anello di focus: resta solo l'aspetto della scelta. A scelta multipla il segno di spunta toglie la scelta, il resto della riga fa scrivere. Da tastiera, sulle opzioni, l'anello resta (ASK-026). |
| ASK-033 | Utente, 2026-12-28: «se apro una sessione precedente che aveva una domanda in attesa non me la riapre ma la lascia lì "senza risposta"» | Chiudo Studio con una domanda aperta e riprendo la sessione: il modulo torna da solo, rispondo e l'agente prosegue; nella chat la stessa domanda risulta risposta. Se lo chiudo, alla ripresa successiva non torna da solo. |
| ASK-034 | Utente, 2026-12-28: «senza modo di riaprirla se non chiedendo all'agente di rifare la domanda col tool» | L'ultima domanda chiusa senza risposta ha «Rispondi ora», ad agente fermo: riapre lo stesso modulo, anche se l'avevo annullata. |
| ASK-035 | Utente, 2026-12-30: «è molto grave perché non mi diceva da nessuna parte che aveva sta domanda se non con un ! nel badge del progetto […] non deve mai più accadere» | Un task parte su un ramo che non apro, guidando dal PC un progetto del Mac, e l'agente fa una domanda: il ramo mostra il segno «aspetta te», non la rotella; aprendolo dopo dieci minuti trovo subito la domanda, con la conversazione che la precede. |

Implementazione 2026-12-20: modulo condiviso tra Studio, Companion e Remote. L’agente marca come attuale solo un valore verificato (`data-current`); Studio controlla l’univocità e la presenza tra le opzioni abilitate, non la fonte esterna. Un suggerimento (`data-recommended` o preselezione HTML) non vale come risposta. Le carte usano `booldeck`, non i permessi.

| Data | ID | Scenario, risultato e prova |
| --- | --- | --- |
| 2026-12-20 | ASK-015–017, 019, 022–024, 026, 028, 030 | WebKit, componente Svelte reale con dati locali (sessione F9): cinque campi, scelta e navigazione distinte, Altro, dubbio obbligatorio omesso dai valori, nota multilinea, riepilogo; rapida 84 × 44 senza spostamenti, espansione dallo spazio vuoto, tema chiaro e scuro. Superati. Riaggancio e busta RPC: `test/ask-form-session.test.ts`. |
| 2026-12-20 | ASK-018, 025, 027, 029, 031 | WebKit (F9): swipe, numeri, salti, azzeramento e annullamento, riduzione e riapertura con nota, allegato durante la correzione, ritorno al riepilogo, nessun invio al voto finale. Anche quattro salti senza risposte booleane. Prove mirate `test/ask-form-blocks.test.ts` e `test/studio-ask-form.test.ts` superate. |
| 2026-12-21 | ASK-023, ASK-026 | Segnalazione dell’utente: grafica diversa dal 5D, nessun tasto visibile per scegliere e domanda attiva non centrata. Il questionario ora riprende dal prototipo `proto/ask-studio-v5d.html` numero in testata, opzioni da 44 px con spunta piena e trama, tasti 1–9 su ogni opzione, nota in riga con il chiarimento. I tasti funzionano anche con il fuoco sul body (WebKit). Cambiando domanda, quella attiva va al centro del corpo; se è più alta, si vede dall’inizio. Chromium su Vite, componente reale: centratura misurata domanda per domanda, «2» dal body seleziona la seconda, riepilogo navigabile. `ask-form-*`/`studio-ask-form` 40/40. Il desktop non è stato provato. |
| 2026-12-24 | ASK-032 | WebKit e Chromium su Vite, componente reale: primo clic sul bordo destro, clic sul bordo basso e sul segno portano sempre il cursore nel testo, senza anello su campo e riga; tasto «3» fa lo stesso. A scelta multipla il segno toglie e rimette la scelta conservando il testo. Da tastiera, freccia sull'opzione: anello presente. Superato. In WebKit l'etichetta riprendeva il fuoco già al primo clic: corretto. App desktop non provata. |
| 2026-12-30 | ASK-035 | Episodio ricostruito dai registri: ramo `wt-23`, domanda alle 12:13:18, annullata alle 12:32:31. Prove automatiche: `test/agent-session-recovery.test.ts` (aggancio con `session_busy`, file della sessione muto, insediamento fallito, domanda prima della tool call) e `test/lanes-dispatch.test.ts` (domanda davanti al lavoro, corsia di un altro computer). Prova reale fra PC e Mac da fare. |

Domande riprese (ASK-033, ASK-034), 2026-12-28: omp chiude la chiamata `ask` con il processo e via RPC non la riapre (`ask_reanswer_unsupported`). Il comando interno `/studio-ask` di `studio-ask.ts` cerca la domanda nel file della sessione, ripresenta il modulo e consegna la risposta come messaggio `studio-ask-answer`, che Studio mostra come esito della domanda originale. Uno Stop con la domanda aperta lascia in omp la stessa traccia di una chiusura: anche in quel caso il modulo torna alla ripresa. Prova su omp 19.8.15 reale in `rpc-ui` con provider finto: chiusura di stdin, SIGTERM, SIGKILL e Stop, con riapertura, risposta e turno successivo. App desktop non provata.

Restano da provare nell’app distribuita: esecuzione reale delle istruzioni dell’agente (ASK-019–021), accessibilità con movimento ridotto, foto ancora in preparazione e recupero dopo una risposta concorrente tra due macchine. I test su bus, storico e frame Remote non sostituiscono queste prove.

## Fonti dell'utente

- **F1 — 2026-11-09, sessione corrente:** «facciamo un plan per implementare il nuovo tool ask discutendo insieme [...] il fatto che l'agente restituisca direttamente html permette al tool ask di essere più dinamico [...] Insieme nel plan includi anche le altre piccole correzioni che servono tipo la soglia 3 del setup e robe del genere».
- **F2 — 2026-11-09, sessione corrente:** «la prima opzione», riferita a «Un modulo unico, diviso in sezioni: vedo tutto e modifico liberamente prima di inviare».
- **F3 — 2026-11-09, sessione corrente:** «ricordati che al momento non riesco a rispondere se usi il tool ask».
- **F4 — 2026-11-09, sessione corrente:** «sì assolutamente no invio automatico», in risposta alla proposta di aspettare sempre l'invio esplicito senza spedire opzioni preselezionate dopo inattività.
- **F5 — vincolo preesistente:** `docs/requisiti/laboratorio.md`, F11 del 2026-11-02 e R-LAB-04: screenshot allegabile alla risposta nella scheda ask, associato alla domanda, consegnato con l'invio senza secondo messaggio manuale; bozza conservata riducendo/riaprendo; invio impedito durante preparazione immagini.
- **F6 — 2026-11-09, sessione corrente:** «sì», riferito alla proposta «Aggiungi nota o immagine» in ogni sezione, con area aperta solo quando serve.
- **F7 — 2026-11-09, sessione corrente:** «ho provato una volta a rispondere con un'immagine e ho visto che aveva risposto solo col testo e messo il messaggio con immagine in coda, puoi verificare se si può fare di rispondere direttamente con l'immagine se viene allegata alla risposta?».
- **F8 — 2026-11-09, sessione corrente:** «ok procedi pure con l'implementazione completa. non fare test, non perdere tempo a testare il codice che scrivi, tutti i test vengono fatti quando viene fatta la build per cui non serve fare nulla prima, scrivi solo il codice».

## Requisiti confermati

| ID | Fonte | Requisito e scenario concreto | Approvazione | Implementazione | Verifica |
| --- | --- | --- | --- | --- | --- |
| ASK-001 | F1, F8 | Integrare il nuovo ask HTML di OMP: l'agente compone contenuti e campi diversi nello stesso modulo. Una richiesta contiene scelte, un numero e testo libero e restituisce dati con i nomi dei campi corretti. | Attivo, approvato. | Wrapper `studio-ask.ts` sul builtin OMP e modello `askForm.ts`. | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). |
| ASK-002 | F2, F8 | Un solo modulo a sezioni, tutte accessibili e modificabili prima dell'invio; niente avanzamento obbligatorio domanda per domanda. | Attivo, approvato. | `AskForm.svelte`, riusato nelle superfici. | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). |
| ASK-003 | F4, F8 | Nessun invio automatico, nemmeno di valori preselezionati; invio e annullamento richiedono azioni esplicite. Il vincolo vale nel runtime, non solo nella UI. | Attivo, approvato. | Overlay `ask.timeout: 0`, conto alla rovescia rimosso; policy preservata ai cambi prewalk. | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). |
| ASK-004 | F3, F8 | Risolvere l'impossibilita' di rispondere segnalata dall'utente. Form completo e ripresa dello stesso agente con le risposte corrette, non ripiego seriale. | Attivo, approvato. | Richiesta editor tipizzata, identita' tool/processo e invio tramite owner del bus. | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). |
| ASK-005 | F1, F8 | Riallineare soglia setup 3 senza attivare aggiornamenti o cambiare credenziali. | Attivo, approvato. | `setup.rs` soglia 3 e riferimento upstream aggiornato. | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). |
| ASK-006 | F5, F8 | Preservare R-LAB-04: screenshot associato alla domanda, scelta/incolla nella scheda, preparazione prima dell'invio, consegna con risposta e bozza conservata. | Attivo, approvato ed ereditato. | Annotazioni e allegati nel draft condiviso; invio bloccato durante preparazione/errore. | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). |
| ASK-013 | F7, F8 | Immagine allegata nella risposta ask, non in un successivo messaggio steer/in coda; niente invio del solo testo se un allegato non e' pronto. | Attivo, approvato. | Runtime restituisce testo e immagini nello stesso risultato nativo, con associazioni nei dettagli. | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). |
| ASK-014 | F6, F8 | «Aggiungi nota o immagine» in ogni sezione; area aperta solo quando serve. | Attivo, approvato. | Disclosure per sezione nel modulo condiviso. | Confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). |

## Direzione approvata con F8

- Mantenere il modulo vicino al composer, scorrevole e allargabile per richieste lunghe, secondo `docs/DESIGN.md` (Action-Point Rule).
- Applicare tema, controlli e accessibilità di Studio al contenuto semantico HTML; non eseguire script, stili o navigazioni arbitrarie del modello.
- Preservare note, bozze, stato di attenzione, notifiche e accesso da Companion/Remote; definire una sola consegna autorevole per richiesta e il comportamento dei client concorrenti.
- Aggiornare anteprima da `html` e storico da `details.answers[]`, senza perdere la leggibilità dello storico legacy.
- Separare le correzioni obbligatorie da nuove funzioni opzionali (es. shell fuori contesto e manutenzione gc), che non diventano automaticamente parte della migrazione.

## Evidenze dell'indagine precedente alla migrazione

- Runtime installato verificato nell'indagine precedente: `omp/18.18.3`.
- Il nuovo tool usa `{ html }` e risultati `details.answers[]`; il contesto RPC upstream non offre `ui.formDialog` e il tool usa il percorso campo per campo. Questo non dimostra che l'utente riesca a rispondere: F3 prevale su quella deduzione.
- Prova diretta precedente con i moduli reali: `askResult.ts` non estrae le risposte da `answers[]`; `askStream.ts` non estrae domande da `html`.
- `npm run check:commands` nella precedente indagine: PASS, 47 builtin. Nessun nuovo comando da aggiungere dimostrato da quel controllo; non è prova del funzionamento di ask.
- Setup: Studio usa soglia 2 in `src-tauri/src/setup.rs`; upstream 18.18.3 usa 3 in `packages/tui/src/setup/setup-version.ts`.

Fonti ufficiali: [release v18.18.3](https://github.com/can1357/oh-my-pi/releases/tag/v18.18.3), [tool ask](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/coding-agent/src/tools/ask.ts), [RPC](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/coding-agent/src/modes/rpc/rpc-mode.ts), [setup](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/tui/src/setup/setup-version.ts). Rapporto locale di dettaglio: `ricerca/omp-18.18.3-impatto-studio-2026-11-09.md`.

## Decisioni di implementazione

- `studio-ask.ts` usa i moduli pubblici del runtime per form e immagini e `ctx.invokeTool` per il builtin `ask`. Il contesto UI pubblico e' condiviso fra tool ed estensioni RPC: il wrapper installa `formDialog` per la durata della chiamata esclusiva e lo ripristina sempre.
- Il canale editor trasporta il modello canonico e una busta di risposta; i valori nominati restano separati da note e immagini. Il wrapper valida tutti gli allegati prima di completare il tool nativo e compone un solo risultato multimodale.
- `promptBus` governa la consegna sul proprietario e l'ack alle finestre secondarie; bozze e stato degli allegati restano associati alla richiesta. La PWA conserva la propria bozza in memoria per host/progetto/richiesta.
- Piccole correzioni incluse: anteprima HTML, storico `answers[]` e legacy, rimozione auto-invio e soglia setup 3. Nuove funzioni shell/manutenzione/provider fuori scope.

## Verifiche del nuovo comportamento

| Data | Requisiti | Scenario e risultato | Prova |
| --- | --- | --- | --- |
| 2026-11-09 | ASK-001…014 | Modulo unico, invio solo esplicito, note e immagini nello stesso risultato, bozza conservata, Companion, Remote e soglia di setup. L'utente li ha usati sull'app e il comportamento è quello atteso. | Utente, 2026-11-09: «ho provato tutto funziona». |
| 2026-11-16 | ASK-001 (regressione su omp 18.21.0) | omp 18.21 ha rinominato `pi-tui/html-form/media` in `pi-tui/media` (`loadFormImage` → `loadMedia`): l'import statico faceva fallire il caricamento di `studio-ask.ts` («Cannot find package '@oh-my-pi/pi-tui'»), quindi il modulo `ask` non esisteva più nella GUI. Ora il caricatore prova il modulo nuovo e ricade su quello vecchio. Verificato che l'estensione si carica senza errori su `omp/18.21.0` e su `omp/18.20.2`; flusso completo del modulo nell'app non esercitato. | `omp -p --no-session --no-tools -e extensions/studio-ask.ts` su entrambi i binari: nessun «Failed to load extension». |
| 2026-11-23 | ASK-001, ASK-004 (omp 19.1.1) | Riproduzione su un contesto UI di prova con getter `formDialog` senza setter: il wrapper precedente falliva alla prima domanda e all'apertura della successiva; con `8c3cf40` due chiamate consecutive completano il modulo e il getter torna disponibile. App desktop non esercitata. | Sessione `01a20740`; struttura del contesto verificata nel binario omp 19.1.1. |

## Cutover proposto: comportamenti esistenti

Non è approvata alcuna rimozione oltre all'invio automatico esplicitamente rifiutato in F4. Una modifica tecnica al contratto non autorizza a cancellare una funzione utente.

| ID / comportamento | Esito proposto | Destinazione o motivo |
| --- | --- | --- |
| ASK-001, ASK-002 — domande a passi | Spostato, scelta approvata F2 | Campi e sezioni nello stesso modulo; tutte le risposte modificabili fino all'invio. |
| ASK-003 — conto alla rovescia e invio dei default | Rimosso, conferma esplicita F4 | Attesa dell'invio o annullamento dell'utente; nessun timer UI o runtime può confermare. Non rimuovere timeout tecnici di rete o rilevamento di processo terminato. |
| ASK-006 / R-LAB-04 — screenshot nella risposta | Mantenuto | Allegati alla domanda/campo del modulo, con preparazione, anteprima e consegna esplicita. |
| Note, risposte libere e delega esplicita all'agente dove già disponibili | Mantenuto, migrazione da definire | Non cancellate dal solo fatto che upstream ha cambiato il formato dei dettagli; distinguere dati del form e annotazioni dell'utente. |
| ATT-003 — stato domanda distinto dall'attesa automatica | Mantenuto | Scheda interattiva vicino al composer e traccia leggibile nello storico; non convertire domanda pendente in fine lavoro. |
| R-REM-05 — domande in chat e richiamo su Remote | Mantenuto | Accesso al modulo senza cambiare progetto/corsia o perdere la bozza per arrivi altrove. |
| Vecchie conversazioni con ask questions/results | Mantenuto | Lettura dello storico legacy; non riattivare per questo il vecchio contratto delle nuove richieste. |
| Isolamento Laboratorio e automazioni in sola lettura | Mantenuto | Nessun tool o permesso aggiunto per il solo fatto di poter mostrare un modulo. |

## Scenari di accettazione proposti

Questa matrice è lo scenario provato dall'utente il 2026-11-09 sull'app. Esito: «ho provato tutto funziona».

| Scenario | Requisiti | Risultato richiesto |
| --- | --- | --- |
| Form misto reale | ASK-001, ASK-002, ASK-004 | Radio, checkbox, select, numero, testo e campo multilinea nello stesso modulo; risposta JSON con nomi, tipi e valori coerenti col runtime OMP; stesso agente riprende dopo un unico invio. |
| Inattività con opzioni preselezionate | ASK-003 | Trascorsa una scadenza di prova, anche con default globali OMP contrari, zero risposte inviate; richiesta ancora pendente. |
| Riduzione e cambio progetto/corsia | ASK-002, ASK-006 | Si torna alla richiesta con valori, note e screenshot ancora presenti; nessun invio implicito. |
| Dato non valido o immagine in preparazione | ASK-001, ASK-006 | Invio impedito con spiegazione vicino al campo/allegato; il resto della bozza resta. |
| Errore di consegna | ASK-004 | Modulo e allegati restano disponibili; errore esplicito; un nuovo invio deliberato non duplica una risposta già consegnata. |
| Risposta da più superfici | ATT-003, R-REM-05 | GUI, Companion e Remote si riferiscono alla stessa richiesta/processo; una sola risposta accettata; altre superfici aggiornate, nessuna doppia consegna di immagini. |
| Annullamento o processo terminato | ASK-003, ASK-004 | Nessun default spedito; stato annullato/scaduto distinto dalla risposta inviata; niente risposta destinata a una nuova sessione. |
| Screenshot nel Laboratorio | ASK-006, ASK-013, R-LAB-04 | Scegli/incolla, riduci/riapri, invia: l'immagine è un blocco del risultato della stessa chiamata ask ed è associata alla domanda; nessun messaggio steer, follow-up o elemento in coda creato dall'allegato; permessi Lab immutati. |
| Anteprima e storico | ASK-001, ATT-003 | Nessuna interazione sul markup incompleto; nuovo storico con domande/risposte reali; vecchio storico ancora leggibile; ripresa sessione non inventa un dialogo vivo. |
| HTML/SVG non attendibile | ASK-001 | Nessuno script, handler, navigazione o accesso arbitrario a file/API Tauri; immagini e diagrammi ammessi tramite percorsi controllati, contenuto non supportato segnalato quando significativo. |
| Setup precedente/corrente | ASK-005 | Profilo con soglia 2 segnalato precedente; soglia 3 completa; credenziali e preferenze intatte; nessuna attivazione implicita di auto-update. |
| Temi, tastiera e schermi piccoli | ASK-002, ATT-005, R-REM-05 | Tema chiaro/scuro, IT/EN, focus e tabulazione corretti; Invio in textarea non spedisce il modulo; nessun campo o pulsante irraggiungibile per overflow. |
| Allegato non consegnabile | ASK-013 | Immagine ancora in preparazione, errore di staging, dimensione non accettata o modello senza supporto immagini: feedback esplicito e bozza conservata; nessun invio del solo testo o accodamento silenzioso. |
| Nota o immagine per sezione | ASK-014 | L'area non occupa spazio aperta finché non richiesta; quando contiene una nota o un allegato resta riconoscibile e non si svuota riducendo la scheda. |

## Requisiti della proposta approvata con F8

Fonte P1: proposta dell'assistente del 2026-11-09, approvata per l'implementazione completa con F8. ASK-007…012 restano attivi: codice scritto nei moduli indicati sotto e confermato dall'utente il 2026-11-09 sull'app («ho provato tutto funziona»). Non sostituiscono gli ID gia' confermati.

| ID | Proposta | Scenario concreto |
| --- | --- | --- |
| ASK-007 | Contenuto semantico HTML con stile Studio, controlli accessibili, immagini/SVG tramite percorsi controllati; nessun codice o stile arbitrario nella WebView. | Un modulo mostra spiegazione, diagramma e campi; markup ostile non esegue codice né legge file arbitrari. |
| ASK-008 | Note e screenshot associati a campi/sezioni, risposta libera dove prevista e «Decidi tu» esplicito preservati; annotazioni distinte dai valori HTML. | Una nota non diventa un'opzione selezionata o il valore invalido di un campo numerico; delegare non finge una compilazione valida. |
| ASK-009 | Bozza legata a richiesta/processo, unica consegna autorevole tra superfici e invio ripetibile solo dopo errore certo; annullamento e richiesta orfana distinti da risposta. | Desktop e Remote rispondono insieme: un solo esito, nessun allegato duplicato, nessuna risposta al processo sbagliato. |
| ASK-010 | Anteprima del nuovo form e storico nuovo/legacy leggibile senza inventare campi o risposte dal markup incompleto. | Una vecchia sessione e una nuova mostrano le decisioni reali; una risposta scaduta non viene mostrata come conferma esplicita. |
| ASK-011 | Migrazione di tutte le superfici che già presentano ask: chat principale, corsie, Lab, Companion e Remote; nessun auto-invio nelle sessioni avviate da Studio, incluse quelle terminale con UI nativa. | La stessa richiesta resta gestibile dal punto di accesso scelto; nessuna configurazione di sessione rimette un timeout mentre l'utente compila. |
| ASK-012 | Modulo vicino al composer, corpo scorrevole ed espansione per richieste lunghe, tema chiaro/scuro, IT/EN, tastiera e focus; invio esplicito anche da tastiera. | Si compila un modulo lungo su schermo piccolo; Invio in textarea inserisce una riga; il comando di invio conferma solo dati validi. |

## Decisione tecnica proposta e limite della ricerca

- **Confermato dal sorgente:** il contesto RPC upstream non implementa `formDialog`; `ctx.ui.editor` può già trasportare contenuto testuale e una decisione JSON, come nella revisione Piano di Studio.
- **Strada locale implementata ed esercitata dall'utente il 2026-11-09:** wrapper del tool standard `ask`, input HTML invariato, parser e tool nativo riusati; il form intero viaggia sul canale editor. Nessuna modifica all'eseguibile installato. La prova sull'app è «ho provato tutto funziona».
- **Nessun blocco export dedotto dai soli package.json:** sia pi-tui sia coding-agent dichiarano subpath wildcard; non è corretto considerarli limitati a file piatti e concludere che parser o AskTool siano sicuramente inaccessibili. Il loader embedded del binario va verificato realmente.
- **Nessuna modifica all'exe installato, import da percorsi interni assoluti o copia divergente del parser.** Se la strada locale non soddisfa il contratto completo, il form intero richiede un'integrazione RPC upstream verificabile. Non sostituire il risultato con il ripiego seriale che l'utente segnala non utilizzabile.
- **No-timeout:** upstream definisce `ask.timeout` in secondi, con 0 per disabilitarlo. Il piano deve applicarlo tramite overlay di sessione GUI, PTY, Lab e automazioni senza toccare il profilo globale. Verificare che la riscrittura dell'overlay prewalk non elimini la policy.

Fonti aggiuntive: [exports pi-tui](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/tui/package.json), [exports coding-agent](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/coding-agent/package.json), [adapter strumenti](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/coding-agent/src/extensibility/extensions/wrapper.ts), [delega al builtin](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/coding-agent/src/extensibility/extensions/runner.ts).

### Precisazione sulla policy di timeout

Verificato nel sorgente upstream `packages/coding-agent/src/modes/settings.ts`: `ask.timeout` ha default 0; `askTimeoutMs` restituisce `undefined` quando il valore è 0. La policy Studio serve quindi anche contro un'eventuale impostazione utente non nulla, senza riscriverla globalmente. La stessa impostazione limita le richieste di approvazione `cfg://`: disabilitarne il timer non deve mai equivalere a concedere un'approvazione. Permessi e azioni sensibili restano soggetti alle regole esistenti.

## Indagine sulla consegna diretta delle immagini — 2026-11-09

La segnalazione F7 è la riproduzione del difetto; non è stata ripetuta con un'altra chiamata all'agente.

- **Causa confermata dal codice:** `AskCard.svelte:611-641` costruisce `imageSteers`; `AgentSession.submitAskAnswers` (`session.svelte.ts:4334-4362`) invia prima `{ answers }` e poi un comando `steer` per ogni gruppo di immagini. Il fallback di errore rimette gli allegati nel composer. È quindi una consegna separata, non un'immagine incorporata nel risultato ask.
- **Contratto upstream confermato:** `AgentToolResult.content` (`packages/agent/src/types.ts:1047-1049`) e `ToolResultMessage.content` (`packages/ai/src/types.ts:1401-1405`) accettano sia `TextContent` sia `ImageContent`. Il formato immagine contiene tipo, MIME e dati base64. Studio usa già risultati testo+immagine in `extensions/studio-diagram.ts:798-814` per gli snapshot di `studio_preview`.
- **Limite del tool ask stock:** `packages/coding-agent/src/tools/ask.ts` restituisce attualmente solo un blocco testo con il JSON delle risposte; immagini mostrate dentro il form e immagini allegate dall'utente alla risposta sono due percorsi distinti. Aggiungere un campo `images` alla vecchia risposta UI o un tag `<img>` nel JSON non cambia automaticamente quel risultato.
- **Decisione per il piano:** l'adattatore runtime deve ricevere una busta con dati, annotazioni e allegati preparati da Studio, validarli per la richiesta/processo proprietari e produrre un unico risultato con blocchi testo e immagine. Conservare dati serializzabili del form e riepiloghi in `details`, senza usarli come sostituto dei blocchi immagine che il modello deve vedere.
- **Vincolo di consegna:** nessun risveglio dell'agente con il solo testo prima che tutti gli allegati siano accettati. Rimuovere dal nuovo percorso `buildAskImageSteers` e la consegna separata quando resi obsoleti dalla migrazione, non introdurre un altro messaggio invisibile in coda.
- **Stato della fattibilità:** supporto multimodale del contratto verificato sui sorgenti ufficiali; risposta ask con immagine nel nuovo adattatore sul binario stock ancora da esercitare in ASKP00/ASKP04. Non è una correzione già applicata o una prova che il modello abbia visto lo screenshot.

Fonti ufficiali: [AgentToolResult](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/agent/src/types.ts#L1047-L1049), [ToolResultMessage e ImageContent](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/ai/src/types.ts#L1401-L1405), [ask stock](https://github.com/can1357/oh-my-pi/blob/v18.18.3/packages/coding-agent/src/tools/ask.ts).

## Mappa del codice — 2026-11-09

| Requisiti | Moduli |
| --- | --- |
| ASK-001, ASK-003, ASK-004, ASK-005 | `extensions/studio-ask.ts`; `src/lib/agent/askForm.ts`; overlay in `src-tauri/src/rpc/mod.rs` e `pty/mod.rs`; soglia in `setup.rs`. |
| ASK-002, ASK-007, ASK-008, ASK-012, ASK-014 | `AskForm.svelte`, `Chat.svelte`, `AskCard.svelte`; controlli canonici, SVG immagine inerte sanificata, disclosure e allegati; testi `ask_form_*` IT/EN. |
| ASK-006, ASK-009, ASK-013 | `session.svelte.ts`, `promptBus.ts`, `sessionRegistry.ts`, `askAnswers.ts`; bozze con pending/errori media, owner e richiesta/ack, risultato testo+immagini nel wrapper runtime. |
| ASK-010 | `askStream.ts`, `AskStreamPreview.svelte`, `askResult.ts`, `AskTrace.svelte`; nuovo schema e lettura delle conversazioni legacy. |
| ASK-011 | Store e viste Companion, proiezione/comandi Remote, protocollo relay, `AttentionCard.svelte`, store bozze PWA; stesso modulo nelle superfici grafiche e timeout disabilitato anche nel PTY nativo. |

I limiti dei frame non autorizzano invii parziali: errore esplicito e bozza conservata. Nel client Remote il budget di preparazione immagini e' ridotto rispetto al collegamento RPC locale per rispettare il frame WebSocket completo. Questa mappa documenta il codice scritto, non prove di riuscita.

## Correzione del 2026-11-28 (polish di stabilità)

ASK-009, ASK-004: una risposta che porta un `requestId` senza corrispondenza (domanda già chiusa e sostituita da un'altra nella stessa corsia) ora fallisce chiusa in `sessionRegistry.ts` e in `companion.respondUi`, invece di ripiegare sulla corsia e rispondere alla domanda nuova. I payload storici senza `requestId` seguono le regole di prima. `promptBus.ts` pota le richieste chiuse conservando gli id per la regola «la prima risposta vince». Prova: caso E1 in `test/agent-session-recovery.test.ts`, `test/prompt-bus.test.ts`, `test/lanes-routing.test.ts`. Piano: `docs/PLAN.md`, «Polish di stabilità dopo la multi-istanza».

## Correzioni del 2026-11-28 (review completa pre-1.11.0)

Piano: `docs/PLAN.md`, «Correzioni pre-1.11.0». Test scritti prima della correzione e falliti sul codice precedente.

- **ASK-003 (RV-A1):** un modulo `ask` aperto resta visibile dopo un reload della finestra o l'apertura da un'altra macchina: il frame ripetuto si attiva se lo storico ha la tool call `ask` senza risultato, e ogni ricostruzione dello storico sblocca un modulo parcheggiato. Prova: `test/agent-session-recovery.test.ts`, «Modulo ask dopo un reload». Scenario reale con due macchine ancora da eseguire.
- **ASK-007 (RV-A3):** SVG oltre 4 KB nel modulo arrivano completi; i primi 4 KB servono solo a riconoscerli. Prova: `test/studio-ask-media.test.ts`.
- **ASK-009 (RV-A4):** una bozza della Companion arrivata dopo la chiusura della domanda non viene più memorizzata. Prova: `test/prompt-bus.test.ts`, «4c».

## Versione minima per il parser HTML (S11-O1, 2026-11-30)

ASK-001 e ASK-004 richiedono `omp 19.2.0` o successivo: il parser `tools/html-form/*` esiste da quella versione e il ripiego su `pi-tui/html-form` è stato tolto perché su omp 19.3 faceva rifiutare l'intera estensione. Sotto la soglia la domanda fallisce con un errore esplicito che chiede di aggiornare omp; Studio intanto propone l'aggiornamento dal chip e dal passo Motore (SET-010, SET-021). Prova automatica: `setup::tests::versione_minima_di_omp`, `test/studio-ask-media.test.ts`; scenario reale su 19.1, 19.2 e 19.3 da eseguire.

## Verifiche mirate del 2026-12-13

ASK-003/004/009 — `test/ask-form-session.test.ts`, `test/prompt-bus.test.ts` e `test/companion-attention.test.ts` superati: ripresa della domanda dopo un riaggancio e risposta tardiva mentre è già presente la domanda successiva. Non verificato il passaggio fra due macchine fisiche.

## Blocchi di omp 19.4 nel modulo (T11-O2, T11-O3, 2026-12-01)

omp 19.4 aggiunge al parser HTML due forme che Studio non conosceva, e per entrambe il difetto era visibile all'utente.

- **Diagrammi Mermaid (T11-O2, ASK-001, ASK-004).** `<pre class="mermaid">` e `<pre><code class="language-mermaid">` diventano un blocco `{kind:'mermaid'}`: non riconosciuto, `parseAskFormRequest` restituiva `null` e Studio apriva un editor con la busta JSON del modulo, dove ogni invio veniva rifiutato. Ora il blocco è nel modello, `AskForm.svelte` lo disegna con un renderer passato dal contenitore (desktop, Companion e PWA riusano `MermaidDiagram.svelte`) e mostra sorgente ed errore se il diagramma non compila. Un blocco che Studio continua a non conoscere viene rifiutato da `studio-ask.ts` con un errore esplicito per l'agente, prima di aprire il modulo: la busta illeggibile non arriva più all'editor generico.
- **Carte sì/no (T11-O3, decisione D-T2).** `<booldeck><card name=…>` produceva un modulo senza domande e l'invio contava tutte le carte come saltate. Ora `askForm.ts` porta `FormCard`, `AskForm.svelte` disegna un sì/no per carta con «Salta questa carta», e la risposta torna `{nome: true|false}`: le carte non risposte restano fuori. omp 19.4 rifiuta da sé i moduli che mescolano campi e carte, quindi il misto è coperto dal modello ma non nasce dal parser.
- **Nessun subagente annidato (T11-O4).** In rpc omp 19.4 imposta `task.maxRecursionDepth = 1`. Piano, Laboratorio, corsie e «Allinea tutto» chiedono subagenti solo all'agente principale e i loro prompt non ne chiedono altri: nessuna modifica necessaria.

Prove automatiche: `test/ask-form-blocks.test.ts`, `test/studio-ask-form.test.ts`, `test/ask-form-session.test.ts`, `test/ask-tool.test.ts`, `test/studio-ask-media.test.ts`; `npm run check` senza errori. Scenario reale con diagramma e con carte su desktop, Companion e Studio Remote ancora da eseguire.
