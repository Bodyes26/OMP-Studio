# Uso

_Come si usa, dal punto di vista di chi lo usa (non del codice)._

## Installare e aggiornare

- Si scarica l'installer dalle release GitHub: `.exe` per Windows (per utente, senza permessi di amministratore), `.dmg` per macOS, `.deb` o `.AppImage` per Linux [commit 74b7357].
- Studio cerca da solo gli aggiornamenti e li mostra nella barra in basso accanto alla versione; dal modale si legge il changelog e si installa [commit 80bbc96].
- Si può scegliere il canale: stabile, oppure Nightly, che riceve subito ogni build pubblicata mentre si lavora [commit ba3354f] [sessione 01a033e8].
- Al primo avvio, se `omp` manca, Studio guida l'installazione e ospita il wizard di `omp` senza riscriverlo [commit 3d18ace].

## Lavorare su più progetti

- Ogni progetto aperto è una tessera nella barra in alto, con il suo agente sempre vivo; `Ctrl+Alt+N` apre un progetto, `Ctrl+Tab` passa al successivo [commit b997871] [commit 27b699d].
- La tessera dice cosa fa l'agente: al lavoro, in attesa di una risposta, finito [commit 5b71ac3].
- A sinistra file, Git e pannello Agente (coda, storico sessioni, regole, Progetto); al centro editor, diff, browser, Laboratorio; a destra l'agente [commit b997871].

## Parlare con l'agente

- La colonna destra ha due superfici sulla stessa sessione: TERMINAL (la TUI di `omp` intatta) e GUI (chat grafica); si passa dall'una all'altra con `Ctrl+Alt+A` [commit a8e414f].
- Nella GUI ci sono comandi `/`, menzioni `@file`, immagini incollate, modalità Piano, domande a margine (`/btw`), `/loop` e obiettivo guidato [commit 57ef69b] [commit f2c482b] [commit 4278971].

## Coda dei task

- Ogni progetto ha una coda di prompt pronti: un task apre una sessione pulita e parte quando l'agente è libero, anche da solo o al reset della quota; `Ctrl+Alt+K` crea un task [commit 1d36d01] [commit 48a3044] [commit 5271d79].

## Corsie e Laboratorio

- Una corsia fa lavorare un secondo agente in un worktree separato senza toccare il tuo albero; si integra con un solo commit dal pulsante o chiedendolo all'agente [commit 550f804] [commit bafb871].
- Il Laboratorio crea prototipi React di interfaccia fuori dal repository, con anteprima dal vivo e revisioni recuperabili; `Ctrl+Alt+P` apre un prototipo libero [commit c5aff56].

## Companion e controllo remoto

- La Companion (`Ctrl+Alt+C`) è una finestra piccola che raccoglie domande e code di tutti i progetti e permette di rispondere o accodare senza aprire Studio [commit ffa8a34].
- Il controllo remoto, spento per default, permette di seguire e guidare Studio dal telefono tramite un relay ospitato da chi lo usa [commit 85f61c3].

## Quote, modelli e statistiche

- `Ctrl+Alt+U` apre le quote dei provider con il tempo al reset; `Ctrl+Alt+M` apre ruoli, modelli e provider di `omp`; «Impostazioni → Statistiche» mostra costi e uso delle sessioni [commit 80bbc96] [commit b28c593] [commit 7ffc4a7].

Ask HTML (codice implementato il 2026-11-09, non ancora pubblicato o verificato): le domande si compilano in un unico modulo a sezioni vicino al composer, allargabile. «Aggiungi nota o immagine» apre gli allegati della sezione; campi, note e screenshot restano in bozza riducendo la scheda o cambiando progetto. «Invia risposte» o Ctrl/Cmd+Invio consegnano dati e immagini insieme; nessun conto alla rovescia conferma al posto dell'utente. Un errore o un allegato non pronto impedisce la consegna del solo testo. La Companion e Remote usano lo stesso modulo; Remote segnala esplicitamente le bozze che superano i limiti del frame, conservandole complete sul computer. Nel terminale resta il form nativo OMP senza invio automatico. Requisiti e limiti delle prove: docs/requisiti/ask.md, ASK-001…014. [sessione 01a1c00e]

Chat e lavoro in background (2026-11-09): il turno non è concluso finché omp ha job che possono riavviare l'agente. Il transcript mostra «Non ha finito: aspetta …» con i nomi dei job osservati, o un'attesa generica; il piè finale resta nascosto. La ripresa del run conserva lo streaming. Uscire da Studio interrompe i processi, nascondere la finestra li lascia lavorare. [sessione corrente]

Per mandare un messaggio più tardi, nella chat scrivi /schedule (oppure fissi «Programma messaggio» da Impostazioni › Comandi). Il pannello sopra il composer sceglie fra 30 minuti, 2 ore, un orario, una durata o il reset della finestra del modello aperto. Il testo parte in quella chat. Se Studio era chiuso, non parte da solo: «Invia ora» è esplicito. Se la finestra è già finita quando premi Invio, Studio chiede se aspettare il reset o inviare subito (e lasciare i ripieghi). Gli allegati non si programmano. Nel terminale resta il /schedule di omp, separato da questo. [sessione 01a2313e]

In Impostazioni → Statistiche, Studio Wrapped apre il racconto annuale dell’attività di omp su questo computer. Scegli l’anno e usa i pulsanti o le frecce ← e →; Esc torna alle statistiche. «Salva PNG» scrive in Download una cartolina con soli aggregati. Il calendario è UTC e non viene consultata nessuna macchina abbinata. [sessione 01a23bc5]

Elimina ramo libera anche il worktree creato da Studio rimasto senza corsia aperta. Se segnala file ignorati, spostali fuori dalla cartella indicata prima di riprovare. [sessione 01a27394]

Per vedere i file cambiati rispetto alla base apri Git sul ramo interessato. Nella barra il nome segue il ramo in uso: passa sul nome per distinguere chat principale, cartella separata o ramo senza agente. Chiudi conserva la cartella e il lavoro; riapri dall’elenco dei rami o da Corsie e prototipi → Chiuse. [sessione 01a27492]

R-MI-91 — Nei primi 60 secondi dopo il ripristino, Studio apre la sessione in corso o in attesa di risposta sull’altra macchina e indica progetto e macchina. Un clic o la digitazione interrompe la ricerca. Il lavoro rimane sulla macchina di origine. [sessione 01a27900]

Git — Maurizio stima il 95% dei lavori su main. Usa un ramo separato soprattutto per lasciare libera la copia principale durante un lavoro lungo in parallelo; la sola durata non basta. Delega Git all’agente e usa GitHub per conservare i progetti e compilare in cloud. Gli interessa soprattutto ritrovare cosa è stato fatto per ogni lavoro, come in un diario, e poter tornare a una versione precedente. [sessione 01a292af]

Git — Push e pull sono le uniche operazioni che Maurizio esegue personalmente con una certa frequenza. Per il resto si affida all’agente. Da chiarire se preferisce comandi diretti distinti o sincronizzazione contestuale. [sessione 01a292af]

Editor: alla chiusura di schede modificate, Salva scrive le modifiche, Non salvare le scarta, Annulla lascia aperte le schede. Se la scrittura fallisce non viene chiusa nessuna delle schede richieste. Sui rami, Invio apre subito, il clic attende 400 ms per distinguere il doppio clic di rinomina. [sessione 01a2983d]

Postazioni e Remote (S69–S75, in Unreleased): Fissa conserva la vista locale, il confronto legge i file su disco senza sincronizzarli e il vassoio conserva fino a 25 MB per 30 minuti. Se manca la conferma di un messaggio, verifica o recupera la bozza entro 24 ore: Studio non ripete l’invio. Il QR monouso per i telefoni abbinati dura due minuti e richiede il relay aggiornato. [sessione 01a299d7]

In Impostazioni → Uso di Studio vedi quali funzioni usi e quali mai in 7, 30 o 90 giorni, da dove le usi e su quali progetti. «Copia riepilogo» prepara il testo da incollare in chat; l'interruttore ferma la raccolta. [richiesta di Maurizio 2026-12-25]

Remote V3, R-REM-41…47: Nuova chat in fondo parte senza progetto, nel progetto usa quello. Dopo aver scelto il progetto premi di nuovo Invia. I rami fermi si espandono sul posto. Con una domanda aperta scrivi la risposta nel campo; Stop compare solo a campo vuoto. Da Coda, Design e Storico gestisci lavori, tavole e ripresa della sessione. Le funzioni nuove richiedono anche Studio aggiornato. [sessione 01a2c255]

In «Tutti i rami» fai clic destro su una riga per gestire il ramo senza aprirlo. Per un remoto già seguito il menu riguarda il ramo locale associato; altrimenti puoi scegliere «Segui in locale» (RAM-029). [sessione 01a2c611]

CMP-089 — Le immagini inserite nel testo dal composer mantengono il badge anche salvando il messaggio come task e avviandolo dalla coda. Nei task precedenti senza posizione salvata le immagini restano sotto il testo. [sessione 01a2c6a6]

RAM-042: dopo Unisci, leggi lo stato nella chat del ramo. Non serve premere di nuovo: Studio aspetta che main sia libera. Fuori dalla chat del ramo l’avviso di attesa usa la lingua del tuo Studio. [sessione 01a2c6c6]

Tabelle in chat (GRA-026/027): nei tre punti trovi la griglia, il ritorno alla vista automatica, ricerca, copia Markdown o CSV e download CSV. Per confronti stretti vantaggi e limiti rimangono insieme. Per riconoscere una tabella dubbia Studio può inviare le intestazioni e un estratto delle prime tre righe al modello del ruolo @smol, mai ad Apple Intelligence. In Solo locale usa solo le regole. [sessione 01a2c6a6]

In Studio Remote, per cercare in una tabella della chat apri i tre punti della tabella e scegli Cerca. L’interfaccia del telefono viene distribuita con il relay, non con l’installer desktop (GRA-026, R-REM-05). [sessione 01a2d119]

BRW-013, SD-052 — In Impostazioni → Generale attiva «Mostra il percorso nel browser anche in Studio Design». Dalla scheda in chat usa l’icona Design, poi «Affianca» per confrontare la tavola. Selezionare un passo ferma lo scorrimento automatico; «Segui gli ultimi passi» lo riprende. [sessione 01a2d11f]

Compilazioni e test (PERF-031…034): in Impostazioni → Prestazioni controlli RAM disponibile, posti e attese anche per le chat aperte. Durante una coda usa la barra di stato per raggiungere la chat interessata. Nel comando puoi scegliere Avvia comunque o Annulla comando: vale solo per quell’attesa. Controlli brevi e build partono comunque dopo 90 e 600 secondi rispettivamente. [sessione 01a2d64c]
