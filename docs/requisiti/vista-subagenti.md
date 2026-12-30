# Vista dei subagenti — registro dei requisiti

## Stato del documento

Requisiti approvati il 2026-11-28 (risposta dell'utente via `ask`) e implementati lo stesso giorno contro omp 18.x, che nel `progress` di ogni subagente invia `resolvedModel` (selettore `provider/modello`), `resolvedThinkingLevel`, `resolvedModelIsFallback`, `contextTokens`/`contextWindow`, `cost` e `retryState`.

## Fonte

Utente, 2026-11-28: «dobbiamo rivedere la vista subagenti per renderla più informativa, va bene il nome e cosa sta facendo, serve però vedere almeno sicuro provider e modello in uso per ogni subagente, poi non so se altro».
Scelte nel modulo `ask` dello stesso giorno: livello di ragionamento, avviso di ripiego, tipo di agente, occupazione del contesto, costo, stato di retry; provider con nome leggibile; applicazione a vassoio, traccia in chat e cassetto. Scartati: ruolo modello, token consumati, avanzamento dichiarato.

## Requisiti

| ID | Stato | Requisito | Scenario concreto |
|---|---|---|---|
| VSUB-001 | approvato / implementato | Ogni riga di subagente mantiene nome e attività corrente e aggiunge una riga di metadati con provider (nome leggibile, es. «Anthropic», «ChatGPT») e modello effettivamente in uso (`resolvedModel`). Prima che omp risolva il modello la riga non inventa valori. | Un subagente `ReviewAuth` su `anthropic/claude-sonnet-4-5` mostra sotto il nome «Anthropic · claude-sonnet-4-5». |
| VSUB-002 | approvato / implementato | La riga di metadati mostra il livello di ragionamento (`resolvedThinkingLevel`) quando noto. | Subagente con effort `high` → «… · high». |
| VSUB-003 | approvato / implementato | Se omp segnala che il modello è un ripiego (`resolvedModelIsFallback`), la riga lo evidenzia con un'etichetta di avviso. | Il modello richiesto non è disponibile e omp usa un fallback: compare «ripiego». |
| VSUB-004 | approvato / implementato | Il tipo di agente (`agent`: task, scout, reviewer…) compare quando è diverso dal nome mostrato. | Subagente `ReviewAuth` di tipo `reviewer` → «reviewer» fra i metadati; un subagente chiamato `scout` di tipo `scout` non lo ripete. |
| VSUB-005 | approvato / implementato | Occupazione del contesto in percentuale (`contextTokens / contextWindow`) con i valori assoluti nel tooltip. | 76.000 token su 200.000 → «38% contesto». |
| VSUB-006 | approvato / implementato | Costo del singolo subagente quando maggiore di zero. | «$0.21». |
| VSUB-007 | approvato / implementato | Durante un retry automatico (`retryState`) la riga mostra «riprova N/M» con l'errore nel tooltip; a retry concluso l'etichetta sparisce. | Errore 529 del provider: «riprova 2/3»; al successo l'etichetta non resta appesa. |
| VSUB-008 | approvato / implementato | Le stesse informazioni compaiono nel vassoio sopra il composer, nella traccia espandibile dei subagenti in chat e nell'intestazione del cassetto del transcript. Nella traccia il nome mostrato è l'identità del subagente, come nel vassoio, e il tipo passa fra i metadati. | Aprendo il cassetto di `ReviewAuth` l'intestazione mostra provider, modello e gli altri metadati sotto il nome. |
| VSUB-009 | attivo, 2026-12-15 | Il vassoio compare durante il lavoro anche se la sottoscrizione iniziale scade con omp occupato e dopo un riaggancio alla chat. Uno snapshot vecchio non annulla un esito live; voci finite e storico ricostruito non creano falsi subagenti attivi. | Utente: «aveva lanciato dei subagenti ma non si vedeva il blocco sopra il composer finché non sono uscito e rientrato». All'avvio della chat un `set_subagent_subscription` va a vuoto e i primi eventi si perdono: i tentativi successivi riattivano gli eventi e `get_subagents` mostra i sei subagenti già in corso senza riaprire la schermata. |
| VSUB-010 | approvato il 2026-12-23 (questionario S87/S88) / implementato | Un subagente fermo mostra la causa in parole semplici, l'ultimo passo riuscito e i file modificati con gli strumenti di scrittura; se ha eseguito comandi lo dice. Una voce sola per causa fra i risultati arrivati insieme. Una causa non riconosciuta resta con le parole di omp; il messaggio originale si apre a richiesta. | Due subagenti fermi per il limite di 5 ore e uno per tentativi esauriti: due voci, la prima con due nomi e l'ora di azzeramento. |
| VSUB-011 | approvato il 2026-12-23 / implementato | Un subagente fermato su richiesta non appare come un errore. | omp segna `failed` un lavoro annullato: Studio dice «Fermato su richiesta». |
| VSUB-012 | approvato il 2026-12-28 (modulo `ask`) / implementato | La sezione aperta della barra del vassoio si riconosce da una tinta neutra (`--bg-active`), senza sottolineatura colorata; pallini, conteggio e freccia restano. Vale anche per Todo e Coda, che usano lo stesso controllo. | Utente: «non mi piace la barra sotto quando l'elenco dei subagenti è aperto». Con cinque subagenti al lavoro si apre l'elenco: tinta dietro «5 al lavoro», freccia in su, nessuna riga azzurra. |
| VSUB-013 | attivo, scelta di massima del 2026-12-30 (modulo `ask`); forma da scegliere sulle tavole | Per ogni subagente si capisce che cosa ha ricevuto (incarico e contesto comune), che cosa sta facendo, con chi parla e che cosa ha restituito, senza JSON grezzo. | Utente: «ora è molto difficile in realtà capire cosa sta facendo un subagente, se c'è dialogo o no, cosa ha ricevuto e cosa ha restituito». |
| VSUB-014 | attivo, 2026-12-30; anteprima V4 da approvare | I messaggi fra agenti, compresi quelli fra due subagenti (`irc:relay`, oggi «Irc Relay»), non compaiono nel flusso della chat: si leggono nel subagente aperto, con mittente, destinatario e ora. | Utente: «qualcosa arriva in chat come IRC Relay mi turba un po'»; «sicuro non nella chat». ParteCoda scrive a ParteComposer: nessuna riga in chat, l'ultimo messaggio è nel riquadro di entrambi. |
| VSUB-015 | attivo, scelta la variante A il 2026-12-30; anteprima V4 da approvare | Il subagente aperto prende il posto dell'elenco nello stesso riquadro sopra il composer; «Tutti» torna all'elenco. Scartati: scheda accanto ai file, sostituzione della chat, chat in piccolo, riquadro dalle icone, comandi nelle righe. | Utente: «la A sia la migliore le altre non mi piacciono». |
| VSUB-016 | attivo, 2026-12-30 | Senza interazione i subagenti restano come oggi: riga in chat e segni di stato sopra il composer. La revisione riguarda solo l'elenco che si espande dal pulsante e ciò che si apre cliccando un subagente. | Utente: «di default i subagenti devono restare come sono adesso se non ci interagisco». Partono quattro subagenti: chat e vassoio identici a prima. |
| VSUB-017 | attivo, 2026-12-30 | La vista risponde subito a tre domande: se il subagente è bloccato, che cosa gli ha chiesto l'agente principale, che cosa ha risposto. | Utente: «capiterà pochissime volte, per motivi molto specifici». Un subagente è sullo stesso passaggio da 9 minuti: lo si capisce senza leggere la conversazione. |
| VSUB-018 | attivo, 2026-12-30 | Nessun colore per la sola attesa: il tempo sullo stesso passaggio è testo neutro. I colori sono solo per errori e avvisi. | Utente: «Non rendiamo ambra nulla solo per attesa, i colori sono solo per errori o avvisi». Passaggio fermo da 9 minuti: «da 9 min» in grigio. |
| VSUB-019 | attivo, 2026-12-30; anteprima V4 da approvare | Richieste e risposte lunghe mostrano un estratto e si aprono intere in lettura, con il Markdown e il contesto comune in fondo alla richiesta. | Utente: «le richieste sono molto grandi». Misura locale: 1.747 richieste, un quarto oltre 2.440 caratteri, massimo 7.662; 742 risposte, metà oltre 3.432. |

**Confine (utente, 2026-12-23):** «la gestione dei subagenti è in mano a omp, la nostra è solo una visualizzazione». Nessun pulsante per riprendere o riassegnare. Schede scartate: M61 e M92 (omp ha già i messaggi fra agenti; nessuna attesa circolare in 1.097 subagenti di 60 giorni), M77 per il tentativo pilota, M83, M84 (i file sono già nella cartella di lavoro: una quarantena sarebbe finta).

**Eccezione al confine (utente, 2026-12-30):** solo per la quota, Studio può cambiare il modello di un subagente al lancio (SUB-010…012 in `subagenti-modello.md`).

## Verifiche

| Data | Requisiti | Scenario | Esito | Prova |
|---|---|---|---|---|
| 2026-12-28 | VSUB-012 | Vassoio reale con cinque subagenti attivi, Todo e Coda: apertura di Subagenti e poi di Coda | superata in WebKit con dati simulati; app desktop da provare | Tinta neutra sulla sola sezione aperta, nessuna ombra, testo delle etichette allineato come da chiuso |
| 2026-12-23 | VSUB-010, VSUB-011 | Risultati reali di omp: cause uguali unite, annullamento distinto, causa sconosciuta, ripresa fallita; lettura del transcript fino al momento dell'arresto | superata | `test/subagent-failure.test.ts`, `cargo test subagent_trace` |
| 2026-11-28 | VSUB-001…007 | Derivazione dei metadati da `AgentProgress` (selettore con slash annidati, ripiego, contesto, costo, retry solo in esecuzione, tipo uguale al nome) | superata | `npm test` (`test/subagent-model.test.ts`) |
| — | VSUB-001…008 | Subagenti reali nell'app desktop: vassoio, traccia e cassetto | da verificare dall'utente | — |
| 2026-12-15 | VSUB-009 | Sottoscrizione scaduta, snapshot annidato all'insediamento, esito live più recente di uno snapshot vecchio; vassoio con sei eventi live e clic su Principale nella barra | superata in WebKit con IPC simulato | `npm test -- --file agent-session-recovery.test.ts`; fixture Svelte con `ComposerTray` e `AgentSession` reali; prova desktop da ripetere in app. |
