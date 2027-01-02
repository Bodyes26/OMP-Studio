# Companion — registro dei requisiti

**Origine:** task S76, S77, S78 (schede C47, M751–M757, M759, M761, M762). **Approvazione:** questionario del 2026-12-22.

## Fonti

- **F1 — Uso reale, 2026-12-22:** «ho sempre quella finestra companion sul monitor […] ci scrivo quello che mi hanno detto collegandolo subito al progetto. Così poi è salvato come task» e «mi permette di rispondere immediatamente senza […] mettere focus su studio. I due utilizzi principali sono questi: quindi salvare velocemente e scrivere e rispondere velocemente.»
- **F2 — Allineamento:** «Possiamo portare le ultime modifiche che abbiamo fatto all'ASK […] e al Composer per renderli pari pari.»
- **F3 — Da leggere:** «leggo la chat da studio. E comunque mi rimane nel companion come da leggere. […] lì devo andare a cliccare OK, è un po' una noia.»
- **F4 — Progetti chiusi:** «se non ho il progetto aperto su studio, non posso salvare il task dalla companion».
- **F5 — Questionario:** elenco fermo «sì»; ritiro notifiche «Mac e Windows»; silenzio «solo progetto»; S78 eliminato.
- **F6 — Avviso di fine turno, 2026-12-28:** «ancora più fastidioso è che la companion mi fa vedere solo quello come messaggio di qualcosa da vedere quando guardo la riga piccola nella colonna a destra». Scelta con `ask`: «L'inizio della risposta finale dell'agente, senza avviso».
- **F7 — Voci doppie, 2026-12-28:** «quando faccio # per cercare un progetto e scrivo "studio" o "omp" mi compaiono tre progetti diversi […] nella topbar per esempio è giusto c'è solo una volta». Correzione in tre punti approvata: «sì implementa».
- **F8 — Nomi dei rami, 2026-12-30:** «perché qua mi fa vedere i nomi dei rami come "principale" e "wt-23" mentre i branch si chiamano "main" e "zoom/scorrimento Design" […] devono esserci gli stessi nomi sempre, terrei i nomi dei branch».
- **F9 — Impostazioni, 2027-01-01:** «secondo me sta scelta per nascondere la companion fa cagare, impostiamo che sarà sempre così: se non è pinnata si può chiudere con esc o click fuori. Può essere sicuramente più utile dare come impostazione la possibilità di scegliere la scorciatoia da tastiera che apre la companion. […] può essere sicuramente più utile una spiegazione della finestra companion per spiegare cosa fa, per cosa può essere utile ecc. Terrei l'opzione in Generale». Precisazione dello stesso giorno: «con la finestra pinnata ora esc non dovrebbe chiuderla esatto, solo con scorciatoia o con la puntina».

## Requisiti

| ID | Stato | Requisito | Scenario | Fonte |
| --- | --- | --- | --- | --- |
| CPN-001 | attivo | Una risposta letta in Studio non resta «da leggere» nel Companion, e «OK» nel Companion vale in Studio. Una risposta senza fine turno registrato (sessione ripresa, turno interrotto) non è da leggere, come in Studio. | Turno concluso con Studio in secondo piano, poi lettura in chat: la riga sparisce senza «OK». | F3 |
| CPN-002 | attivo | Un task si salva anche in un progetto locale chiuso, scelto con `#`. Il progetto non si apre. Un nome uguale preferisce il progetto aperto; un nome citato nel testo senza `#` non sceglie mai un progetto chiuso. | Studio con A aperto e B chiuso: `#B` + testo → task nella coda di B, visibile all'apertura. | F4 |
| CPN-003 | attivo | Con puntatore o tastiera sull'elenco le righe restano ferme: lo stato si aggiorna, una voce chiusa si disattiva sul posto, i nuovi si contano a parte. Le righe si riordinano all'uscita o dopo 8 secondi senza movimento. | Mouse sulla riga B, si chiude A e arriva C: B resta sotto il puntatore, A è disattivata, compare «1 arrivo». | F5, C47 |
| CPN-004 | attivo | La notifica di una domanda si ritira quando la domanda è chiusa, da qualunque dispositivo, su macOS e Windows. Le altre notifiche del progetto restano. Una domanda chiusa prima dell'invio non notifica. | Domanda notificata, risposta dal telefono: la notifica sparisce. | F5, M755 |
| CPN-005 | attivo | «Silenzia questo progetto» ferma notifiche di sistema e lampeggio per tutte le copie, su questa macchina, finché non si riattiva. Domande ed esiti restano visibili e contati. | Progetto silenziato con domanda: badge e Companion la mostrano, nessuna notifica. | F5, M762 |
| CPN-006 | attivo | I due composer del Companion hanno la palette `@` della chat e le immagini come nella chat; la risposta accetta immagini. Le immagini di una domanda si ingrandiscono. | Incollare uno screenshot nella risposta e inviarlo; citare un simbolo in un nuovo task. | F2 |
| CPN-007 | attivo | Una risposta che finisce con una domanda, senza ask, è un turno concluso «da leggere». Si risponde con testo libero o con i suggerimenti del composer della chat, che riempiono il campo senza inviare. Il riconoscimento resta nella finestra principale e su Remote. | «Ho finito. Vuoi che pubblichi?»: la card dice «Completato», con campo libero e suggerimenti. | Utente, 2026-12-28: «togliamo dalla companion il riconoscimento smart di una domanda anche se l'agente non ha usato il tool ask» |
| CPN-008 | attivo | La riga piccola di «Da leggere» mostra l'inizio della risposta finale, in prosa senza markdown, anche per una sessione ripresa. L'avviso di fine turno non compare nel Companion. Lo stesso testo vale per il riepilogo sul telefono. | Turno con `git push` concluso in un altro progetto: la riga dice «Pubblicata la Nightly…», non «Ha eseguito git push». | F6 |
| CPN-009 | attivo | `#` elenca ogni progetto una volta, con lo stesso raggruppamento della barra, e sceglie la copia di questa macchina. Un progetto chiuso la cui cartella non esiste più non compare. Domande, risposte e lavori in corso restano distinti per copia. | Progetto su Mac e PC, più una vecchia cartella spostata: `#omp` sul Mac mostra una voce e il task va nella coda locale. | F7 |
| CPN-010 | attivo | Un task per un progetto presente solo su un'altra macchina collegata va nella coda di quella macchina; se è spenta, parte al ritorno in linea. | Progetto solo sul PC: `#progetto` dal Mac → task nella coda del PC. | F7 |
| CPN-011 | attivo | Le domande nel Companion nominano la corsia con lo stesso nome della barra dei rami (RAM-003): il ramo della copia principale per la Principale, il ramo o il titolo del lavoro per i worktree, mai «Principale» o `wt-N` al posto del nome mostrato in barra. | Domanda aperta su `main` e su un worktree il cui ramo in barra è `Zoom/scorrimento Design`: le righe del Companion dicono `main` e `Zoom/scorrimento Design`. | F8 |
| CPN-012 | attivo, da implementare | La finestra non fissata si chiude sempre con Esc o con un clic fuori. Fissata, non si chiude né con Esc né con un clic fuori: si nasconde con la scorciatoia, oppure si toglie la puntina. La preferenza «solo Esc / Esc e clic fuori» è rimossa dalle Impostazioni (conferma: F9). | Finestra non fissata, clic su un'altra app: si nasconde, senza aver cambiato alcuna impostazione. Finestra fissata, Esc: resta aperta. | F9 |
| CPN-013 | attivo, da implementare | La scorciatoia globale che apre la finestra si sceglie in Impostazioni → Generale. Se la nuova è occupata, resta attiva la precedente e un messaggio lo dice. | Si registra `⌘⌥J`: apre la finestra da un'altra app e `⌥Spazio` non la apre più. Con una combinazione occupata, `⌥Spazio` continua a funzionare. | F9 |
| CPN-014 | attivo, da implementare | In Generale, accanto alla scorciatoia, una spiegazione dice che cos'è la finestra e a cosa serve. La voce Companion non compare più nel menu delle Impostazioni, ma la ricerca porta a questa sezione. | Cercare «companion» nelle Impostazioni: si apre Generale sulla sezione Companion. | F9 |

## Esclusi

- 2026-12-22, S77: statistiche delle interruzioni (M751), sala d'attesa (M753), «non ora» (M756), riepilogo al rientro (M759).
- 2026-12-22, S78: ascolto e risposta a voce (M757).
- 2026-12-22, S76: ritardo della notifica durante la scrittura (M752) e riassunto prima della domanda (M761).

## Verifica

| Data | ID | Scenario ed esito |
| --- | --- | --- |
| 2026-12-22 | CPN-001, CPN-003 | `test/companion-list.test.ts` superato. Companion vero nel browser con dati simulati: riga ferma, voce chiusa disattivata, arrivo contato, riordino all'uscita; risposta letta che sparisce; «OK» inviato alla finestra principale. |
| 2026-12-22 | CPN-002 | Stesso test: omonimi, nome in una frase, incolla. Nel browser: `#` su progetto chiuso, task scritto nella sua coda con immagine e avvio manuale. |
| 2026-12-22 | CPN-004 | `test/notification-withdraw.test.ts` e test Rust `project_notifications` superati. Su macOS 27.3 due notifiche reali inviate da un programma di prova: ritirata solo quella indicata. Codice Windows non compilato. |
| 2026-12-22 | CPN-005 | Stesso test: nessuna notifica, conteggio invariato, riattivazione. Voce e campanella provate nel browser. |
| 2026-12-22 | CPN-006 | Nel browser: immagine nel testo, palette `@`, risposta con sola immagine, ingrandimento ed Esc. |
| 2026-12-28 | CPN-007 | `test/companion-presentation.test.ts`; Companion nel browser con dati simulati: card «Completato», suggerimento inserito nel campo e non inviato. |
| 2026-12-28 | CPN-008 | `test/companion-attention.test.ts` (estratto dal markdown). Riga nel Companion e riepilogo sul telefono da provare sulla Nightly. |
| 2026-12-28 | CPN-009 | `test/companion-list.test.ts` (scelta della copia). Companion nel browser con dati simulati: `#omp` e `#studio` danno una voce, il task va nella copia locale. Raggruppamento e cartella mancante nella finestra principale da provare sulla Nightly. |
| 2026-12-28 | CPN-010 | Companion nel browser con dati simulati: il task passa alla finestra principale e nessun file viene scritto qui. Consegna all'altra macchina da provare sulla Nightly con due computer. |
| — | Tutti | Da provare nell'app sulla Nightly, soprattutto su Windows. |
| 2026-12-30 | CPN-011 | `test/lane-label.test.ts` (regole di etichetta e `laneLabel` nel bus), `test/companion-attention.test.ts`, `test/prompt-bus.test.ts`, `test/lanes-routing.test.ts` superati; `npm run check` 0 errori. Verifica nella finestra Companion dell'app da fare sulla prossima Nightly. |

**Cambiamento del 2027-01-02 (Impostazioni):** la Companion si chiude con Esc o clic fuori quando non e' fissata (CPN-012); la scorciatoia si sceglie dalla pagina Generale (CPN-013) con `get_companion_shortcut` e `set_companion_shortcut`; la preferenza `companionSpotlightDismiss` e' stata tolta. La sezione Companion non esiste piu' come pagina.
