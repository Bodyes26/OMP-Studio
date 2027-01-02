# Grafica 2.0 — registro dei requisiti

Ambito: linguaggio visivo «di pietra» esteso dalla finestra Aggiornamenti al resto di Studio, prima della 2.0.0. Prototipo approvato: `ricerca/grafica-2.0/approvata/` (locale), aperto da `proto/studio-2-0-grafica.html` e design «Studio 2.0 - linguaggio di pietra» in Studio Design. Alcune idee vengono dal codice di Tern (MIT, Stencil Labs).

## Fonti

- **F1 (2026-12-25):** «Mi piacerebbe integrare un po' più del design che abbiamo aggiunto alla schermata del download al resto dell'applicazione [...] per avere uno un po' più nostro e definito di studio».
- **F2 (2026-12-25), giudizio punto per punto sull'anteprima:** «T1 mi piace, T2 no, T3 no, T4 [...] può essere utile per liberare un po' il composer, T5 sarebbe carino ma se ci sono diversi subagenti secondo me lascia il tempo che trova, T6 si collega a T5, T7 anche non è male, T8 non mi piace. C1 mi piace, C2 no, C3 nemmeno, C4 sembra carino ma voglio vedere come è l'animazione completa [...], C5 no voglio che i messaggi miei restino bolle, C6 nemmeno voglio codice in card, C7 no, C8 sì, C9 non mi dispiace ma da vedere rispetto ai suggerimenti T, C10 mi piace. K1 no, K2 è quello di prima T4 non è male così, K3 no, k4 sai che ripulisce un po' non è così male, K5 no, K6 no, K7 si può fare mix con quello di T, K8 non mi dispiace.»
- **F3 (2026-12-25):** «l'avvio così fighissimo»; «le misure ti dirò non è male ma forse può essere un'opzione per l'utente scegliere la doppia grafica, non tutti magari riescono a vedere bene le barre di riempimento così».

- **F4 (2026-12-25), modulo:** testo in arrivo «Sì, ma più discreto e veloce»; subagenti «Solo segni, niente sigilli»; misure «Caratteri, con barre piene a scelta»; pubblicazione parcheggiata: «faremo un'unica release nightly con anche la grafica aggiornata».
- **F5 (2026-12-25), nota nel modulo:** «in più voglio tutto animato: ogni riga che crea per un nuovo tool l'ingresso e lo spostamento delle altre deve essere animato, la chiusura quando finisce i tool deve essere animata, tutto tutto, quando si chiude il composer a turno finito perché i subagenti hanno finito, tutto».
- **F6 (2026-12-25), nota nel modulo:** «mi fai vedere ancora in chat come possiamo fare i badge quando l'agente nomina un file, quando l'agente genera un mermaid o svg e tutto cosa può fare che non sia semplice testo».
- **F7 (2026-12-25):** «trovo le targhette più facili da scansionare ad occhio»; «sulle card così come ora no non cambierei granchè»; «la barra di stato allora sobra mi piace ma non mi piace il progetto a sottolineato, preferivo la targhetta piena. Mi piace il pulsante per la quota d'utilizzo con la barra %%% e numero ma forse metterei anche il logo del provider e toglierei la parola "Quota"».
- **F8 (2026-12-25):** «ok secondo me ci siamo, è un buon inizio. il tema pietra non m iinteressa, teniamo quelli standard di omp.» Approvato il prototipo, compresa la scheda «Elementi»; si passa al codice.

- **F9 (2026-12-28), sull'interruttore dell'unione dei task:** «questo switch (quando si uniscono più task) non centra nulla col resto del design degli altri switch». Nel modulo, fra pillola ovunque, squadrato ovunque e pillola solo nell'unione, ha scelto la pillola ovunque.

- **F10 (2026-12-28), sul contorno di fuoco da 2 px chiesto da `DESIGN.md`:** «toglimi sta cosa che mi dà fastidio ovunque».

- **F11 (2026-12-28), sul selettore dei modelli (Studio Design «selettore-modelli», V1…V3):** «non mi piace il ring focus bello carico rettangolare sulla ricerca [...] il modello selezionato ha uno stile di selezione che trovo orribile vecchio [...] sto footer sempre visibile con la spiegazione delle icone è una rottura»; sulla spunta «lascia uno spazio a destra su tutte le card»; sul testo trovato «sono d'accordo sul fondo ma col colore tema, non ambra, e l'evidenziazione anche deve essere smooth animata a coprire e scoprire le lettere»; «preferisco C1 va benissimo»; «implementa ovunque. Implementa lo sfondo animato anche nelle altre ricerche sì ottimo».

- **F12 (2026-12-29), sui toast (Studio Design «avvisi-della-chat», V1 e V2):** «mi piace la grafica che abbiamo fatto alla gui quando hermes ha il controllo»; «mettiamolo proprio in generale»; «lo voglio bello animato nella comparsa e nella scomparsa, se è a tempo deve vedersi da qualche parte la progressione [...] anche del reticolo di background»; sui toast in fila «è orribile; forse dovrebbe fare un effetto tipo stack?»; sui tempi «non farei più lungo di 5 secondi in ogni caso».

## Requisiti

Nessuno è implementato nell'app.

| ID | Stato | Requisito | Scenario concreto |
|---|---|---|---|
| GRA-001 | attivo, scelto (F2, T1) | A fine turno il lavoro si riduce a una riga con durata e righe modificate; un clic apre i passi. Durante il lavoro si vedono gli ultimi. | Turno con 17 chiamate: resta «Ha lavorato per 29,6 s · +38 −3». |
| GRA-002 | attivo, scelto (F2, C1) | Ora e linea che si consuma separano i turni. | Due richieste: ciascuna inizia con la sua linea. |
| GRA-003 | attivo, scelto (F2, C8) | L'heads-up è una riga con `!`, senza card. | Avviso di una migrazione da eseguire. |
| GRA-004 | attivo, scelto (F2, C10) | Un'onda di caratteri indica il lavoro di durata ignota nel transcript. Ferma con movimento ridotto. | Comando in corso. |
| GRA-005 | attivo, scelto con correzione (F2, C4; F4) | Le parole in arrivo si formano da caratteri tenui nello stesso posto del testo vero, in modo discreto e veloce; una scia breve indica che ne arriva altro. Con movimento ridotto il testo appare subito. | Risposta di tre frasi in streaming. |
| GRA-006 | attivo, scelto (F2, T4 e K2) | Il contesto usato sta sul bordo superiore del composer con la percentuale; l'anello lascia la barra. | 312k su 1M: 31%. |
| GRA-007 | attivo, scelto (F2, K4) | Controlli del composer come testo, senza fondo sotto «Chat» né divisori. | Barra a riposo. |
| GRA-008 | attivo, scelto (F2, K7 e T7) | In modalità Piano una linguetta «PIANO» spunta dal composer e il bordo è tratteggiato. | Si attiva Piano. |
| GRA-009 | attivo, scelto (F2, K8) | `›` precede il testo nel composer. | Composer vuoto e con bozza. |
| GRA-010 | attivo, scelto (F2, T5 e T6; F4) | I subagenti stanno in una riga sola di segni (● in corso, ○ in attesa, ✓ finito, ▲ fallito), qualunque sia il numero, falliti per primi; un clic apre l'elenco. Niente sigilli. | Dodici subagenti, uno fallito. |
| GRA-011 | attivo, scelto (F3) | La schermata senza progetti usa il π di pietra con testo e azioni a sinistra. | Primo avvio. |
| GRA-012 | attivo, scelto (F3, F4) | Le misure hanno due grafiche a scelta dell'utente: caratteri (valore iniziale) o barre piene. | Chi non legge bene i caratteri sceglie le barre: quota, contesto e statistiche cambiano insieme. |
| GRA-013 | attivo, chiesto (F5) | Nel turno è animato ogni ingresso, spostamento e chiusura: messaggio inviato, righe degli strumenti e righe che si spostano, ripiegamento a fine lavoro, crescita del testo, segni dei subagenti che cambiano e si riordinano, Stop, vassoio e altezza del composer. Con movimento ridotto si vede subito lo stato finale. | Turno con cinque strumenti e quattro subagenti: nessun elemento appare, si sposta o sparisce di scatto. |
| GRA-014 | attivo, approvato con il prototipo (F8) | Con un subagente fallito il vassoio resta aperto a fine turno; negli altri casi si chiude da solo. | Undici finiti e uno fallito: la riga resta. |
| GRA-015 | attivo, scelto (F6, F7) | I riferimenti nel testo (file, riga, cartella, simbolo, commit, ramo, task, anteprima, design, progetto, messaggio, link) sono targhette neutre, con un solo stile per tutti i tipi. | L'agente nomina `store.ts:10`: si apre alla riga con un clic. |
| GRA-016 | attivo, scelto (F6, F7) | Codice, modifiche, tabelle, diagrammi, SVG, immagini, percorso nel browser e piani usano la stessa card, con la stessa testata; compresi arrivo ed errore. | Un diagramma con errore mostra riga, motivo e ultima versione valida. |
| GRA-017 | attivo, approvato con il prototipo (F8) | Un blocco SVG si vede disegnato, con passaggio al codice. Oggi si vede solo il codice. | L'agente scrive un'icona SVG. |
| GRA-018 | attivo, scelto (F7) | Barra superiore sobria: comandi e conteggi senza bordi né badge. Il progetto attivo è una targhetta piena con la tinta del progetto, senza sottolineatura. | Quattro progetti aperti: quello attivo si riconosce dal fondo. |
| GRA-019 | attivo, scelto (F7) | La quota in barra mostra logo del provider, misura e percentuale, senza la parola «Quota»; nome, finestra e ripartenza stanno nel suggerimento e nell'etichetta accessibile. | Con Anthropic al 62% si vedono logo, misura e 62%. |
| GRA-020 | attivo, scelto (F8); per la forma degli interruttori sostituito da GRA-021 (F9) | Controlli comuni come nella scheda «Elementi»: azione principale piena, raggio 4 px, interruttori e caselle squadrati, scelte alternative con sottolineatura, righe divise da linee per coda e avvisi, trame di caratteri per vuoto e caricamento. | Finestra di conferma, impostazioni e coda hanno gli stessi pulsanti. |
| GRA-021 | attivo, scelto (F9) | Tutti gli interruttori sono a pillola, come nel menu Assistente del progetto: traccia piena da accesi, cursore tondo. Le caselle restano squadrate. | Impostazioni e menu Assistente mostrano lo stesso interruttore (quello dell'unione dei task è stato tolto da CMP-088). |
| GRA-022 | attivo, scelto (F10) | Nessun contorno di fuoco, su desktop e Remote. Pulsanti, righe e schede prendono un velo neutro da tastiera; caselle, interruttori e cursori un alone neutro; i campi di testo al massimo il bordo da 1 px. Il contorno resta solo con i temi a contrasto elevato di Windows. | Cliccare una ricerca e un campo, poi muoversi con Tab: non compare mai un riquadro colorato e il controllo attivo resta riconoscibile. |
| GRA-023 | attivo, scelto (F11) | Un solo selettore di modelli, ovunque si sceglie un modello: provider in una colonna di loghi a sinistra, Recenti in cima, riga del modello in uso in tinta leggera del tema. Niente legenda fissa, riquadri attorno alle icone né spunta. La ricerca guarda in tutti i provider, attenua quelli senza risultati e fa entrare e uscire le righe in modo fluido, ad altezza ferma. Sul telefono la ricerca sta in basso, le capacità del modello scelto sono scritte sopra il ragionamento e la scelta non chiude il pannello. | Aprire il selettore dal composer, passare ad Anthropic con un clic o con →, scrivere «gpt 6», scegliere con Invio; ripetere in un task, in Prewalk e da Remote sul telefono. |
| GRA-024 | attivo, scelto (F11) | In ogni ricerca il testo trovato ha un fondo nel colore del tema che si allunga sotto le lettere mentre si scrive e si ritira quando si cancella. Niente ambra né sottolineature. | Cercare un file, un progetto, una sessione, un comando con `/`: scrivere una lettera in più e poi cancellarla. |
| GRA-025 | attivo, scelto (F12) | Tutti i toast e gli avvisi sopra il composer stanno in un mazzo solo, nello stile della chat condotta da un agente esterno: pillola su un retino nel colore della gravità. Davanti il più recente, gli altri spuntano dietro; col puntatore il mazzo si apre e il tempo si ferma. Pillola e retino entrano ed escono animati e il retino si ritira con il tempo che resta. Esiti brevi 3 s, con azione, avviso o errore a tempo 5 s; con altri in attesa al massimo 3 s. Gli errori fissi aspettano dietro e poi restano. | Salvare un task mentre arrivano commit e un errore di salvataggio: un solo retino, «+2», nessuno davanti oltre 3 s, poi l'errore resta finché non lo si chiude, anche con le Impostazioni aperte. |

## Implementazione e verifica

Codice scritto il 2026-12-25 per GRA-001…020. «Superata» vale per lo scenario visto nell'app compilata, in WebKit, con dati e IPC simulati; nell'app installata non è ancora stato provato nulla.

| Data | ID | Scenario | Risultato |
|---|---|---|---|
| 2026-12-25 | GRA-001, 002, 004, 005 | Turno con quattro chiamate aperto e chiuso; turno dal vivo con sette chiamate; testo in arrivo | superata, scuro; dal vivo anche chiaro |
| 2026-12-25 | GRA-003, 010, 014 | Fine turno con un subagente fallito e con tutti riusciti | superata: il vassoio resta nel primo caso e si chiude nel secondo |
| 2026-12-25 | GRA-006…009 | Composer fermo, al lavoro e in Piano, a 1440 e 820 px | superata; corretta una barra che restava su due righe dopo Stop |
| 2026-12-25 | GRA-011, 012, 018, 019 | Avvio senza progetti, quota, impostazione delle misure, statistiche a caratteri | superata; Studio Wrapped con dati non visto |
| 2026-12-25 | GRA-013 | Ingressi, spostamenti e chiusure | scritta; fluidità da giudicare nell'app |
| 2026-12-25 | GRA-016 | Tabella, codice e SVG con la stessa card | parziale: in chat un diagramma con errore mostra riga e motivo, non l'ultima versione valida |
| 2026-12-25 | GRA-015, 017, 020 | Targhette nel testo, SVG disegnato, controlli delle Impostazioni | superata; conferme e coda non viste. `svg-block.test.ts` copre script, incompleto e non valido |
| 2026-12-28 | GRA-021 | `Switch` vero montato in WebKit via Vite: acceso, spento, disabilitato, fuoco | superata sul componente, con colori scuri e con colori chiari simulati; unione dei task, Impostazioni e menu Assistente da vedere nell'app |
| 2026-12-28 | GRA-022 | Tab in Companion e nella superficie di Studio Design (WebKit, Vite) | parziale: nessun contorno; finestra principale e Remote da vedere nell'app |
| 2026-12-28 | GRA-023 | `ModelPickerList` vero in WebKit via Vite: apertura, ← →, «gpt 6», nessun risultato, scelta con Invio, campo con voce predefinita, spazio da 280 px, telefono a 390 px, catalogo da 600 modelli | superata sul componente, scuro e chiaro; per Remote una copia di `ConfigChips` nella stessa pagina. Da vedere nell'app installata e su un telefono |
| 2026-12-28 | GRA-024 | Selettore modelli, palette `/`, testo a capo, percorso da destra a sinistra: scrivere, allungare, cancellare | superata; file, progetti, storico, rami, impostazioni e novità collegati ma non visti a schermo |
| 2026-12-29 | GRA-025 | `NoticeDeck` vero in Chromium via Vite: tempi (3038 ms per 3 s), pausa e apertura col puntatore, X sotto il puntatore, uscita, dialogo modale, avviso fisso, chat stretta, fondo chiaro, movimento ridotto; `test/machine-alert-feed.test.ts` | superata sul componente; finestra principale di Studio e WebKit da provare |
| 2026-12-30 | GRA-025, CMP-080 | Ctrl+Alt+K muto dopo il primo avviso (segnalato dall'utente). `NoticeDeck` vero in WebKit via Vite: avviso mostrato e poi chiuso, il popover resta aperto da vuoto ma non conta più come superficie modale; `test/modal-surface.test.ts` | superata sul componente; pressione dei tasti nell'app installata da provare |

Scelte fatte nel codice: la percentuale della quota è visibile per impostazione iniziale, anche per chi aggiorna; un subagente fermato su richiesta ha un trattino e non tiene aperto il vassoio.

## Cutover

Nessuna funzione viene tolta. Cambiano posto o aspetto:

| Oggi | Esito | Destinazione |
|---|---|---|
| Anello e token del contesto nella barra del composer | spostato (GRA-006) | Bordo superiore con percentuale; un clic apre lo stesso pannello, i token assoluti stanno nel suggerimento |
| Conteggi per categoria e «N chiamate» nel riepilogo degli strumenti | spostato (GRA-001) | Suggerimento della riga e passi aperti; il numero di chiamate resta nel piè del turno |
| Schede Todo, Subagenti e Coda del vassoio | mantenuto, nuova forma (GRA-010) | Una riga: ognuna apre ancora il proprio elenco, con tutti i metadati VSUB |
| Impostazioni della quota (provider, percentuale, colori) | mantenuto (GRA-019) | `showProvider` governa il logo |
| CMP-067, CMP-068, CMP-079 | mantenuto | Larghezze stabili, ruolo mai ridotto a un pallino, barra che non scorre |
| CMP-059 (tacche navigabili) | mantenuto | Invariate |

## Tabelle in chat — 30/12/2026

Fonte: Maurizio, «non che ogni tabella sia uguale ma in base al contenuto si mostri nel modo migliore», Design “Tabelle in chat” V2 e tavola 08 A, «teniamo pure smol […] Implementa». Approvati, attivi:

- GRA-026 — Per le tabelle GRA-016 sposta la testata nel menu integrato. In chat leggere domande, descrizioni, interventi, esiti, scorciatoie, quote, variazioni e confronti; a 340 px ogni alternativa mostra insieme vantaggi e limiti. Tornare alla griglia, cercare, ordinare, sfogliare, copiare ed esportare senza perdere le celle.
  - Precisazione del 2027-01-02, Maurizio: «non mi piace come rimane questo effetto di hover su una tabella automatica, rivediamolo per ripulirlo». Nelle viste di lettura passare il mouse non colora la riga; l'evidenziazione resta nella griglia, dove aiuta a seguire le colonne.
- GRA-027 — Prima le regole locali; per una tabella dubbia alla volta usare solo `@smol`, non Apple Intelligence. Riaprendo la chat riusare la scelta; se manca una risposta valida mostrare la griglia. Nessuna riscrittura del messaggio.

Verifica 30/12/2026 — GRA-026: in WebKit, `Markdown` con esempi dello storico a 340 e 620 px, sette viste, confronto verticale a 340 px, menu → griglia → ricerca «Memoria» (una riga) → Esc → confronto. GRA-027: `test/table-view.test.ts` e `test/table-inference.test.ts`, 21 test superati inclusi riuso, serializzazione, Solo locale e risposta non valida al confine IPC. Prova separata del ruolo su 134 casi singoli (diario del 30/12); non verificato il ciclo completo in una sessione desktop.

## Scartati (F2)

Linea del tempo (T2), Console (T3), schede per subagente (T5 nella prima forma), riga «Al lavoro» sopra il composer (T8), impronta delle chiamate (C2), bilancio a segni (C3), richiesta senza bolla (C5), codice senza card (C6), tacche dense (C7), sigilli dei subagenti (C9, F4), barra marcata e riferimenti sottolineati (F7), composer ad angoli vivi (K1), ragionamento per densità (K3), invio squadrato (K5), vassoio a caratteri (K6).

Tema «Pietra» (F8): valgono solo i temi standard di omp.
